import { INestApplication } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { hashToken } from '../src/auth/session.service';
import { base32Decode, currentStep, hotp } from '../src/auth/totp';
import { MENSAJE_ACTIVACION, SIN_CONTRASENA } from '../src/cuentas/cuentas.service';
import { NotificacionesService } from '../src/notificaciones/notificaciones.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { client, codigoMfa, createApp, loggedIn, pasarTiempo, PASSWORD } from './helpers';

const NUEVA = 'Activada-Segura-2026';

describe('Registro seguro de cuentas', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const correos: { para: string; texto: string }[] = [];

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    jest.spyOn(app.get(NotificacionesService), 'enviarDirecto').mockImplementation(async (para, _asunto, texto) => {
      correos.push({ para, texto });
      return true;
    });
  });
  afterAll(async () => app.close());

  const enlaceDe = (para: string) => {
    const c = [...correos].reverse().find((x) => x.para === para);
    return c ? /#t=([A-Za-z0-9_-]{43})/.exec(c.texto)![1] : null;
  };

  async function graduadoPendiente() {
    const sufijo = randomBytes(4).toString('hex');
    const cedula = String(1000000000 + Math.floor(Math.random() * 8999999999)).slice(0, 10);
    const email = `pend.${sufijo}@lab.espe.test`;
    const user = await prisma.user.create({ data: { email, cedula, fullName: 'Pendiente e2e (sintético)', role: 'GRADUADO', passwordHash: SIN_CONTRASENA } });
    return { user, email, cedula };
  }

  describe('Activación de graduados', () => {
    it('quien consta en el registro recibe un enlace, crea su contraseña y debe enrolar MFA', async () => {
      const g = await graduadoPendiente();
      const c = client(app);
      const r = await c.post('/api/cuentas/activacion', { cedula: g.cedula, email: g.email.toUpperCase() }, false);
      expect(r.status).toBe(200);
      expect(r.body.mensaje).toBe(MENSAJE_ACTIVACION);
      const token = enlaceDe(g.email)!;
      expect(token).toBeTruthy();
      // En la base solo queda el hash del enlace; el correo no se guarda en la bandeja de salida.
      expect(await prisma.tokenCuenta.findUnique({ where: { tokenHash: hashToken(token) } })).not.toBeNull();
      expect(await prisma.correoSaliente.count({ where: { para: g.email } })).toBe(0);

      const fin = await c.post('/api/cuentas/completar', { token, password: NUEVA }, false);
      expect(fin.status).toBe(200);
      c.setCsrf(fin.body.csrfToken);
      // La sesión es previa a MFA: no puede usar la aplicación hasta enrolar el segundo factor.
      expect((await c.get('/api/expedientes')).status).toBe(401);
      const setup = await c.post('/api/auth/mfa/setup');
      const act = await c.post('/api/auth/mfa/activate', { code: hotp(base32Decode(setup.body.secret), currentStep()) });
      expect(act.status).toBe(200);
      c.setCsrf(act.body.csrfToken);
      expect((await c.get('/api/expedientes')).status).toBe(200);
      const u = await prisma.user.findUniqueOrThrow({ where: { id: g.user.id } });
      expect(u.activadoAt).not.toBeNull();
      expect(await prisma.auditEvent.count({ where: { action: 'CUENTA_ACTIVADA', entityId: g.user.id } })).toBe(1);
    });

    it('misma respuesta exista o no la persona (no permite averiguar quién está registrado)', async () => {
      const g = await graduadoPendiente();
      const antes = correos.length;
      const r1 = await client(app).post('/api/cuentas/activacion', { cedula: '0999999999', email: 'nadie@lab.espe.test' }, false);
      const r2 = await client(app).post('/api/cuentas/activacion', { cedula: g.cedula, email: 'otro@lab.espe.test' }, false);
      expect([r1.status, r2.status]).toEqual([200, 200]);
      expect(r1.body).toEqual(r2.body);
      expect(r1.body.mensaje).toBe(MENSAJE_ACTIVACION);
      expect(correos.length).toBe(antes);
    });

    it('conocer la cédula de otra persona no basta: el enlace solo llega a SU correo institucional', async () => {
      const g = await graduadoPendiente();
      await client(app).post('/api/cuentas/activacion', { cedula: g.cedula, email: 'atacante@lab.espe.test' }, false);
      expect(enlaceDe('atacante@lab.espe.test')).toBeNull();
      expect(enlaceDe(g.email)).toBeNull();
    });

    it('el enlace es de un solo uso, caduca y uno nuevo invalida el anterior', async () => {
      const g = await graduadoPendiente();
      const c = client(app);
      await c.post('/api/cuentas/activacion', { cedula: g.cedula, email: g.email }, false);
      const viejo = enlaceDe(g.email)!;
      await c.post('/api/cuentas/activacion', { cedula: g.cedula, email: g.email }, false);
      const nuevo = enlaceDe(g.email)!;
      expect(nuevo).not.toBe(viejo);
      expect((await c.post('/api/cuentas/completar', { token: viejo, password: NUEVA }, false)).status).toBe(400);
      expect((await c.post('/api/cuentas/completar', { token: nuevo, password: NUEVA }, false)).status).toBe(200);
      expect((await client(app).post('/api/cuentas/completar', { token: nuevo, password: 'Otra-Clave-2026x' }, false)).status).toBe(400);

      const h = await graduadoPendiente();
      await client(app).post('/api/cuentas/activacion', { cedula: h.cedula, email: h.email }, false);
      const t = enlaceDe(h.email)!;
      await prisma.tokenCuenta.update({ where: { tokenHash: hashToken(t) }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await client(app).post('/api/cuentas/completar', { token: t, password: NUEVA }, false)).status).toBe(400);
    });

    it('una cuenta ya activa no puede «reactivarse» para cambiarle la contraseña', async () => {
      const g = await loggedIn(app, prisma, 'GRADUADO');
      await prisma.user.update({ where: { id: g.user.id }, data: { cedula: String(Date.now()).slice(-10) } });
      const u = await prisma.user.findUniqueOrThrow({ where: { id: g.user.id } });
      await client(app).post('/api/cuentas/activacion', { cedula: u.cedula, email: u.email }, false);
      expect(enlaceDe(u.email)).toBeNull();
    });

    it('exige contraseña robusta y la cuenta pendiente no puede iniciar sesión', async () => {
      const g = await graduadoPendiente();
      expect((await client(app).post('/api/auth/login', { email: g.email, password: SIN_CONTRASENA }, false)).status).toBe(401);
      await client(app).post('/api/cuentas/activacion', { cedula: g.cedula, email: g.email }, false);
      const r = await client(app).post('/api/cuentas/completar', { token: enlaceDe(g.email), password: 'debil' }, false);
      expect(r.status).toBe(400);
    });
  });

  describe('Personal: invitaciones y bajas', () => {
    it('un certificador invita a un operador con MFA; el invitado crea su contraseña', async () => {
      const cert = await loggedIn(app, prisma, 'CERTIFICADOR');
      await pasarTiempo(prisma, cert);
      const email = `op.${randomBytes(4).toString('hex')}@lab.espe.test`;
      const r = await cert.c.post('/api/personal/invitaciones', { email, fullName: 'Nuevo Operador', role: 'OPERADOR', motivo: 'Refuerzo de secretaría', codigoMfa: await codigoMfa(prisma, cert) });
      expect(r.status).toBe(201);
      expect(r.body.estado).toBe('APLICADO');
      const token = enlaceDe(email)!;
      const fin = await client(app).post('/api/cuentas/completar', { token, password: NUEVA }, false);
      expect(fin.status).toBe(200);
      const u = await prisma.user.findUniqueOrThrow({ where: { email } });
      expect(u.role).toBe('OPERADOR');
      expect(u.activadoAt).not.toBeNull();
    });

    it('sin MFA válido no hay invitación, y otros roles no pueden invitar', async () => {
      const cert = await loggedIn(app, prisma, 'CERTIFICADOR');
      const email = `op.${randomBytes(4).toString('hex')}@lab.espe.test`;
      const r = await cert.c.post('/api/personal/invitaciones', { email, fullName: 'Nuevo Operador', role: 'OPERADOR', motivo: 'Refuerzo de secretaría', codigoMfa: '000000' });
      expect(r.status).toBe(401);
      const op = await loggedIn(app, prisma, 'OPERADOR');
      await pasarTiempo(prisma, op);
      const r2 = await op.c.post('/api/personal/invitaciones', { email, fullName: 'Nuevo Operador', role: 'OPERADOR', motivo: 'Refuerzo de secretaría', codigoMfa: await codigoMfa(prisma, op) });
      expect(r2.status).toBe(403);
      expect(await prisma.user.findUnique({ where: { email } })).toBeNull();
    });

    it('doble control: el alta de un certificador la aprueba OTRO certificador con MFA', async () => {
      const a = await loggedIn(app, prisma, 'CERTIFICADOR');
      const b = await loggedIn(app, prisma, 'CERTIFICADOR');
      await pasarTiempo(prisma, a);
      const email = `cert.${randomBytes(4).toString('hex')}@lab.espe.test`;
      const r = await a.c.post('/api/personal/invitaciones', { email, fullName: 'Nueva Certificadora', role: 'CERTIFICADOR', motivo: 'Cambio de autoridades', codigoMfa: await codigoMfa(prisma, a) });
      expect(r.body.estado).toBe('PENDIENTE_APROBACION');
      expect(enlaceDe(email)).toBeNull();
      // El mismo solicitante no puede aprobarse.
      await pasarTiempo(prisma, a);
      const self = await a.c.post(`/api/personal/movimientos/${r.body.id}/decidir`, { aprobar: true, codigoMfa: await codigoMfa(prisma, a) });
      expect(self.status).toBe(403);
      await pasarTiempo(prisma, b);
      const ok = await b.c.post(`/api/personal/movimientos/${r.body.id}/decidir`, { aprobar: true, codigoMfa: await codigoMfa(prisma, b) });
      expect(ok.status).toBe(201);
      expect(ok.body.estado).toBe('APLICADO');
      expect(enlaceDe(email)).toBeTruthy();
      const mov = await prisma.movimientoPersonal.findUniqueOrThrow({ where: { id: r.body.id } });
      expect(mov.aprobadorId).toBe(b.user.id);
      expect(mov.mfaStepAprobador).not.toBeNull();
    });

    it('baja de un operador: la cuenta queda inactiva y sus sesiones se cierran', async () => {
      const cert = await loggedIn(app, prisma, 'CERTIFICADOR');
      const op = await loggedIn(app, prisma, 'OPERADOR');
      expect((await op.c.get('/api/expedientes')).status).toBe(200);
      await pasarTiempo(prisma, cert);
      const r = await cert.c.post(`/api/personal/${op.user.id}/baja`, { motivo: 'Fin de contrato del operador', codigoMfa: await codigoMfa(prisma, cert) });
      expect(r.body.estado).toBe('APLICADO');
      expect((await op.c.get('/api/expedientes')).status).toBe(401);
      expect((await client(app).post('/api/auth/login', { email: op.email, password: PASSWORD }, false)).status).toBe(401);
    });

    it('nadie se da de baja a sí mismo y la baja de un certificador exige doble control', async () => {
      const a = await loggedIn(app, prisma, 'CERTIFICADOR');
      const b = await loggedIn(app, prisma, 'CERTIFICADOR');
      const victima = await loggedIn(app, prisma, 'CERTIFICADOR');
      await pasarTiempo(prisma, a);
      expect((await a.c.post(`/api/personal/${a.user.id}/baja`, { motivo: 'Intento de auto baja', codigoMfa: await codigoMfa(prisma, a) })).status).toBe(403);
      await pasarTiempo(prisma, a);
      const r = await a.c.post(`/api/personal/${victima.user.id}/baja`, { motivo: 'Cambio de autoridades', codigoMfa: await codigoMfa(prisma, a) });
      expect(r.body.estado).toBe('PENDIENTE_APROBACION');
      expect((await victima.c.get('/api/expedientes')).status).toBe(200);
      // El afectado no puede decidir sobre su propia baja.
      await pasarTiempo(prisma, victima);
      expect((await victima.c.post(`/api/personal/movimientos/${r.body.id}/decidir`, { aprobar: false, motivoRechazo: 'No acepto mi baja', codigoMfa: await codigoMfa(prisma, victima) })).status).toBe(403);
      await pasarTiempo(prisma, b);
      const ok = await b.c.post(`/api/personal/movimientos/${r.body.id}/decidir`, { aprobar: true, codigoMfa: await codigoMfa(prisma, b) });
      expect(ok.body.estado).toBe('APLICADO');
      expect((await victima.c.get('/api/expedientes')).status).toBe(401);
    });
  });
});
