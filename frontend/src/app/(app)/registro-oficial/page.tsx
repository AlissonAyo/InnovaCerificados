'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Modal } from '@/components/Modal';
import { HelpButton } from '@/components/tour/HelpButton';
import { apiGet, apiSend } from '@/lib/api';
import { fmtFecha } from '@/lib/expedientes';
import { useSession } from '@/lib/session';

interface Pendiente {
  expedienteId: string;
  codigo: string;
  graduado: string;
  carrera: string;
  remitidoAt: string;
  fechaActa: string | null;
  diasHabilesTranscurridos: number | null;
  diasHabilesRestantes: number | null;
}

const TOUR = [
  { target: 'tabla-registro', title: 'Títulos pendientes de registro', body: 'Los títulos definitivos firmados no se entregan hasta confirmar su registro ante el órgano rector.' },
  { target: 'plazo', title: 'Término legal', body: 'Días hábiles restantes del término de 45 días desde el acta (referencial: no descuenta feriados). En rojo, los que vencen pronto o ya vencieron.' },
  { target: 'conciliar-0', title: 'Conciliar', body: 'Registre el número de registro oficial recibido y confirme con un código MFA nuevo. Entonces el graduado podrá descargar su título.', action: 'Pulse «Conciliar».' },
];

function Plazo({ d }: { d: number | null }) {
  if (d === null) return <span className="muted">Sin acta</span>;
  const cls = d < 0 ? 'luz-rojo' : d <= 10 ? 'luz-amarillo' : 'luz-verde';
  return <span className={`luz ${cls}`}>{d < 0 ? `Vencido hace ${-d} días` : `${d} días hábiles`}</span>;
}

export default function RegistroOficialPage() {
  const { me } = useSession();
  const [rows, setRows] = useState<Pendiente[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sel, setSel] = useState<Pendiente | null>(null);
  const [numero, setNumero] = useState('');
  const [codigo, setCodigo] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setRows(await apiGet<Pendiente[]>('/registro-oficial/pendientes'));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function confirmar(e: FormEvent) {
    e.preventDefault();
    if (!sel) return;
    setBusy(true);
    setError('');
    try {
      await apiSend('POST', `/expedientes/${sel.expedienteId}/registro-oficial/confirmar`, { numeroRegistro: numero.trim(), codigoMfa: codigo });
      setNotice(`Registro de ${sel.codigo} confirmado. El título ya está disponible para el graduado.`);
      setSel(null);
      await load();
    } catch (err) {
      setError((err as Error).message);
      setCodigo('');
    } finally {
      setBusy(false);
    }
  }

  if (me?.role !== 'CERTIFICADOR') return <div className="alert alert-error">Esta sección es solo para el certificador.</div>;

  return (
    <>
      <div className="page-head">
        <div>
          <h1 style={{ fontSize: 20 }}>Registro oficial de títulos</h1>
          <p>Conciliación con el órgano rector antes de entregar el título definitivo</p>
        </div>
        <span className="spacer" />
        <HelpButton steps={TOUR} />
      </div>
      <div className="alert alert-warn">
        Entorno de laboratorio: no hay integración con el órgano rector. El registro permanece pendiente hasta que se concilie manualmente con el número recibido; el sistema no genera confirmaciones.
      </div>
      {error && !sel && <div className="alert alert-error" role="alert">{error}</div>}
      {notice && <div className="alert alert-info" role="status">{notice}</div>}
      <div className="card">
        <div className="table-wrap" data-tour="tabla-registro">
          <table>
            <thead>
              <tr>
                <th>Expediente</th>
                <th>Graduado</th>
                <th>Acta</th>
                <th>Remitido</th>
                <th>Plazo restante</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows === null && <tr><td colSpan={6}>Cargando…</td></tr>}
              {rows?.length === 0 && <tr><td colSpan={6} className="empty">No hay títulos pendientes de registro.</td></tr>}
              {rows?.map((r, i) => (
                <tr key={r.expedienteId}>
                  <td><strong>{r.codigo}</strong><div className="hint">{r.carrera}</div></td>
                  <td>{r.graduado}</td>
                  <td>{r.fechaActa ? new Date(r.fechaActa).toLocaleDateString('es-EC', { timeZone: 'UTC' }) : '—'}</td>
                  <td>{fmtFecha(r.remitidoAt)}</td>
                  <td data-tour={i === 0 ? 'plazo' : undefined}><Plazo d={r.diasHabilesRestantes} /></td>
                  <td className="actions">
                    <button type="button" className="btn btn-primary" data-tour={`conciliar-${i}`} onClick={() => { setSel(r); setNumero(''); setCodigo(''); setError(''); }}>
                      Conciliar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={sel !== null}
        title={`Confirmar registro oficial · ${sel?.codigo ?? ''}`}
        onClose={() => setSel(null)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setSel(null)} disabled={busy}>Cancelar</button>
            <button type="submit" form="registro-form" className="btn btn-primary" disabled={busy || numero.trim().length < 4 || codigo.length !== 6}>
              {busy ? 'Verificando…' : 'Confirmar'}
            </button>
          </>
        }
      >
        <form id="registro-form" onSubmit={confirmar}>
          {error && <div className="alert alert-error" role="alert">{error}</div>}
          <div className="field">
            <label htmlFor="numero">Número de registro oficial</label>
            <input id="numero" maxLength={60} value={numero} onChange={(e) => setNumero(e.target.value)} />
            <span className="hint">Tal como consta en el acuse del órgano rector.</span>
          </div>
          <div className="field">
            <label htmlFor="mfa">Código MFA</label>
            <input id="mfa" className="code-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))} />
          </div>
        </form>
      </Modal>
    </>
  );
}
