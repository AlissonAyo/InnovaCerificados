import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EstadoExpediente, Prisma, TipoExpediente } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { SessionContext } from '../common/security/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { alcanceExpedientes } from './acceso';
import { CARRERAS, ESTADOS_ABIERTOS, REQUISITOS } from './catalogo';
import { transicionar } from './estado';
import { EntregaService } from '../entrega/entrega.service';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import { ValidacionService } from './validacion.service';

export interface ListQuery {
  estado?: EstadoExpediente;
  q?: string;
  page: number;
  pageSize: number;
}

const DOC_PUBLIC_SELECT = {
  id: true,
  tipoDocumento: true,
  nombreOriginal: true,
  mimeType: true,
  tamano: true,
  paginas: true,
  version: true,
  estado: true,
  sha256: true,
  subidoAt: true,
  reemplazadoAt: true,
} satisfies Prisma.DocumentoSelect;

@Injectable()
export class ExpedientesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly validacion: ValidacionService,
    private readonly entrega: EntregaService,
    private readonly notif: NotificacionesService,
  ) {}

  async crear(s: SessionContext, tipo: TipoExpediente, carrera: string, ip: string | null) {
    if (!(CARRERAS as readonly string[]).includes(carrera)) throw new BadRequestException('Carrera no válida');
    return this.prisma.$transaction(async (tx) => {
      // Serializa por graduado para que dos peticiones simultáneas no creen duplicados.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${s.userId}))`;
      const abierto = await tx.expediente.findFirst({
        where: { graduadoId: s.userId, tipo, estado: { in: ESTADOS_ABIERTOS } },
        select: { codigo: true },
      });
      if (abierto) throw new ConflictException(`Ya tiene un trámite abierto de este tipo (${abierto.codigo})`);
      const anio = new Date().getFullYear();
      const [{ ultimo }] = await tx.$queryRaw<{ ultimo: number }[]>`
        INSERT INTO "SecuenciaCodigo" (anio, ultimo) VALUES (${anio}, 1)
        ON CONFLICT (anio) DO UPDATE SET ultimo = "SecuenciaCodigo".ultimo + 1
        RETURNING ultimo`;
      const codigo = `EXP-${anio}-${String(ultimo).padStart(6, '0')}`;
      const exp = await tx.expediente.create({
        data: {
          codigo,
          tipo,
          carrera,
          graduadoId: s.userId,
          historial: { create: { hacia: 'BORRADOR', actorId: s.userId, nota: 'Solicitud creada' } },
        },
      });
      await this.audit.record(
        { actorId: s.userId, action: 'EXPEDIENTE_CREADO', entityType: 'Expediente', entityId: exp.id, ip, details: { codigo, tipo } },
        tx,
      );
      return exp;
    });
  }

  async listar(s: SessionContext, q: ListQuery) {
    const where: Prisma.ExpedienteWhereInput = {
      AND: [
        alcanceExpedientes(s),
        q.estado ? { estado: q.estado } : {},
        q.q
          ? {
              OR: [
                { codigo: { contains: q.q, mode: 'insensitive' } },
                // El graduado busca en lo suyo; el personal puede buscar por nombre del graduado.
                ...(s.role !== 'GRADUADO' ? [{ graduado: { fullName: { contains: q.q, mode: 'insensitive' as const } } }] : []),
              ],
            }
          : {},
      ],
    };
    const [total, items] = await this.prisma.$transaction([
      this.prisma.expediente.count({ where }),
      this.prisma.expediente.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        select: {
          id: true,
          codigo: true,
          tipo: true,
          carrera: true,
          estado: true,
          enviadoAt: true,
          updatedAt: true,
          graduado: { select: { fullName: true } },
          _count: { select: { documentos: { where: { reemplazadoAt: null } } } },
        },
      }),
    ]);
    return { total, page: q.page, pageSize: q.pageSize, items };
  }

  async detalle(s: SessionContext, id: string) {
    const exp = await this.prisma.expediente.findFirst({
      where: { AND: [{ id }, alcanceExpedientes(s)] },
      include: {
        graduado: { select: { fullName: true, email: true } },
        operador: { select: { fullName: true } },
        documentos: {
          // El graduado ve las versiones vigentes; el personal también el historial.
          where: s.role === 'GRADUADO' ? { reemplazadoAt: null } : {},
          orderBy: [{ tipoDocumento: 'asc' }, { version: 'desc' }],
          select: DOC_PUBLIC_SELECT,
        },
        historial: { orderBy: { at: 'asc' }, select: { desde: true, hacia: true, nota: true, at: true, actor: { select: { fullName: true, role: true } } } },
        observaciones: {
          orderBy: { createdAt: 'asc' },
          select: { id: true, documentoId: true, texto: true, estado: true, respuesta: true, respondidaAt: true, resueltaAt: true, createdAt: true, autor: { select: { fullName: true } } },
        },
        validaciones: { orderBy: { at: 'desc' }, take: 1, select: { at: true, aprobada: true, resultados: true } },
        aprobaciones: { orderBy: { at: 'asc' }, select: { decision: true, motivo: true, at: true, certificador: { select: { fullName: true } } } },
        cambios: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true, tipo: true, campo: true, valorAnterior: true, valorPropuesto: true, motivo: true, estado: true, notaRevision: true,
            motivoDecision: true, createdAt: true, decididaAt: true, solicitante: { select: { id: true, fullName: true } },
          },
        },
        constancia: { select: { id: true, codigoVerificacion: true, sha256: true, emitidaAt: true } },
        registroOficial: { select: { estado: true, numeroRegistro: true, remitidoAt: true, confirmadoAt: true } },
        certificados: {
          orderBy: { version: 'desc' },
          select: {
            id: true, version: true, codigoVerificacion: true, tipo: true, sha256: true, tamano: true, perfil: true,
            politicaVersion: true, algoritmoFirma: true, algoritmoHash: true, certificadoSerie: true, certificadoSujeto: true,
            selloTiempo: true, estado: true, emitidoAt: true,
          },
        },
      },
    });
    if (!exp) throw new NotFoundException('Expediente no encontrado');
    const { validaciones, ...rest } = exp;
    return { ...rest, validacion: validaciones[0] ?? null, requisitos: REQUISITOS[exp.tipo] };
  }

  /** El graduado envía la solicitud: se comprueban los documentos obligatorios y se asigna un operador. */
  async enviar(s: SessionContext, id: string, ip: string | null) {
    return this.prisma.$transaction(async (tx) => {
      const exp = await tx.expediente.findFirst({
        where: { id, graduadoId: s.userId },
        include: { documentos: { where: { reemplazadoAt: null }, select: { tipoDocumento: true } } },
      });
      if (!exp) throw new NotFoundException('Expediente no encontrado');
      if (exp.estado !== 'BORRADOR') throw new ConflictException('La solicitud ya fue enviada');
      const presentes = new Set(exp.documentos.map((d) => d.tipoDocumento));
      const faltantes = REQUISITOS[exp.tipo].filter((r) => r.obligatorio && !presentes.has(r.codigo));
      if (faltantes.length) {
        throw new BadRequestException(`Faltan documentos obligatorios: ${faltantes.map((f) => f.nombre).join(', ')}`);
      }
      const operadorId = await this.elegirOperador(tx);
      await transicionar(tx, id, 'BORRADOR', 'RECIBIDO', s.userId, 'Solicitud enviada por el graduado', { enviadoAt: new Date(), operadorId });
      // Validación automática contra el registro académico; luego pasa a revisión humana.
      await transicionar(tx, id, 'RECIBIDO', 'EN_VALIDACION', null, 'Validación automática iniciada');
      const v = await this.validacion.ejecutar(tx, id);
      await transicionar(
        tx, id, 'EN_VALIDACION', 'EN_REVISION', null,
        v.aprobada ? 'Validación automática sin observaciones' : 'Validación automática con requisitos por revisar',
      );
      await this.audit.record(
        { actorId: s.userId, action: 'EXPEDIENTE_ENVIADO', entityType: 'Expediente', entityId: id, ip, details: { operadorId, validacionAprobada: v.aprobada } },
        tx,
      );
      // Constancia digital de recepción firmada (se genera en segundo plano).
      await this.entrega.encolarConstancia(tx, id);
      await this.notif.notificar(tx, [s.userId], {
        tipo: 'RECIBIDO', titulo: 'Solicitud recibida', mensaje: 'Su solicitud fue recibida y validada automáticamente; está en revisión.', expedienteId: id, codigo: exp.codigo,
      });
      await this.notif.notificar(tx, [operadorId], {
        tipo: 'ASIGNADO', titulo: 'Nuevo expediente asignado', mensaje: `Revise el expediente ${exp.codigo}.`, expedienteId: id, codigo: exp.codigo,
      });
      return tx.expediente.findUniqueOrThrow({ where: { id } });
    });
  }

  /** Asignación al operador activo con menos trámites abiertos (reparto equitativo). */
  private async elegirOperador(tx: Prisma.TransactionClient): Promise<string | null> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT u.id FROM "User" u
      LEFT JOIN "Expediente" e ON e."operadorId" = u.id
        AND e.estado IN ('RECIBIDO','EN_VALIDACION','PENDIENTE_DOCUMENTACION','EN_REVISION')
      WHERE u.role = 'OPERADOR' AND u.active = true
      GROUP BY u.id ORDER BY COUNT(e.id) ASC, u.id ASC LIMIT 1`;
    return rows[0]?.id ?? null;
  }
}
