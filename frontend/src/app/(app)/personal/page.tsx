'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Modal } from '@/components/Modal';
import { HelpButton } from '@/components/tour/HelpButton';
import { apiGet, apiSend } from '@/lib/api';
import { fmtFecha } from '@/lib/expedientes';
import { useSession } from '@/lib/session';

type RolPersonal = 'OPERADOR' | 'CERTIFICADOR';
type EstadoPersona = 'ACTIVO' | 'SIN_MFA' | 'INVITADO' | 'BAJA';

interface Persona {
  id: string;
  email: string;
  fullName: string;
  role: RolPersonal;
  estado: EstadoPersona;
  createdAt: string;
}

interface Movimiento {
  id: string;
  tipo: 'ALTA' | 'BAJA';
  role: RolPersonal;
  email: string;
  fullName: string;
  motivo: string;
  estado: 'PENDIENTE_APROBACION' | 'APLICADO' | 'RECHAZADO';
  motivoRechazo: string | null;
  createdAt: string;
  decididoAt: string | null;
  solicitante: { id: string; fullName: string };
  aprobador: { fullName: string } | null;
}

const ROL: Record<RolPersonal, string> = { OPERADOR: 'Operador', CERTIFICADOR: 'Certificador' };
const ESTADO: Record<EstadoPersona, [string, string]> = {
  ACTIVO: ['Activo', 'luz-verde'],
  SIN_MFA: ['Falta enrolar MFA', 'luz-amarillo'],
  INVITADO: ['Invitado (sin contraseña)', 'luz-amarillo'],
  BAJA: ['Dado de baja', 'luz-gris'],
};
const MOV: Record<Movimiento['estado'], [string, string]> = {
  PENDIENTE_APROBACION: ['Espera a otro certificador', 'luz-amarillo'],
  APLICADO: ['Aplicado', 'luz-verde'],
  RECHAZADO: ['Rechazado', 'luz-rojo'],
};

const TOUR = [
  { target: 'invitar', title: 'Invitar personal', body: 'El invitado recibe un enlace de un solo uso (24 h) y crea su propia contraseña y su MFA. Nadie más la conoce.', action: 'Pulse «Invitar».' },
  { target: 'tabla-personal', title: 'Personal', body: 'Operadores y certificadores con su estado. La baja cierra todas las sesiones de la persona al instante.' },
  { target: 'tabla-movimientos', title: 'Doble control', body: 'Las altas y bajas de CERTIFICADOR quedan pendientes hasta que otro certificador distinto las apruebe con MFA.' },
];

type Dialogo =
  | { tipo: 'invitar' }
  | { tipo: 'baja'; persona: Persona }
  | { tipo: 'decidir'; mov: Movimiento; aprobar: boolean };

