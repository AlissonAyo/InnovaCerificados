import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { AppConfig, APP_CONFIG } from '../config';

/**
 * Puerto criptográfico: la lógica académica solo usa esta interfaz. El proveedor concreto
 * (servicio de laboratorio con SoftHSM, HSM de producción o un futuro perfil poscuántico)
 * se cambia sin tocar emisión ni verificación.
 */
export interface EstadoPerfil {
  codigo: string;
  operativo: boolean;
  motivo: string;
}

export interface ResultadoFirma {
  pdf: Buffer;
  sha256: string;
  perfil: string;
  algoritmo: string;
  hash: string;
  certificado: { sujeto: string; serie: string; huellaSha256: string };
}

export interface ResultadoVerificacion {
  firmado: boolean;
  valido?: boolean;
  motivo?: string;
  firmas?: {
    campo: string;
    valida: boolean;
    intacta?: boolean;
    confiable?: boolean;
    cobertura?: string | null;
    modificacionesPosteriores?: boolean;
    certificadoSerie?: string;
    certificadoSujeto?: string;
    certificadoRevocado?: boolean;
    algoritmoHash?: string;
    selloTiempo?: { valido: boolean; confiable: boolean; fecha: string } | null;
    motivo?: string;
  }[];
}

export interface FirmaHash {
  firmaBase64: string;
  certificadoPem: string;
  certificadoSerie: string;
  perfil: string;
}

export interface FirmaProvider {
  estadoPerfil(codigo: string): Promise<EstadoPerfil>;
  firmar(perfil: string, pdf: Buffer, razon: string, ubicacion: string): Promise<ResultadoFirma>;
  verificar(pdf: Buffer): Promise<ResultadoVerificacion>;
  /** Firma un SHA-256 con la clave del perfil (anclas de auditoría). */
  firmarHash(perfil: string, hashHex: string): Promise<FirmaHash>;
}

export const FIRMA_PROVIDER = Symbol('FIRMA_PROVIDER');

/** Error de política: el perfil no está aprobado/operativo. La emisión se suspende (fail-closed). */
export class PerfilNoOperativoError extends Error {}

/** Adaptador HTTP del servicio criptográfico (Zona 5 del diagrama de red). */
@Injectable()
export class CryptoServiceProvider implements FirmaProvider {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown, timeoutMs = 60_000): Promise<{ status: number; json: T }> {
    let res: Response;
    try {
      res = await fetch(`${this.config.cryptoServiceUrl}${path}`, {
        method,
        headers: { 'X-Servicio-Token': this.config.cryptoServiceToken, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new ServiceUnavailableException('Servicio criptográfico no disponible');
    }
    const json = (await res.json().catch(() => ({}))) as T;
    return { status: res.status, json };
  }

  async estadoPerfil(codigo: string): Promise<EstadoPerfil> {
    const { status, json } = await this.call<{ perfiles: EstadoPerfil[] }>('GET', '/salud', undefined, 10_000);
    if (status !== 200) throw new ServiceUnavailableException('Servicio criptográfico no disponible');
    return json.perfiles.find((p) => p.codigo === codigo) ?? { codigo, operativo: false, motivo: 'Perfil desconocido para el servicio criptográfico' };
  }

  async firmar(perfil: string, pdf: Buffer, razon: string, ubicacion: string): Promise<ResultadoFirma> {
    const { status, json } = await this.call<ResultadoFirma & { pdfBase64: string; error?: string }>('POST', '/firmar', {
      perfil,
      pdfBase64: pdf.toString('base64'),
      razon,
      ubicacion,
    });
    if (status === 409) throw new PerfilNoOperativoError(json.error ?? 'Perfil no operativo');
    if (status !== 200) throw new ServiceUnavailableException(`Error del servicio criptográfico (${status})`);
    const { pdfBase64, ...rest } = json;
    return { ...rest, pdf: Buffer.from(pdfBase64, 'base64') };
  }

  async firmarHash(perfil: string, hashHex: string): Promise<FirmaHash> {
    const { status, json } = await this.call<FirmaHash & { error?: string }>('POST', '/firmar-hash', { perfil, hashHex }, 15_000);
    if (status === 409) throw new PerfilNoOperativoError(json.error ?? 'Perfil no operativo');
    if (status !== 200) throw new ServiceUnavailableException(`Error del servicio criptográfico (${status})`);
    return json;
  }

  /** Operaciones de TI (comandos): no las usa la aplicación web. */
  async operacion<T>(path: string, body: unknown, timeoutMs = 120_000): Promise<{ status: number; json: T }> {
    return this.call<T>('POST', path, body, timeoutMs);
  }

  async salud<T>(): Promise<T> {
    const { status, json } = await this.call<T>('GET', '/salud', undefined, 10_000);
    if (status !== 200) throw new ServiceUnavailableException('Servicio criptográfico no disponible');
    return json;
  }

  async verificar(pdf: Buffer): Promise<ResultadoVerificacion> {
    const { status, json } = await this.call<ResultadoVerificacion>('POST', '/verificar', { pdfBase64: pdf.toString('base64') });
    if (status !== 200) throw new ServiceUnavailableException('Verificación temporalmente no disponible');
    return json;
  }
}
