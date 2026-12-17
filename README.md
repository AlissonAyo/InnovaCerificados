# Sistema seguro de emisión y verificación de certificados – ESPE

Proyecto académico. Fuentes de diseño (carpeta `Examen/`): matriz legal, flujo general, flujo criptográfico y diagrama de red V3.

## Arquitectura

Tres capas, monolito modular (NestJS) + worker criptográfico separado (pendiente, módulo de firma).

| Capa | Componente | Equivalente en el diagrama de red V3 |
|---|---|---|
| Presentación | `frontend/` Next.js (proxy `/api` → backend) | Zona 2 DMZ: Portal Web Trámites |
| Lógica | `backend/` NestJS | Zona 4: Backend / API Gateway |
| Datos | PostgreSQL 16 (`docker-compose.yml`) | Zona 6: BD Principal |

Roles: `GRADUADO`, `OPERADOR`, `CERTIFICADOR` y Tercero verificador (sin cuenta). El personal de TI no es usuario de la aplicación: crea cuentas con `npm run user:create`.

## Ejecutar en local

```bash
cp .env.example .env                # completar DB_PASSWORD
cp .env.example backend/.env        # completar DATABASE_URL, DATA_ENCRYPTION_KEY, SEED_PASSWORD
docker compose up -d                # PostgreSQL en 127.0.0.1:55432
cd backend && npm install && npx prisma migrate deploy && npm run seed && npm run build && npm start
cd frontend && npm install && npm run build && npm start   # http://localhost:3000
```

Usuarios sintéticos del seed (contraseña = `SEED_PASSWORD`): `graduado.demo@lab.espe.test`, `operador.demo@lab.espe.test`, `certificador.demo@lab.espe.test`. Cada uno enrola su MFA en el primer ingreso.

Pruebas: `cd backend && npm test` (unitarias + integración contra la base real).

## Estado por módulo

| # | Módulo | Estado |
|---|---|---|
| 1 | Autenticación MFA, roles, sesiones, auditoría | Implementado |
| 2 | Expedientes y visor seguro | Pendiente |
| 3 | Validación y observaciones | Pendiente |
| 4 | Aprobación (SoD) | Pendiente |
| 5 | Generación PDF + firma PAdES (SoftHSM, TSA de laboratorio) | Pendiente |
| 6 | Entrega | Pendiente |
| 7 | Verificador independiente | Pendiente |
| 8 | Revocación y sustitución | Pendiente |

## Módulo 1 – Controles y evidencia

| Control | Riesgo que mitiga | Implementación | Prueba |
|---|---|---|---|
| MFA TOTP (RFC 6238) obligatorio | Robo de contraseña | `auth/totp.ts`, `SessionGuard` exige `mfaVerified` | e2e «acceso sin MFA», vectores RFC 6238 |
| Anti-replay de códigos | Reutilización de un código interceptado | `lastTotpStep` | e2e «código ya utilizado» |
| Bloqueo tras 5 fallos (15 min) | Fuerza bruta | `AuthService.registerFailure` | e2e «bloquea la cuenta» |
| Rate limiting por IP | Fuerza bruta / abuso | `@nestjs/throttler` (10/min en auth) | e2e «429» |
| Mensaje genérico de error | Enumeración de usuarios | `GENERIC_LOGIN_ERROR` + hash de relleno | e2e «no revela si existe» |
| Contraseñas con scrypt | Filtración de la BD | `auth/password.ts` | unitaria |
| Secreto MFA cifrado AES-256-GCM | Filtración de la BD | `common/crypto/data-encryption.ts` | unitaria + e2e «nunca en claro» |
| Cookie HttpOnly, SameSite=Strict, rotación al elevar | Robo/fijación de sesión, XSS | `AuthController.setCookie`, `elevate()` | e2e cookie |
| Caducidad por inactividad (30 min) y absoluta (8 h) | Sesiones abandonadas | `SessionService.findValid` | e2e «caduca por inactividad» |
| Token CSRF en métodos de escritura | CSRF | `SessionGuard` | e2e «sin CSRF → 403» |
| RBAC en servidor | Escalada de privilegios | `RolesGuard` | unitaria «operador en ruta de certificador» |
| Validación estricta de entradas | Inyección / mass assignment | `ValidationPipe` whitelist; Prisma parametrizado | e2e «campos no declarados → 400» |
| Auditoría encadenada por hash y solo inserción | Alteración de registros | `audit.service.ts` + trigger SQL | e2e «cadena íntegra» y «UPDATE/DELETE rechazado» |
| Cabeceras de seguridad | Clickjacking, sniffing | `helmet`, `next.config.ts` | — |

### Pendientes conocidos del módulo 1

- La app se conecta a PostgreSQL con el usuario dueño del esquema: podría desactivar el trigger de auditoría. Falta un rol de base de datos con solo permisos DML (módulo de auditoría).
- CSP estricta con nonce en el frontend.
- Recuperación de MFA asistida por la universidad (hoy la realiza TI directamente en la base).
- HTTPS: en local se usa HTTP; en producción la cookie exige `Secure` (`NODE_ENV=production`) y TLS lo termina el proxy inverso.
