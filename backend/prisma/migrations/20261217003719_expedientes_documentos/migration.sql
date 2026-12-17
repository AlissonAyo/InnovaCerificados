-- CreateEnum
CREATE TYPE "public"."TipoExpediente" AS ENUM ('CERTIFICADO_PROVISIONAL', 'TITULO_DEFINITIVO');

-- CreateEnum
CREATE TYPE "public"."EstadoExpediente" AS ENUM ('BORRADOR', 'RECIBIDO', 'EN_VALIDACION', 'PENDIENTE_DOCUMENTACION', 'EN_REVISION', 'PENDIENTE_APROBACION', 'APROBADO', 'RECHAZADO', 'EN_GENERACION', 'EMITIDO', 'DISPONIBLE');

-- CreateEnum
CREATE TYPE "public"."EstadoDocumento" AS ENUM ('PENDIENTE', 'ACEPTADO', 'OBSERVADO');

-- CreateTable
CREATE TABLE "public"."Expediente" (
    "id" UUID NOT NULL,
    "codigo" TEXT NOT NULL,
    "tipo" "public"."TipoExpediente" NOT NULL,
    "carrera" TEXT NOT NULL,
    "estado" "public"."EstadoExpediente" NOT NULL DEFAULT 'BORRADOR',
    "graduadoId" UUID NOT NULL,
    "operadorId" UUID,
    "enviadoAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Expediente_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."ExpedienteHistorial" (
    "id" UUID NOT NULL,
    "expedienteId" UUID NOT NULL,
    "desde" "public"."EstadoExpediente",
    "hacia" "public"."EstadoExpediente" NOT NULL,
    "actorId" UUID,
    "nota" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExpedienteHistorial_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Documento" (
    "id" UUID NOT NULL,
    "expedienteId" UUID NOT NULL,
    "tipoDocumento" TEXT NOT NULL,
    "nombreOriginal" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "tamano" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "paginas" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "estado" "public"."EstadoDocumento" NOT NULL DEFAULT 'PENDIENTE',
    "subidoPorId" UUID NOT NULL,
    "subidoAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reemplazadoAt" TIMESTAMP(3),

    CONSTRAINT "Documento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."DocumentoVista" (
    "id" UUID NOT NULL,
    "documentoId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "ip" TEXT,
    "inicio" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiraAt" TIMESTAMP(3) NOT NULL,
    "fin" TIMESTAMP(3),
    "paginasVistas" INTEGER[] DEFAULT ARRAY[]::INTEGER[],

    CONSTRAINT "DocumentoVista_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."SecuenciaCodigo" (
    "anio" INTEGER NOT NULL,
    "ultimo" INTEGER NOT NULL,

    CONSTRAINT "SecuenciaCodigo_pkey" PRIMARY KEY ("anio")
);

-- CreateIndex
CREATE UNIQUE INDEX "Expediente_codigo_key" ON "public"."Expediente"("codigo");

-- CreateIndex
CREATE INDEX "Expediente_graduadoId_idx" ON "public"."Expediente"("graduadoId");

-- CreateIndex
CREATE INDEX "Expediente_operadorId_estado_idx" ON "public"."Expediente"("operadorId", "estado");

-- CreateIndex
CREATE INDEX "ExpedienteHistorial_expedienteId_idx" ON "public"."ExpedienteHistorial"("expedienteId");

-- CreateIndex
CREATE UNIQUE INDEX "Documento_storageKey_key" ON "public"."Documento"("storageKey");

-- CreateIndex
CREATE INDEX "Documento_expedienteId_tipoDocumento_idx" ON "public"."Documento"("expedienteId", "tipoDocumento");

-- CreateIndex
CREATE INDEX "DocumentoVista_documentoId_idx" ON "public"."DocumentoVista"("documentoId");

-- CreateIndex
CREATE INDEX "DocumentoVista_userId_idx" ON "public"."DocumentoVista"("userId");

-- AddForeignKey
ALTER TABLE "public"."Expediente" ADD CONSTRAINT "Expediente_graduadoId_fkey" FOREIGN KEY ("graduadoId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Expediente" ADD CONSTRAINT "Expediente_operadorId_fkey" FOREIGN KEY ("operadorId") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ExpedienteHistorial" ADD CONSTRAINT "ExpedienteHistorial_expedienteId_fkey" FOREIGN KEY ("expedienteId") REFERENCES "public"."Expediente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ExpedienteHistorial" ADD CONSTRAINT "ExpedienteHistorial_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Documento" ADD CONSTRAINT "Documento_expedienteId_fkey" FOREIGN KEY ("expedienteId") REFERENCES "public"."Expediente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Documento" ADD CONSTRAINT "Documento_subidoPorId_fkey" FOREIGN KEY ("subidoPorId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."DocumentoVista" ADD CONSTRAINT "DocumentoVista_documentoId_fkey" FOREIGN KEY ("documentoId") REFERENCES "public"."Documento"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."DocumentoVista" ADD CONSTRAINT "DocumentoVista_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
