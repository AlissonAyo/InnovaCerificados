-- CreateEnum
CREATE TYPE "public"."EstadoCorreo" AS ENUM ('PENDIENTE', 'ENVIADO', 'FALLIDO');

-- CreateEnum
CREATE TYPE "public"."EstadoRegistroOficial" AS ENUM ('PENDIENTE', 'CONFIRMADO');

-- CreateEnum
CREATE TYPE "public"."RecursoDescarga" AS ENUM ('CERTIFICADO', 'CONSTANCIA');

-- CreateTable
CREATE TABLE "public"."Notificacion" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tipo" TEXT NOT NULL,
    "titulo" TEXT NOT NULL,
    "mensaje" TEXT NOT NULL,
    "expedienteId" UUID,
    "leidaAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notificacion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."CorreoSaliente" (
    "id" UUID NOT NULL,
    "para" TEXT NOT NULL,
    "asunto" TEXT NOT NULL,
    "texto" TEXT NOT NULL,
    "estado" "public"."EstadoCorreo" NOT NULL DEFAULT 'PENDIENTE',
    "intentos" INTEGER NOT NULL DEFAULT 0,
    "ultimoError" TEXT,
    "disponibleAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "enviadoAt" TIMESTAMP(3),

    CONSTRAINT "CorreoSaliente_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."RegistroOficial" (
    "id" UUID NOT NULL,
    "expedienteId" UUID NOT NULL,
    "estado" "public"."EstadoRegistroOficial" NOT NULL DEFAULT 'PENDIENTE',
    "remitidoAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "numeroRegistro" TEXT,
    "confirmadoAt" TIMESTAMP(3),
    "confirmadoPorId" UUID,

    CONSTRAINT "RegistroOficial_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Constancia" (
    "id" UUID NOT NULL,
    "expedienteId" UUID NOT NULL,
    "codigoVerificacion" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "tamano" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "perfil" TEXT NOT NULL,
    "certificadoSerie" TEXT NOT NULL,
    "selloTiempo" TIMESTAMP(3) NOT NULL,
    "emitidaAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Constancia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."TrabajoConstancia" (
    "id" UUID NOT NULL,
    "expedienteId" UUID NOT NULL,
    "estado" "public"."EstadoTrabajo" NOT NULL DEFAULT 'PENDIENTE',
    "intentos" INTEGER NOT NULL DEFAULT 0,
    "disponibleAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ultimoError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrabajoConstancia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."EnlaceDescarga" (
    "id" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "recurso" "public"."RecursoDescarga" NOT NULL,
    "recursoId" UUID NOT NULL,
    "expiraAt" TIMESTAMP(3) NOT NULL,
    "usadoAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnlaceDescarga_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Descarga" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "recurso" "public"."RecursoDescarga" NOT NULL,
    "recursoId" UUID NOT NULL,
    "ip" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Descarga_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Notificacion_userId_leidaAt_idx" ON "public"."Notificacion"("userId", "leidaAt");

-- CreateIndex
CREATE INDEX "CorreoSaliente_estado_disponibleAt_idx" ON "public"."CorreoSaliente"("estado", "disponibleAt");

-- CreateIndex
CREATE UNIQUE INDEX "RegistroOficial_expedienteId_key" ON "public"."RegistroOficial"("expedienteId");

-- CreateIndex
CREATE UNIQUE INDEX "Constancia_expedienteId_key" ON "public"."Constancia"("expedienteId");

-- CreateIndex
CREATE UNIQUE INDEX "Constancia_codigoVerificacion_key" ON "public"."Constancia"("codigoVerificacion");

-- CreateIndex
CREATE UNIQUE INDEX "Constancia_sha256_key" ON "public"."Constancia"("sha256");

-- CreateIndex
CREATE UNIQUE INDEX "Constancia_storageKey_key" ON "public"."Constancia"("storageKey");

-- CreateIndex
CREATE UNIQUE INDEX "TrabajoConstancia_expedienteId_key" ON "public"."TrabajoConstancia"("expedienteId");

-- CreateIndex
CREATE UNIQUE INDEX "EnlaceDescarga_tokenHash_key" ON "public"."EnlaceDescarga"("tokenHash");

-- CreateIndex
CREATE INDEX "Descarga_recurso_recursoId_idx" ON "public"."Descarga"("recurso", "recursoId");

-- AddForeignKey
ALTER TABLE "public"."Notificacion" ADD CONSTRAINT "Notificacion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."RegistroOficial" ADD CONSTRAINT "RegistroOficial_expedienteId_fkey" FOREIGN KEY ("expedienteId") REFERENCES "public"."Expediente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."RegistroOficial" ADD CONSTRAINT "RegistroOficial_confirmadoPorId_fkey" FOREIGN KEY ("confirmadoPorId") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Constancia" ADD CONSTRAINT "Constancia_expedienteId_fkey" FOREIGN KEY ("expedienteId") REFERENCES "public"."Expediente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."TrabajoConstancia" ADD CONSTRAINT "TrabajoConstancia_expedienteId_fkey" FOREIGN KEY ("expedienteId") REFERENCES "public"."Expediente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."EnlaceDescarga" ADD CONSTRAINT "EnlaceDescarga_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Descarga" ADD CONSTRAINT "Descarga_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
