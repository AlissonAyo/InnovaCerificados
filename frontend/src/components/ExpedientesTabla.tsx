'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiGet } from '@/lib/api';
import { Estado, ESTADO_LABEL, ExpedienteFila, fmtFecha, Pagina, TIPO_LABEL } from '@/lib/expedientes';
import { EstadoBadge } from './Semaforo';

/** Tabla compacta con búsqueda, filtro por estado y paginación (datos ya filtrados por rol en el servidor). */
export function ExpedientesTabla({ mostrarGraduado, recarga, onOpen }: { mostrarGraduado: boolean; recarga: number; onOpen: (id: string) => void }) {
  const [data, setData] = useState<Pagina<ExpedienteFila> | null>(null);
  const [estado, setEstado] = useState<Estado | ''>('');
  const [q, setQ] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');

  // Espera a que el usuario deje de escribir antes de consultar.
  useEffect(() => {
    const t = setTimeout(() => {
      setBusqueda(q.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ page: String(page), pageSize: '10' });
    if (estado) params.set('estado', estado);
    if (busqueda) params.set('q', busqueda);
    try {
      setData(await apiGet<Pagina<ExpedienteFila>>(`/expedientes?${params}`));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [page, estado, busqueda]);

  useEffect(() => {
    void load();
  }, [load, recarga]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const cols = mostrarGraduado ? 6 : 5;

  return (
    <div className="card">
      <div className="toolbar" data-tour="filtros">
        <input type="search" placeholder={mostrarGraduado ? 'Buscar por código o graduado' : 'Buscar por código'} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar" maxLength={80} />
        <select value={estado} onChange={(e) => { setEstado(e.target.value as Estado | ''); setPage(1); }} aria-label="Filtrar por estado">
          <option value="">Todos los estados</option>
          {(Object.keys(ESTADO_LABEL) as Estado[]).map((e) => (
            <option key={e} value={e}>{ESTADO_LABEL[e]}</option>
          ))}
        </select>
      </div>
      {error && <div className="alert alert-error" style={{ margin: 12 }}>{error}</div>}
      <div className="table-wrap" data-tour="tabla">
        <table>
          <thead>
            <tr>
              <th>Código</th>
              {mostrarGraduado && <th>Graduado</th>}
              <th>Trámite</th>
              <th>Estado</th>
              <th>Docs.</th>
              <th>Actualizado</th>
            </tr>
          </thead>
          <tbody>
            {!data && <tr><td colSpan={cols}>Cargando…</td></tr>}
            {data?.items.length === 0 && (
              <tr><td colSpan={cols} className="empty">No hay expedientes con estos filtros.</td></tr>
            )}
            {data?.items.map((e) => (
              <tr
                key={e.id}
                className="clickable"
                tabIndex={0}
                onClick={() => onOpen(e.id)}
                onKeyDown={(k) => (k.key === 'Enter' || k.key === ' ') && (k.preventDefault(), onOpen(e.id))}
                aria-label={`Abrir expediente ${e.codigo}`}
              >
                <td><strong>{e.codigo}</strong></td>
                {mostrarGraduado && <td>{e.graduado.fullName}</td>}
                <td>{TIPO_LABEL[e.tipo]}<div className="hint">{e.carrera}</div></td>
                <td><EstadoBadge estado={e.estado} /></td>
                <td>{e._count.documentos}</td>
                <td>{fmtFecha(e.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="pagination" data-tour="paginacion">
        <span>{data ? `${data.total} expediente(s)` : ''}</span>
        <span className="spacer" />
        <button type="button" className="btn btn-secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</button>
        <span>Página {page} de {pages}</span>
        <button type="button" className="btn btn-secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Siguiente</button>
      </div>
    </div>
  );
}
