// Módulo 4: aprobación del certificador con segregación de funciones y MFA de operación crítica.
import { INestApplication } from '@nestjs/common';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { base32Decode, currentStep, hotp } from '../src/auth/totp';
import { PrismaService } from '../src/prisma/prisma.service';
import { createApp, loggedIn } from './helpers';

let app: INestApplication;
let prisma: PrismaService;
type Usuario = Awaited<ReturnType<typeof loggedIn>>;

const CARRERA = 'Ingeniería de Software';
const REGISTRO_OK = {
  carrera: CARRERA, creditosAprobados: 135, creditosRequeridos: 135, practicasCompletas: true,
  vinculacionCompleta: true, idiomaInterno: true, sinObligaciones: true, fechaActa: new Date('2026-11-20'),
};

/** Código TOTP válido y aún no usado. Si el actual ya se consumió, se usa el siguiente (tolerancia ±1 paso). */
async function codigo(u: Usuario) {
  const { lastTotpStep } = await prisma.user.findUniqueOrThrow({ where: { id: u.user.id } });
  const step = lastTotpStep !== null && lastTotpStep >= currentStep() ? lastTotpStep + 1n : currentStep();
  return hotp(base32Decode(u.secret), step);
}

/** Simula que pasaron 30 s+ desde el último código, para poder usar otro en la misma prueba. */
async function pasarTiempo(u: Usuario) {
  await prisma.user.update({ where: { id: u.user.id }, data: { lastTotpStep: currentStep() - 2n } });
}

async function pdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([595, 842]).drawText('Cédula sintética', { x: 50, y: 780, size: 16, font });
  return Buffer.from(await doc.save());
}

/** Expediente revisado por un operador y pendiente de aprobación. */
async function pendienteDeAprobacion(registro: Partial<typeof REGISTRO_OK> = {}) {
  const g = await loggedIn(app, prisma, 'GRADUADO');
  const o = await loggedIn(app, prisma, 'OPERADOR');
  await prisma.registroAcademico.create({ data: { ...REGISTRO_OK, ...registro, userId: g.user.id } });
  const exp = (await g.c.post('/api/expedientes', { tipo: 'CERTIFICADO_PROVISIONAL', carrera: CARRERA })).body;
  const doc = (await g.c.upload(`/api/expedientes/${exp.id}/documentos`, { tipoDocumento: 'CEDULA' }, await pdf(), 'cedula.pdf')).body;
  await g.c.post(`/api/expedientes/${exp.id}/enviar`);
  await prisma.expediente.update({ where: { id: exp.id }, data: { operadorId: o.user.id } });
  await o.c.post(`/api/documentos/${doc.id}/aceptar`);
  const env = await o.c.post(`/api/expedientes/${exp.id}/enviar-aprobacion`);
  expect(env.status).toBe(200);
  return { g, o, expId: exp.id as string };
}

beforeAll(async () => {
  ({ app, prisma } = await createApp());
});
afterAll(async () => {
  await app.close();
});

describe('Aprobación con MFA de operación crítica', () => {
  it('aprueba con un código MFA nuevo y deja evidencia de la decisión', async () => {
    const { expId } = await pendienteDeAprobacion();
    const cert = await loggedIn(app, prisma, 'CERTIFICADOR');
    const r = await cert.c.post(`/api/expedientes/${expId}/aprobar`, { codigoMfa: await codigo(cert) });
    expect(r.status).toBe(200);
    const exp = await prisma.expediente.findUniqueOrThrow({ where: { id: expId }, include: { aprobaciones: true } });
    expect(exp.estado).toBe('APROBADO');
    expect(exp.aprobaciones[0]).toMatchObject({ decision: 'APROBADO', certificadorId: cert.user.id });
    expect(await prisma.auditEvent.count({ where: { entityId: expId, action: 'EMISION_APROBADA' } })).toBe(1);
  });

  it('sin código MFA o con uno incorrecto no aprueba', async () => {
    const { expId } = await pendienteDeAprobacion();
    const cert = await loggedIn(app, prisma, 'CERTIFICADOR');
    expect((await cert.c.post(`/api/expedientes/${expId}/aprobar`, {})).status).toBe(400);
    expect((await cert.c.post(`/api/expedientes/${expId}/aprobar`, { codigoMfa: '000000' })).status).toBe(401);
    expect((await prisma.expediente.findUniqueOrThrow({ where: { id: expId } })).estado).toBe('PENDIENTE_APROBACION');
  });

  it('no acepta el mismo código que se usó para iniciar sesión (replay)', async () => {
    const { expId } = await pendienteDeAprobacion();
    const cert = await loggedIn(app, prisma, 'CERTIFICADOR');
    const { lastTotpStep } = await prisma.user.findUniqueOrThrow({ where: { id: cert.user.id } });
    const usado = hotp(base32Decode(cert.secret), lastTotpStep!);
    const r = await cert.c.post(`/api/expedientes/${expId}/aprobar`, { codigoMfa: usado });
    expect(r.status).toBe(401);
    expect(r.body.message).toMatch(/ya se usó/);
  });

  it('no se puede aprobar si la validación académica falla al momento de decidir', async () => {
    const { g, expId } = await pendienteDeAprobacion();
    // El registro académico cambia después de la revisión del operador.
    await prisma.registroAcademico.updateMany({ where: { userId: g.user.id }, data: { creditosAprobados: 100 } });
    const cert = await loggedIn(app, prisma, 'CERTIFICADOR');
    const r = await cert.c.post(`/api/expedientes/${expId}/aprobar`, { codigoMfa: await codigo(cert) });
    expect(r.status).toBe(422);
    expect(r.body.message).toMatch(/Créditos/);
  });
});

