// Herramienta de TI / Oficial Cripto: rama «Adaptación y recuperación» del diagrama criptográfico.
// Uso: npm run cripto -- <comando> [argumentos]
//   vigilar                         Inventario de perfiles, claves, certificados por vencer y emisiones suspendidas.
//   probar-perfil <PERFIL>          Prueba previa: firma y verifica un PDF sintético (no se guarda).
//   revocar-clave <PERFIL> "<motivo>"  Revoca el certificado de la clave (CRL): el perfil deja de ser operativo
//                                   y la emisión con él se suspende (fail-closed, sin volver a otro perfil).
//   rotar-clave <PERFIL> "<motivo>"    Genera una clave nueva en el HSM y su certificado (rotación controlada).
//   reevaluar                       Verifica de nuevo los documentos vigentes y lista los que deben reemitirse.
//   anclar                          Firma ahora el último hash de la cadena de auditoría.
import { PrismaClient } from '@prisma/client';
import { AnclaAuditoriaService } from '../src/audit/ancla.service';
import { AuditService } from '../src/audit/audit.service';
import { loadConfig } from '../src/config';
import { CryptoServiceProvider } from '../src/cripto/firma.provider';
import { FileVaultService } from '../src/documentos/file-vault.service';
import { PrismaService } from '../src/prisma/prisma.service';

interface PerfilSalud {
  codigo: string;
  operativo: boolean;
  motivo: string;
  generacion: number;
  certificado: { serie: string; validoHasta: string; revocado: boolean };
  clavePrivada: { extraible: boolean; sensible: boolean } | null;
}

const config = loadConfig();
const cripto = new CryptoServiceProvider(config);
const prisma = new PrismaClient();
const audit = new AuditService(prisma as unknown as PrismaService);

function motivoValido(m?: string) {
  if (!m || m.trim().length < 10) throw new Error('Indique un motivo de al menos 10 caracteres');
  return m.trim();
}

async function vigilar() {
  const salud = await cripto.salud<{ perfiles: PerfilSalud[] }>();
  const politica = await prisma.politicaCriptografica.findFirst({ orderBy: { version: 'desc' } });
  const suspendidas = await prisma.trabajoEmision.count({ where: { estado: 'SUSPENDIDO' } });
  console.log(`Política activa: v${politica?.version} → ${politica?.perfil}`);
  for (const p of salud.perfiles) {
    const dias = Math.floor((new Date(p.certificado.validoHasta).getTime() - Date.now()) / 86_400_000);
    const alertas = [
      !p.operativo && `NO OPERATIVO: ${p.motivo}`,
      dias < 60 && `certificado vence en ${dias} días`,
      p.clavePrivada?.extraible && 'clave EXTRAÍBLE',
    ].filter(Boolean);
    console.log(`- ${p.codigo} (generación ${p.generacion}) ${p.operativo ? 'operativo' : 'NO operativo'} · cert ${p.certificado.serie} vence en ${dias} días${alertas.length ? ' · ALERTA: ' + alertas.join('; ') : ''}`);
  }
  console.log(`Emisiones suspendidas: ${suspendidas}`);
  console.log('Riesgo cuántico: perfiles ML-DSA/SLH-DSA no disponibles en este HSM; mantener inventario y vigilar soporte.');
}

async function probarPerfil(perfil: string) {
  const r = await cripto.operacion<{ firmaOk: boolean; verificacionOk: boolean; milisegundos: number; error?: string }>('/perfiles/probar', { perfil });
  if (r.status !== 200) throw new Error(r.json.error ?? `Error ${r.status}`);
  console.log(`Perfil ${perfil}: firma ${r.json.firmaOk ? 'OK' : 'FALLA'} · verificación ${r.json.verificacionOk ? 'OK' : 'FALLA'} · ${r.json.milisegundos} ms`);
  await audit.record({ action: 'CRIPTO_PERFIL_PROBADO', entityType: 'Perfil', entityId: perfil, details: r.json as unknown as Record<string, unknown> });
  if (!r.json.verificacionOk) process.exitCode = 2;
}

