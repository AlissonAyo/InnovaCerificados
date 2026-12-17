'use client';

import { useCallback, useEffect, useState } from 'react';
import { ExpedienteDrawer } from '@/components/ExpedienteDrawer';
import { HelpButton } from '@/components/tour/HelpButton';
import { apiGet } from '@/lib/api';
import { fmtFecha } from '@/lib/expedientes';
import { useSession } from '@/lib/session';

interface Pendiente {
  id: string;
  tipo: 'CORRECCION' | 'REVOCACION';
  campo: 'NOMBRE' | 'CARRERA' | null;
  valorAnterior: string | null;
  valorPropuesto: string | null;
  motivo: string;
  createdAt: string;
  solicitanteId: string;
  revisorId: string | null;
  expediente: { id: string; codigo: string; carrera: string; graduado: { fullName: string } };
  solicitante: { fullName: string; role: string };
}

const TOUR = [
  { target: 'tabla-cambios', title: 'Cambios pendientes', body: 'Correcciones por revisar (operador) o correcciones y revocaciones listas para decidir (certificador).' },
  { target: 'abrir-0', title: 'Abrir el expediente', body: 'Se abre el panel del expediente en la pestaña Certificado, donde se revisa o decide la solicitud.', action: 'Pulse «Abrir».' },
];

export default function CambiosPage() {
  const { me } = useSession();
  const [rows, setRows] = useState<Pendiente[] | null>(null);
  const [error, setError] = useState('');
  const [abierto, setAbierto] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await apiGet<Pendiente[]>('/cambios/pendientes'));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (me?.role !== 'OPERADOR' && me?.role !== 'CERTIFICADOR') return <div className="alert alert-error">Sección solo para el personal académico.</div>;
  const role = me.role;

  return (
    <>
      <div className="page-head">
        <div>
          <h1 style={{ fontSize: 20 }}>Cambios pendientes</h1>
          <p>{role === 'OPERADOR' ? 'Correcciones solicitadas por graduados de sus expedientes' : 'Correcciones y revocaciones listas para su decisión'}</p>
        </div>
        <span className="spacer" />
        <HelpButton steps={TOUR} />
      </div>
      {error && <div className="alert alert-error">{error}</div>}
      <div className="card">
        <div className="table-wrap" data-tour="tabla-cambios">
          <table>
            <thead>
              <tr><th>Expediente</th><th>Solicitud</th><th>Motivo</th><th>Solicitante</th><th>Fecha</th><th></th></tr>
            </thead>
            <tbody>
              {rows === null && <tr><td colSpan={6}>Cargando…</td></tr>}
              {rows?.length === 0 && <tr><td colSpan={6} className="empty">No hay solicitudes pendientes.</td></tr>}
              {rows?.map((r, i) => (
                <tr key={r.id}>
                  <td><strong>{r.expediente.codigo}</strong><div className="hint">{r.expediente.graduado.fullName}</div></td>
                  <td>{r.tipo === 'CORRECCION' ? <>Corrección: «{r.valorAnterior}» → «{r.valorPropuesto}»</> : 'Revocación'}</td>
                  <td>{r.motivo}</td>
                  <td>{r.solicitante.fullName}</td>
                  <td>{fmtFecha(r.createdAt)}</td>
                  <td className="actions">
                    {role === 'CERTIFICADOR' && (r.solicitanteId === me.id || r.revisorId === me.id) ? (
                      <span className="hint">Lo decide otro certificador</span>
                    ) : (
                      <button type="button" className="btn btn-primary" data-tour={`abrir-${i}`} onClick={() => setAbierto(r.expediente.id)}>Abrir</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {abierto && <ExpedienteDrawer id={abierto} role={role} onClose={() => setAbierto(null)} onChanged={load} />}
    </>
  );
}
