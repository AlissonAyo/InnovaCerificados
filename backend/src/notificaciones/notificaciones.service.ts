import { Inject, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { createTransport, Transporter } from 'nodemailer';
import { AppConfig, APP_CONFIG } from '../config';
import { PrismaService } from '../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

export interface Aviso {
  tipo: string;
  titulo: string;
  mensaje: string;
  expedienteId?: string;
  /** Código de seguimiento para el asunto del correo (no es un dato personal). */
  codigo?: string;
  correo?: boolean;
}

const MAX_INTENTOS_CORREO = 5;

/**
 * Notificaciones en el portal y aviso por correo.
 * El correo NUNCA lleva adjuntos ni datos académicos: solo avisa y remite al portal con MFA
 * (el correo no es prueba de identidad ni de lectura).
 */
@Injectable()
export class NotificacionesService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Notificaciones');
  private timer: NodeJS.Timeout | null = null;
  private ocupado = false;
  private transport: Transporter;

  constructor(private readonly prisma: PrismaService, @Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.transport = createTransport({ host: config.smtpHost, port: config.smtpPort, secure: false, ignoreTLS: !config.isProduction });
  }

  onModuleInit() {
    if (this.config.emisionWorker) this.timer = setInterval(() => void this.enviarPendientes(), 5000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async notificar(tx: Tx, userIds: (string | null | undefined)[], aviso: Aviso) {
    const ids = [...new Set(userIds.filter((x): x is string => !!x))];
    if (ids.length === 0) return;
    const usuarios = await tx.user.findMany({ where: { id: { in: ids }, active: true }, select: { id: true, email: true } });
    await tx.notificacion.createMany({
      data: usuarios.map((u) => ({ userId: u.id, tipo: aviso.tipo, titulo: aviso.titulo, mensaje: aviso.mensaje, expedienteId: aviso.expedienteId })),
    });
    if (aviso.correo !== false) {
      await tx.correoSaliente.createMany({
        data: usuarios.map((u) => ({
          para: u.email,
          asunto: `${aviso.titulo}${aviso.codigo ? ` (${aviso.codigo})` : ''}`,
          texto:
            `${aviso.titulo}.\n\nTiene una novedad en el sistema de certificados${aviso.codigo ? ` sobre el trámite ${aviso.codigo}` : ''}.\n` +
            `Ingrese al portal con su usuario y su segundo factor (MFA) para ver el detalle:\n${this.config.publicPortalBase}/login\n\n` +
            'Por seguridad, este correo no incluye documentos ni datos académicos. Si no reconoce este aviso, ignórelo.',
        })),
      });
    }
  }

  async notificarRol(tx: Tx, role: Role, aviso: Aviso) {
    const ids = (await tx.user.findMany({ where: { role, active: true }, select: { id: true } })).map((u) => u.id);
    await this.notificar(tx, ids, aviso);
  }

  async listar(userId: string) {
    const [noLeidas, items] = await this.prisma.$transaction([
      this.prisma.notificacion.count({ where: { userId, leidaAt: null } }),
      this.prisma.notificacion.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 30,
        select: { id: true, tipo: true, titulo: true, mensaje: true, expedienteId: true, leidaAt: true, createdAt: true },
      }),
    ]);
    return { noLeidas, items };
  }

  async marcarLeida(userId: string, id: string) {
    const r = await this.prisma.notificacion.updateMany({ where: { id, userId, leidaAt: null }, data: { leidaAt: new Date() } });
    if (r.count === 0 && !(await this.prisma.notificacion.findFirst({ where: { id, userId } }))) {
      throw new NotFoundException('Notificación no encontrada');
    }
    return { ok: true };
  }

  async marcarTodas(userId: string) {
    await this.prisma.notificacion.updateMany({ where: { userId, leidaAt: null }, data: { leidaAt: new Date() } });
    return { ok: true };
  }

  /**
   * Correo con un enlace secreto (activación o invitación): se envía directo y NO se guarda en la
   * bandeja de salida, para que el enlace no quede legible en la base de datos. Sin reintentos:
   * si falla, el titular puede pedir otro enlace.
   */
  async enviarDirecto(para: string, asunto: string, texto: string): Promise<boolean> {
    try {
      await this.transport.sendMail({ from: this.config.mailFrom, to: para, subject: asunto, text: texto });
      return true;
    } catch (e) {
      this.log.warn(`No se pudo enviar el correo de cuenta: ${(e as Error).message}`);
      return false;
    }
  }

  /** Envía la bandeja de salida con reintentos (fallos del SMTP no bloquean el trámite). */
  async enviarPendientes(): Promise<number> {
    if (this.ocupado) return 0;
    this.ocupado = true;
    let n = 0;
    try {
      const lote = await this.prisma.correoSaliente.findMany({
        where: { estado: 'PENDIENTE', disponibleAt: { lte: new Date() } },
        orderBy: { createdAt: 'asc' },
        take: 20,
      });
      for (const c of lote) {
        try {
          await this.transport.sendMail({ from: this.config.mailFrom, to: c.para, subject: c.asunto, text: c.texto });
          await this.prisma.correoSaliente.update({ where: { id: c.id }, data: { estado: 'ENVIADO', enviadoAt: new Date(), intentos: { increment: 1 } } });
          n++;
        } catch (e) {
          const intentos = c.intentos + 1;
          await this.prisma.correoSaliente.update({
            where: { id: c.id },
            data: {
              intentos,
              estado: intentos >= MAX_INTENTOS_CORREO ? 'FALLIDO' : 'PENDIENTE',
              ultimoError: String((e as Error).message).slice(0, 300),
              disponibleAt: new Date(Date.now() + 2 ** intentos * 10_000),
            },
          });
          this.log.warn(`No se pudo enviar el correo ${c.id}: ${(e as Error).message}`);
        }
      }
    } finally {
      this.ocupado = false;
    }
    return n;
  }
}
