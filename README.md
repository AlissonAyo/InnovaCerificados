# Sistema seguro de emisión y verificación de certificados – ESPE

Proyecto académico. Fuentes de diseño (carpeta `Examen/`): matriz legal, flujo general, flujo criptográfico y diagrama de red V3.

## Arquitectura

Tres capas, monolito modular (NestJS) + worker criptográfico separado (pendiente, módulo de firma).

| Capa | Componente | Equivalente en el diagrama de red V3 |
|---|---|---|
| Presentación | `frontend/` Next.js (proxy `/api` → backend) | Zona 2 DMZ: Portal Web Trámites |
| Lógica | `backend/` NestJS | Zona 4: Backend / API Gateway |
| Datos | PostgreSQL 16 (`docker-compose.yml`) | Zona 6: BD Principal |
| Datos | Rol `verificador_ro` (solo lectura) usado por el verificador | Zona 6: Réplica Verificación RO (en laboratorio: misma base, rol separado) |
| Datos | Repositorio documental cifrado (`backend/storage/`) | Zona 6: Repositorio WORM (en laboratorio: disco local cifrado, sin WORM) |
| Seguridad | ClamAV (`docker-compose.yml`) | Zona 2: Anti-Malware / Sandbox CDR |
| Notificaciones | Mailpit (`docker-compose.yml`, interfaz http://127.0.0.1:8025) | Zona 2: SMTP Relay Seguro |
| Criptografía | `crypto-service/` (Python, pyHanko, SoftHSM2, `openssl ts`) | Zona 4: Servicio Criptográfico + Zona 5: HSM/KMS, Políticas, Conector TSA |

Roles: `GRADUADO`, `OPERADOR`, `CERTIFICADOR` y Tercero verificador (sin cuenta). El personal de TI no es usuario de la aplicación: crea cuentas con `npm run user:create`.

## Ejecutar en local

```bash
cp .env.example .env                # completar DB_PASSWORD
cp .env.example backend/.env        # completar DATABASE_URL, DATA_ENCRYPTION_KEY, SEED_PASSWORD
docker compose up -d                # PostgreSQL (55432), ClamAV (3310) y servicio criptográfico (8443), todos en 127.0.0.1
cd backend && npm install && npx prisma migrate deploy && npm run seed && npm run build && npm start
cd frontend && npm install && npm run build && npm start   # http://localhost:3000
# Reinicio rápido de ambos servidores (Git Bash): ./reiniciar.sh
# Rol de solo lectura del verificador (una vez): cd backend && npm run db:rol-verificador
```

Usuarios sintéticos del seed (contraseña = `SEED_PASSWORD`): `graduado.demo@lab.espe.test`, `operador.demo@lab.espe.test`, `certificador.demo@lab.espe.test`. Cada uno enrola su MFA en el primer ingreso.

Pruebas: `cd backend && npm test` (unitarias + integración contra PostgreSQL y ClamAV reales, en la base separada `certificados_test`; crearla una vez con `docker exec certificados-db psql -U certificados_app -d certificados -c "CREATE DATABASE certificados_test"`).

## Estado por módulo

| # | Módulo | Estado |
|---|---|---|
| 1 | Autenticación MFA, roles, sesiones, auditoría | Implementado |
| 2 | Solicitudes, carga de documentos y visor seguro | Implementado |
| 3 | Validación académica, observaciones y subsanación | Implementado |
| 4 | Aprobación con MFA de operación crítica y segregación de funciones | Implementado |
| 5 | Generación PDF + firma PAdES (SoftHSM, TSA de laboratorio) y agilidad criptográfica | Implementado |
| 6 | Entrega, notificaciones, constancia y registro oficial | Implementado |
| 7 | Verificador independiente (público, solo lectura) | Implementado |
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

## Módulo 2 – Controles y evidencia

| Control | Riesgo que mitiga | Implementación | Prueba (`test/expedientes.e2e.spec.ts`) |
|---|---|---|---|
| Alcance de datos por rol (graduado: lo suyo; operador: lo asignado; certificador: desde aprobación) | Acceso a expedientes ajenos | `expedientes/acceso.ts` en todas las consultas; fuera de alcance = 404 | «acceso a documentos de otro graduado», «operador no asignado», «certificador no ve…» |
| Control de duplicados | Trámites duplicados | Bloqueo consultivo por graduado + verificación de trámite abierto | «control de duplicados» |
| Antimalware fail-closed (ClamAV) | Carga de malware | `antimalware.service.ts`; si ClamAV no responde se rechaza | «rechaza malware (EICAR)» |
| Tipo real por firma de bytes, máx. 5 MB y 20 páginas | Archivos disfrazados, agotamiento | `file-validation.ts`, límites de multer | «ejecutable disfrazado», «más de 5 MB» |
| Rechazo de PDF con contenido activo (análisis estructural, incluidos object streams) | PDFs con scripts o adjuntos | `pdfActiveContent` con pdf-lib | «PDF con JavaScript embebido» |
| Cifrado en reposo AES-256-GCM con clave derivada (HKDF) para documentos | Robo del almacenamiento | `file-vault.service.ts` | «lo guarda cifrado» |
| Versionado sin borrado | Pérdida de evidencia | Versión anterior marcada `reemplazadoAt` | «conserva la versión anterior» |
| Visor seguro: el original nunca sale del servidor; páginas como imagen con marca de agua del usuario | Filtración de documentos | `renderer.service.ts`, `pagina()` | «marca de agua depende de quién mira», «no existe endpoint del original» |
| Enlace del visor personal y de 5 minutos, sin caché | Reutilización de enlaces | `DocumentoVista` + `Cache-Control: no-store` | «enlace personal», «enlace caducado» |
| Auditoría de vistas (inicio, fin, páginas, segundos) | Accesos no trazables | `DOCUMENTO_VISTA_INICIO/FIN` | «queda auditado» |

Medidas solo disuasorias en el navegador (no cuentan como control): bloqueo de clic derecho, de Ctrl+S/P/C, de impresión y desenfoque al perder el foco. **Las capturas de pantalla y fotos no se pueden impedir**; la marca de agua permite identificar a quien filtre.

### Pendientes conocidos del módulo 2

- Repositorio WORM real (Object Lock) y respaldos aislados: hoy es disco local cifrado.
- Constancia digital verificable de recepción: se emitirá firmada cuando exista el módulo de firma (módulo 5).

## Módulo 3 – Controles y evidencia

Registro académico: **sustituto de laboratorio** (`RegistroAcademico`, datos sintéticos del seed) del sistema académico institucional. En producción se reemplaza por una integración de solo lectura.

| Control | Riesgo que mitiga | Implementación | Prueba (`test/revision.e2e.spec.ts`) |
|---|---|---|---|
| Validación automática de créditos, prácticas, vinculación, idioma, obligaciones y acta | Emitir sin cumplir requisitos / datos manipulados | `validacion.service.ts` (cada ejecución se guarda) | «Validación automática…» (4 pruebas) |
| Máquina de estados en servidor con transición atómica | Saltarse etapas, condiciones de carrera | `estado.ts` (`updateMany` condicionado al estado actual) | «rechaza acciones fuera del estado» |
| Solo el operador asignado revisa; el certificador no modifica | Revisión por terceros, abuso de atribuciones | `RevisionService` + `@Roles` | «certificador fuera de sus atribuciones», «operador no asignado» |
| El graduado no acepta sus propios documentos | Autoaprobación | `@Roles('OPERADOR')` | «el graduado no puede aceptar» |
| Paso a aprobación solo con documentos aceptados y sin observaciones pendientes | Aprobación incompleta | `enviarAprobacion` | ciclo completo |
| Las observaciones y respuestas no se borran; reemplazar un documento conserva la versión observada | Pérdida de evidencia | `Observacion`, versionado | ciclo completo |
| Validación de longitud de textos | Entradas abusivas | `TextoDto` | «valida la longitud» |

### Pendientes conocidos del módulo 3

- Notificación por correo al graduado cuando se le piden correcciones (hoy la ve en el semáforo del portal): módulo de entrega y notificaciones.

## Módulo 4 – Controles y evidencia

Según el flujo aprobado (diagrama general), el certificador **aprueba** o **devuelve con motivo** para subsanación; la devolución no es un rechazo definitivo.

| Control | Riesgo que mitiga | Implementación | Prueba (`test/aprobacion.e2e.spec.ts`) |
|---|---|---|---|
| MFA de operación crítica: cada decisión exige un código TOTP nuevo (anti-replay, bloqueo por fallos) | Sesión robada o equipo desatendido | `AuthService.verificarMfaOperacion` | «sin código MFA o con uno incorrecto», «no acepta el mismo código» |
| Segregación de funciones: quien intervino como graduado u operador no decide, aunque cambie de rol | Una persona registra y aprueba | `AprobacionService.verificarSegregacion` | «quien revisó… no puede aprobarlo», «graduado no puede aprobar», «operador intentando aprobar» |
| La validación académica se repite al decidir; si falla, no se aprueba | Aprobar con datos de origen cambiados o incumplidos | `aprobar()` | «no se puede aprobar si la validación falla» |
| Evidencia de la decisión: certificador, validación usada, paso MFA, motivo | No repudio | Tabla `Aprobacion` + auditoría `EMISION_APROBADA/DEVUELTA` | «deja evidencia de la decisión» |
| Límite estricto de intentos en operaciones críticas | Fuerza bruta del código MFA | `@Throttle` 10/min | — |

## Módulo 5 – Emisión, firma y agilidad criptográfica

Todo es de **laboratorio y sin validez legal**: SoftHSM2 en lugar de un HSM FIPS 140-3, CA y TSA de pruebas en lugar de una entidad acreditada. El certificado PDF lo indica en una franja roja.

Flujo (coincide con el diagrama criptográfico): aprobación → cola persistente (un trabajo por aprobación) → PDF final con QR → **¿perfil aprobado y clave operativa?** (si no: emisión SUSPENDIDA, sin volver a otro perfil) → firma PAdES con la clave del HSM + sello de tiempo RFC 3161 → **verificación de la firma recién hecha** → SHA-256 del archivo final → repositorio cifrado → evidencias inmutables.

| Control | Riesgo que mitiga | Implementación | Prueba (`test/emision.e2e.spec.ts`) |
|---|---|---|---|
| Clave privada generada en el HSM, no extraíble y sensible | Robo de la clave de firma | `crypto-service/app/hsm.py` | `/salud` reporta `extraible: false, sensible: true` |
| Firma PAdES + sello de tiempo de TSA (B-T) | Falsificación, repudio, fecha dudosa | pyHanko + `openssl ts` | «genera el PDF, lo firma…» |
| QR incorporado antes de firmar; identificador opaco de 128 bits | Alterar el PDF después de firmar, QR con datos personales | `generador-pdf.ts`, `nuevoCodigoVerificacion` | «genera el PDF…» (metadatos sin autor) |
| Verificación posterior a la firma antes de registrar | Registrar un documento con firma defectuosa | `EmisionService.procesar` | idem |
| Hash SHA-256 del archivo final y evidencias inmutables (trigger) | Manipulación del registro | migración `emision` | «evidencias inmutables» |
| Detección de alteraciones | Documento modificado tras firmarse | validación pyHanko (integridad + cobertura del archivo completo) | «documento alterado…» |
| Política criptográfica versionada + fail-closed | Firmar con un algoritmo/clave no aprobada | `PoliticaCriptografica`, `npm run cripto:politica` | «perfil no operativo: se suspende…» |
| Agilidad: cambio RSA → ECDSA sin tocar la lógica académica; lo anterior sigue verificable | Obsolescencia de algoritmos | `FirmaProvider` (puerto) + perfiles del servicio | «cambiar de algoritmo…» |
| Cola persistente idempotente con reintentos y bloqueo `SKIP LOCKED` | Duplicados, pérdida de trabajos | `TrabajoEmision` | «un único trabajo» |

Cambiar el perfil activo (TI): `cd backend && npm run cripto:politica -- PADES-ECDSA-P256-SHA256-V1 "Motivo del cambio"`.

### Pendientes conocidos del módulo 5

- Perfiles poscuánticos (ML-DSA / SLH-DSA): previstos en `perfiles.py` pero **no implementados** (requieren soporte en HSM, PAdES y reconocimiento legal; no se sustituye la firma legal por algoritmos experimentales).
- PAdES B-LT/B-LTA (incrustar CRL/OCSP y renovar evidencia): hoy B-T.
- mTLS entre backend y servicio criptográfico (hoy token compartido) y TSA externa.
- Cola en PostgreSQL en lugar de RabbitMQ/Kafka del diagrama (mismo comportamiento: persistente, idempotente, con reintentos).

## Módulo 6 – Entrega, notificaciones y registro oficial

| Control | Riesgo que mitiga | Implementación | Prueba (`test/entrega.e2e.spec.ts`) |
|---|---|---|---|
| Descarga solo del graduado dueño, con sesión MFA y enlace personal de un solo uso (5 min, solo se guarda su hash) | Acceso a documentos de otro graduado, enlaces filtrados | `EntregaService.solicitarEnlace/descargar` | «descarga íntegro…», «enlace caducado», «otro graduado», «sin sesión» |
| El personal no descarga el PDF del graduado | Filtración interna | `@Roles('GRADUADO')` | «el personal académico no puede descargar» |
| Comprobación de integridad (SHA-256) antes de entregar; acuse de descarga | Entregar un archivo alterado; falta de evidencia de entrega | `descargar()` + tabla `Descarga` | «descarga íntegro…» |
| Título definitivo bloqueado hasta confirmar el registro oficial (conciliación manual con MFA; sin confirmaciones ficticias) | Entregar un título no registrado | `RegistroOficial`, estado `EMITIDO` → `DISPONIBLE` | «queda EMITIDO… no se puede descargar», «concilia el registro con MFA» |
| Término de 45 días desde el acta (días hábiles, referencial) | Incumplir el plazo legal de registro | `diasHabiles`, pantalla «Registro oficial» | «concilia…» (cálculo) |
| Constancia digital de recepción firmada, verificable e inmutable; aclara que no acredita graduación | Falta de prueba de recepción | `generarConstanciaPdf`, `TrabajoConstancia`, trigger | «constancia firmada…» |
| Correo solo como aviso: sin adjuntos ni datos académicos, remite al portal con MFA | Filtración por correo, phishing con datos reales | `NotificacionesService` + bandeja con reintentos | «el correo solo avisa…» |
| Notificaciones por usuario | Ver avisos ajenos | `notificaciones` filtradas por `userId` | «cada usuario solo ve los suyos» |

Pruebas: cada suite desactiva al terminar los usuarios sintéticos que creó (no se borra ningún dato de la base de pruebas).

### Pendientes conocidos del módulo 6

- Integración real con el órgano rector (SNIESE): hoy conciliación manual.
- Feriados en el cálculo de días hábiles.
- Opción de entrega física en sede o mensajería segura (prevista en la matriz legal; fuera del sistema web).

## Módulo 7 – Verificador independiente

Portal público en `/verificar` y `/verificar/<código>` (destino del QR): sin cuenta, solo lectura, datos mínimos (tipo, titular, carrera, fecha, estado, huella). Nunca muestra expedientes, notas, cédula, correo ni el PDF.

| Control | Riesgo que mitiga | Implementación | Prueba (`test/verificacion.e2e.spec.ts`) |
|---|---|---|---|
| El QR solo consulta el registro; la autenticidad se comprueba con el PDF | QR copiado o fotografiado | `consultarCodigo` advierte; `verificarArchivo` decide | «sin cuenta, muestra solo datos mínimos…» |
| Verificación del PDF: firma, sello de tiempo, cobertura completa, huella en el registro y estado | Falsificación, alteración | `VerificacionService.verificarArchivo` + pyHanko | «VALIDO», «ALTERADO», «SIN_FIRMA» |
| QR de otro certificado | Reutilizar el QR de un documento auténtico | Compara la huella del PDF con la del código | «QR copiado → QR_NO_CORRESPONDE» |
| Estados revocado / sustituido | Uso de documentos sin validez | Estado del registro | «REVOCADO», «SUSTITUIDO» |
| Fail-closed si el servicio criptográfico no responde | Declarar válido sin evidencia | `NO_VERIFICABLE` (503) | «indisponibilidad → NO_VERIFICABLE» |
| Conexión con rol `verificador_ro`: solo SELECT de lo necesario + INSERT de la consulta | Modificación o lectura de datos sensibles desde el portal público | migración `verificador` (GRANT por columna) | «no puede modificar registros ni leer datos sensibles» |
| Registro de consultas sin IP (HMAC truncado) | Datos personales innecesarios | `VerificacionConsulta.origen` | «sin guardar la IP» |
| Límite de 20 consultas/min por IP; códigos de 128 bits | Enumeración de códigos | `@Throttle` | «429» |
| El PDF subido se analiza en memoria y no se guarda | Retención innecesaria | controlador | — |

Lectura del QR con la cámara: API nativa `BarcodeDetector` del navegador (sin librerías); si no está disponible, se escribe el código.

### Correcciones de resiliencia (detectadas en este módulo)

- Trabajos de emisión y de constancia «huérfanos» (proceso caído a mitad de la firma) se retoman tras 5 minutos; antes quedaban `EN_PROCESO` para siempre. Prueba: «un trabajo huérfano… se retoma».

### Pendientes conocidos del módulo 7

- Réplica física separada del emisor (hoy: misma base con rol de solo lectura).
- Mostrar la versión vigente cuando un certificado fue sustituido (módulo 8).
