import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RecursoDescarga } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsString, Length, Matches } from 'class-validator';
import type { Response } from 'express';
import { ClientIp, CurrentSession, Roles, SessionContext } from '../common/security/decorators';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import { EntregaService } from './entrega.service';

export class EnlaceDto {
  @IsEnum(RecursoDescarga)
  recurso: RecursoDescarga;
}

export class ConfirmarRegistroDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(4, 60, { message: 'Ingrese el número de registro (4 a 60 caracteres)' })
  @Matches(/^[A-Za-z0-9-/.]+$/, { message: 'El número de registro solo admite letras, números, guiones, puntos y barras' })
  numeroRegistro: string;

  @Matches(/^\d{6}$/, { message: 'Ingrese el código MFA de 6 dígitos' })
  codigoMfa: string;
}

@ApiTags('entrega')
@Controller()
export class EntregaController {
  constructor(private readonly entrega: EntregaService, private readonly notif: NotificacionesService) {}

  // ---------- Notificaciones (cada usuario solo ve las suyas) ----------

  @Get('notificaciones')
  notificaciones(@CurrentSession() s: SessionContext) {
    return this.notif.listar(s.userId);
  }

  @Post('notificaciones/:id/leer')
  @HttpCode(200)
  leer(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.notif.marcarLeida(s.userId, id);
  }

  @Post('notificaciones/leer-todas')
  @HttpCode(200)
  leerTodas(@CurrentSession() s: SessionContext) {
    return this.notif.marcarTodas(s.userId);
  }

  // ---------- Descarga autenticada (solo el graduado dueño) ----------

  @Roles('GRADUADO')
  @Post('entregas/:recursoId/enlace')
  @HttpCode(200)
  enlace(@CurrentSession() s: SessionContext, @Param('recursoId', ParseUUIDPipe) recursoId: string, @Body() dto: EnlaceDto, @ClientIp() ip: string | null) {
    return this.entrega.solicitarEnlace(s, dto.recurso, recursoId, ip);
  }

  @Roles('GRADUADO')
  @Get('descargas/:token')
  async descargar(@CurrentSession() s: SessionContext, @Param('token') token: string, @ClientIp() ip: string | null, @Res() res: Response) {
    const { data, filename } = await this.entrega.descargar(s, token, ip);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store, private, max-age=0',
      'X-Content-Type-Options': 'nosniff',
    });
    res.send(data);
  }

  // ---------- Registro oficial del título (certificador) ----------

  @Roles('CERTIFICADOR')
  @Get('registro-oficial/pendientes')
  pendientes() {
    return this.entrega.registrosPendientes();
  }

  @Roles('CERTIFICADOR')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('expedientes/:id/registro-oficial/confirmar')
  @HttpCode(200)
  confirmar(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ConfirmarRegistroDto, @ClientIp() ip: string | null) {
    return this.entrega.confirmarRegistro(s, id, dto.numeroRegistro, dto.codigoMfa, ip);
  }
}
