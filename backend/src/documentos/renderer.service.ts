import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { createCanvas, loadImage, SKRSContext2D } from '@napi-rs/canvas';
import { dirname, join } from 'path';
import { AllowedMime } from './file-validation';

// pdf.js es un módulo ESM. Node 22.12+ permite cargarlo con require(); se usa el require nativo
// de Node (process.getBuiltinModule) para que funcione igual en la aplicación y en Jest,
// que intercepta require/import y no admite ESM sin configuración experimental.
const { createRequire } = process.getBuiltinModule('node:module') as typeof import('module');
const nativeRequire = createRequire(__filename);
let pdfjsLib: any = null;
function pdfjs() {
  pdfjsLib ??= nativeRequire('pdfjs-dist/legacy/build/pdf.mjs');
  return Promise.resolve(pdfjsLib);
}
const STANDARD_FONTS = join(dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts') + '/';

const TARGET_WIDTH = 900;

export interface Watermark {
  lines: string[];
}

/**
 * Convierte documentos en imágenes en el servidor (el original nunca llega al navegador)
 * y estampa una marca de agua con la identidad de quien lo ve.
 * Al reconstruir el contenido como imagen, se descarta cualquier elemento activo del PDF (efecto CDR).
 */
@Injectable()
export class RendererService {
  private loadPdf(data: Buffer) {
    return pdfjs().then((lib) =>
      lib.getDocument({
        data: new Uint8Array(data),
        isEvalSupported: false,
        disableFontFace: true,
        enableXfa: false,
        standardFontDataUrl: STANDARD_FONTS,
        verbosity: 0,
      }).promise,
    );
  }

  /** Número de páginas; falla si el PDF está dañado o protegido con contraseña. */
  async countPages(data: Buffer, mime: AllowedMime): Promise<number> {
    if (mime !== 'application/pdf') {
      await loadImage(data).catch(() => {
        throw new UnprocessableEntityException('La imagen está dañada o no se puede leer');
      });
      return 1;
    }
    try {
      const pdf = await this.loadPdf(data);
      const n = pdf.numPages;
      await pdf.destroy();
      return n;
    } catch {
      throw new UnprocessableEntityException('El PDF está dañado o protegido con contraseña');
    }
  }

  async renderPage(data: Buffer, mime: AllowedMime, pageNumber: number, wm: Watermark): Promise<Buffer> {
    if (mime === 'application/pdf') {
      const pdf = await this.loadPdf(data);
      try {
        const page = await pdf.getPage(pageNumber);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: TARGET_WIDTH / base.width });
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, canvas, viewport }).promise;
        this.stamp(ctx, canvas.width, canvas.height, wm);
        return canvas.encode('png');
      } finally {
        await pdf.destroy();
      }
    }
    const img = await loadImage(data);
    const scale = Math.min(1, TARGET_WIDTH / img.width);
    const canvas = createCanvas(Math.ceil(img.width * scale), Math.ceil(img.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    this.stamp(ctx, canvas.width, canvas.height, wm);
    return canvas.encode('png');
  }

  /** Marca de agua en mosaico diagonal + franja inferior con la identidad completa. */
  private stamp(ctx: SKRSContext2D, w: number, h: number, wm: Watermark) {
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(-Math.PI / 6);
    ctx.fillStyle = 'rgba(185, 28, 28, 0.16)';
    ctx.font = 'bold 18px sans-serif';
    ctx.textAlign = 'center';
    // Mosaico sin solapes: separación horizontal según el ancho real del texto.
    const text = wm.lines[0];
    const stepX = ctx.measureText(text).width + 120;
    const stepY = 130;
    const reach = Math.hypot(w, h);
    for (let row = 0, y = -reach; y <= reach; y += stepY, row++) {
      for (let x = -reach + (row % 2) * (stepX / 2); x <= reach; x += stepX) {
        ctx.fillText(text, x, y);
      }
    }
    ctx.restore();
    const band = 18 * wm.lines.length + 12;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(0, h - band, w, band);
    ctx.fillStyle = '#ffffff';
    ctx.font = '13px sans-serif';
    ctx.textAlign = 'left';
    wm.lines.forEach((line, i) => ctx.fillText(line, 10, h - band + 20 + i * 18));
  }
}
