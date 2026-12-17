// Módulo 8: corrección con nueva versión (sustitución) y revocación, con doble control. Datos sintéticos.
import { INestApplication } from '@nestjs/common';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import request from 'supertest';
import { FileVaultService } from '../src/documentos/file-vault.service';
import { EmisionService } from '../src/emision/emision.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { codigoMfa, createApp, loggedIn, newIp, pasarTiempo } from './helpers';

let app: INestApplication;
let prisma: PrismaService;
let emision: EmisionService;
let vault: FileVaultService;
jest.setTimeout(120_000);
type U = Awaited<ReturnType<typeof loggedIn>>;

async function pdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([595, 842]).drawText('Cédula sintética', { x: 50, y: 780, size: 16, font });
  return Buffer.from(await doc.save());
}

async function esperarVersion(expId: string, version: number) {
  for (let i = 0; i < 100; i++) {
    await emision.procesarExpediente(expId);
    const c = await prisma.certificado.findFirst({ where: { expedienteId: expId, version } });
    if (c) return c;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`No se emitió la versión ${version}`);
}

/** Certificado provisional emitido y disponible, con sus actores. */
async function emitido(tipo: 'CERTIFICADO_PROVISIONAL' | 'TITULO_DEFINITIVO' = 'CERTIFICADO_PROVISIONAL') {
  const g = await loggedIn(app, prisma, 'GRADUADO', 'Jose Perez Sintetico');
  const o = await loggedIn(app, prisma, 'OPERADOR');
  const cert = await loggedIn(app, prisma, 'CERTIFICADOR');
  for (const carrera of ['Ingeniería de Software', 'Ingeniería Civil']) {
    await prisma.registroAcademico.create({
      data: {
        userId: g.user.id, carrera, creditosAprobados: 140, creditosRequeridos: 135, practicasCompletas: true,
        vinculacionCompleta: true, idiomaInterno: true, sinObligaciones: true, fechaActa: new Date('2026-11-20'),
      },
    });
  }
  const exp = (await g.c.post('/api/expedientes', { tipo, carrera: 'Ingeniería de Software' })).body;
  const doc = (await g.c.upload(`/api/expedientes/${exp.id}/documentos`, { tipoDocumento: 'CEDULA' }, await pdf(), 'cedula.pdf')).body;
  await g.c.post(`/api/expedientes/${exp.id}/enviar`);
  await prisma.expediente.update({ where: { id: exp.id }, data: { operadorId: o.user.id } });
  await o.c.post(`/api/documentos/${doc.id}/aceptar`);
  await o.c.post(`/api/expedientes/${exp.id}/enviar-aprobacion`);
  await cert.c.post(`/api/expedientes/${exp.id}/aprobar`, { codigoMfa: await codigoMfa(prisma, cert) });
  const v1 = await esperarVersion(exp.id, 1);
  return { g, o, cert, expId: exp.id as string, v1 };
}

async function decidir(c: U, solId: string, aprobar = true) {
  await pasarTiempo(prisma, c);
  return c.c.post(`/api/cambios/${solId}/decidir`, { aprobar, motivo: 'Decisión registrada en la prueba automatizada', codigoMfa: await codigoMfa(prisma, c) });
}

const verificar = (pdfBytes: Buffer) =>
  request(app.getHttpServer()).post('/api/verificar').set('X-Forwarded-For', newIp()).attach('archivo', pdfBytes, 'doc.pdf');

beforeAll(async () => {
  ({ app, prisma } = await createApp());
  emision = app.get(EmisionService);
  vault = app.get(FileVaultService);
  await prisma.politicaCriptografica.create({ data: { perfil: 'PADES-RSA3072-SHA256-V1', nota: 'Prueba automatizada' } });
}, 300_000);
afterAll(async () => {
  await app.close();
});

