// Utilidades compartidas de las pruebas de integración. Datos 100 % sintéticos.
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomBytes } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { hashPassword } from '../src/auth/password';
import { base32Decode, currentStep, hotp } from '../src/auth/totp';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';

export const PASSWORD = 'PruebaSintetica2026';
export type TestRole = 'GRADUADO' | 'OPERADOR' | 'CERTIFICADOR';

/** Usuarios sintéticos creados por la suite actual (se desactivan al cerrar la app). */
const creados: string[] = [];

export async function createApp() {
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = mod.createNestApplication();
  configureApp(app);
  await app.init();
  const prisma = app.get(PrismaService);
  // Al cerrar, desactiva los usuarios de esta suite: las notificaciones por rol de suites
  // posteriores no se reparten entre usuarios de ejecuciones anteriores. No se borra nada.
  const close = app.close.bind(app);
  app.close = async () => {
    if (creados.length) await prisma.user.updateMany({ where: { id: { in: creados.splice(0) } }, data: { active: false } });
    return close();
  };
  return { app, prisma };
}

let ipSeq = Math.floor(Math.random() * 200);
export function newIp() {
  ipSeq++;
  return `10.${(ipSeq >> 8) & 255}.${ipSeq & 255}.${Math.floor(Math.random() * 250) + 1}`;
}

export function client(app: INestApplication, ip = newIp()) {
  const agent = request.agent(app.getHttpServer());
  let csrf = '';
  const withHeaders = (r: request.Test, write: boolean) => {
    r.set('X-Forwarded-For', ip);
    if (write && csrf) r.set('X-CSRF-Token', csrf);
    return r;
  };
  return {
    ip,
    setCsrf: (t: string) => (csrf = t),
    get: (url: string) => withHeaders(agent.get(url), false),
    post: (url: string, body?: object, withCsrf = true) => withHeaders(agent.post(url), withCsrf).send(body ?? {}),
    upload: (url: string, fields: Record<string, string>, file: Buffer, filename: string) => {
      const r = withHeaders(agent.post(url), true);
      for (const [k, v] of Object.entries(fields)) r.field(k, v);
      return r.attach('archivo', file, filename);
    },
    del: (url: string, withCsrf = true) => withHeaders(agent.delete(url), withCsrf),
  };
}
export type Client = ReturnType<typeof client>;

/** Crea un usuario sintético, inicia sesión y enrola MFA. */
export async function loggedIn(app: INestApplication, prisma: PrismaService, role: TestRole = 'GRADUADO', fullName = 'Usuario e2e (sintético)') {
  const email = `e2e.${randomBytes(4).toString('hex')}@lab.espe.test`;
  const user = await prisma.user.create({ data: { email, fullName, role, passwordHash: await hashPassword(PASSWORD) } });
  creados.push(user.id);
  const c = client(app);
  const login = await c.post('/api/auth/login', { email, password: PASSWORD });
  c.setCsrf(login.body.csrfToken);
  const setup = await c.post('/api/auth/mfa/setup');
  const act = await c.post('/api/auth/mfa/activate', { code: hotp(base32Decode(setup.body.secret), currentStep()) });
  if (act.status !== 200) throw new Error(`No se pudo enrolar MFA: ${act.status}`);
  c.setCsrf(act.body.csrfToken);
  return { c, user, email, secret: setup.body.secret as string };
}

/** Código TOTP válido y aún no usado (si el actual ya se consumió, el siguiente: tolerancia ±1 paso). */
export async function codigoMfa(prisma: PrismaService, u: { user: { id: string }; secret: string }) {
  const { lastTotpStep } = await prisma.user.findUniqueOrThrow({ where: { id: u.user.id } });
  const step = lastTotpStep !== null && lastTotpStep >= currentStep() ? lastTotpStep + 1n : currentStep();
  return hotp(base32Decode(u.secret), step);
}

/** Simula que pasaron 30 s+ desde el último código, para usar otro en la misma prueba. */
export async function pasarTiempo(prisma: PrismaService, u: { user: { id: string } }) {
  await prisma.user.update({ where: { id: u.user.id }, data: { lastTotpStep: currentStep() - 2n } });
}
