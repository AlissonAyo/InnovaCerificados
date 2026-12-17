// Configuración validada al arrancar: si falta un secreto, el servidor no inicia.
export interface AppConfig {
  nodeEnv: string;
  port: number;
  dataEncryptionKey: Buffer;
  isProduction: boolean;
  /** Carpeta del repositorio documental cifrado (en producción: almacenamiento WORM, Zona 6). */
  storageDir: string;
  clamavHost: string;
  clamavPort: number;
  cryptoServiceUrl: string;
  cryptoServiceToken: string;
  /** URL pública del portal de verificación (destino del QR). */
  publicVerifyBase: string;
  /** URL pública del portal de trámites (enlace de los avisos por correo). */
  publicPortalBase: string;
  /** Procesar la cola de emisión en segundo plano (desactivado en pruebas). */
  emisionWorker: boolean;
  smtpHost: string;
  smtpPort: number;
  mailFrom: string;
  /** Conexión de SOLO LECTURA del verificador público (rol verificador_ro). */
  verifyDatabaseUrl: string;
  /** Repositorio documental S3 (Zona 6). La app usa una identidad sin permisos de administración. */
  s3: {
    host: string;
    port: number;
    accessKey: string;
    secretKey: string;
    bucketDocumentos: string;
    bucketEmitidos: string;
    retencionDias: number;
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const keyB64 = env.DATA_ENCRYPTION_KEY ?? '';
  const key = Buffer.from(keyB64, 'base64');
  if (key.length !== 32) {
    throw new Error('DATA_ENCRYPTION_KEY debe ser una clave de 32 bytes en base64');
  }
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL no está definido');
  }
  if (!env.VERIFY_DATABASE_URL) {
    throw new Error('VERIFY_DATABASE_URL no está definido (conexión de solo lectura del verificador)');
  }
  const nodeEnv = env.NODE_ENV ?? 'development';
  return {
    nodeEnv,
    port: Number(env.PORT ?? 4000),
    dataEncryptionKey: key,
    isProduction: nodeEnv === 'production',
    storageDir: env.STORAGE_DIR ?? 'storage',
    clamavHost: env.CLAMAV_HOST ?? '127.0.0.1',
    clamavPort: Number(env.CLAMAV_PORT ?? 3310),
    cryptoServiceUrl: env.CRYPTO_SERVICE_URL ?? 'http://127.0.0.1:8443',
    cryptoServiceToken: env.CRYPTO_SERVICE_TOKEN ?? '',
    publicVerifyBase: env.PUBLIC_VERIFY_BASE ?? 'http://localhost:3000',
    publicPortalBase: env.PUBLIC_PORTAL_BASE ?? env.PUBLIC_VERIFY_BASE ?? 'http://localhost:3000',
    emisionWorker: env.EMISION_WORKER !== 'off',
    smtpHost: env.SMTP_HOST ?? '127.0.0.1',
    smtpPort: Number(env.SMTP_PORT ?? 1025),
    mailFrom: env.MAIL_FROM ?? 'notificaciones@lab.espe.test',
    verifyDatabaseUrl: env.VERIFY_DATABASE_URL,
    s3: {
      host: env.S3_HOST ?? '127.0.0.1',
      port: Number(env.S3_PORT ?? 8333),
      accessKey: env.S3_ACCESS_KEY ?? '',
      secretKey: env.S3_SECRET_KEY ?? '',
      bucketDocumentos: env.S3_BUCKET_DOCUMENTOS ?? 'documentos',
      bucketEmitidos: env.S3_BUCKET_EMITIDOS ?? 'emitidos',
      retencionDias: Number(env.S3_RETENCION_DIAS ?? 3650),
    },
  };
}

export const APP_CONFIG = Symbol('APP_CONFIG');
