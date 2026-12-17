// Alta de usuarios por el personal de TI (no existe pantalla de administración: TI no es usuario de la app).
// Uso: npm run user:create -- <correo> "<Nombre completo>" <GRADUADO|OPERADOR|CERTIFICADOR>
// Genera una contraseña temporal aleatoria que se muestra una sola vez.
import { PrismaClient, Role } from '@prisma/client';
import { randomBytes } from 'crypto';
import { hashPassword } from '../src/auth/password';

async function main() {
  const [email, fullName, role] = process.argv.slice(2);
  if (!email || !fullName || !(role in Role)) {
    throw new Error('Uso: npm run user:create -- <correo> "<Nombre>" <GRADUADO|OPERADOR|CERTIFICADOR>');
  }
  const temp = randomBytes(12).toString('base64url') + 'Aa1';
  const prisma = new PrismaClient();
  try {
    await prisma.user.create({
      data: { email: email.toLowerCase(), fullName, role: role as Role, passwordHash: await hashPassword(temp) },
    });
    console.log(`Usuario creado: ${email} (${role}). Contraseña temporal: ${temp}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
