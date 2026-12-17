// Genera PDFs de CÉDULAS SINTÉTICAS para probar la carga de documentos (anverso y reverso).
// Diseño genérico de laboratorio: no reproduce el formato de ningún documento oficial y lleva la marca
// «MUESTRA – SIN VALIDEZ». Uso: npx ts-node scripts/muestras-cedula.ts <carpeta-destino>
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { degrees, PDFDocument, PDFFont, PDFPage, rgb, StandardFonts } from 'pdf-lib';

interface Persona {
  apellidos: string;
  nombres: string;
  cedula: string;
  nacimiento: string;
  lugar: string;
  archivo: string;
}

const PERSONAS: Persona[] = [
  { apellidos: 'GRADUADA SINTÉTICA', nombres: 'ANA', cedula: '1700000001', nacimiento: '14 MAR 2001', lugar: 'PICHINCHA / QUITO', archivo: 'cedula-ana-graduada.pdf' },
  { apellidos: 'PENDIENTE SINTÉTICA', nombres: 'CARLA', cedula: '1700000002', nacimiento: '02 JUL 2000', lugar: 'PICHINCHA / RUMIÑAHUI', archivo: 'cedula-carla-pendiente.pdf' },
  { apellidos: 'DEMO SINTÉTICO', nombres: 'DIEGO', cedula: '1716225645', nacimiento: '21 NOV 1999', lugar: 'IMBABURA / IBARRA', archivo: 'cedula-diego-demo.pdf' },
  { apellidos: 'PRUEBA SINTÉTICA', nombres: 'ELENA', cedula: '1750000003', nacimiento: '05 FEB 2001', lugar: 'PICHINCHA / QUITO', archivo: 'cedula-elena-prueba.pdf' },
  { apellidos: 'PRUEBA SINTÉTICO', nombres: 'FELIPE', cedula: '1750000004', nacimiento: '18 AGO 2000', lugar: 'COTOPAXI / LATACUNGA', archivo: 'cedula-felipe-prueba.pdf' },
  { apellidos: 'PRUEBA SINTÉTICA', nombres: 'GABRIELA', cedula: '1750000005', nacimiento: '30 SEP 2001', lugar: 'AZUAY / CUENCA', archivo: 'cedula-gabriela-prueba.pdf' },
];

const AZUL = rgb(0.12, 0.27, 0.52);
const TINTA = rgb(0.1, 0.12, 0.16);
const GRIS = rgb(0.4, 0.44, 0.5);
const MM = 2.83465;

function tarjeta(page: PDFPage, x: number, y: number, w: number, h: number) {
  page.drawRectangle({ x, y, width: w, height: h, color: rgb(0.93, 0.96, 1), borderColor: AZUL, borderWidth: 1.2 });
  // Fondo de seguridad: ondas finas.
  for (let i = 0; i < 17; i++) {
    page.drawEllipse({ x: x + w * 0.62, y: y + h * 0.45, xScale: 14 + i * 7, yScale: 8 + i * 4, borderColor: rgb(0.78, 0.85, 0.95), borderWidth: 0.3, opacity: 0 });
  }
}

function muestra(page: PDFPage, x: number, y: number, w: number, h: number, bold: PDFFont) {
  page.drawText('MUESTRA – SIN VALIDEZ', { x: x + w * 0.12, y: y + h * 0.18, size: 20, font: bold, color: rgb(0.85, 0.15, 0.15), opacity: 0.28, rotate: degrees(18) });
}

function campo(page: PDFPage, etiqueta: string, valor: string, x: number, y: number, regular: PDFFont, bold: PDFFont, size = 9.5) {
  page.drawText(etiqueta, { x, y, size: 5.8, font: regular, color: GRIS });
  page.drawText(valor, { x, y: y - size - 1, size, font: bold, color: TINTA });
}

