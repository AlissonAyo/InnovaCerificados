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
  // Se confía solo en los saltos de proxy conocidos para obtener la IP real del cliente:
  // en local, el frontend en loopback; en contenedores, Caddy y los portales en redes privadas.
  express.set('trust proxy', process.env.TRUST_PROXY ?? 'loopback');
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
  // En local solo loopback; en contenedores (HOST=0.0.0.0) la red Docker de la zona restringe el acceso.
  await app.listen(config.port, process.env.HOST ?? '127.0.0.1');
}

if (require.main === module) {
  void bootstrap();
}
