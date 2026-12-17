-- Respaldos pull-only: rol de SOLO LECTURA para pg_dump (rol predefinido pg_read_all_data).
-- La contraseña la asigna TI con `npm run db:roles`.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'respaldo_ro') THEN
    CREATE ROLE respaldo_ro NOLOGIN;
  END IF;
END
$$;
GRANT pg_read_all_data TO respaldo_ro;
