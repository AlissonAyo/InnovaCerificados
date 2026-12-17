import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { SessionContext } from '../common/security/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { transicionar } from './estado';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import { ValidacionService } from './validacion.service';

type Tx = Prisma.TransactionClient;

/**
 * Revisión del operador y subsanación del graduado.
 * Cada acción comprueba en servidor: rol (en el controlador), pertenencia (operador asignado
 * o graduado dueño) y estado del expediente.
 */
@Injectable()
export class RevisionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly validacion: ValidacionService,
    private readonly notif: NotificacionesService,
  ) {}

  // ---------- Operador ----------

  private async exp(tx: Tx, id: string) {
    return tx.expediente.findUniqueOrThrow({ where: { id }, select: { codigo: true, graduadoId: true, operadorId: true } });
  }

  private async expedienteDelOperador(tx: Tx, s: SessionContext, expedienteId: string) {
    const exp = await tx.expediente.findFirst({ where: { id: expedienteId, operadorId: s.userId } });
    if (!exp) throw new NotFoundException('Expediente no encontrado');
    if (exp.estado !== 'EN_REVISION') throw new ConflictException('El expediente no está en revisión');
    return exp;
  }

  private async documentoDelOperador(tx: Tx, s: SessionContext, documentoId: string) {
    const doc = await tx.documento.findFirst({ where: { id: documentoId, reemplazadoAt: null, expediente: { operadorId: s.userId } } });
    if (!doc) throw new NotFoundException('Documento no encontrado');
    await this.expedienteDelOperador(tx, s, doc.expedienteId);
    return doc;
  }

  aceptarDocumento(s: SessionContext, documentoId: string, ip: string | null) {
    return this.prisma.$transaction(async (tx) => {
      const doc = await this.documentoDelOperador(tx, s, documentoId);
      await tx.documento.update({ where: { id: doc.id }, data: { estado: 'ACEPTADO' } });
      // Aceptar el documento resuelve sus observaciones, incluidas las hechas sobre versiones anteriores.
      await tx.observacion.updateMany({
        where: {
          estado: { not: 'RESUELTA' },
          documento: { expedienteId: doc.expedienteId, tipoDocumento: doc.tipoDocumento },
        },
        data: { estado: 'RESUELTA', resueltaAt: new Date() },
      });
      await this.audit.record({ actorId: s.userId, action: 'DOCUMENTO_ACEPTADO', entityType: 'Documento', entityId: doc.id, ip, details: { expedienteId: doc.expedienteId } }, tx);
      return { ok: true };
    });
  }

  observarDocumento(s: SessionContext, documentoId: string, texto: string, ip: string | null) {
    return this.prisma.$transaction(async (tx) => {
      const doc = await this.documentoDelOperador(tx, s, documentoId);
      await tx.documento.update({ where: { id: doc.id }, data: { estado: 'OBSERVADO' } });
      const obs = await tx.observacion.create({ data: { expedienteId: doc.expedienteId, documentoId: doc.id, autorId: s.userId, texto } });
      await this.audit.record({ actorId: s.userId, action: 'DOCUMENTO_OBSERVADO', entityType: 'Documento', entityId: doc.id, ip, details: { observacionId: obs.id } }, tx);
      return obs;
    });
  }

  observarExpediente(s: SessionContext, expedienteId: string, texto: string, ip: string | null) {
    return this.prisma.$transaction(async (tx) => {
      await this.expedienteDelOperador(tx, s, expedienteId);
      const obs = await tx.observacion.create({ data: { expedienteId, autorId: s.userId, texto } });
      await this.audit.record({ actorId: s.userId, action: 'OBSERVACION_REGISTRADA', entityType: 'Expediente', entityId: expedienteId, ip, details: { observacionId: obs.id } }, tx);
      return obs;
    });
  }

  resolverObservacion(s: SessionContext, observacionId: string, ip: string | null) {
    return this.prisma.$transaction(async (tx) => {
      const obs = await tx.observacion.findFirst({ where: { id: observacionId, expediente: { operadorId: s.userId } } });
      if (!obs) throw new NotFoundException('Observación no encontrada');
      await this.expedienteDelOperador(tx, s, obs.expedienteId);
      if (obs.estado === 'RESUELTA') return obs;
      if (obs.documentoId) throw new ConflictException('Las observaciones de un documento se resuelven al aceptarlo');
      const r = await tx.observacion.update({ where: { id: obs.id }, data: { estado: 'RESUELTA', resueltaAt: new Date() } });
      await this.audit.record({ actorId: s.userId, action: 'OBSERVACION_RESUELTA', entityType: 'Observacion', entityId: obs.id, ip }, tx);
      return r;
    });
  }

  /** Devuelve el expediente al graduado para que corrija. Requiere al menos una observación abierta. */
  solicitarCorrecciones(s: SessionContext, expedienteId: string, ip: string | null) {
    return this.prisma.$transaction(async (tx) => {
      await this.expedienteDelOperador(tx, s, expedienteId);
      const abiertas = await tx.observacion.count({ where: { expedienteId, estado: 'ABIERTA' } });
      if (abiertas === 0) throw new BadRequestException('Registre al menos una observación antes de solicitar correcciones');
      await transicionar(tx, expedienteId, 'EN_REVISION', 'PENDIENTE_DOCUMENTACION', s.userId, `Se solicitaron correcciones (${abiertas} observación(es))`);
      await this.audit.record({ actorId: s.userId, action: 'CORRECCIONES_SOLICITADAS', entityType: 'Expediente', entityId: expedienteId, ip, details: { abiertas } }, tx);
      const e = await this.exp(tx, expedienteId);
      await this.notif.notificar(tx, [e.graduadoId], {
        tipo: 'CORRECCIONES', titulo: 'Se requieren correcciones en su solicitud', mensaje: 'Revise las observaciones y vuelva a enviar su solicitud.', expedienteId, codigo: e.codigo,
      });
      return { ok: true };
    });
  }

  /**
   * Pasa el expediente al certificador. Exige documentos vigentes aceptados y ninguna observación pendiente.
   * La validación académica se vuelve a ejecutar y queda adjunta: el certificador no podrá aprobar
   * si alguna regla falla (módulo de aprobación).
   */
  enviarAprobacion(s: SessionContext, expedienteId: string, ip: string | null) {
    return this.prisma.$transaction(async (tx) => {
      await this.expedienteDelOperador(tx, s, expedienteId);
      const docs = await tx.documento.findMany({ where: { expedienteId, reemplazadoAt: null }, select: { estado: true } });
      if (docs.length === 0 || docs.some((d) => d.estado !== 'ACEPTADO')) {
        throw new BadRequestException('Todos los documentos vigentes deben estar aceptados');
      }
      const pendientes = await tx.observacion.count({ where: { expedienteId, estado: { not: 'RESUELTA' } } });
      if (pendientes > 0) throw new BadRequestException('Hay observaciones sin resolver');
      const v = await this.validacion.ejecutar(tx, expedienteId);
      await transicionar(
        tx, expedienteId, 'EN_REVISION', 'PENDIENTE_APROBACION', s.userId,
        v.aprobada ? 'Revisión completada; requisitos académicos cumplidos' : 'Revisión completada con requisitos académicos incumplidos',
      );
      await this.audit.record({ actorId: s.userId, action: 'ENVIADO_A_APROBACION', entityType: 'Expediente', entityId: expedienteId, ip, details: { validacionAprobada: v.aprobada } }, tx);
      const e = await this.exp(tx, expedienteId);
      await this.notif.notificarRol(tx, 'CERTIFICADOR', {
        tipo: 'POR_APROBAR', titulo: 'Expediente pendiente de aprobación', mensaje: `El expediente ${e.codigo} espera su decisión.`, expedienteId, codigo: e.codigo,
      });
      await this.notif.notificar(tx, [e.graduadoId], {
        tipo: 'EN_APROBACION', titulo: 'Su solicitud pasó a aprobación', mensaje: 'La revisión documental terminó; falta la aprobación del certificador.', expedienteId, codigo: e.codigo, correo: false,
      });
      return { ok: true, validacion: v };
    });
  }

  // ---------- Graduado ----------

  responderObservacion(s: SessionContext, observacionId: string, respuesta: string, ip: string | null) {
    return this.prisma.$transaction(async (tx) => {
      const obs = await tx.observacion.findFirst({ where: { id: observacionId, expediente: { graduadoId: s.userId } }, include: { expediente: true } });
      if (!obs) throw new NotFoundException('Observación no encontrada');
      if (obs.expediente.estado !== 'PENDIENTE_DOCUMENTACION') throw new ConflictException('Solo puede responder cuando se le solicitan correcciones');
      if (obs.estado === 'RESUELTA') throw new ConflictException('La observación ya está resuelta');
      const r = await tx.observacion.update({ where: { id: obs.id }, data: { estado: 'RESPONDIDA', respuesta, respondidaAt: new Date() } });
      await this.audit.record({ actorId: s.userId, action: 'OBSERVACION_RESPONDIDA', entityType: 'Observacion', entityId: obs.id, ip }, tx);
      return r;
    });
  }

  /** El graduado devuelve el expediente a revisión tras atender todas las observaciones. */
  reenviar(s: SessionContext, expedienteId: string, ip: string | null) {
    return this.prisma.$transaction(async (tx) => {
      const exp = await tx.expediente.findFirst({ where: { id: expedienteId, graduadoId: s.userId } });
      if (!exp) throw new NotFoundException('Expediente no encontrado');
      const sinAtender = await tx.observacion.count({ where: { expedienteId, estado: 'ABIERTA' } });
      if (sinAtender > 0) throw new BadRequestException(`Tiene ${sinAtender} observación(es) sin atender`);
      await transicionar(tx, expedienteId, 'PENDIENTE_DOCUMENTACION', 'EN_REVISION', s.userId, 'Correcciones enviadas por el graduado');
      const v = await this.validacion.ejecutar(tx, expedienteId);
      await this.audit.record({ actorId: s.userId, action: 'CORRECCIONES_ENVIADAS', entityType: 'Expediente', entityId: expedienteId, ip, details: { validacionAprobada: v.aprobada } }, tx);
      await this.notif.notificar(tx, [exp.operadorId], {
        tipo: 'CORREGIDO', titulo: 'El graduado envió correcciones', mensaje: `Revise nuevamente el expediente ${exp.codigo}.`, expedienteId, codigo: exp.codigo,
      });
      return { ok: true };
    });
  }
}
