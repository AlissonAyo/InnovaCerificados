'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { HelpButton } from '@/components/tour/HelpButton';
import { apiGet } from '@/lib/api';
import { ROLE_LABEL, useSession } from '@/lib/session';

interface SessionRow {
  id: string;
  current: boolean;
  lastSeenAt: string;
  expiresAt: string;
}

const TOUR = [
  { target: 'sidebar', title: 'Menú lateral', body: 'Aquí aparecen solo las secciones que su rol puede usar. Los permisos se comprueban también en el servidor.', action: 'Use el menú para moverse entre secciones.' },
  { target: 'kpis', title: 'Indicadores de su cuenta', body: 'Resumen del estado de seguridad: rol, MFA y sesiones abiertas.' },
  { target: 'user-chip', title: 'Su identidad', body: 'Nombre, correo y rol con el que está trabajando.' },
  { target: 'go-security', title: 'Seguridad de la cuenta', body: 'Desde aquí puede revisar y cerrar sesiones abiertas en otros dispositivos.', action: 'Pulse «Revisar sesiones» cuando termine el recorrido.' },
  { target: 'logout', title: 'Cerrar sesión', body: 'Cierra la sesión en el servidor, no solo en este navegador. Úselo siempre en equipos compartidos.' },
];

export default function PanelPage() {
  const { me } = useSession();
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    apiGet<SessionRow[]>('/auth/sessions')
      .then(setSessions)
      .catch((e) => setError((e as Error).message));
  }, []);

  if (!me?.role) return null;
  const current = sessions?.find((s) => s.current);

  return (
    <>
      <div className="page-head">
        <div>
          <h1 style={{ fontSize: 20 }}>Bienvenido, {me.fullName}</h1>
          <p>Panel de {ROLE_LABEL[me.role].toLowerCase()}</p>
        </div>
        <span className="spacer" />
        <HelpButton steps={TOUR} />
      </div>
      {error && <div className="alert alert-error">{error}</div>}
      <section className="kpis" data-tour="kpis" aria-label="Indicadores">
        <div className="card kpi">
          <div className="label">Rol</div>
          <div className="value" style={{ fontSize: 18 }}>{ROLE_LABEL[me.role]}</div>
          <div className="sub">Permisos verificados en servidor</div>
        </div>
        <div className="card kpi">
          <div className="label">Autenticación multifactor</div>
          <div className="value">
            <span className="status status-ok">Activa</span>
          </div>
          <div className="sub">TOTP de 6 dígitos</div>
        </div>
        <div className="card kpi">
          <div className="label">Sesiones abiertas</div>
          <div className="value">{sessions ? sessions.length : '…'}</div>
          <div className="sub">Incluye la actual</div>
        </div>
        <div className="card kpi">
          <div className="label">Su sesión expira</div>
          <div className="value" style={{ fontSize: 18 }}>
            {current ? new Date(current.expiresAt).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' }) : '…'}
          </div>
          <div className="sub">o tras 30 min sin actividad</div>
        </div>
      </section>
      <div className="card">
        <div className="card-head">
          <h2>Seguridad de la cuenta</h2>
          <span className="spacer" />
          <Link href="/cuenta/seguridad" className="btn btn-secondary" data-tour="go-security">
            Revisar sesiones
          </Link>
        </div>
        <div className="card-body" style={{ color: 'var(--muted)' }}>
          Si ve una sesión que no reconoce, ciérrela y avise a la universidad.
        </div>
      </div>
    </>
  );
}
