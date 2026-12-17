// Tipos y etiquetas compartidas de expedientes (reflejan las respuestas del backend).

export type Estado =
  | 'BORRADOR'
  | 'RECIBIDO'
  | 'EN_VALIDACION'
  | 'PENDIENTE_DOCUMENTACION'
  | 'EN_REVISION'
  | 'PENDIENTE_APROBACION'
  | 'APROBADO'
  | 'RECHAZADO'
  | 'EN_GENERACION'
  | 'EMITIDO'
  | 'DISPONIBLE';

export type TipoExpediente = 'CERTIFICADO_PROVISIONAL' | 'TITULO_DEFINITIVO';

export interface Requisito {
  codigo: string;
  nombre: string;
  descripcion: string;
  obligatorio: boolean;
}

export interface Catalogo {
  tipos: { codigo: TipoExpediente; nombre: string; requisitos: Requisito[] }[];
  carreras: string[];
}

export interface ExpedienteFila {
  id: string;
  codigo: string;
  tipo: TipoExpediente;
  carrera: string;
  estado: Estado;
  enviadoAt: string | null;
  updatedAt: string;
  graduado: { fullName: string };
  _count: { documentos: number };
}

export interface Pagina<T> {
  total: number;
  page: number;
  pageSize: number;
  items: T[];
}

export interface DocumentoInfo {
  id: string;
  tipoDocumento: string;
  nombreOriginal: string;
  mimeType: string;
  tamano: number;
  paginas: number;
  version: number;
  estado: 'PENDIENTE' | 'ACEPTADO' | 'OBSERVADO';
  sha256: string;
  subidoAt: string;
  reemplazadoAt: string | null;
}

export interface Observacion {
  id: string;
  documentoId: string | null;
  texto: string;
  estado: 'ABIERTA' | 'RESPONDIDA' | 'RESUELTA';
  respuesta: string | null;
  respondidaAt: string | null;
  resueltaAt: string | null;
  createdAt: string;
  autor: { fullName: string };
}

export interface ResultadoRegla {
  regla: string;
  descripcion: string;
  ok: boolean;
  detalle: string;
}

export interface CertificadoInfo {
  id: string;
  version: number;
  codigoVerificacion: string;
  tipo: TipoExpediente;
  sha256: string;
  tamano: number;
  perfil: string;
  politicaVersion: number;
  algoritmoFirma: string;
  algoritmoHash: string;
  certificadoSerie: string;
  certificadoSujeto: string;
  selloTiempo: string;
  estado: 'VIGENTE' | 'SUSTITUIDO' | 'REVOCADO';
  emitidoAt: string;
}

export interface SolicitudCambio {
  id: string;
  tipo: 'CORRECCION' | 'REVOCACION';
  campo: 'NOMBRE' | 'CARRERA' | null;
  valorAnterior: string | null;
  valorPropuesto: string | null;
  motivo: string;
  estado: 'SOLICITADA' | 'REVISADA' | 'APROBADA' | 'RECHAZADA';
  notaRevision: string | null;
  motivoDecision: string | null;
  createdAt: string;
  decididaAt: string | null;
  solicitante: { id: string; fullName: string };
}

export interface ExpedienteDetalle {
  id: string;
  codigo: string;
  tipo: TipoExpediente;
  carrera: string;
  estado: Estado;
  enviadoAt: string | null;
  createdAt: string;
  graduado: { fullName: string; email: string };
  operador: { fullName: string } | null;
  documentos: DocumentoInfo[];
  historial: { desde: Estado | null; hacia: Estado; nota: string | null; at: string; actor: { fullName: string; role: string } | null }[];
  requisitos: Requisito[];
  observaciones: Observacion[];
  validacion: { at: string; aprobada: boolean; resultados: ResultadoRegla[] } | null;
  certificados: CertificadoInfo[];
  cambios: SolicitudCambio[];
  constancia: { id: string; codigoVerificacion: string; sha256: string; emitidaAt: string } | null;
  registroOficial: { estado: 'PENDIENTE' | 'CONFIRMADO'; numeroRegistro: string | null; remitidoAt: string; confirmadoAt: string | null } | null;
  aprobaciones: { decision: 'APROBADO' | 'DEVUELTO'; motivo: string | null; at: string; certificador: { fullName: string } }[];
}

export const TIPO_LABEL: Record<TipoExpediente, string> = {
  CERTIFICADO_PROVISIONAL: 'Certificado provisional',
  TITULO_DEFINITIVO: 'Título definitivo',
};

export const ESTADO_LABEL: Record<Estado, string> = {
  BORRADOR: 'Borrador',
  RECIBIDO: 'Recibido',
  EN_VALIDACION: 'En validación',
  PENDIENTE_DOCUMENTACION: 'Pendiente de documentación',
  EN_REVISION: 'En revisión',
  PENDIENTE_APROBACION: 'Pendiente de aprobación',
  APROBADO: 'Aprobado',
  RECHAZADO: 'Rechazado',
  EN_GENERACION: 'En generación',
  EMITIDO: 'Emitido',
  DISPONIBLE: 'Disponible para descarga',
};

/** Semáforo: rojo = requiere acción del graduado o rechazado; amarillo = en proceso; verde = listo. */
export type Luz = 'gris' | 'amarillo' | 'rojo' | 'verde';
export const ESTADO_LUZ: Record<Estado, Luz> = {
  BORRADOR: 'gris',
  RECIBIDO: 'amarillo',
  EN_VALIDACION: 'amarillo',
  PENDIENTE_DOCUMENTACION: 'rojo',
  EN_REVISION: 'amarillo',
  PENDIENTE_APROBACION: 'amarillo',
  APROBADO: 'verde',
  RECHAZADO: 'rojo',
  EN_GENERACION: 'verde',
  EMITIDO: 'verde',
  DISPONIBLE: 'verde',
};

/** Orden del flujo normal para la barra de progreso del semáforo. */
export const FLUJO: Estado[] = ['BORRADOR', 'RECIBIDO', 'EN_VALIDACION', 'EN_REVISION', 'PENDIENTE_APROBACION', 'APROBADO', 'EN_GENERACION', 'EMITIDO', 'DISPONIBLE'];

export const fmtFecha = (d: string | null) =>
  d ? new Date(d).toLocaleString('es-EC', { dateStyle: 'short', timeStyle: 'short' }) : '—';

export const fmtTamano = (b: number) => (b < 1024 * 1024 ? `${Math.round(b / 1024)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

export const OBS_LABEL: Record<Observacion['estado'], string> = { ABIERTA: 'Abierta', RESPONDIDA: 'Respondida', RESUELTA: 'Resuelta' };
