// Pruebas de integración contra PostgreSQL real (docker compose). Datos 100 % sintéticos.
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomBytes } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuditService } from '../src/audit/audit.service';
import { hashPassword } from '../src/auth/password';
import { base32Decode, currentStep, hotp } from '../src/auth/totp';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';

const PASSWORD = 'PruebaSintetica2026';
let app: INestApplication;
let prisma: PrismaService;
let ipCounter = 1;

/** Cada prueba usa una IP distinta (X-Forwarded-For desde loopback) para no compartir el límite de peticiones. */
function newIp() {
  return `10.99.0.${ipCounter++}`;
}

async function newUser(role: 'GRADUADO' | 'OPERADOR' | 'CERTIFICADOR' = 'GRADUADO') {
  const email = `e2e.${randomBytes(4).toString('hex')}@lab.espe.test`;
  await prisma.user.create({
    data: { email, fullName: 'Usuario e2e (sintético)', role, passwordHash: await hashPassword(PASSWORD) },
  });
  return email;
}

/** Cliente con cookies y token CSRF. */
function client(ip = newIp()) {
  const agent = request.agent(app.getHttpServer());
  let csrf = '';
  return {
    agent,
    ip,
    setCsrf: (t: string) => (csrf = t),
    get: (url: string) => agent.get(url).set('X-Forwarded-For', ip),
    post: (url: string, body?: object, withCsrf = true) => {
      const r = agent.post(url).set('X-Forwarded-For', ip);
      if (withCsrf && csrf) r.set('X-CSRF-Token', csrf);
      return r.send(body ?? {});
    },
    del: (url: string, withCsrf = true) => {
      const r = agent.delete(url).set('X-Forwarded-For', ip);
      if (withCsrf && csrf) r.set('X-CSRF-Token', csrf);
      return r;
    },
  };
}

/** Login + enrolamiento MFA completo. Devuelve el cliente autenticado y el secreto TOTP. */
async function enrolled(role?: 'GRADUADO' | 'OPERADOR' | 'CERTIFICADOR') {
  const email = await newUser(role);
  const c = client();
  const login = await c.post('/api/auth/login', { email, password: PASSWORD });
  c.setCsrf(login.body.csrfToken);
  const setup = await c.post('/api/auth/mfa/setup');
  const secret: string = setup.body.secret;
  const code = hotp(base32Decode(secret), currentStep());
  const act = await c.post('/api/auth/mfa/activate', { code });
  expect(act.status).toBe(200);
  c.setCsrf(act.body.csrfToken);
  return { c, email, secret };
}

beforeAll(async () => {
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = mod.createNestApplication();
  configureApp(app);
  await app.init();
  prisma = app.get(PrismaService);
});

afterAll(async () => {
  await app.close();
});

