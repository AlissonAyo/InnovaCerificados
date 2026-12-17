import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { AppConfig, APP_CONFIG } from '../config';
import { FIRMA_PROVIDER, FirmaProvider, PerfilNoOperativoError } from '../cripto/firma.provider';
import { FileVaultService } from '../documentos/file-vault.service';
import { transicionar } from '../expedientes/estado';
import { PrismaService } from '../prisma/prisma.service';
import { EntregaService } from '../entrega/entrega.service';
import { nuevoCodigoVerificacion } from './codigo';
import { generarCertificadoPdf } from './generador-pdf';
import { canonico, enmascararCedula, fechaEcuador, hashCanonico, leerQr, PERFIL_SELLO_QR, textoQr } from './sello-qr';

export { nuevoCodigoVerificacion };

const MAX_INTENTOS = 5;

/**
 * Emisión: generar PDF (con QR) → comprobar perfil criptográfico → firmar en el HSM (PAdES + sello de tiempo)
 * → verificar la firma recién hecha → calcular SHA-256 del archivo final → guardar cifrado → registrar evidencias.
 * Se ejecuta desde una cola persistente con reintentos; un trabajo por aprobación (idempotencia).
 */
@Injectable()
export class EmisionService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Emision');
  private timer: NodeJS.Timeout | null = null;
  private ocupado = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly vault: FileVaultService,
    @Inject(FIRMA_PROVIDER) private readonly firma: FirmaProvider,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly entrega: EntregaService,
  ) {}

  onModuleInit() {
    if (this.config.emisionWorker) this.timer = setInterval(() => void this.procesarPendientes(), 3000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Encola la emisión dentro de la misma transacción de la aprobación. */
  async encolar(tx: Prisma.TransactionClient, expedienteId: string, aprobacionId: string) {
    await tx.trabajoEmision.create({ data: { expedienteId, aprobacionId } });
  }

  /** Procesa los trabajos disponibles uno a uno. Devuelve cuántos procesó. */
  async procesarPendientes(): Promise<number> {
    return this.procesarCola();
  }

  /** Procesa solo el trabajo de un expediente (p. ej., reintento puntual). */
  async procesarExpediente(expedienteId: string): Promise<number> {
    return this.procesarCola(expedienteId);
  }

  private async procesarCola(expedienteId?: string): Promise<number> {
    if (this.ocupado) return 0;
    this.ocupado = true;
    let n = 0;
    try {
      for (;;) {
        const trabajo = await this.tomarTrabajo(expedienteId);
        if (!trabajo) break;
        await this.procesar(trabajo.id, trabajo.expedienteId, trabajo.intentos);
        n++;
      }
    } finally {
      this.ocupado = false;
    }
    return n;
  }

  /**
   * Toma un trabajo con bloqueo (SKIP LOCKED) para que dos procesos no emitan lo mismo.
   * Recupera también trabajos huérfanos: EN_PROCESO sin avance por más de 5 minutos (caída del proceso).
   * La hora se compara con el reloj de la aplicación, que es el mismo que fija `disponibleAt`.
   */
  private async tomarTrabajo(expedienteId?: string) {
    const ahora = new Date();
    const huerfano = new Date(ahora.getTime() - 5 * 60 * 1000);
    return this.prisma.$transaction(async (tx) => {
      const filtro = expedienteId ? Prisma.sql`AND "expedienteId" = ${expedienteId}::uuid` : Prisma.empty;
      const rows = await tx.$queryRaw<{ id: string; expedienteId: string; intentos: number }[]>`
        SELECT id, "expedienteId", intentos FROM "TrabajoEmision"
        WHERE ((estado = 'PENDIENTE' AND "disponibleAt" <= ${ahora}) OR (estado = 'EN_PROCESO' AND "updatedAt" < ${huerfano}))
        ${filtro}
        ORDER BY "createdAt" LIMIT 1 FOR UPDATE SKIP LOCKED`;
      if (!rows[0]) return null;
      await tx.trabajoEmision.update({ where: { id: rows[0].id }, data: { estado: 'EN_PROCESO', intentos: { increment: 1 } } });
      return { ...rows[0], intentos: rows[0].intentos + 1 };
    });
  }

  private async procesar(trabajoId: string, expedienteId: string, intento: number) {
    try {
      const exp = await this.prisma.expediente.findUniqueOrThrow({ where: { id: expedienteId }, include: { graduado: true } });
      if (exp.estado === 'APROBADO') {
        await this.prisma.$transaction((tx) => transicionar(tx, expedienteId, 'APROBADO', 'EN_GENERACION', null, 'Generación del certificado iniciada'));
      } else if (exp.estado !== 'EN_GENERACION') {
        throw new Error(`Estado inesperado para emitir: ${exp.estado}`);
      }

      // ¿Perfil aprobado y clave operativa? Si no, se suspende sin volver a un perfil anterior (fail-closed).
      const politica = await this.prisma.politicaCriptografica.findFirstOrThrow({ orderBy: { version: 'desc' } });
      const estado = await this.firma.estadoPerfil(politica.perfil);
      if (!estado.operativo) throw new PerfilNoOperativoError(estado.motivo);

      const registro = await this.prisma.registroAcademico.findUnique({
        where: { userId_carrera: { userId: exp.graduadoId, carrera: exp.carrera } },
      });
      const version = (await this.prisma.certificado.count({ where: { expedienteId } })) + 1;
      const codigoVerificacion = nuevoCodigoVerificacion();
      const urlVerificacion = `${this.config.publicVerifyBase}/verificar/${codigoVerificacion}`;
      const emitidoAt = new Date();
      // QR sellado: datos legibles + sello ECDSA del HSM sobre ellos (un QR fabricado no lo tiene).
      const datosQr = { codigo: codigoVerificacion, nombre: exp.graduado.fullName, cedula: enmascararCedula(exp.graduado.cedula ?? 'No registrada'), fecha: fechaEcuador(emitidoAt) };
      const selloQr = await this.firma.firmarHash(PERFIL_SELLO_QR, hashCanonico(datosQr));
      const qrTexto = textoQr(datosQr, urlVerificacion, selloQr.firmaBase64);
      const pdf = await generarCertificadoPdf({
        tipo: exp.tipo,
        nombre: exp.graduado.fullName,
        cedulaQr: datosQr.cedula,
        carrera: exp.carrera,
        fechaActa: registro?.fechaActa ?? null,
        codigoExpediente: exp.codigo,
        codigoVerificacion,
        urlVerificacion,
        emitidoAt,
        qrTexto,
        qrSello: leerQr(qrTexto)!.sello,
      });

      const firmado = await this.firma.firmar(politica.perfil, pdf, 'Emisión de certificado académico', 'Secretaría Académica (laboratorio)');
      const sha256 = createHash('sha256').update(firmado.pdf).digest('hex');
      if (sha256 !== firmado.sha256) throw new Error('El hash del archivo firmado no coincide con el informado por el servicio');

      // Comprobación posterior a la firma: nunca se registra un documento cuya firma no valide.
      const v = await this.firma.verificar(firmado.pdf);
      const f = v.firmas?.[0];
      if (!v.valido || !f?.selloTiempo) throw new Error('La firma recién generada no superó la verificación');

      // Repositorio WORM: el PDF firmado no se puede borrar ni sobrescribir durante la retención.
      const storageKey = await this.vault.put(firmado.pdf, 'emitidos');
      await this.prisma.$transaction(async (tx) => {
        // Nueva versión por corrección: la anterior queda SUSTITUIDA (se conserva, no se borra).
        await tx.certificado.updateMany({ where: { expedienteId, estado: 'VIGENTE' }, data: { estado: 'SUSTITUIDO' } });
        const cert = await tx.certificado.create({
          data: {
            expedienteId,
            codigoVerificacion,
            version,
            tipo: exp.tipo,
            sha256,
            tamano: firmado.pdf.length,
            storageKey,
            perfil: firmado.perfil,
            politicaVersion: politica.version,
            algoritmoFirma: firmado.algoritmo,
            algoritmoHash: firmado.hash,
            certificadoSerie: firmado.certificado.serie,
            certificadoHuella: firmado.certificado.huellaSha256,
            certificadoSujeto: firmado.certificado.sujeto,
            selloTiempo: new Date(f.selloTiempo!.fecha),
            emitidoAt,
            qrDatos: canonico(datosQr),
            qrSello: leerQr(qrTexto)!.sello,
            qrCertificadoPem: selloQr.certificadoPem,
          },
        });
        await transicionar(tx, expedienteId, 'EN_GENERACION', 'EMITIDO', null, `Certificado firmado (${firmado.perfil}) y registrado`);
        // Entrega: provisional disponible; título definitivo bloqueado hasta el registro oficial.
        await this.entrega.alEmitir(tx, expedienteId);
        await tx.trabajoEmision.update({ where: { id: trabajoId }, data: { estado: 'COMPLETADO', ultimoError: null } });
        await this.audit.record(
          { action: 'CERTIFICADO_EMITIDO', entityType: 'Certificado', entityId: cert.id, details: { expedienteId, sha256, perfil: firmado.perfil, politicaVersion: politica.version, certificadoSerie: firmado.certificado.serie } },
          tx,
        );
      });
    } catch (e) {
      const msg = (e as Error).message ?? String(e);
      if (e instanceof PerfilNoOperativoError) {
        // Política fail-closed: no se firma con un perfil no aprobado ni se cambia de perfil automáticamente.
        await this.prisma.trabajoEmision.update({ where: { id: trabajoId }, data: { estado: 'SUSPENDIDO', ultimoError: msg } });
        await this.audit.record({ action: 'EMISION_SUSPENDIDA', entityType: 'Expediente', entityId: expedienteId, details: { motivo: msg } });
        this.log.warn(`Emisión suspendida (${expedienteId}): ${msg}`);
        return;
      }
      const agotado = intento >= MAX_INTENTOS;
      await this.prisma.trabajoEmision.update({
        where: { id: trabajoId },
        data: {
          estado: agotado ? 'FALLIDO' : 'PENDIENTE',
          ultimoError: msg.slice(0, 500),
          disponibleAt: new Date(Date.now() + 2 ** intento * 5000),
        },
      });
      await this.audit.record({ action: agotado ? 'EMISION_FALLIDA' : 'EMISION_REINTENTO', entityType: 'Expediente', entityId: expedienteId, details: { intento, error: msg.slice(0, 200) } });
      this.log.error(`Emisión ${agotado ? 'fallida' : 'reintentará'} (${expedienteId}): ${msg}`);
    }
  }

  /** Reanuda los trabajos suspendidos después de activar una política operativa (lo ejecuta TI). */
  async reanudarSuspendidos() {
    const r = await this.prisma.trabajoEmision.updateMany({ where: { estado: 'SUSPENDIDO' }, data: { estado: 'PENDIENTE', disponibleAt: new Date() } });
    return r.count;
  }
}
