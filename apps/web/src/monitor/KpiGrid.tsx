import type { MetricsView } from '@ecomfy/shared';
import { duration, percent } from '../format';

interface Kpi {
  label: string;
  value: string;
  hint?: string;
  tone?: 'good' | 'warn' | 'bad';
}

const toneFor = (value: number | null, warnAt: number, badAt: number): Kpi['tone'] =>
  value === null ? undefined : value >= badAt ? 'bad' : value >= warnAt ? 'warn' : 'good';

function Tiles({ title, kpis }: { title: string; kpis: Kpi[] }) {
  return (
    <section className="kpi-section">
      <h2 className="section-title">{title}</h2>
      <div className="kpi-grid">
        {kpis.map((kpi) => (
          <div key={kpi.label} className={`kpi ${kpi.tone ? `kpi--${kpi.tone}` : ''}`} title={kpi.hint}>
            <span className="kpi__label">{kpi.label}</span>
            <span className="kpi__value">{kpi.value}</span>
            {kpi.hint && <span className="kpi__hint">{kpi.hint}</span>}
          </div>
        ))}
      </div>
    </section>
  );
}

export function KpiGrid({ metrics }: { metrics: MetricsView | null }) {
  if (!metrics) return <p className="muted">Cargando indicadores…</p>;
  const { calls, agents, timings, health } = metrics;

  const general: Kpi[] = [
    { label: 'Llamadas entrantes', value: String(calls.incoming) },
    { label: 'En distribución', value: String(calls.distributing), hint: `${calls.ringing} timbrando · ${calls.queued} en cola` },
    { label: 'Asignadas', value: String(calls.assigned) },
    { label: 'Sin respuesta', value: String(calls.unanswered), tone: calls.unanswered ? 'warn' : undefined },
    { label: 'Agentes disponibles', value: String(agents.available), hint: `${agents.connected} con consola abierta` },
    { label: 'Agentes ocupados', value: String(agents.busy) },
    { label: 'Tiempo promedio de asignación', value: duration(timings.avgTimeToAssignMs) },
  ];

  const operation: Kpi[] = [
    {
      label: 'Asignación p50 / p95',
      value: `${duration(timings.p50TimeToAssignMs)} / ${duration(timings.p95TimeToAssignMs)}`,
      hint: 'El promedio esconde la cola; el p95 es lo que espera el prospecto con peor suerte.',
    },
    {
      label: 'Tasa de respuesta',
      value: percent(health.answerRate),
      hint: 'Asignadas ÷ (asignadas + sin respuesta + abandonadas). El número que paga el negocio.',
      tone: health.answerRate === null ? undefined : health.answerRate < 0.8 ? 'bad' : health.answerRate < 0.95 ? 'warn' : 'good',
    },
    {
      label: 'Abandono',
      value: percent(health.abandonRate),
      hint: 'El prospecto colgó antes de que alguien tomara la llamada.',
      tone: toneFor(health.abandonRate, 0.03, 0.08),
    },
    {
      label: 'Sin agentes elegibles',
      value: percent(health.noAgentsRate),
      hint: 'Vencieron sin timbrarle a nadie: falta capacidad en esa campaña o vertical.',
      tone: toneFor(health.noAgentsRate, 0.01, 0.05),
    },
    {
      label: 'Timbre promedio',
      value: duration(timings.avgRingMs),
      hint: 'Desde que empieza a timbrar hasta que alguien la toma o se cierra.',
    },
    {
      label: 'Conexión del proveedor',
      value: duration(timings.avgProviderConnectMs),
      hint: 'De la asignación a la confirmación del carrier (simulado).',
    },
    {
      label: 'Entrega de notificación p95',
      value: duration(timings.p95NotificationDeliveryMs),
      hint: 'Del emit del servidor al ack del navegador del agente.',
      tone: toneFor(timings.p95NotificationDeliveryMs, 500, 1500),
    },
    {
      label: 'Rechazo de ofertas',
      value: percent(health.offerRejectRate),
      hint: 'Ofertas rechazadas ÷ ofertas. Alto = ruteo hacia agentes que no quieren esa campaña.',
    },
    {
      label: 'Carreras perdidas',
      value: String(health.lostClaims),
      hint: 'Aceptaciones que llegaron cuando otro ya había ganado: la contención real.',
    },
    {
      label: 'Webhooks duplicados',
      value: String(health.duplicateWebhooks),
      hint: 'Reintentos del proveedor descartados sin crear llamadas.',
    },
  ];

  return (
    <>
      <Tiles title="Indicadores generales · última hora" kpis={general} />
      <Tiles title="Salud de la operación" kpis={operation} />
    </>
  );
}
