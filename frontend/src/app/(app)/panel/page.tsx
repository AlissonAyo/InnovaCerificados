'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Bot,
  CircleCheck,
  Clock,
  Download,
  FilePlus,
  FileSignature,
  GraduationCap,
  Inbox,
  ListChecks,
  LucideIcon,
  ScrollText,
  Search,
  ShieldCheck,
  Stamp,
  TriangleAlert,
  UserRound,
} from 'lucide-react';
import { EstadoBadge } from '@/components/Semaforo';
import { HelpButton } from '@/components/tour/HelpButton';
import { apiGet } from '@/lib/api';
import { Estado, ESTADO_LABEL, ExpedienteDetalle, ExpedienteFila, FLUJO, fmtFecha, Pagina, TIPO_LABEL } from '@/lib/expedientes';
import { Role, useSession } from '@/lib/session';

/** Etapas del trámite tal como las ve el usuario, desde la solicitud hasta el certificado disponible. */
const ETAPA: Record<string, { nombre: string; icono: LucideIcon }> = {
  BORRADOR: { nombre: 'Solicitud', icono: FilePlus },
  RECIBIDO: { nombre: 'Recibida', icono: Inbox },
  EN_VALIDACION: { nombre: 'Validación', icono: ListChecks },
  EN_REVISION: { nombre: 'Revisión', icono: Search },
  PENDIENTE_APROBACION: { nombre: 'Aprobación', icono: Stamp },
  APROBADO: { nombre: 'Aprobada', icono: CircleCheck },
  EN_GENERACION: { nombre: 'Firma', icono: FileSignature },
  EMITIDO: { nombre: 'Emitido', icono: ShieldCheck },
  DISPONIBLE: { nombre: 'Disponible', icono: Download },
};

/** Quién debe actuar ahora y qué sigue, según el estado. */
/** A quién le toca actuar: define el color de la tarjeta y el icono del siguiente paso. */
function quienActua(e: Estado, tipo: ExpedienteFila['tipo'], rol: Role): 'usted' | 'sistema' | 'otro' | 'fin' {
  const turno: Partial<Record<Estado, Role | 'SISTEMA'>> = {
    BORRADOR: 'GRADUADO', PENDIENTE_DOCUMENTACION: 'GRADUADO', EN_REVISION: 'OPERADOR', PENDIENTE_APROBACION: 'CERTIFICADOR',
    RECIBIDO: 'SISTEMA', EN_VALIDACION: 'SISTEMA', APROBADO: 'SISTEMA', EN_GENERACION: 'SISTEMA',
    EMITIDO: tipo === 'TITULO_DEFINITIVO' ? 'CERTIFICADOR' : 'SISTEMA', DISPONIBLE: rol === 'GRADUADO' ? 'GRADUADO' : undefined,
  };
  const quien = turno[e];
  if (!quien) return 'fin';
  if (quien === 'SISTEMA') return 'sistema';
  return quien === rol ? 'usted' : 'otro';
}

function siguientePaso(e: Estado, tipo: ExpedienteFila['tipo'], rol: Role): string {
  const yo = (r: Role) => r === rol;
  switch (e) {
    case 'BORRADOR': return yo('GRADUADO') ? 'Le toca a usted: suba los documentos y envíe la solicitud.' : 'El graduado aún no envía la solicitud.';
    case 'RECIBIDO':
    case 'EN_VALIDACION': return 'El sistema valida los requisitos contra el registro académico.';
    case 'PENDIENTE_DOCUMENTACION': return yo('GRADUADO') ? 'Le toca a usted: atienda las observaciones y reenvíe.' : 'Esperando correcciones del graduado.';
    case 'EN_REVISION': return yo('OPERADOR') ? 'Le toca a usted: revise los documentos en el visor seguro.' : 'El operador académico revisa los documentos.';
    case 'PENDIENTE_APROBACION': return yo('CERTIFICADOR') ? 'Le toca a usted: apruebe o devuelva con MFA.' : 'El certificador debe aprobar la emisión.';
    case 'APROBADO':
    case 'EN_GENERACION': return 'Se genera el PDF con QR, se firma en el HSM y se sella el tiempo.';
    case 'EMITIDO': return tipo === 'TITULO_DEFINITIVO'
      ? (yo('CERTIFICADOR') ? 'Le toca a usted: concilie el registro oficial del título.' : 'Firmado. Falta el registro oficial del título para entregarlo.')
      : 'Firmado y guardado; preparando la entrega.';
    case 'DISPONIBLE': return yo('GRADUADO') ? 'Listo: descárguelo desde la pestaña Certificado.' : 'Entregado al graduado.';
    case 'RECHAZADO': return 'Trámite cerrado sin emisión.';
  }
}

