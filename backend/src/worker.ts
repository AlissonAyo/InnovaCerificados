import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

/**
 * Worker de emisión (contenedor aparte, sin HTTP): procesa la cola persistente de emisión y
 * constancias (generar PDF + QR, firmar en el servicio criptográfico, guardar en el WORM),
 * la bandeja de correos y las anclas firmadas de auditoría.
 */
async function main() {
  process.env.EMISION_WORKER = 'on';
  const app = await NestFactory.createApplicationContext(AppModule);
  app.enableShutdownHooks();
  new Logger('Worker').log('Worker de emisión iniciado');
}

void main();
