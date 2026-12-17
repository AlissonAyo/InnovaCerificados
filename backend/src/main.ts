import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { loadConfig } from './config';

/** Configuración de seguridad común a la app real y a las pruebas e2e. */
export function configureApp(app: INestApplication) {
  const express = app as NestExpressApplication;
  // El frontend actúa como proxy en loopback: se confía solo en ese salto para obtener la IP real.
  express.set('trust proxy', 'loopback');
  express.disable('x-powered-by');
  app.use(helmet());
  app.use(cookieParser());
  app.setGlobalPrefix('api');
  // Validación estricta de entradas: rechaza campos no declarados en los DTO.
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
}

async function bootstrap() {
  const config = loadConfig();
  const app = await NestFactory.create(AppModule, { cors: false });
  configureApp(app);
  if (!config.isProduction) {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Certificados ESPE – API').setVersion('0.1.0').build(),
    );
    SwaggerModule.setup('api/docs', app, doc);
  }
  await app.listen(config.port, '127.0.0.1');
}

if (require.main === module) {
  void bootstrap();
}