function Progreso({ estado }: { estado: Estado }) {
  // Los desvíos se muestran sobre la etapa donde ocurren.
  const pos = estado === 'PENDIENTE_DOCUMENTACION' ? FLUJO.indexOf('EN_REVISION') : FLUJO.indexOf(estado);
  const alerta = estado === 'PENDIENTE_DOCUMENTACION' || estado === 'RECHAZADO';
  const listo = estado === 'DISPONIBLE';
  const avance = listo ? 100 : Math.max(0, (pos / (FLUJO.length - 1)) * 100);
  return (
    <div className="progreso-wrap">
      <div className="progreso-meta">
        <span>Etapa {Math.max(pos, 0) + 1} de {FLUJO.length}</span>
        <span className="progreso-pct">{Math.round(avance)} %</span>
      </div>
      <ol className="progreso" aria-label="Avance del trámite">
        {FLUJO.map((paso, i) => {
          const cls = i < pos || listo ? 'hecho' : i === pos ? (alerta ? 'alerta' : 'actual') : '';
          const Icono = cls === 'alerta' ? TriangleAlert : ETAPA[paso].icono;
          return (
            <li key={paso} className={cls} aria-current={i === pos ? 'step' : undefined}>
              <span className="punto" aria-hidden="true"><Icono size={20} strokeWidth={2.2} /></span>
              <span className="nombre">{ETAPA[paso].nombre}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Contadores de la bandeja de trabajo del personal. */
const BANDEJA: Partial<Record<Role, { estado: Estado; titulo: string }[]>> = {
  OPERADOR: [
    { estado: 'EN_REVISION', titulo: 'Por revisar' },
    { estado: 'PENDIENTE_DOCUMENTACION', titulo: 'Esperando al graduado' },
    { estado: 'PENDIENTE_APROBACION', titulo: 'En aprobación' },
  ],
  CERTIFICADOR: [
    { estado: 'PENDIENTE_APROBACION', titulo: 'Por aprobar' },
    { estado: 'EN_GENERACION', titulo: 'En firma' },
    { estado: 'EMITIDO', titulo: 'Firmados sin entregar' },
  ],
};

const TOUR = [
  { target: 'sidebar', title: 'Menú lateral', body: 'Solo aparecen las secciones que su rol puede usar. Los permisos se comprueban también en el servidor.' },
  { target: 'bandeja', title: 'Su bandeja', body: 'Cuántos trámites esperan una acción suya o están en cada etapa.' },
  { target: 'seguimiento', title: 'Seguimiento', body: 'Cada trámite con su avance desde la solicitud hasta el certificado disponible, quién debe actuar ahora y el último movimiento.' },
  { target: 'abrir-0', title: 'Abrir', body: 'Abre el expediente con sus documentos, validación, certificado e historial completo.', action: 'Pulse «Abrir».' },
];

export default function PanelPage() {
  const { me } = useSession();
  const [items, setItems] = useState<ExpedienteFila[] | null>(null);
  const [ultimo, setUltimo] = useState<Record<string, ExpedienteDetalle['historial'][number]>>({});
  const [totales, setTotales] = useState<Record<string, number>>({});
  const [error, setError] = useState('');

  useEffect(() => {
    if (!me?.role) return;
    (async () => {
      try {
        const lista = await apiGet<Pagina<ExpedienteFila>>('/expedientes?page=1&pageSize=6');
        setItems(lista.items);
        // Último movimiento de cada trámite (fecha, responsable y nota).
        const detalles = await Promise.all(lista.items.map((e) => apiGet<ExpedienteDetalle>(`/expedientes/${e.id}`)));
        setUltimo(Object.fromEntries(detalles.map((d) => [d.id, d.historial[d.historial.length - 1]]).filter(([, h]) => h)));
        const bandeja = BANDEJA[me.role!] ?? [];
        const t = await Promise.all(bandeja.map((b) => apiGet<Pagina<ExpedienteFila>>(`/expedientes?page=1&pageSize=5&estado=${b.estado}`)));
        setTotales(Object.fromEntries(bandeja.map((b, i) => [b.estado, t[i].total])));
      } catch (e) {
        setError((e as Error).message);
      }
    })();
  }, [me?.role]);

  if (!me?.role) return null;
  const rol = me.role;
  const ruta = rol === 'GRADUADO' ? '/solicitudes' : '/expedientes';
  const bandeja = BANDEJA[rol];

  return (
    <>
      <div className="page-head">
        <div>
          <h1 style={{ fontSize: 20 }}>Bienvenido, {me.fullName}</h1>
          <p>{rol === 'GRADUADO' ? 'Seguimiento de sus trámites hasta obtener el certificado' : 'Trámites en curso y lo que espera su acción'}</p>
        </div>
        <span className="spacer" />
        <HelpButton steps={TOUR} />
        {rol === 'GRADUADO' && <Link href="/solicitudes" className="btn btn-primary">+ Nueva solicitud</Link>}
      </div>
      {error && <div className="alert alert-error">{error}</div>}

      {bandeja && (
        <section className="kpis" data-tour="bandeja" aria-label="Bandeja de trabajo">
          {bandeja.map((b) => (
            <Link key={b.estado} href="/expedientes" className="card kpi kpi-link">
              <div className="label">{b.titulo}</div>
              <div className="value">{totales[b.estado] ?? '…'}</div>
              <div className="sub">{ESTADO_LABEL[b.estado]}</div>
            </Link>
          ))}
        </section>
      )}

      <section data-tour="seguimiento" aria-label="Seguimiento de trámites">
        <h2 className="seccion-titulo">Seguimiento</h2>
        {items === null && <p className="hint">Cargando…</p>}
        {items?.length === 0 && (
          <div className="card"><div className="card-body empty">
            {rol === 'GRADUADO' ? 'Aún no tiene trámites. Cree una solicitud para empezar.' : 'No hay trámites asignados.'}
          </div></div>
        )}
        <div className="seguimiento-lista">
          {items?.map((e, i) => {
            const h = ultimo[e.id];
            const quien = quienActua(e.estado, e.tipo, rol);
            return (
              <article key={e.id} className={`card seguimiento seguimiento-${quien}`}>
                <div className="seguimiento-head">
                  <span className="seguimiento-icono" aria-hidden="true">
                    {e.tipo === 'TITULO_DEFINITIVO' ? <ScrollText size={26} /> : <GraduationCap size={26} />}
                  </span>
                  <div className="seguimiento-titulo">
                    <div className="codigo">{e.codigo}</div>
                    <div className="tipo">{TIPO_LABEL[e.tipo]}</div>
                    <div className="hint">{rol === 'GRADUADO' ? e.carrera : `${e.graduado.fullName} · ${e.carrera}`}</div>
                  </div>
                  <span className="spacer" />
                  <EstadoBadge estado={e.estado} />
                </div>
                <Progreso estado={e.estado} />
                <div className="seguimiento-pie">
                  <div className="siguiente">
                    <span className="siguiente-icono" aria-hidden="true">
                      {quien === 'sistema' ? <Bot size={20} /> : quien === 'fin' ? <CircleCheck size={20} /> : <UserRound size={20} />}
                    </span>
                    <div>
                      <div className="siguiente-label">{quien === 'usted' ? 'Su turno' : quien === 'sistema' ? 'Proceso automático' : quien === 'fin' ? 'Cerrado' : 'Siguiente paso'}</div>
                      <div>{siguientePaso(e.estado, e.tipo, rol)}</div>
                    </div>
                  </div>
                  <div className="seguimiento-acciones">
                    {h && (
                      <span className="ultimo">
                        <Clock size={14} aria-hidden="true" /> {ESTADO_LABEL[h.hacia]} · {fmtFecha(h.at)}{h.actor ? ` · ${h.actor.fullName}` : ''}
                      </span>
                    )}
                    <Link href={`${ruta}?abrir=${e.id}`} className="btn btn-primary" data-tour={i === 0 ? 'abrir-0' : undefined}>
                      Abrir expediente <ArrowRight size={16} aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </>
  );
}
