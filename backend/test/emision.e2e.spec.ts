// Módulo 5: emisión, firma PAdES en HSM, sello de tiempo, hash, evidencias y agilidad criptográfica.
// Requiere el servicio criptográfico de laboratorio (docker compose up -d crypto).
import { INestApplication } from '@nestjs/common';
import { createHash } from 'crypto';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { FIRMA_PROVIDER, FirmaProvider } from '../src/cripto/firma.provider';
import { FileVaultService } from '../src/documentos/file-vault.service';
import { EmisionService } from '../src/emision/emision.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { codigoMfa, createApp, loggedIn } from './helpers';

let app: INestApplication;
let prisma: PrismaService;
let emision: EmisionService;
let firma: FirmaProvider;
let vault: FileVaultService;

jest.setTimeout(120_000);

const RSA = 'PADES-RSA3072-SHA256-V1';
const ECDSA = 'PADES-ECDSA-P256-SHA256-V1';

async function activarPolitica(perfil: string) {
  await prisma.politicaCriptografica.create({ data: { perfil, nota: 'Prueba automatizada' } });
}

async function pdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([595, 842]).drawText('Cédula sintética', { x: 50, y: 780, size: 16, font });
  return Buffer.from(await doc.save());
}

/** Expediente aprobado por un certificador (con su trabajo de emisión encolado). */
async function aprobado(tipo: 'CERTIFICADO_PROVISIONAL' | 'TITULO_DEFINITIVO' = 'CERTIFICADO_PROVISIONAL') {
  const g = await loggedIn(app, prisma, 'GRADUADO', 'María José Ñáñez (sintético)');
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
  const r = await cert.c.post(`/api/expedientes/${exp.id}/aprobar`, { codigoMfa: await codigoMfa(prisma, cert) });
  expect(r.status).toBe(200);
  return { g, expId: exp.id as string };
}

