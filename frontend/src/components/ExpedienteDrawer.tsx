'use client';

import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, apiUpload } from '@/lib/api';
import { RecursoDescarga } from './descarga';
import { DocumentoInfo, ExpedienteDetalle, fmtFecha, fmtTamano, OBS_LABEL, Observacion, Requisito, TIPO_LABEL } from '@/lib/expedientes';
import { Role, useSession } from '@/lib/session';
import { CambiosPanel } from './CambiosPanel';
import { Drawer, Tabs } from './Drawer';
import { Modal } from './Modal';
import { EstadoBadge, Semaforo } from './Semaforo';
import { SecureViewer } from './SecureViewer';
import { HelpButton } from './tour/HelpButton';

type Tab = 'documentos' | 'validacion' | 'certificado' | 'seguimiento';

const DOC_ESTADO: Record<DocumentoInfo['estado'], string> = { PENDIENTE: 'Pendiente de revisión', ACEPTADO: 'Aceptado', OBSERVADO: 'Observado' };

const TOUR_GRADUADO = [
  { target: 'tab-documentos', title: 'Documentos', body: 'Solo se piden los documentos que la universidad no tiene; sus notas y créditos se consultan en los registros institucionales.' },
  { target: 'req-0', title: 'Subir o corregir', body: 'Se aceptan PDF, PNG o JPG de hasta 5 MB. Cada archivo pasa por antimalware y se guarda cifrado. Si el operador lo observa, aquí verá el motivo.', action: 'Pulse «Subir» o «Reemplazar».' },
  { target: 'acciones', title: 'Enviar o reenviar', body: 'Envíe la solicitud cuando tenga los documentos obligatorios. Si le piden correcciones, atienda cada observación y pulse «Reenviar a revisión».' },
  { target: 'tab-validacion', title: 'Validación académica', body: 'Resultado de la comprobación automática de créditos, prácticas, vinculación e idioma contra los registros de la universidad.' },
  { target: 'tab-seguimiento', title: 'Seguimiento', body: 'El semáforo muestra la etapa actual de su trámite sin tener que acudir a la universidad. Aquí también está su constancia de recepción firmada.' },
  { target: 'tab-certificado', title: 'Su certificado', body: 'Cuando esté disponible, descárguelo desde aquí. Cada descarga usa un enlace personal de un solo uso que caduca en 5 minutos.' },
];
const TOUR_OPERADOR = [
  { target: 'ver-0', title: 'Revisar en el visor seguro', body: 'Abra cada documento en el visor protegido: sin descarga y con su identidad como marca de agua.', action: 'Pulse «Ver».' },
  { target: 'decidir-0', title: 'Aceptar u observar', body: 'Acepte el documento si es correcto. Si no, regístrele una observación con el motivo: el graduado la verá en su portal.', action: 'Pulse «Aceptar» u «Observar».' },
  { target: 'obs-general', title: 'Observación general', body: 'Para inconsistencias que no son de un documento concreto (por ejemplo, un dato personal).' },
  { target: 'acciones', title: 'Decidir', body: '«Solicitar correcciones» devuelve el expediente al graduado. «Enviar a aprobación» exige todos los documentos aceptados y ninguna observación pendiente.' },
  { target: 'tab-validacion', title: 'Validación académica', body: 'Reglas evaluadas contra el registro académico. Si alguna falla, el certificador no podrá aprobar.' },
];
const TOUR_CERTIFICADOR = [
  { target: 'ver-0', title: 'Visor seguro', body: 'Puede consultar los documentos aceptados por el operador, sin descarga y con su identidad como marca de agua.' },
  { target: 'tab-validacion', title: 'Validación académica', body: 'Compruebe que todas las reglas se cumplen. Si alguna falla, el servidor no permite aprobar.' },
  { target: 'acciones', title: 'Decidir', body: 'Apruebe la emisión o devuélvala con un motivo para que el graduado la subsane. Cada decisión pide un código MFA nuevo y queda registrada.', action: 'Pulse «Aprobar emisión» o «Devolver».' },
  { target: 'tab-seguimiento', title: 'Seguimiento', body: 'Historial completo: quién revisó, qué se observó, quién decidió y cuándo.' },
];