async function revocarClave(perfil: string, motivo: string) {
  const r = await cripto.operacion<{ certificadoRevocado: string; error?: string }>('/claves/revocar', { perfil, motivo });
  if (r.status !== 200) throw new Error(r.json.error ?? `Error ${r.status}`);
  await audit.record({ action: 'CRIPTO_CLAVE_REVOCADA', entityType: 'Perfil', entityId: perfil, details: { motivo, certificado: r.json.certificadoRevocado } });
  console.log(`Certificado ${r.json.certificadoRevocado} revocado. El perfil ${perfil} queda NO operativo: las emisiones con él se suspenden.`);
  console.log('Siguiente paso: rotar-clave o activar otro perfil probado (npm run cripto:politica).');
}

async function rotarClave(perfil: string, motivo: string) {
  const r = await cripto.operacion<{ generacion: number; certificadoAnterior: string; certificadoNuevo: { serie: string }; error?: string }>('/claves/rotar', { perfil });
  if (r.status !== 200) throw new Error(r.json.error ?? `Error ${r.status}`);
  await audit.record({ action: 'CRIPTO_CLAVE_ROTADA', entityType: 'Perfil', entityId: perfil, details: { motivo, generacion: r.json.generacion, anterior: r.json.certificadoAnterior, nuevo: r.json.certificadoNuevo.serie } });
  console.log(`Clave rotada: ${perfil} generación ${r.json.generacion} · certificado ${r.json.certificadoNuevo.serie}. Los documentos anteriores siguen verificables.`);
  const reanudados = await prisma.trabajoEmision.updateMany({ where: { estado: 'SUSPENDIDO' }, data: { estado: 'PENDIENTE', disponibleAt: new Date() } });
  if (reanudados.count) console.log(`Emisiones reanudadas: ${reanudados.count}`);
}

async function reevaluar() {
  const vault = new FileVaultService(config);
  const vigentes = await prisma.certificado.findMany({ where: { estado: 'VIGENTE' }, select: { id: true, storageKey: true, perfil: true, expediente: { select: { codigo: true } } } });
  let ok = 0;
  const reemitir: string[] = [];
  for (const c of vigentes) {
    const v = await cripto.verificar(await vault.get(c.storageKey));
    const f = v.firmas?.[0];
    if (v.valido) ok++;
    else reemitir.push(`${c.expediente.codigo} (${c.perfil}): ${f?.certificadoRevocado ? 'clave del firmante revocada' : f?.motivo ?? 'firma no válida'}`);
  }
  await audit.record({ action: 'CRIPTO_REEVALUACION', details: { total: vigentes.length, validos: ok, porReemitir: reemitir.length } });
  console.log(`Documentos vigentes verificados: ${vigentes.length} · válidos: ${ok} · por reemitir: ${reemitir.length}`);
  reemitir.forEach((r) => console.log(`  - ${r}  → solicitar corrección/reemisión (módulo de cambios)`));
}

async function main() {
  const [cmd, a, b] = process.argv.slice(2);
  switch (cmd) {
    case 'vigilar': return vigilar();
    case 'probar-perfil': if (!a) throw new Error('Indique el perfil'); return probarPerfil(a);
    case 'revocar-clave': if (!a) throw new Error('Indique el perfil'); return revocarClave(a, motivoValido(b));
    case 'rotar-clave': if (!a) throw new Error('Indique el perfil'); return rotarClave(a, motivoValido(b));
    case 'reevaluar': return reevaluar();
    case 'anclar': {
      const ancla = await new AnclaAuditoriaService(prisma as unknown as PrismaService, cripto, config).anclar();
      return console.log(ancla ? `Ancla firmada hasta el evento ${ancla.hastaSeq}` : 'No hay eventos nuevos que anclar');
    }
    default:
      throw new Error('Comandos: vigilar | probar-perfil <P> | revocar-clave <P> "<motivo>" | rotar-clave <P> "<motivo>" | reevaluar | anclar');
  }
}

main()
  .catch((e) => {
    console.error(e.message ?? e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
