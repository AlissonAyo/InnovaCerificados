// Ejecuta la CLI de Prisma con la conexión del DUEÑO del esquema (MIGRATE_DATABASE_URL).
// La aplicación usa DATABASE_URL (rol certificados_rt, sin privilegios de dueño).
// Uso: node scripts/prisma-owner.js migrate deploy
const { spawnSync } = require('child_process');
const { existsSync } = require('fs');
const { join } = require('path');

const envFile = join(__dirname, '..', '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
if (!process.env.MIGRATE_DATABASE_URL) {
  console.error('MIGRATE_DATABASE_URL no está definido');
  process.exit(1);
}
const r = spawnSync('npx', ['prisma', ...process.argv.slice(2)], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, DATABASE_URL: process.env.MIGRATE_DATABASE_URL },
});
process.exit(r.status ?? 1);
