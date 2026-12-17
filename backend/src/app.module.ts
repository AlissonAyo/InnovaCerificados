import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuditModule } from './audit/audit.service';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { SessionService } from './auth/session.service';
import { RolesGuard, SessionGuard } from './common/security/guards';
import { APP_CONFIG, loadConfig } from './config';
import { PrismaModule } from './prisma/prisma.service';

@Module({
  imports: [
    // Límite global por IP; los endpoints de autenticación tienen uno más estricto.
    ThrottlerModule.forRoot([{ name: 'default', limit: 120, ttl: 60_000 }]),
    PrismaModule,
    AuditModule,
  ],
  controllers: [AuthController],
  providers: [
    { provide: APP_CONFIG, useFactory: () => loadConfig() },
    SessionService,
    AuthService,
    // Orden: límite de peticiones → sesión/MFA/CSRF → roles.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
