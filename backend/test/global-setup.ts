// Crea/actualiza el esquema de la base de pruebas antes de ejecutar la suite.
import { execSync } from 'child_process';
import './setup-env';

export default function globalSetup() {
  execSync('npx prisma migrate deploy', { stdio: 'ignore', env: process.env });
}