type Accion = 'correcciones' | 'aprobacion' | 'enviar' | 'reenviar';
const ACCION_INFO: Record<Accion, { titulo: string; texto: string; boton: string; url: (id: string) => string; ok: string }> = {
  enviar: { titulo: '¿Enviar la solicitud?', texto: 'Después de enviarla no podrá cambiar los documentos, salvo que el operador le pida correcciones.', boton: 'Enviar', url: (id) => `/expedientes/${id}/enviar`, ok: 'Solicitud enviada y validada automáticamente.' },
  reenviar: { titulo: '¿Reenviar a revisión?', texto: 'El operador revisará de nuevo los documentos y sus respuestas.', boton: 'Reenviar', url: (id) => `/expedientes/${id}/reenviar`, ok: 'Correcciones enviadas.' },
  correcciones: { titulo: '¿Solicitar correcciones?', texto: 'El expediente vuelve al graduado con las observaciones abiertas. El semáforo le mostrará que debe actuar.', boton: 'Solicitar correcciones', url: (id) => `/expedientes/${id}/solicitar-correcciones`, ok: 'Se solicitaron correcciones al graduado.' },
  aprobacion: { titulo: '¿Enviar a aprobación?', texto: 'El expediente pasa al certificador. Usted ya no podrá modificarlo.', boton: 'Enviar a aprobación', url: (id) => `/expedientes/${id}/enviar-aprobacion`, ok: 'Expediente enviado al certificador.' },
};

type TextoModal = { tipo: 'observarDoc'; doc: DocumentoInfo } | { tipo: 'observarExp' } | { tipo: 'responder'; obs: Observacion };