export default function PersonalPage() {
  const { me } = useSession();
  const [personal, setPersonal] = useState<Persona[] | null>(null);
  const [movimientos, setMovimientos] = useState<Movimiento[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dialogo, setDialogo] = useState<Dialogo | null>(null);
  const [email, setEmail] = useState('');
  const [nombre, setNombre] = useState('');
  const [rol, setRol] = useState<RolPersonal>('OPERADOR');
  const [motivo, setMotivo] = useState('');
  const [codigo, setCodigo] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await apiGet<{ personal: Persona[]; movimientos: Movimiento[] }>('/personal');
      setPersonal(r.personal);
      setMovimientos(r.movimientos);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function abrir(d: Dialogo) {
    setEmail('');
    setNombre('');
    setRol('OPERADOR');
    setMotivo('');
    setCodigo('');
    setError('');
    setDialogo(d);
  }

  async function confirmar(e: FormEvent) {
    e.preventDefault();
    if (!dialogo) return;
    setBusy(true);
    setError('');
    try {
      let r: { estado: string };
      if (dialogo.tipo === 'invitar') {
        r = await apiSend('POST', '/personal/invitaciones', { email, fullName: nombre, role: rol, motivo, codigoMfa: codigo });
        setNotice(r.estado === 'APLICADO' ? `Invitación enviada a ${email}.` : `Alta de certificador registrada: debe aprobarla otro certificador.`);
      } else if (dialogo.tipo === 'baja') {
        r = await apiSend('POST', `/personal/${dialogo.persona.id}/baja`, { motivo, codigoMfa: codigo });
        setNotice(r.estado === 'APLICADO' ? `${dialogo.persona.fullName} fue dado de baja y sus sesiones se cerraron.` : 'Baja de certificador registrada: debe aprobarla otro certificador.');
      } else {
        r = await apiSend('POST', `/personal/movimientos/${dialogo.mov.id}/decidir`, { aprobar: dialogo.aprobar, motivoRechazo: dialogo.aprobar ? undefined : motivo, codigoMfa: codigo });
        setNotice(r.estado === 'APLICADO' ? 'Movimiento aprobado y aplicado.' : 'Movimiento rechazado.');
      }
      setDialogo(null);
      await load();
    } catch (err) {
      setError((err as Error).message);
      setCodigo('');
    } finally {
      setBusy(false);
    }
  }

  if (me?.role !== 'CERTIFICADOR') return <div className="alert alert-error">Esta sección es solo para el certificador.</div>;

  const titulo =
    dialogo?.tipo === 'invitar' ? 'Invitar personal'
      : dialogo?.tipo === 'baja' ? `Dar de baja · ${dialogo.persona.fullName}`
        : dialogo ? `${dialogo.aprobar ? 'Aprobar' : 'Rechazar'} ${dialogo.mov.tipo === 'ALTA' ? 'alta' : 'baja'} · ${dialogo.mov.fullName}` : '';
  const pideMotivo = dialogo?.tipo !== 'decidir' || !dialogo.aprobar;
  const valido =
    codigo.length === 6 &&
    (!pideMotivo || motivo.trim().length >= 10) &&
    (dialogo?.tipo !== 'invitar' || (email.includes('@') && nombre.trim().length >= 3));

  return (
    <>
      <div className="page-head">
        <div>
          <h1 style={{ fontSize: 20 }}>Personal</h1>
          <p>Altas y bajas de operadores y certificadores, con MFA y doble control</p>
        </div>
        <span className="spacer" />
        <HelpButton steps={TOUR} />
        <button type="button" className="btn btn-primary" data-tour="invitar" onClick={() => abrir({ tipo: 'invitar' })}>Invitar</button>
      </div>
      {error && !dialogo && <div className="alert alert-error" role="alert">{error}</div>}
      {notice && <div className="alert alert-info" role="status">{notice}</div>}

      <div className="card">
        <div className="table-wrap" data-tour="tabla-personal">
          <table>
            <thead>
              <tr><th>Nombre</th><th>Rol</th><th>Estado</th><th>Alta</th><th></th></tr>
            </thead>
            <tbody>
              {personal === null && <tr><td colSpan={5}>Cargando…</td></tr>}
              {personal?.map((p) => (
                <tr key={p.id}>
                  <td><strong>{p.fullName}</strong><div className="hint">{p.email}</div></td>
                  <td>{ROL[p.role]}</td>
                  <td><span className={`luz ${ESTADO[p.estado][1]}`}>{ESTADO[p.estado][0]}</span></td>
                  <td>{fmtFecha(p.createdAt)}</td>
                  <td className="actions">
                    {p.estado !== 'BAJA' && p.id !== me.id && (
                      <button type="button" className="btn btn-secondary" onClick={() => abrir({ tipo: 'baja', persona: p })}>Dar de baja</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="section-head" style={{ padding: '12px 16px' }}><h3>Movimientos</h3></div>
        <div className="table-wrap" data-tour="tabla-movimientos">
          <table>
            <thead>
              <tr><th>Movimiento</th><th>Persona</th><th>Solicitó</th><th>Estado</th><th></th></tr>
            </thead>
            <tbody>
              {movimientos.length === 0 && <tr><td colSpan={5} className="empty">Sin movimientos.</td></tr>}
              {movimientos.map((m) => {
                const puedeDecidir = m.estado === 'PENDIENTE_APROBACION' && m.solicitante.id !== me.id;
                return (
                  <tr key={m.id}>
                    <td><strong>{m.tipo === 'ALTA' ? 'Alta' : 'Baja'} de {ROL[m.role].toLowerCase()}</strong><div className="hint">{m.motivo}</div></td>
                    <td>{m.fullName}<div className="hint">{m.email}</div></td>
                    <td>{m.solicitante.fullName}<div className="hint">{fmtFecha(m.createdAt)}</div></td>
                    <td>
                      <span className={`luz ${MOV[m.estado][1]}`}>{MOV[m.estado][0]}</span>
                      {m.aprobador && <div className="hint">Decidió: {m.aprobador.fullName}</div>}
                      {m.motivoRechazo && <div className="hint">{m.motivoRechazo}</div>}
                    </td>
                    <td className="actions">
                      {puedeDecidir && (
                        <>
                          <button type="button" className="btn btn-secondary" onClick={() => abrir({ tipo: 'decidir', mov: m, aprobar: false })}>Rechazar</button>
                          <button type="button" className="btn btn-primary" onClick={() => abrir({ tipo: 'decidir', mov: m, aprobar: true })}>Aprobar</button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={dialogo !== null}
        title={titulo}
        onClose={() => setDialogo(null)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setDialogo(null)} disabled={busy}>Cancelar</button>
            <button type="submit" form="personal-form" className={`btn ${dialogo?.tipo === 'baja' || (dialogo?.tipo === 'decidir' && !dialogo.aprobar) ? 'btn-danger' : 'btn-primary'}`} disabled={busy || !valido}>
              {busy ? 'Verificando…' : 'Confirmar'}
            </button>
          </>
        }
      >
        <form id="personal-form" onSubmit={confirmar}>
          {error && <div className="alert alert-error" role="alert">{error}</div>}
          {dialogo?.tipo === 'invitar' && (
            <>
              <div className="field">
                <label htmlFor="p-email">Correo institucional</label>
                <input id="p-email" type="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="p-nombre">Nombre completo</label>
                <input id="p-nombre" maxLength={120} value={nombre} onChange={(e) => setNombre(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="p-rol">Rol</label>
                <select id="p-rol" value={rol} onChange={(e) => setRol(e.target.value as RolPersonal)}>
                  <option value="OPERADOR">Operador académico</option>
                  <option value="CERTIFICADOR">Certificador (requiere aprobación de otro certificador)</option>
                </select>
              </div>
            </>
          )}
          {dialogo?.tipo === 'decidir' && (
            <p style={{ marginTop: 0 }}>
              Solicitado por <strong>{dialogo.mov.solicitante.fullName}</strong>: {dialogo.mov.motivo}
            </p>
          )}
          {pideMotivo && (
            <div className="field">
              <label htmlFor="p-motivo">{dialogo?.tipo === 'decidir' ? 'Motivo del rechazo' : 'Motivo'}</label>
              <textarea id="p-motivo" rows={2} maxLength={500} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
              <span className="hint">Mínimo 10 caracteres. Queda en la auditoría.</span>
            </div>
          )}
          <div className="field">
            <label htmlFor="p-mfa">Código MFA</label>
            <input id="p-mfa" className="code-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))} />
            <span className="hint">Operación crítica: use un código nuevo de su aplicación.</span>
          </div>
        </form>
      </Modal>
    </>
  );
}
