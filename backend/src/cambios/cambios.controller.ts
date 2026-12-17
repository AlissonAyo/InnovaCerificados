import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CampoCorreccion, TipoCambio } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional, IsString, Length, Matches } from 'class-validator';
import { ClientIp, CurrentSession, Roles, SessionContext } from '../common/security/decorators';
import { CambiosService } from './cambios.service';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class SolicitarCambioDto {
  @IsEnum(TipoCambio)
  tipo: TipoCambio;

  @IsOptional()
  @IsEnum(CampoCorreccion)
  campo?: CampoCorreccion;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(3, 150)
  @Matches(/^[\p{L}\p{M} .'-]+$/u, { message: 'El valor solo admite letras, espacios, puntos, apóstrofos y guiones' })
  valorPropuesto?: string;

  @Transform(trim)
  @IsString()
  @Length(10, 1000, { message: 'El motivo debe tener entre 10 y 1000 caracteres' })
  motivo: string;
}

export class RevisarCambioDto {
  @IsBoolean()
  aceptar: boolean;

  @Transform(trim)
  @IsString()
  @Length(5, 1000)
  nota: string;
}

export class DecidirCambioDto {
  @IsBoolean()
  aprobar: boolean;

  @Transform(trim)
  @IsString()
  @Length(10, 1000, { message: 'El motivo debe tener entre 10 y 1000 caracteres' })
  motivo: string;

  @Matches(/^\d{6}$/, { message: 'Ingrese el código MFA de 6 dígitos' })
  codigoMfa: string;
}

@ApiTags('cambios')
@Controller()
export class CambiosController {
  constructor(private readonly cambios: CambiosService) {}

  @Post('expedientes/:id/cambios')
  solicitar(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SolicitarCambioDto, @ClientIp() ip: string | null) {
    return this.cambios.solicitar(s, id, dto, ip);
  }

  @Roles('OPERADOR', 'CERTIFICADOR')
  @Get('cambios/pendientes')
  pendientes(@CurrentSession() s: SessionContext) {
    return this.cambios.pendientes(s);
  }

  @Roles('OPERADOR')
  @Post('cambios/:id/revisar')
  @HttpCode(200)
  revisar(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RevisarCambioDto, @ClientIp() ip: string | null) {
    return this.cambios.revisar(s, id, dto.aceptar, dto.nota, ip);
  }

  @Roles('CERTIFICADOR')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('cambios/:id/decidir')
  @HttpCode(200)
  decidir(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecidirCambioDto, @ClientIp() ip: string | null) {
    return this.cambios.decidir(s, id, dto.aprobar, dto.motivo, dto.codigoMfa, ip);
  }
}
