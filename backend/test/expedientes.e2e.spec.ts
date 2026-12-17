// Módulo 2: expedientes, carga de documentos y visor seguro. Requiere PostgreSQL y ClamAV (docker compose).
import { INestApplication } from '@nestjs/common';
import { readFile } from 'fs/promises';
import { join, resolve } from 'path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { PrismaService } from '../src/prisma/prisma.service';
import { Client, createApp, loggedIn } from './helpers';

let app: INestApplication;
let prisma: PrismaService;

async function syntheticPdf(text: string, pages = 1) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) doc.addPage([595, 842]).drawText(`${text} – página ${i + 1}`, { x: 50, y: 780, size: 16, font });
  return Buffer.from(await doc.save());
}

// Cadena de prueba EICAR: estándar inofensivo que todo antivirus detecta como malware.
const EICAR = Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*');

async function nuevoExpediente(c: Client) {
  const r = await c.post('/api/expedientes', { tipo: 'CERTIFICADO_PROVISIONAL', carrera: 'Ingeniería de Software' });
  expect(r.status).toBe(201);
  return r.body.id as string;
}

async function subirCedula(c: Client, expId: string) {
  return c.upload(`/api/expedientes/${expId}/documentos`, { tipoDocumento: 'CEDULA' }, await syntheticPdf('Cédula sintética 0000000000'), 'cedula.pdf');
}

beforeAll(async () => {
  ({ app, prisma } = await createApp());
});
afterAll(async () => {
  await app.close();
});

describe('Solicitud del graduado', () => {
  it('crea un expediente en BORRADOR con código de seguimiento', async () => {
    const g = await loggedIn(app, prisma);
    const id = await nuevoExpediente(g.c);
    const d = await g.c.get(`/api/expedientes/${id}`);
    expect(d.body.estado).toBe('BORRADOR');
    expect(d.body.codigo).toMatch(/^EXP-\d{4}-\d{6}$/);
    expect(d.body.requisitos.length).toBeGreaterThan(0);
  });

  it('control de duplicados: no permite dos trámites abiertos del mismo tipo', async () => {
    const g = await loggedIn(app, prisma);
    await nuevoExpediente(g.c);
    const r = await g.c.post('/api/expedientes', { tipo: 'CERTIFICADO_PROVISIONAL', carrera: 'Ingeniería Civil' });
    expect(r.status).toBe(409);
  });

  it('usuario sin permisos: un operador no puede crear solicitudes', async () => {
    const o = await loggedIn(app, prisma, 'OPERADOR');
    const r = await o.c.post('/api/expedientes', { tipo: 'CERTIFICADO_PROVISIONAL', carrera: 'Ingeniería Civil' });
    expect(r.status).toBe(403);
  });

  it('no permite enviar sin los documentos obligatorios', async () => {
    const g = await loggedIn(app, prisma);
    const id = await nuevoExpediente(g.c);
    const r = await g.c.post(`/api/expedientes/${id}/enviar`);
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/Documento de identidad/);
  });

  it('envía la solicitud, la valida automáticamente, asigna un operador activo y bloquea nuevas cargas', async () => {
    const g = await loggedIn(app, prisma);
    const id = await nuevoExpediente(g.c);
    expect((await subirCedula(g.c, id)).status).toBe(201);
    const r = await g.c.post(`/api/expedientes/${id}/enviar`);
    expect(r.status).toBe(200);
    expect(r.body.estado).toBe('EN_REVISION');
    const op = await prisma.user.findUniqueOrThrow({ where: { id: r.body.operadorId } });
    expect(op.role).toBe('OPERADOR');
    expect((await subirCedula(g.c, id)).status).toBe(409);
    const d = await g.c.get(`/api/expedientes/${id}`);
    expect(d.body.historial.map((h: { hacia: string }) => h.hacia)).toEqual(['BORRADOR', 'RECIBIDO', 'EN_VALIDACION', 'EN_REVISION']);
  });
});

