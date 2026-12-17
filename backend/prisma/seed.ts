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
  // Registro académico SINTÉTICO (sustituto de laboratorio del sistema académico institucional).
  const graduado = await prisma.user.findUniqueOrThrow({ where: { email: 'graduado.demo@lab.espe.test' } });
  const registros = [
    // Cumple todo salvo idioma: debe presentar certificado externo.
    { carrera: 'Ingeniería de Software', creditosAprobados: 135, creditosRequeridos: 135, practicasCompletas: true, vinculacionCompleta: true, idiomaInterno: false, sinObligaciones: true, fechaActa: new Date('2026-11-20') },
    // Le faltan créditos: la validación lo marca y el certificador no podrá aprobar.
    { carrera: 'Ingeniería Civil', creditosAprobados: 120, creditosRequeridos: 140, practicasCompletas: true, vinculacionCompleta: false, idiomaInterno: true, sinObligaciones: true, fechaActa: null },
  ];
  for (const r of registros) {
    await prisma.registroAcademico.upsert({
      where: { userId_carrera: { userId: graduado.id, carrera: r.carrera } },
      update: r,
      create: { ...r, userId: graduado.id },
    });
  }
  console.log('Registros académicos sintéticos listos para graduado.demo');
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
