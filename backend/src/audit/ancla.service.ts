import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createPublicKey, verify as verificarFirma, X509Certificate } from 'crypto';
import { AppConfig, APP_CONFIG } from '../config';
import { FIRMA_PROVIDER, FirmaProvider } from '../cripto/firma.provider';
import { PrismaService } from '../prisma/prisma.service';

const CADA_MS = 10 * 60 * 1000;

/**
 * Registro firmado: cada 10 minutos se firma con el HSM el último hash de la cadena de auditoría.
 * La cadena por sí sola detecta cambios aislados; las anclas firmadas detectan además una
 * reescritura completa de la cadena por alguien con acceso a la base de datos.
 */
@Injectable()
export class AnclaAuditoriaService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('AnclaAuditoria');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(FIRMA_PROVIDER) private readonly firma: FirmaProvider,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit() {
    if (this.config.emisionWorker) this.timer = setInterval(() => void this.anclar().catch((e) => this.log.warn(e.message)), CADA_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Firma el último evento si hay eventos nuevos desde la última ancla. Devuelve la ancla creada o null. */
  async anclar() {
    const ultimo = await this.prisma.auditEvent.findFirst({ orderBy: { seq: 'desc' }, select: { seq: true, hash: true } });
    if (!ultimo) return null;
    const previa = await this.prisma.anclaAuditoria.findFirst({ orderBy: { hastaSeq: 'desc' }, select: { hastaSeq: true } });
    if (previa && previa.hastaSeq >= ultimo.seq) return null;
    const politica = await this.prisma.politicaCriptografica.findFirstOrThrow({ orderBy: { version: 'desc' } });
    const f = await this.firma.firmarHash(politica.perfil, ultimo.hash);
    return this.prisma.anclaAuditoria.create({
      data: { hastaSeq: ultimo.seq, hash: ultimo.hash, firma: f.firmaBase64, certificadoPem: f.certificadoPem, certificadoSerie: f.certificadoSerie, perfil: f.perfil },
    });
  }

  /** Verifica todas las anclas: firma válida y el evento anclado conserva su hash. */
  async verificarAnclas(): Promise<{ total: number; validas: number; ultima: Date | null; problemas: string[] }> {
    const anclas = await this.prisma.anclaAuditoria.findMany({ orderBy: { hastaSeq: 'asc' } });
    const problemas: string[] = [];
    for (const a of anclas) {
      const pub = createPublicKey(new X509Certificate(a.certificadoPem).publicKey.export({ type: 'spki', format: 'pem' }));
      const ok = verificarFirma('sha256', Buffer.from(a.hash, 'hex'), pub, Buffer.from(a.firma, 'base64'));
      if (!ok) problemas.push(`Firma inválida en el ancla del evento ${a.hastaSeq}`);
      const ev = await this.prisma.auditEvent.findUnique({ where: { seq: a.hastaSeq }, select: { hash: true } });
      if (!ev || ev.hash !== a.hash) problemas.push(`El evento ${a.hastaSeq} ya no coincide con su ancla firmada`);
    }
    return { total: anclas.length, validas: anclas.length - problemas.length, ultima: anclas.at(-1)?.at ?? null, problemas };
  }
}
