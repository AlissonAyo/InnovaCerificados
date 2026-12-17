import { ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { EmisionService } from '../emision/emision.service';
import { SessionContext } from '../common/security/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import { transicionar } from './estado';
import { ValidacionService } from './validacion.service';

type Tx = Prisma.TransactionClient;

/**
 * Decisión del certificador sobre la emisión.
 * Segregación de funciones (en servidor): quien aprueba no puede haber sido graduado, operador
 * ni haber intervenido antes en el expediente. Cada decisión exige un código MFA nuevo.
 */
@Injectable()
export class AprobacionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly validacion: ValidacionService,
    private readonly emision: EmisionService,
    private readonly notif: NotificacionesService,
  ) {}

  private async verificarSegregacion(tx: Tx, s: SessionContext, expedienteId: string) {
    const exp = await tx.expediente.findUnique({ where: { id: expedienteId } });
    if (!exp) throw new NotFoundException('Expediente no encontrado');
    if (exp.estado !== 'PENDIENTE_APROBACION') throw new ConflictException('El expediente no está pendiente de aprobación');
    const intervino =
      exp.graduadoId === s.userId ||
      exp.operadorId === s.userId ||
      // Cualquier paso del flujo hecho por esta persona, salvo sus propias decisiones de certificador
      // (una devolución previa no le impide decidir cuando el expediente vuelve corregido).
      (await tx.expedienteHistorial.count({
        where: { expedienteId, actorId: s.userId, OR: [{ desde: null }, { desde: { not: 'PENDIENTE_APROBACION' } }] },
      })) > 0 ||
      (await tx.documento.count({ where: { expedienteId, subidoPorId: s.userId } })) > 0;
    if (intervino) {
      throw new ForbiddenException('Segregación de funciones: no puede decidir sobre un expediente en el que intervino');
    }
    return exp;
  }

  async aprobar(s: SessionContext, expedienteId: string, codigoMfa: string, ip: string | null) {
    // Comprobaciones previas sin consumir el código MFA.
    await this.prisma.$transaction((tx) => this.verificarSegregacion(tx, s, expedienteId));
    const mfaStep = await this.auth.verificarMfaOperacion(s.userId, codigoMfa, ip);
    return this.prisma.$transaction(async (tx) => {
      await this.verificarSegregacion(tx, s, expedienteId);
      // La validación se repite en el momento de decidir: el registro académico pudo cambiar.
      const v = await this.validacion.ejecutar(tx, expedienteId);
      if (!v.aprobada) {
        const fallas = v.resultados.filter((r) => !r.ok).map((r) => r.descripcion).join(', ');
        throw new UnprocessableEntityException(`No se puede aprobar: requisitos incumplidos (${fallas})`);
      }
      const validacionRow = await tx.validacionEjecucion.findFirstOrThrow({ where: { expedienteId }, orderBy: { at: 'desc' } });
      const ap = await tx.aprobacion.create({
        data: { expedienteId, certificadorId: s.userId, decision: 'APROBADO', validacionId: validacionRow.id, mfaStep },
      });
      await transicionar(tx, expedienteId, 'PENDIENTE_APROBACION', 'APROBADO', s.userId, 'Emisión aprobada por el certificador (MFA verificado)');
      // La emisión queda encolada en la misma transacción: si la aprobación se confirma, el trabajo existe.
      await this.emision.encolar(tx, expedienteId, ap.id);
      const e = await tx.expediente.findUniqueOrThrow({ where: { id: expedienteId } });
      await this.notif.notificar(tx, [e.graduadoId], {
        tipo: 'APROBADO', titulo: 'Su solicitud fue aprobada', mensaje: 'Su certificado se está generando y firmando electrónicamente.', expedienteId, codigo: e.codigo, correo: false,
      });
      await this.audit.record(
        { actorId: s.userId, action: 'EMISION_APROBADA', entityType: 'Expediente', entityId: expedienteId, ip, details: { aprobacionId: ap.id, validacionId: validacionRow.id } },
        tx,
      );
      return { ok: true, aprobacionId: ap.id };
    });
  }

  /** Registra el motivo, lo deja como observación para el graduado y devuelve el expediente a subsanación. */
  async devolver(s: SessionContext, expedienteId: string, motivo: string, codigoMfa: string, ip: string | null) {
    await this.prisma.$transaction((tx) => this.verificarSegregacion(tx, s, expedienteId));
    const mfaStep = await this.auth.verificarMfaOperacion(s.userId, codigoMfa, ip);
    return this.prisma.$transaction(async (tx) => {
      await this.verificarSegregacion(tx, s, expedienteId);
      const v = await this.validacion.ejecutar(tx, expedienteId);
      const validacionRow = await tx.validacionEjecucion.findFirstOrThrow({ where: { expedienteId }, orderBy: { at: 'desc' } });
      const ap = await tx.aprobacion.create({
        data: { expedienteId, certificadorId: s.userId, decision: 'DEVUELTO', motivo, validacionId: validacionRow.id, mfaStep },
      });
      await tx.observacion.create({ data: { expedienteId, autorId: s.userId, texto: `Devuelto por el certificador: ${motivo}` } });
      await transicionar(tx, expedienteId, 'PENDIENTE_APROBACION', 'PENDIENTE_DOCUMENTACION', s.userId, `Devuelto por el certificador: ${motivo}`);
      const e = await tx.expediente.findUniqueOrThrow({ where: { id: expedienteId } });
      await this.notif.notificar(tx, [e.graduadoId, e.operadorId], {
        tipo: 'DEVUELTO', titulo: 'Solicitud devuelta para subsanación', mensaje: 'El certificador registró un motivo; revise las observaciones.', expedienteId, codigo: e.codigo,
      });
      await this.audit.record(
        { actorId: s.userId, action: 'EMISION_DEVUELTA', entityType: 'Expediente', entityId: expedienteId, ip, details: { aprobacionId: ap.id, validacionAprobada: v.aprobada } },
        tx,
      );
      return { ok: true, aprobacionId: ap.id };
    });
  }
}
