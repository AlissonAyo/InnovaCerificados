import { EstadoExpediente, TipoExpediente } from '@prisma/client';

// Configuración institucional (versión inicial en código; datos sintéticos de laboratorio).
// Por la Ley de Optimización de Trámites, al graduado solo se le piden documentos que la
// universidad no posee: créditos, notas y malla se validan contra los registros institucionales.

export interface RequisitoDocumento {
  codigo: string;
  nombre: string;
  descripcion: string;
  obligatorio: boolean;
}

const CEDULA: RequisitoDocumento = {
  codigo: 'CEDULA',
  nombre: 'Documento de identidad',
  descripcion: 'Cédula o pasaporte vigente, anverso y reverso.',
  obligatorio: true,
};
const IDIOMA_EXTERNO: RequisitoDocumento = {
  codigo: 'IDIOMA_EXTERNO',
  nombre: 'Suficiencia de idioma externa',
  descripcion: 'Solo si acreditó el idioma fuera de la universidad.',
  obligatorio: false,
};

export const REQUISITOS: Record<TipoExpediente, RequisitoDocumento[]> = {
  CERTIFICADO_PROVISIONAL: [CEDULA, IDIOMA_EXTERNO],
  TITULO_DEFINITIVO: [CEDULA, IDIOMA_EXTERNO],
};

export const TIPO_LABEL: Record<TipoExpediente, string> = {
  CERTIFICADO_PROVISIONAL: 'Certificado provisional de graduación',
  TITULO_DEFINITIVO: 'Título definitivo',
};

export const CARRERAS = [
  'Ingeniería de Software',
  'Ingeniería en Tecnologías de la Información',
  'Ingeniería Civil',
  'Ingeniería Mecatrónica',
  'Administración de Empresas',
  'Contabilidad y Auditoría',
] as const;

/** Estados en los que el graduado puede subir o reemplazar documentos. */
export const ESTADOS_EDITABLES: EstadoExpediente[] = ['BORRADOR', 'PENDIENTE_DOCUMENTACION'];

/** Estados en los que el trámite sigue abierto (control de duplicados). */
export const ESTADOS_ABIERTOS: EstadoExpediente[] = [
  'BORRADOR',
  'RECIBIDO',
  'EN_VALIDACION',
  'PENDIENTE_DOCUMENTACION',
  'EN_REVISION',
  'PENDIENTE_APROBACION',
  'APROBADO',
  'EN_GENERACION',
  'EMITIDO',
];

/** Estados visibles para el certificador (a partir de la aprobación). */
export const ESTADOS_CERTIFICADOR: EstadoExpediente[] = [
  'PENDIENTE_APROBACION',
  'APROBADO',
  'RECHAZADO',
  'EN_GENERACION',
  'EMITIDO',
  'DISPONIBLE',
];
