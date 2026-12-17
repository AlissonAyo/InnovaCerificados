// TI: habilita el inicio de sesión del rol de solo lectura del verificador con la contraseña de VERIFY_DB_PASSWORD.
// Uso: npm run db:rol-verificador   (el rol y sus permisos los crea la migración «verificador»)
import { PrismaClient } from '@prisma/client';

async function main() {
  const pwd = process.env.VERIFY_DB_PASSWORD ?? '';
  // ALTER ROLE no admite parámetros: se exige un formato seguro en lugar de interpolar texto libre.
  if (!/^[A-Za-z0-9_-]{24,128}$/.test(pwd)) throw new Error('VERIFY_DB_PASSWORD debe tener 24+ caracteres [A-Za-z0-9_-]');
  const prisma = new PrismaClient();
  try {
    await prisma.$executeRawUnsafe(`ALTER ROLE verificador_ro LOGIN PASSWORD '${pwd}'`);
    console.log('Rol verificador_ro habilitado (solo lectura + registro de consultas).');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
