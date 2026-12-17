import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';
import { ClientIp, CurrentSession, Roles, SessionContext } from '../common/security/decorators';
import { RevisionService } from './revision.service';

export class TextoDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(5, 1000, { message: 'El texto debe tener entre 5 y 1000 caracteres' })
  texto: string;
}

@ApiTags('revision')
@Controller()
export class RevisionController {
  constructor(private readonly revision: RevisionService) {}

  // ---------- Operador académico ----------

  @Roles('OPERADOR')
  @Post('documentos/:id/aceptar')
  @HttpCode(200)
  aceptar(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    return this.revision.aceptarDocumento(s, id, ip);
  }

  @Roles('OPERADOR')
  @Post('documentos/:id/observar')
  observarDocumento(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TextoDto, @ClientIp() ip: string | null) {
    return this.revision.observarDocumento(s, id, dto.texto, ip);
  }

  @Roles('OPERADOR')
  @Post('expedientes/:id/observaciones')
  observarExpediente(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TextoDto, @ClientIp() ip: string | null) {
    return this.revision.observarExpediente(s, id, dto.texto, ip);
  }

  @Roles('OPERADOR')
  @Post('observaciones/:id/resolver')
  @HttpCode(200)
  resolver(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    return this.revision.resolverObservacion(s, id, ip);
  }

  @Roles('OPERADOR')
  @Post('expedientes/:id/solicitar-correcciones')
  @HttpCode(200)
  solicitarCorrecciones(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    return this.revision.solicitarCorrecciones(s, id, ip);
  }

  @Roles('OPERADOR')
  @Post('expedientes/:id/enviar-aprobacion')
  @HttpCode(200)
  enviarAprobacion(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    return this.revision.enviarAprobacion(s, id, ip);
  }

  // ---------- Graduado ----------

  @Roles('GRADUADO')
  @Post('observaciones/:id/responder')
  @HttpCode(200)
  responder(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TextoDto, @ClientIp() ip: string | null) {
    return this.revision.responderObservacion(s, id, dto.texto, ip);
  }

  @Roles('GRADUADO')
  @Post('expedientes/:id/reenviar')
  @HttpCode(200)
  reenviar(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    return this.revision.reenviar(s, id, ip);
  }
}
