'use client';

import { ReactNode, useEffect, useState } from 'react';
import { FileSignature, ScrollText, ShieldCheck } from 'lucide-react';
import { Marca } from './Marca';

const VALORES = [
  { icono: FileSignature, titulo: 'Firma en HSM con sello de tiempo', texto: 'Cada certificado se firma con una clave que nunca sale del HSM y lleva un sello de tiempo RFC 3161.' },
  { icono: ShieldCheck, titulo: 'Verificación independiente', texto: 'Cualquier tercero comprueba la firma, la integridad y la vigencia sin depender del PDF recibido.' },
  { icono: ScrollText, titulo: 'Todo queda en auditoría', texto: 'Accesos, decisiones, firmas y descargas se registran con integridad encadenada.' },
] as const;

const PALABRAS = ['auténticos', 'verificables', 'protegidos'];

/** Palabra que rota en el lema (respeta movimiento reducido: queda fija). */
function Rotativa() {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => setI((x) => (x + 1) % PALABRAS.length), 2600);
    return () => clearInterval(t);
  }, []);
  return <span className="acceso-rota" aria-live="off">{PALABRAS[i]}</span>;
}

/** Pantallas de acceso: panel de la marca a la izquierda (escritorio) y formulario a la derecha. */
export function Acceso({ children }: { children: ReactNode }) {
  return (
    <div className="acceso">
      <div className="acceso-panel-wrap">
        <aside className="acceso-panel">
          <div className="acceso-figuras" aria-hidden="true">
            <span className="f1" />
            <span className="f2" />
            <span className="f3" />
          </div>
          <Marca />
          <div className="acceso-centro">
            <p className="acceso-lema">
              Certificados
              <br />
              académicos
              <br />
              <Rotativa />
              <span className="acento">.</span>
            </p>
            <ul className="acceso-valores">
              {VALORES.map(({ icono: Icono, titulo, texto }) => (
                <li key={titulo}>
                  <span className="acceso-icono"><Icono aria-hidden="true" /></span>
                  <p>
                    <strong>{titulo}</strong>
                    {texto}
                  </p>
                </li>
              ))}
            </ul>
          </div>
          <p className="acceso-pie">Entorno de laboratorio · Solo datos sintéticos · Sin validez legal</p>
        </aside>
      </div>
      <main className="acceso-form">{children}</main>
    </div>
  );
}
