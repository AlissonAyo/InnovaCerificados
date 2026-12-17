'use client';

import { DragEvent, FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Camera, FileCheck2 } from 'lucide-react';
import { Marca } from './Marca';
import { HelpButton } from './tour/HelpButton';

type Resultado =
  | 'VALIDO' | 'ALTERADO' | 'SIN_FIRMA' | 'NO_ENCONTRADO' | 'NO_COINCIDE_REGISTRO'
  | 'QR_NO_CORRESPONDE' | 'REVOCADO' | 'SUSTITUIDO' | 'NO_VERIFICABLE' | 'REGISTRADO'
  | 'QR_AUTENTICO' | 'QR_FALSIFICADO';

interface Registro {
  tipo: string;
  titular: string;
  carrera: string | null;
  fecha: string;
  estado: string;
  version: number | null;
  codigoVerificacion: string;
  sha256: string;
  aviso: string | null;
  versionVigente?: { version: number; fecha: string } | null;
}

interface Respuesta {
  resultado: Resultado;
  mensaje?: string;
  aviso?: string;
  sha256?: string;
  registro: Registro | null;
  qr?: { codigo: string; nombre: string; cedula: string; fecha: string; selloValido: boolean } | null;
  firma?: { firmante: string | null; algoritmoHash: string | null; selloTiempo: string | null; integra: boolean; coberturaCompleta: boolean; certificadoRevocado: boolean | null } | null;
}

const VISTA: Record<Resultado, { titulo: string; clase: string; icono: string }> = {
  VALIDO: { titulo: 'DOCUMENTO VÁLIDO', clase: 'ok', icono: '✔' },
  REGISTRADO: { titulo: 'Código registrado', clase: 'info', icono: 'ℹ' },
  ALTERADO: { titulo: 'DOCUMENTO ALTERADO', clase: 'bad', icono: '✖' },
  SIN_FIRMA: { titulo: 'SIN FIRMA ELECTRÓNICA', clase: 'bad', icono: '✖' },
  NO_ENCONTRADO: { titulo: 'NO ENCONTRADO', clase: 'bad', icono: '✖' },
  NO_COINCIDE_REGISTRO: { titulo: 'NO COINCIDE CON EL REGISTRO', clase: 'bad', icono: '✖' },
  QR_NO_CORRESPONDE: { titulo: 'EL QR NO CORRESPONDE AL DOCUMENTO', clase: 'bad', icono: '✖' },
  REVOCADO: { titulo: 'CERTIFICADO REVOCADO', clase: 'warn', icono: '⚠' },
  SUSTITUIDO: { titulo: 'CERTIFICADO SUSTITUIDO', clase: 'warn', icono: '⚠' },
  NO_VERIFICABLE: { titulo: 'VERIFICACIÓN NO DISPONIBLE', clase: 'neutral', icono: '…' },
  QR_AUTENTICO: { titulo: 'QR AUTÉNTICO', clase: 'ok', icono: '✔' },
  QR_FALSIFICADO: { titulo: 'QR FALSIFICADO O ALTERADO', clase: 'bad', icono: '✖' },
};

/** El QR sellado empieza con esta línea (ver backend/src/emision/sello-qr.ts). */
const QR_SELLADO = 'CERTIFICADO ACADEMICO - LABORATORIO';

const TOUR = [
  { target: 'v-codigo', title: 'Código o QR', body: 'Escanee el QR del certificado (o pegue su contenido) o escriba el código. El QR trae nombre, cédula y fecha con un sello digital de la universidad: si alguien fabrica o cambia el QR, el sello no coincide y se marca como falsificado.', action: 'Pulse «Escanear QR» o escriba el código.' },
  { target: 'v-archivo', title: 'Verificar el PDF', body: 'Suba el PDF que recibió. Se comprueban la firma electrónica, el sello de tiempo, que no fue modificado, que coincide con el registro y que está vigente. El archivo no se guarda.', action: 'Arrastre el PDF o pulse «Elegir PDF».' },
  { target: 'v-resultado', title: 'Resultado', body: 'Verde: válido. Rojo: alterado, sin firma o no coincide. Ámbar: revocado o sustituido. Gris: no se pudo verificar (nunca se declara válido en ese caso).' },
];

const fmt = (d: string) => new Date(d).toLocaleString('es-EC', { dateStyle: 'long', timeStyle: 'short' });

