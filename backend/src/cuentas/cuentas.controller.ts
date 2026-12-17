import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsBoolean, IsEmail, IsIn, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';
import type { Request, Response } from 'express';
import { PRE_MFA_TTL_MS, SESSION_COOKIE } from '../auth/session.service';
import { ClientIp, CurrentSession, Public, Roles, SessionContext } from '../common/security/decorators';
import { AppConfig, APP_CONFIG } from '../config';
import { CuentasService } from './cuentas.service';

const NOMBRE = /^[\p{L}][\p{L} .'-]{2,119}$/u;
const MFA = /^\d{6}$/;

export class SolicitarActivacionDto {
  @Matches(/^\d{10}$/, { message: 'La cédula debe tener 10 dígitos' })
  cedula: string;

  @IsEmail({}, { message: 'Correo inválido' })
  @MaxLength(254)
  email: string;
}

export class CompletarActivacionDto {
  @Matches(/^[A-Za-z0-9_-]{43}$/, { message: 'Enlace no válido' })
  token: string;

  @IsString()
  @Length(12, 128)
  password: string;
}

export class InvitarDto {
  @IsEmail({}, { message: 'Correo inválido' })
  @MaxLength(254)
  email: string;

  @Matches(NOMBRE, { message: 'Nombre no válido (solo letras y signos de nombre)' })
  fullName: string;

  @IsIn(['OPERADOR', 'CERTIFICADOR'])
  role: 'OPERADOR' | 'CERTIFICADOR';

  @IsString()
  @Length(10, 500, { message: 'Indique el motivo (mínimo 10 caracteres)' })
  motivo: string;

  @Matches(MFA, { message: 'El código MFA debe tener 6 dígitos' })
  codigoMfa: string;
}

export class BajaDto {
  @IsString()
  @Length(10, 500, { message: 'Indique el motivo (mínimo 10 caracteres)' })
  motivo: string;

  @Matches(MFA, { message: 'El código MFA debe tener 6 dígitos' })
  codigoMfa: string;
}

export class DecidirMovimientoDto {
  @IsBoolean()
  aprobar: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  motivoRechazo?: string;

  @Matches(MFA, { message: 'El código MFA debe tener 6 dígitos' })
  codigoMfa: string;
}

// Endpoints públicos de cuenta: límite estricto para frenar enumeración y fuerza bruta.
const CUENTA_THROTTLE = { default: { limit: 5, ttl: 60_000 } };

@ApiTags('cuentas')
@Controller()
export class CuentasController {
  constructor(private readonly cuentas: CuentasService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  @Public()
  @Throttle(CUENTA_THROTTLE)
  @Post('cuentas/activacion')
  @HttpCode(200)
  solicitar(@Body() dto: SolicitarActivacionDto, @ClientIp() ip: string | null) {
    return this.cuentas.solicitarActivacion(dto.cedula, dto.email, ip);
  }

  @Public()
  @Throttle(CUENTA_THROTTLE)
  @Post('cuentas/completar')
  @HttpCode(200)
  async completar(@Body() dto: CompletarActivacionDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await this.cuentas.completar(dto.token, dto.password, { ip: req.ip ?? null, userAgent: req.headers['user-agent'] ?? null });
    res.cookie(SESSION_COOKIE, r.sesion, { httpOnly: true, sameSite: 'strict', secure: this.config.isProduction, path: '/', maxAge: PRE_MFA_TTL_MS });
    return { csrfToken: r.csrfToken };
  }

  @Roles('CERTIFICADOR')
  @Get('personal')
  listar() {
    return this.cuentas.listarPersonal();
  }

  @Roles('CERTIFICADOR')
  @Post('personal/invitaciones')
  invitar(@CurrentSession() s: SessionContext, @Body() dto: InvitarDto, @ClientIp() ip: string | null) {
    return this.cuentas.invitar(s, dto.email, dto.fullName.trim(), dto.role, dto.motivo.trim(), dto.codigoMfa, ip);
  }

  @Roles('CERTIFICADOR')
  @Post('personal/:id/baja')
  baja(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: BajaDto, @ClientIp() ip: string | null) {
    return this.cuentas.darDeBaja(s, id, dto.motivo.trim(), dto.codigoMfa, ip);
  }

  @Roles('CERTIFICADOR')
  @Post('personal/movimientos/:id/decidir')
  decidir(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecidirMovimientoDto, @ClientIp() ip: string | null) {
    return this.cuentas.decidir(s, id, dto.aprobar, dto.motivoRechazo?.trim(), dto.codigoMfa, ip);
  }
}
