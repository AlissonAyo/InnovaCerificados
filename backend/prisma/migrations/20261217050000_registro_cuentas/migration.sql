-- Registro seguro de cuentas: activación de graduados (registro académico + correo institucional)
-- e invitaciones/bajas de personal con MFA y doble control para certificadores.
-- CreateEnum
CREATE TYPE "public"."TipoTokenCuenta" AS ENUM ('ACTIVACION', 'INVITACION');

-- CreateEnum
CREATE TYPE "public"."TipoMovimientoPersonal" AS ENUM ('ALTA', 'BAJA');

-- CreateEnum
CREATE TYPE "public"."EstadoMovimientoPersonal" AS ENUM ('PENDIENTE_APROBACION', 'APLICADO', 'RECHAZADO');

-- AlterTable
ALTER TABLE "public"."User" ADD COLUMN     "activadoAt" TIMESTAMP(3),
ADD COLUMN     "cedula" TEXT;

-- CreateTable
CREATE TABLE "public"."TokenCuenta" (
    "id" UUID NOT NULL,
    "tipo" "public"."TipoTokenCuenta" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usadoAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TokenCuenta_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."MovimientoPersonal" (
    "id" UUID NOT NULL,
    "tipo" "public"."TipoMovimientoPersonal" NOT NULL,
    "role" "public"."Role" NOT NULL,
    "email" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "motivo" TEXT NOT NULL,
    "estado" "public"."EstadoMovimientoPersonal" NOT NULL,
    "userId" UUID,
    "solicitanteId" UUID NOT NULL,
    "aprobadorId" UUID,
    "mfaStepSolicitante" BIGINT NOT NULL,
    "mfaStepAprobador" BIGINT,
    "motivoRechazo" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decididoAt" TIMESTAMP(3),

    CONSTRAINT "MovimientoPersonal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TokenCuenta_tokenHash_key" ON "public"."TokenCuenta"("tokenHash");

-- CreateIndex
CREATE INDEX "TokenCuenta_userId_idx" ON "public"."TokenCuenta"("userId");

-- CreateIndex
CREATE INDEX "MovimientoPersonal_estado_idx" ON "public"."MovimientoPersonal"("estado");

-- CreateIndex
CREATE UNIQUE INDEX "User_cedula_key" ON "public"."User"("cedula");

-- AddForeignKey
ALTER TABLE "public"."TokenCuenta" ADD CONSTRAINT "TokenCuenta_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."MovimientoPersonal" ADD CONSTRAINT "MovimientoPersonal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."MovimientoPersonal" ADD CONSTRAINT "MovimientoPersonal_solicitanteId_fkey" FOREIGN KEY ("solicitanteId") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."MovimientoPersonal" ADD CONSTRAINT "MovimientoPersonal_aprobadorId_fkey" FOREIGN KEY ("aprobadorId") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Enlaces de un solo uso: no se borran (evidencia), solo se marcan como usados.
REVOKE DELETE, TRUNCATE ON "TokenCuenta" FROM certificados_rt;
-- Altas y bajas de personal: historial permanente.
REVOKE DELETE, TRUNCATE ON "MovimientoPersonal" FROM certificados_rt;
