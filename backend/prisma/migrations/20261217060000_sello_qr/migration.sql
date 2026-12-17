-- QR con sello digital: los datos del QR (código, nombre, cédula, fecha) firmados con ECDSA P-256 en el HSM.
ALTER TABLE "public"."Certificado" ADD COLUMN "qrDatos" TEXT,
ADD COLUMN "qrSello" TEXT,
ADD COLUMN "qrCertificadoPem" TEXT;

-- El sello forma parte de la evidencia: inmutable igual que el resto de datos de integridad.
CREATE OR REPLACE FUNCTION certificado_inmutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Certificado: no se permite borrar certificados emitidos';
  END IF;
  IF NEW."sha256" <> OLD."sha256" OR NEW."storageKey" <> OLD."storageKey" OR NEW."codigoVerificacion" <> OLD."codigoVerificacion"
     OR NEW."perfil" <> OLD."perfil" OR NEW."certificadoSerie" <> OLD."certificadoSerie" OR NEW."selloTiempo" <> OLD."selloTiempo"
     OR NEW."expedienteId" <> OLD."expedienteId" OR NEW."version" <> OLD."version" OR NEW."emitidoAt" <> OLD."emitidoAt"
     OR NEW."qrDatos" IS DISTINCT FROM OLD."qrDatos" OR NEW."qrSello" IS DISTINCT FROM OLD."qrSello"
     OR NEW."qrCertificadoPem" IS DISTINCT FROM OLD."qrCertificadoPem" THEN
    RAISE EXCEPTION 'Certificado: los datos de integridad son inmutables (solo puede cambiar el estado)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
