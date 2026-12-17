import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { randomBytes } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { hashPassword, passwordPolicyError } from '../auth/password';
import { hashToken, SessionService } from '../auth/session.service';
import { SessionContext } from '../common/security/decorators';
import { AppConfig, APP_CONFIG } from '../config';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import { PrismaService } from '../prisma/prisma.service';

/** Marca de cuenta sin contraseña: no es un hash scrypt válido, así que ningún login la acepta. */
export const SIN_CONTRASENA = 'pendiente-de-activacion';
export const ACTIVACION_TTL_MS = 30 * 60 * 1000;
export const INVITACION_TTL_MS = 24 * 60 * 60 * 1000;
/** Respuesta idéntica exista o no la persona: impide averiguar quién está registrado. */
export const MENSAJE_ACTIVACION = 'Si sus datos constan en el registro académico, recibirá un enlace en su correo institucional. Caduca en 30 minutos.';

type PersonalRol = Extract<Role, 'OPERADOR' | 'CERTIFICADOR'>;

interface ClientInfo {
  ip: string | null;
  userAgent: string | null;
}

/**
 * Registro seguro de cuentas sin intervención de TI:
 * - Graduados: activan su cuenta si constan en el registro académico (cédula + correo institucional)
 *   y demuestran acceso a ese correo con un enlace de un solo uso.
 * - Personal: un certificador invita o da de baja con MFA; si el afectado es CERTIFICADOR, otro
 *   certificador distinto debe aprobar (doble control).
 * En ambos casos el titular crea su propia contraseña y enrola su MFA; nadie más la conoce.
 */