describe('Segregación de funciones', () => {
  it('operador intentando aprobar: prohibido por rol', async () => {
    const { o, expId } = await pendienteDeAprobacion();
    expect((await o.c.post(`/api/expedientes/${expId}/aprobar`, { codigoMfa: '123456' })).status).toBe(403);
  });

  it('el graduado no puede aprobar su propio expediente', async () => {
    const { g, expId } = await pendienteDeAprobacion();
    expect((await g.c.post(`/api/expedientes/${expId}/aprobar`, { codigoMfa: '123456' })).status).toBe(403);
  });

  it('quien revisó el expediente como operador no puede aprobarlo aunque luego sea certificador', async () => {
    const { o, expId } = await pendienteDeAprobacion();
    await prisma.user.update({ where: { id: o.user.id }, data: { role: 'CERTIFICADOR' } });
    const r = await o.c.post(`/api/expedientes/${expId}/aprobar`, { codigoMfa: await codigo(o) });
    expect(r.status).toBe(403);
    expect(r.body.message).toMatch(/Segregación/);
  });
});

describe('Devolución para subsanación', () => {
  it('devuelve con motivo; tras la corrección, el mismo certificador puede aprobar', async () => {
    const { g, o, expId } = await pendienteDeAprobacion();
    const cert = await loggedIn(app, prisma, 'CERTIFICADOR');
    expect((await cert.c.post(`/api/expedientes/${expId}/devolver`, { motivo: 'corto', codigoMfa: await codigo(cert) })).status).toBe(400);
    const dev = await cert.c.post(`/api/expedientes/${expId}/devolver`, { motivo: 'La carrera del expediente no coincide con el acta.', codigoMfa: await codigo(cert) });
    expect(dev.status).toBe(200);
    const d = (await g.c.get(`/api/expedientes/${expId}`)).body;
    expect(d.estado).toBe('PENDIENTE_DOCUMENTACION');
    const obs = d.observaciones.find((x: { texto: string }) => x.texto.startsWith('Devuelto por el certificador'));
    expect(obs).toBeDefined();

    await g.c.post(`/api/observaciones/${obs.id}/responder`, { texto: 'Se verificó: la carrera es correcta.' });
    expect((await g.c.post(`/api/expedientes/${expId}/reenviar`)).status).toBe(200);
    expect((await o.c.post(`/api/observaciones/${obs.id}/resolver`)).status).toBe(200);
    expect((await o.c.post(`/api/expedientes/${expId}/enviar-aprobacion`)).status).toBe(200);

    await pasarTiempo(cert);
    const ap = await cert.c.post(`/api/expedientes/${expId}/aprobar`, { codigoMfa: await codigo(cert) });
    expect(ap.status).toBe(200);
    const decisiones = (await o.c.get(`/api/expedientes/${expId}`)).body.aprobaciones.map((a: { decision: string }) => a.decision);
    expect(decisiones).toEqual(['DEVUELTO', 'APROBADO']);
  });

  it('no se puede decidir sobre un expediente que no está pendiente de aprobación', async () => {
    const { expId } = await pendienteDeAprobacion();
    const cert = await loggedIn(app, prisma, 'CERTIFICADOR');
    expect((await cert.c.post(`/api/expedientes/${expId}/aprobar`, { codigoMfa: await codigo(cert) })).status).toBe(200);
    await pasarTiempo(cert);
    expect((await cert.c.post(`/api/expedientes/${expId}/aprobar`, { codigoMfa: await codigo(cert) })).status).toBe(409);
  });
});
