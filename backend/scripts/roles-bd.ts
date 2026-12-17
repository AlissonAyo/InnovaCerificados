// TI: habilita el inicio de sesión de los roles de la base de datos con sus contraseñas del .env.
//   certificados_rt  (APP_DB_PASSWORD)    → la aplicación (DML, sin privilegios de dueño)
//   verificador_ro   (VERIFY_DB_PASSWORD) → el verificador público (solo lectura + registro de consultas)
//   respaldo_ro      (RESPALDO_DB_PASSWORD) → respaldos pull-only (solo lectura de todo)
// Uso: npm run db:roles   (se ejecuta con la conexión del dueño, MIGRATE_DATABASE_URL)
import { PrismaClient } from '@prisma/client';

const ROLES: [string, string][] = [
  ['certificados_rt', 'APP_DB_PASSWORD'],
  ['verificador_ro', 'VERIFY_DB_PASSWORD'],
  ['respaldo_ro', 'RESPALDO_DB_PASSWORD'],
];

async function main() {
  const url = process.env.MIGRATE_DATABASE_URL;
  if (!url) throw new Error('MIGRATE_DATABASE_URL no está definido');
  const prisma = new PrismaClient({ datasourceUrl: url });
  try {
    for (const [rol, variable] of ROLES) {
      const pwd = process.env[variable] ?? '';
      // ALTER ROLE no admite parámetros: se exige un formato seguro en lugar de interpolar texto libre.
      if (!/^[A-Za-z0-9_-]{24,128}$/.test(pwd)) throw new Error(`${variable} debe tener 24+ caracteres [A-Za-z0-9_-]`);
      await prisma.$executeRawUnsafe(`ALTER ROLE ${rol} LOGIN PASSWORD '${pwd}'`);
      console.log(`Rol ${rol} habilitado.`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
