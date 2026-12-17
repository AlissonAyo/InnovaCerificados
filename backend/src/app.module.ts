import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AnclaAuditoriaService } from './audit/ancla.service';
import { AuditModule } from './audit/audit.service';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { SessionService } from './auth/session.service';
import { RolesGuard, SessionGuard } from './common/security/guards';
import { APP_CONFIG, loadConfig } from './config';
import { AntimalwareService } from './documentos/antimalware.service';
import { DocumentosService } from './documentos/documentos.service';
import { FileVaultService } from './documentos/file-vault.service';
import { RendererService } from './documentos/renderer.service';
import { ExpedientesController } from './expedientes/expedientes.controller';
import { AprobacionController } from './expedientes/aprobacion.controller';
import { AprobacionService } from './expedientes/aprobacion.service';
import { ExpedientesService } from './expedientes/expedientes.service';
import { RevisionController } from './expedientes/revision.controller';
import { RevisionService } from './expedientes/revision.service';
import { ValidacionService } from './expedientes/validacion.service';
import { CryptoServiceProvider, FIRMA_PROVIDER } from './cripto/firma.provider';
import { EmisionService } from './emision/emision.service';
import { EntregaController } from './entrega/entrega.controller';
import { EntregaService } from './entrega/entrega.service';
import { NotificacionesService } from './notificaciones/notificaciones.service';
import { PrismaModule } from './prisma/prisma.service';
import { CambiosController } from './cambios/cambios.controller';
import { ReportesController } from './reportes/reportes.controller';
import { ReportesService } from './reportes/reportes.service';
import { CambiosService } from './cambios/cambios.service';
import { CuentasController } from './cuentas/cuentas.controller';
import { CuentasService } from './cuentas/cuentas.service';
import { VerificacionController } from './verificacion/verificacion.controller';
import { VerificacionService } from './verificacion/verificacion.service';

@Module({
  imports: [
    // Límite global por IP; los endpoints de autenticación tienen uno más estricto.
    ThrottlerModule.forRoot([{ name: 'default', limit: 120, ttl: 60_000 }]),
    PrismaModule,
    AuditModule,
  ],
  controllers: [AuthController, ExpedientesController, RevisionController, AprobacionController, EntregaController, VerificacionController, CambiosController, ReportesController, CuentasController],
  providers: [
    { provide: APP_CONFIG, useFactory: () => loadConfig() },
    SessionService,
    AuthService,
    ExpedientesService,
    ValidacionService,
    RevisionService,
    AprobacionService,
    EmisionService,
    EntregaService,
    NotificacionesService,
    VerificacionService,
    CambiosService,
    CuentasService,
    ReportesService,
    AnclaAuditoriaService,
    // Puerto criptográfico: cambiar de proveedor es cambiar esta línea (agilidad criptográfica).
    { provide: FIRMA_PROVIDER, useClass: CryptoServiceProvider },
    DocumentosService,
    FileVaultService,
    AntimalwareService,
    RendererService,
    // Orden: límite de peticiones → sesión/MFA/CSRF → roles.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