describe('Carga de documentos', () => {
  it('acepta un PDF válido, lo guarda cifrado y calcula su SHA-256', async () => {
    const g = await loggedIn(app, prisma);
    const id = await nuevoExpediente(g.c);
    const r = await subirCedula(g.c, id);
    expect(r.status).toBe(201);
    expect(r.body.sha256).toMatch(/^[0-9a-f]{64}$/);
    const doc = await prisma.documento.findUniqueOrThrow({ where: { id: r.body.id } });
    const raw = await readFile(join(resolve(process.env.STORAGE_DIR ?? 'storage'), 'documentos', `${doc.storageKey}.bin`));
    expect(raw.includes(Buffer.from('%PDF'))).toBe(false);
    const d = await g.c.get(`/api/expedientes/${id}`);
    expect(JSON.stringify(d.body)).not.toContain(doc.storageKey);
  });

  it('reemplazar un documento conserva la versión anterior', async () => {
    const g = await loggedIn(app, prisma);
    const id = await nuevoExpediente(g.c);
    await subirCedula(g.c, id);
    const v2 = await subirCedula(g.c, id);
    expect(v2.body.version).toBe(2);
    expect(await prisma.documento.count({ where: { expedienteId: id } })).toBe(2);
  });

  it('rechaza malware (archivo de prueba EICAR) y lo registra en auditoría', async () => {
    const g = await loggedIn(app, prisma);
    const id = await nuevoExpediente(g.c);
    const r = await g.c.upload(`/api/expedientes/${id}/documentos`, { tipoDocumento: 'CEDULA' }, EICAR, 'cedula.pdf');
    expect(r.status).toBe(422);
    expect(r.body.message).toMatch(/antimalware/);
    expect(await prisma.auditEvent.count({ where: { actorId: g.user.id, action: 'DOCUMENTO_MALWARE_RECHAZADO' } })).toBe(1);
  });

  it('rechaza un ejecutable disfrazado de PDF (firma de bytes)', async () => {
    const g = await loggedIn(app, prisma);
    const id = await nuevoExpediente(g.c);
    const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200, 0x41)]);
    const r = await g.c.upload(`/api/expedientes/${id}/documentos`, { tipoDocumento: 'CEDULA' }, exe, 'cedula.pdf');
    expect(r.status).toBe(422);
    expect(r.body.message).toMatch(/Formato no permitido/);
  });

  it('rechaza un PDF con JavaScript embebido', async () => {
    const g = await loggedIn(app, prisma);
    const id = await nuevoExpediente(g.c);
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.catalog.set(
      doc.context.obj('OpenAction') as never,
      doc.context.obj({ Type: 'Action', S: 'JavaScript', JS: doc.context.obj('app.alert(1)') }) as never,
    );
    const r = await g.c.upload(`/api/expedientes/${id}/documentos`, { tipoDocumento: 'CEDULA' }, Buffer.from(await doc.save()), 'cedula.pdf');
    expect(r.status).toBe(422);
    expect(r.body.message).toMatch(/elementos activos/);
  });

  it('rechaza archivos de más de 5 MB', async () => {
    const g = await loggedIn(app, prisma);
    const id = await nuevoExpediente(g.c);
    const big = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(5 * 1024 * 1024 + 10, 0x20)]);
    const r = await g.c.upload(`/api/expedientes/${id}/documentos`, { tipoDocumento: 'CEDULA' }, big, 'grande.pdf');
    expect(r.status).toBe(413);
  });

  it('acceso a documentos de otro graduado: no puede ver ni subir en un expediente ajeno', async () => {
    const a = await loggedIn(app, prisma);
    const b = await loggedIn(app, prisma);
    const id = await nuevoExpediente(a.c);
    expect((await b.c.get(`/api/expedientes/${id}`)).status).toBe(404);
    expect((await subirCedula(b.c, id)).status).toBe(404);
    const list = await b.c.get('/api/expedientes');
    expect(list.body.items.find((e: { id: string }) => e.id === id)).toBeUndefined();
  });
});

