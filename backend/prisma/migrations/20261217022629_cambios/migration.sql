-- CreateEnum
CREATE TYPE "public"."TipoCambio" AS ENUM ('CORRECCION', 'REVOCACION');

-- CreateEnum
CREATE TYPE "public"."CampoCorreccion" AS ENUM ('NOMBRE', 'CARRERA');

-- CreateEnum
CREATE TYPE "public"."EstadoSolicitudCambio" AS ENUM ('SOLICITADA', 'REVISADA', 'APROBADA', 'RECHAZADA');

-- CreateTable
CREATE TABLE "public"."SolicitudCambio" (
    "id" UUID NOT NULL,
    "expedienteId" UUID NOT NULL,
    "tipo" "public"."TipoCambio" NOT NULL,
    "campo" "public"."CampoCorreccion",
    "valorAnterior" TEXT,
    "valorPropuesto" TEXT,
    "motivo" TEXT NOT NULL,
    "estado" "public"."EstadoSolicitudCambio" NOT NULL DEFAULT 'SOLICITADA',
    "solicitanteId" UUID NOT NULL,
    "revisorId" UUID,
    "notaRevision" TEXT,
    "revisadaAt" TIMESTAMP(3),
    "certificadorId" UUID,
    "motivoDecision" TEXT,
    "decididaAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SolicitudCambio_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SolicitudCambio_expedienteId_estado_idx" ON "public"."SolicitudCambio"("expedienteId", "estado");

-- AddForeignKey
ALTER TABLE "public"."SolicitudCambio" ADD CONSTRAINT "SolicitudCambio_expedienteId_fkey" FOREIGN KEY ("expedienteId") REFERENCES "public"."Expediente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."SolicitudCambio" ADD CONSTRAINT "SolicitudCambio_solicitanteId_fkey" FOREIGN KEY ("solicitanteId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."SolicitudCambio" ADD CONSTRAINT "SolicitudCambio_revisorId_fkey" FOREIGN KEY ("revisorId") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."SolicitudCambio" ADD CONSTRAINT "SolicitudCambio_certificadorId_fkey" FOREIGN KEY ("certificadorId") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
