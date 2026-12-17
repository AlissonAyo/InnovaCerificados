// Carga backend/.env para las pruebas (Node 20.12+).
import { existsSync } from 'fs';
import { join } from 'path';

const file = join(__dirname, '..', '.env');
if (existsSync(file)) process.loadEnvFile(file);
