-- Auditoría firmada: anclas periódicas del último hash de la cadena, firmadas con el HSM.
CREATE TABLE "AnclaAuditoria" (
    "id" UUID NOT NULL,
    "hastaSeq" BIGINT NOT NULL,
    "hash" TEXT NOT NULL,
    "firma" TEXT NOT NULL,
    "certificadoPem" TEXT NOT NULL,
    "certificadoSerie" TEXT NOT NULL,
    "perfil" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AnclaAuditoria_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AnclaAuditoria_hastaSeq_key" ON "AnclaAuditoria"("hastaSeq");

-- Las anclas firmadas solo se insertan.
GRANT SELECT, INSERT ON "AnclaAuditoria" TO certificados_rt;
REVOKE UPDATE, DELETE, TRUNCATE ON "AnclaAuditoria" FROM certificados_rt;
