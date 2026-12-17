-- CreateEnum
CREATE TYPE "public"."DecisionAprobacion" AS ENUM ('APROBADO', 'DEVUELTO');

-- CreateTable
CREATE TABLE "public"."Aprobacion" (
    "id" UUID NOT NULL,
    "expedienteId" UUID NOT NULL,
    "certificadorId" UUID NOT NULL,
    "decision" "public"."DecisionAprobacion" NOT NULL,
    "motivo" TEXT,
    "validacionId" UUID NOT NULL,
    "mfaStep" BIGINT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Aprobacion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Aprobacion_expedienteId_idx" ON "public"."Aprobacion"("expedienteId");

-- AddForeignKey
ALTER TABLE "public"."Aprobacion" ADD CONSTRAINT "Aprobacion_expedienteId_fkey" FOREIGN KEY ("expedienteId") REFERENCES "public"."Expediente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Aprobacion" ADD CONSTRAINT "Aprobacion_certificadorId_fkey" FOREIGN KEY ("certificadorId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
