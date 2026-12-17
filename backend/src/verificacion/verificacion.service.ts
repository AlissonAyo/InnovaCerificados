import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient, RecursoDescarga } from '@prisma/client';
import { createHash, createHmac } from 'crypto';
import { AppConfig, APP_CONFIG } from '../config';
import { FIRMA_PROVIDER, FirmaProvider, ResultadoVerificacion } from '../cripto/firma.provider';

/** Resultados posibles, siempre en términos de evidencia (nunca «válido» por defecto). */
export type Resultado =
  | 'VALIDO'
  | 'ALTERADO'
  | 'SIN_FIRMA'
  | 'NO_ENCONTRADO'
  | 'NO_COINCIDE_REGISTRO'
  | 'QR_NO_CORRESPONDE'
  | 'REVOCADO'
  | 'SUSTITUIDO'
  | 'NO_VERIFICABLE'
  | 'REGISTRADO';

const TIPO: Record<string, string> = {
  CERTIFICADO_PROVISIONAL: 'Certificado provisional de graduación',
  TITULO_DEFINITIVO: 'Título de tercer nivel',
  CONSTANCIA: 'Constancia de recepción de solicitud',
};

interface Registro {
  recurso: RecursoDescarga;
  id: string;
  codigoVerificacion: string;
  sha256: string;
  estado: 'VIGENTE' | 'SUSTITUIDO' | 'REVOCADO';
  fecha: Date;
  tipo: string;
  titular: string;
  carrera: string | null;
  version: number | null;
}

/**
 * Verificador independiente y de SOLO LECTURA: usa su propia conexión con el rol `verificador_ro`
 * (solo SELECT de lo necesario + INSERT de la consulta). Muestra datos mínimos: tipo, titular,
 * carrera, fecha y estado; nunca expedientes, notas, cédula, correo ni el PDF.
 */
