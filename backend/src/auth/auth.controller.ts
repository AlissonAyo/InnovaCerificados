import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsEmail, IsString, Length, Matches, MaxLength } from 'class-validator';
import type { Request, Response } from 'express';
import { AppConfig, APP_CONFIG } from '../config';
import { AllowPreMfa, ClientIp, CurrentSession, Public, SessionContext } from '../common/security/decorators';
import { AuthService } from './auth.service';
import { ABSOLUTE_TTL_MS, PRE_MFA_TTL_MS, SESSION_COOKIE } from './session.service';

export class LoginDto {
  @IsEmail({}, { message: 'Correo inválido' })
  @MaxLength(254)
  email: string;

  @IsString()
  @Length(1, 128)
  password: string;
}

export class MfaCodeDto {
  @Matches(/^\d{6}$/, { message: 'El código debe tener 6 dígitos' })
  code: string;
}

// Límite estricto en endpoints de autenticación (además del límite global).
const AUTH_THROTTLE = { default: { limit: 10, ttl: 60_000 } };

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.login(dto.email, dto.password, this.client(req));
    this.setCookie(res, result.token, PRE_MFA_TTL_MS);
    return { mfaRequired: true, mfaEnrolled: result.mfaEnrolled, csrfToken: result.session.csrfToken };
  }

  @AllowPreMfa()
  @Throttle(AUTH_THROTTLE)
  @Post('mfa/setup')
  @HttpCode(200)
  mfaSetup(@CurrentSession() s: SessionContext) {
    return this.auth.mfaSetup(s.userId);
  }

  @AllowPreMfa()
  @Throttle(AUTH_THROTTLE)
  @Post('mfa/activate')
  @HttpCode(200)
  async mfaActivate(
    @CurrentSession() s: SessionContext,
    @Body() dto: MfaCodeDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { token, session } = await this.auth.mfaActivate(s.sessionId, s.userId, dto.code, this.client(req));
    this.setCookie(res, token, ABSOLUTE_TTL_MS);
    return { ok: true, csrfToken: session.csrfToken };
  }

  @AllowPreMfa()
  @Throttle(AUTH_THROTTLE)
  @Post('mfa/verify')
  @HttpCode(200)
  async mfaVerify(
    @CurrentSession() s: SessionContext,
    @Body() dto: MfaCodeDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { token, session } = await this.auth.mfaVerify(s.sessionId, s.userId, dto.code, this.client(req));
    this.setCookie(res, token, ABSOLUTE_TTL_MS);
    return { ok: true, csrfToken: session.csrfToken };
  }

  /** Estado de la sesión actual (también en fase previa a MFA, para que el frontend sepa qué pantalla mostrar). */
  @AllowPreMfa()
  @Get('me')
  me(@CurrentSession() s: SessionContext) {
    return {
      id: s.userId,
      email: s.email,
      fullName: s.fullName,
      role: s.mfaVerified ? s.role : null,
      mfaVerified: s.mfaVerified,
      mfaEnabled: s.mfaEnabled,
      csrfToken: s.csrfToken,
    };
  }

  @AllowPreMfa()
  @Post('logout')
  @HttpCode(200)
  async logout(@CurrentSession() s: SessionContext, @ClientIp() ip: string | null, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(s.sessionId, s.userId, ip);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  @Get('sessions')
  sessions(@CurrentSession() s: SessionContext) {
    return this.auth.listSessions(s.userId, s.sessionId);
  }

  @Delete('sessions/:id')
  async revoke(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    await this.auth.revokeSession(s.userId, id, ip);
    return { ok: true };
  }

  private client(req: Request) {
    return { ip: req.ip ?? null, userAgent: req.headers['user-agent'] ?? null };
  }

  private setCookie(res: Response, token: string, maxAge: number) {
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: this.config.isProduction,
      path: '/',
      maxAge,
    });
  }
}
