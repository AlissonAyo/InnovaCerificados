// Aplica las migraciones a la base de pruebas (certificados_test) antes de ejecutar la suite.
// No borra datos: cada suite desactiva al terminar los usuarios sintéticos que creó (ver helpers.ts).
import { execSync } from 'child_process';
import './setup-env';

export default function globalSetup() {
  if (!process.env.DATABASE_URL?.includes('/certificados_test?')) throw new Error('Las pruebas solo pueden usar certificados_test');
  execSync('npx prisma migrate deploy', { stdio: 'ignore', env: process.env });
}
