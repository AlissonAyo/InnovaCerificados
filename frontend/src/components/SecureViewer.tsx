'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import { ApiError, apiBeacon, apiBlob, apiSend } from '@/lib/api';
import { HelpButton } from './tour/HelpButton';

interface Vista {
  vistaId: string;
  paginas: number;
}

const TOUR = [
  { target: 'viewer-canvas', title: 'Vista protegida', body: 'El documento original nunca llega a su navegador: el servidor envía imágenes de cada página con su nombre, usuario, fecha y código del expediente.', action: 'Revise el contenido en pantalla.' },
  { target: 'viewer-pager', title: 'Cambiar de página', body: 'Cada página que abre queda registrada en la auditoría, junto con el tiempo de consulta.', action: 'Use «Anterior» y «Siguiente».' },
  { target: 'viewer-notice', title: 'Capturas de pantalla', body: 'El navegador no puede impedir capturas ni fotos de la pantalla. La marca de agua identifica a quien filtre una imagen.' },
  { target: 'viewer-close', title: 'Cerrar', body: 'Al cerrar se registra el fin de la consulta. El enlace caduca a los 5 minutos.', action: 'Pulse «Cerrar» al terminar.' },
];

/**
 * Visor seguro: muestra páginas renderizadas por el servidor en un canvas.
 * Medidas disuasorias en el cliente (no son controles de seguridad reales): sin menú contextual,
 * sin atajos de guardar/imprimir, oculto al imprimir y desenfocado al perder el foco.
 */
export function SecureViewer({ documentoId, titulo, onClose }: { documentoId: string; titulo: string; onClose: () => void }) {
  const [vista, setVista] = useState<Vista | null>(null);
  const [pagina, setPagina] = useState(1);
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(true);
  const [oculto, setOculto] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const vistaRef = useRef<string | null>(null);
  const opened = useRef(false);

  const abrir = useCallback(async () => {
    setError('');
    setCargando(true);
    try {
      const v = await apiSend<Vista>('POST', `/documentos/${documentoId}/visor`);
      vistaRef.current = v.vistaId;
      setVista(v);
      setPagina(1);
    } catch (e) {
      setError((e as Error).message);
      setCargando(false);
    }
  }, [documentoId]);

  // Abrir una sola vez y cerrar la vista en el servidor al desmontar o salir de la página.
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    void abrir();
    const cerrar = () => vistaRef.current && apiBeacon(`/visor/${vistaRef.current}/cerrar`);
    window.addEventListener('pagehide', cerrar);
    document.body.classList.add('viewer-open');
    return () => {
      window.removeEventListener('pagehide', cerrar);
      document.body.classList.remove('viewer-open');
      cerrar();
    };
  }, [abrir]);

  useEffect(() => {
    if (!vista) return;
    let cancel = false;
    setCargando(true);
    apiBlob(`/visor/${vista.vistaId}/paginas/${pagina}`)
      .then((blob) => createImageBitmap(blob))
      .then((bmp) => {
        if (cancel || !canvasRef.current) return bmp.close();
        const c = canvasRef.current;
        c.width = bmp.width;
        c.height = bmp.height;
        c.getContext('2d')!.drawImage(bmp, 0, 0);
        bmp.close();
        setError('');
      })
      .catch((e) => !cancel && setError(e instanceof ApiError && e.status === 404 ? 'La vista expiró. Vuelva a abrir el documento.' : (e as Error).message))
      .finally(() => !cancel && setCargando(false));
    return () => {
      cancel = true;
    };
  }, [vista, pagina]);

  useEffect(() => {
    const hide = () => setOculto(true);
    const show = () => setOculto(document.visibilityState !== 'visible');
    window.addEventListener('blur', hide);
    window.addEventListener('focus', show);
    document.addEventListener('visibilitychange', show);
    return () => {
      window.removeEventListener('blur', hide);
      window.removeEventListener('focus', show);
      document.removeEventListener('visibilitychange', show);
    };
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && ['s', 'p', 'c'].includes(e.key.toLowerCase())) e.preventDefault();
    if (e.key === 'Escape') onClose();
    if (e.key === 'ArrowRight' && vista && pagina < vista.paginas) setPagina(pagina + 1);
    if (e.key === 'ArrowLeft' && pagina > 1) setPagina(pagina - 1);
  };

  return (
    <div className="modal-backdrop secure-viewer" onKeyDown={onKeyDown} onContextMenu={(e) => e.preventDefault()}>
      <div className="viewer" role="dialog" aria-modal="true" aria-label={`Visor seguro: ${titulo}`} tabIndex={-1}>
        <header className="viewer-head">
          <strong>{titulo}</strong>
          <span className="spacer" />
          <HelpButton steps={TOUR} />
          <div className="pager" data-tour="viewer-pager">
            <button type="button" className="btn btn-secondary" disabled={!vista || pagina <= 1} onClick={() => setPagina(pagina - 1)}>
              Anterior
            </button>
            <span aria-live="polite">
              Página {pagina} de {vista?.paginas ?? '…'}
            </span>
            <button type="button" className="btn btn-secondary" disabled={!vista || pagina >= vista.paginas} onClick={() => setPagina(pagina + 1)}>
              Siguiente
            </button>
          </div>
          <button type="button" className="btn btn-primary" onClick={onClose} data-tour="viewer-close">
            Cerrar
          </button>
        </header>
        <p className="viewer-notice" data-tour="viewer-notice">
          <Lock size={14} aria-hidden="true" /> Vista protegida sin descarga. Su identidad queda impresa en cada página y la consulta se registra en auditoría.
        </p>
        <div className="viewer-stage">
          {error && (
            <div className="alert alert-error" role="alert">
              {error}{' '}
              <button type="button" className="btn btn-secondary" onClick={abrir}>
                Reabrir
              </button>
            </div>
          )}
          {cargando && !error && <p className="muted">Cargando página…</p>}
          <canvas ref={canvasRef} data-tour="viewer-canvas" className={oculto ? 'blurred' : ''} draggable={false} />
          {oculto && <div className="viewer-hidden">Contenido oculto mientras la ventana no está activa</div>}
        </div>
      </div>
    </div>
  );
}
