import { Inject, Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from 'crypto';
import { mkdir, readFile, writeFile } from 'fs/promises';
import { join, resolve } from 'path';
import { AppConfig, APP_CONFIG } from '../config';

// Repositorio documental cifrado (AES-256-GCM). La clave de documentos se deriva con HKDF
// de la clave maestra, separada de la usada para secretos MFA (claves separadas por finalidad).
// Formato en disco: [12 bytes IV][16 bytes tag][ciphertext].
@Injectable()
export class FileVaultService {
  private readonly key: Buffer;
  private readonly dir: string;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.key = Buffer.from(hkdfSync('sha256', config.dataEncryptionKey, Buffer.alloc(0), 'documentos-v1', 32));
    this.dir = resolve(config.storageDir, 'documentos');
  }

  async put(data: Buffer): Promise<string> {
    await mkdir(this.dir, { recursive: true });
    const storageKey = randomUUID();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ct = Buffer.concat([cipher.update(data), cipher.final()]);
    await writeFile(this.path(storageKey), Buffer.concat([iv, cipher.getAuthTag(), ct]), { flag: 'wx' });
    return storageKey;
  }

  async get(storageKey: string): Promise<Buffer> {
    const raw = await readFile(this.path(storageKey));
    const decipher = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
  }

  private path(storageKey: string) {
    // storageKey siempre es un UUID generado aquí: impide recorrer rutas.
    if (!/^[0-9a-f-]{36}$/.test(storageKey)) throw new Error('Clave de almacenamiento inválida');
    return join(this.dir, `${storageKey}.bin`);
  }
}
