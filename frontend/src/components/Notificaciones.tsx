'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell } from 'lucide-react';
import { apiGet, apiSend } from '@/lib/api';
import { fmtFecha } from '@/lib/expedientes';

interface Notificacion {
  id: string;
  tipo: string;
  titulo: string;
  mensaje: string;
  leidaAt: string | null;
  createdAt: string;
}

/** Notificaciones en el menú lateral (consulta cada 30 s). */
export function Notificaciones({ plegada = false }: { plegada?: boolean }) {
  const [data, setData] = useState<{ noLeidas: number; items: Notificacion[] } | null>(null);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      setData(await apiGet('/notificaciones'));
    } catch {
      /* la sesión pudo expirar: el layout se encarga */
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  async function leer(n: Notificacion) {
    if (n.leidaAt) return;
    await apiSend('POST', `/notificaciones/${n.id}/leer`).catch(() => undefined);
    await load();
  }

  async function leerTodas() {
    await apiSend('POST', '/notificaciones/leer-todas').catch(() => undefined);
    await load();
  }

  const n = data?.noLeidas ?? 0;
  return (
    <div className="notif" ref={ref} data-tour="notificaciones">
      <button
        type="button"
        className="nav-link notif-btn"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={`Notificaciones${n ? `: ${n} sin leer` : ''}`}
        title={plegada ? 'Notificaciones' : undefined}
      >
        <Bell aria-hidden="true" />
        <span className="nav-text">Notificaciones</span>
        {n > 0 && <span className="notif-count">{n > 9 ? '9+' : n}</span>}
      </button>
      {open && (
        <div className="notif-panel" role="dialog" aria-label="Notificaciones" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
          <div className="notif-head">
            <strong>Notificaciones</strong>
            <span className="spacer" />
            {n > 0 && <button type="button" className="btn btn-ghost" onClick={leerTodas}>Marcar todas</button>}
          </div>
          {!data?.items.length && <p className="empty">Sin notificaciones.</p>}
          <ul>
            {data?.items.map((x) => (
              <li key={x.id} className={x.leidaAt ? '' : 'unread'}>
                <button type="button" onClick={() => leer(x)}>
                  <strong>{x.titulo}</strong>
                  <span>{x.mensaje}</span>
                  <small>{fmtFecha(x.createdAt)}</small>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
