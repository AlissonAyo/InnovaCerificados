-- CreateTable
CREATE TABLE "public"."VerificacionConsulta" (
    "id" UUID NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resultado" TEXT NOT NULL,
    "codigoConsultado" TEXT,
    "recurso" "public"."RecursoDescarga",
    "recursoId" UUID,
    "conArchivo" BOOLEAN NOT NULL,
    "origen" TEXT,

    CONSTRAINT "VerificacionConsulta_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VerificacionConsulta_at_idx" ON "public"."VerificacionConsulta"("at");

-- Rol de SOLO LECTURA para el verificador público (equivale a la «Réplica Verificación RO» del diagrama de red).
-- Se crea sin login; TI le asigna contraseña con `npm run db:rol-verificador` (la contraseña no vive en migraciones).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'verificador_ro') THEN
    CREATE ROLE verificador_ro NOLOGIN;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO verificador_ro;
-- Solo lo necesario para verificar: registros emitidos y el nombre del titular (sin correo, contraseña ni MFA).
GRANT SELECT ON "Certificado", "Constancia" TO verificador_ro;
GRANT SELECT (id, tipo, carrera, "graduadoId") ON "Expediente" TO verificador_ro;
GRANT SELECT (id, "fullName") ON "User" TO verificador_ro;
-- Única escritura permitida: registrar la consulta.
GRANT INSERT ON "VerificacionConsulta" TO verificador_ro;
