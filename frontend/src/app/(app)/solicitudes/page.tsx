'use client';

import { FormEvent, useEffect, useState } from 'react';
import { ExpedienteDrawer } from '@/components/ExpedienteDrawer';
import { ExpedientesTabla } from '@/components/ExpedientesTabla';
import { Modal } from '@/components/Modal';
import { HelpButton } from '@/components/tour/HelpButton';
import { apiGet, apiSend } from '@/lib/api';
import { Catalogo, TipoExpediente } from '@/lib/expedientes';
import { useSession } from '@/lib/session';

const TOUR = [
  { target: 'nueva', title: 'Nueva solicitud', body: 'Inicie aquí el trámite de su certificado provisional o título. No necesita acudir a la universidad.', action: 'Pulse «Nueva solicitud».' },
  { target: 'filtros', title: 'Buscar y filtrar', body: 'Busque por código de seguimiento o filtre por estado.' },
  { target: 'tabla', title: 'Sus solicitudes', body: 'Cada fila muestra el estado con el color del semáforo: amarillo en proceso, rojo requiere su acción, verde listo.', action: 'Pulse una fila para ver documentos y seguimiento.' },
  { target: 'paginacion', title: 'Paginación', body: 'Navegue entre páginas si tiene muchas solicitudes.' },
];

export default function SolicitudesPage() {
  const { me } = useSession();
  const [catalogo, setCatalogo] = useState<Catalogo | null>(null);
  const [nuevaOpen, setNuevaOpen] = useState(false);
  const [tipo, setTipo] = useState<TipoExpediente>('CERTIFICADO_PROVISIONAL');
  const [carrera, setCarrera] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [recarga, setRecarga] = useState(0);

  // Enlace directo desde el panel de seguimiento: /solicitudes?abrir=<id>
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('abrir');
    if (id) setAbierto(id);
  }, []);

  useEffect(() => {
    apiGet<Catalogo>('/catalogo').then(setCatalogo).catch((e) => setError((e as Error).message));
  }, []);

  async function crear(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const exp = await apiSend<{ id: string }>('POST', '/expedientes', { tipo, carrera });
      setNuevaOpen(false);
      setCarrera('');
      setRecarga((r) => r + 1);
      setAbierto(exp.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (me?.role !== 'GRADUADO') return <div className="alert alert-error">Esta sección es solo para graduados.</div>;
  const requisitos = catalogo?.tipos.find((t) => t.codigo === tipo)?.requisitos ?? [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1 style={{ fontSize: 20 }}>Mis solicitudes</h1>
          <p>Trámites de certificados y títulos con su estado en tiempo real</p>
        </div>
        <span className="spacer" />
        <HelpButton steps={TOUR} />
        <button type="button" className="btn btn-primary" onClick={() => { setError(''); setNuevaOpen(true); }} data-tour="nueva">
          + Nueva solicitud
        </button>
      </div>
      {error && !nuevaOpen && <div className="alert alert-error">{error}</div>}
      <ExpedientesTabla mostrarGraduado={false} recarga={recarga} onOpen={setAbierto} />

      <Modal
        open={nuevaOpen}
        title="Nueva solicitud"
        onClose={() => setNuevaOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setNuevaOpen(false)} disabled={busy}>Cancelar</button>
            <button type="submit" form="nueva-form" className="btn btn-primary" disabled={busy || !carrera}>{busy ? 'Creando…' : 'Crear solicitud'}</button>
          </>
        }
      >
        <form id="nueva-form" onSubmit={crear}>
          {error && <div className="alert alert-error" role="alert">{error}</div>}
          <div className="field">
            <label htmlFor="tipo">Trámite</label>
            <select id="tipo" value={tipo} onChange={(e) => setTipo(e.target.value as TipoExpediente)}>
              {catalogo?.tipos.map((t) => <option key={t.codigo} value={t.codigo}>{t.nombre}</option>)}
            </select>
            {tipo === 'TITULO_DEFINITIVO' && (
              <span className="hint">El título definitivo solo se entrega después de su registro oficial.</span>
            )}
          </div>
          <div className="field">
            <label htmlFor="carrera">Carrera</label>
            <select id="carrera" value={carrera} onChange={(e) => setCarrera(e.target.value)} required>
              <option value="">Seleccione…</option>
              {catalogo?.carreras.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <p className="hint" style={{ marginBottom: 4 }}>Documentos que deberá subir:</p>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {requisitos.map((r) => <li key={r.codigo}>{r.nombre}{r.obligatorio ? '' : ' (opcional)'}</li>)}
          </ul>
        </form>
      </Modal>

      {abierto && (
        <ExpedienteDrawer id={abierto} role="GRADUADO" onClose={() => setAbierto(null)} onChanged={() => setRecarga((r) => r + 1)} />
      )}
    </>
  );
}
