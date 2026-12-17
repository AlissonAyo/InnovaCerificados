// Validación de archivos subidos: tipo real por firma de bytes (no por extensión), tamaño y contenido activo.
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFObject, PDFRawStream } from 'pdf-lib';

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_PAGES = 20;

export type AllowedMime = 'application/pdf' | 'image/png' | 'image/jpeg';

/** Detecta el tipo por los primeros bytes. Devuelve null si no es un tipo permitido. */
export function sniffMime(buf: Buffer): AllowedMime | null {
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  return null;
}

// Nombres PDF que ejecutan código o abren recursos al visualizar el documento.
export const PDF_ILEGIBLE = 'ilegible';
const ACTIVE_PDF_NAMES = new Set(['JavaScript', 'JS', 'Launch', 'EmbeddedFile', 'EmbeddedFiles', 'RichMedia', 'XFA', 'SubmitForm', 'ImportData', 'GoToR', 'GoToE']);

/**
 * Rechaza PDFs con contenido activo. Se analiza la estructura completa del documento
 * (incluidos los objetos comprimidos en object streams), no solo los bytes visibles.
 * Devuelve el elemento encontrado o null. Un PDF cifrado o ilegible se considera no aceptable.
 */
export async function pdfActiveContent(buf: Buffer): Promise<string | null> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(buf, { ignoreEncryption: false, updateMetadata: false, throwOnInvalidObject: true });
  } catch {
    return PDF_ILEGIBLE;
  }
  const seen = new Set<PDFObject>();
  const visit = (obj: PDFObject | undefined): string | null => {
    if (!obj || seen.has(obj)) return null;
    seen.add(obj);
    if (obj instanceof PDFName) {
      const name = obj.decodeText();
      return ACTIVE_PDF_NAMES.has(name) ? `/${name}` : null;
    }
    const dict = obj instanceof PDFDict ? obj : obj instanceof PDFRawStream ? obj.dict : null;
    if (dict) {
      for (const [k, v] of dict.entries()) {
        const hit = visit(k) ?? visit(v);
        if (hit) return hit;
      }
    }
    if (obj instanceof PDFArray) {
      for (const item of obj.asArray()) {
        const hit = visit(item);
        if (hit) return hit;
      }
    }
    return null;
  };
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    const hit = visit(obj);
    if (hit) return hit;
  }
  return visit(doc.catalog);
}

/** Nombre informativo sin rutas ni caracteres de control. */
export function sanitizeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'archivo';
  const clean = base.normalize('NFC').replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 120);
  return clean || 'archivo';
}
