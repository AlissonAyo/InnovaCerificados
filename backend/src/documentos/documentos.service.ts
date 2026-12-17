import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { SessionContext } from '../common/security/decorators';
import { alcanceExpedientes } from '../expedientes/acceso';
import { ESTADOS_EDITABLES, REQUISITOS } from '../expedientes/catalogo';
import { PrismaService } from '../prisma/prisma.service';
import { AntimalwareService } from './antimalware.service';
import { FileVaultService } from './file-vault.service';
import { AllowedMime, MAX_FILE_BYTES, MAX_PAGES, PDF_ILEGIBLE, pdfActiveContent, sanitizeFileName, sniffMime } from './file-validation';
import { RendererService } from './renderer.service';

/** Duración de un enlace del visor. */
export const VISTA_TTL_MS = 5 * 60 * 1000;

@Injectable()
export class DocumentosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly vault: FileVaultService,
    private readonly av: AntimalwareService,
    private readonly renderer: RendererService,
  ) {}

  /** El graduado sube (o reemplaza) un documento de su expediente. */
  async subir(s: SessionContext, expedienteId: string, tipoDocumento: string, file: { buffer: Buffer; originalname: string; size: number }, ip: string | null) {
    const exp = await this.prisma.expediente.findFirst({ where: { id: expedienteId, graduadoId: s.userId } });
    if (!exp) throw new NotFoundException('Expediente no encontrado');
    if (!ESTADOS_EDITABLES.includes(exp.estado)) throw new ConflictException('En este estado no se pueden modificar documentos');
    if (!REQUISITOS[exp.tipo].some((r) => r.codigo === tipoDocumento)) throw new BadRequestException('Tipo de documento no válido para este trámite');
    if (!file?.buffer?.length) throw new BadRequestException('Archivo vacío');
    if (file.size > MAX_FILE_BYTES) throw new PayloadTooLargeException('El archivo supera 5 MB');

    // Todo archivo recibido pasa primero por el antimalware, sea cual sea su formato.
    const scan = await this.av.scan(file.buffer);
    if (!scan.clean) {
      await this.audit.record({ actorId: s.userId, action: 'DOCUMENTO_MALWARE_RECHAZADO', entityType: 'Expediente', entityId: expedienteId, ip, details: { firma: scan.signature } });
      throw new UnprocessableEntityException('El archivo fue rechazado por el análisis antimalware');
    }
    const mime = sniffMime(file.buffer);
    if (!mime) throw new UnprocessableEntityException('Formato no permitido. Use PDF, PNG o JPG');
    if (mime === 'application/pdf') {
      const active = await pdfActiveContent(file.buffer);
      if (active === PDF_ILEGIBLE) throw new UnprocessableEntityException('El PDF está cifrado, dañado o no se puede leer');
      if (active) {
        await this.audit.record({ actorId: s.userId, action: 'DOCUMENTO_CONTENIDO_ACTIVO_RECHAZADO', entityType: 'Expediente', entityId: expedienteId, ip, details: { marcador: active } });
        throw new UnprocessableEntityException('El PDF contiene elementos activos (scripts o adjuntos) y no se acepta');
      }
    }
    const paginas = await this.renderer.countPages(file.buffer, mime);
    if (paginas > MAX_PAGES) throw new UnprocessableEntityException(`El documento supera ${MAX_PAGES} páginas`);

    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const storageKey = await this.vault.put(file.buffer);
    return this.prisma.$transaction(async (tx) => {
      const prev = await tx.documento.findFirst({
        where: { expedienteId, tipoDocumento, reemplazadoAt: null },
        orderBy: { version: 'desc' },
      });
      if (prev) await tx.documento.update({ where: { id: prev.id }, data: { reemplazadoAt: new Date() } });
      const doc = await tx.documento.create({
        data: {
          expedienteId,
          tipoDocumento,
          nombreOriginal: sanitizeFileName(file.originalname),
          mimeType: mime,
          tamano: file.size,
          sha256,
          storageKey,
          paginas,
          version: (prev?.version ?? 0) + 1,
          subidoPorId: s.userId,
        },
        select: { id: true, tipoDocumento: true, version: true, paginas: true, sha256: true, estado: true },
      });
      // Reemplazar un documento observado cuenta como respuesta a sus observaciones.
      if (prev) {
        await tx.observacion.updateMany({
          where: { documentoId: prev.id, estado: 'ABIERTA' },
          data: { estado: 'RESPONDIDA', respuesta: `Documento reemplazado por la versión ${doc.version}`, respondidaAt: new Date() },
        });
      }
      await this.audit.record(
        { actorId: s.userId, action: prev ? 'DOCUMENTO_REEMPLAZADO' : 'DOCUMENTO_SUBIDO', entityType: 'Documento', entityId: doc.id, ip, details: { expedienteId, tipoDocumento, sha256, version: doc.version } },
        tx,
      );
      return doc;
    });
  }

  /** Abre una vista de corta duración del visor seguro. */
  async abrirVista(s: SessionContext, documentoId: string, ip: string | null) {
    const doc = await this.prisma.documento.findFirst({
      where: { id: documentoId, expediente: alcanceExpedientes(s) },
      select: { id: true, paginas: true, expedienteId: true },
    });
    if (!doc) throw new NotFoundException('Documento no encontrado');
    const vista = await this.prisma.documentoVista.create({
      data: { documentoId, userId: s.userId, ip, expiraAt: new Date(Date.now() + VISTA_TTL_MS) },
    });
    await this.audit.record({ actorId: s.userId, action: 'DOCUMENTO_VISTA_INICIO', entityType: 'Documento', entityId: documentoId, ip, details: { vistaId: vista.id, expedienteId: doc.expedienteId } });
    return { vistaId: vista.id, paginas: doc.paginas, expiraAt: vista.expiraAt };
  }

  /** Imagen de una página con marca de agua. Solo para quien abrió la vista y mientras no expire. */
  async pagina(s: SessionContext, vistaId: string, n: number): Promise<Buffer> {
    const vista = await this.prisma.documentoVista.findFirst({
      where: { id: vistaId, userId: s.userId, fin: null, expiraAt: { gt: new Date() } },
      include: { documento: { include: { expediente: { select: { codigo: true } } } } },
    });
    if (!vista) throw new NotFoundException('La vista expiró o no existe. Vuelva a abrir el documento');
    const doc = vista.documento;
    if (!Number.isInteger(n) || n < 1 || n > doc.paginas) throw new BadRequestException('Página fuera de rango');
    const data = await this.vault.get(doc.storageKey);
    const ahora = new Date().toLocaleString('es-EC', { timeZone: 'America/Guayaquil' });
    const png = await this.renderer.renderPage(data, doc.mimeType as AllowedMime, n, {
      lines: [
        `${s.fullName} · ${s.email}`,
        `${doc.expediente.codigo} · ${ahora} · CONFIDENCIAL – PROHIBIDA SU REPRODUCCIÓN`,
      ],
    });
    if (!vista.paginasVistas.includes(n)) {
      await this.prisma.documentoVista.update({ where: { id: vistaId }, data: { paginasVistas: { push: n } } });
    }
    return png;
  }

  async cerrarVista(s: SessionContext, vistaId: string, ip: string | null) {
    const vista = await this.prisma.documentoVista.findFirst({ where: { id: vistaId, userId: s.userId, fin: null } });
    if (!vista) return { ok: true };
    const fin = new Date();
    await this.prisma.documentoVista.update({ where: { id: vistaId }, data: { fin } });
    await this.audit.record({
      actorId: s.userId,
      action: 'DOCUMENTO_VISTA_FIN',
      entityType: 'Documento',
      entityId: vista.documentoId,
      ip,
      details: { vistaId, segundos: Math.round((fin.getTime() - vista.inicio.getTime()) / 1000), paginas: vista.paginasVistas },
    });
    return { ok: true };
  }
}
