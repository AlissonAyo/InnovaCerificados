import { Injectable } from '@nestjs/common';
import { AnclaAuditoriaService } from '../audit/ancla.service';
import { AuditService } from '../audit/audit.service';
import { SessionContext } from '../common/security/decorators';
import { diasHabiles, TERMINO_REGISTRO_DIAS } from '../entrega/entrega.service';
import { PrismaService } from '../prisma/prisma.service';

/** Percentil (método del rango más cercano). */
export function percentil(valores: number[], p: number): number | null {
  if (valores.length === 0) return null;
  const orden = [...valores].sort((a, b) => a - b);
  return orden[Math.max(0, Math.ceil((p / 100) * orden.length) - 1)];
}

const HORAS = 3_600_000;

/**
 * Indicadores de la matriz legal (sección 10) calculados con datos reales del sistema,
 * más el estado operativo (cadena de auditoría, colas, verificaciones).
 */
@Injectable()
export class ReportesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly anclas: AnclaAuditoriaService,
  ) {}

  async indicadores() {
    const [provisional, registro, entregas, firmados, porEstado, verificaciones, colas, cadena, anclas] = await Promise.all([
      this.tiempoProvisional(),
      this.registroOficial(),
      this.entregasDigitales(),
      this.firmadosYAuditados(),
      this.prisma.expediente.groupBy({ by: ['estado'], _count: { _all: true } }),
      this.prisma.verificacionConsulta.groupBy({ by: ['resultado'], _count: { _all: true } }),
      this.colas(),
      this.audit.verifyChain(),
      this.anclas.verificarAnclas(),
    ]);
    return {
      generadoAt: new Date(),
      indicadores: [provisional, registro, entregas, firmados],
      expedientesPorEstado: Object.fromEntries(porEstado.map((r) => [r.estado, r._count._all])),
      verificacionesPorResultado: Object.fromEntries(verificaciones.map((r) => [r.resultado, r._count._all])),
      colas,
      auditoria: {
        integra: cadena.ok && anclas.problemas.length === 0,
        eventos: cadena.total,
        primerEventoAlterado: cadena.brokenAtSeq,
        anclasFirmadas: anclas.total,
        ultimaAncla: anclas.ultima,
        problemasAnclas: anclas.problemas,
      },
      noMedibles: [
        { nombre: 'RTO ≤ 4 h · RPO ≤ 1 h', motivo: 'Se mide en ensayos de recuperación, no con datos de la aplicación.' },
      ],
    };
  }

  /** Certificado provisional ≤ 1 día hábil desde la aprobación hasta estar disponible (percentil 95). */
  private async tiempoProvisional() {
    const filas = await this.prisma.$queryRaw<{ aprobado: Date; disponible: Date }[]>`
      SELECT a.at AS aprobado, MIN(h.at) AS disponible
      FROM "Aprobacion" a
      JOIN "Expediente" e ON e.id = a."expedienteId" AND e.tipo = 'CERTIFICADO_PROVISIONAL'
      JOIN "ExpedienteHistorial" h ON h."expedienteId" = a."expedienteId" AND h.hacia = 'DISPONIBLE' AND h.at >= a.at
      WHERE a.decision = 'APROBADO'
      GROUP BY a.id, a.at`;
    const dias = filas.map((f) => diasHabiles(f.aprobado, f.disponible));
    const horas = filas.map((f) => (f.disponible.getTime() - f.aprobado.getTime()) / HORAS);
    const p95 = percentil(dias, 95);
    return {
      codigo: 'PROVISIONAL_1_DIA',
      nombre: 'Certificado provisional ≤ 1 día hábil (percentil 95)',
      meta: '≤ 1 día hábil',
      valor: p95 === null ? null : `${p95} día(s) hábil(es)`,
      detalle: filas.length ? `${filas.length} emisiones · mediana ${percentil(horas, 50)!.toFixed(2)} h` : 'Sin emisiones todavía',
      cumple: p95 === null ? null : p95 <= 1,
      responsable: 'Registro y Secretaría (Certificador)',
    };
  }

  /** Registro nacional ≤ 10 días hábiles desde el acta; alerta antes del término de 45. */
  private async registroOficial() {
    const regs = await this.prisma.registroOficial.findMany({
      include: { expediente: { select: { graduadoId: true, carrera: true } } },
    });
    const hoy = new Date();
    let pendientes = 0;
    let enRiesgo = 0;
    let vencidos = 0;
    const confirmadosDias: number[] = [];
    for (const r of regs) {
      const acta = (
        await this.prisma.registroAcademico.findUnique({
          where: { userId_carrera: { userId: r.expediente.graduadoId, carrera: r.expediente.carrera } },
          select: { fechaActa: true },
        })
      )?.fechaActa;
      if (!acta) continue;
      if (r.estado === 'CONFIRMADO' && r.confirmadoAt) {
        confirmadosDias.push(diasHabiles(acta, r.confirmadoAt));
      } else {
        pendientes++;
        const restantes = TERMINO_REGISTRO_DIAS - diasHabiles(acta, hoy);
        if (restantes < 0) vencidos++;
        else if (restantes <= 10) enRiesgo++;
      }
    }
    const p95 = percentil(confirmadosDias, 95);
    return {
      codigo: 'REGISTRO_10_DIAS',
      nombre: 'Registro oficial ≤ 10 días hábiles desde el acta',
      meta: '≤ 10 días hábiles; nunca más de 45',
      valor: p95 === null ? null : `${p95} día(s) hábil(es) (p95)`,
      detalle: `${confirmadosDias.length} confirmados · ${pendientes} pendientes · ${enRiesgo} en riesgo · ${vencidos} vencidos`,
      cumple: vencidos > 0 ? false : p95 === null ? null : p95 <= 10,
      responsable: 'Registro institucional (Certificador)',
    };
  }

  /** ≥ 95 % de entregas digitales: documentos disponibles con al menos una descarga confirmada. */
  private async entregasDigitales() {
    const elegibles = await this.prisma.certificado.findMany({
      where: { estado: 'VIGENTE', expediente: { estado: 'DISPONIBLE' } },
      select: { id: true },
    });
    const ids = elegibles.map((c) => c.id);
    const descargados = ids.length
      ? (await this.prisma.descarga.groupBy({ by: ['recursoId'], where: { recurso: 'CERTIFICADO', recursoId: { in: ids } } })).length
      : 0;
    const pct = ids.length ? (descargados / ids.length) * 100 : null;
    return {
      codigo: 'ENTREGA_DIGITAL_95',
      nombre: 'Entregas digitales confirmadas',
      meta: '≥ 95 %',
      valor: pct === null ? null : `${pct.toFixed(1)} %`,
      detalle: `${descargados} de ${ids.length} documentos disponibles descargados`,
      cumple: pct === null ? null : pct >= 95,
      responsable: 'Atención a egresados',
    };
  }

  /** 100 % de documentos firmados y auditados: cada certificado con evidencias y su evento de emisión. */
  private async firmadosYAuditados() {
    const total = await this.prisma.certificado.count();
    const [{ auditados }] = await this.prisma.$queryRaw<{ auditados: bigint }[]>`
      SELECT COUNT(DISTINCT c.id) AS auditados FROM "Certificado" c
      JOIN "AuditEvent" a ON a.action = 'CERTIFICADO_EMITIDO' AND a."entityId" = c.id::text
      WHERE c.sha256 IS NOT NULL AND c."certificadoSerie" IS NOT NULL`;
    const n = Number(auditados);
    return {
      codigo: 'FIRMADOS_AUDITADOS_100',
      nombre: 'Documentos firmados y auditados',
      meta: '100 %',
      valor: total ? `${((n / total) * 100).toFixed(1)} %` : null,
      detalle: `${n} de ${total} con firma, huella, sello de tiempo y evento de auditoría`,
      cumple: total ? n === total : null,
      responsable: 'Seguridad y auditoría',
    };
  }

  private async colas() {
    const [emision, constancias, correos] = await Promise.all([
      this.prisma.trabajoEmision.groupBy({ by: ['estado'], _count: { _all: true } }),
      this.prisma.trabajoConstancia.groupBy({ by: ['estado'], _count: { _all: true } }),
      this.prisma.correoSaliente.groupBy({ by: ['estado'], _count: { _all: true } }),
    ]);
    const map = (rows: { estado: string; _count: { _all: number } }[]) => Object.fromEntries(rows.map((r) => [r.estado, r._count._all]));
    return { emision: map(emision), constancias: map(constancias), correos: map(correos) };
  }

  /** Transparencia para el graduado (LOPDP): quién consultó sus documentos y cuándo. */
  async misAccesos(s: SessionContext) {
    const vistas = await this.prisma.documentoVista.findMany({
      where: { documento: { expediente: { graduadoId: s.userId } } },
      orderBy: { inicio: 'desc' },
      take: 100,
      select: {
        inicio: true,
        fin: true,
        paginasVistas: true,
        user: { select: { id: true, fullName: true, role: true } },
        documento: { select: { tipoDocumento: true, version: true, expediente: { select: { codigo: true } } } },
      },
    });
    return vistas.map((v) => ({
      fecha: v.inicio,
      segundos: v.fin ? Math.round((v.fin.getTime() - v.inicio.getTime()) / 1000) : null,
      paginas: v.paginasVistas,
      quien: v.user.id === s.userId ? 'Usted' : v.user.fullName,
      rol: v.user.role,
      documento: `${v.documento.tipoDocumento} v${v.documento.version}`,
      expediente: v.documento.expediente.codigo,
    }));
  }
}
