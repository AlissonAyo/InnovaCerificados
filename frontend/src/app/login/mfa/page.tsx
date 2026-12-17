'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { HelpButton } from '@/components/tour/HelpButton';
import { apiSend, setCsrfToken } from '@/lib/api';
import { useSession } from '@/lib/session';

interface Setup {
  qrDataUrl: string;
  secret: string;
}

const TOUR_ENROLL = [
  { target: 'mfa-qr', title: 'Configure su autenticador', body: 'Es su primer ingreso: vincule una aplicación autenticadora (Google Authenticator, Microsoft Authenticator u otra compatible con TOTP).', action: 'Escanee el código QR con la aplicación o copie la clave manual.' },
  { target: 'mfa-code', title: 'Código de 6 dígitos', body: 'La aplicación genera un código nuevo cada 30 segundos. Cada código solo puede usarse una vez.', action: 'Escriba el código que muestra su aplicación.' },
  { target: 'mfa-submit', title: 'Activar y entrar', body: 'Al confirmar, su cuenta queda protegida con MFA y se abre una sesión nueva.', action: 'Pulse «Activar MFA».' },
];
const TOUR_VERIFY = [
  { target: 'mfa-code', title: 'Segundo factor', body: 'Abra su aplicación autenticadora y copie el código actual. Los códigos ya usados se rechazan.', action: 'Escriba el código de 6 dígitos.' },
  { target: 'mfa-submit', title: 'Verificar', body: 'Tras 5 códigos incorrectos la cuenta se bloquea temporalmente.', action: 'Pulse «Verificar».' },
];

export default function MfaPage() {
  const router = useRouter();
  const { me, loading, refresh, logout } = useSession();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const enrolling = me !== null && !me.mfaEnabled;
  // Cada llamada a setup genera un secreto nuevo: se pide una sola vez (React StrictMode ejecuta efectos dos veces).
  const setupRequested = useRef(false);

  useEffect(() => {
    if (loading) return;
    if (!me) router.replace('/login');
    else if (me.mfaVerified) router.replace('/panel');
  }, [loading, me, router]);

  useEffect(() => {
    if (!enrolling || setupRequested.current) return;
    setupRequested.current = true;
    apiSend<Setup>('POST', '/auth/mfa/setup')
      .then(setSetup)
      .catch((e) => setError((e as Error).message));
  }, [enrolling]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const r = await apiSend<{ csrfToken: string }>('POST', enrolling ? '/auth/mfa/activate' : '/auth/mfa/verify', { code });
      setCsrfToken(r.csrfToken);
      await refresh();
      router.replace('/panel');
    } catch (err) {
      setError((err as Error).message);
      setCode('');
      // Si la sesión previa expiró o la cuenta se bloqueó, volver al inicio.
      if (!(await refresh())) router.replace('/login');
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    await logout();
    router.replace('/login');
  }

  if (loading || !me) return null;

  return (
    <main className="auth-page">
      <div className="auth-card">
        <div className="auth-head">
          <div>
            <div className="brand">
              <span className="brand-mark">E</span> Certificados ESPE
            </div>
            <h1 style={{ fontSize: 20, marginTop: 14 }}>{enrolling ? 'Configurar MFA' : 'Verificación MFA'}</h1>
            <p>Paso 2 de 2: segundo factor</p>
          </div>
          <HelpButton steps={enrolling ? TOUR_ENROLL : TOUR_VERIFY} />
        </div>
        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}
        {enrolling && (
          <div data-tour="mfa-qr">
            <div className="alert alert-info">Primer ingreso: vincule su aplicación autenticadora.</div>
            <div className="qr-box">
              {setup ? <img src={setup.qrDataUrl} alt="Código QR para la aplicación autenticadora" /> : <span>Generando código…</span>}
            </div>
            {setup && (
              <p className="hint" style={{ fontSize: 12, color: 'var(--muted)' }}>
                Clave manual: <span className="secret">{setup.secret}</span>
              </p>
            )}
          </div>
        )}
        <form onSubmit={onSubmit} noValidate>
          <div className="field" data-tour="mfa-code">
            <label htmlFor="code">Código de 6 dígitos</label>
            <input
              id="code"
              className="code-input"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            />
          </div>
          <button type="submit" className="btn btn-primary btn-block" disabled={busy || code.length !== 6} data-tour="mfa-submit">
            {busy ? 'Verificando…' : enrolling ? 'Activar MFA' : 'Verificar'}
          </button>
          <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 8 }} onClick={cancel}>
            Cancelar y volver
          </button>
        </form>
      </div>
    </main>
  );
}
