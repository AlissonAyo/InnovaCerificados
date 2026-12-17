'use client';

import { useEffect, useState } from 'react';
import { HelpButton } from '@/components/tour/HelpButton';
import { apiGet } from '@/lib/api';
import { fmtFecha } from '@/lib/expedientes';
import { ROLE_LABEL, Role, useSession } from '@/lib/session';

interface Acceso {
  fecha: string;
  segundos: number | null;
  paginas: number[];
  quien: string;
  rol: Role;
  documento: string;
  expediente: string;
}

const TOUR = [
  { target: 'tabla-accesos', title: 'Quién vio sus documentos', body: 'Cada vez que alguien abre uno de sus documentos en el visor seguro queda registrado: persona, rol, fecha, páginas y tiempo de consulta.' },
  { target: 'derechos', title: 'Sus derechos', body: 'Si ve un acceso que no corresponde a su trámite, puede solicitar información o rectificación a la universidad (Ley Orgánica de Protección de Datos Personales).' },
];

export default function MisAccesosPage() {
  const { me } = useSession();
  const [rows, setRows] = useState<Acceso[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    apiGet<Acceso[]>('/mis-accesos').then(setRows).catch((e) => setError((e as Error).message));
  }, []);

  if (me?.role !== 'GRADUADO') return <div className="alert alert-error">Sección solo para graduados.</div>;

  return (
    <>
      <div className="page-head">
        <div>
          <h1 style={{ fontSize: 20 }}>Accesos a mis datos</h1>
          <p>Registro de consultas a los documentos que usted aportó</p>
        </div>
        <span className="spacer" />
        <HelpButton steps={TOUR} />
      </div>
      {error && <div className="alert alert-error">{error}</div>}
      <div className="card">
        <div className="table-wrap" data-tour="tabla-accesos">
          <table>
            <thead>
              <tr><th>Fecha</th><th>Quién</th><th>Documento</th><th>Expediente</th><th>Páginas</th><th>Duración</th></tr>
            </thead>
            <tbody>
              {rows === null && <tr><td colSpan={6}>Cargando…</td></tr>}
              {rows?.length === 0 && <tr><td colSpan={6} className="empty">Nadie ha consultado aún sus documentos.</td></tr>}
              {rows?.map((a, i) => (
                <tr key={i}>
                  <td>{fmtFecha(a.fecha)}</td>
                  <td>{a.quien}<div className="hint">{ROLE_LABEL[a.rol]}</div></td>
                  <td>{a.documento}</td>
                  <td>{a.expediente}</td>
                  <td>{a.paginas.length ? a.paginas.join(', ') : '—'}</td>
                  <td>{a.segundos === null ? 'En curso o sin cierre' : `${a.segundos} s`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p className="hint" data-tour="derechos">
        Sus documentos solo los ven el operador asignado a su trámite y el certificador, en un visor sin descarga y con su identidad como marca de agua. Si detecta un acceso indebido, comuníquelo a la universidad.
      </p>
    </>
  );
}
