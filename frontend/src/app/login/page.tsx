'use client';

import { FormEvent, useState } from 'react';
import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Acceso } from '@/components/Acceso';
import { HelpButton } from '@/components/tour/HelpButton';
import { apiSend, setCsrfToken } from '@/lib/api';
import { useSession } from '@/lib/session';

const TOUR = [
  { target: 'login-email', title: 'Correo institucional', body: 'Ingrese el correo con el que la universidad registró su cuenta.', action: 'Escriba su correo.' },
  { target: 'login-password', title: 'Contraseña', body: 'Tras 5 intentos fallidos la cuenta se bloquea 15 minutos para impedir ataques de fuerza bruta.', action: 'Escriba su contraseña.' },
  { target: 'login-verificar', title: 'Verificar sin cuenta', body: 'Cualquier persona (por ejemplo, un empleador) puede comprobar un certificado sin iniciar sesión: escanea el QR o sube el PDF en el portal de verificación.' },
  { target: 'login-submit', title: 'Primer factor', body: 'La contraseña es solo el primer paso. Después se le pedirá un código de su aplicación autenticadora (MFA).', action: 'Pulse «Continuar».' },
];

export default function LoginPage() {
  const router = useRouter();
  const { refresh } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const r = await apiSend<{ csrfToken: string }>('POST', '/auth/login', { email, password });
      setCsrfToken(r.csrfToken);
      await refresh();
      router.push('/login/mfa');
    } catch (err) {
      setError((err as Error).message);
      setPassword('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Acceso>
      <div className="auth-card">
        <div className="auth-head">
          <div>
            <h1 className="acceso-titulo">Iniciar sesión con MFA</h1>
            <p>Paso 1 de 2: contraseña</p>
          </div>
          <HelpButton steps={TOUR} />
        </div>
        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}
        <form onSubmit={onSubmit} noValidate>
          <div className="field" data-tour="login-email">
            <label htmlFor="email">Correo</label>
            <input id="email" type="email" autoComplete="username" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="field" data-tour="login-password">
            <label htmlFor="password">Contraseña</label>
            <input id="password" type="password" autoComplete="current-password" required maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <button type="submit" className="btn btn-primary btn-block" disabled={busy || !email || !password} data-tour="login-submit">
            {busy ? 'Verificando…' : 'Continuar'}
          </button>
        </form>
        <a href="/verificar" className="btn btn-secondary btn-block acceso-verificar" data-tour="login-verificar">
          <ShieldCheck size={16} aria-hidden="true" /> Verificar un certificado (sin iniciar sesión)
        </a>
        <p className="hint" style={{ marginTop: 16 }}>
          ¿Graduado sin cuenta? <Link href="/activar">Activar mi cuenta</Link> con su cédula y su correo institucional.
        </p>
      </div>
    </Acceso>
  );
}
