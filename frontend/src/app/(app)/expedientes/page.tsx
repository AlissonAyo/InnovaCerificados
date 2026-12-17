'use client';

import { useEffect, useState } from 'react';
import { ExpedienteDrawer } from '@/components/ExpedienteDrawer';
import { ExpedientesTabla } from '@/components/ExpedientesTabla';
import { HelpButton } from '@/components/tour/HelpButton';
import { useSession } from '@/lib/session';

const TOUR_OPERADOR = [
  { target: 'filtros', title: 'Buscar y filtrar', body: 'Busque por código o nombre del graduado y filtre por estado.' },
  { target: 'tabla', title: 'Expedientes asignados', body: 'Solo ve los expedientes que el sistema le asignó. El servidor bloquea el acceso a los demás.', action: 'Pulse una fila para abrir el expediente.' },
  { target: 'paginacion', title: 'Paginación', body: 'Se muestran 10 expedientes por página.' },
];
const TOUR_CERTIFICADOR = [
  { target: 'filtros', title: 'Buscar y filtrar', body: 'Busque por código o nombre del graduado y filtre por estado.' },
  { target: 'tabla', title: 'Expedientes por aprobar', body: 'Aquí aparecen los expedientes que el operador ya revisó y llegaron a la etapa de aprobación.', action: 'Pulse una fila para abrir el expediente.' },
  { target: 'paginacion', title: 'Paginación', body: 'Se muestran 10 expedientes por página.' },
];

export default function ExpedientesPage() {
  const { me } = useSession();
  const [abierto, setAbierto] = useState<string | null>(null);
  const [recarga, setRecarga] = useState(0);

  // Enlace directo desde el panel de seguimiento: /expedientes?abrir=<id>
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('abrir');
    if (id) setAbierto(id);
  }, []);
  if (me?.role !== 'OPERADOR' && me?.role !== 'CERTIFICADOR') {
    return <div className="alert alert-error">Esta sección es solo para el personal académico.</div>;
  }
  const operador = me.role === 'OPERADOR';
  return (
    <>
      <div className="page-head">
        <div>
          <h1 style={{ fontSize: 20 }}>{operador ? 'Expedientes asignados' : 'Expedientes por aprobar'}</h1>
          <p>{operador ? 'Revise los documentos aportados por los graduados' : 'Expedientes que llegaron a la etapa de aprobación'}</p>
        </div>
        <span className="spacer" />
        <HelpButton steps={operador ? TOUR_OPERADOR : TOUR_CERTIFICADOR} />
      </div>
      <ExpedientesTabla mostrarGraduado recarga={recarga} onOpen={setAbierto} />
      {abierto && <ExpedienteDrawer id={abierto} role={me.role} onClose={() => setAbierto(null)} onChanged={() => setRecarga((r) => r + 1)} />}
    </>
  );
}
