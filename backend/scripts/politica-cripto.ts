// Cambio de política criptográfica por el personal de TI / oficial cripto (no es usuario de la aplicación).
// Uso: npm run cripto:politica -- <PERFIL> "<motivo del cambio>"
// Solo activa perfiles que el servicio criptográfico reporta como operativos (no se vuelve a un perfil inseguro)
// y reanuda las emisiones que quedaron suspendidas.
import { PrismaClient } from '@prisma/client';
import { AuditService } from '../src/audit/audit.service';
import { loadConfig } from '../src/config';
import { CryptoServiceProvider } from '../src/cripto/firma.provider';
import { PrismaService } from '../src/prisma/prisma.service';

async function main() {
  const [perfil, nota] = process.argv.slice(2);
  if (!perfil || !nota || nota.length < 10) throw new Error('Uso: npm run cripto:politica -- <PERFIL> "<motivo (mín. 10 caracteres)>"');
  const estado = await new CryptoServiceProvider(loadConfig()).estadoPerfil(perfil);
  if (!estado.operativo) throw new Error(`El perfil ${perfil} no está operativo: ${estado.motivo}`);
  const prisma = new PrismaClient();
  try {
    const p = await prisma.politicaCriptografica.create({ data: { perfil, nota } });
    const reanudados = await prisma.trabajoEmision.updateMany({ where: { estado: 'SUSPENDIDO' }, data: { estado: 'PENDIENTE', disponibleAt: new Date() } });
    await new AuditService(prisma as unknown as PrismaService).record({
      action: 'POLITICA_CRIPTO_ACTIVADA',
      entityType: 'PoliticaCriptografica',
      entityId: String(p.version),
      details: { perfil, nota, reanudados: reanudados.count },
    });
    console.log(`Política v${p.version} activa con ${perfil}. Emisiones reanudadas: ${reanudados.count}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
