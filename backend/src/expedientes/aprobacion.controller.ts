import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Transform } from 'class-transformer';
import { IsString, Length, Matches } from 'class-validator';
import { ClientIp, CurrentSession, Roles, SessionContext } from '../common/security/decorators';
import { AprobacionService } from './aprobacion.service';

export class AprobarDto {
  @Matches(/^\d{6}$/, { message: 'Ingrese el código MFA de 6 dígitos' })
  codigoMfa: string;
}

export class DevolverDto extends AprobarDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(10, 1000, { message: 'El motivo debe tener entre 10 y 1000 caracteres' })
  motivo: string;
}

// Las operaciones críticas aceptan pocos intentos por minuto (además del bloqueo por fallos MFA).
const CRITICA = { default: { limit: 10, ttl: 60_000 } };

@ApiTags('aprobacion')
@Roles('CERTIFICADOR')
@Controller('expedientes/:id')
export class AprobacionController {
  constructor(private readonly aprobacion: AprobacionService) {}

  @Throttle(CRITICA)
  @Post('aprobar')
  @HttpCode(200)
  aprobar(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AprobarDto, @ClientIp() ip: string | null) {
    return this.aprobacion.aprobar(s, id, dto.codigoMfa, ip);
  }

  @Throttle(CRITICA)
  @Post('devolver')
  @HttpCode(200)
  devolver(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DevolverDto, @ClientIp() ip: string | null) {
    return this.aprobacion.devolver(s, id, dto.motivo, dto.codigoMfa, ip);
  }
}
