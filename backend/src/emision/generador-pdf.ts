import { PDFDocument, PDFFont, PDFPage, rgb, RGB, StandardFonts } from 'pdf-lib';
import * as QRCode from 'qrcode';

export interface DatosCertificado {
  tipo: 'CERTIFICADO_PROVISIONAL' | 'TITULO_DEFINITIVO';
  nombre: string;
  /** Cédula enmascarada (17******03): minimización de datos en todo el documento y en el QR. */
  cedulaQr: string;
  carrera: string;
  fechaActa: Date | null;
  codigoExpediente: string;
  codigoVerificacion: string;
  urlVerificacion: string;
  emitidoAt: Date;
  /** Texto completo del QR con su sello digital (ver sello-qr.ts). */
  qrTexto: string;
  qrSello: string;
}

const TITULO: Record<DatosCertificado['tipo'], string> = {
  CERTIFICADO_PROVISIONAL: 'CERTIFICADO PROVISIONAL DE GRADUACIÓN',
  TITULO_DEFINITIVO: 'TÍTULO DE TERCER NIVEL',
};

const fecha = (d: Date) => d.toLocaleDateString('es-EC', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Guayaquil' });
/** Fechas de calendario guardadas sin hora (p. ej. el acta): se leen en UTC para no correrse un día. */
const fechaDia = (d: Date) => d.toLocaleDateString('es-EC', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const AZUL = rgb(0.09, 0.2, 0.45);
const ORO = rgb(0.66, 0.52, 0.2);
const TINTA = rgb(0.06, 0.09, 0.16);
const GRIS = rgb(0.38, 0.42, 0.48);
const ROJO = rgb(0.73, 0.11, 0.11);

/** Marco con doble filete y guilloché sencillo (líneas finas entrelazadas) como fondo de seguridad visual. */
function marco(page: PDFPage) {
  const { width, height } = page.getSize();
  for (let i = 0; i < 60; i++) {
    const r = 40 + i * 9;
    page.drawEllipse({ x: width / 2, y: height / 2, xScale: r * 1.5, yScale: r, borderColor: rgb(0.9, 0.92, 0.96), borderWidth: 0.35, opacity: 0, borderOpacity: 0.9 });
  }
  page.drawRectangle({ x: 22, y: 22, width: width - 44, height: height - 44, borderColor: AZUL, borderWidth: 3 });
  page.drawRectangle({ x: 30, y: 30, width: width - 60, height: height - 60, borderColor: ORO, borderWidth: 1 });
  for (const [x, y] of [[30, 30], [width - 30, 30], [30, height - 30], [width - 30, height - 30]]) {
    page.drawCircle({ x, y, size: 7, color: ORO });
  }
}

function aviso(page: PDFPage, bold: PDFFont) {
  const { width, height } = page.getSize();
  page.drawRectangle({ x: 0, y: height - 18, width, height: 18, color: ROJO });
  const t = 'ENTORNO DE LABORATORIO – DOCUMENTO DE PRUEBA SIN VALIDEZ LEGAL';
  page.drawText(t, { x: (width - bold.widthOfTextAtSize(t, 8.5)) / 2, y: height - 13, size: 8.5, font: bold, color: rgb(1, 1, 1) });
}

/** Escudo genérico dibujado (no reproduce ningún emblema real). */
function escudo(page: PDFPage, cx: number, cy: number, bold: PDFFont) {
  page.drawSvgPath('M 0 0 L 44 0 L 44 30 Q 44 56 22 66 Q 0 56 0 30 Z', { x: cx - 22, y: cy + 33, color: AZUL, borderColor: ORO, borderWidth: 2 });
  page.drawText('U', { x: cx - bold.widthOfTextAtSize('U', 24) / 2, y: cy - 10, size: 24, font: bold, color: rgb(1, 1, 1) });
}

function sello(page: PDFPage, cx: number, cy: number, regular: PDFFont, bold: PDFFont, color: RGB) {
  page.drawCircle({ x: cx, y: cy, size: 46, borderColor: color, borderWidth: 2, opacity: 0 });
  page.drawCircle({ x: cx, y: cy, size: 40, borderColor: color, borderWidth: 0.8, opacity: 0 });
  for (const [t, dy, f, s] of [['SELLO', 9, bold, 10], ['DIGITAL', -3, bold, 10], ['HSM · ECDSA', -16, regular, 6.5]] as const) {
    page.drawText(t, { x: cx - f.widthOfTextAtSize(t, s) / 2, y: cy + dy, size: s, font: f, color });
  }
}

function partir(texto: string, font: PDFFont, size: number, ancho: number): string[] {
  const out: string[] = [];
  let actual = '';
  for (const ch of texto) {
    if (font.widthOfTextAtSize(actual + ch, size) > ancho) {
      out.push(actual);
      actual = '';
    }
    actual += ch;
  }
  if (actual) out.push(actual);
  return out;
}

/**
 * Genera el PDF final ANTES de firmar (anverso + reverso), con el QR sellado ya incorporado:
 * cualquier cambio posterior invalida la firma PAdES. Documento de LABORATORIO (diseño genérico).
 */
export async function generarCertificadoPdf(d: DatosCertificado): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle(`${TITULO[d.tipo]} – ${d.codigoVerificacion}`);
  doc.setProducer('Sistema de certificados (laboratorio)');
  doc.setCreator('Sistema de certificados (laboratorio)');
  // Sin autor, asunto ni palabras clave con datos personales.
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const serif = await doc.embedFont(StandardFonts.TimesRomanBoldItalic);
  const serifR = await doc.embedFont(StandardFonts.TimesRoman);
  const mono = await doc.embedFont(StandardFonts.Courier);
  const qrPng = await QRCode.toBuffer(d.qrTexto, { errorCorrectionLevel: 'M', margin: 1, width: 600 });
  const qr = await doc.embedPng(qrPng);

  // ---------------- ANVERSO (A4 horizontal) ----------------
  const p1 = doc.addPage([841.89, 595.28]);
  const { width: W, height: H } = p1.getSize();
  const centro = (texto: string, y: number, size: number, font = regular, color = TINTA) =>
    p1.drawText(texto, { x: (W - font.widthOfTextAtSize(texto, size)) / 2, y, size, font, color });
  marco(p1);
  aviso(p1, bold);
  escudo(p1, W / 2, H - 80, bold);
  centro('UNIVERSIDAD (ENTORNO DE LABORATORIO)', H - 140, 15, bold, AZUL);
  centro('Secretaría General Académica', H - 157, 10.5, regular, GRIS);
  centro(TITULO[d.tipo], H - 198, 22, bold, TINTA);
  p1.drawLine({ start: { x: W / 2 - 150, y: H - 208 }, end: { x: W / 2 + 150, y: H - 208 }, thickness: 1, color: ORO });

  centro('Se certifica que', H - 236, 12, serifR);
  centro(d.nombre, H - 272, 30, serif, AZUL);
  centro(`con cédula de ciudadanía N.° ${d.cedulaQr}`, H - 294, 11.5, serifR, GRIS);
  centro(
    d.tipo === 'CERTIFICADO_PROVISIONAL'
      ? 'ha cumplido los requisitos académicos y administrativos de graduación de la carrera'
      : 'ha obtenido el título de tercer nivel correspondiente a la carrera',
    H - 322, 12, serifR,
  );
  centro(d.carrera, H - 346, 17, bold, TINTA);
  if (d.fechaActa) centro(`según acta de grado del ${fechaDia(d.fechaActa)}.`, H - 368, 11.5, serifR);
  if (d.tipo === 'CERTIFICADO_PROVISIONAL') {
    centro('Acredita el cumplimiento de requisitos mientras se tramita el título; no sustituye su registro oficial.', H - 388, 9, regular, GRIS);
  }
  centro(`Emitido el ${fecha(d.emitidoAt)}`, H - 412, 11, regular);

  // Firmas (electrónicas: la firma válida es la PAdES del documento, no el trazo).
  for (const [x, cargo] of [[200, 'Secretaría General Académica'], [W - 200, 'Rectorado']] as const) {
    p1.drawLine({ start: { x: x - 95, y: 120 }, end: { x: x + 95, y: 120 }, thickness: 0.8, color: TINTA });
    p1.drawText('Firmado electrónicamente', { x: x - serif.widthOfTextAtSize('Firmado electrónicamente', 11) / 2, y: 128, size: 11, font: serif, color: AZUL });
    p1.drawText(cargo, { x: x - regular.widthOfTextAtSize(cargo, 9) / 2, y: 106, size: 9, font: regular, color: GRIS });
  }
  // QR sellado: escaneado muestra código, nombre, cédula y fecha; el sello impide fabricar uno falso.
  p1.drawImage(qr, { x: W / 2 - 52, y: 62, width: 104, height: 104 });
  const lqr = 'Escanee para verificar';
  p1.drawText(lqr, { x: (W - regular.widthOfTextAtSize(lqr, 7.5)) / 2, y: 52, size: 7.5, font: regular, color: GRIS });
  p1.drawText(`Código de verificación: ${d.codigoVerificacion}`, { x: 44, y: 40, size: 7.5, font: mono, color: GRIS });
  const exp = `Expediente ${d.codigoExpediente}`;
  p1.drawText(exp, { x: W - 44 - mono.widthOfTextAtSize(exp, 7.5), y: 40, size: 7.5, font: mono, color: GRIS });

  // ---------------- REVERSO: sello digital ----------------
  const p2 = doc.addPage([841.89, 595.28]);
  marco(p2);
  aviso(p2, bold);
  const c2 = (texto: string, y: number, size: number, font = regular, color = TINTA) =>
    p2.drawText(texto, { x: (W - font.widthOfTextAtSize(texto, size)) / 2, y, size, font, color });
  c2('REVERSO · SELLO DIGITAL DE AUTENTICIDAD', H - 70, 16, bold, AZUL);
  p2.drawLine({ start: { x: W / 2 - 170, y: H - 80 }, end: { x: W / 2 + 170, y: H - 80 }, thickness: 1, color: ORO });

  p2.drawImage(qr, { x: 70, y: H - 340, width: 230, height: 230 });
  const x0 = 340;
  let y = H - 125;
  const filas: [string, string][] = [
    ['Código', d.codigoVerificacion],
    ['Nombre', d.nombre],
    ['Cédula', d.cedulaQr],
    ['Fecha de emisión', fecha(d.emitidoAt)],
    ['Documento', TITULO[d.tipo]],
    ['Verificación', d.urlVerificacion],
  ];
  for (const [k, v] of filas) {
    p2.drawText(k, { x: x0, y, size: 9.5, font: bold, color: GRIS });
    p2.drawText(v, { x: x0 + 110, y, size: k === 'Verificación' ? 8.5 : 11, font: k === 'Código' ? mono : regular, color: TINTA });
    y -= 22;
  }
  y -= 6;
  p2.drawText('Sello digital (ECDSA P-256, emitido en el HSM de la universidad):', { x: x0, y, size: 9.5, font: bold, color: GRIS });
  y -= 16;
  for (const l of partir(d.qrSello, mono, 8.5, W - x0 - 70)) {
    p2.drawText(l, { x: x0, y, size: 8.5, font: mono, color: AZUL });
    y -= 12;
  }
  sello(p2, W - 120, 150, regular, bold, AZUL);

  const explicacion = [
    'Cómo se comprueba la autenticidad',
    '1. El QR contiene en texto el código, el nombre, la cédula (enmascarada) y la fecha, con un sello digital.',
    '2. El sello se calcula sobre esos datos con una clave que nunca sale del HSM de la universidad.',
    '   Un QR fabricado o con un dato cambiado no tiene un sello válido y el portal lo marca como falso.',
    '3. Además, el PDF completo está firmado electrónicamente (PAdES) con sello de tiempo RFC 3161:',
    '   suba el PDF en el portal de verificación para comprobar que no fue alterado y que sigue vigente.',
  ];
  let ye = 200;
  explicacion.forEach((t, i) => {
    p2.drawText(t, { x: 70, y: ye, size: i === 0 ? 11 : 9, font: i === 0 ? bold : regular, color: i === 0 ? AZUL : TINTA });
    ye -= i === 0 ? 18 : 14;
  });
  c2('La validez depende de la firma electrónica y del registro institucional, no de la apariencia del documento.', 50, 8, regular, GRIS);

  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

export interface DatosConstancia {
  nombre: string;
  codigoExpediente: string;
  tramite: string;
  recibidaAt: Date;
  codigoVerificacion: string;
  urlVerificacion: string;
}

/** Constancia de recepción (innovación 3). Deja explícito que NO acredita graduación ni título. */
export async function generarConstanciaPdf(d: DatosConstancia): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle(`CONSTANCIA DE RECEPCIÓN – ${d.codigoVerificacion}`);
  doc.setProducer('Sistema de certificados (laboratorio)');
  doc.setCreator('Sistema de certificados (laboratorio)');
  const page = doc.addPage([595.28, 841.89]);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const { width, height } = page.getSize();
  const gris = rgb(0.35, 0.39, 0.45);
  const azul = rgb(0.11, 0.25, 0.55);
  const centro = (texto: string, y: number, size: number, font = regular, color = rgb(0.06, 0.09, 0.16)) =>
    page.drawText(texto, { x: (width - font.widthOfTextAtSize(texto, size)) / 2, y, size, font, color });

  page.drawRectangle({ x: 0, y: height - 28, width, height: 28, color: rgb(0.73, 0.11, 0.11) });
  centro('ENTORNO DE LABORATORIO – DOCUMENTO DE PRUEBA SIN VALIDEZ LEGAL', height - 19, 10, bold, rgb(1, 1, 1));
  page.drawRectangle({ x: 36, y: 36, width: width - 72, height: height - 100, borderColor: azul, borderWidth: 1.5 });
  centro('UNIVERSIDAD (ENTORNO DE LABORATORIO)', height - 110, 14, bold, azul);
  centro('CONSTANCIA DIGITAL DE RECEPCIÓN', height - 170, 20, bold);
  const lineas = [
    `La universidad recibió la solicitud ${d.codigoExpediente}`,
    `(${d.tramite}) presentada por ${d.nombre}`,
    `el ${fecha(d.recibidaAt)}.`,
  ];
  lineas.forEach((l, i) => centro(l, height - 230 - i * 20, 12));
  page.drawRectangle({ x: 70, y: height - 360, width: width - 140, height: 50, color: rgb(1, 0.97, 0.88) });
  centro('IMPORTANTE: esta constancia solo prueba la RECEPCIÓN de la solicitud.', height - 330, 10.5, bold, rgb(0.57, 0.25, 0.05));
  centro('No acredita graduación, título ni el cumplimiento de requisitos.', height - 346, 10.5, regular, rgb(0.57, 0.25, 0.05));

  const qrPng = await QRCode.toBuffer(d.urlVerificacion, { errorCorrectionLevel: 'M', margin: 1, width: 300 });
  page.drawImage(await doc.embedPng(qrPng), { x: 60, y: 70, width: 120, height: 120 });
  [`Código de verificación: ${d.codigoVerificacion}`, 'Verifique en el portal oficial:', d.urlVerificacion].forEach((t, i) =>
    page.drawText(t, { x: 195, y: 160 - i * 16, size: i === 0 ? 10 : 9, font: i === 0 ? bold : regular, color: i === 0 ? azul : gris }),
  );
  page.drawText('Documento firmado electrónicamente (PAdES con sello de tiempo).', { x: 60, y: 50, size: 8, font: regular, color: gris });
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}
