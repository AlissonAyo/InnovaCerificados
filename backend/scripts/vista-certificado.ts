// Desarrollo: genera una VISTA PREVIA del certificado con datos sintéticos, QR sellado en el HSM y firma
// PAdES reales, para revisar el diseño. No se registra en la base de datos (el verificador la mostrará
// como «no coincide con el registro»). Uso: npx ts-node scripts/vista-certificado.ts <salida.pdf>
import { writeFileSync } from 'fs';
import { loadConfig } from '../src/config';
import { CryptoServiceProvider } from '../src/cripto/firma.provider';
import { nuevoCodigoVerificacion } from '../src/emision/codigo';
import { generarCertificadoPdf } from '../src/emision/generador-pdf';
import { enmascararCedula, fechaEcuador, hashCanonico, leerQr, PERFIL_SELLO_QR, textoQr } from '../src/emision/sello-qr';

async function main() {
  const salida = process.argv[2] ?? 'vista-certificado.pdf';
  const config = loadConfig();
  const firma = new CryptoServiceProvider(config);
  const emitidoAt = new Date();
  const codigo = nuevoCodigoVerificacion();
  const url = `${config.publicVerifyBase}/verificar/${codigo}`;
  const cedula = '1750000003';
  const datos = { codigo, nombre: 'Elena Prueba (sintético)', cedula: enmascararCedula(cedula), fecha: fechaEcuador(emitidoAt) };
  const sello = await firma.firmarHash(PERFIL_SELLO_QR, hashCanonico(datos));
  const qrTexto = textoQr(datos, url, sello.firmaBase64);
  const pdf = await generarCertificadoPdf({
    tipo: 'CERTIFICADO_PROVISIONAL',
    nombre: datos.nombre,
    cedulaQr: datos.cedula,
    carrera: 'Ingeniería de Software',
    fechaActa: new Date('2026-12-01'),
    codigoExpediente: 'EXP-VISTA-PREVIA',
    codigoVerificacion: codigo,
    urlVerificacion: url,
    emitidoAt,
    qrTexto,
    qrSello: leerQr(qrTexto)!.sello,
  });
  const politica = 'PADES-RSA3072-SHA256-V1';
  const firmado = await firma.firmar(politica, pdf, 'Vista previa de diseño', 'Laboratorio');
  writeFileSync(salida, firmado.pdf);
  console.log(`Vista previa: ${salida}\n--- Contenido del QR ---\n${qrTexto}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
