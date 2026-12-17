import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

// Cifrado de datos sensibles en reposo (AES-256-GCM, autenticado).
// Formato: v1.<iv>.<tag>.<ciphertext> en base64url. La versión permite rotar el esquema.
const VERSION = 'v1';

export function encryptString(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join('.');
}

export function decryptString(box: string, key: Buffer): string {
  const [version, iv, tag, ct] = box.split('.');
  if (version !== VERSION || !iv || !tag || !ct) {
    throw new Error('Formato de dato cifrado no reconocido');
  }
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
}
