'use client';

import { useCallback, useEffect, useState } from 'react';
import { HelpButton } from '@/components/tour/HelpButton';
import { apiGet } from '@/lib/api';
import { Estado, ESTADO_LABEL, fmtFecha } from '@/lib/expedientes';
import { useSession } from '@/lib/session';

interface Indicador {
  codigo: string;
  nombre: string;
  meta: string;
  valor: string | null;
  detalle: string;
  cumple: boolean | null;
  responsable: string;
}

interface Reporte {
  generadoAt: string;
  indicadores: Indicador[];
  expedientesPorEstado: Partial<Record<Estado, number>>;
  verificacionesPorResultado: Record<string, number>;
  colas: { emision: Record<string, number>; constancias: Record<string, number>; correos: Record<string, number> };
  auditoria: { integra: boolean; eventos: number; primerEventoAlterado: string | null };
  noMedibles: { nombre: string; motivo: string }[];
}

const RESULTADO: Record<string, string> = {
  VALIDO: 'Válidos',
  REGISTRADO: 'Consultas de código',
  ALTERADO: 'Alterados',
  SIN_FIRMA: 'Sin firma',
  NO_ENCONTRADO: 'No encontrados',
  NO_COINCIDE_REGISTRO: 'No coinciden con el registro',
  QR_NO_CORRESPONDE: 'QR de otro documento',
  REVOCADO: 'Revocados',
  SUSTITUIDO: 'Sustituidos',
  NO_VERIFICABLE: 'No verificables',
};

const TOUR = [
  { target: 'indicadores', title: 'Indicadores de la matriz legal', body: 'Metas del piloto calculadas con los datos reales del sistema: tiempo del certificado provisional, plazo del registro oficial, entregas digitales y documentos firmados y auditados.' },
  { target: 'auditoria', title: 'Integridad de la auditoría', body: 'Se recalcula la cadena de hashes de todos los eventos. Si alguien alterara un registro, aquí se vería en rojo.' },
  { target: 'verificaciones', title: 'Verificaciones de terceros', body: 'Resultados del verificador público: los intentos con documentos alterados, sin firma o con QR copiado son señales de intento de fraude.' },
  { target: 'colas', title: 'Colas de trabajo', body: 'Estado de la emisión, constancias y correos. Un trabajo «suspendido» indica que la política criptográfica bloqueó la firma (fail-closed).' },
];

function Semaforo({ cumple }: { cumple: boolean | null }) {
  if (cumple === null) return <span className="luz luz-gris">Sin datos</span>;
  return cumple ? <span className="luz luz-verde">Cumple</span> : <span className="luz luz-rojo">No cumple</span>;
}

export default function ReportesPage() {
  const { me } = useSession();
  const [r, setR] = useState<Reporte | null>(null);
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(false);

  const load = useCallback(async () => {
    setCargando(true);
    try {
      setR(await apiGet<Reporte>('/reportes/indicadores'));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (me?.role !== 'CERTIFICADOR') return <div className="alert alert-error">Sección solo para el certificador.</div>;

  const tabla = (titulo: string, datos: Record<string, number>, etiquetas?: Record<string, string>) => (
    <table>
      <thead><tr><th>{titulo}</th><th style={{ textAlign: 'right' }}>Cantidad</th></tr></thead>
      <tbody>
        {Object.keys(datos).length === 0 && <tr><td colSpan={2} className="empty">Sin datos</td></tr>}
        {Object.entries(datos).map(([k, v]) => (
          <tr key={k}><td>{etiquetas?.[k] ?? k}</td><td style={{ textAlign: 'right' }}>{v}</td></tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1 style={{ fontSize: 20 }}>Reportes e indicadores</h1>
          <p>{r ? `Generado el ${fmtFecha(r.generadoAt)}` : 'Calculando…'}</p>
        </div>
        <span className="spacer" />
        <HelpButton steps={TOUR} />
        <button type="button" className="btn btn-secondary" onClick={load} disabled={cargando}>{cargando ? 'Actualizando…' : 'Actualizar'}</button>
      </div>
      {error && <div className="alert alert-error">{error}</div>}
      {r && (
        <>
          <section className="kpis" data-tour="indicadores">
            {r.indicadores.map((i) => (
              <div className="card kpi" key={i.codigo}>
                <div className="label">{i.nombre}</div>
                <div className="value" style={{ fontSize: 20 }}>{i.valor ?? '—'}</div>
                <div className="sub">Meta: {i.meta}</div>
                <div style={{ margin: '6px 0' }}><Semaforo cumple={i.cumple} /></div>
                <div className="sub">{i.detalle}</div>
                <div className="sub">Responsable: {i.responsable}</div>
              </div>
            ))}
          </section>

          <div className="card" data-tour="auditoria">
            <div className="card-head">
              <h2>Auditoría protegida</h2>
              <span className="spacer" />
              {r.auditoria.integra ? <span className="luz luz-verde">Cadena íntegra</span> : <span className="luz luz-rojo">Cadena alterada</span>}
            </div>
            <div className="card-body">
              {r.auditoria.integra
                ? `${r.auditoria.eventos} eventos verificados: ningún registro fue modificado ni eliminado.`
                : `ALERTA: la cadena se rompe en el evento ${r.auditoria.primerEventoAlterado}. Notifique a Seguridad y auditoría.`}
            </div>
          </div>

          <div className="reportes-grid">
            <div className="card">
              <div className="card-head"><h2>Expedientes por estado</h2></div>
              <div className="table-wrap">{tabla('Estado', r.expedientesPorEstado as Record<string, number>, ESTADO_LABEL)}</div>
            </div>
            <div className="card" data-tour="verificaciones">
              <div className="card-head"><h2>Verificaciones de terceros</h2></div>
              <div className="table-wrap">{tabla('Resultado', r.verificacionesPorResultado, RESULTADO)}</div>
            </div>
            <div className="card" data-tour="colas">
              <div className="card-head"><h2>Colas de trabajo</h2></div>
              <div className="table-wrap">
                {tabla('Emisión', r.colas.emision)}
                {tabla('Constancias', r.colas.constancias)}
                {tabla('Correos', r.colas.correos)}
              </div>
            </div>
          </div>
          {r.noMedibles.map((n) => (
            <p className="hint" key={n.nombre}>{n.nombre}: {n.motivo}</p>
          ))}
        </>
      )}
    </>
  );
}
