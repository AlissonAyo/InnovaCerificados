import {
  ConflictException,
  ForbiddenException,
  GoneException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma, RecursoDescarga } from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { SessionContext } from '../common/security/decorators';
import { AppConfig, APP_CONFIG } from '../config';
import { FIRMA_PROVIDER, FirmaProvider } from '../cripto/firma.provider';
import { FileVaultService } from '../documentos/file-vault.service';
import { nuevoCodigoVerificacion } from '../emision/codigo';
import { generarConstanciaPdf } from '../emision/generador-pdf';
import { TIPO_LABEL } from '../expedientes/catalogo';
import { transicionar } from '../expedientes/estado';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import { PrismaService } from '../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

/** Duración de un enlace de descarga (un solo uso). */
export const ENLACE_TTL_MS = 5 * 60 * 1000;
/** Término máximo para el registro del título desde el acta (Reglamento de Régimen Académico, art. 85). */
export const TERMINO_REGISTRO_DIAS = 45;

/** Días hábiles (lunes a viernes) entre dos fechas. No descuenta feriados: valor referencial. */
export function diasHabiles(desde: Date, hasta: Date): number {
  let n = 0;
  const d = new Date(Date.UTC(desde.getUTCFullYear(), desde.getUTCMonth(), desde.getUTCDate()));
  const fin = Date.UTC(hasta.getUTCFullYear(), hasta.getUTCMonth(), hasta.getUTCDate());
  while (d.getTime() < fin) {
    d.setUTCDate(d.getUTCDate() + 1);
    const w = d.getUTCDay();
    if (w !== 0 && w !== 6) n++;
  }
  return n;
}

const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

