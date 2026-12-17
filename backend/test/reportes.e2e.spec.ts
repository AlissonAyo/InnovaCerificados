// Módulo 9: indicadores, transparencia de accesos (LOPDP), auditoría y mínimo privilegio en la base de datos.
import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { EmisionService } from '../src/emision/emision.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { percentil } from '../src/reportes/reportes.service';
import { codigoMfa, createApp, loggedIn } from './helpers';

let app: INestApplication;
let prisma: PrismaService;
jest.setTimeout(120_000);

async function pdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([595, 842]).drawText('Cédula sintética', { x: 50, y: 780, size: 16, font });
  return Buffer.from(await doc.save());
}

beforeAll(async () => {
  ({ app, prisma } = await createApp());
  await prisma.politicaCriptografica.create({ data: { perfil: 'PADES-RSA3072-SHA256-V1', nota: 'Prueba automatizada' } });
}, 300_000);
afterAll(async () => {
  await app.close();
});

describe('Indicadores (matriz legal, sección 10)', () => {
  it('percentil por rango más cercano', () => {
    expect(percentil([], 95)).toBeNull();
    expect(percentil([0, 0, 1, 2, 5], 95)).toBe(5);
    expect(percentil([0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 9], 95)).toBe(1);
  });

  it('el certificador obtiene los indicadores y la integridad de la auditoría; otros roles no', async () => {
    const g = await loggedIn(app, prisma, 'GRADUADO');
    const o = await loggedIn(app, prisma, 'OPERADOR');
    const cert = await loggedIn(app, prisma, 'CERTIFICADOR');
    await prisma.registroAcademico.create({
      data: {
        userId: g.user.id, carrera: 'Ingeniería de Software', creditosAprobados: 135, creditosRequeridos: 135, practicasCompletas: true,
        vinculacionCompleta: true, idiomaInterno: true, sinObligaciones: true, fechaActa: new Date('2026-11-20'),
      },
    });
    const exp = (await g.c.post('/api/expedientes', { tipo: 'CERTIFICADO_PROVISIONAL', carrera: 'Ingeniería de Software' })).body;
    const doc = (await g.c.upload(`/api/expedientes/${exp.id}/documentos`, { tipoDocumento: 'CEDULA' }, await pdf(), 'cedula.pdf')).body;
    await g.c.post(`/api/expedientes/${exp.id}/enviar`);
    await prisma.expediente.update({ where: { id: exp.id }, data: { operadorId: o.user.id } });
    // El operador consulta el documento: queda en «Accesos a mis datos» del graduado.
    const v = await o.c.post(`/api/documentos/${doc.id}/visor`);
    await o.c.get(`/api/visor/${v.body.vistaId}/paginas/1`);
    await o.c.post(`/api/visor/${v.body.vistaId}/cerrar`);
    await o.c.post(`/api/documentos/${doc.id}/aceptar`);
    await o.c.post(`/api/expedientes/${exp.id}/enviar-aprobacion`);
    await cert.c.post(`/api/expedientes/${exp.id}/aprobar`, { codigoMfa: await codigoMfa(prisma, cert) });
    await app.get(EmisionService).procesarExpediente(exp.id);

    const r = await cert.c.get('/api/reportes/indicadores');
    expect(r.status).toBe(200);
    const codigos = r.body.indicadores.map((i: { codigo: string }) => i.codigo);
    expect(codigos).toEqual(['PROVISIONAL_1_DIA', 'REGISTRO_10_DIAS', 'ENTREGA_DIGITAL_95', 'FIRMADOS_AUDITADOS_100']);
    const firmados = r.body.indicadores.find((i: { codigo: string }) => i.codigo === 'FIRMADOS_AUDITADOS_100');
    expect(firmados.cumple).toBe(true);
    expect(r.body.auditoria.integra).toBe(true);
    expect(r.body.expedientesPorEstado.DISPONIBLE).toBeGreaterThanOrEqual(1);

    expect((await o.c.get('/api/reportes/indicadores')).status).toBe(403);
    expect((await g.c.get('/api/reportes/indicadores')).status).toBe(403);

    const accesos = (await g.c.get('/api/mis-accesos')).body;
    expect(accesos[0]).toMatchObject({ rol: 'OPERADOR', paginas: [1], expediente: exp.codigo });
    expect(accesos[0].segundos).not.toBeNull();
  });

  it('un graduado no ve los accesos a documentos de otro graduado', async () => {
    const otro = await loggedIn(app, prisma, 'GRADUADO');
    expect((await otro.c.get('/api/mis-accesos')).body).toEqual([]);
  });
});

describe('Mínimo privilegio en la base de datos', () => {
  it('la aplicación se conecta con un rol sin privilegios de dueño: no puede desactivar triggers ni alterar la auditoría', async () => {
    const rol = await prisma.$queryRawUnsafe<{ current_user: string; superusuario: boolean }[]>(
      `SELECT current_user, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superusuario`,
    );
    expect(rol[0].current_user).toBe('certificados_rt');
    expect(rol[0].superusuario).toBe(false);
    await expect(prisma.$executeRawUnsafe(`ALTER TABLE "AuditEvent" DISABLE TRIGGER ALL`)).rejects.toThrow(/owner|permission denied/i);
    await expect(prisma.$executeRawUnsafe(`UPDATE "AuditEvent" SET action = 'X'`)).rejects.toThrow(/permission denied|solo inserción/);
    await expect(prisma.$executeRawUnsafe(`UPDATE "Certificado" SET sha256 = 'x'`)).rejects.toThrow(/permission denied|inmutables/);
    await expect(prisma.$executeRawUnsafe(`DROP TABLE "Certificado"`)).rejects.toThrow(/owner|permission denied/i);
  });

  it('el dueño del esquema sigue protegido por los triggers (defensa en profundidad)', async () => {
    const owner = new PrismaClient({ datasourceUrl: process.env.MIGRATE_DATABASE_URL });
    try {
      await expect(owner.$executeRawUnsafe(`UPDATE "AuditEvent" SET action = 'X'`)).rejects.toThrow(/solo inserción/);
    } finally {
      await owner.$disconnect();
    }
  });
});
