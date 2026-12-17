'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, apiUpload } from '@/lib/api';
import { DocumentoInfo, ExpedienteDetalle, fmtFecha, fmtTamano, Requisito, TIPO_LABEL } from '@/lib/expedientes';
import { Role } from '@/lib/session';
import { Drawer, Tabs } from './Drawer';
import { Modal } from './Modal';
import { EstadoBadge, Semaforo } from './Semaforo';
import { SecureViewer } from './SecureViewer';
import { HelpButton } from './tour/HelpButton';

type Tab = 'documentos' | 'seguimiento';

const DOC_ESTADO: Record<DocumentoInfo['estado'], string> = { PENDIENTE: 'Pendiente de revisión', ACEPTADO: 'Aceptado', OBSERVADO: 'Observado' };

const TOUR_GRADUADO = [
  { target: 'tab-documentos', title: 'Documentos', body: 'Solo se piden los documentos que la universidad no tiene; sus notas y créditos se consultan en los registros institucionales.' },
  { target: 'req-0', title: 'Subir un documento', body: 'Se aceptan PDF, PNG o JPG de hasta 5 MB. Cada archivo pasa por un análisis antimalware antes de guardarse cifrado.', action: 'Pulse «Subir» y elija el archivo.' },
  { target: 'enviar', title: 'Enviar la solicitud', body: 'Cuando estén los documentos obligatorios, envíe la solicitud. Se asigna un operador y ya no podrá modificarla salvo que le pidan correcciones.', action: 'Pulse «Enviar solicitud».' },
  { target: 'tab-seguimiento', title: 'Seguimiento', body: 'El semáforo muestra en qué etapa está su trámite, sin tener que acudir a la universidad.' },
];
const TOUR_PERSONAL = [
  { target: 'tab-documentos', title: 'Documentos del expediente', body: 'Lista de documentos aportados por el graduado, incluidas las versiones reemplazadas.' },
  { target: 'ver-0', title: 'Visor seguro', body: 'Los documentos se abren solo en el visor protegido: sin descarga y con su identidad como marca de agua.', action: 'Pulse «Ver» para revisar un documento.' },
  { target: 'tab-seguimiento', title: 'Seguimiento', body: 'Historial de estados con fechas y responsables.' },
];

