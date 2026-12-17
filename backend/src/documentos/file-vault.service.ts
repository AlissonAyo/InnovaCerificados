import { Inject, Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from 'crypto';
import { readFile } from 'fs/promises';
import { Client } from 'minio';
import { join, resolve } from 'path';
import { AppConfig, APP_CONFIG } from '../config';

/** Destino de un archivo: documentos aportados (editables por versión) o documentos emitidos (WORM). */
export type Repositorio = 'documentos' | 'emitidos';

/**
 * Repositorio documental (Zona 6) sobre S3 (SeaweedFS de laboratorio):
 * - `documentos`: archivos aportados por el graduado.
 * - `emitidos`: PDF firmados y constancias, en un bucket con Object Lock COMPLIANCE (WORM):
 *   nadie, ni siquiera un administrador, puede borrarlos o sobrescribirlos durante la retención.
 * Además, todo se cifra en la aplicación (AES-256-GCM con clave derivada por HKDF) antes de salir:
 * el almacenamiento nunca ve el contenido en claro. Formato: [12 B IV][16 B tag][ciphertext].
 */
@Injectable()
export class FileVaultService {
  private readonly key: Buffer;
  private readonly s3: Client;
  private readonly buckets: Record<Repositorio, string>;
  private readonly retencionDias: number;
  private readonly legado: string;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.key = Buffer.from(hkdfSync('sha256', config.dataEncryptionKey, Buffer.alloc(0), 'documentos-v1', 32));
    this.s3 = new Client({
      endPoint: config.s3.host,
      port: config.s3.port,
      useSSL: false,
      accessKey: config.s3.accessKey,
      secretKey: config.s3.secretKey,
    });
    this.buckets = { documentos: config.s3.bucketDocumentos, emitidos: config.s3.bucketEmitidos };
    this.retencionDias = config.s3.retencionDias;
    this.legado = resolve(config.storageDir, 'documentos');
  }

  private cifrar(data: Buffer): Buffer {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ct = Buffer.concat([cipher.update(data), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ct]);
  }

  private descifrar(raw: Buffer): Buffer {
    const decipher = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
  }

  async put(data: Buffer, repositorio: Repositorio = 'documentos'): Promise<string> {
    const id = randomUUID();
    const meta: Record<string, string> = {};
    if (repositorio === 'emitidos') {
      // Retención explícita por objeto (además de la retención por defecto del bucket).
      meta['X-Amz-Object-Lock-Mode'] = 'COMPLIANCE';
      meta['X-Amz-Object-Lock-Retain-Until-Date'] = new Date(Date.now() + this.retencionDias * 86_400_000).toISOString();
    }
    await this.s3.putObject(this.buckets[repositorio], id, this.cifrar(data), undefined, meta);
    return `${repositorio}/${id}`;
  }

  async get(storageKey: string): Promise<Buffer> {
    const m = /^(documentos|emitidos)\/([0-9a-f-]{36})$/.exec(storageKey);
    if (m) {
      const stream = await this.s3.getObject(this.buckets[m[1] as Repositorio], m[2]);
      const chunks: Buffer[] = [];
      for await (const c of stream) chunks.push(c as Buffer);
      return this.descifrar(Buffer.concat(chunks));
    }
    // Archivos de la versión anterior (disco local cifrado), solo lectura.
    if (!/^[0-9a-f-]{36}$/.test(storageKey)) throw new Error('Clave de almacenamiento inválida');
    return this.descifrar(await readFile(join(this.legado, `${storageKey}.bin`)));
  }

  /** Bytes tal como están en el repositorio (para comprobar que nunca se guardan en claro). */
  async crudo(storageKey: string): Promise<Buffer> {
    const [repo, id] = storageKey.split('/') as [Repositorio, string];
    const stream = await this.s3.getObject(this.buckets[repo], id);
    const chunks: Buffer[] = [];
    for await (const c of stream) chunks.push(c as Buffer);
    return Buffer.concat(chunks);
  }

  /** Intenta borrar todas las versiones de un objeto; en el bucket WORM debe fallar. */
  async intentarBorrar(storageKey: string): Promise<void> {
    const [repo, id] = storageKey.split('/') as [Repositorio, string];
    const st = await this.s3.statObject(this.buckets[repo], id);
    await this.s3.removeObject(this.buckets[repo], id, { versionId: st.versionId ?? undefined, governanceBypass: true });
  }
}
