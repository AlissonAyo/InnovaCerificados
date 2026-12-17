import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { EstadoExpediente, TipoExpediente } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { ClientIp, CurrentSession, Roles, SessionContext } from '../common/security/decorators';
import { DocumentosService } from '../documentos/documentos.service';
import { MAX_FILE_BYTES } from '../documentos/file-validation';
import { CARRERAS, REQUISITOS, TIPO_LABEL } from './catalogo';
import { ExpedientesService } from './expedientes.service';

export class CrearExpedienteDto {
  @IsEnum(TipoExpediente, { message: 'Tipo de trámite no válido' })
  tipo: TipoExpediente;

  @IsIn(CARRERAS as unknown as string[], { message: 'Carrera no válida' })
  carrera: string;
}

export class ListarExpedientesDto {
  @IsOptional()
  @IsEnum(EstadoExpediente)
  estado?: EstadoExpediente;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(50)
  pageSize = 10;
}

export class SubirDocumentoDto {
  @IsString()
  @MaxLength(40)
  tipoDocumento: string;
}

@ApiTags('expedientes')
@Controller()
export class ExpedientesController {
  constructor(private readonly expedientes: ExpedientesService, private readonly documentos: DocumentosService) {}

  /** Catálogo para formularios: tipos de trámite, carreras y requisitos. */
  @Get('catalogo')
  catalogo() {
    return {
      tipos: Object.values(TipoExpediente).map((t) => ({ codigo: t, nombre: TIPO_LABEL[t], requisitos: REQUISITOS[t] })),
      carreras: CARRERAS,
    };
  }

  @Roles('GRADUADO')
  @Post('expedientes')
  crear(@CurrentSession() s: SessionContext, @Body() dto: CrearExpedienteDto, @ClientIp() ip: string | null) {
    return this.expedientes.crear(s, dto.tipo, dto.carrera, ip);
  }

  @Get('expedientes')
  listar(@CurrentSession() s: SessionContext, @Query() q: ListarExpedientesDto) {
    return this.expedientes.listar(s, { estado: q.estado, q: q.q?.trim() || undefined, page: q.page, pageSize: q.pageSize });
  }

  @Get('expedientes/:id')
  detalle(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.expedientes.detalle(s, id);
  }

  @Roles('GRADUADO')
  @Post('expedientes/:id/enviar')
  @HttpCode(200)
  enviar(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    return this.expedientes.enviar(s, id, ip);
  }

  @Roles('GRADUADO')
  @Post('expedientes/:id/documentos')
  @UseInterceptors(FileInterceptor('archivo', { storage: memoryStorage(), limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 2 } }))
  subir(
    @CurrentSession() s: SessionContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubirDocumentoDto,
    @UploadedFile() archivo: Express.Multer.File,
    @ClientIp() ip: string | null,
  ) {
    return this.documentos.subir(s, id, dto.tipoDocumento, archivo, ip);
  }

  // ---------- Visor seguro (sin descarga del original) ----------

  @Post('documentos/:id/visor')
  @HttpCode(200)
  abrirVista(@CurrentSession() s: SessionContext, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    return this.documentos.abrirVista(s, id, ip);
  }

  @Get('visor/:vistaId/paginas/:n')
  async pagina(
    @CurrentSession() s: SessionContext,
    @Param('vistaId', ParseUUIDPipe) vistaId: string,
    @Param('n') n: string,
    @Res() res: Response,
  ) {
    const png = await this.documentos.pagina(s, vistaId, Number(n));
    res.set({
      'Content-Type': 'image/png',
      'Cache-Control': 'no-store, private, max-age=0',
      Pragma: 'no-cache',
      'Content-Security-Policy': "default-src 'none'",
      'Content-Disposition': 'inline',
    });
    res.send(png);
  }

  @Post('visor/:vistaId/cerrar')
  @HttpCode(200)
  cerrarVista(@CurrentSession() s: SessionContext, @Param('vistaId', ParseUUIDPipe) vistaId: string, @ClientIp() ip: string | null) {
    return this.documentos.cerrarVista(s, vistaId, ip);
  }
}
