import { Prisma } from '@prisma/client';
import { SessionContext } from '../common/security/decorators';
import { ESTADOS_CERTIFICADOR } from './catalogo';

/**
 * Alcance de datos por rol (mínimo privilegio), aplicado en todas las consultas:
 * - Graduado: solo sus expedientes.
 * - Operador: solo los expedientes que tiene asignados.
 * - Certificador: solo los que llegaron a la etapa de aprobación.
 * Un expediente fuera del alcance se responde como inexistente (404).
 */
export function alcanceExpedientes(s: SessionContext): Prisma.ExpedienteWhereInput {
  switch (s.role) {
    case 'GRADUADO':
      return { graduadoId: s.userId };
    case 'OPERADOR':
      return { operadorId: s.userId };
    case 'CERTIFICADOR':
      return { estado: { in: ESTADOS_CERTIFICADOR } };
    default:
      return { id: '00000000-0000-0000-0000-000000000000' };
  }
}
