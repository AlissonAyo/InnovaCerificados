/** Logotipo propio del prototipo (no institucional): escudo con marca de verificación. */
export function Logotipo() {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <path fill="currentColor" d="M50 4 88 18v28c0 24-16 42-38 50C28 88 12 70 12 46V18Z" />
      <path fill="none" stroke="#fff" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" d="m32 50 12 12 24-26" />
    </svg>
  );
}

/** Marca: logotipo y nombre del sistema. */
export function Marca({ detalle = true }: { detalle?: boolean }) {
  return (
    <span className="marca">
      <Logotipo />
      <span className="nombre">
        <strong>Certificados académicos</strong>
        {detalle && <small>Universidad · entorno de laboratorio</small>}
      </span>
    </span>
  );
}
