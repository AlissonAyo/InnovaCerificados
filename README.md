# Sistema seguro de emisión y verificación de certificados – ESPE

Proyecto académico. Fuentes de diseño (carpeta `Examen/`): matriz legal, flujo general, flujo criptográfico y diagrama de red **V4** (`Diagrama_Red_CertificadoV4.drawio` / `.xml`). Cada nodo del diagrama de red es un servicio de `docker-compose.yml` y cada zona es una red Docker.

## Arquitectura (diagrama de red V4)

Monolito modular (NestJS) + worker de emisión + servicio criptográfico separado. Solo el proxy publica puertos; las zonas 4, 5 y 6 son redes `internal` (sin salida a Internet).

| Zona (red Docker) | Servicio | Función |
|---|---|---|
| 2 DMZ (`zona2_dmz`) | `proxy` (Caddy 2.10) | Único punto expuesto: TLS 1.3, HSTS, `http`→`https`. `certificados.localhost` → portal-web, `verificar.localhost` → portal-qr |
| 2 DMZ | `portal-web` (Next.js, `PORTAL=tramites`) | Portal de trámites de los 3 roles con cuenta |
| 2 DMZ | `portal-qr` (misma imagen, `PORTAL=verificador`) | Solo `/verificar`; cualquier otra ruta responde 404 |
| 2 DMZ | `clamav` | Antimalware de cada carga (fail-closed) |
| 2 DMZ | `mailpit` | Relay SMTP de laboratorio (interfaz http://127.0.0.1:8025) |
| 4 Backend (`zona4_backend`) | `backend` (NestJS) | API: RBAC, MFA, CSRF, SoD, máquina de estados, visor seguro, verificador con rol de BD de solo lectura |
| 4 Backend | `worker` (`node dist/worker.js`) | Cola persistente en PostgreSQL: generación PDF+QR, firma, WORM, correos y anclas de auditoría |
| 5 Criptográfica (`zona5_cripto`) | `crypto` (Python, pyHanko) | API + SoftHSM2 (PKCS#11), CA, CRL y TSA RFC 3161 de laboratorio |
| 6 Datos (`zona6_datos`) | `db` (PostgreSQL 16) | Roles `certificados_rt` (app, sin dueño), `verificador_ro`, `respaldo_ro`; auditoría encadenada |
| 6 Datos | `s3` (SeaweedFS 4.50) | Repositorio WORM: bucket `emitidos` con Object Lock COMPLIANCE; identidades app / respaldo / admin |
| 6 Datos | `respaldo` | Respaldos pull-only cifrados (AES-256-GCM) cada 60 min + prueba de restauración |
| — | `init` (tarea única) | Migraciones (dueño), roles de BD, buckets WORM y usuarios sintéticos |

Nodos del diseño original que **no** se implementan (no se pueden simular con fidelidad en el laboratorio) y se retiraron del diagrama: firewalls (reemplazados por redes aisladas), IdP/MFA externo (MFA integrado), TSA/AC legal, VPN, bastión, NTS, réplica RO separada, SIEM, monitoreo y staging (comandos de TI).

Roles: `GRADUADO`, `OPERADOR`, `CERTIFICADOR` y Tercero verificador (sin cuenta). Las cuentas se crean desde la aplicación (ver «Registro seguro de cuentas»); el personal de TI no es usuario de la aplicación y solo opera la infraestructura con comandos (`docker compose exec backend npx ts-node scripts/…`).

## Ejecutar

```bash
cp .env.example .env                 # completar todas las contraseñas y claves
docker compose up -d --build         # despliegue segmentado completo
# https://certificados.localhost  (trámites)   https://verificar.localhost  (verificador)
# Caddy usa su CA local: el navegador avisará que el certificado no es de confianza (laboratorio).
```

Desarrollo y pruebas (publica en 127.0.0.1 los puertos de infraestructura: 55432, 3310, 8443, 8333, 1025/8025):

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d
./reiniciar.sh                       # backend (4000) y frontend (3000) con npm, fuera de contenedores
# Suite oficial (Linux + Node 22, igual que producción; base certificados_test y buckets *-test):
docker compose -f docker-compose.yml -f docker-compose.dev.yml run --rm pruebas
```

Usuarios sintéticos del seed (contraseña = `SEED_PASSWORD`): `graduado.demo@lab.espe.test`, `operador.demo@lab.espe.test`, `certificador.demo@lab.espe.test`, `certificador2.demo@lab.espe.test`. Cada uno enrola su MFA en el primer ingreso. `carla.pendiente@lab.espe.test` (cédula `1700000002`) consta en el registro académico pero aún no tiene contraseña: se activa desde «Activar mi cuenta».

En Windows con Node 24, `npm test` puede terminar con una caída nativa `0xC0000409` del proceso de Jest (no es un fallo de las pruebas). Por eso la suite oficial se ejecuta en el contenedor Linux.

### Comandos de TI

| Comando (`docker compose exec backend npx ts-node scripts/…`) | Paso del flujo criptográfico |
|---|---|
| `cripto.ts vigilar` | Monitorear perfiles, generaciones de clave, vencimientos y riesgo cuántico |
| `cripto.ts probar-perfil <PERFIL>` | Probar la alternativa con un PDF sintético |
| `cripto.ts revocar-clave <PERFIL> "<motivo>"` | Clave comprometida: CRL y suspensión (fail-closed) |
| `cripto.ts rotar-clave <PERFIL> "<motivo>"` | Nueva generación de clave en el HSM |
| `politica-cripto.ts` (`npm run cripto:politica`) | Activar un perfil probado (nueva versión de la política) |
| `cripto.ts reevaluar` | Re-verificar los documentos vigentes |
| `cripto.ts anclar` / `auditoria.ts verificar\|exportar` | Ancla firmada y verificación de la cadena de auditoría |
| `docker compose exec respaldo node respaldo.js ahora\|restaurar-prueba` | Respaldo inmediato / prueba de restauración (RTO) |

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
| 8 | Corrección (sustitución) y revocación con doble control | Implementado |
| 9 | Indicadores, auditoría firmada, WORM, respaldos y despliegue segmentado | Implementado |
| 10 | Registro seguro de cuentas (activación de graduados, invitaciones y bajas de personal) | Implementado |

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

## Módulo 8 – Corrección (sustitución) y revocación

Según la matriz legal (sección 7): «Error legítimo de nombre o carrera: solicitud autenticada, respaldo de fuente, aprobación doble, nueva versión… Original preservado; consulta marca versión sustituida y muestra estado vigente».

- **Corrección:** el graduado (u operador) solicita → el operador asignado la revisa contra el registro → un certificador distinto decide con MFA → se emite una **nueva versión** firmada; la anterior queda `SUSTITUIDA` (no se borra). Si es un título, el registro oficial vuelve a `PENDIENTE` (corrección nacional).
- **Revocación:** el operador o un certificador la propone → **otro** certificador la aprueba con MFA → el documento queda `REVOCADO`: no se entrega y el verificador lo marca.

| Control | Riesgo que mitiga | Implementación | Prueba (`test/cambios.e2e.spec.ts`) |
|---|---|---|---|
| Doble control: quien solicita o revisa no decide; decisión con MFA | Fraude interno (p. ej., cambiar la carrera antes de firmar) | `CambiosService.decidir` | «doble control: el certificador que propone…» |
| Corrección de carrera solo si consta en el registro académico y cumple requisitos | Datos de origen manipulados | `aplicarCorreccion` | «exige que conste en el registro» |
| Versionado sin borrado; la versión sustituida no se entrega | Pérdida de evidencia / uso de versiones erróneas | `SUSTITUIDO` + trigger de inmutabilidad | «v2 vigente y v1 sustituida» |
| El verificador informa que existe una versión vigente (sin revelar su código) | Uso de una versión superada | `versionVigente` | idem |
| Revocación: no se entrega y se verifica como `REVOCADO` | Documentos emitidos por error | `decidir` (REVOCACION) | «queda revocado y no se entrega» |
| Roles: el graduado solo corrige; el certificador solo propone revocaciones; solo el operador asignado revisa | Abuso de atribuciones | `solicitar`, `revisar` | «Permisos y reglas» |
| Validación del valor propuesto (solo letras y signos de nombre) | Inyección / XSS almacenado | `SolicitarCambioDto` | «valida el texto» |

### Pendientes conocidos del módulo 8

- ~~Revocación de la clave de firma desde la herramienta de TI~~: resuelto en el módulo 9 (`cripto.ts revocar-clave`).
- Respaldo documental adjunto a la solicitud de corrección (hoy: motivo + verificación del operador contra el registro).

## Módulo 9 – Indicadores, auditoría firmada, WORM, respaldos y despliegue

| Control | Riesgo que mitiga | Implementación | Evidencia |
|---|---|---|---|
| Indicadores de la matriz (tiempos, rechazos, verificaciones) solo para el Certificador; el graduado ve quién accedió a su expediente | Opacidad / acceso indebido sin rastro | `ReportesService`, `GET reportes/indicadores`, `GET mis-accesos` | `test/reportes.e2e.spec.ts` |
| La app se conecta con `certificados_rt` (sin dueño): no puede alterar la auditoría ni los certificados emitidos | Borrado de evidencias desde la app comprometida | Migración `rol_runtime` | «el rol de ejecución no puede…» |
| Anclas de auditoría: el último hash de la cadena se firma en el HSM cada 10 min | Reescritura completa de la cadena por un administrador de BD | `AnclaAuditoriaService` | `cripto.ts anclar`, `auditoria.ts verificar` |
| Repositorio WORM: Object Lock COMPLIANCE, 3650 días | Borrado o sobrescritura de certificados emitidos | `FileVaultService` (S3), `s3-init.ts` | Prueba WORM en `test/emision.e2e.spec.ts` (borrado y bypass → AccessDenied) |
| Respaldos pull-only cifrados cada 60 min (RPO ≤ 1 h) y prueba de restauración | Ransomware / pérdida de datos | `respaldo/respaldo.js` | `restaurar-prueba`: 1,8 s, conteos coinciden salvo eventos posteriores al respaldo |
| Agilidad criptográfica operable por TI (vigilar, probar, revocar, rotar, reevaluar) | Algoritmo o clave comprometidos | `scripts/cripto.ts` + endpoints del servicio criptográfico | Ejecución manual registrada en este README |
| Segmentación por zonas, TLS 1.3 + HSTS, portal de verificación separado | Exposición de servicios internos / movimiento lateral | `docker-compose.yml`, `proxy/Caddyfile`, `frontend/src/middleware.ts` | TLS 1.2 rechazado; `verificar.localhost/login` → 404 |

### Pendientes conocidos del módulo 9

- Sustitutos de laboratorio sin validez legal: SoftHSM2 (no FIPS), CA y TSA propias, SeaweedFS como WORM, Mailpit.
- Sin perfiles poscuánticos (ML-DSA/SLH-DSA): el HSM de laboratorio no los soporta; `vigilar` lo reporta.
- El registro oficial (SNIESE) sigue siendo conciliación manual.

## Módulo 10 – Registro seguro de cuentas

Sin autorregistro libre y sin cuentas creadas por TI con contraseñas conocidas:

- **Graduados – activación:** `/activar` → cédula + correo institucional. Solo si constan en el registro académico se envía un enlace de un solo uso (30 min) al correo institucional; el titular crea su contraseña y enrola MFA (sin MFA la cuenta no sirve).
- **Personal – invitación:** un certificador invita (sección «Personal») con MFA; el invitado recibe un enlace de un solo uso (24 h). Altas y bajas de **certificador** quedan pendientes hasta que **otro** certificador las apruebe con MFA. La baja cierra todas las sesiones al instante.

| Control | Riesgo que mitiga | Implementación | Prueba (`test/cuentas.e2e.spec.ts`) |
|---|---|---|---|
| Activación solo si cédula + correo constan en el registro académico | Cuentas falsas / suplantación | `CuentasService.solicitarActivacion` | «quien consta en el registro…», «conocer la cédula de otra persona no basta» |
| Respuesta idéntica consten o no los datos; envío sin esperar al SMTP | Enumeración de graduados | `MENSAJE_ACTIVACION`, `enviarDirecto` sin `await` | «misma respuesta exista o no la persona» |
| Enlace aleatorio de 256 bits, solo su hash en la BD, un solo uso, caducidad; uno nuevo invalida el anterior | Robo o reutilización del enlace | `TokenCuenta`, `updateMany … usadoAt: null` | «el enlace es de un solo uso, caduca…» |
| El enlace viaja en el fragmento `#t=` y el correo no se guarda en la bandeja de salida | Fuga del enlace por registros del proxy o lectura de la BD | `enlace()`, `enviarDirecto` | «solo queda el hash… no se guarda en la bandeja» |
| Una cuenta activa no puede «reactivarse» | Toma de cuenta cambiando la contraseña | Filtro `passwordHash = SIN_CONTRASENA` | «una cuenta ya activa no puede reactivarse» |
| Tras crear la contraseña la sesión es previa a MFA | Cuenta usable sin segundo factor | `sessions.create({ mfaVerified: false })` | idem (401 hasta enrolar) |
| Invitaciones y bajas con MFA de operación; solo CERTIFICADOR | Abuso de atribuciones | `CuentasController` (`@Roles('CERTIFICADOR')`) | «sin MFA válido no hay invitación…» |
| Doble control para altas/bajas de certificador; nadie decide sobre sí mismo ni sobre lo que solicitó; siempre quedan ≥ 2 certificadores | Toma de control por un solo certificador | `decidir`, `desactivar` | «doble control: el alta…», «nadie se da de baja a sí mismo…» |
| Límite de 5 peticiones/min en los endpoints públicos de cuenta | Fuerza bruta / enumeración masiva | `@Throttle(CUENTA_THROTTLE)` | — |

En el laboratorio los correos llegan a Mailpit (http://127.0.0.1:8025).

## Certificado con QR sellado y documentos de muestra

- El certificado (anverso + reverso) lleva un QR con **código, nombre, cédula enmascarada (17\*\*\*\*\*\*03) y fecha** en texto, más un **sello ECDSA P-256 firmado en el HSM** sobre esos datos (`src/emision/sello-qr.ts`). Un QR fabricado o con un dato cambiado no tiene sello válido: el portal (`POST /api/verificar/qr`, o escaneo con la cámara) lo marca como **QR FALSIFICADO**. El sello queda inmutable en la base (trigger).
- El PDF completo sigue firmado en PAdES con sello de tiempo: subirlo al verificador comprueba integridad, registro y vigencia.
- `muestras/`: cédulas sintéticas (`npx ts-node scripts/muestras-cedula.ts muestras`) y `vista-certificado.pdf` (`scripts/vista-certificado.ts`, vista previa de diseño no registrada).
- Pruebas: `test/verificacion.e2e.spec.ts` › «QR con sello digital».
