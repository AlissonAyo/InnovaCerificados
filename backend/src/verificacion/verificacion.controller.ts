import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { ClientIp, Public } from '../common/security/decorators';
import { VerificacionService } from './verificacion.service';

const CODIGO = /^[A-Z2-7]{26}$/;
const MAX_PDF = 10 * 1024 * 1024;
// Portal público: límite por IP para impedir enumeración de códigos y abuso.
const PUBLICO = { default: { limit: 20, ttl: 60_000 } };

export class VerificarArchivoDto {
  @IsOptional()
  @Matches(CODIGO, { message: 'Código de verificación no válido' })
  codigo?: string;
}

export class VerificarQrDto {
  @IsString()
  @MaxLength(2000)
  texto: string;
}

/** Portal de verificación independiente: sin cuenta, solo lectura, datos mínimos. */
@ApiTags('verificacion')
@Public()
@Throttle(PUBLICO)
@Controller('verificar')
export class VerificacionController {
  constructor(private readonly verificacion: VerificacionService) {}

  /** Contenido de un QR sellado (escaneado con la cámara o pegado). */
  @Post('qr')
  @HttpCode(200)
  async qr(@Body() dto: VerificarQrDto, @ClientIp() ip: string | null, @Res({ passthrough: true }) res: Response) {
    res.set('Cache-Control', 'no-store');
    return this.verificacion.verificarQr(dto.texto, ip);
  }

  @Get(':codigo')
  async consultar(@Param('codigo') codigo: string, @ClientIp() ip: string | null, @Res({ passthrough: true }) res: Response) {
    const normalizado = codigo.trim().toUpperCase();
    if (!CODIGO.test(normalizado)) throw new BadRequestException('Código de verificación no válido');
    res.set('Cache-Control', 'no-store');
    const r = await this.verificacion.consultarCodigo(normalizado, ip);
    if (r.resultado === 'NO_ENCONTRADO') res.status(404);
    return r;
  }

  @Post()
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('archivo', { storage: memoryStorage(), limits: { fileSize: MAX_PDF, files: 1, fields: 1 } }))
  async verificar(
    @UploadedFile() archivo: Express.Multer.File,
    @Body() dto: VerificarArchivoDto,
    @ClientIp() ip: string | null,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!archivo?.buffer?.length) throw new BadRequestException('Adjunte el PDF que desea verificar');
    if (archivo.buffer.subarray(0, 5).toString('latin1') !== '%PDF-') throw new BadRequestException('El archivo no es un PDF');
    res.set('Cache-Control', 'no-store');
    // El archivo se analiza en memoria y no se guarda.
    const r = await this.verificacion.verificarArchivo(archivo.buffer, dto.codigo, ip);
    if (r.resultado === 'NO_VERIFICABLE') res.status(503);
    return r;
  }
}
