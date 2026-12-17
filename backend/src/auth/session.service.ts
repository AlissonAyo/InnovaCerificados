import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';

export const SESSION_COOKIE = 'sid';
/** Sesión previa a MFA: solo sirve para completar el segundo factor. */
export const PRE_MFA_TTL_MS = 5 * 60 * 1000;
/** Inactividad máxima de una sesión completa. */
export const IDLE_TTL_MS = 30 * 60 * 1000;
/** Duración absoluta máxima de una sesión completa. */
export const ABSOLUTE_TTL_MS = 8 * 60 * 60 * 1000;

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class SessionService {
  constructor(private readonly prisma: PrismaService) {}

  async create(userId: string, opts: { mfaVerified: boolean; ip?: string | null; userAgent?: string | null }) {
    const token = randomBytes(32).toString('base64url');
    const csrfToken = randomBytes(32).toString('base64url');
    const ttl = opts.mfaVerified ? ABSOLUTE_TTL_MS : PRE_MFA_TTL_MS;
    const session = await this.prisma.session.create({
      data: {
        tokenHash: hashToken(token),
        csrfToken,
        userId,
        mfaVerified: opts.mfaVerified,
        ip: opts.ip ?? null,
        userAgent: opts.userAgent?.slice(0, 300) ?? null,
        expiresAt: new Date(Date.now() + ttl),
      },
    });
    return { token, session };
  }

  async findValid(token: string) {
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: true },
    });
    if (!session || session.revokedAt || !session.user.active) return null;
    const now = Date.now();
    if (session.expiresAt.getTime() <= now) return null;
    if (session.mfaVerified && session.lastSeenAt.getTime() + IDLE_TTL_MS <= now) return null;
    return session;
  }

  async touch(sessionId: string, lastSeenAt: Date) {
    // Evita escribir en cada petición: solo si pasó más de un minuto.
    if (Date.now() - lastSeenAt.getTime() < 60_000) return;
    await this.prisma.session.update({ where: { id: sessionId }, data: { lastSeenAt: new Date() } });
  }

  async revoke(sessionId: string) {
    await this.prisma.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
