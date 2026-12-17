// Usuarios SINTÉTICOS para laboratorio. No usar datos reales.
// Cada usuario enrola su MFA en el primer ingreso.
import { PrismaClient, Role } from '@prisma/client';
import { hashPassword, passwordPolicyError } from '../src/auth/password';

const prisma = new PrismaClient();

const USERS: { email: string; fullName: string; role: Role }[] = [
  { email: 'graduado.demo@lab.espe.test', fullName: 'Ana Graduada (sintético)', role: 'GRADUADO' },
  { email: 'operador.demo@lab.espe.test', fullName: 'Luis Operador (sintético)', role: 'OPERADOR' },
  { email: 'certificador.demo@lab.espe.test', fullName: 'Marta Certificadora (sintético)', role: 'CERTIFICADOR' },
];

async function main() {
  const password = process.env.SEED_PASSWORD ?? '';
  const policy = passwordPolicyError(password);
  if (policy) throw new Error(`SEED_PASSWORD no válido: ${policy}`);
  const passwordHash = await hashPassword(password);
  for (const u of USERS) {
    await prisma.user.upsert({ where: { email: u.email }, update: {}, create: { ...u, passwordHash } });
    console.log(`Usuario sintético listo: ${u.email} (${u.role})`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
