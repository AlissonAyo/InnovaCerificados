import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';
import { timingSafeEqual } from 'crypto';
import { SESSION_COOKIE, SessionService } from '../../auth/session.service';
import { ALLOW_PRE_MFA, IS_PUBLIC, ROLES, SessionContext } from './decorators';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/**
 * Guard global: exige sesión válida con MFA completado (salvo rutas @Public / @AllowPreMfa)
 * y token CSRF en métodos que modifican datos.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly sessions: SessionService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest();
    const token: string | undefined = req.cookies?.[SESSION_COOKIE];
    if (!token) throw new UnauthorizedException('Sesión requerida');

    const session = await this.sessions.findValid(token);
    if (!session) throw new UnauthorizedException('Sesión inválida o expirada');

    const allowPreMfa = this.reflector.getAllAndOverride<boolean>(ALLOW_PRE_MFA, targets);
    if (!session.mfaVerified && !allowPreMfa) {
      throw new UnauthorizedException('Debe completar la verificación MFA');
    }

    if (!SAFE_METHODS.has(req.method)) {
      const header = req.headers['x-csrf-token'];
      if (typeof header !== 'string' || !safeEqual(header, session.csrfToken)) {
        throw new ForbiddenException('Token CSRF inválido');
      }
    }

    const context: SessionContext = {
      sessionId: session.id,
      userId: session.userId,
      role: session.user.role,
      email: session.user.email,
      fullName: session.user.fullName,
      mfaVerified: session.mfaVerified,
      mfaEnabled: session.user.mfaEnabled,
      csrfToken: session.csrfToken,
    };
    req.session = context;
    if (session.mfaVerified) await this.sessions.touch(session.id, session.lastSeenAt);
    return true;
  }
}

/** Control de acceso basado en roles, siempre evaluado en servidor. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES, [ctx.getHandler(), ctx.getClass()]);
    if (!roles || roles.length === 0) return true;
    const session: SessionContext | undefined = ctx.switchToHttp().getRequest().session;
    if (!session || !roles.includes(session.role)) {
      throw new ForbiddenException('No tiene permisos para esta operación');
    }
    return true;
  }
}