@Injectable()
export class CuentasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly notif: NotificacionesService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  // ---------------- Activación de graduados ----------------

  async solicitarActivacion(cedula: string, email: string, ip: string | null) {
    const user = await this.prisma.user.findFirst({
      where: { cedula, email: email.toLowerCase(), role: 'GRADUADO', active: true, passwordHash: SIN_CONTRASENA },
    });
    if (!user) {
      await this.audit.record({ action: 'ACTIVACION_SIN_COINCIDENCIA', ip });
      return { mensaje: MENSAJE_ACTIVACION };
    }
    const token = await this.nuevoToken(user.id, 'ACTIVACION', ACTIVACION_TTL_MS);
    await this.audit.record({ actorId: user.id, action: 'ACTIVACION_SOLICITADA', entityType: 'User', entityId: user.id, ip });
    // Sin esperar el SMTP: el tiempo de respuesta no revela si la persona existe.
    void this.notif.enviarDirecto(
      user.email,
      'Active su cuenta de certificados académicos',
      `Hola ${user.fullName}:\n\nPara activar su cuenta abra este enlace (un solo uso, caduca en 30 minutos):\n${this.enlace(token)}\n\n` +
        'Allí creará su contraseña y enrolará su aplicación autenticadora (MFA).\nSi usted no lo solicitó, ignore este mensaje.',
    );
    return { mensaje: MENSAJE_ACTIVACION };
  }

  /** Crea la contraseña con un enlace válido y abre una sesión previa a MFA para enrolar el segundo factor. */
  async completar(token: string, password: string, client: ClientInfo) {
    const policy = passwordPolicyError(password);
    if (policy) throw new BadRequestException(policy);
    const passwordHash = await hashPassword(password);
    const ahora = new Date();
    const user = await this.prisma.$transaction(async (tx) => {
      const t = await tx.tokenCuenta.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
      if (!t || t.usadoAt || t.expiresAt <= ahora || !t.user.active || t.user.passwordHash !== SIN_CONTRASENA) {
        throw new BadRequestException('El enlace no es válido, ya se usó o caducó. Solicite uno nuevo.');
      }
      // Marca de uso condicional: dos peticiones simultáneas no pueden usar el mismo enlace.
      const usado = await tx.tokenCuenta.updateMany({ where: { id: t.id, usadoAt: null }, data: { usadoAt: ahora } });
      if (usado.count !== 1) throw new BadRequestException('El enlace no es válido, ya se usó o caducó. Solicite uno nuevo.');
      const u = await tx.user.update({ where: { id: t.userId }, data: { passwordHash, activadoAt: ahora, failedAttempts: 0, lockedUntil: null } });
      await this.audit.record({ actorId: u.id, action: t.tipo === 'ACTIVACION' ? 'CUENTA_ACTIVADA' : 'INVITACION_ACEPTADA', entityType: 'User', entityId: u.id, ip: client.ip }, tx);
      return u;
    });
    const { token: sesion, session } = await this.sessions.create(user.id, { mfaVerified: false, ...client });
    return { sesion, csrfToken: session.csrfToken };
  }

  // ---------------- Personal (solo CERTIFICADOR) ----------------

  async listarPersonal() {
    const [personal, movimientos] = await Promise.all([
      this.prisma.user.findMany({
        where: { role: { in: ['OPERADOR', 'CERTIFICADOR'] } },
        orderBy: [{ role: 'asc' }, { fullName: 'asc' }],
        select: { id: true, email: true, fullName: true, role: true, active: true, activadoAt: true, mfaEnabled: true, createdAt: true },
      }),
      this.prisma.movimientoPersonal.findMany({
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          id: true, tipo: true, role: true, email: true, fullName: true, motivo: true, estado: true, motivoRechazo: true, createdAt: true, decididoAt: true,
          solicitante: { select: { id: true, fullName: true } },
          aprobador: { select: { fullName: true } },
        },
      }),
    ]);
    return {
      personal: personal.map((p) => ({ ...p, estado: !p.active ? 'BAJA' : p.activadoAt ? (p.mfaEnabled ? 'ACTIVO' : 'SIN_MFA') : 'INVITADO' })),
      movimientos,
    };
  }

  async invitar(s: SessionContext, email: string, fullName: string, role: PersonalRol, motivo: string, codigoMfa: string, ip: string | null) {
    const correo = email.toLowerCase();
    const step = await this.auth.verificarMfaOperacion(s.userId, codigoMfa, ip);
    const mov = await this.prisma.$transaction(async (tx) => {
      if (await tx.user.findUnique({ where: { email: correo } })) throw new ConflictException('Ya existe una cuenta con ese correo');
      if (await tx.movimientoPersonal.findFirst({ where: { email: correo, tipo: 'ALTA', estado: 'PENDIENTE_APROBACION' } })) {
        throw new ConflictException('Ya hay una invitación pendiente para ese correo');
      }
      const m = await tx.movimientoPersonal.create({
        data: { tipo: 'ALTA', role, email: correo, fullName, motivo, estado: 'PENDIENTE_APROBACION', solicitanteId: s.userId, mfaStepSolicitante: step },
      });
      await this.audit.record({ actorId: s.userId, action: 'PERSONAL_ALTA_SOLICITADA', entityType: 'MovimientoPersonal', entityId: m.id, ip, details: { role, email: correo } }, tx);
      return m;
    });
    // Operador: se aplica de inmediato. Certificador: espera a un segundo certificador.
    if (role === 'OPERADOR') return this.aplicar(mov.id, null, null, ip);
    await this.avisarCertificadores(s.userId, `Alta de certificador por aprobar: ${fullName}`);
    return { id: mov.id, estado: 'PENDIENTE_APROBACION' as const };
  }

  async darDeBaja(s: SessionContext, userId: string, motivo: string, codigoMfa: string, ip: string | null) {
    if (userId === s.userId) throw new ForbiddenException('No puede darse de baja a sí mismo');
    const step = await this.auth.verificarMfaOperacion(s.userId, codigoMfa, ip);
    const mov = await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.findUnique({ where: { id: userId } });
      if (!u || u.role === 'GRADUADO') throw new NotFoundException('Persona no encontrada');
      if (!u.active) throw new ConflictException('La cuenta ya está dada de baja');
      if (await tx.movimientoPersonal.findFirst({ where: { userId, estado: 'PENDIENTE_APROBACION' } })) {
        throw new ConflictException('Ya hay un movimiento pendiente para esa persona');
      }
      const m = await tx.movimientoPersonal.create({
        data: { tipo: 'BAJA', role: u.role, email: u.email, fullName: u.fullName, motivo, estado: 'PENDIENTE_APROBACION', userId, solicitanteId: s.userId, mfaStepSolicitante: step },
      });
      await this.audit.record({ actorId: s.userId, action: 'PERSONAL_BAJA_SOLICITADA', entityType: 'MovimientoPersonal', entityId: m.id, ip, details: { userId } }, tx);
      return m;
    });
    if (mov.role === 'OPERADOR') return this.aplicar(mov.id, null, null, ip);
    await this.avisarCertificadores(s.userId, `Baja de certificador por aprobar: ${mov.fullName}`);
    return { id: mov.id, estado: 'PENDIENTE_APROBACION' as const };
  }

  /** Doble control: otro certificador (≠ solicitante y ≠ afectado) aprueba o rechaza con MFA. */
  async decidir(s: SessionContext, id: string, aprobar: boolean, motivoRechazo: string | undefined, codigoMfa: string, ip: string | null) {
    const mov = await this.prisma.movimientoPersonal.findUnique({ where: { id } });
    if (!mov) throw new NotFoundException('Movimiento no encontrado');
    if (mov.estado !== 'PENDIENTE_APROBACION') throw new ConflictException('El movimiento ya fue decidido');
    if (mov.solicitanteId === s.userId || mov.userId === s.userId) {
      throw new ForbiddenException('Doble control: debe decidir un certificador distinto al que lo solicitó y al afectado');
    }
    if (!aprobar && (!motivoRechazo || motivoRechazo.trim().length < 10)) throw new BadRequestException('Indique el motivo del rechazo (mínimo 10 caracteres)');
    const step = await this.auth.verificarMfaOperacion(s.userId, codigoMfa, ip);
    if (aprobar) return this.aplicar(id, s.userId, step, ip);
    const r = await this.prisma.movimientoPersonal.updateMany({
      where: { id, estado: 'PENDIENTE_APROBACION' },
      data: { estado: 'RECHAZADO', aprobadorId: s.userId, mfaStepAprobador: step, motivoRechazo, decididoAt: new Date() },
    });
    if (r.count !== 1) throw new ConflictException('El movimiento ya fue decidido');
    await this.audit.record({ actorId: s.userId, action: 'PERSONAL_MOVIMIENTO_RECHAZADO', entityType: 'MovimientoPersonal', entityId: id, ip });
    return { id, estado: 'RECHAZADO' as const };
  }

  private async aplicar(id: string, aprobadorId: string | null, mfaStepAprobador: bigint | null, ip: string | null) {
    let token: string | null = null;
    const mov = await this.prisma.$transaction(async (tx) => {
      const r = await tx.movimientoPersonal.updateMany({
        where: { id, estado: 'PENDIENTE_APROBACION' },
        data: { estado: 'APLICADO', aprobadorId, mfaStepAprobador, decididoAt: new Date() },
      });
      if (r.count !== 1) throw new ConflictException('El movimiento ya fue decidido');
      const m = await tx.movimientoPersonal.findUniqueOrThrow({ where: { id } });
      if (m.tipo === 'ALTA') {
        if (await tx.user.findUnique({ where: { email: m.email } })) throw new ConflictException('Ya existe una cuenta con ese correo');
        const u = await tx.user.create({ data: { email: m.email, fullName: m.fullName, role: m.role, passwordHash: SIN_CONTRASENA } });
        await tx.movimientoPersonal.update({ where: { id }, data: { userId: u.id } });
        token = await this.nuevoToken(u.id, 'INVITACION', INVITACION_TTL_MS, tx);
      } else {
        await this.desactivar(tx, m.userId!, m.role);
      }
      await this.audit.record({ actorId: aprobadorId ?? m.solicitanteId, action: `PERSONAL_${m.tipo}_APLICADA`, entityType: 'MovimientoPersonal', entityId: id, ip, details: { role: m.role } }, tx);
      return m;
    });
    if (token) {
      await this.notif.enviarDirecto(
        mov.email,
        'Invitación al sistema de certificados académicos',
        `Hola ${mov.fullName}:\n\nLa universidad le dio acceso como ${mov.role === 'OPERADOR' ? 'Operador académico' : 'Certificador'}.\n` +
          `Cree su contraseña con este enlace (un solo uso, caduca en 24 horas):\n${this.enlace(token)}\n\nLuego enrolará su aplicación autenticadora (MFA).`,
      );
    }
    return { id, estado: 'APLICADO' as const };
  }

  /** Baja: la cuenta queda inactiva y se cierran todas sus sesiones. Nunca se deja el sistema sin certificadores. */
  private async desactivar(tx: Prisma.TransactionClient, userId: string, role: Role) {
    if (role === 'CERTIFICADOR') {
      const activos = await tx.user.count({ where: { role: 'CERTIFICADOR', active: true, id: { not: userId } } });
      if (activos < 2) throw new ConflictException('Deben quedar al menos dos certificadores activos (doble control)');
    }
    await tx.user.update({ where: { id: userId }, data: { active: false } });
    await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    await tx.tokenCuenta.updateMany({ where: { userId, usadoAt: null }, data: { usadoAt: new Date() } });
  }

  private async avisarCertificadores(excepto: string, titulo: string) {
    await this.prisma.$transaction(async (tx) => {
      const ids = (await tx.user.findMany({ where: { role: 'CERTIFICADOR', active: true, id: { not: excepto } }, select: { id: true } })).map((u) => u.id);
      await this.notif.notificar(tx, ids, { tipo: 'PERSONAL', titulo, mensaje: 'Revise la sección Personal: requiere la aprobación de otro certificador con MFA.' });
    });
  }

  private async nuevoToken(userId: string, tipo: 'ACTIVACION' | 'INVITACION', ttl: number, tx: Prisma.TransactionClient = this.prisma) {
    // Un enlace nuevo invalida los anteriores no usados.
    await tx.tokenCuenta.updateMany({ where: { userId, usadoAt: null }, data: { usadoAt: new Date() } });
    const token = randomBytes(32).toString('base64url');
    await tx.tokenCuenta.create({ data: { userId, tipo, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + ttl) } });
    return token;
  }

  /** El token va en el fragmento (#): el navegador no lo envía al servidor ni queda en registros del proxy. */
  private enlace(token: string) {
    return `${this.config.publicPortalBase}/activar#t=${token}`;
  }
}