describe('Visor seguro', () => {
  /** Expediente enviado y asignado a un operador concreto de la prueba. */
  async function enviadoA(operadorId: string) {
    const g = await loggedIn(app, prisma, 'GRADUADO', 'Ana Graduada (sintético)');
    const id = await nuevoExpediente(g.c);
    const doc = await subirCedula(g.c, id);
    await g.c.post(`/api/expedientes/${id}/enviar`);
    await prisma.expediente.update({ where: { id }, data: { operadorId } });
    return { g, expId: id, docId: doc.body.id as string };
  }

  it('el operador asignado ve la página como imagen con marca de agua, sin caché, y queda auditado', async () => {
    const o = await loggedIn(app, prisma, 'OPERADOR', 'Luis Operador (sintético)');
    const { docId, expId } = await enviadoA(o.user.id);
    const list = await o.c.get('/api/expedientes');
    expect(list.body.items.some((e: { id: string }) => e.id === expId)).toBe(true);
    const v = await o.c.post(`/api/documentos/${docId}/visor`);
    expect(v.status).toBe(200);
    const page = await o.c.get(`/api/visor/${v.body.vistaId}/paginas/1`).buffer(true);
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toBe('image/png');
    expect(page.headers['cache-control']).toMatch(/no-store/);
    expect((page.body as Buffer).subarray(1, 4).toString()).toBe('PNG');
    const cerrar = await o.c.post(`/api/visor/${v.body.vistaId}/cerrar`);
    expect(cerrar.status).toBe(200);
    const vista = await prisma.documentoVista.findUniqueOrThrow({ where: { id: v.body.vistaId } });
    expect(vista.paginasVistas).toEqual([1]);
    expect(vista.fin).not.toBeNull();
    const acciones = (await prisma.auditEvent.findMany({ where: { actorId: o.user.id, entityId: docId } })).map((e) => e.action);
    expect(acciones).toEqual(expect.arrayContaining(['DOCUMENTO_VISTA_INICIO', 'DOCUMENTO_VISTA_FIN']));
  });

  it('la marca de agua depende de quién mira (dos usuarios obtienen imágenes distintas)', async () => {
    const o = await loggedIn(app, prisma, 'OPERADOR', 'Luis Operador (sintético)');
    const { g, docId } = await enviadoA(o.user.id);
    const vo = await o.c.post(`/api/documentos/${docId}/visor`);
    const vg = await g.c.post(`/api/documentos/${docId}/visor`);
    const po = await o.c.get(`/api/visor/${vo.body.vistaId}/paginas/1`).buffer(true);
    const pg = await g.c.get(`/api/visor/${vg.body.vistaId}/paginas/1`).buffer(true);
    expect((po.body as Buffer).equals(pg.body as Buffer)).toBe(false);
  });

  it('un operador no asignado no puede ver el documento', async () => {
    const o1 = await loggedIn(app, prisma, 'OPERADOR');
    const o2 = await loggedIn(app, prisma, 'OPERADOR');
    const { expId, docId } = await enviadoA(o1.user.id);
    expect((await o2.c.get(`/api/expedientes/${expId}`)).status).toBe(404);
    expect((await o2.c.post(`/api/documentos/${docId}/visor`)).status).toBe(404);
  });

  it('el certificador no ve expedientes que aún no llegan a aprobación', async () => {
    const o = await loggedIn(app, prisma, 'OPERADOR');
    const cert = await loggedIn(app, prisma, 'CERTIFICADOR');
    const { docId } = await enviadoA(o.user.id);
    expect((await cert.c.post(`/api/documentos/${docId}/visor`)).status).toBe(404);
  });

  it('el enlace del visor es personal: otro usuario no puede reutilizarlo', async () => {
    const o = await loggedIn(app, prisma, 'OPERADOR');
    const { g, docId } = await enviadoA(o.user.id);
    const v = await o.c.post(`/api/documentos/${docId}/visor`);
    expect((await g.c.get(`/api/visor/${v.body.vistaId}/paginas/1`)).status).toBe(404);
  });

  it('enlace del visor caducado: se rechaza', async () => {
    const o = await loggedIn(app, prisma, 'OPERADOR');
    const { docId } = await enviadoA(o.user.id);
    const v = await o.c.post(`/api/documentos/${docId}/visor`);
    await prisma.documentoVista.update({ where: { id: v.body.vistaId }, data: { expiraAt: new Date(Date.now() - 1000) } });
    expect((await o.c.get(`/api/visor/${v.body.vistaId}/paginas/1`)).status).toBe(404);
  });

  it('no existe ningún endpoint que entregue el archivo original', async () => {
    const o = await loggedIn(app, prisma, 'OPERADOR');
    const { docId } = await enviadoA(o.user.id);
    for (const url of [`/api/documentos/${docId}`, `/api/documentos/${docId}/descargar`, `/api/documentos/${docId}/archivo`]) {
      expect((await o.c.get(url)).status).toBe(404);
    }
  });
});
