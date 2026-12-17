import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CampoCorreccion, Prisma, TipoCambio } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { SessionContext } from '../common/security/decorators';
import { EmisionService } from '../emision/emision.service';
import { CARRERAS } from '../expedientes/catalogo';
import { transicionar } from '../expedientes/estado';
import { ValidacionService } from '../expedientes/validacion.service';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import { PrismaService } from '../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

export interface NuevaSolicitud {
  tipo: TipoCambio;
  campo?: CampoCorreccion;
  valorPropuesto?: string;
  motivo: string;
}

/**
 * Corrección (nueva versión que sustituye a la anterior) y revocación de documentos emitidos.
 * Doble control en servidor: el operador revisa, el certificador decide con MFA, y quien decide
 * no puede ser quien solicitó ni quien revisó. Nada se borra: queda el historial completo.
 */
@Injectable()
export class CambiosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly validacion: ValidacionService,
    private readonly emision: EmisionService,
    private readonly notif: NotificacionesService,
  ) {}

  /** Solicitar un cambio. Graduado: solo corrección de su expediente. Operador: asignado. Certificador: solo revocación. */
  async solicitar(s: SessionContext, expedienteId: string, dto: NuevaSolicitud, ip: string | null) {
    return this.prisma.$transaction(async (tx) => {
      const exp = await tx.expediente.findUnique({ where: { id: expedienteId }, include: { graduado: { select: { fullName: true } } } });
      const propio =
        exp &&
        ((s.role === 'GRADUADO' && exp.graduadoId === s.userId) ||
          (s.role === 'OPERADOR' && exp.operadorId === s.userId) ||
          s.role === 'CERTIFICADOR');
      if (!exp || !propio) throw new NotFoundException('Expediente no encontrado');
      if (s.role === 'GRADUADO' && dto.tipo !== 'CORRECCION') throw new ForbiddenException('El graduado solo puede solicitar correcciones');
      if (s.role === 'CERTIFICADOR' && dto.tipo !== 'REVOCACION') throw new ForbiddenException('El certificador solo puede proponer revocaciones');
      const vigente = await tx.certificado.findFirst({ where: { expedienteId, estado: 'VIGENTE' } });
      if (!vigente || !['EMITIDO', 'DISPONIBLE'].includes(exp.estado)) throw new ConflictException('No hay un documento emitido vigente sobre el cual aplicar cambios');
      if (await tx.solicitudCambio.count({ where: { expedienteId, estado: { in: ['SOLICITADA', 'REVISADA'] } } })) {
        throw new ConflictException('Ya hay una solicitud de cambio en curso para este expediente');
      }

      let valorAnterior: string | null = null;
      let valorPropuesto: string | null = null;
      if (dto.tipo === 'CORRECCION') {
        if (!dto.campo || !dto.valorPropuesto) throw new BadRequestException('Indique el dato a corregir y el valor correcto');
        valorAnterior = dto.campo === 'NOMBRE' ? exp.graduado.fullName : exp.carrera;
        valorPropuesto = dto.valorPropuesto.trim();
        if (valorPropuesto === valorAnterior) throw new BadRequestException('El valor propuesto es igual al actual');
        if (dto.campo === 'CARRERA' && !(CARRERAS as readonly string[]).includes(valorPropuesto)) throw new BadRequestException('Carrera no válida');
      }
      // Si lo inicia el personal, esa persona actúa como revisor (falta solo la decisión del certificador).
      const porPersonal = s.role !== 'GRADUADO';
      const sol = await tx.solicitudCambio.create({
        data: {
          expedienteId, tipo: dto.tipo, campo: dto.tipo === 'CORRECCION' ? dto.campo : null, valorAnterior, valorPropuesto, motivo: dto.motivo,
          solicitanteId: s.userId,
          ...(porPersonal ? { estado: 'REVISADA', revisorId: s.userId, revisadaAt: new Date(), notaRevision: 'Iniciada por el personal académico' } : {}),
        },
      });
      await this.audit.record({ actorId: s.userId, action: `CAMBIO_SOLICITADO_${dto.tipo}`, entityType: 'SolicitudCambio', entityId: sol.id, ip, details: { expedienteId, campo: sol.campo } }, tx);
      if (porPersonal) await this.avisarCertificadores(tx, exp.codigo, expedienteId, dto.tipo);
      else await this.notif.notificar(tx, [exp.operadorId], { tipo: 'CAMBIO', titulo: 'Solicitud de corrección por revisar', mensaje: `El graduado solicitó corregir ${sol.campo === 'NOMBRE' ? 'su nombre' : 'la carrera'} en ${exp.codigo}.`, expedienteId, codigo: exp.codigo });
      return sol;
    });
  }

  /** El operador asignado revisa la corrección pedida por el graduado contra la fuente institucional. */
  async revisar(s: SessionContext, id: string, aceptar: boolean, nota: string, ip: string | null) {
    return this.prisma.$transaction(async (tx) => {
      const sol = await tx.solicitudCambio.findFirst({ where: { id, expediente: { operadorId: s.userId } }, include: { expediente: true } });
      if (!sol) throw new NotFoundException('Solicitud no encontrada');
      if (sol.estado !== 'SOLICITADA') throw new ConflictException('La solicitud ya fue revisada');
      const r = await tx.solicitudCambio.updateMany({
        where: { id, estado: 'SOLICITADA' },
        data: { estado: aceptar ? 'REVISADA' : 'RECHAZADA', revisorId: s.userId, revisadaAt: new Date(), notaRevision: nota },
      });
      if (r.count !== 1) throw new ConflictException('La solicitud cambió de estado');
      await this.audit.record({ actorId: s.userId, action: aceptar ? 'CAMBIO_REVISADO' : 'CAMBIO_RECHAZADO', entityType: 'SolicitudCambio', entityId: id, ip }, tx);
      if (aceptar) await this.avisarCertificadores(tx, sol.expediente.codigo, sol.expedienteId, sol.tipo);
      else await this.notif.notificar(tx, [sol.expediente.graduadoId], { tipo: 'CAMBIO_RECHAZADO', titulo: 'Solicitud de corrección rechazada', mensaje: nota, expedienteId: sol.expedienteId, codigo: sol.expediente.codigo });
      return { ok: true };
    });
  }

  /** Decisión del certificador (MFA). Corrección: nueva versión. Revocación: el documento deja de ser válido. */
  async decidir(s: SessionContext, id: string, aprobar: boolean, motivo: string, codigoMfa: string, ip: string | null) {
    const previa = await this.prisma.solicitudCambio.findUnique({ where: { id }, include: { expediente: true } });
    if (!previa) throw new NotFoundException('Solicitud no encontrada');
    if (previa.estado !== 'REVISADA') throw new ConflictException('La solicitud no está lista para decidir');
    if ([previa.solicitanteId, previa.revisorId, previa.expediente.graduadoId, previa.expediente.operadorId].includes(s.userId)) {
      throw new ForbiddenException('Segregación de funciones: quien solicita o revisa un cambio no puede decidirlo');
    }
    const mfaStep = await this.auth.verificarMfaOperacion(s.userId, codigoMfa, ip);
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.solicitudCambio.updateMany({
        where: { id, estado: 'REVISADA' },
        data: { estado: aprobar ? 'APROBADA' : 'RECHAZADA', certificadorId: s.userId, decididaAt: new Date(), motivoDecision: motivo },
      });
      if (r.count !== 1) throw new ConflictException('La solicitud cambió de estado');
      const exp = previa.expediente;
      if (aprobar && previa.tipo === 'CORRECCION') await this.aplicarCorreccion(tx, previa.id, exp.id, previa.campo!, previa.valorPropuesto!, s.userId);
      if (aprobar && previa.tipo === 'REVOCACION') {
        const v = await tx.certificado.updateMany({ where: { expedienteId: exp.id, estado: 'VIGENTE' }, data: { estado: 'REVOCADO' } });
        if (v.count === 0) throw new ConflictException('No hay un documento vigente que revocar');
      }
      await this.audit.record(
        { actorId: s.userId, action: aprobar ? `CAMBIO_APROBADO_${previa.tipo}` : 'CAMBIO_RECHAZADO', entityType: 'SolicitudCambio', entityId: id, ip, details: { expedienteId: exp.id, mfaStep: mfaStep.toString() } },
        tx,
      );
      const titulo = !aprobar
        ? 'Solicitud de cambio rechazada'
        : previa.tipo === 'CORRECCION' ? 'Corrección aprobada: se emitirá una nueva versión' : 'Su documento fue revocado';
      await this.notif.notificar(tx, [exp.graduadoId], { tipo: `CAMBIO_${aprobar ? 'APROBADO' : 'RECHAZADO'}`, titulo, mensaje: motivo, expedienteId: exp.id, codigo: exp.codigo });
      return { ok: true };
    });
  }

  /** Aplica el dato corregido (verificado contra el registro académico) y encola la nueva versión. */
  private async aplicarCorreccion(tx: Tx, solicitudId: string, expedienteId: string, campo: CampoCorreccion, valor: string, actorId: string) {
    const exp = await tx.expediente.findUniqueOrThrow({ where: { id: expedienteId } });
    if (campo === 'NOMBRE') {
      await tx.user.update({ where: { id: exp.graduadoId }, data: { fullName: valor } });
    } else {
      const reg = await tx.registroAcademico.findUnique({ where: { userId_carrera: { userId: exp.graduadoId, carrera: valor } } });
      if (!reg) throw new UnprocessableEntityException('La carrera propuesta no consta en el registro académico del graduado');
      await tx.expediente.update({ where: { id: expedienteId }, data: { carrera: valor } });
      const v = await this.validacion.ejecutar(tx, expedienteId);
      if (!v.aprobada) throw new UnprocessableEntityException('Con la carrera corregida no se cumplen los requisitos académicos');
    }
    await transicionar(tx, expedienteId, exp.estado, 'EN_GENERACION', actorId, `Corrección aprobada (${campo === 'NOMBRE' ? 'nombre' : 'carrera'}): se emite una nueva versión`);
    // Idempotencia: la propia solicitud es la clave del trabajo de emisión.
    await this.emision.encolar(tx, expedienteId, solicitudId);
  }

  private async avisarCertificadores(tx: Tx, codigo: string, expedienteId: string, tipo: TipoCambio) {
    await this.notif.notificarRol(tx, 'CERTIFICADOR', {
      tipo: 'CAMBIO_POR_DECIDIR', titulo: tipo === 'CORRECCION' ? 'Corrección por aprobar' : 'Revocación por aprobar', mensaje: `Decida la solicitud del expediente ${codigo}.`, expedienteId, codigo,
    });
  }

  /** Bandeja: el operador ve las de sus expedientes por revisar; el certificador, las listas para decidir. */
  async pendientes(s: SessionContext) {
    const where: Prisma.SolicitudCambioWhereInput =
      s.role === 'OPERADOR' ? { estado: 'SOLICITADA', expediente: { operadorId: s.userId } } : { estado: 'REVISADA' };
    return this.prisma.solicitudCambio.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      select: {
        id: true, tipo: true, campo: true, valorAnterior: true, valorPropuesto: true, motivo: true, estado: true, notaRevision: true, createdAt: true,
        solicitanteId: true, revisorId: true,
        expediente: { select: { id: true, codigo: true, carrera: true, graduado: { select: { fullName: true } } } },
        solicitante: { select: { fullName: true, role: true } },
      },
    });
  }
}
