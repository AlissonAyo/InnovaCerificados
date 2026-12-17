'use client';

import { useCallback, useEffect, useState } from 'react';
import { Modal } from '@/components/Modal';
import { HelpButton } from '@/components/tour/HelpButton';
import { apiGet, apiSend } from '@/lib/api';
import { useSession } from '@/lib/session';

interface SessionRow {
  id: string;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

const TOUR = [
  { target: 'mfa-status', title: 'Estado del MFA', body: 'Su cuenta exige contraseña y un código de su aplicación autenticadora en cada ingreso.' },
  { target: 'sessions-table', title: 'Sesiones abiertas', body: 'Cada fila es un navegador o dispositivo con sesión activa: dirección IP, navegador y última actividad.', action: 'Revise si reconoce todas las sesiones.' },
  { target: 'revoke-btn', title: 'Cerrar una sesión', body: 'Cierra esa sesión en el servidor de inmediato. Se registra en la auditoría.', action: 'Pulse «Cerrar» en una sesión que no reconozca y confirme.' },
];

const fmt = (d: string) => new Date(d).toLocaleString('es-EC', { dateStyle: 'short', timeStyle: 'short' });

function browserName(ua: string | null) {
  if (!ua) return 'Desconocido';
  if (/Edg\//.test(ua)) return 'Edge';
  if (/Chrome\//.test(ua)) return 'Chrome';
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/Safari\//.test(ua)) return 'Safari';
  return ua.slice(0, 40);
}

export default function SecurityPage() {
  const { refresh } = useSession();
  const [rows, setRows] = useState<SessionRow[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [toRevoke, setToRevoke] = useState<SessionRow | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setRows(await apiGet<SessionRow[]>('/auth/sessions'));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function confirmRevoke() {
    if (!toRevoke) return;
    setBusy(true);
    setError('');
    try {
      await apiSend('DELETE', `/auth/sessions/${toRevoke.id}`);
      // Si cerró su propia sesión, el layout lo devuelve al login.
      if (toRevoke.current) return void (await refresh());
      setNotice('Sesión cerrada correctamente.');
      setToRevoke(null);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 style={{ fontSize: 20 }}>Seguridad de la cuenta</h1>
          <p>Autenticación multifactor y sesiones activas</p>
        </div>
        <span className="spacer" />
        <HelpButton steps={TOUR} />
      </div>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {notice && <div className="alert alert-info" role="status">{notice}</div>}

      <div className="card" data-tour="mfa-status">
        <div className="card-head">
          <h2>Autenticación multifactor</h2>
          <span className="spacer" />
          <span className="status status-ok">Activa</span>
        </div>
        <div className="card-body" style={{ color: 'var(--muted)' }}>
          Para cambiar de teléfono o recuperar el acceso al autenticador, solicite el restablecimiento a la universidad con verificación de identidad.
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Sesiones abiertas</h2>
        </div>
        <div className="table-wrap" data-tour="sessions-table">
          <table>
            <thead>
              <tr>
                <th>Navegador</th>
                <th>IP</th>
                <th>Inicio</th>
                <th>Última actividad</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows === null && (
                <tr>
                  <td colSpan={5}>Cargando…</td>
                </tr>
              )}
              {rows?.map((s, i) => (
                <tr key={s.id}>
                  <td>
                    {browserName(s.userAgent)} {s.current && <span className="status status-ok">Esta sesión</span>}
                  </td>
                  <td>{s.ip ?? '—'}</td>
                  <td>{fmt(s.createdAt)}</td>
                  <td>{fmt(s.lastSeenAt)}</td>
                  <td className="actions">
                    <button type="button" className="btn btn-secondary" onClick={() => setToRevoke(s)} data-tour={i === 0 ? 'revoke-btn' : undefined}>
                      Cerrar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={toRevoke !== null}
        title="¿Cerrar esta sesión?"
        onClose={() => setToRevoke(null)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setToRevoke(null)} disabled={busy}>
              Cancelar
            </button>
            <button type="button" className="btn btn-danger" onClick={confirmRevoke} disabled={busy}>
              {busy ? 'Cerrando…' : 'Cerrar sesión'}
            </button>
          </>
        }
      >
        {toRevoke?.current
          ? 'Es la sesión que está usando ahora: tendrá que volver a iniciar sesión.'
          : 'El dispositivo perderá el acceso de inmediato.'}
      </Modal>
    </>
  );
}