/** Procesa la cola hasta que el expediente tenga certificado (espera si otra llamada está procesando). */
async function emitir(expId: string) {
  for (let i = 0; i < 100; i++) {
    await emision.procesarExpediente(expId);
    const c = await prisma.certificado.findFirst({ where: { expedienteId: expId }, orderBy: { version: 'desc' } });
    if (c) return c;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('El certificado no se emitió');
}

beforeAll(async () => {
  ({ app, prisma } = await createApp());
  emision = app.get(EmisionService);
  firma = app.get(FIRMA_PROVIDER);
  vault = app.get(FileVaultService);
  await activarPolitica(RSA);
}, 300_000);
afterAll(async () => {
  await activarPolitica(RSA);
  await app.close();
});

describe('Emisión y firma', () => {
  it('la aprobación encola un único trabajo de emisión (idempotencia)', async () => {
    const { expId } = await aprobado();
    const trabajos = await prisma.trabajoEmision.findMany({ where: { expedienteId: expId } });
    expect(trabajos).toHaveLength(1);
    expect(trabajos[0].estado).toBe('PENDIENTE');
    await expect(
      prisma.trabajoEmision.create({ data: { expedienteId: expId, aprobacionId: trabajos[0].aprobacionId } }),
    ).rejects.toThrow();
  });

  it('genera el PDF, lo firma en el HSM con sello de tiempo y registra hash y evidencias', async () => {
    const { g, expId } = await aprobado();
    const c = await emitir(expId);
    expect((await prisma.expediente.findUniqueOrThrow({ where: { id: expId } })).estado).toBe('DISPONIBLE');
    expect(c).toMatchObject({ perfil: RSA, algoritmoFirma: 'RSA', algoritmoHash: 'sha256', estado: 'VIGENTE', version: 1 });
    expect(c.codigoVerificacion).toMatch(/^[A-Z2-7]{26}$/);

    // El hash registrado corresponde al archivo final guardado (cifrado) en el repositorio.
    const archivo = await vault.get(c.storageKey);
    expect(createHash('sha256').update(archivo).digest('hex')).toBe(c.sha256);
    const v = await firma.verificar(archivo);
    expect(v.valido).toBe(true);
    expect(v.firmas![0]).toMatchObject({ cobertura: 'ENTIRE_FILE', certificadoSerie: c.certificadoSerie });
    expect(v.firmas![0].selloTiempo).toMatchObject({ valido: true, confiable: true });

    // El PDF no contiene datos personales innecesarios en metadatos.
    const meta = await PDFDocument.load(archivo, { updateMetadata: false });
    expect(meta.getAuthor()).toBeUndefined();
    expect(meta.getTitle()).toContain(c.codigoVerificacion);

    const d = (await g.c.get(`/api/expedientes/${expId}`)).body;
    expect(d.certificados[0]).toMatchObject({ sha256: c.sha256, perfil: RSA });
    expect(d.certificados[0].storageKey).toBeUndefined();
  });

  it('documento alterado después de firmarse: la verificación lo detecta', async () => {
    const { expId } = await aprobado();
    const c = await emitir(expId);
    const original = await vault.get(c.storageKey);
    const alterado = Buffer.from(original);
    const pos = alterado.indexOf('/Helvetica');
    alterado[pos + 1] = 0x58;
    const v = await firma.verificar(alterado);
    expect(v.valido).toBe(false);
    expect(createHash('sha256').update(alterado).digest('hex')).not.toBe(c.sha256);
  });

  it('las evidencias del certificado son inmutables en la base de datos', async () => {
    const { expId } = await aprobado();
    const c = await emitir(expId);
    await expect(prisma.$executeRawUnsafe(`UPDATE "Certificado" SET sha256 = 'x' WHERE id = '${c.id}'`)).rejects.toThrow(/inmutables|permission denied/);
    await expect(prisma.$executeRawUnsafe(`DELETE FROM "Certificado" WHERE id = '${c.id}'`)).rejects.toThrow(/borrar|permission denied/);
    // Repositorio WORM: el PDF firmado no se puede borrar del almacenamiento (Object Lock COMPLIANCE).
    expect(c.storageKey.startsWith('emitidos/')).toBe(true);
    await expect(vault.intentarBorrar(c.storageKey)).rejects.toThrow(/AccessDenied|Access Denied|retention|locked/i);
    expect((await vault.get(c.storageKey)).length).toBe(c.tamano);
    // Solo el estado puede cambiar (revocación o sustitución, módulos posteriores).
    await prisma.certificado.update({ where: { id: c.id }, data: { estado: 'VIGENTE' } });
  });
});

describe('Resiliencia de la cola', () => {
  it('un trabajo huérfano (proceso caído a mitad de la emisión) se retoma y se emite', async () => {
    const { expId } = await aprobado();
    // Simula una caída: el trabajo quedó EN_PROCESO hace 10 minutos y el expediente en generación.
    await prisma.$executeRawUnsafe(
      `UPDATE "TrabajoEmision" SET estado = 'EN_PROCESO', "updatedAt" = now() - interval '10 minutes' WHERE "expedienteId" = '${expId}'`,
    );
    const c = await emitir(expId);
    expect(c.estado).toBe('VIGENTE');
    expect((await prisma.trabajoEmision.findFirstOrThrow({ where: { expedienteId: expId } })).estado).toBe('COMPLETADO');
  });

  it('un trabajo EN_PROCESO reciente no se toma dos veces', async () => {
    const { expId } = await aprobado();
    await prisma.trabajoEmision.updateMany({ where: { expedienteId: expId }, data: { estado: 'EN_PROCESO' } });
    expect(await emision.procesarExpediente(expId)).toBe(0);
    await prisma.trabajoEmision.updateMany({ where: { expedienteId: expId }, data: { estado: 'PENDIENTE' } });
  });
});

describe('Agilidad criptográfica', () => {
  it('perfil no operativo: la emisión se suspende (fail-closed) y se reanuda al activar un perfil válido', async () => {
    const { expId } = await aprobado();
    await activarPolitica('PERFIL-INEXISTENTE-V0');
    await emision.procesarExpediente(expId);
    const t = await prisma.trabajoEmision.findFirstOrThrow({ where: { expedienteId: expId } });
    expect(t.estado).toBe('SUSPENDIDO');
    expect(await prisma.certificado.count({ where: { expedienteId: expId } })).toBe(0);
    expect((await prisma.expediente.findUniqueOrThrow({ where: { id: expId } })).estado).toBe('EN_GENERACION');

    await activarPolitica(RSA);
    expect(await emision.reanudarSuspendidos()).toBeGreaterThanOrEqual(1);
    const c = await emitir(expId);
    expect(c.perfil).toBe(RSA);
  });

  it('cambiar de algoritmo (RSA → ECDSA) no cambia la lógica académica y lo anterior sigue verificable', async () => {
    const a = await aprobado();
    const certRsa = await emitir(a.expId);
    await activarPolitica(ECDSA);
    const b = await aprobado();
    const certEc = await emitir(b.expId);
    expect(certEc.perfil).toBe(ECDSA);
    expect(certEc.algoritmoFirma).toBe('EC');
    expect((await firma.verificar(await vault.get(certEc.storageKey))).valido).toBe(true);
    // Verificabilidad histórica: el certificado firmado con el perfil anterior sigue validando.
    expect((await firma.verificar(await vault.get(certRsa.storageKey))).valido).toBe(true);
    await activarPolitica(RSA);
  });
});
