import { ConflictException, Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import * as QRCode from 'qrcode';
import { AppConfig, APP_CONFIG } from '../config';
import { AuditService } from '../audit/audit.service';
import { decryptString, encryptString } from '../common/crypto/data-encryption';
import { PrismaService } from '../prisma/prisma.service';
import { hashPassword, verifyPassword } from './password';
import { SessionService } from './session.service';
import { generateSecret, otpauthUri, verifyTotp } from './totp';

export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MS = 15 * 60 * 1000;
const GENERIC_LOGIN_ERROR = 'Credenciales inválidas o cuenta bloqueada temporalmente';
const ISSUER = 'ESPE Certificados';

interface ClientInfo {
  ip: string | null;
  userAgent: string | null;
}

@Injectable()
export class AuthService {
  // Hash de relleno para igualar el tiempo de respuesta cuando el usuario no existe.
  private dummyHash: Promise<string> = hashPassword('relleno-no-valido-' + Date.now());

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Paso 1: contraseña. Crea una sesión previa a MFA que solo permite completar el segundo factor. */
  async login(email: string, password: string, client: ClientInfo) {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    if (!user || !user.active) {
      await verifyPassword(password, await this.dummyHash);
      await this.audit.record({ action: 'LOGIN_FALLIDO', ip: client.ip, details: { motivo: 'usuario_inexistente' } });
      throw new UnauthorizedException(GENERIC_LOGIN_ERROR);
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      await this.audit.record({ actorId: user.id, action: 'LOGIN_BLOQUEADO', ip: client.ip });
      throw new UnauthorizedException(GENERIC_LOGIN_ERROR);
    }
    if (!(await verifyPassword(password, user.passwordHash))) {
      await this.registerFailure(user.id, user.failedAttempts, 'contrasena', client.ip);
      throw new UnauthorizedException(GENERIC_LOGIN_ERROR);
    }
    const { token, session } = await this.sessions.create(user.id, { mfaVerified: false, ...client });
    await this.audit.record({ actorId: user.id, action: 'LOGIN_PASO_CONTRASENA_OK', ip: client.ip });
    return { token, session, mfaEnrolled: user.mfaEnabled };
  }

  /** Primer ingreso: genera el secreto TOTP (cifrado en reposo) y el QR para la app autenticadora. */
  async mfaSetup(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.mfaEnabled) throw new ConflictException('La cuenta ya tiene MFA activo');
    const secret = generateSecret();
    await this.prisma.user.update({
      where: { id: userId },
      data: { mfaSecretEnc: encryptString(secret, this.config.dataEncryptionKey) },
    });
    const uri = otpauthUri(secret, user.email, ISSUER);
    return { otpauthUri: uri, qrDataUrl: await QRCode.toDataURL(uri), secret };
  }

  /** Confirma el enrolamiento con un primer código y eleva la sesión. */
  async mfaActivate(sessionId: string, userId: string, code: string, client: ClientInfo) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.mfaEnabled) throw new ConflictException('La cuenta ya tiene MFA activo');
    if (!user.mfaSecretEnc) throw new NotFoundException('Primero genere el código QR de enrolamiento');
    const step = verifyTotp(decryptString(user.mfaSecretEnc, this.config.dataEncryptionKey), code);
    if (step === null) {
      await this.registerFailure(user.id, user.failedAttempts, 'mfa_enrolamiento', client.ip);
      throw new UnauthorizedException('Código MFA incorrecto');
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { mfaEnabled: true, lastTotpStep: step, failedAttempts: 0, lockedUntil: null },
    });
    await this.audit.record({ actorId: userId, action: 'MFA_ACTIVADO', ip: client.ip });
    return this.elevate(sessionId, userId, client);
  }

  /** Paso 2: código TOTP. Rechaza códigos reutilizados y bloquea tras varios intentos. */
  async mfaVerify(sessionId: string, userId: string, code: string, client: ClientInfo) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.mfaEnabled || !user.mfaSecretEnc) throw new UnauthorizedException('La cuenta no tiene MFA activo');
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      await this.sessions.revoke(sessionId);
      throw new UnauthorizedException(GENERIC_LOGIN_ERROR);
    }
    const step = verifyTotp(decryptString(user.mfaSecretEnc, this.config.dataEncryptionKey), code);
    const replay = step !== null && user.lastTotpStep !== null && step <= user.lastTotpStep;
    if (step === null || replay) {
      await this.registerFailure(user.id, user.failedAttempts, replay ? 'mfa_reutilizado' : 'mfa', client.ip);
      throw new UnauthorizedException('Código MFA incorrecto o ya utilizado');
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { lastTotpStep: step, failedAttempts: 0, lockedUntil: null },
    });
    await this.audit.record({ actorId: userId, action: 'LOGIN_EXITOSO', ip: client.ip });
    return this.elevate(sessionId, userId, client);
  }

  /**
   * MFA para operaciones críticas (aprobar, firmar): exige un código TOTP nuevo aunque la sesión
   * ya esté verificada. Aplica la misma protección contra reutilización y bloqueo por intentos.
   * Devuelve el paso TOTP aceptado como evidencia.
   */
  async verificarMfaOperacion(userId: string, code: string, ip: string | null): Promise<bigint> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.mfaEnabled || !user.mfaSecretEnc) throw new UnauthorizedException('La cuenta no tiene MFA activo');
    if (user.lockedUntil && user.lockedUntil > new Date()) throw new UnauthorizedException(GENERIC_LOGIN_ERROR);
    const step = verifyTotp(decryptString(user.mfaSecretEnc, this.config.dataEncryptionKey), code);
    const replay = step !== null && user.lastTotpStep !== null && step <= user.lastTotpStep;
    if (step === null || replay) {
      await this.registerFailure(user.id, user.failedAttempts, replay ? 'mfa_operacion_reutilizado' : 'mfa_operacion', ip);
      throw new UnauthorizedException(
        replay ? 'Ese código ya se usó. Espere el siguiente código de su aplicación.' : 'Código MFA incorrecto',
      );
    }
    await this.prisma.user.update({ where: { id: userId }, data: { lastTotpStep: step, failedAttempts: 0 } });
    return step;
  }

  async logout(sessionId: string, userId: string, ip: string | null) {
    await this.sessions.revoke(sessionId);
    await this.audit.record({ actorId: userId, action: 'LOGOUT', ip });
  }

  async listSessions(userId: string, currentSessionId: string) {
    const rows = await this.prisma.session.findMany({
      where: { userId, revokedAt: null, mfaVerified: true, expiresAt: { gt: new Date() } },
      orderBy: { lastSeenAt: 'desc' },
      select: { id: true, ip: true, userAgent: true, createdAt: true, lastSeenAt: true, expiresAt: true },
    });
    return rows.map((s) => ({ ...s, current: s.id === currentSessionId }));
  }

  async revokeSession(userId: string, sessionId: string, ip: string | null) {
    const s = await this.prisma.session.findFirst({ where: { id: sessionId, userId } });
    // Una sesión ajena responde igual que una inexistente (no revela información).
    if (!s) throw new NotFoundException('Sesión no encontrada');
    await this.sessions.revoke(sessionId);
    await this.audit.record({ actorId: userId, action: 'SESION_REVOCADA', entityType: 'Session', entityId: sessionId, ip });
  }

  /** Sustituye la sesión previa a MFA por una nueva (rotación de token contra fijación de sesión). */
  private async elevate(preSessionId: string, userId: string, client: ClientInfo) {
    await this.sessions.revoke(preSessionId);
    return this.sessions.create(userId, { mfaVerified: true, ...client });
  }

  private async registerFailure(userId: string, current: number, motivo: string, ip: string | null) {
    const attempts = current + 1;
    const lock = attempts >= MAX_FAILED_ATTEMPTS;
    await this.prisma.user.update({
      where: { id: userId },
      data: { failedAttempts: lock ? 0 : attempts, lockedUntil: lock ? new Date(Date.now() + LOCK_MS) : undefined },
    });
    await this.audit.record({
      actorId: userId,
      action: lock ? 'CUENTA_BLOQUEADA' : 'LOGIN_FALLIDO',
      ip,
      details: { motivo, intentos: attempts },
    });
  }
}