describe('Corrección de un dato con nueva versión', () => {
  it('graduado solicita → operador revisa → certificador aprueba con MFA → v2 vigente y v1 sustituida (se conserva)', async () => {
    const { g, o, cert, expId, v1 } = await emitido();
    const sol = await g.c.post(`/api/expedientes/${expId}/cambios`, {
      tipo: 'CORRECCION', campo: 'NOMBRE', valorPropuesto: 'José Pérez Sintético', motivo: 'Faltan las tildes del nombre según la cédula.',
    });
    expect(sol.status).toBe(201);
    expect(sol.body).toMatchObject({ estado: 'SOLICITADA', valorAnterior: 'Jose Perez Sintetico' });
    expect((await o.c.post(`/api/cambios/${sol.body.id}/revisar`, { aceptar: true, nota: 'Coincide con la cédula y el registro.' })).status).toBe(200);
    expect((await decidir(cert, sol.body.id)).status).toBe(200);

    const v2 = await esperarVersion(expId, 2);
    expect(v2.estado).toBe('VIGENTE');
    expect((await prisma.certificado.findUniqueOrThrow({ where: { id: v1.id } })).estado).toBe('SUSTITUIDO');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: g.user.id } })).fullName).toBe('José Pérez Sintético');
    expect((await prisma.expediente.findUniqueOrThrow({ where: { id: expId } })).estado).toBe('DISPONIBLE');

    // La versión anterior ya no se entrega; la nueva sí.
    expect((await g.c.post(`/api/entregas/${v1.id}/enlace`, { recurso: 'CERTIFICADO' })).status).toBe(409);
    expect((await g.c.post(`/api/entregas/${v2.id}/enlace`, { recurso: 'CERTIFICADO' })).status).toBe(200);

    // El verificador marca la v1 como sustituida e indica que hay una versión vigente.
    const r1 = await verificar(await vault.get(v1.storageKey));
    expect(r1.body.resultado).toBe('SUSTITUIDO');
    expect(r1.body.registro.versionVigente.version).toBe(2);
    expect((await verificar(await vault.get(v2.storageKey))).body.resultado).toBe('VALIDO');
  });

  it('corregir la carrera exige que conste en el registro académico', async () => {
    const { o, cert, expId } = await emitido();
    const sol = await o.c.post(`/api/expedientes/${expId}/cambios`, {
      tipo: 'CORRECCION', campo: 'CARRERA', valorPropuesto: 'Ingeniería Mecatrónica', motivo: 'Prueba de carrera que no consta en el registro.',
    });
    expect(sol.body.estado).toBe('REVISADA');
    const r = await decidir(cert, sol.body.id);
    expect(r.status).toBe(422);
    expect((await prisma.solicitudCambio.findUniqueOrThrow({ where: { id: sol.body.id } })).estado).toBe('REVISADA');
  });

  it('el título corregido vuelve a requerir la conciliación del registro oficial', async () => {
    const { o, cert, expId } = await emitido('TITULO_DEFINITIVO');
    await pasarTiempo(prisma, cert);
    await cert.c.post(`/api/expedientes/${expId}/registro-oficial/confirmar`, { numeroRegistro: '1027-2026-0099', codigoMfa: await codigoMfa(prisma, cert) });
    const sol = await o.c.post(`/api/expedientes/${expId}/cambios`, {
      tipo: 'CORRECCION', campo: 'CARRERA', valorPropuesto: 'Ingeniería Civil', motivo: 'La carrera correcta según el acta es Ingeniería Civil.',
    });
    const otro = await loggedIn(app, prisma, 'CERTIFICADOR');
    expect((await decidir(otro, sol.body.id)).status).toBe(200);
    await esperarVersion(expId, 2);
    const reg = await prisma.registroOficial.findUniqueOrThrow({ where: { expedienteId: expId } });
    expect(reg).toMatchObject({ estado: 'PENDIENTE', numeroRegistro: null });
    expect((await prisma.expediente.findUniqueOrThrow({ where: { id: expId } })).estado).toBe('EMITIDO');
  });
});