export function ExpedienteDrawer({ id, role, onClose, onChanged }: { id: string; role: Role; onClose: () => void; onChanged: () => void }) {
  const { me } = useSession();
  const [exp, setExp] = useState<ExpedienteDetalle | null>(null);
  const [tab, setTab] = useState<Tab>('documentos');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [subiendo, setSubiendo] = useState<string | null>(null);
  const [visor, setVisor] = useState<DocumentoInfo | null>(null);
  const [accion, setAccion] = useState<Accion | null>(null);
  const [textoModal, setTextoModal] = useState<TextoModal | null>(null);
  const [texto, setTexto] = useState('');
  const [decision, setDecision] = useState<'aprobar' | 'devolver' | null>(null);
  const [codigoMfa, setCodigoMfa] = useState('');
  const [motivo, setMotivo] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const pendingTipo = useRef('');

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
  const esOperador = role === 'OPERADOR';
  const editable = esGraduado && exp && (exp.estado === 'BORRADOR' || exp.estado === 'PENDIENTE_DOCUMENTACION');
  const revisando = esOperador && exp?.estado === 'EN_REVISION';
  const corrigiendo = esGraduado && exp?.estado === 'PENDIENTE_DOCUMENTACION';
  const decidiendo = role === 'CERTIFICADOR' && exp?.estado === 'PENDIENTE_APROBACION';

  /** Ejecuta una acción del servidor, muestra el resultado y recarga. */
  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
      setNotice(ok);
      await load();
      onChanged();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  function elegirArchivo(tipo: string) {
    pendingTipo.current = tipo;
    fileRef.current?.click();
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return setError('El archivo supera 5 MB.');
    const form = new FormData();
    form.append('tipoDocumento', pendingTipo.current);
    form.append('archivo', file);
    setSubiendo(pendingTipo.current);
    await run(() => apiUpload(`/expedientes/${id}/documentos`, form), 'Documento recibido: pasó el análisis antimalware y se guardó cifrado.');
    setSubiendo(null);
  }

  async function confirmarAccion() {
    if (!accion) return;
    const info = ACCION_INFO[accion];
    await run(() => apiSend('POST', info.url(id)), info.ok);
    setAccion(null);
  }

  function abrirTexto(m: TextoModal) {
    setTexto('');
    setTextoModal(m);
  }

  async function enviarTexto(e: FormEvent) {
    e.preventDefault();
    if (!textoModal) return;
    const t = texto.trim();
    const ok =
      textoModal.tipo === 'observarDoc'
        ? await run(() => apiSend('POST', `/documentos/${textoModal.doc.id}/observar`, { texto: t }), 'Observación registrada.')
        : textoModal.tipo === 'observarExp'
          ? await run(() => apiSend('POST', `/expedientes/${id}/observaciones`, { texto: t }), 'Observación registrada.')
          : await run(() => apiSend('POST', `/observaciones/${textoModal.obs.id}/responder`, { texto: t }), 'Respuesta enviada.');
    if (ok) setTextoModal(null);
  }

  /** Pide un enlace personal de un solo uso y lo abre: el navegador descarga el PDF firmado. */
  async function descargar(recurso: RecursoDescarga, recursoId: string) {
    setError('');
    try {
      const { url } = await apiSend<{ url: string }>('POST', `/entregas/${recursoId}/enlace`, { recurso });
      window.location.assign(url);
      setNotice('Descarga iniciada. El enlace es de un solo uso y caduca en 5 minutos.');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function abrirDecision(d: 'aprobar' | 'devolver') {
    setCodigoMfa('');
    setMotivo('');
    setError('');
    setDecision(d);
  }

  async function confirmarDecision(e: FormEvent) {
    e.preventDefault();
    if (!decision) return;
    const ok =
      decision === 'aprobar'
        ? await run(() => apiSend('POST', `/expedientes/${id}/aprobar`, { codigoMfa }), 'Emisión aprobada. El certificado pasa a generación.')
        : await run(() => apiSend('POST', `/expedientes/${id}/devolver`, { codigoMfa, motivo: motivo.trim() }), 'Expediente devuelto al graduado con el motivo indicado.');
    if (ok) setDecision(null);
    else setCodigoMfa('');
  }

  if (!exp) {
    return (
      <Drawer open title="Cargando…" onClose={onClose}>
        {error && <div className="alert alert-error">{error}</div>}
      </Drawer>
    );
  }

  const vigente = (r: Requisito) => exp.documentos.find((d) => d.tipoDocumento === r.codigo && !d.reemplazadoAt);
  const versiones = (r: Requisito) => exp.documentos.filter((d) => d.tipoDocumento === r.codigo).map((d) => d.id);
  const obsDe = (r: Requisito) => exp.observaciones.filter((o) => o.documentoId && versiones(r).includes(o.documentoId));
  const generales = exp.observaciones.filter((o) => !o.documentoId);
  const faltanObligatorios = exp.requisitos.some((r) => r.obligatorio && !vigente(r));
  const tour = esGraduado ? TOUR_GRADUADO : esOperador ? TOUR_OPERADOR : TOUR_CERTIFICADOR;
  let verIdx = 0;
  let decidirIdx = 0;

  const ObsItem = ({ o }: { o: Observacion }) => (
    <li className={`obs obs-${o.estado.toLowerCase()}`}>
      <div>
        <span className="obs-estado">{OBS_LABEL[o.estado]}</span> <span className="muted">{o.autor.fullName} · {fmtFecha(o.createdAt)}</span>
      </div>
      <div>{o.texto}</div>
      {o.respuesta && <div className="obs-resp">↳ {o.respuesta}</div>}
      <div className="obs-actions">
        {corrigiendo && o.estado !== 'RESUELTA' && (
          <button type="button" className="btn btn-secondary" onClick={() => abrirTexto({ tipo: 'responder', obs: o })}>Responder</button>
        )}
        {revisando && !o.documentoId && o.estado !== 'RESUELTA' && (
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => run(() => apiSend('POST', `/observaciones/${o.id}/resolver`), 'Observación resuelta.')}>
            Marcar resuelta
          </button>
        )}
      </div>
    </li>
  );

  return (
    <Drawer
      open
      title={exp.codigo}
      subtitle={<>{TIPO_LABEL[exp.tipo]} · {exp.carrera}</>}
      actions={<><EstadoBadge estado={exp.estado} /><HelpButton steps={tour} /></>}
      onClose={onClose}
    >
      <Tabs<Tab>
        tabs={[
          { id: 'documentos', label: 'Documentos' },
          { id: 'validacion', label: 'Validación' },
          { id: 'certificado', label: 'Certificado' },
          { id: 'seguimiento', label: 'Seguimiento' },
        ]}
        value={tab}
        onChange={setTab}
      />
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {notice && <div className="alert alert-info" role="status">{notice}</div>}
      {corrigiendo && <div className="alert alert-warn">Le solicitaron correcciones: atienda cada observación y reenvíe a revisión.</div>}
      <input ref={fileRef} type="file" accept="application/pdf,image/png,image/jpeg" className="sr-only" onChange={onFile} tabIndex={-1} aria-hidden="true" />

      {tab === 'documentos' && (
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
              const obs = obsDe(r);
              return (
                <div className="req req-col" key={r.codigo} data-tour={`req-${i}`}>
                  <div className="req-row">
                    <div className="req-info">
                      <strong>
                        {r.nombre}
                        <span className={`tag${r.obligatorio ? '' : ' tag-opt'}`}>{r.obligatorio ? 'Obligatorio' : 'Opcional'}</span>
                        {actual && <span className={`tag doc-${actual.estado.toLowerCase()}`}>{DOC_ESTADO[actual.estado]}</span>}
                      </strong>
                      <span className="hint">{r.descripcion}</span>
                      <span className="hint">
                        {actual ? `${actual.nombreOriginal} · v${actual.version} · ${actual.paginas} pág. · ${fmtTamano(actual.tamano)}` : 'Sin archivo'}
                      </span>
                      {!esGraduado && previas.length > 0 && (
                        <span className="hint">Versiones anteriores conservadas: {previas.map((p) => `v${p.version}`).join(', ')}</span>
                      )}
                    </div>
                    <div className="req-actions">
                      {actual && (
                        <button type="button" className="btn btn-secondary" onClick={() => setVisor(actual)} data-tour={`ver-${verIdx++}`}>Ver</button>
                      )}
                      {revisando && actual && actual.estado !== 'ACEPTADO' && (
                        <span className="req-actions" data-tour={`decidir-${decidirIdx++}`}>
                          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(() => apiSend('POST', `/documentos/${actual.id}/aceptar`), 'Documento aceptado.')}>Aceptar</button>
                          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => abrirTexto({ tipo: 'observarDoc', doc: actual })}>Observar</button>
                        </span>
                      )}
                      {editable && (
                        <button type="button" className="btn btn-primary" onClick={() => elegirArchivo(r.codigo)} disabled={subiendo !== null}>
                          {subiendo === r.codigo ? 'Analizando…' : actual ? 'Reemplazar' : 'Subir'}
                        </button>
                      )}
                    </div>
                  </div>
                  {obs.length > 0 && <ul className="obs-list">{obs.map((o) => <ObsItem key={o.id} o={o} />)}</ul>}
                </div>
              );
            })}
          </div>

          <div className="section-head" data-tour="obs-general">
            <h3>Observaciones generales</h3>
            <span className="spacer" />
            {revisando && <button type="button" className="btn btn-secondary" onClick={() => abrirTexto({ tipo: 'observarExp' })}>+ Observación</button>}
          </div>
          {generales.length === 0 ? <p className="hint">Sin observaciones generales.</p> : <ul className="obs-list">{generales.map((o) => <ObsItem key={o.id} o={o} />)}</ul>}

          <div className="drawer-actions" data-tour="acciones">
            {esGraduado && exp.estado === 'BORRADOR' && (
              <>
                <button type="button" className="btn btn-primary" disabled={faltanObligatorios || busy} onClick={() => setAccion('enviar')}>Enviar solicitud</button>
                {faltanObligatorios && <span className="hint">Suba los documentos obligatorios para poder enviar.</span>}
              </>
            )}
            {corrigiendo && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => setAccion('reenviar')}>Reenviar a revisión</button>}
            {decidiendo && (
              <>
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => abrirDecision('devolver')}>Devolver</button>
                <button type="button" className="btn btn-primary" disabled={busy || !exp.validacion?.aprobada} onClick={() => abrirDecision('aprobar')}>Aprobar emisión</button>
                {!exp.validacion?.aprobada && <span className="hint">No se puede aprobar: hay requisitos académicos incumplidos.</span>}
              </>
            )}
            {revisando && (
              <>
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setAccion('correcciones')}>Solicitar correcciones</button>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => setAccion('aprobacion')}>Enviar a aprobación</button>
              </>
            )}
          </div>
        </>
      )}

      {tab === 'validacion' && (
        exp.validacion ? (
          <div>
            <div className={`alert ${exp.validacion.aprobada ? 'alert-info' : 'alert-warn'}`}>
              {exp.validacion.aprobada ? 'Todos los requisitos académicos se cumplen.' : 'Hay requisitos académicos sin cumplir.'} Última validación: {fmtFecha(exp.validacion.at)}
            </div>
            <ul className="rules">
              {exp.validacion.resultados.map((r) => (
                <li key={r.regla} className={r.ok ? 'ok' : 'fail'}>
                  <span aria-hidden="true">{r.ok ? '✔' : '✖'}</span>
                  <div>
                    <strong>{r.descripcion}</strong>
                    <div className="hint">{r.detalle}</div>
                  </div>
                  <span className="sr-only">{r.ok ? 'Cumple' : 'No cumple'}</span>
                </li>
              ))}
            </ul>
            <p className="hint">Fuente: registro académico institucional (en este entorno, datos sintéticos de laboratorio).</p>
          </div>
        ) : (
          <p className="muted">La validación automática se ejecuta al enviar la solicitud.</p>
        )
      )}

      {tab === 'certificado' && (
        exp.certificados.length === 0 ? (
          <p className="muted">
            {exp.estado === 'APROBADO' || exp.estado === 'EN_GENERACION'
              ? 'El certificado se está generando y firmando. Esta pestaña se actualizará al terminar.'
              : 'Aún no se ha emitido un certificado para este expediente.'}
          </p>
        ) : (
          <div data-tour="certificado">
            {exp.certificados.map((c) => (
              <div className="cert-card" key={c.id}>
                <div className="cert-head">
                  <strong>Versión {c.version}</strong>
                  <span className={`tag cert-${c.estado.toLowerCase()}`}>{c.estado === 'VIGENTE' ? 'Vigente' : c.estado === 'SUSTITUIDO' ? 'Sustituido' : 'Revocado'}</span>
                  <span className="spacer" />
                  <span className="muted">Emitido {fmtFecha(c.emitidoAt)}</span>
                </div>
                <dl className="cert-dl">
                  <dt>Código de verificación</dt><dd className="mono">{c.codigoVerificacion}</dd>
                  <dt>Huella SHA-256 del archivo</dt><dd className="mono">{c.sha256}</dd>
                  <dt>Firma electrónica</dt><dd>PAdES · {c.algoritmoFirma === 'EC' ? 'ECDSA P-256' : 'RSA 3072'} · {c.algoritmoHash.toUpperCase()}</dd>
                  <dt>Perfil criptográfico</dt><dd className="mono">{c.perfil} (política v{c.politicaVersion})</dd>
                  <dt>Certificado firmante</dt><dd>Serie <span className="mono">{c.certificadoSerie}</span></dd>
                  <dt>Sello de tiempo</dt><dd>{fmtFecha(c.selloTiempo)}</dd>
                </dl>
                {esGraduado && c.estado === 'VIGENTE' && (
                  <div className="cert-actions">
                    {exp.estado === 'DISPONIBLE' ? (
                      <button type="button" className="btn btn-primary" onClick={() => descargar('CERTIFICADO', c.id)} data-tour="descargar">
                        Descargar PDF firmado
                      </button>
                    ) : (
                      <span className="hint">
                        {exp.registroOficial?.estado === 'PENDIENTE'
                          ? 'Su título se entregará cuando se confirme su registro oficial ante el órgano rector.'
                          : 'Aún no está disponible para descarga.'}
                      </span>
                    )}
                  </div>
                )}
              </div>
            ))}
            <p className="hint">Entorno de laboratorio: firma con HSM de pruebas (SoftHSM), CA y TSA de pruebas, sin validez legal.</p>
            {me && <CambiosPanel exp={exp} role={role} userId={me.id} onChanged={() => { void load(); onChanged(); }} />}
          </div>
        )
      )}

      {tab === 'seguimiento' && (
        <>
          <Semaforo exp={exp} />
          {exp.constancia && (
            <div className="cert-card" style={{ marginTop: 14 }} data-tour="constancia">
              <div className="cert-head">
                <strong>Constancia digital de recepción</strong>
                <span className="spacer" />
                <span className="muted">{fmtFecha(exp.constancia.emitidaAt)}</span>
              </div>
              <p className="hint" style={{ marginTop: 0 }}>Prueba firmada de que la universidad recibió su solicitud. No acredita graduación ni título.</p>
              <div className="cert-actions">
                <span className="mono">Código {exp.constancia.codigoVerificacion}</span>
                <span className="spacer" />
                {esGraduado && <button type="button" className="btn btn-secondary" onClick={() => descargar('CONSTANCIA', exp.constancia!.id)}>Descargar constancia</button>}
              </div>
            </div>
          )}
          {exp.registroOficial && (
            <p className="hint">
              Registro oficial del título: {exp.registroOficial.estado === 'CONFIRMADO' ? `confirmado (${exp.registroOficial.numeroRegistro}) el ${fmtFecha(exp.registroOficial.confirmadoAt)}` : `pendiente desde ${fmtFecha(exp.registroOficial.remitidoAt)}`}
            </p>
          )}
          {exp.aprobaciones.length > 0 && (
            <>
              <h3 className="semaforo-sub" style={{ marginTop: 16 }}>Decisiones del certificador</h3>
              <ul className="timeline">
                {exp.aprobaciones.map((a, i) => (
                  <li key={i}>
                    <span className={`dot ${a.decision === 'APROBADO' ? 'luz-verde' : 'luz-rojo'}`} aria-hidden="true" />
                    <div>
                      <strong>{a.decision === 'APROBADO' ? 'Aprobado' : 'Devuelto'}</strong> <span className="muted">· {fmtFecha(a.at)} · {a.certificador.fullName}</span>
                      {a.motivo && <div>{a.motivo}</div>}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

      <Modal
        open={accion !== null}
        title={accion ? ACCION_INFO[accion].titulo : ''}
        onClose={() => setAccion(null)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setAccion(null)} disabled={busy}>Cancelar</button>
            <button type="button" className="btn btn-primary" onClick={confirmarAccion} disabled={busy}>{busy ? 'Procesando…' : accion ? ACCION_INFO[accion].boton : ''}</button>
          </>
        }
      >
        {accion && ACCION_INFO[accion].texto}
      </Modal>

      <Modal
        open={textoModal !== null}
        title={textoModal?.tipo === 'responder' ? 'Responder observación' : 'Registrar observación'}
        onClose={() => setTextoModal(null)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setTextoModal(null)} disabled={busy}>Cancelar</button>
            <button type="submit" form="texto-form" className="btn btn-primary" disabled={busy || texto.trim().length < 5}>{busy ? 'Guardando…' : 'Guardar'}</button>
          </>
        }
      >
        <form id="texto-form" onSubmit={enviarTexto}>
          {error && textoModal && <div className="alert alert-error" role="alert">{error}</div>}
          {textoModal?.tipo === 'observarDoc' && <p className="hint">Documento: {textoModal.doc.nombreOriginal} (v{textoModal.doc.version})</p>}
          {textoModal?.tipo === 'responder' && <p className="hint">Observación: {textoModal.obs.texto}</p>}
          <div className="field">
            <label htmlFor="texto">{textoModal?.tipo === 'responder' ? 'Su respuesta' : 'Motivo (lo verá el graduado)'}</label>
            <textarea id="texto" rows={4} maxLength={1000} value={texto} onChange={(e) => setTexto(e.target.value)} />
            <span className="hint">{texto.trim().length}/1000 · mínimo 5 caracteres</span>
          </div>
        </form>
      </Modal>

      <Modal
        open={decision !== null}
        title={decision === 'aprobar' ? 'Aprobar emisión del certificado' : 'Devolver para subsanación'}
        onClose={() => setDecision(null)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setDecision(null)} disabled={busy}>Cancelar</button>
            <button
              type="submit"
              form="decision-form"
              className={`btn ${decision === 'aprobar' ? 'btn-primary' : 'btn-danger'}`}
              disabled={busy || codigoMfa.length !== 6 || (decision === 'devolver' && motivo.trim().length < 10)}
            >
              {busy ? 'Verificando…' : decision === 'aprobar' ? 'Aprobar' : 'Devolver'}
            </button>
          </>
        }
      >
        <form id="decision-form" onSubmit={confirmarDecision}>
          {error && decision && <div className="alert alert-error" role="alert">{error}</div>}
          <p style={{ marginTop: 0 }}>
            <strong>{exp.codigo}</strong> · {exp.graduado.fullName} · {TIPO_LABEL[exp.tipo]}
          </p>
          {decision === 'aprobar' && (
            <div className="alert alert-info">
              Requisitos académicos: {exp.validacion?.aprobada ? 'todos cumplidos' : 'incumplidos'}. La validación se repite en el servidor al aprobar.
            </div>
          )}
          {decision === 'devolver' && (
            <div className="field">
              <label htmlFor="motivo">Motivo (lo verá el graduado)</label>
              <textarea id="motivo" rows={3} maxLength={1000} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
              <span className="hint">Mínimo 10 caracteres.</span>
            </div>
          )}
          <div className="field">
            <label htmlFor="codigoMfa">Código MFA para confirmar</label>
            <input
              id="codigoMfa"
              className="code-input"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={codigoMfa}
              onChange={(e) => setCodigoMfa(e.target.value.replace(/\D/g, ''))}
            />
            <span className="hint">Operación crítica: use un código nuevo de su aplicación (no el que usó para iniciar sesión).</span>
          </div>
        </form>
      </Modal>

      {visor && <SecureViewer documentoId={visor.id} titulo={`${visor.nombreOriginal} (v${visor.version})`} onClose={() => setVisor(null)} />}
    </Drawer>
  );
}
