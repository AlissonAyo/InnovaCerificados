// Respaldos cifrados y pull-only.
//   programado        → cada RESPALDO_MINUTOS (por defecto 60: RPO ≤ 1 h) copia la BD (pg_dump con el rol
//                       de solo lectura respaldo_ro) y los buckets S3 (identidad de solo lectura).
//   ahora             → un respaldo inmediato.
//   restaurar-prueba  → restaura el último respaldo en la base «certificados_restauracion» y compara
//                       el número de registros (mide el RTO). Requiere RESTAURAR_DATABASE_URL (dueño).
// Cifrado: AES-256-GCM con BACKUP_KEY (los objetos S3 ya llegan cifrados por la aplicación).
const { execFileSync } = require('child_process');
const { createCipheriv, createDecipheriv, createHash, randomBytes } = require('crypto');
const fs = require('fs');
const path = require('path');
const Minio = require('minio');

const DIR = '/respaldos';
const env = process.env;
const clave = Buffer.from(env.BACKUP_KEY || '', 'base64');
if (clave.length !== 32) throw new Error('BACKUP_KEY debe ser una clave de 32 bytes en base64');
const sha = (b) => createHash('sha256').update(b).digest('hex');
const ahoraIso = () => new Date().toISOString().replace(/[:.]/g, '-');
const log = (...a) => console.log(new Date().toISOString(), ...a);

function cifrar(buf) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', clave, iv);
  const ct = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}
function descifrar(buf) {
  const d = createDecipheriv('aes-256-gcm', clave, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]);
}

async function respaldar() {
  const t0 = Date.now();
  fs.mkdirSync(path.join(DIR, 'bd'), { recursive: true });
  // 1) Base de datos: formato personalizado de pg_dump, cifrado.
  const dump = execFileSync('pg_dump', ['--format=custom', '--no-owner', '--dbname', env.RESPALDO_DATABASE_URL], { maxBuffer: 1 << 30 });
  const nombre = `bd-${ahoraIso()}.dump.enc`;
  const cifrado = cifrar(dump);
  fs.writeFileSync(path.join(DIR, 'bd', nombre), cifrado);
  // 2) Repositorio S3 (documentos y WORM): copia incremental de objetos nuevos.
  const s3 = new Minio.Client({ endPoint: env.S3_HOST, port: Number(env.S3_PORT || 8333), useSSL: false, accessKey: env.S3_RESPALDO_KEY, secretKey: env.S3_RESPALDO_SECRET });
  let copiados = 0;
  for (const bucket of (env.RESPALDO_BUCKETS || 'documentos,emitidos').split(',')) {
    const destino = path.join(DIR, 's3', bucket);
    fs.mkdirSync(destino, { recursive: true });
    const objetos = [];
    await new Promise((ok, mal) => s3.listObjectsV2(bucket, '', true).on('data', (o) => objetos.push(o.name)).on('end', ok).on('error', mal));
    for (const o of objetos) {
      const archivo = path.join(destino, o);
      if (fs.existsSync(archivo)) continue;
      const chunks = [];
      for await (const c of await s3.getObject(bucket, o)) chunks.push(c);
      fs.writeFileSync(archivo, Buffer.concat(chunks));
      copiados++;
    }
  }
  // 3) Manifiesto con huellas y retención de las últimas 48 copias de la BD.
  const dumps = fs.readdirSync(path.join(DIR, 'bd')).filter((f) => f.endsWith('.dump.enc')).sort();
  for (const viejo of dumps.slice(0, Math.max(0, dumps.length - 48))) fs.rmSync(path.join(DIR, 'bd', viejo));
  const manifiesto = { at: new Date().toISOString(), bd: { archivo: nombre, sha256: sha(cifrado), bytes: cifrado.length }, s3Copiados: copiados, segundos: (Date.now() - t0) / 1000 };
  fs.writeFileSync(path.join(DIR, 'ultimo.json'), JSON.stringify(manifiesto, null, 2));
  log(`Respaldo listo: ${nombre} (${cifrado.length} B), objetos S3 nuevos: ${copiados}`);
  return manifiesto;
}

async function restaurarPrueba() {
  if (!env.RESTAURAR_DATABASE_URL) throw new Error('Defina RESTAURAR_DATABASE_URL (dueño) solo para esta prueba');
  const t0 = Date.now();
  const m = JSON.parse(fs.readFileSync(path.join(DIR, 'ultimo.json'), 'utf8'));
  const cifrado = fs.readFileSync(path.join(DIR, 'bd', m.bd.archivo));
  if (sha(cifrado) !== m.bd.sha256) throw new Error('La huella del respaldo no coincide con el manifiesto');
  const plano = path.join('/tmp', 'restaurar.dump');
  fs.writeFileSync(plano, descifrar(cifrado));
  const base = new URL(env.RESTAURAR_DATABASE_URL);
  const admin = new URL(base); admin.pathname = '/postgres';
  execFileSync('psql', ['--dbname', admin.toString(), '-c', 'DROP DATABASE IF EXISTS certificados_restauracion', '-c', 'CREATE DATABASE certificados_restauracion']);
  const destino = new URL(base); destino.pathname = '/certificados_restauracion';
  execFileSync('pg_restore', ['--no-owner', '--dbname', destino.toString(), plano]);
  fs.rmSync(plano);
  const contar = (url, t) => execFileSync('psql', ['--dbname', url, '-tAc', `SELECT count(*) FROM "${t}"`]).toString().trim();
  const tablas = ['User', 'Expediente', 'Certificado', 'AuditEvent'];
  const original = new URL(base);
  const res = tablas.map((t) => ({ tabla: t, original: contar(original.toString(), t), restaurado: contar(destino.toString(), t) }));
  const segundos = (Date.now() - t0) / 1000;
  log(`Restauración de prueba en ${segundos}s (respaldo del ${m.at}):`);
  res.forEach((r) => log(`  ${r.tabla}: original ${r.original} · restaurado ${r.restaurado}`));
  log('Las diferencias corresponden a datos creados después del respaldo (RPO).');
}

async function main() {
  const modo = process.argv[2] || 'programado';
  if (modo === 'ahora') return void (await respaldar());
  if (modo === 'restaurar-prueba') return restaurarPrueba();
  const minutos = Number(env.RESPALDO_MINUTOS || 60);
  log(`Respaldos programados cada ${minutos} min (pull-only)`);
  for (;;) {
    try { await respaldar(); } catch (e) { log('ERROR de respaldo:', e.message); }
    await new Promise((r) => setTimeout(r, minutos * 60_000));
  }
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; });
