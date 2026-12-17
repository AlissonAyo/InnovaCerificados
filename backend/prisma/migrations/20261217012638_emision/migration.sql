-- CreateEnum
CREATE TYPE "public"."EstadoTrabajo" AS ENUM ('PENDIENTE', 'EN_PROCESO', 'COMPLETADO', 'SUSPENDIDO', 'FALLIDO');

-- CreateEnum
CREATE TYPE "public"."EstadoCertificado" AS ENUM ('VIGENTE', 'SUSTITUIDO', 'REVOCADO');

-- CreateTable
CREATE TABLE "public"."PoliticaCriptografica" (
    "version" SERIAL NOT NULL,
    "perfil" TEXT NOT NULL,
    "nota" TEXT NOT NULL,
    "activaDesde" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PoliticaCriptografica_pkey" PRIMARY KEY ("version")
);

-- CreateTable
CREATE TABLE "public"."TrabajoEmision" (
    "id" UUID NOT NULL,
    "expedienteId" UUID NOT NULL,
    "aprobacionId" UUID NOT NULL,
    "estado" "public"."EstadoTrabajo" NOT NULL DEFAULT 'PENDIENTE',
    "intentos" INTEGER NOT NULL DEFAULT 0,
    "disponibleAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ultimoError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TrabajoEmision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Certificado" (
    "id" UUID NOT NULL,
    "expedienteId" UUID NOT NULL,
    "codigoVerificacion" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "tipo" "public"."TipoExpediente" NOT NULL,
    "sha256" TEXT NOT NULL,
    "tamano" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "perfil" TEXT NOT NULL,
    "politicaVersion" INTEGER NOT NULL,
    "algoritmoFirma" TEXT NOT NULL,
    "algoritmoHash" TEXT NOT NULL,
    "certificadoSerie" TEXT NOT NULL,
    "certificadoHuella" TEXT NOT NULL,
    "certificadoSujeto" TEXT NOT NULL,
    "selloTiempo" TIMESTAMP(3) NOT NULL,
    "estado" "public"."EstadoCertificado" NOT NULL DEFAULT 'VIGENTE',
    "emitidoAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Certificado_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TrabajoEmision_aprobacionId_key" ON "public"."TrabajoEmision"("aprobacionId");

-- CreateIndex
CREATE INDEX "TrabajoEmision_estado_disponibleAt_idx" ON "public"."TrabajoEmision"("estado", "disponibleAt");

-- CreateIndex
CREATE UNIQUE INDEX "Certificado_codigoVerificacion_key" ON "public"."Certificado"("codigoVerificacion");

-- CreateIndex
CREATE UNIQUE INDEX "Certificado_sha256_key" ON "public"."Certificado"("sha256");

-- CreateIndex
CREATE UNIQUE INDEX "Certificado_storageKey_key" ON "public"."Certificado"("storageKey");

-- CreateIndex
CREATE UNIQUE INDEX "Certificado_expedienteId_version_key" ON "public"."Certificado"("expedienteId", "version");

-- AddForeignKey
ALTER TABLE "public"."TrabajoEmision" ADD CONSTRAINT "TrabajoEmision_expedienteId_fkey" FOREIGN KEY ("expedienteId") REFERENCES "public"."Expediente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Certificado" ADD CONSTRAINT "Certificado_expedienteId_fkey" FOREIGN KEY ("expedienteId") REFERENCES "public"."Expediente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Integridad del certificado emitido: los datos de evidencia no se modifican ni se borran.
CREATE OR REPLACE FUNCTION certificado_inmutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Certificado: no se permite borrar certificados emitidos';
  END IF;
  IF NEW."sha256" <> OLD."sha256" OR NEW."storageKey" <> OLD."storageKey" OR NEW."codigoVerificacion" <> OLD."codigoVerificacion"
     OR NEW."perfil" <> OLD."perfil" OR NEW."certificadoSerie" <> OLD."certificadoSerie" OR NEW."selloTiempo" <> OLD."selloTiempo"
     OR NEW."expedienteId" <> OLD."expedienteId" OR NEW."version" <> OLD."version" OR NEW."emitidoAt" <> OLD."emitidoAt" THEN
    RAISE EXCEPTION 'Certificado: los datos de integridad son inmutables (solo puede cambiar el estado)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER certificado_proteccion
  BEFORE UPDATE OR DELETE ON "Certificado"
  FOR EACH ROW EXECUTE FUNCTION certificado_inmutable();

-- Política inicial: perfil RSA 3072 / SHA-256.
INSERT INTO "PoliticaCriptografica" (perfil, nota) VALUES ('PADES-RSA3072-SHA256-V1', 'Política inicial del laboratorio');