@Injectable()
export class VerificacionService implements OnModuleDestroy {
  private readonly db: PrismaClient;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(FIRMA_PROVIDER) private readonly firma: FirmaProvider,
  ) {
    this.db = new PrismaClient({ datasourceUrl: config.verifyDatabaseUrl });
  }

  async onModuleDestroy() {
    await this.db.$disconnect();
  }

  private async buscar(where: { codigoVerificacion: string } | { sha256: string }): Promise<Registro | null> {
    const exp = { select: { tipo: true, carrera: true, graduado: { select: { fullName: true } } } };
    const c = await this.db.certificado.findFirst({
      where,
      select: { id: true, codigoVerificacion: true, sha256: true, estado: true, emitidoAt: true, version: true, expediente: exp },
    });
    if (c) {
      return {
        recurso: 'CERTIFICADO', id: c.id, codigoVerificacion: c.codigoVerificacion, sha256: c.sha256, estado: c.estado, fecha: c.emitidoAt,
        tipo: TIPO[c.expediente.tipo], titular: c.expediente.graduado.fullName, carrera: c.expediente.carrera, version: c.version,
      };
    }
    const k = await this.db.constancia.findFirst({
      where,
      select: { id: true, codigoVerificacion: true, sha256: true, emitidaAt: true, expediente: exp },
    });
    if (!k) return null;
    return {
      recurso: 'CONSTANCIA', id: k.id, codigoVerificacion: k.codigoVerificacion, sha256: k.sha256, estado: 'VIGENTE', fecha: k.emitidaAt,
      tipo: TIPO.CONSTANCIA, titular: k.expediente.graduado.fullName, carrera: null, version: null,
    };
  }

  /** Para un documento sustituido: solo informa que existe una versión vigente y su fecha (sin su código). */
  private async versionVigente(r: Registro) {
    if (r.recurso !== 'CERTIFICADO' || r.estado !== 'SUSTITUIDO') return null;
    const actual = await this.db.certificado.findFirst({
      where: { expediente: { certificados: { some: { id: r.id } } }, estado: 'VIGENTE' },
      select: { version: true, emitidoAt: true },
    });
    return actual ? { version: actual.version, fecha: actual.emitidoAt } : null;
  }

  private publico(r: Registro) {
    return {
      tipo: r.tipo,
      titular: r.titular,
      carrera: r.carrera,
      fecha: r.fecha,
      estado: r.estado,
      version: r.version,
      codigoVerificacion: r.codigoVerificacion,
      sha256: r.sha256,
      aviso: r.recurso === 'CONSTANCIA' ? 'Esta constancia solo prueba la recepción de una solicitud; no acredita graduación ni título.' : null,
    };
  }

  /** Origen de la consulta sin guardar la IP: HMAC con clave del servidor, truncado. */
  private origen(ip: string | null) {
    if (!ip) return null;
    return createHmac('sha256', this.config.dataEncryptionKey).update(`verificacion:${ip}`).digest('hex').slice(0, 16);
  }

  private async registrar(resultado: Resultado, conArchivo: boolean, ip: string | null, codigo?: string, r?: Registro | null) {
    // createMany inserta sin RETURNING: el rol solo tiene INSERT (no puede leer el registro de consultas).
    await this.db.verificacionConsulta.createMany({
      data: [{ resultado, conArchivo, codigoConsultado: codigo ?? null, recurso: r?.recurso ?? null, recursoId: r?.id ?? null, origen: this.origen(ip) }],
    });
  }

  /**
   * Consulta por código (QR o digitado). Solo informa qué hay en el registro institucional:
   * el QR no prueba la autenticidad del documento que se tiene en la mano.
   */
  async consultarCodigo(codigo: string, ip: string | null) {
    const r = await this.buscar({ codigoVerificacion: codigo });
    const resultado: Resultado = !r ? 'NO_ENCONTRADO' : r.estado === 'VIGENTE' ? 'REGISTRADO' : r.estado;
    await this.registrar(resultado, false, ip, codigo, r);
    return {
      resultado,
      registro: r ? { ...this.publico(r), versionVigente: await this.versionVigente(r) } : null,
      aviso: 'El código o QR solo consulta el registro. Para comprobar que su documento es auténtico e íntegro, verifique el PDF que recibió.',
    };
  }

  /** Verificación completa del PDF presentado: firma, integridad, huella, registro y estado. */
  async verificarArchivo(pdf: Buffer, codigo: string | undefined, ip: string | null) {
    const sha256 = createHash('sha256').update(pdf).digest('hex');
    let firma: ResultadoVerificacion;
    try {
      firma = await this.firma.verificar(pdf);
    } catch {
      // Sin servicio criptográfico no se puede afirmar nada: nunca se declara válido.
      await this.registrar('NO_VERIFICABLE', true, ip, codigo);
      return { resultado: 'NO_VERIFICABLE' as Resultado, sha256, mensaje: 'Verificación temporalmente no disponible. Intente más tarde.' };
    }
    const porHash = await this.buscar({ sha256 });
    const porCodigo = codigo ? await this.buscar({ codigoVerificacion: codigo }) : null;
    const f = firma.firmas?.[0];
    const detalleFirma = f
      ? {
          firmante: f.certificadoSujeto ?? null,
          certificadoSerie: f.certificadoSerie ?? null,
          certificadoRevocado: f.certificadoRevocado ?? null,
          algoritmoHash: f.algoritmoHash ?? null,
          selloTiempo: f.selloTiempo?.fecha ?? null,
          integra: f.intacta ?? false,
          coberturaCompleta: f.cobertura === 'ENTIRE_FILE',
        }
      : null;

    let resultado: Resultado;
    let mensaje: string;
    if (!firma.firmado) {
      resultado = 'SIN_FIRMA';
      mensaje = firma.motivo ?? 'El documento no tiene firma electrónica: no es un documento emitido por el sistema.';
    } else if (!firma.valido) {
      resultado = 'ALTERADO';
      mensaje = 'La firma no es válida o el documento fue modificado después de firmarse.';
    } else if (codigo && porCodigo && porCodigo.sha256 !== sha256) {
      resultado = 'QR_NO_CORRESPONDE';
      mensaje = 'El código/QR pertenece a otro documento del registro: este PDF no es el documento al que apunta el QR.';
    } else if (codigo && !porCodigo) {
      resultado = 'QR_NO_CORRESPONDE';
      mensaje = 'El código/QR no existe en el registro institucional.';
    } else if (!porHash) {
      resultado = 'NO_COINCIDE_REGISTRO';
      mensaje = 'La firma es válida, pero el documento no coincide con ningún registro institucional.';
    } else if (porHash.estado === 'REVOCADO') {
      resultado = 'REVOCADO';
      mensaje = 'El documento es auténtico, pero fue REVOCADO por la institución: no tiene validez.';
    } else if (porHash.estado === 'SUSTITUIDO') {
      resultado = 'SUSTITUIDO';
      mensaje = 'El documento es auténtico, pero fue SUSTITUIDO por una versión posterior: solicite al titular la versión vigente.';
    } else {
      resultado = 'VALIDO';
      mensaje = 'Documento auténtico, íntegro, coincidente con el registro institucional y vigente.';
    }
    await this.registrar(resultado, true, ip, codigo, porHash ?? porCodigo);
    return {
      resultado,
      mensaje,
      sha256,
      registro: porHash && ['VALIDO', 'REVOCADO', 'SUSTITUIDO'].includes(resultado)
        ? { ...this.publico(porHash), versionVigente: await this.versionVigente(porHash) }
        : null,
      firma: detalleFirma,
    };
  }
}
