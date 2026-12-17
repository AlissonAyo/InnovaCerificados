// Herramienta de TI para la auditoría protegida (TI no es usuario de la aplicación).
// Uso:
//   npm run auditoria -- verificar                     → recalcula la cadena de hashes completa
//   npm run auditoria -- exportar [desde AAAA-MM-DD]   → exporta eventos a JSON Lines (salida estándar)
import { PrismaClient } from '@prisma/client';
import { AuditService } from '../src/audit/audit.service';
import { PrismaService } from '../src/prisma/prisma.service';

async function main() {
  const [accion, desde] = process.argv.slice(2);
  const prisma = new PrismaClient();
  try {
    if (accion === 'verificar') {
      const r = await new AuditService(prisma as unknown as PrismaService).verifyChain();
      console.log(r.ok ? `Cadena íntegra: ${r.total} eventos verificados.` : `ALERTA: cadena alterada a partir del evento ${r.brokenAtSeq} (de ${r.total}).`);
      if (!r.ok) process.exitCode = 2;
      return;
    }
    if (accion === 'exportar') {
      const where = desde ? { at: { gte: new Date(desde) } } : {};
      let cursor: bigint | undefined;
      for (;;) {
        const lote = await prisma.auditEvent.findMany({ where: { ...where, ...(cursor ? { seq: { gt: cursor } } : {}) }, orderBy: { seq: 'asc' }, take: 1000 });
        if (lote.length === 0) break;
        for (const e of lote) process.stdout.write(JSON.stringify({ ...e, seq: e.seq.toString() }) + '\n');
        cursor = lote[lote.length - 1].seq;
      }
      return;
    }
    throw new Error('Uso: npm run auditoria -- verificar | exportar [desde AAAA-MM-DD]');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