@Injectable()
export class EntregaService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Entrega');
  private timer: NodeJS.Timeout | null = null;
  private ocupado = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly vault: FileVaultService,
    private readonly auth: AuthService,
    private readonly notif: NotificacionesService,
    @Inject(FIRMA_PROVIDER) private readonly firma: FirmaProvider,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit() {
    if (this.config.emisionWorker) this.timer = setInterval(() => void this.procesarConstancias(), 3000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ---------- Después de emitir ----------

  /**
   * Certificado provisional: disponible de inmediato.
   * Título definitivo: se remite al registro oficial y queda bloqueado hasta su confirmación.
   */
  async alEmitir(tx: Tx, expedienteId: string) {
    const exp = await tx.expediente.findUniqueOrThrow({ where: { id: expedienteId } });
    if (exp.tipo === 'CERTIFICADO_PROVISIONAL') {
      await transicionar(tx, expedienteId, 'EMITIDO', 'DISPONIBLE', null, 'Disponible para descarga en el portal');
      await this.notif.notificar(tx, [exp.graduadoId], {
        tipo: 'DISPONIBLE', titulo: 'Su certificado está disponible', mensaje: 'Puede descargar su certificado firmado desde el portal.', expedienteId, codigo: exp.codigo,
      });
      return;
    }
    // Título corregido: la nueva versión requiere conciliar de nuevo el registro (corrección nacional).
    const previo = await tx.registroOficial.findUnique({ where: { expedienteId } });
    if (previo) {
      await tx.registroOficial.update({
        where: { expedienteId },
        data: { estado: 'PENDIENTE', remitidoAt: new Date(), numeroRegistro: null, confirmadoAt: null, confirmadoPorId: null },
      });
      await this.audit.record({ action: 'REGISTRO_OFICIAL_REABIERTO', entityType: 'Expediente', entityId: expedienteId, details: { numeroAnterior: previo.numeroRegistro } }, tx);
    } else {
      await tx.registroOficial.create({ data: { expedienteId } });
    }
    await this.notif.notificar(tx, [exp.graduadoId], {
      tipo: 'REGISTRO_PENDIENTE', titulo: 'Título emitido, pendiente de registro oficial',
      mensaje: 'Su título se entregará cuando se confirme su registro ante el órgano rector.', expedienteId, codigo: exp.codigo,
    });
    await this.notif.notificarRol(tx, 'CERTIFICADOR', {
      tipo: 'REGISTRO_PENDIENTE', titulo: 'Título pendiente de registro oficial', mensaje: `Concilie el registro oficial del expediente ${exp.codigo}.`, expedienteId, codigo: exp.codigo,
    });
  }

  // ---------- Registro oficial (título definitivo) ----------

  async registrosPendientes() {
    const rows = await this.prisma.registroOficial.findMany({
      where: { estado: 'PENDIENTE' },
      orderBy: { remitidoAt: 'asc' },
      include: { expediente: { select: { id: true, codigo: true, carrera: true, graduadoId: true, graduado: { select: { fullName: true } } } } },
    });
    const hoy = new Date();
    return Promise.all(
      rows.map(async (r) => {
        const reg = await this.prisma.registroAcademico.findUnique({
          where: { userId_carrera: { userId: r.expediente.graduadoId, carrera: r.expediente.carrera } },
          select: { fechaActa: true },
        });
        const transcurridos = reg?.fechaActa ? diasHabiles(reg.fechaActa, hoy) : null;
        return {
          expedienteId: r.expediente.id,
          codigo: r.expediente.codigo,
          graduado: r.expediente.graduado.fullName,
          carrera: r.expediente.carrera,
          remitidoAt: r.remitidoAt,
          fechaActa: reg?.fechaActa ?? null,
          diasHabilesTranscurridos: transcurridos,
          diasHabilesRestantes: transcurridos === null ? null : TERMINO_REGISTRO_DIAS - transcurridos,
        };
      }),
    );
  }

  /** Conciliación manual del registro oficial (no hay integración con el órgano rector en laboratorio). */
  async confirmarRegistro(s: SessionContext, expedienteId: string, numeroRegistro: string, codigoMfa: string, ip: string | null) {
    const pendiente = await this.prisma.registroOficial.findUnique({ where: { expedienteId }, include: { expediente: true } });
    if (!pendiente) throw new NotFoundException('No hay registro oficial para este expediente');
    if (pendiente.estado !== 'PENDIENTE') throw new ConflictException('El registro oficial ya fue confirmado');
    if (pendiente.expediente.graduadoId === s.userId) throw new ForbiddenException('Segregación de funciones');
    const mfaStep = await this.auth.verificarMfaOperacion(s.userId, codigoMfa, ip);
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.registroOficial.updateMany({
        where: { expedienteId, estado: 'PENDIENTE' },
        data: { estado: 'CONFIRMADO', numeroRegistro, confirmadoAt: new Date(), confirmadoPorId: s.userId },
      });
      if (r.count !== 1) throw new ConflictException('El registro oficial ya fue confirmado');
      await transicionar(tx, expedienteId, 'EMITIDO', 'DISPONIBLE', s.userId, `Registro oficial confirmado (${numeroRegistro})`);
      await this.notif.notificar(tx, [pendiente.expediente.graduadoId], {
        tipo: 'DISPONIBLE', titulo: 'Su título está disponible', mensaje: 'El registro oficial fue confirmado. Puede descargar su título firmado.', expedienteId, codigo: pendiente.expediente.codigo,
      });
      await this.audit.record({ actorId: s.userId, action: 'REGISTRO_OFICIAL_CONFIRMADO', entityType: 'Expediente', entityId: expedienteId, ip, details: { numeroRegistro, mfaStep: mfaStep.toString() } }, tx);
      return { ok: true };
    });
  }

  // ---------- Descarga autenticada ----------

  /** Crea un enlace personal, de un solo uso y 5 minutos. Solo el graduado dueño, y solo si está disponible. */
  async solicitarEnlace(s: SessionContext, recurso: RecursoDescarga, recursoId: string, ip: string | null) {
    if (recurso === 'CERTIFICADO') {
      const c = await this.prisma.certificado.findFirst({ where: { id: recursoId, expediente: { graduadoId: s.userId } }, include: { expediente: true } });
      if (!c) throw new NotFoundException('Certificado no encontrado');
      if (c.estado !== 'VIGENTE') throw new ConflictException('El certificado no está vigente');
      if (c.expediente.estado !== 'DISPONIBLE') {
        throw new ConflictException(
          c.tipo === 'TITULO_DEFINITIVO' ? 'El título se entregará cuando se confirme su registro oficial' : 'El certificado aún no está disponible',
        );
      }
    } else {
      const k = await this.prisma.constancia.findFirst({ where: { id: recursoId, expediente: { graduadoId: s.userId } } });
      if (!k) throw new NotFoundException('Constancia no encontrada');
    }
    const token = randomBytes(32).toString('base64url');
    const e = await this.prisma.enlaceDescarga.create({
      data: { tokenHash: hashToken(token), userId: s.userId, recurso, recursoId, expiraAt: new Date(Date.now() + ENLACE_TTL_MS) },
    });
    await this.audit.record({ actorId: s.userId, action: 'ENLACE_DESCARGA_CREADO', entityType: recurso, entityId: recursoId, ip, details: { enlaceId: e.id } });
    return { url: `/api/descargas/${token}`, expiraAt: e.expiraAt };
  }

  async descargar(s: SessionContext, token: string, ip: string | null) {
    const enlace = await this.prisma.enlaceDescarga.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!enlace || enlace.userId !== s.userId) throw new NotFoundException('Enlace no válido');
    if (enlace.usadoAt) throw new GoneException('El enlace ya fue utilizado. Genere uno nuevo desde el portal');
    if (enlace.expiraAt <= new Date()) throw new GoneException('El enlace caducó. Genere uno nuevo desde el portal');
    // Uso único atómico: si dos peticiones llegan a la vez, solo una gana.
    const r = await this.prisma.enlaceDescarga.updateMany({ where: { id: enlace.id, usadoAt: null }, data: { usadoAt: new Date() } });
    if (r.count !== 1) throw new GoneException('El enlace ya fue utilizado');

    const meta =
      enlace.recurso === 'CERTIFICADO'
        ? await this.prisma.certificado.findUniqueOrThrow({ where: { id: enlace.recursoId }, select: { storageKey: true, sha256: true, codigoVerificacion: true, expediente: { select: { codigo: true } } } })
        : await this.prisma.constancia.findUniqueOrThrow({ where: { id: enlace.recursoId }, select: { storageKey: true, sha256: true, codigoVerificacion: true, expediente: { select: { codigo: true } } } });
    const data = await this.vault.get(meta.storageKey);
    // Integridad antes de entregar: el archivo debe coincidir con la huella registrada.
    if (createHash('sha256').update(data).digest('hex') !== meta.sha256) {
      await this.audit.record({ action: 'INTEGRIDAD_COMPROMETIDA', entityType: enlace.recurso, entityId: enlace.recursoId, ip });
      throw new InternalServerErrorException('El archivo no supera la comprobación de integridad. Se notificó al personal de TI');
    }
    await this.prisma.descarga.create({ data: { userId: s.userId, recurso: enlace.recurso, recursoId: enlace.recursoId, ip } });
    await this.audit.record({ actorId: s.userId, action: 'DESCARGA', entityType: enlace.recurso, entityId: enlace.recursoId, ip, details: { sha256: meta.sha256 } });
    const prefijo = enlace.recurso === 'CERTIFICADO' ? 'certificado' : 'constancia';
    return { data, filename: `${prefijo}-${meta.expediente.codigo}.pdf` };
  }

  // ---------- Constancia de recepción (innovación 3) ----------

  async encolarConstancia(tx: Tx, expedienteId: string) {
    await tx.trabajoConstancia.create({ data: { expedienteId } });
  }

  async procesarConstancias(): Promise<number> {
    if (this.ocupado) return 0;
    this.ocupado = true;
    let n = 0;
    try {
      for (;;) {
        const ahora = new Date();
        const huerfano = new Date(ahora.getTime() - 5 * 60 * 1000);
        const t = await this.prisma.$transaction(async (tx) => {
          // Incluye trabajos huérfanos (EN_PROCESO sin avance por más de 5 minutos tras una caída).
          const rows = await tx.$queryRaw<{ id: string; expedienteId: string; intentos: number }[]>`
            SELECT id, "expedienteId", intentos FROM "TrabajoConstancia"
            WHERE (estado = 'PENDIENTE' AND "disponibleAt" <= ${ahora}) OR (estado = 'EN_PROCESO' AND "updatedAt" < ${huerfano})
            ORDER BY "createdAt" LIMIT 1 FOR UPDATE SKIP LOCKED`;
          if (!rows[0]) return null;
          await tx.trabajoConstancia.update({ where: { id: rows[0].id }, data: { estado: 'EN_PROCESO', intentos: { increment: 1 } } });
          return { ...rows[0], intentos: rows[0].intentos + 1 };
        });
        if (!t) break;
        await this.generarConstancia(t.id, t.expedienteId, t.intentos);
        n++;
      }
    } finally {
      this.ocupado = false;
    }
    return n;
  }

  private async generarConstancia(trabajoId: string, expedienteId: string, intento: number) {
    try {
      const exp = await this.prisma.expediente.findUniqueOrThrow({ where: { id: expedienteId }, include: { graduado: true } });
      const politica = await this.prisma.politicaCriptografica.findFirstOrThrow({ orderBy: { version: 'desc' } });
      const codigoVerificacion = nuevoCodigoVerificacion();
      const pdf = await generarConstanciaPdf({
        nombre: exp.graduado.fullName,
        codigoExpediente: exp.codigo,
        tramite: TIPO_LABEL[exp.tipo],
        recibidaAt: exp.enviadoAt ?? new Date(),
        codigoVerificacion,
        urlVerificacion: `${this.config.publicVerifyBase}/verificar/${codigoVerificacion}`,
      });
      const firmado = await this.firma.firmar(politica.perfil, pdf, 'Constancia de recepción de solicitud', 'Secretaría Académica (laboratorio)');
      const v = await this.firma.verificar(firmado.pdf);
      const f = v.firmas?.[0];
      if (!v.valido || !f?.selloTiempo) throw new Error('La firma de la constancia no superó la verificación');
      const sha256 = createHash('sha256').update(firmado.pdf).digest('hex');
      const storageKey = await this.vault.put(firmado.pdf, 'emitidos');
      await this.prisma.$transaction(async (tx) => {
        const k = await tx.constancia.create({
          data: { expedienteId, codigoVerificacion, sha256, tamano: firmado.pdf.length, storageKey, perfil: firmado.perfil, certificadoSerie: firmado.certificado.serie, selloTiempo: new Date(f.selloTiempo!.fecha) },
        });
        await tx.trabajoConstancia.update({ where: { id: trabajoId }, data: { estado: 'COMPLETADO', ultimoError: null } });
        await this.notif.notificar(tx, [exp.graduadoId], {
          tipo: 'CONSTANCIA', titulo: 'Constancia de recepción disponible', mensaje: 'Puede descargar la constancia firmada de que la universidad recibió su solicitud.', expedienteId, codigo: exp.codigo, correo: false,
        });
        await this.audit.record({ action: 'CONSTANCIA_EMITIDA', entityType: 'Constancia', entityId: k.id, details: { expedienteId, sha256 } }, tx);
      });
    } catch (e) {
      const msg = String((e as Error).message).slice(0, 500);
      await this.prisma.trabajoConstancia.update({
        where: { id: trabajoId },
        data: { estado: intento >= 5 ? 'FALLIDO' : 'PENDIENTE', ultimoError: msg, disponibleAt: new Date(Date.now() + 2 ** intento * 5000) },
      });
      this.log.warn(`Constancia ${expedienteId}: ${msg}`);
    }
  }
}
