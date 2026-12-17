import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { Role } from '@prisma/client';

export const IS_PUBLIC = 'isPublic';
export const ALLOW_PRE_MFA = 'allowPreMfa';
export const ROLES = 'roles';

/** Ruta accesible sin sesión (p. ej. login o verificación pública). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Ruta accesible con sesión que todavía no completó el segundo factor. */
export const AllowPreMfa = () => SetMetadata(ALLOW_PRE_MFA, true);
/** Restringe la ruta a los roles indicados (comprobado en servidor por RolesGuard). */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export interface SessionContext {
  sessionId: string;
  userId: string;
  role: Role;
  email: string;
  fullName: string;
  mfaVerified: boolean;
  mfaEnabled: boolean;
  csrfToken: string;
}

export const CurrentSession = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): SessionContext => ctx.switchToHttp().getRequest().session,
);

export const ClientIp = createParamDecorator((_: unknown, ctx: ExecutionContext): string | null => {
  const req = ctx.switchToHttp().getRequest();
  return req.ip ?? null;
});
