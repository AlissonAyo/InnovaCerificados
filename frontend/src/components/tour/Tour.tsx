'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface TourStep {
  /** Valor del atributo data-tour del elemento a resaltar. */
  target: string;
  title: string;
  body: string;
  /** Acción concreta que el usuario debe realizar en ese elemento. */
  action?: string;
}

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const PAD = 8;

/**
 * Recorrido guiado reutilizable: oscurece el fondo, resalta el elemento del paso,
 * bloquea la interfaz mientras está abierto y la libera al terminar u omitir.
 * Teclado: → / Enter avanza, ← retrocede, Esc omite. El foco queda atrapado en el diálogo.
 */
export function Tour({ steps, open, onClose }: { steps: TourStep[]; open: boolean; onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const step = steps[index];

  const measure = useCallback(() => {
    if (!step) return;
    const el = document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`);
    if (!el) return setRect(null);
    const r = el.getBoundingClientRect();
    setRect({ top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 });
  }, [step]);

  // Abrir: guardar foco previo y bloquear el desplazamiento del fondo.
  useEffect(() => {
    if (!open) return;
    restoreFocus.current = document.activeElement as HTMLElement | null;
    setIndex(0);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
      restoreFocus.current?.focus?.();
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !step) return;
    const el = document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`);
    el?.scrollIntoView({ block: 'center', inline: 'nearest' });
    measure();
    const onChange = () => measure();
    window.addEventListener('resize', onChange);
    window.addEventListener('scroll', onChange, true);
    const t = window.setTimeout(measure, 250);
    dialogRef.current?.querySelector<HTMLButtonElement>('[data-primary]')?.focus();
    return () => {
      window.removeEventListener('resize', onChange);
      window.removeEventListener('scroll', onChange, true);
      window.clearTimeout(t);
    };
  }, [open, step, measure]);

  const next = useCallback(() => (index < steps.length - 1 ? setIndex(index + 1) : onClose()), [index, steps.length, onClose]);
  const prev = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') return onClose();
    if (e.key === 'ArrowRight') return next();
    if (e.key === 'ArrowLeft') return prev();
    if (e.key === 'Tab') {
      const items = dialogRef.current?.querySelectorAll<HTMLElement>('button');
      if (!items || items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  if (!open || !step || typeof document === 'undefined') return null;

  const isLast = index === steps.length - 1;
  const progress = ((index + 1) / steps.length) * 100;

  return createPortal(
    <div className="tour-layer" onKeyDown={onKeyDown}>
      {/* Capa que bloquea la interacción con la interfaz mientras dura el recorrido */}
      <div className="tour-blocker" onClick={(e) => e.stopPropagation()} />
      {rect ? (
        <div
          className="tour-spotlight"
          style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }}
          aria-hidden="true"
        />
      ) : (
        <div className="tour-dim" aria-hidden="true" />
      )}
      <div
        ref={dialogRef}
        className="tour-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
        style={dialogPosition(rect)}
      >
        <div className="tour-progress" aria-hidden="true">
          <span style={{ width: `${progress}%` }} />
        </div>
        <p className="tour-count" aria-live="polite">
          Paso {index + 1} de {steps.length}
        </p>
        <h2 id="tour-title">{step.title}</h2>
        <p id="tour-body">{step.body}</p>
        {step.action && (
          <p className="tour-action">
            <strong>Qué hacer:</strong> {step.action}
          </p>
        )}
        <div className="tour-buttons">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Omitir
          </button>
          <span className="spacer" />
          <button type="button" className="btn btn-secondary" onClick={prev} disabled={index === 0}>
            Anterior
          </button>
          <button type="button" className="btn btn-primary" data-primary onClick={next}>
            {isLast ? 'Finalizar' : 'Siguiente'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Coloca el diálogo debajo o encima del elemento resaltado; en móvil se acopla abajo (CSS). */
function dialogPosition(rect: Rect | null): React.CSSProperties {
  if (typeof window === 'undefined' || !rect || window.innerWidth < 640) return {};
  const width = 380;
  const left = Math.min(Math.max(16, rect.left), window.innerWidth - width - 16);
  const below = rect.top + rect.height + 12;
  if (below + 240 < window.innerHeight) return { top: below, left, width };
  return { top: Math.max(16, rect.top - 252), left, width };
}
