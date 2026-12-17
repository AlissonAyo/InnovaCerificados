import { ConflictException } from '@nestjs/common';
import { EstadoExpediente, Prisma } from '@prisma/client';

/**
 * Máquina de estados del expediente (servidor). Cualquier transición fuera de esta tabla se rechaza.
 * Las transiciones de módulos posteriores (aprobación, emisión) se añaden aquí al implementarlos.
 */
export const TRANSICIONES: Partial<Record<EstadoExpediente, EstadoExpediente[]>> = {
  BORRADOR: ['RECIBIDO'],
  RECIBIDO: ['EN_VALIDACION'],
  EN_VALIDACION: ['EN_REVISION'],
  EN_REVISION: ['PENDIENTE_DOCUMENTACION', 'PENDIENTE_APROBACION'],
  PENDIENTE_DOCUMENTACION: ['EN_REVISION'],
  // Según el flujo aprobado: aprobar, o registrar el motivo y devolver para subsanación.
  PENDIENTE_APROBACION: ['APROBADO', 'PENDIENTE_DOCUMENTACION'],
  APROBADO: ['EN_GENERACION'],
  EN_GENERACION: ['EMITIDO'],
  // Provisional: inmediato. Título definitivo: solo tras confirmar el registro oficial.
  EMITIDO: ['DISPONIBLE', 'EN_GENERACION'],
  // Corrección aprobada: se genera una nueva versión (la anterior queda sustituida).
  DISPONIBLE: ['EN_GENERACION'],
};

export function puedeTransicionar(desde: EstadoExpediente, hacia: EstadoExpediente) {
  return TRANSICIONES[desde]?.includes(hacia) ?? false;
}

/**
 * Cambia el estado de forma atómica: solo si el expediente sigue en `desde`
 * (evita carreras entre dos usuarios) y deja constancia en el historial del semáforo.
 */
export async function transicionar(
  tx: Prisma.TransactionClient,
  expedienteId: string,
  desde: EstadoExpediente,
  hacia: EstadoExpediente,
  actorId: string | null,
  nota: string,
  extra: Prisma.ExpedienteUncheckedUpdateManyInput = {},
) {
  if (!puedeTransicionar(desde, hacia)) {
    throw new ConflictException(`Transición no permitida: ${desde} → ${hacia}`);
  }
  const r = await tx.expediente.updateMany({ where: { id: expedienteId, estado: desde }, data: { ...extra, estado: hacia } });
  if (r.count !== 1) throw new ConflictException('El expediente cambió de estado. Actualice la página.');
  await tx.expedienteHistorial.create({ data: { expedienteId, desde, hacia, actorId, nota } });
}
