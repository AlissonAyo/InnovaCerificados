// Usuarios SINTÉTICOS para laboratorio. No usar datos reales.
// Cada usuario enrola su MFA en el primer ingreso.
import { PrismaClient, Role } from '@prisma/client';
import { hashPassword, passwordPolicyError } from '../src/auth/password';
import { SIN_CONTRASENA } from '../src/cuentas/cuentas.service';

const prisma = new PrismaClient();

// Cuentas iniciales de la instalación. Dos certificadores: el doble control de altas y bajas de
// certificadores exige siempre a otro certificador distinto.
const USERS: { email: string; fullName: string; role: Role; cedula?: string }[] = [
  { email: 'graduado.demo@lab.espe.test', fullName: 'Ana Graduada (sintético)', role: 'GRADUADO', cedula: '1700000001' },
  { email: 'operador.demo@lab.espe.test', fullName: 'Luis Operador (sintético)', role: 'OPERADOR' },
  { email: 'certificador.demo@lab.espe.test', fullName: 'Marta Certificadora (sintético)', role: 'CERTIFICADOR' },
  { email: 'certificador2.demo@lab.espe.test', fullName: 'Pedro Certificador (sintético)', role: 'CERTIFICADOR' },
];

async function main() {
  const password = process.env.SEED_PASSWORD ?? '';
  const policy = passwordPolicyError(password);
  if (policy) throw new Error(`SEED_PASSWORD no válido: ${policy}`);
  const passwordHash = await hashPassword(password);
  for (const u of USERS) {
    await prisma.user.upsert({ where: { email: u.email }, update: u.cedula ? { cedula: u.cedula } : {}, create: { ...u, passwordHash, activadoAt: new Date() } });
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

  // Graduada que consta en el registro académico pero todavía NO activó su cuenta (sin contraseña):
  // la activa ella misma con su cédula y su correo institucional.
  const pendiente = await prisma.user.upsert({
    where: { email: 'carla.pendiente@lab.espe.test' },
    update: {},
    create: { email: 'carla.pendiente@lab.espe.test', fullName: 'Carla Pendiente (sintético)', role: 'GRADUADO', cedula: '1700000002', passwordHash: SIN_CONTRASENA },
  });
  const regCarla = { carrera: 'Ingeniería en Tecnologías de la Información', creditosAprobados: 140, creditosRequeridos: 140, practicasCompletas: true, vinculacionCompleta: true, idiomaInterno: true, sinObligaciones: true, fechaActa: new Date('2026-12-01') };
  await prisma.registroAcademico.upsert({
    where: { userId_carrera: { userId: pendiente.id, carrera: regCarla.carrera } },
    update: regCarla,
    create: { ...regCarla, userId: pendiente.id },
  });
  console.log('Graduada pendiente de activación lista: carla.pendiente@lab.espe.test (cédula 1700000002)');

  // Más graduados del registro académico SIN cuenta, para pruebas manuales de activación y emisión.
  const pendientes = [
    { email: 'elena.prueba@lab.espe.test', fullName: 'Elena Prueba (sintético)', cedula: '1750000003', carrera: 'Ingeniería de Software' },
    { email: 'felipe.prueba@lab.espe.test', fullName: 'Felipe Prueba (sintético)', cedula: '1750000004', carrera: 'Ingeniería en Tecnologías de la Información' },
    { email: 'gabriela.prueba@lab.espe.test', fullName: 'Gabriela Prueba (sintético)', cedula: '1750000005', carrera: 'Ingeniería Civil' },
  ];
  for (const p of pendientes) {
    const u = await prisma.user.upsert({
      where: { email: p.email },
      update: {},
      create: { email: p.email, fullName: p.fullName, role: 'GRADUADO', cedula: p.cedula, passwordHash: SIN_CONTRASENA },
    });
    const reg = { carrera: p.carrera, creditosAprobados: 140, creditosRequeridos: 140, practicasCompletas: true, vinculacionCompleta: true, idiomaInterno: true, sinObligaciones: true, fechaActa: new Date('2026-12-01') };
    await prisma.registroAcademico.upsert({ where: { userId_carrera: { userId: u.id, carrera: p.carrera } }, update: reg, create: { ...reg, userId: u.id } });
    console.log(`Graduado pendiente de activación: ${p.email} (cédula ${p.cedula})`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