describe('Inicio de sesión con MFA', () => {
  it('contraseña incorrecta: 401 con mensaje genérico (no revela si el usuario existe)', async () => {
    const email = await newUser();
    const a = await client().post('/api/auth/login', { email, password: 'Incorrecta2026xx' });
    const b = await client().post('/api/auth/login', { email: 'no.existe@lab.espe.test', password: 'Incorrecta2026xx' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.message).toBe(b.body.message);
  });

  it('acceso sin MFA: la sesión de solo contraseña no puede usar rutas protegidas', async () => {
    const email = await newUser();
    const c = client();
    const login = await c.post('/api/auth/login', { email, password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.mfaRequired).toBe(true);
    const r = await c.get('/api/auth/sessions');
    expect(r.status).toBe(401);
  });

  it('enrolamiento MFA y acceso completo; la cookie es HttpOnly y SameSite=Strict', async () => {
    const email = await newUser();
    const c = client();
    const login = await c.post('/api/auth/login', { email, password: PASSWORD });
    const cookie = String(login.headers['set-cookie']);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    c.setCsrf(login.body.csrfToken);
    const setup = await c.post('/api/auth/mfa/setup');
    expect(setup.body.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    const code = hotp(base32Decode(setup.body.secret), currentStep());
    const act = await c.post('/api/auth/mfa/activate', { code });
    c.setCsrf(act.body.csrfToken);
    const me = await c.get('/api/auth/me');
    expect(me.body.mfaVerified).toBe(true);
    expect(me.body.role).toBe('GRADUADO');
    expect((await c.get('/api/auth/sessions')).status).toBe(200);
  });

  it('el secreto MFA se guarda cifrado, nunca en claro', async () => {
    const { email, secret } = await enrolled();
    const u = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(u.mfaSecretEnc).toBeTruthy();
    expect(u.mfaSecretEnc).not.toContain(secret);
  });

  it('un código TOTP ya utilizado se rechaza (replay)', async () => {
    const { email, secret } = await enrolled();
    const usedStep = (await prisma.user.findUniqueOrThrow({ where: { email } })).lastTotpStep!;
    const c2 = client();
    const login = await c2.post('/api/auth/login', { email, password: PASSWORD });
    c2.setCsrf(login.body.csrfToken);
    const replay = await c2.post('/api/auth/mfa/verify', { code: hotp(base32Decode(secret), usedStep) });
    expect(replay.status).toBe(401);
    const fresh = await c2.post('/api/auth/mfa/verify', { code: hotp(base32Decode(secret), usedStep + 1n) });
    expect(fresh.status).toBe(200);
  });

  it('bloquea la cuenta tras 5 intentos fallidos, incluso con la contraseña correcta después', async () => {
    const email = await newUser();
    for (let i = 0; i < 5; i++) {
      await client().post('/api/auth/login', { email, password: 'Incorrecta2026xx' });
    }
    const r = await client().post('/api/auth/login', { email, password: PASSWORD });
    expect(r.status).toBe(401);
    const u = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(u.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
  });

  it('limita la frecuencia de intentos de login por IP (429)', async () => {
    const c = client();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await c.post('/api/auth/login', { email: 'nadie@lab.espe.test', password: 'x' })).status);
    }
    expect(statuses).toContain(429);
  });

  it('rechaza campos no declarados en el DTO (validación de entradas)', async () => {
    const r = await client().post('/api/auth/login', { email: 'a@lab.espe.test', password: 'x', role: 'CERTIFICADOR' });
    expect(r.status).toBe(400);
  });
});

describe('Sesiones', () => {
  it('sin token CSRF no se puede cerrar una sesión (403)', async () => {
    const { c } = await enrolled();
    const list = await c.get('/api/auth/sessions');
    const r = await c.del(`/api/auth/sessions/${list.body[0].id}`, false);
    expect(r.status).toBe(403);
  });

  it('no se puede revocar la sesión de otro usuario (404, sin revelar que existe)', async () => {
    const a = await enrolled();
    const b = await enrolled();
    const bSession = (await b.c.get('/api/auth/sessions')).body[0].id;
    expect((await a.c.del(`/api/auth/sessions/${bSession}`)).status).toBe(404);
    expect((await b.c.get('/api/auth/sessions')).status).toBe(200);
  });

  it('la sesión caduca por inactividad', async () => {
    const { c, email } = await enrolled();
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    await prisma.session.updateMany({ where: { userId: user.id }, data: { lastSeenAt: new Date(Date.now() - 31 * 60 * 1000) } });
    expect((await c.get('/api/auth/sessions')).status).toBe(401);
  });

  it('logout invalida la sesión en el servidor', async () => {
    const { c } = await enrolled();
    expect((await c.post('/api/auth/logout')).status).toBe(200);
    expect((await c.get('/api/auth/me')).status).toBe(401);
  });
});

describe('Auditoría protegida', () => {
  it('registra los eventos de autenticación y la cadena de hashes es íntegra', async () => {
    const { email } = await enrolled();
    const u = await prisma.user.findUniqueOrThrow({ where: { email } });
    const actions = (await prisma.auditEvent.findMany({ where: { actorId: u.id } })).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['LOGIN_PASO_CONTRASENA_OK', 'MFA_ACTIVADO']));
    expect((await app.get(AuditService).verifyChain()).ok).toBe(true);
  });

  it('la base de datos impide modificar o borrar eventos de auditoría', async () => {
    await expect(prisma.$executeRawUnsafe(`UPDATE "AuditEvent" SET action = 'ALTERADO'`)).rejects.toThrow(/solo inserción|permission denied/);
    await expect(prisma.$executeRawUnsafe(`DELETE FROM "AuditEvent"`)).rejects.toThrow(/solo inserción|permission denied/);
  });
});
