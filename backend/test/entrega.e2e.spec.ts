// Módulo 6: entrega autenticada, registro oficial del título, constancia de recepción y notificaciones.
// Requiere PostgreSQL, ClamAV, servicio criptográfico y Mailpit (docker compose up -d).
import { INestApplication } from '@nestjs/common';
import { createHash } from 'crypto';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import request from 'supertest';
import { FIRMA_PROVIDER, FirmaProvider } from '../src/cripto/firma.provider';
import { EmisionService } from '../src/emision/emision.service';
import { diasHabiles, EntregaService } from '../src/entrega/entrega.service';
import { NotificacionesService } from '../src/notificaciones/notificaciones.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { Client, codigoMfa, createApp, loggedIn, pasarTiempo } from './helpers';

let app: INestApplication;
let prisma: PrismaService;
let emision: EmisionService;
let entrega: EntregaService;
let notif: NotificacionesService;
let firma: FirmaProvider;
jest.setTimeout(120_000);

async function pdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([595, 842]).drawText('Cédula sintética', { x: 50, y: 780, size: 16, font });
  return Buffer.from(await doc.save());
}

/** Descarga binaria con la sesión del cliente. */
async function bajar(c: Client, url: string) {
  return c.get(url).buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on('data', (d: Buffer) => chunks.push(d));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });
}

async function emitido(tipo: 'CERTIFICADO_PROVISIONAL' | 'TITULO_DEFINITIVO' = 'CERTIFICADO_PROVISIONAL') {
  const g = await loggedIn(app, prisma, 'GRADUADO');
  const o = await loggedIn(app, prisma, 'OPERADOR');
  const cert = await loggedIn(app, prisma, 'CERTIFICADOR');
  await prisma.registroAcademico.create({
    data: {
      userId: g.user.id, carrera: 'Ingeniería de Software', creditosAprobados: 135, creditosRequeridos: 135, practicasCompletas: true,
      vinculacionCompleta: true, idiomaInterno: true, sinObligaciones: true, fechaActa: new Date('2026-11-20'),
    },
  });
  const exp = (await g.c.post('/api/expedientes', { tipo, carrera: 'Ingeniería de Software' })).body;
  const doc = (await g.c.upload(`/api/expedientes/${exp.id}/documentos`, { tipoDocumento: 'CEDULA' }, await pdf(), 'cedula.pdf')).body;
  await g.c.post(`/api/expedientes/${exp.id}/enviar`);
  await prisma.expediente.update({ where: { id: exp.id }, data: { operadorId: o.user.id } });
  await o.c.post(`/api/documentos/${doc.id}/aceptar`);
  await o.c.post(`/api/expedientes/${exp.id}/enviar-aprobacion`);
  expect((await cert.c.post(`/api/expedientes/${exp.id}/aprobar`, { codigoMfa: await codigoMfa(prisma, cert) })).status).toBe(200);
  for (let i = 0; i < 100 && !(await prisma.certificado.findFirst({ where: { expedienteId: exp.id } })); i++) {
    await emision.procesarPendientes();
    await new Promise((r) => setTimeout(r, 200));
  }
  const c = await prisma.certificado.findFirstOrThrow({ where: { expedienteId: exp.id } });
  return { g, o, cert, expId: exp.id as string, codigo: exp.codigo as string, certificado: c };
}

beforeAll(async () => {
  ({ app, prisma } = await createApp());
  emision = app.get(EmisionService);
  entrega = app.get(EntregaService);
  notif = app.get(NotificacionesService);
  firma = app.get(FIRMA_PROVIDER);
  await prisma.politicaCriptografica.create({ data: { perfil: 'PADES-RSA3072-SHA256-V1', nota: 'Prueba automatizada' } });
  while ((await emision.procesarPendientes()) > 0);
}, 300_000);
afterAll(async () => {
  await app.close();
});

