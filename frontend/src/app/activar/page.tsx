'use client';

import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Acceso } from '@/components/Acceso';
import { HelpButton } from '@/components/tour/HelpButton';
import { apiSend, setCsrfToken } from '@/lib/api';
import { useSession } from '@/lib/session';

const TOUR_SOLICITAR = [
  { target: 'act-cedula', title: 'Cédula', body: 'Debe coincidir con la registrada en el sistema académico de la universidad.', action: 'Escriba sus 10 dígitos.' },
  { target: 'act-email', title: 'Correo institucional', body: 'El enlace de activación solo se envía al correo institucional registrado. Conocer la cédula de otra persona no basta.', action: 'Escriba su correo institucional.' },
  { target: 'act-enviar', title: 'Respuesta siempre igual', body: 'Por seguridad la respuesta es la misma consten o no sus datos: nadie puede averiguar quién está registrado.' },
];
const TOUR_CREAR = [
  { target: 'act-password', title: 'Su contraseña', body: 'Solo usted la conoce: ni TI ni el personal académico la ven. Mínimo 12 caracteres con mayúsculas, minúsculas y números.', action: 'Escríbala dos veces.' },
  { target: 'act-crear', title: 'Siguiente paso: MFA', body: 'Después enrolará su aplicación autenticadora. Sin MFA la cuenta no puede usarse.' },
];

export default function ActivarPage() {
  const router = useRouter();
  const { refresh } = useSession();
  const [token, setToken] = useState<string | null>(null);
  const [cedula, setCedula] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmacion, setConfirmacion] = useState('');
  const [mensaje, setMensaje] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // El enlace llega como /activar#t=<token>: el fragmento no viaja al servidor ni queda en registros.
  useEffect(() => {
    const t = new URLSearchParams(window.location.hash.slice(1)).get('t');
    if (t) {
      setToken(t);
      history.replaceState(null, '', '/activar');
    }
  }, []);

  async function solicitar(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const r = await apiSend<{ mensaje: string }>('POST', '/cuentas/activacion', { cedula, email });
      setMensaje(r.mensaje);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function crear(e: FormEvent) {
    e.preventDefault();
    if (password !== confirmacion) {
      setError('Las contraseñas no coinciden');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const r = await apiSend<{ csrfToken: string }>('POST', '/cuentas/completar', { token, password });
      setCsrfToken(r.csrfToken);
      await refresh();
      router.push('/login/mfa');
    } catch (err) {
      setError((err as Error).message);
      setPassword('');
      setConfirmacion('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Acceso>
      <div className="auth-card">
        <div className="auth-head">
          <div>
            <h1 className="acceso-titulo">{token ? 'Crear su contraseña' : 'Activar mi cuenta'}</h1>
            <p>{token ? 'Paso 2 de 3: contraseña · luego MFA' : 'Paso 1 de 3: comprobar que consta en el registro académico'}</p>
          </div>
          <HelpButton steps={token ? TOUR_CREAR : TOUR_SOLICITAR} />
        </div>
        {error && <div className="alert alert-error" role="alert">{error}</div>}

        {token ? (
          <form onSubmit={crear} noValidate>
            <div className="field" data-tour="act-password">
              <label htmlFor="password">Nueva contraseña</label>
              <input id="password" type="password" autoComplete="new-password" maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} />
              <span className="hint">Mínimo 12 caracteres, con mayúsculas, minúsculas y números.</span>
            </div>
            <div className="field">
              <label htmlFor="confirmacion">Repita la contraseña</label>
              <input id="confirmacion" type="password" autoComplete="new-password" maxLength={128} value={confirmacion} onChange={(e) => setConfirmacion(e.target.value)} />
            </div>
            <button type="submit" className="btn btn-primary btn-block" disabled={busy || password.length < 12 || !confirmacion} data-tour="act-crear">
              {busy ? 'Guardando…' : 'Crear contraseña y continuar'}
            </button>
          </form>
        ) : mensaje ? (
          <div className="alert alert-info" role="status">{mensaje}</div>
        ) : (
          <form onSubmit={solicitar} noValidate>
            <div className="field" data-tour="act-cedula">
              <label htmlFor="cedula">Cédula</label>
              <input id="cedula" inputMode="numeric" maxLength={10} value={cedula} onChange={(e) => setCedula(e.target.value.replace(/\D/g, ''))} />
            </div>
            <div className="field" data-tour="act-email">
              <label htmlFor="email">Correo institucional</label>
              <input id="email" type="email" autoComplete="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <button type="submit" className="btn btn-primary btn-block" disabled={busy || cedula.length !== 10 || !email} data-tour="act-enviar">
              {busy ? 'Enviando…' : 'Enviar enlace de activación'}
            </button>
          </form>
        )}
        <p className="hint" style={{ marginTop: 16 }}>
          ¿Ya tiene cuenta? <Link href="/login">Iniciar sesión</Link>
          <br />
          El personal académico no se registra aquí: recibe una invitación de un certificador.
        </p>
      </div>
    </Acceso>
  );
}
