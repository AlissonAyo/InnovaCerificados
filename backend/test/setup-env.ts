// Carga backend/.env y redirige las pruebas a una base separada (certificados_test),
// para no mezclar datos sintéticos de prueba con la base de desarrollo.
import { existsSync } from 'fs';
import { join } from 'path';

const file = join(__dirname, '..', '.env');
if (existsSync(file)) process.loadEnvFile(file);
if (process.env.DATABASE_URL && !process.env.DATABASE_URL.includes('/certificados_test')) {
  process.env.DATABASE_URL = process.env.DATABASE_URL.replace('/certificados?', '/certificados_test?');
}
if (process.env.VERIFY_DATABASE_URL && !process.env.VERIFY_DATABASE_URL.includes('/certificados_test')) {
  process.env.VERIFY_DATABASE_URL = process.env.VERIFY_DATABASE_URL.replace('/certificados?', '/certificados_test?');
}
process.env.STORAGE_DIR = join(__dirname, '..', 'storage-test');
// La cola de emisión se procesa explícitamente en las pruebas.
process.env.EMISION_WORKER = 'off';