describe('Entrega autenticada del certificado provisional', () => {
  it('queda disponible y el graduado lo descarga íntegro con un enlace de un solo uso', async () => {
    const { g, expId, certificado } = await emitido();
    expect((await prisma.expediente.findUniqueOrThrow({ where: { id: expId } })).estado).toBe('DISPONIBLE');
    const enlace = await g.c.post(`/api/entregas/${certificado.id}/enlace`, { recurso: 'CERTIFICADO' });
    expect(enlace.status).toBe(200);
    const r = await bajar(g.c, enlace.body.url);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.headers['cache-control']).toMatch(/no-store/);
    expect(createHash('sha256').update(r.body as Buffer).digest('hex')).toBe(certificado.sha256);
    expect((await firma.verificar(r.body as Buffer)).valido).toBe(true);
    expect(await prisma.descarga.count({ where: { recursoId: certificado.id } })).toBe(1);
    // El mismo enlace no se puede reutilizar.
    expect((await bajar(g.c, enlace.body.url)).status).toBe(410);
  });

  it('enlace de descarga caducado: se rechaza', async () => {
    const { g, certificado } = await emitido();
    const enlace = await g.c.post(`/api/entregas/${certificado.id}/enlace`, { recurso: 'CERTIFICADO' });
    await prisma.enlaceDescarga.updateMany({ where: { recursoId: certificado.id }, data: { expiraAt: new Date(Date.now() - 1000) } });
    expect((await bajar(g.c, enlace.body.url)).status).toBe(410);
  });

  it('acceso a documentos de otro graduado: ni enlace ni descarga', async () => {
    const { g, certificado } = await emitido();
    const otro = await loggedIn(app, prisma, 'GRADUADO');
    expect((await otro.c.post(`/api/entregas/${certificado.id}/enlace`, { recurso: 'CERTIFICADO' })).status).toBe(404);
    const enlace = await g.c.post(`/api/entregas/${certificado.id}/enlace`, { recurso: 'CERTIFICADO' });
    expect((await bajar(otro.c, enlace.body.url)).status).toBe(404);
  });

  it('el personal académico no puede descargar el PDF del graduado', async () => {
    const { o, cert, certificado } = await emitido();
    expect((await o.c.post(`/api/entregas/${certificado.id}/enlace`, { recurso: 'CERTIFICADO' })).status).toBe(403);
    expect((await cert.c.post(`/api/entregas/${certificado.id}/enlace`, { recurso: 'CERTIFICADO' })).status).toBe(403);
  });

  it('sin sesión no se puede descargar aunque se conozca el enlace', async () => {
    const { g, certificado } = await emitido();
    const enlace = await g.c.post(`/api/entregas/${certificado.id}/enlace`, { recurso: 'CERTIFICADO' });
    expect((await request(app.getHttpServer()).get(enlace.body.url)).status).toBe(401);
  });
});

describe('Título definitivo bloqueado hasta el registro oficial', () => {
  it('queda EMITIDO con registro PENDIENTE y no se puede descargar', async () => {
    const { g, expId, certificado } = await emitido('TITULO_DEFINITIVO');
    expect((await prisma.expediente.findUniqueOrThrow({ where: { id: expId } })).estado).toBe('EMITIDO');
    expect((await prisma.registroOficial.findUniqueOrThrow({ where: { expedienteId: expId } })).estado).toBe('PENDIENTE');
    const r = await g.c.post(`/api/entregas/${certificado.id}/enlace`, { recurso: 'CERTIFICADO' });
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/registro oficial/);
  });

  it('el certificador concilia el registro con MFA y entonces el título se entrega', async () => {
    const { g, o, cert, expId, certificado } = await emitido('TITULO_DEFINITIVO');
    const pend = await cert.c.get('/api/registro-oficial/pendientes');
    const fila = pend.body.find((x: { expedienteId: string }) => x.expedienteId === expId);
    expect(fila.diasHabilesRestantes).toBe(45 - diasHabiles(new Date('2026-11-20'), new Date()));
    expect((await o.c.post(`/api/expedientes/${expId}/registro-oficial/confirmar`, { numeroRegistro: '1027-2026-0001', codigoMfa: '123456' })).status).toBe(403);
    await pasarTiempo(prisma, cert);
    const ok = await cert.c.post(`/api/expedientes/${expId}/registro-oficial/confirmar`, { numeroRegistro: '1027-2026-0001', codigoMfa: await codigoMfa(prisma, cert) });
    expect(ok.status).toBe(200);
    expect((await prisma.expediente.findUniqueOrThrow({ where: { id: expId } })).estado).toBe('DISPONIBLE');
    expect((await g.c.post(`/api/entregas/${certificado.id}/enlace`, { recurso: 'CERTIFICADO' })).status).toBe(200);
  });

  it('el número de registro se valida (sin caracteres extraños)', async () => {
    const { cert, expId } = await emitido('TITULO_DEFINITIVO');
    expect((await cert.c.post(`/api/expedientes/${expId}/registro-oficial/confirmar`, { numeroRegistro: '<script>', codigoMfa: '123456' })).status).toBe(400);
  });
});

