// Utilidad de desarrollo: renderiza cada página de un PDF a PNG (revisión visual de documentos generados).
// Uso: node scripts/pdf-a-png.mjs <archivo.pdf> <prefijo-salida> [escala]
import { createCanvas } from '@napi-rs/canvas';
import { readFileSync, writeFileSync } from 'fs';
import { createRequire } from 'module';
import { dirname, join } from 'path';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const FUENTES = join(dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')), 'standard_fonts') + '/';
const [, , entrada, prefijo, escala = '1.4'] = process.argv;
const pdf = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(entrada)), isEvalSupported: false, disableFontFace: true, standardFontDataUrl: FUENTES, verbosity: 0 }).promise;
for (let n = 1; n <= pdf.numPages; n++) {
  const page = await pdf.getPage(n);
  const viewport = page.getViewport({ scale: Number(escala) });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, canvas, viewport }).promise;
  writeFileSync(`${prefijo}-${n}.png`, canvas.toBuffer('image/png'));
  console.log(`${prefijo}-${n}.png`);
}
