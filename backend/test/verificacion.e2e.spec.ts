// Módulo 7: verificador independiente (público, solo lectura, datos mínimos). Datos sintéticos.
import { INestApplication, ServiceUnavailableException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import request from 'supertest';
import { FIRMA_PROVIDER, FirmaProvider } from '../src/cripto/firma.provider';
import { FileVaultService } from '../src/documentos/file-vault.service';
import { EmisionService } from '../src/emision/emision.service';
import { EntregaService } from '../src/entrega/entrega.service';
import { leerQr, textoQr } from '../src/emision/sello-qr';
import { PrismaService } from '../src/prisma/prisma.service';
import { codigoMfa, createApp, loggedIn, newIp } from './helpers';

let app: INestApplication;
let prisma: PrismaService;
let emision: EmisionService;
let vault: FileVaultService;
let firma: FirmaProvider;
jest.setTimeout(120_000);

async function pdfSintetico(texto = 'Cédula sintética') {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([595, 842]).drawText(texto, { x: 50, y: 780, size: 16, font });
  return Buffer.from(await doc.save());
}

async function emitido() {
  const g = await loggedIn(app, prisma, 'GRADUADO', 'Lucía Verificable (sintético)');
  await prisma.user.update({ where: { id: g.user.id }, data: { cedula: String(Date.now()).slice(-10) } });
  const o = await loggedIn(app, prisma, 'OPERADOR');
  const cert = await loggedIn(app, prisma, 'CERTIFICADOR');
  await prisma.registroAcademico.create({
    data: {
      userId: g.user.id, carrera: 'Ingeniería de Software', creditosAprobados: 135, creditosRequeridos: 135, practicasCompletas: true,
      vinculacionCompleta: true, idiomaInterno: true, sinObligaciones: true, fechaActa: new Date('2026-11-20'),
    },
  });
  const exp = (await g.c.post('/api/expedientes', { tipo: 'CERTIFICADO_PROVISIONAL', carrera: 'Ingeniería de Software' })).body;
  const doc = (await g.c.upload(`/api/expedientes/${exp.id}/documentos`, { tipoDocumento: 'CEDULA' }, await pdfSintetico(), 'cedula.pdf')).body;
  await g.c.post(`/api/expedientes/${exp.id}/enviar`);
  await prisma.expediente.update({ where: { id: exp.id }, data: { operadorId: o.user.id } });
  await o.c.post(`/api/documentos/${doc.id}/aceptar`);
  await o.c.post(`/api/expedientes/${exp.id}/enviar-aprobacion`);
  await cert.c.post(`/api/expedientes/${exp.id}/aprobar`, { codigoMfa: await codigoMfa(prisma, cert) });
  for (let i = 0; i < 100 && !(await prisma.certificado.findFirst({ where: { expedienteId: exp.id } })); i++) {
    await emision.procesarExpediente(exp.id);
    await new Promise((r) => setTimeout(r, 200));
  }
  const c = await prisma.certificado.findFirstOrThrow({ where: { expedienteId: exp.id } });
  return { g, expId: exp.id as string, c, pdf: await vault.get(c.storageKey) };
}

/** Tercero sin cuenta (IP distinta en cada uso para no compartir el límite de peticiones). */
const tercero = () => {
  const ip = newIp();
  return {
    get: (url: string) => request(app.getHttpServer()).get(url).set('X-Forwarded-For', ip),
    subir: (pdf: Buffer, codigo?: string) => {
      const r = request(app.getHttpServer()).post('/api/verificar').set('X-Forwarded-For', ip);
      if (codigo) r.field('codigo', codigo);
      return r.attach('archivo', pdf, 'documento.pdf');
    },
  };
};

beforeAll(async () => {
  ({ app, prisma } = await createApp());
  emision = app.get(EmisionService);
  vault = app.get(FileVaultService);
  firma = app.get(FIRMA_PROVIDER);
  await prisma.politicaCriptografica.create({ data: { perfil: 'PADES-RSA3072-SHA256-V1', nota: 'Prueba automatizada' } });
}, 300_000);
afterAll(async () => {
  await app.close();
});

describe('Consulta pública por código (QR)', () => {
  it('sin cuenta, muestra solo datos mínimos del registro y advierte que el QR no prueba autenticidad', async () => {
    const { c } = await emitido();
    const r = await tercero().get(`/api/verificar/${c.codigoVerificacion}`);
    expect(r.status).toBe(200);
    expect(r.body.resultado).toBe('REGISTRADO');
    expect(r.body.registro).toMatchObject({ titular: 'Lucía Verificable (sintético)', carrera: 'Ingeniería de Software', estado: 'VIGENTE' });
    expect(r.body.aviso).toMatch(/no prueba|comprobar/i);
    const json = JSON.stringify(r.body);
    expect(json).not.toMatch(/@lab\.espe\.test|cedula|créditos|EXP-/i);
  });

  it('código inexistente → NO_ENCONTRADO; código mal formado → 400', async () => {
    expect((await tercero().get('/api/verificar/AAAAAAAAAAAAAAAAAAAAAAAAAA')).status).toBe(404);
    expect((await tercero().get('/api/verificar/<script>')).status).toBe(400);
  });

  it('limita la frecuencia de consultas por IP (anti enumeración)', async () => {
    const t = tercero();
    const st: number[] = [];
    for (let i = 0; i < 22; i++) st.push((await t.get('/api/verificar/AAAAAAAAAAAAAAAAAAAAAAAAAA')).status);
    expect(st).toContain(429);
  });
});

describe('Verificación del PDF presentado', () => {
  it('documento original → VALIDO, con firma, sello de tiempo y coincidencia de huella', async () => {
    const { c, pdf } = await emitido();
    const r = await tercero().subir(pdf, c.codigoVerificacion);
    expect(r.status).toBe(200);
    expect(r.body.resultado).toBe('VALIDO');
    expect(r.body.sha256).toBe(c.sha256);
    expect(r.body.firma).toMatchObject({ integra: true, coberturaCompleta: true, certificadoRevocado: false });
    expect(r.body.firma.selloTiempo).toBeTruthy();
  });

  it('documento alterado después de firmarse → ALTERADO', async () => {
    const { c, pdf } = await emitido();
    const alterado = Buffer.from(pdf);
    alterado[alterado.indexOf('/Helvetica') + 1] = 0x58;
    const r = await tercero().subir(alterado, c.codigoVerificacion);
    expect(r.body.resultado).toBe('ALTERADO');
    expect(r.body.registro).toBeNull();
  });

  it('QR copiado de otro certificado → QR_NO_CORRESPONDE', async () => {
    const a = await emitido();
    const b = await emitido();
    const r = await tercero().subir(a.pdf, b.c.codigoVerificacion);
    expect(r.body.resultado).toBe('QR_NO_CORRESPONDE');
  });

  it('PDF sin firma (falsificación visual) → SIN_FIRMA', async () => {
    const r = await tercero().subir(await pdfSintetico('CERTIFICADO PROVISIONAL – Persona Falsa'));
    expect(r.body.resultado).toBe('SIN_FIRMA');
  });

  it('certificado revocado → REVOCADO; sustituido → SUSTITUIDO', async () => {
    const a = await emitido();
    await prisma.certificado.update({ where: { id: a.c.id }, data: { estado: 'REVOCADO' } });
    expect((await tercero().subir(a.pdf)).body.resultado).toBe('REVOCADO');
    const b = await emitido();
    await prisma.certificado.update({ where: { id: b.c.id }, data: { estado: 'SUSTITUIDO' } });
    expect((await tercero().subir(b.pdf)).body.resultado).toBe('SUSTITUIDO');
  });

  it('indisponibilidad del servicio de verificación → NO_VERIFICABLE (503), nunca «válido»', async () => {
    const { pdf } = await emitido();
    const spy = jest.spyOn(firma, 'verificar').mockRejectedValueOnce(new ServiceUnavailableException());
    const r = await tercero().subir(pdf);
    spy.mockRestore();
    expect(r.status).toBe(503);
    expect(r.body.resultado).toBe('NO_VERIFICABLE');
  });

  it('la constancia de recepción se verifica y aclara que no acredita graduación', async () => {
    const { expId } = await emitido();
    while ((await app.get(EntregaService).procesarConstancias()) > 0);
    const k = await prisma.constancia.findUniqueOrThrow({ where: { expedienteId: expId } });
    const r = await tercero().subir(await vault.get(k.storageKey), k.codigoVerificacion);
    expect(r.body.resultado).toBe('VALIDO');
    expect(r.body.registro.aviso).toMatch(/no acredita graduación/);
  });

  it('rechaza archivos que no son PDF', async () => {
    expect((await tercero().subir(Buffer.from('MZ ejecutable'))).status).toBe(400);
  });
});

describe('Solo lectura y privacidad', () => {
  it('registra cada consulta sin guardar la IP del consultante', async () => {
    const { c } = await emitido();
    await tercero().get(`/api/verificar/${c.codigoVerificacion}`);
    const q = await prisma.verificacionConsulta.findFirstOrThrow({ where: { codigoConsultado: c.codigoVerificacion }, orderBy: { at: 'desc' } });
    expect(q.resultado).toBe('REGISTRADO');
    expect(q.origen).toMatch(/^[0-9a-f]{16}$/);
    expect(q.origen).not.toMatch(/10\./);
  });

  it('la conexión del verificador no puede modificar registros ni leer datos sensibles', async () => {
    const ro = new PrismaClient({ datasourceUrl: process.env.VERIFY_DATABASE_URL });
    try {
      await expect(ro.$executeRawUnsafe(`UPDATE "Certificado" SET estado = 'REVOCADO'`)).rejects.toThrow(/permission denied/);
      await expect(ro.$executeRawUnsafe(`DELETE FROM "VerificacionConsulta"`)).rejects.toThrow(/permission denied/);
      await expect(ro.$queryRawUnsafe(`SELECT email, "passwordHash" FROM "User" LIMIT 1`)).rejects.toThrow(/permission denied/);
      await expect(ro.$queryRawUnsafe(`SELECT * FROM "Documento" LIMIT 1`)).rejects.toThrow(/permission denied/);
    } finally {
      await ro.$disconnect();
    }
  });
});

describe('QR con sello digital', () => {
  const qr = (texto: string) => request(app.getHttpServer()).post('/api/verificar/qr').set('X-Forwarded-For', newIp()).send({ texto });

  it('el QR del certificado trae código, nombre, cédula y fecha con un sello válido', async () => {
    const { c, g } = await emitido();
    const u = await prisma.user.findUniqueOrThrow({ where: { id: g.user.id } });
    const mascara = `${u.cedula!.slice(0, 2)}******${u.cedula!.slice(-2)}`;
    expect(c.qrDatos).toContain(`|${mascara}|`);
    expect(c.qrDatos).not.toContain(u.cedula!);
    const [, codigo, nombre, cedula, fecha] = c.qrDatos!.split('|');
    const texto = textoQr({ codigo, nombre, cedula, fecha }, 'https://verificar.localhost/verificar/' + codigo, Buffer.from(c.qrSello!, 'base64url').toString('base64'));
    expect(leerQr(texto)!.datos).toEqual({ codigo: c.codigoVerificacion, nombre: 'Lucía Verificable (sintético)', cedula: mascara, fecha });
    const r = await qr(texto);
    expect(r.status).toBe(200);
    expect(r.body.resultado).toBe('QR_AUTENTICO');
    expect(r.body.qr).toMatchObject({ nombre: 'Lucía Verificable (sintético)', cedula: mascara, selloValido: true });
    expect(r.body.registro.estado).toBe('VIGENTE');
  });

  it('un QR fabricado o con un dato cambiado se detecta como falsificado', async () => {
    const { c } = await emitido();
    const [, codigo, nombre, cedula, fecha] = c.qrDatos!.split('|');
    const sello = Buffer.from(c.qrSello!, 'base64url').toString('base64');
    // Mismo sello, otro nombre.
    const cambiado = await qr(textoQr({ codigo, nombre: 'Persona Impostora', cedula, fecha }, 'x', sello));
    expect(cambiado.body.resultado).toBe('QR_FALSIFICADO');
    expect(cambiado.body.qr.selloValido).toBe(false);
    // Otra cédula.
    expect((await qr(textoQr({ codigo, nombre, cedula: '09******99', fecha }, 'x', sello))).body.resultado).toBe('QR_FALSIFICADO');
    // Sello inventado.
    const inventado = Buffer.alloc(72, 7).toString('base64');
    expect((await qr(textoQr({ codigo, nombre, cedula, fecha }, 'x', inventado))).body.resultado).toBe('QR_FALSIFICADO');
    // Código que no existe.
    expect((await qr(textoQr({ codigo: 'A'.repeat(26), nombre, cedula, fecha }, 'x', sello))).body.resultado).toBe('QR_FALSIFICADO');
    // Texto cualquiera.
    expect((await qr('https://sitio-falso.test/cert')).body.resultado).toBe('QR_FALSIFICADO');
  });

  it('el sello del QR es inmutable en la base de datos', async () => {
    const { c } = await emitido();
    await expect(prisma.certificado.update({ where: { id: c.id }, data: { qrSello: 'otro' } })).rejects.toThrow();
  });
});