/** Portal público del verificador independiente: sin cuenta y de solo lectura. */
export function Verificador({ codigoInicial }: { codigoInicial?: string }) {
  const [codigo, setCodigo] = useState(codigoInicial ?? '');
  const [consulta, setConsulta] = useState<Respuesta | null>(null);
  const [resultado, setResultado] = useState<Respuesta | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [arrastrando, setArrastrando] = useState(false);
  const [escaneando, setEscaneando] = useState(false);
  const [textoQr, setTextoQr] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const puedeEscanear = typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices;

  const consultar = useCallback(async (c: string) => {
    const limpio = c.trim().toUpperCase();
    if (!/^[A-Z2-7]{26}$/.test(limpio)) return setError('El código debe tener 26 caracteres (letras A-Z y números 2-7).');
    setError('');
    setBusy(true);
    try {
      const res = await fetch(`/api/verificar/${limpio}`, { cache: 'no-store' });
      const body = await res.json();
      if (res.status === 429) throw new Error('Demasiadas consultas. Espere un minuto.');
      if (!res.ok && res.status !== 404) throw new Error(body.message ?? 'No se pudo consultar');
      setConsulta(body);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);

  const verificarQr = useCallback(async (texto: string) => {
    setError('');
    setBusy(true);
    try {
      const res = await fetch('/api/verificar/qr', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texto }) });
      const body = await res.json();
      if (res.status === 429) throw new Error('Demasiadas consultas. Espere un minuto.');
      if (!res.ok) throw new Error(Array.isArray(body.message) ? body.message.join('. ') : body.message ?? 'No se pudo verificar el QR');
      setConsulta(body);
      if (body.qr?.codigo) setCodigo(body.qr.codigo);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (codigoInicial) void consultar(codigoInicial);
  }, [codigoInicial, consultar]);

  async function verificarArchivo(file: File) {
    if (file.size > 10 * 1024 * 1024) return setError('El PDF supera 10 MB.');
    setError('');
    setBusy(true);
    setResultado(null);
    try {
      const form = new FormData();
      const limpio = codigo.trim().toUpperCase();
      if (/^[A-Z2-7]{26}$/.test(limpio)) form.append('codigo', limpio);
      form.append('archivo', file);
      const res = await fetch('/api/verificar', { method: 'POST', body: form });
      const body = await res.json();
      if (res.status === 429) throw new Error('Demasiadas consultas. Espere un minuto.');
      if (res.status === 400) throw new Error(Array.isArray(body.message) ? body.message.join('. ') : body.message);
      setResultado(body);
      document.querySelector('[data-tour="v-resultado"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setArrastrando(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void verificarArchivo(f);
  }

  async function escanear() {
    setError('');
    try {
      streamRef.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      setEscaneando(true);
    } catch {
      setError('No se pudo acceder a la cámara. Escriba el código manualmente.');
    }
  }

  // Lee el QR con la API nativa del navegador (BarcodeDetector). Un QR sellado se verifica con su sello;
  // un QR antiguo (solo enlace) aporta el código.
  useEffect(() => {
    if (!escaneando || !videoRef.current || !streamRef.current) return;
    const video = videoRef.current;
    video.srcObject = streamRef.current;
    void video.play();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const detector = new (window as any).BarcodeDetector({ formats: ['qr_code'] });
    let activo = true;
    const parar = () => {
      activo = false;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
    const loop = async () => {
      if (!activo) return;
      try {
        const codes = await detector.detect(video);
        const raw: string | undefined = codes[0]?.rawValue;
        if (raw?.startsWith(QR_SELLADO)) {
          parar();
          setEscaneando(false);
          setTextoQr(raw);
          void verificarQr(raw);
          return;
        }
        const m = codes[0]?.rawValue?.match(/\/verificar\/([A-Z2-7]{26})/i) ?? codes[0]?.rawValue?.match(/^([A-Z2-7]{26})$/i);
        if (m) {
          parar();
          setEscaneando(false);
          setCodigo(m[1].toUpperCase());
          void consultar(m[1]);
          return;
        }
      } catch {
        /* sigue intentando */
      }
      setTimeout(loop, 300);
    };
    void loop();
    return parar;
  }, [escaneando, consultar, verificarQr]);

  function enviarCodigo(e: FormEvent) {
    e.preventDefault();
    void consultar(codigo);
  }

  const RegistroInfo = ({ r }: { r: Registro }) => (
    <dl className="cert-dl">
      <dt>Documento</dt><dd>{r.tipo}{r.version && r.version > 1 ? ` (versión ${r.version})` : ''}</dd>
      <dt>Titular</dt><dd>{r.titular}</dd>
      {r.carrera && (<><dt>Carrera</dt><dd>{r.carrera}</dd></>)}
      <dt>Fecha de emisión</dt><dd>{fmt(r.fecha)}</dd>
      <dt>Estado en el registro</dt><dd>{r.estado}</dd>
      <dt>Huella SHA-256</dt><dd className="mono">{r.sha256}</dd>
      {r.aviso && (<><dt>Importante</dt><dd>{r.aviso}</dd></>)}
      {r.versionVigente && (<><dt>Versión vigente</dt><dd>Existe la versión {r.versionVigente.version}, emitida el {fmt(r.versionVigente.fecha)}. Solicítela al titular.</dd></>)}
    </dl>
  );

  return (
    <main className="verif-page">
      <header className="verif-head">
        <Marca detalle={false} />
        <span className="verif-titulo"><FileCheck2 size={18} aria-hidden="true" /> Verificador oficial de documentos</span>
        <span className="spacer" />
        <HelpButton steps={TOUR} />
      </header>
      <div className="alert alert-warn">Entorno de laboratorio: los documentos de prueba no tienen validez legal.</div>
      <p className="muted" style={{ marginTop: 0 }}>Consulta pública de solo lectura. No necesita cuenta y solo se muestran los datos mínimos.</p>
      {error && <div className="alert alert-error" role="alert">{error}</div>}

      <div className="verif-grid">
        <section className="card" data-tour="v-codigo">
          <div className="card-head"><h2>1. Código o QR</h2></div>
          <div className="card-body">
            <form onSubmit={enviarCodigo} className="verif-form">
              <label htmlFor="codigo" className="sr-only">Código de verificación</label>
              <input id="codigo" className="mono" placeholder="Código de 26 caracteres" maxLength={26} value={codigo} onChange={(e) => setCodigo(e.target.value.toUpperCase())} autoComplete="off" />
              <button type="submit" className="btn btn-primary" disabled={busy}>Consultar</button>
              {puedeEscanear && !escaneando && <button type="button" className="btn btn-secondary" onClick={escanear}><Camera size={16} aria-hidden="true" /> Escanear QR</button>}
            </form>
            <details className="verif-pegar">
              <summary>¿Escaneó el QR con otra aplicación? Pegue aquí su contenido</summary>
              <textarea rows={5} maxLength={2000} value={textoQr} onChange={(e) => setTextoQr(e.target.value)} placeholder={`${QR_SELLADO}\nCodigo: …\nNombre: …`} />
              <button type="button" className="btn btn-secondary" disabled={busy || !textoQr.trim()} onClick={() => void verificarQr(textoQr)}>Verificar QR</button>
            </details>
            {escaneando && (
              <div className="verif-camara">
                <video ref={videoRef} muted playsInline />
                <button type="button" className="btn btn-secondary" onClick={() => { streamRef.current?.getTracks().forEach((t) => t.stop()); setEscaneando(false); }}>Cancelar</button>
              </div>
            )}
            {consulta && (
              <div className={`verif-res verif-${VISTA[consulta.resultado].clase}`}>
                <strong>{VISTA[consulta.resultado].icono} {VISTA[consulta.resultado].titulo}</strong>
                {consulta.mensaje && <p>{consulta.mensaje}</p>}
                {consulta.qr && (
                  <dl className="cert-dl">
                    <dt>Datos del QR</dt><dd>{consulta.qr.nombre} · cédula {consulta.qr.cedula}</dd>
                    <dt>Fecha en el QR</dt><dd>{consulta.qr.fecha}</dd>
                    <dt>Código</dt><dd className="mono">{consulta.qr.codigo}</dd>
                    <dt>Sello digital</dt><dd>{consulta.qr.selloValido ? 'Válido (firmado en el HSM de la universidad)' : 'NO válido: el QR fue fabricado o modificado'}</dd>
                  </dl>
                )}
                {consulta.registro ? <RegistroInfo r={consulta.registro} /> : !consulta.qr && <p>No existe ningún documento con ese código en el registro institucional.</p>}
                {consulta.aviso && <p className="hint">{consulta.aviso}</p>}
              </div>
            )}
          </div>
        </section>

        <section className="card" data-tour="v-archivo">
          <div className="card-head"><h2>2. Verificar el PDF recibido</h2></div>
          <div className="card-body">
            <div
              className={`dropzone${arrastrando ? ' over' : ''}`}
              onDragOver={(e) => { e.preventDefault(); setArrastrando(true); }}
              onDragLeave={() => setArrastrando(false)}
              onDrop={onDrop}
            >
              <p>Arrastre aquí el PDF del certificado o constancia</p>
              <button type="button" className="btn btn-primary" onClick={() => fileRef.current?.click()} disabled={busy}>{busy ? 'Verificando…' : 'Elegir PDF'}</button>
              <input ref={fileRef} type="file" accept="application/pdf" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void verificarArchivo(f); }} />
              <p className="hint">El archivo se analiza y no se guarda. Si llegó por el QR, también se comprueba que el QR corresponda a este PDF.</p>
            </div>
          </div>
        </section>
      </div>

      <section data-tour="v-resultado" aria-live="polite">
        {resultado && (
          <div className={`verif-res verif-big verif-${VISTA[resultado.resultado].clase}`}>
            <strong>{VISTA[resultado.resultado].icono} {VISTA[resultado.resultado].titulo}</strong>
            <p>{resultado.mensaje}</p>
            {resultado.registro && <RegistroInfo r={resultado.registro} />}
            {resultado.firma && (
              <dl className="cert-dl" style={{ marginTop: 10 }}>
                <dt>Firma electrónica</dt><dd>{resultado.firma.integra && resultado.firma.coberturaCompleta ? 'Íntegra y cubre todo el documento' : 'No íntegra o con modificaciones posteriores'}</dd>
                {resultado.firma.firmante && (<><dt>Firmante</dt><dd>{resultado.firma.firmante}</dd></>)}
                {resultado.firma.selloTiempo && (<><dt>Sello de tiempo</dt><dd>{fmt(resultado.firma.selloTiempo)}</dd></>)}
                {resultado.sha256 && (<><dt>Huella del archivo</dt><dd className="mono">{resultado.sha256}</dd></>)}
              </dl>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
