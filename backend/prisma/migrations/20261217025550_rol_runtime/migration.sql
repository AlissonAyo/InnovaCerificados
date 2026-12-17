-- Mínimo privilegio: la aplicación se conecta con `certificados_rt` (sin ser dueña del esquema).
-- No puede alterar tablas, desactivar triggers ni modificar la auditoría o las evidencias.
-- Las migraciones se ejecutan con el dueño (MIGRATE_DATABASE_URL). La contraseña la asigna TI
-- con `npm run db:rol-app`; no vive en las migraciones.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'certificados_rt') THEN
    CREATE ROLE certificados_rt NOLOGIN;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO certificados_rt;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO certificados_rt;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO certificados_rt;
-- Tablas futuras creadas por el dueño: mismos permisos DML (las restricciones se agregan en su migración).
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO certificados_rt;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO certificados_rt;

-- Historial de migraciones: fuera del alcance de la aplicación.
REVOKE ALL ON "_prisma_migrations" FROM certificados_rt;

-- Auditoría: solo insertar y leer (además del trigger de solo inserción).
REVOKE UPDATE, DELETE, TRUNCATE ON "AuditEvent" FROM certificados_rt;

-- Evidencias emitidas: solo puede cambiar el estado del certificado (sustitución o revocación).
REVOKE UPDATE, DELETE, TRUNCATE ON "Certificado" FROM certificados_rt;
GRANT UPDATE (estado) ON "Certificado" TO certificados_rt;
REVOKE UPDATE, DELETE, TRUNCATE ON "Constancia" FROM certificados_rt;

-- Historial del semáforo, decisiones y vistas del visor: no se borran.
REVOKE DELETE, TRUNCATE ON "ExpedienteHistorial", "Aprobacion", "DocumentoVista", "Descarga", "ValidacionEjecucion", "VerificacionConsulta" FROM certificados_rt;
