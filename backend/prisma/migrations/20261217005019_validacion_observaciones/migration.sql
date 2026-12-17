-- CreateEnum
CREATE TYPE "public"."EstadoObservacion" AS ENUM ('ABIERTA', 'RESPONDIDA', 'RESUELTA');

-- CreateTable
CREATE TABLE "public"."RegistroAcademico" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "carrera" TEXT NOT NULL,
    "creditosAprobados" INTEGER NOT NULL,
    "creditosRequeridos" INTEGER NOT NULL,
    "practicasCompletas" BOOLEAN NOT NULL,
    "vinculacionCompleta" BOOLEAN NOT NULL,
    "idiomaInterno" BOOLEAN NOT NULL,
    "sinObligaciones" BOOLEAN NOT NULL,
    "fechaActa" TIMESTAMP(3),
    "actualizadoAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegistroAcademico_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."ValidacionEjecucion" (
    "id" UUID NOT NULL,
    "expedienteId" UUID NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "aprobada" BOOLEAN NOT NULL,
    "resultados" JSONB NOT NULL,

    CONSTRAINT "ValidacionEjecucion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Observacion" (
    "id" UUID NOT NULL,
    "expedienteId" UUID NOT NULL,
    "documentoId" UUID,
    "autorId" UUID NOT NULL,
    "texto" TEXT NOT NULL,
    "estado" "public"."EstadoObservacion" NOT NULL DEFAULT 'ABIERTA',
    "respuesta" TEXT,
    "respondidaAt" TIMESTAMP(3),
    "resueltaAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Observacion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RegistroAcademico_userId_carrera_key" ON "public"."RegistroAcademico"("userId", "carrera");

-- CreateIndex
CREATE INDEX "ValidacionEjecucion_expedienteId_at_idx" ON "public"."ValidacionEjecucion"("expedienteId", "at");

-- CreateIndex
CREATE INDEX "Observacion_expedienteId_estado_idx" ON "public"."Observacion"("expedienteId", "estado");

-- AddForeignKey
ALTER TABLE "public"."RegistroAcademico" ADD CONSTRAINT "RegistroAcademico_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ValidacionEjecucion" ADD CONSTRAINT "ValidacionEjecucion_expedienteId_fkey" FOREIGN KEY ("expedienteId") REFERENCES "public"."Expediente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Observacion" ADD CONSTRAINT "Observacion_expedienteId_fkey" FOREIGN KEY ("expedienteId") REFERENCES "public"."Expediente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Observacion" ADD CONSTRAINT "Observacion_documentoId_fkey" FOREIGN KEY ("documentoId") REFERENCES "public"."Documento"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Observacion" ADD CONSTRAINT "Observacion_autorId_fkey" FOREIGN KEY ("autorId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
