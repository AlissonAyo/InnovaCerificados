import { Estado, ESTADO_LABEL, ESTADO_LUZ, ExpedienteDetalle, FLUJO, fmtFecha } from '@/lib/expedientes';

export function EstadoBadge({ estado }: { estado: Estado }) {
  return (
    <span className={`luz luz-${ESTADO_LUZ[estado]}`}>
      <i aria-hidden="true" /> {ESTADO_LABEL[estado]}
    </span>
  );
}

/** Semáforo inteligente: etapa actual, avance del flujo e historial con fechas y responsables. */
export function Semaforo({ exp }: { exp: ExpedienteDetalle }) {
  const actual = FLUJO.indexOf(exp.estado);
  const desvio = actual === -1; // PENDIENTE_DOCUMENTACION o RECHAZADO
  return (
    <div className="semaforo" data-tour="semaforo">
      <div className="semaforo-actual">
        <span className={`semaforo-luz luz-${ESTADO_LUZ[exp.estado]}`} aria-hidden="true" />
        <div>
          <div className="label">Estado actual</div>
          <strong>{ESTADO_LABEL[exp.estado]}</strong>
          {exp.estado === 'PENDIENTE_DOCUMENTACION' && <p className="hint">Debe corregir o subir documentos para continuar.</p>}
        </div>
      </div>
      {!desvio && (
        <ol className="semaforo-pasos" aria-label="Etapas del trámite">
          {FLUJO.map((e, i) => (
            <li key={e} className={i < actual ? 'hecho' : i === actual ? 'actual' : ''} aria-current={i === actual ? 'step' : undefined}>
              {ESTADO_LABEL[e]}
            </li>
          ))}
        </ol>
      )}
      <h3 className="semaforo-sub">Historial</h3>
      <ul className="timeline">
        {[...exp.historial].reverse().map((h, i) => (
          <li key={i}>
            <span className={`dot luz-${ESTADO_LUZ[h.hacia]}`} aria-hidden="true" />
            <div>
              <strong>{ESTADO_LABEL[h.hacia]}</strong> <span className="muted">· {fmtFecha(h.at)}</span>
              {h.nota && <div>{h.nota}</div>}
              {h.actor && <div className="muted">{h.actor.fullName}</div>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
