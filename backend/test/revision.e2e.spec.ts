// Módulo 3: validación automática, revisión del operador y subsanación del graduado. Datos sintéticos.
import { INestApplication } from '@nestjs/common';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { PrismaService } from '../src/prisma/prisma.service';
import { Client, createApp, loggedIn } from './helpers';

let app: INestApplication;
let prisma: PrismaService;

const CARRERA = 'Ingeniería de Software';
const REGISTRO_OK = {
  carrera: CARRERA,
  creditosAprobados: 135,
  creditosRequeridos: 135,
  practicasCompletas: true,
  vinculacionCompleta: true,
  idiomaInterno: true,
  sinObligaciones: true,
  fechaActa: new Date('2026-11-20'),
};

async function pdf(text: string) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([595, 842]).drawText(text, { x: 50, y: 780, size: 16, font });
  return Buffer.from(await doc.save());
}

const subir = async (c: Client, expId: string, tipo = 'CEDULA') =>
  c.upload(`/api/expedientes/${expId}/documentos`, { tipoDocumento: tipo }, await pdf(`${tipo} sintético`), `${tipo}.pdf`);

/** Graduado con registro académico, expediente enviado y asignado a un operador de prueba. */
async function escenario(registro: Partial<typeof REGISTRO_OK> | null = {}, docs: string[] = ['CEDULA']) {
  const g = await loggedIn(app, prisma, 'GRADUADO');
  const o = await loggedIn(app, prisma, 'OPERADOR');
  if (registro) await prisma.registroAcademico.create({ data: { ...REGISTRO_OK, ...registro, userId: g.user.id } });
  const exp = await g.c.post('/api/expedientes', { tipo: 'CERTIFICADO_PROVISIONAL', carrera: CARRERA });
  const ids: Record<string, string> = {};
  for (const d of docs) ids[d] = (await subir(g.c, exp.body.id, d)).body.id;
  const env = await g.c.post(`/api/expedientes/${exp.body.id}/enviar`);
  expect(env.status).toBe(200);
  await prisma.expediente.update({ where: { id: exp.body.id }, data: { operadorId: o.user.id } });
  return { g, o, expId: exp.body.id as string, docs: ids };
}

const detalle = async (c: Client, id: string) => (await c.get(`/api/expedientes/${id}`)).body;
const regla = (d: { validacion: { resultados: { regla: string; ok: boolean }[] } }, r: string) =>
  d.validacion.resultados.find((x) => x.regla === r);

beforeAll(async () => {
  ({ app, prisma } = await createApp());
});
afterAll(async () => {
  await app.close();
});

describe('Validación automática contra el registro académico', () => {
  it('con todos los requisitos cumplidos queda aprobada y el expediente pasa a revisión', async () => {
    const { g, expId } = await escenario();
    const d = await detalle(g.c, expId);
    expect(d.estado).toBe('EN_REVISION');
    expect(d.validacion.aprobada).toBe(true);
  });

  it('sin registro académico en la carrera la validación falla', async () => {
    const { g, expId } = await escenario(null);
    const d = await detalle(g.c, expId);
    expect(d.validacion.aprobada).toBe(false);
    expect(regla(d, 'REGISTRO')!.ok).toBe(false);
  });

  it('detecta créditos insuficientes', async () => {
    const { g, expId } = await escenario({ creditosAprobados: 100 });
    const d = await detalle(g.c, expId);
    expect(regla(d, 'CREDITOS')).toMatchObject({ ok: false, detalle: '100 de 135 créditos' });
  });

  it('idioma externo: se cumple solo cuando el operador acepta el certificado', async () => {
    const { g, o, expId, docs } = await escenario({ idiomaInterno: false }, ['CEDULA', 'IDIOMA_EXTERNO']);
    expect(regla(await detalle(g.c, expId), 'IDIOMA')!.ok).toBe(false);
    await o.c.post(`/api/documentos/${docs.CEDULA}/aceptar`);
    await o.c.post(`/api/documentos/${docs.IDIOMA_EXTERNO}/aceptar`);
    const r = await o.c.post(`/api/expedientes/${expId}/enviar-aprobacion`);
    expect(r.status).toBe(200);
    expect(r.body.validacion.aprobada).toBe(true);
  });
});

