import { Injectable } from '@nestjs/common';
import { Prisma, TipoExpediente } from '@prisma/client';

export interface ResultadoRegla {
  regla: string;
  descripcion: string;
  ok: boolean;
  detalle: string;
}

interface Contexto {
  tipo: TipoExpediente;
  registro: {
    creditosAprobados: number;
    creditosRequeridos: number;
    practicasCompletas: boolean;
    vinculacionCompleta: boolean;
    idiomaInterno: boolean;
    sinObligaciones: boolean;
    fechaActa: Date | null;
  } | null;
  /** Estado del documento externo de idioma vigente, si existe. */
  idiomaExterno: 'PENDIENTE' | 'ACEPTADO' | 'OBSERVADO' | null;
}

/** Reglas académicas evaluadas contra el registro institucional (función pura, fácil de probar). */
export function evaluarReglas(c: Contexto): ResultadoRegla[] {
  const r = c.registro;
  if (!r) {
    return [{ regla: 'REGISTRO', descripcion: 'Registro académico en la carrera', ok: false, detalle: 'No existe registro académico del graduado en la carrera solicitada' }];
  }
  const reglas: ResultadoRegla[] = [
    { regla: 'REGISTRO', descripcion: 'Registro académico en la carrera', ok: true, detalle: 'Graduado registrado en la carrera' },
    {
      regla: 'CREDITOS',
      descripcion: 'Créditos de la malla aprobados',
      ok: r.creditosAprobados >= r.creditosRequeridos,
      detalle: `${r.creditosAprobados} de ${r.creditosRequeridos} créditos`,
    },
    { regla: 'PRACTICAS', descripcion: 'Prácticas preprofesionales', ok: r.practicasCompletas, detalle: r.practicasCompletas ? 'Completas' : 'Incompletas' },
    { regla: 'VINCULACION', descripcion: 'Vinculación con la sociedad', ok: r.vinculacionCompleta, detalle: r.vinculacionCompleta ? 'Completa' : 'Incompleta' },
    {
      regla: 'IDIOMA',
      descripcion: 'Suficiencia de idioma',
      ok: r.idiomaInterno || c.idiomaExterno === 'ACEPTADO',
      detalle: r.idiomaInterno
        ? 'Acreditada en la universidad'
        : c.idiomaExterno === 'ACEPTADO'
          ? 'Certificado externo aceptado por el operador'
          : c.idiomaExterno
            ? 'Certificado externo pendiente de revisión'
            : 'Falta el certificado externo de idioma',
    },
    { regla: 'OBLIGACIONES', descripcion: 'Sin obligaciones pendientes', ok: r.sinObligaciones, detalle: r.sinObligaciones ? 'Sin pendientes' : 'Tiene obligaciones pendientes con la universidad' },
  ];
  if (c.tipo === 'TITULO_DEFINITIVO') {
    reglas.push({ regla: 'ACTA', descripcion: 'Acta de grado registrada', ok: r.fechaActa !== null, detalle: r.fechaActa ? `Acta del ${r.fechaActa.toISOString().slice(0, 10)}` : 'Sin acta de grado' });
  }
  return reglas;
}

/** Validación automática contra el registro académico; cada ejecución queda guardada. */
@Injectable()
export class ValidacionService {
  async ejecutar(tx: Prisma.TransactionClient, expedienteId: string) {
    const exp = await tx.expediente.findUniqueOrThrow({
      where: { id: expedienteId },
      include: { documentos: { where: { reemplazadoAt: null, tipoDocumento: 'IDIOMA_EXTERNO' }, select: { estado: true } } },
    });
    const registro = await tx.registroAcademico.findUnique({ where: { userId_carrera: { userId: exp.graduadoId, carrera: exp.carrera } } });
    const resultados = evaluarReglas({ tipo: exp.tipo, registro, idiomaExterno: exp.documentos[0]?.estado ?? null });
    const aprobada = resultados.every((r) => r.ok);
    await tx.validacionEjecucion.create({ data: { expedienteId, aprobada, resultados: resultados as unknown as Prisma.InputJsonValue } });
    return { aprobada, resultados };
  }
}
