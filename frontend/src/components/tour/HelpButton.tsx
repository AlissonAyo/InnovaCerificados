'use client';

import { useState } from 'react';
import { Tour, TourStep } from './Tour';

/** Botón de ayuda de cada sección: inicia el tutorial interactivo de esa pantalla. */
export function HelpButton({ steps, label = 'Ayuda' }: { steps: TourStep[]; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-help" onClick={() => setOpen(true)} aria-haspopup="dialog">
        <span aria-hidden="true">?</span> {label}
      </button>
      <Tour steps={steps} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