describe('Ciclo de observación y subsanación', () => {
  it('observar → solicitar correcciones → el graduado reemplaza → reenvía → el operador acepta → aprobación', async () => {
    const { g, o, expId, docs } = await escenario();
    const obs = await o.c.post(`/api/documentos/${docs.CEDULA}/observar`, { texto: 'La cédula está ilegible, suba una copia nítida.' });
    expect(obs.status).toBe(201);
    expect((await o.c.post(`/api/expedientes/${expId}/solicitar-correcciones`)).status).toBe(200);
    let d = await detalle(g.c, expId);
    expect(d.estado).toBe('PENDIENTE_DOCUMENTACION');
    expect(d.observaciones[0].texto).toMatch(/ilegible/);

    expect((await g.c.post(`/api/expedientes/${expId}/reenviar`)).status).toBe(400);
    const nuevo = await subir(g.c, expId);
    expect(nuevo.status).toBe(201);
    d = await detalle(g.c, expId);
    expect(d.observaciones[0].estado).toBe('RESPONDIDA');
    expect((await g.c.post(`/api/expedientes/${expId}/reenviar`)).status).toBe(200);

    expect((await o.c.post(`/api/expedientes/${expId}/enviar-aprobacion`)).status).toBe(400);
    expect((await o.c.post(`/api/documentos/${nuevo.body.id}/aceptar`)).status).toBe(200);
    d = await detalle(o.c, expId);
    expect(d.observaciones[0].estado).toBe('RESUELTA');
    expect((await o.c.post(`/api/expedientes/${expId}/enviar-aprobacion`)).status).toBe(200);
    d = await detalle(o.c, expId);
    expect(d.estado).toBe('PENDIENTE_APROBACION');
    expect(d.historial.map((h: { hacia: string }) => h.hacia)).toEqual([
      'BORRADOR', 'RECIBIDO', 'EN_VALIDACION', 'EN_REVISION', 'PENDIENTE_DOCUMENTACION', 'EN_REVISION', 'PENDIENTE_APROBACION',
    ]);
  });

  it('observación general: el graduado responde y el operador la resuelve', async () => {
    const { g, o, expId, docs } = await escenario();
    const obs = await o.c.post(`/api/expedientes/${expId}/observaciones`, { texto: 'Confirme su segundo apellido.' });
    await o.c.post(`/api/expedientes/${expId}/solicitar-correcciones`);
    expect((await g.c.post(`/api/observaciones/${obs.body.id}/responder`, { texto: 'Mi segundo apellido es Pérez.' })).status).toBe(200);
    expect((await g.c.post(`/api/expedientes/${expId}/reenviar`)).status).toBe(200);
    await o.c.post(`/api/documentos/${docs.CEDULA}/aceptar`);
    expect((await o.c.post(`/api/expedientes/${expId}/enviar-aprobacion`)).status).toBe(400);
    expect((await o.c.post(`/api/observaciones/${obs.body.id}/resolver`)).status).toBe(200);
    expect((await o.c.post(`/api/expedientes/${expId}/enviar-aprobacion`)).status).toBe(200);
  });

  it('no se pueden solicitar correcciones sin observaciones', async () => {
    const { o, expId } = await escenario();
    expect((await o.c.post(`/api/expedientes/${expId}/solicitar-correcciones`)).status).toBe(400);
  });

  it('valida la longitud del texto de una observación', async () => {
    const { o, docs } = await escenario();
    expect((await o.c.post(`/api/documentos/${docs.CEDULA}/observar`, { texto: 'no' })).status).toBe(400);
  });
});

describe('Permisos y segregación', () => {
  it('el graduado no puede aceptar sus propios documentos', async () => {
    const { g, docs } = await escenario();
    expect((await g.c.post(`/api/documentos/${docs.CEDULA}/aceptar`)).status).toBe(403);
  });

  it('certificador fuera de sus atribuciones: no puede observar, aceptar ni enviar a aprobación', async () => {
    const { expId, docs } = await escenario();
    const cert = await loggedIn(app, prisma, 'CERTIFICADOR');
    expect((await cert.c.post(`/api/documentos/${docs.CEDULA}/observar`, { texto: 'Intento no permitido' })).status).toBe(403);
    expect((await cert.c.post(`/api/documentos/${docs.CEDULA}/aceptar`)).status).toBe(403);
    expect((await cert.c.post(`/api/expedientes/${expId}/enviar-aprobacion`)).status).toBe(403);
  });

  it('un operador no asignado no puede revisar el expediente', async () => {
    const { expId, docs } = await escenario();
    const otro = await loggedIn(app, prisma, 'OPERADOR');
    expect((await otro.c.post(`/api/documentos/${docs.CEDULA}/aceptar`)).status).toBe(404);
    expect((await otro.c.post(`/api/expedientes/${expId}/observaciones`, { texto: 'Intento no permitido' })).status).toBe(404);
  });

  it('un graduado no puede responder observaciones de otro expediente', async () => {
    const { o, expId } = await escenario();
    const obs = await o.c.post(`/api/expedientes/${expId}/observaciones`, { texto: 'Observación de prueba.' });
    await o.c.post(`/api/expedientes/${expId}/solicitar-correcciones`);
    const otro = await loggedIn(app, prisma, 'GRADUADO');
    expect((await otro.c.post(`/api/observaciones/${obs.body.id}/responder`, { texto: 'Respuesta ajena' })).status).toBe(404);
  });
});

describe('Máquina de estados', () => {
  it('rechaza acciones fuera del estado correspondiente', async () => {
    const { g, o, expId, docs } = await escenario();
    expect((await g.c.post(`/api/expedientes/${expId}/reenviar`)).status).toBe(409);
    await o.c.post(`/api/documentos/${docs.CEDULA}/observar`, { texto: 'Documento borroso, repetir.' });
    await o.c.post(`/api/expedientes/${expId}/solicitar-correcciones`);
    expect((await o.c.post(`/api/documentos/${docs.CEDULA}/aceptar`)).status).toBe(409);
    expect((await o.c.post(`/api/expedientes/${expId}/enviar-aprobacion`)).status).toBe(409);
  });
});
