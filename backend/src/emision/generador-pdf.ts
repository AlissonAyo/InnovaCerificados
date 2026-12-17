import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import * as QRCode from 'qrcode';

export interface DatosCertificado {
  tipo: 'CERTIFICADO_PROVISIONAL' | 'TITULO_DEFINITIVO';
  nombre: string;
  carrera: string;
  fechaActa: Date | null;
  codigoExpediente: string;
  codigoVerificacion: string;
  urlVerificacion: string;
  emitidoAt: Date;
}

const TITULO: Record<DatosCertificado['tipo'], string> = {
  CERTIFICADO_PROVISIONAL: 'CERTIFICADO PROVISIONAL DE GRADUACIÓN',
  TITULO_DEFINITIVO: 'TÍTULO DE TERCER NIVEL',
};

const fecha = (d: Date) => d.toLocaleDateString('es-EC', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Guayaquil' });

/**
 * Genera el PDF final ANTES de firmar, con el QR ya incorporado: cualquier cambio posterior invalidaría la firma.
 * Contiene solo los datos mínimos (sin cédula, notas ni domicilio). Es un documento de LABORATORIO.
 */
export async function generarCertificadoPdf(d: DatosCertificado): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle(`${TITULO[d.tipo]} – ${d.codigoVerificacion}`);
  doc.setProducer('Sistema de certificados (laboratorio)');
  doc.setCreator('Sistema de certificados (laboratorio)');
  // Sin autor, asunto ni palabras clave con datos personales.
  const page = doc.addPage([595.28, 841.89]); // A4
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const { width, height } = page.getSize();
  const verde = rgb(0.08, 0.33, 0.18);
  const gris = rgb(0.35, 0.39, 0.45);
  const centro = (texto: string, y: number, size: number, font = regular, color = rgb(0.06, 0.09, 0.16)) =>
    page.drawText(texto, { x: (width - font.widthOfTextAtSize(texto, size)) / 2, y, size, font, color });

  // Aviso de entorno de pruebas (en todas las copias).
  page.drawRectangle({ x: 0, y: height - 28, width, height: 28, color: rgb(0.73, 0.11, 0.11) });
  centro('ENTORNO DE LABORATORIO – DOCUMENTO DE PRUEBA SIN VALIDEZ LEGAL', height - 19, 10, bold, rgb(1, 1, 1));

  page.drawRectangle({ x: 36, y: 36, width: width - 72, height: height - 100, borderColor: verde, borderWidth: 2 });
  centro('UNIVERSIDAD (ENTORNO DE LABORATORIO)', height - 110, 14, bold, verde);
  centro('Secretaría Académica', height - 128, 11, regular, gris);
  centro(TITULO[d.tipo], height - 190, 20, bold);

  centro('Se certifica que', height - 250, 12);
  centro(d.nombre, height - 285, 22, bold);
  const linea1 =
    d.tipo === 'CERTIFICADO_PROVISIONAL'
      ? 'ha cumplido los requisitos académicos y administrativos de graduación de la carrera'
      : 'ha obtenido el título correspondiente a la carrera';
  centro(linea1, height - 320, 12);
  centro(d.carrera, height - 345, 15, bold);
  if (d.fechaActa) centro(`según acta de grado del ${fecha(d.fechaActa)}.`, height - 370, 12);
  if (d.tipo === 'CERTIFICADO_PROVISIONAL') {
    centro('Este certificado acredita el cumplimiento de requisitos mientras se tramita el título;', height - 405, 10, regular, gris);
    centro('no sustituye el registro oficial del título.', height - 419, 10, regular, gris);
  }
  centro(`Emitido el ${fecha(d.emitidoAt)}`, height - 460, 11);

  // QR: solo dirige al portal oficial de verificación (no prueba autenticidad por sí mismo).
  const qrPng = await QRCode.toBuffer(d.urlVerificacion, { errorCorrectionLevel: 'M', margin: 1, width: 300 });
  const qr = await doc.embedPng(qrPng);
  page.drawImage(qr, { x: 60, y: 70, width: 120, height: 120 });
  const info = [
    `Código de verificación: ${d.codigoVerificacion}`,
    `Expediente: ${d.codigoExpediente}`,
    'Verifique la autenticidad en el portal oficial:',
    d.urlVerificacion,
    'La validez depende de la firma electrónica y del registro',
    'institucional, no del código QR ni de la apariencia del documento.',
  ];
  info.forEach((t, i) => page.drawText(t, { x: 195, y: 172 - i * 16, size: i === 0 ? 10 : 9, font: i === 0 ? bold : regular, color: i === 0 ? verde : gris }));
  page.drawText('Documento firmado electrónicamente (PAdES con sello de tiempo).', { x: 60, y: 50, size: 8, font: regular, color: gris });

  return Buffer.from(await doc.save({ useObjectStreams: false }));
}