describe('Constancia digital de recepción', () => {
  it('al enviar se emite una constancia firmada, verificable e inmutable, que el graduado puede descargar', async () => {
    const { g, expId } = await emitido();
    while ((await entrega.procesarConstancias()) > 0);
    const k = await prisma.constancia.findUniqueOrThrow({ where: { expedienteId: expId } });
    const enlace = await g.c.post(`/api/entregas/${k.id}/enlace`, { recurso: 'CONSTANCIA' });
    const r = await bajar(g.c, enlace.body.url);
    expect(createHash('sha256').update(r.body as Buffer).digest('hex')).toBe(k.sha256);
    expect((await firma.verificar(r.body as Buffer)).valido).toBe(true);
    await expect(prisma.$executeRawUnsafe(`UPDATE "Constancia" SET sha256 = 'x' WHERE id = '${k.id}'`)).rejects.toThrow(/inmutables/);
  });
});

describe('Notificaciones', () => {
  it('el graduado recibe avisos del trámite; cada usuario solo ve los suyos', async () => {
    const { g, o, expId } = await emitido();
    const n = (await g.c.get('/api/notificaciones')).body;
    expect(n.items.map((x: { tipo: string }) => x.tipo)).toEqual(expect.arrayContaining(['RECIBIDO', 'APROBADO', 'DISPONIBLE']));
    expect(n.items.every((x: { expedienteId: string }) => x.expedienteId === expId)).toBe(true);
    const ajena = n.items[0].id;
    expect((await o.c.post(`/api/notificaciones/${ajena}/leer`)).status).toBe(404);
    expect((await g.c.post(`/api/notificaciones/${ajena}/leer`)).status).toBe(200);
    expect((await g.c.get('/api/notificaciones')).body.noLeidas).toBe(n.noLeidas - 1);
  });

  it('el correo solo avisa y remite al portal: sin adjuntos ni datos académicos', async () => {
    const { g, codigo, certificado } = await emitido();
    const correos = await prisma.correoSaliente.findMany({ where: { para: g.email } });
    expect(correos.length).toBeGreaterThan(0);
    for (const c of correos) {
      expect(c.texto).toContain('/login');
      expect(c.texto).not.toContain(certificado.sha256);
      expect(c.texto).not.toContain(certificado.codigoVerificacion);
      expect(c.texto).not.toMatch(/Ingeniería|créditos/);
    }
    expect(correos.some((c) => c.asunto.includes(codigo))).toBe(true);
    // Procesa la bandeja de salida (en lotes) hasta enviar los avisos de este graduado.
    for (let i = 0; i < 500 && (await prisma.correoSaliente.count({ where: { para: g.email, estado: 'PENDIENTE' } })) > 0; i++) {
      await notif.enviarPendientes();
    }
    const enviados = await prisma.correoSaliente.count({ where: { para: g.email, estado: 'ENVIADO' } });
    expect(enviados).toBe(correos.length);
  });
});