export function ExpedienteDrawer({ id, role, onClose, onChanged }: { id: string; role: Role; onClose: () => void; onChanged: () => void }) {
  const [exp, setExp] = useState<ExpedienteDetalle | null>(null);
  const [tab, setTab] = useState<Tab>('documentos');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [subiendo, setSubiendo] = useState<string | null>(null);
  const [visor, setVisor] = useState<DocumentoInfo | null>(null);
  const [confirmEnviar, setConfirmEnviar] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const pendingTipo = useRef<string>('');

  const load = useCallback(async () => {
    try {
      setExp(await apiGet<ExpedienteDetalle>(`/expedientes/${id}`));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const esGraduado = role === 'GRADUADO';
  const editable = esGraduado && exp && (exp.estado === 'BORRADOR' || exp.estado === 'PENDIENTE_DOCUMENTACION');

  function elegirArchivo(tipo: string) {
    pendingTipo.current = tipo;
    fileRef.current?.click();
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setNotice('');
    if (file.size > 5 * 1024 * 1024) return setError('El archivo supera 5 MB.');
    const form = new FormData();
    form.append('tipoDocumento', pendingTipo.current);
    form.append('archivo', file);
    setSubiendo(pendingTipo.current);
    try {
      await apiUpload(`/expedientes/${id}/documentos`, form);
      setNotice('Documento recibido: pasó el análisis antimalware y se guardó cifrado.');
      await load();
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubiendo(null);
    }
  }

  async function enviar() {
    setEnviando(true);
    setError('');
    try {
      await apiSend('POST', `/expedientes/${id}/enviar`);
      setConfirmEnviar(false);
      setNotice('Solicitud enviada. Puede seguir su avance en la pestaña Seguimiento.');
      await load();
      onChanged();
    } catch (err) {
      setConfirmEnviar(false);
      setError((err as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  const vigente = (r: Requisito) => exp?.documentos.find((d) => d.tipoDocumento === r.codigo && !d.reemplazadoAt);
  const faltanObligatorios = exp ? exp.requisitos.some((r) => r.obligatorio && !vigente(r)) : true;
  let verIndex = 0;

  return (
    <Drawer
      open
      title={exp ? exp.codigo : 'Cargando…'}
      subtitle={exp && <>{TIPO_LABEL[exp.tipo]} · {exp.carrera}</>}
      actions={exp && <><EstadoBadge estado={exp.estado} /><HelpButton steps={esGraduado ? TOUR_GRADUADO : TOUR_PERSONAL} /></>}
      onClose={onClose}
    >
      <Tabs<Tab> tabs={[{ id: 'documentos', label: 'Documentos' }, { id: 'seguimiento', label: 'Seguimiento' }]} value={tab} onChange={setTab} />
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {notice && <div className="alert alert-info" role="status">{notice}</div>}
      <input ref={fileRef} type="file" accept="application/pdf,image/png,image/jpeg" className="sr-only" onChange={onFile} tabIndex={-1} aria-hidden="true" />

      {exp && tab === 'documentos' && (
        <>
          {!esGraduado && (
            <p className="muted" style={{ marginTop: 0 }}>
              Graduado: <strong>{exp.graduado.fullName}</strong> · Enviado: {fmtFecha(exp.enviadoAt)}
            </p>
          )}
          <div className="req-list">
            {exp.requisitos.map((r, i) => {
              const actual = vigente(r);
              const previas = exp.documentos.filter((d) => d.tipoDocumento === r.codigo && d.reemplazadoAt);
              const verTarget = actual ? `ver-${verIndex++}` : undefined;
              return (
                <div className="req" key={r.codigo} data-tour={`req-${i}`}>
                  <div className="req-info">
                    <strong>
                      {r.nombre}
                      <span className={`tag${r.obligatorio ? '' : ' tag-opt'}`}>{r.obligatorio ? 'Obligatorio' : 'Opcional'}</span>
                    </strong>
                    <span className="hint">{r.descripcion}</span>
                    {actual ? (
                      <span className="hint">
                        {actual.nombreOriginal} · v{actual.version} · {actual.paginas} pág. · {fmtTamano(actual.tamano)} · {DOC_ESTADO[actual.estado]}
                      </span>
                    ) : (
                      <span className="hint">Sin archivo</span>
                    )}
                    {!esGraduado && previas.length > 0 && (
                      <span className="hint">Versiones anteriores conservadas: {previas.map((p) => `v${p.version}`).join(', ')}</span>
                    )}
                  </div>
                  <div className="req-actions">
                    {actual && (
                      <button type="button" className="btn btn-secondary" onClick={() => setVisor(actual)} data-tour={verTarget}>
                        Ver
                      </button>
                    )}
                    {editable && (
                      <button type="button" className="btn btn-primary" onClick={() => elegirArchivo(r.codigo)} disabled={subiendo !== null}>
                        {subiendo === r.codigo ? 'Analizando…' : actual ? 'Reemplazar' : 'Subir'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {esGraduado && exp.estado === 'BORRADOR' && (
            <div style={{ marginTop: 16, display: 'flex', alignItems: 'center', gap: 10 }}>
              <button type="button" className="btn btn-primary" disabled={faltanObligatorios} onClick={() => setConfirmEnviar(true)} data-tour="enviar">
                Enviar solicitud
              </button>
              {faltanObligatorios && <span className="hint">Suba los documentos obligatorios para poder enviar.</span>}
            </div>
          )}
        </>
      )}

      {exp && tab === 'seguimiento' && <Semaforo exp={exp} />}

      <Modal
        open={confirmEnviar}
        title="¿Enviar la solicitud?"
        onClose={() => setConfirmEnviar(false)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirmEnviar(false)} disabled={enviando}>Cancelar</button>
            <button type="button" className="btn btn-primary" onClick={enviar} disabled={enviando}>{enviando ? 'Enviando…' : 'Enviar'}</button>
          </>
        }
      >
        Después de enviarla no podrá cambiar los documentos, salvo que el operador le pida correcciones.
      </Modal>

      {visor && <SecureViewer documentoId={visor.id} titulo={`${visor.nombreOriginal} (v${visor.version})`} onClose={() => setVisor(null)} />}
    </Drawer>
  );
}
