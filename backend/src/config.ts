// Configuración validada al arrancar: si falta un secreto, el servidor no inicia.
export interface AppConfig {
  nodeEnv: string;
  port: number;
  dataEncryptionKey: Buffer;
  isProduction: boolean;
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
  const nodeEnv = env.NODE_ENV ?? 'development';
  return {
    nodeEnv,
    port: Number(env.PORT ?? 4000),
    dataEncryptionKey: key,
    isProduction: nodeEnv === 'production',
  };
}

export const APP_CONFIG = Symbol('APP_CONFIG');