async function generar(p: Persona): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Cédula sintética de laboratorio – ${p.cedula}`);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.Courier);
  const page = doc.addPage([595.28, 841.89]);
  const w = 85.6 * MM * 1.9;
  const h = 54 * MM * 1.9;
  const x = (595.28 - w) / 2;

  page.drawText('Documento de identidad SINTÉTICO para pruebas del sistema de certificados (laboratorio).', { x: 40, y: 800, size: 9, font: regular, color: GRIS });

  // ---------- Anverso ----------
  const y1 = 470;
  tarjeta(page, x, y1, w, h);
  page.drawRectangle({ x, y: y1 + h - 30, width: w, height: 30, color: AZUL });
  page.drawText('DOCUMENTO DE IDENTIDAD · LABORATORIO', { x: x + 14, y: y1 + h - 20, size: 11, font: bold, color: rgb(1, 1, 1) });
  // Foto: silueta genérica.
  const fx = x + 16;
  const fy = y1 + 30;
  page.drawRectangle({ x: fx, y: fy, width: 100, height: 122, color: rgb(0.86, 0.89, 0.94), borderColor: GRIS, borderWidth: 0.6 });
  page.drawCircle({ x: fx + 52, y: fy + 88, size: 24, color: rgb(0.62, 0.67, 0.75) });
  page.drawEllipse({ x: fx + 52, y: fy + 28, xScale: 42, yScale: 30, color: rgb(0.62, 0.67, 0.75) });
  const cx = fx + 125;
  campo(page, 'APELLIDOS', p.apellidos, cx, y1 + h - 50, regular, bold, 12);
  campo(page, 'NOMBRES', p.nombres, cx, y1 + h - 82, regular, bold, 12);
  campo(page, 'FECHA DE NACIMIENTO', p.nacimiento, cx, y1 + h - 114, regular, bold);
  campo(page, 'LUGAR DE NACIMIENTO', p.lugar, cx, y1 + h - 142, regular, bold);
  campo(page, 'NACIONALIDAD', 'SINTÉTICA', cx + 150, y1 + h - 114, regular, bold);
  page.drawText('N.° DOCUMENTO', { x: cx, y: y1 + 44, size: 5.8, font: regular, color: GRIS });
  page.drawText(p.cedula, { x: cx, y: y1 + 24, size: 17, font: bold, color: AZUL });
  // Firma del titular (trazo genérico).
  page.drawSvgPath('M 0 0 C 10 14 18 -10 28 4 S 44 12 52 -2 S 70 8 84 0', { x: cx + 160, y: y1 + 34, borderColor: TINTA, borderWidth: 1.1 });
  page.drawText('FIRMA DEL TITULAR', { x: cx + 160, y: y1 + 14, size: 5.8, font: regular, color: GRIS });
  muestra(page, x, y1, w, h, bold);
  page.drawText('ANVERSO', { x, y: y1 - 14, size: 8, font: bold, color: GRIS });

  // ---------- Reverso ----------
  const y2 = 120;
  tarjeta(page, x, y2, w, h);
  campo(page, 'ESTADO CIVIL', 'SOLTERO/A', x + 16, y2 + h - 22, regular, bold);
  campo(page, 'PROFESIÓN', 'ESTUDIANTE', x + 130, y2 + h - 22, regular, bold);
  campo(page, 'FECHA DE EXPEDICIÓN', '10 ENE 2024', x + 16, y2 + h - 56, regular, bold);
  campo(page, 'FECHA DE EXPIRACIÓN', '10 ENE 2034', x + 130, y2 + h - 56, regular, bold);
  // Huella: círculos concéntricos genéricos.
  for (let i = 0; i < 9; i++) page.drawEllipse({ x: x + w - 60, y: y2 + h - 62, xScale: 6 + i * 3.4, yScale: 8 + i * 4.2, borderColor: rgb(0.35, 0.38, 0.45), borderWidth: 0.7, opacity: 0 });
  page.drawText('HUELLA', { x: x + w - 74, y: y2 + h - 118, size: 5.8, font: regular, color: GRIS });
  // Zona de lectura mecánica genérica.
  page.drawRectangle({ x: x + 8, y: y2 + 8, width: w - 16, height: 50, color: rgb(1, 1, 1), opacity: 0.8 });
  const mrz = [
    `IDLAB${p.cedula}<<<<<<<<SINTETICO<<<<`,
    `${p.apellidos.replace(/\s/g, '<')}<<${p.nombres}`.normalize('NFD').replace(/[^A-Z<]/g, '').padEnd(36, '<').slice(0, 36),
  ];
  mrz.forEach((l, i) => page.drawText(l, { x: x + 16, y: y2 + 38 - i * 16, size: 11, font: mono, color: TINTA }));
  muestra(page, x, y2, w, h, bold);
  page.drawText('REVERSO', { x, y: y2 - 14, size: 8, font: bold, color: GRIS });
  return doc.save();
}

async function main() {
  const destino = process.argv[2] ?? 'muestras';
  mkdirSync(destino, { recursive: true });
  for (const p of PERSONAS) {
    writeFileSync(join(destino, p.archivo), await generar(p));
    console.log(`Cédula sintética: ${join(destino, p.archivo)} (${p.cedula})`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
