import { createHash, createPublicKey, verify as verificarFirma, X509Certificate } from 'crypto';

/**
 * QR con sello digital. El QR lleva en texto legible el código, nombre, cédula y fecha de emisión,
 * más un sello ECDSA P-256 calculado en el HSM sobre esos datos. Cualquiera puede generar un QR con
 * datos inventados, pero no el sello: el verificador lo detecta como falsificado.
 * Se usa ECDSA P-256 por tamaño (≈ 96 caracteres) para que el QR siga siendo fácil de escanear.
 */
export const PERFIL_SELLO_QR = 'PADES-ECDSA-P256-SHA256-V1';
const PREFIJO = 'CERTIFICADO ACADEMICO - LABORATORIO';
const VERSION = 'v1';

export interface DatosQr {
  codigo: string;
  nombre: string;
  cedula: string;
  fecha: string; // AAAA-MM-DD (hora de Ecuador)
}

/** Minimización (LOPDP): el QR y el reverso muestran la cédula enmascarada, p. ej. 17******03. */
export const enmascararCedula = (c: string) => (/^\d{10}$/.test(c) ? `${c.slice(0, 2)}******${c.slice(-2)}` : c);

export const fechaEcuador = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Guayaquil' });

/** Forma canónica que se firma (el orden y los separadores son parte del formato). */
export function canonico(d: DatosQr): string {
  return [VERSION, d.codigo, d.nombre.normalize('NFC'), d.cedula, d.fecha].join('|');
}

export const hashCanonico = (d: DatosQr) => createHash('sha256').update(canonico(d), 'utf8').digest('hex');

const b64url = (b64: string) => b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Texto del QR: legible por cualquier lector de QR y verificable en el portal. */
export function textoQr(d: DatosQr, urlVerificacion: string, firmaBase64: string): string {
  return [
    PREFIJO,
    `Codigo: ${d.codigo}`,
    `Nombre: ${d.nombre}`,
    `Cedula: ${d.cedula}`,
    `Fecha: ${d.fecha}`,
    `Verificar: ${urlVerificacion}`,
    `Sello: ${b64url(firmaBase64)}`,
  ].join('\n');
}

/** Interpreta el texto escaneado; null si no tiene el formato del QR sellado. */
export function leerQr(texto: string): { datos: DatosQr; sello: string } | null {
  const lineas = texto.replace(/\r/g, '').split('\n').map((l) => l.trim());
  if (lineas[0] !== PREFIJO) return null;
  const campo = (nombre: string) => {
    const l = lineas.find((x) => x.startsWith(`${nombre}: `));
    return l ? l.slice(nombre.length + 2) : null;
  };
  const codigo = campo('Codigo');
  const nombre = campo('Nombre');
  const cedula = campo('Cedula');
  const fecha = campo('Fecha');
  const sello = campo('Sello');
  if (!codigo || !nombre || !cedula || !fecha || !sello) return null;
  if (!/^[A-Z2-7]{26}$/.test(codigo) || !/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !/^[A-Za-z0-9_-]{40,200}$/.test(sello)) return null;
  return { datos: { codigo, nombre, cedula, fecha }, sello };
}

/** Verifica el sello con la clave pública del certificado de firma registrado al emitir. */
export function selloValido(d: DatosQr, sello: string, certificadoPem: string): boolean {
  try {
    const pub = createPublicKey(new X509Certificate(certificadoPem).publicKey.export({ type: 'spki', format: 'pem' }));
    // El HSM firma el SHA-256 de los 32 bytes del hash canónico (igual que las anclas de auditoría).
    return verificarFirma('sha256', Buffer.from(hashCanonico(d), 'hex'), pub, Buffer.from(sello, 'base64url'));
  } catch {
    return false;
  }
}
