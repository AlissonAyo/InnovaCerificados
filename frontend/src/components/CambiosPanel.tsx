'use client';

import { FormEvent, useEffect, useState } from 'react';
import { apiGet, apiSend } from '@/lib/api';
import { Catalogo, ExpedienteDetalle, fmtFecha, SolicitudCambio } from '@/lib/expedientes';
import { Role } from '@/lib/session';
import { Modal } from './Modal';

const ESTADO: Record<SolicitudCambio['estado'], string> = {
  SOLICITADA: 'Solicitada (por revisar)',
  REVISADA: 'Revisada (por decidir)',
  APROBADA: 'Aprobada',
  RECHAZADA: 'Rechazada',
};

type Accion =
  | { tipo: 'solicitar'; modo: 'CORRECCION' | 'REVOCACION' }
  | { tipo: 'revisar'; sol: SolicitudCambio }
  | { tipo: 'decidir'; sol: SolicitudCambio };

/**
 * Correcciones (nueva versión) y revocaciones de un documento emitido.
 * Cada botón aparece solo para el rol y estado que el servidor permite; el servidor vuelve a comprobarlo.
 */
export function CambiosPanel({ exp, role, userId, onChanged }: { exp: ExpedienteDetalle; role: Role; userId: string; onChanged: () => void }) {
  const [accion, setAccion] = useState<Accion | null>(null);
  const [campo, setCampo] = useState<'NOMBRE' | 'CARRERA'>('NOMBRE');
  const [valor, setValor] = useState('');
  const [motivo, setMotivo] = useState('');
  const [aceptar, setAceptar] = useState(true);
  const [codigo, setCodigo] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [carreras, setCarreras] = useState<string[]>([]);

  useEffect(() => {
    apiGet<Catalogo>('/catalogo').then((c) => setCarreras(c.carreras)).catch(() => undefined);
  }, []);

  const vigente = exp.certificados.some((c) => c.estado === 'VIGENTE');
  const emitido = exp.estado === 'DISPONIBLE' || exp.estado === 'EMITIDO';
  const enCurso = exp.cambios.some((c) => c.estado === 'SOLICITADA' || c.estado === 'REVISADA');
  const puedeCorregir = vigente && emitido && !enCurso && (role === 'GRADUADO' || role === 'OPERADOR');
  const puedeRevocar = vigente && emitido && !enCurso && (role === 'OPERADOR' || role === 'CERTIFICADOR');

  function abrir(a: Accion) {
    setError('');
    setValor('');
    setMotivo('');
    setCodigo('');
    setAceptar(true);
    setCampo('NOMBRE');
    setAccion(a);
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!accion) return;
    setBusy(true);
    setError('');
    try {
      if (accion.tipo === 'solicitar') {
        await apiSend('POST', `/expedientes/${exp.id}/cambios`, accion.modo === 'CORRECCION'
          ? { tipo: 'CORRECCION', campo, valorPropuesto: valor.trim(), motivo: motivo.trim() }
          : { tipo: 'REVOCACION', motivo: motivo.trim() });
      } else if (accion.tipo === 'revisar') {
        await apiSend('POST', `/cambios/${accion.sol.id}/revisar`, { aceptar, nota: motivo.trim() });
      } else {
        await apiSend('POST', `/cambios/${accion.sol.id}/decidir`, { aprobar: aceptar, motivo: motivo.trim(), codigoMfa: codigo });
      }
      setAccion(null);
      onChanged();
    } catch (err) {
      setError((err as Error).message);
      setCodigo('');
    } finally {
      setBusy(false);
    }
  }

  const titulo =
    accion?.tipo === 'solicitar'
      ? accion.modo === 'CORRECCION' ? 'Solicitar corrección' : 'Proponer revocación'
      : accion?.tipo === 'revisar' ? 'Revisar solicitud' : 'Decidir solicitud';
  const minMotivo = accion?.tipo === 'revisar' ? 5 : 10;
  const listo =
    motivo.trim().length >= minMotivo &&
    (accion?.tipo !== 'solicitar' || accion.modo !== 'CORRECCION' || valor.trim().length >= 3) &&
    (accion?.tipo !== 'decidir' || codigo.length === 6);

  return (
    <div className="cert-card" data-tour="cambios">
      <div className="cert-head">
        <strong>Correcciones y revocación</strong>
        <span className="spacer" />
        {puedeCorregir && <button type="button" className="btn btn-secondary" onClick={() => abrir({ tipo: 'solicitar', modo: 'CORRECCION' })}>Solicitar corrección</button>}
        {puedeRevocar && <button type="button" className="btn btn-danger" onClick={() => abrir({ tipo: 'solicitar', modo: 'REVOCACION' })}>Proponer revocación</button>}
      </div>
      <p className="hint" style={{ marginTop: 0 }}>
        Una corrección emite una nueva versión firmada; la anterior queda «sustituida» y se conserva. Toda decisión la toma un certificador distinto, con MFA.
      </p>
      {exp.cambios.length === 0 ? (
        <p className="hint">Sin solicitudes.</p>
      ) : (
        <ul className="obs-list">
          {exp.cambios.map((c) => (
            <li key={c.id} className={`obs ${c.estado === 'APROBADA' ? 'obs-resuelta' : c.estado === 'RECHAZADA' ? '' : 'obs-respondida'}`}>
              <div>
                <span className="obs-estado">{c.tipo === 'CORRECCION' ? `Corrección de ${c.campo === 'NOMBRE' ? 'nombre' : 'carrera'}` : 'Revocación'} · {ESTADO[c.estado]}</span>{' '}
                <span className="muted">{c.solicitante.fullName} · {fmtFecha(c.createdAt)}</span>
              </div>
              {c.tipo === 'CORRECCION' && <div>«{c.valorAnterior}» → «{c.valorPropuesto}»</div>}
              <div>{c.motivo}</div>
              {c.notaRevision && <div className="obs-resp">Revisión: {c.notaRevision}</div>}
              {c.motivoDecision && <div className="obs-resp">Decisión: {c.motivoDecision}</div>}
              <div className="obs-actions">
                {role === 'OPERADOR' && c.estado === 'SOLICITADA' && (
                  <button type="button" className="btn btn-secondary" onClick={() => abrir({ tipo: 'revisar', sol: c })}>Revisar</button>
                )}
                {role === 'CERTIFICADOR' && c.estado === 'REVISADA' && c.solicitante.id !== userId && (
                  <button type="button" className="btn btn-primary" onClick={() => abrir({ tipo: 'decidir', sol: c })}>Decidir</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={accion !== null}
        title={titulo}
        onClose={() => setAccion(null)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setAccion(null)} disabled={busy}>Cancelar</button>
            <button type="submit" form="cambio-form" className="btn btn-primary" disabled={busy || !listo}>{busy ? 'Procesando…' : 'Confirmar'}</button>
          </>
        }
      >
        <form id="cambio-form" onSubmit={enviar}>
          {error && <div className="alert alert-error" role="alert">{error}</div>}
          {accion?.tipo === 'solicitar' && accion.modo === 'CORRECCION' && (
            <>
              <div className="field">
                <label htmlFor="campo">Dato a corregir</label>
                <select id="campo" value={campo} onChange={(e) => { setCampo(e.target.value as 'NOMBRE' | 'CARRERA'); setValor(''); }}>
                  <option value="NOMBRE">Nombre del titular</option>
                  <option value="CARRERA">Carrera</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="valor">Valor correcto</label>
                {campo === 'NOMBRE' ? (
                  <input id="valor" maxLength={150} value={valor} onChange={(e) => setValor(e.target.value)} placeholder={exp.graduado.fullName} />
                ) : (
                  <select id="valor" value={valor} onChange={(e) => setValor(e.target.value)}>
                    <option value="">Seleccione…</option>
                    {carreras.filter((c) => c !== exp.carrera).map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                )}
                <span className="hint">El operador lo verificará contra el registro académico y su documento de identidad.</span>
              </div>
            </>
          )}
          {accion?.tipo === 'solicitar' && accion.modo === 'REVOCACION' && (
            <div className="alert alert-warn">La revocación invalida el documento ante cualquier verificación. Requiere la aprobación de otro certificador con MFA.</div>
          )}
          {(accion?.tipo === 'revisar' || accion?.tipo === 'decidir') && (
            <div className="field">
              <label htmlFor="aceptar">{accion.tipo === 'revisar' ? 'Resultado de la revisión' : 'Decisión'}</label>
              <select id="aceptar" value={aceptar ? 'si' : 'no'} onChange={(e) => setAceptar(e.target.value === 'si')}>
                <option value="si">{accion.tipo === 'revisar' ? 'Correcto: pasar al certificador' : 'Aprobar'}</option>
                <option value="no">Rechazar</option>
              </select>
              <span className="hint">
                {accion.sol.tipo === 'CORRECCION' ? `«${accion.sol.valorAnterior}» → «${accion.sol.valorPropuesto}»` : 'Revocación del documento vigente'} · {accion.sol.motivo}
              </span>
            </div>
          )}
          <div className="field">
            <label htmlFor="motivo">{accion?.tipo === 'solicitar' ? 'Motivo' : accion?.tipo === 'revisar' ? 'Nota de revisión' : 'Motivo de la decisión'}</label>
            <textarea id="motivo" rows={3} maxLength={1000} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
            <span className="hint">Mínimo {minMotivo} caracteres.</span>
          </div>
          {accion?.tipo === 'decidir' && (
            <div className="field">
              <label htmlFor="mfa-cambio">Código MFA</label>
              <input id="mfa-cambio" className="code-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))} />
            </div>
          )}
        </form>
      </Modal>
    </div>
  );
}
