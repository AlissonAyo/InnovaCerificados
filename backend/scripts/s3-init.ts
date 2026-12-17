// TI: prepara el repositorio documental con la identidad de administración (la app no la tiene).
// - documentos: archivos aportados por graduados.
// - emitidos: Object Lock COMPLIANCE con retención por defecto (WORM): no se pueden borrar ni sobrescribir.
// Uso: npm run s3:init   (idempotente)
import { Client } from 'minio';

async function main() {
  const env = process.env;
  const s3 = new Client({
    endPoint: env.S3_HOST ?? '127.0.0.1',
    port: Number(env.S3_PORT ?? 8333),
    useSSL: false,
    accessKey: env.S3_ADMIN_KEY ?? '',
    secretKey: env.S3_ADMIN_SECRET ?? '',
  });
  const dias = Number(env.S3_RETENCION_DIAS ?? 3650);
  const documentos = env.S3_BUCKET_DOCUMENTOS ?? 'documentos';
  const emitidos = env.S3_BUCKET_EMITIDOS ?? 'emitidos';

  // Espera a que el servicio S3 termine de arrancar (hasta 2 minutos).
  for (let intento = 1; ; intento++) {
    try {
      await s3.listBuckets();
      break;
    } catch (e) {
      if (intento >= 40) throw e;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  if (!(await s3.bucketExists(documentos))) await s3.makeBucket(documentos);
  if (!(await s3.bucketExists(emitidos))) await s3.makeBucket(emitidos, '', { ObjectLocking: true });
  await s3.setObjectLockConfig(emitidos, { mode: 'COMPLIANCE', unit: 'Days', validity: dias });
  const cfg = await s3.getObjectLockConfig(emitidos);
  console.log(`Buckets listos: ${documentos} y ${emitidos} (Object Lock ${JSON.stringify(cfg)})`);
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exitCode = 1;
});
