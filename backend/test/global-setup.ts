// Aplica las migraciones a la base de pruebas (certificados_test) antes de ejecutar la suite.
// No borra datos: cada suite desactiva al terminar los usuarios sintéticos que creó (ver helpers.ts).
import { execSync } from 'child_process';
import { join } from 'path';
import './setup-env';

export default function globalSetup() {
  if (!process.env.DATABASE_URL?.includes('/certificados_test?')) throw new Error('Las pruebas solo pueden usar certificados_test');
  // Las migraciones se aplican con el dueño del esquema; la app y las pruebas usan certificados_rt.
  execSync('npx prisma migrate deploy', { stdio: 'ignore', env: { ...process.env, DATABASE_URL: process.env.MIGRATE_DATABASE_URL } });
  // Buckets de prueba (documentos y WORM) con la identidad de administración.
  execSync(`npx ts-node "${join(__dirname, '..', 'scripts', 's3-init.ts')}"`, { stdio: 'ignore', env: process.env });
}