describe('Revocación', () => {
  it('operador propone, certificador aprueba con MFA: el documento queda revocado y no se entrega', async () => {
    const { g, o, cert, expId, v1 } = await emitido();
    const sol = await o.c.post(`/api/expedientes/${expId}/cambios`, { tipo: 'REVOCACION', motivo: 'Se detectó que el expediente se aprobó por error administrativo.' });
    expect(sol.body.estado).toBe('REVISADA');
    expect((await decidir(cert, sol.body.id)).status).toBe(200);
    expect((await prisma.certificado.findUniqueOrThrow({ where: { id: v1.id } })).estado).toBe('REVOCADO');
    expect((await g.c.post(`/api/entregas/${v1.id}/enlace`, { recurso: 'CERTIFICADO' })).status).toBe(409);
    expect((await verificar(await vault.get(v1.storageKey))).body.resultado).toBe('REVOCADO');
  });

  it('doble control: el certificador que propone una revocación no puede aprobarla él mismo', async () => {
    const { expId } = await emitido();
    const a = await loggedIn(app, prisma, 'CERTIFICADOR');
    const b = await loggedIn(app, prisma, 'CERTIFICADOR');
    const sol = await a.c.post(`/api/expedientes/${expId}/cambios`, { tipo: 'REVOCACION', motivo: 'Prueba de doble control en revocaciones.' });
    const r = await decidir(a, sol.body.id);
    expect(r.status).toBe(403);
    expect(r.body.message).toMatch(/Segregación/);
    expect((await decidir(b, sol.body.id)).status).toBe(200);
  });
});

describe('Permisos y reglas', () => {
  it('el graduado no puede pedir revocaciones y el certificador no puede pedir correcciones', async () => {
    const { g, cert, expId } = await emitido();
    expect((await g.c.post(`/api/expedientes/${expId}/cambios`, { tipo: 'REVOCACION', motivo: 'Intento no permitido por rol.' })).status).toBe(403);
    expect((await cert.c.post(`/api/expedientes/${expId}/cambios`, { tipo: 'CORRECCION', campo: 'NOMBRE', valorPropuesto: 'Otro Nombre', motivo: 'Intento no permitido por rol.' })).status).toBe(403);
  });

  it('solo una solicitud en curso por expediente y solo el operador asignado revisa', async () => {
    const { g, expId } = await emitido();
    const body = { tipo: 'CORRECCION', campo: 'NOMBRE', valorPropuesto: 'Nombre Corregido', motivo: 'Corrección de prueba automatizada.' };
    const sol = await g.c.post(`/api/expedientes/${expId}/cambios`, body);
    expect((await g.c.post(`/api/expedientes/${expId}/cambios`, body)).status).toBe(409);
    const otro = await loggedIn(app, prisma, 'OPERADOR');
    expect((await otro.c.post(`/api/cambios/${sol.body.id}/revisar`, { aceptar: true, nota: 'Intento ajeno' })).status).toBe(404);
  });

  it('rechazo del operador: la solicitud queda RECHAZADA y el documento no cambia', async () => {
    const { g, o, expId, v1 } = await emitido();
    const sol = await g.c.post(`/api/expedientes/${expId}/cambios`, { tipo: 'CORRECCION', campo: 'NOMBRE', valorPropuesto: 'Nombre Inventado', motivo: 'Quiero cambiar mi nombre sin respaldo.' });
    expect((await o.c.post(`/api/cambios/${sol.body.id}/revisar`, { aceptar: false, nota: 'No coincide con la cédula registrada.' })).status).toBe(200);
    expect((await prisma.solicitudCambio.findUniqueOrThrow({ where: { id: sol.body.id } })).estado).toBe('RECHAZADA');
    expect((await prisma.certificado.findUniqueOrThrow({ where: { id: v1.id } })).estado).toBe('VIGENTE');
  });

  it('valida el texto del valor propuesto (sin caracteres de marcado)', async () => {
    const { g, expId } = await emitido();
    const r = await g.c.post(`/api/expedientes/${expId}/cambios`, { tipo: 'CORRECCION', campo: 'NOMBRE', valorPropuesto: '<img src=x onerror=alert(1)>', motivo: 'Prueba de validación de entradas.' });
    expect(r.status).toBe(400);
  });
});
