import type { PrismaClient } from '@prisma/client';

export interface LoadReport {
  runId: string;
  calls: number;
  agents: number;
  settings: Record<string, string | number>;
  ingestMs: number;
  drainMs: number;
  webhookMs: Percentiles;
  webhookErrors: number;
  outcomes: Record<string, number>;
  timeToAssignMs: Percentiles;
  deliveryMs: Percentiles;
  providerConnectMs: Percentiles;
  claims: { attempts: number; won: number; lost: Record<string, number> };
  invariants: { doubleAssigned: number; agentsOnTwoCalls: number; acceptedOffers: number; assignedCalls: number };
}

interface Percentiles {
  count: number;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  max: number | null;
}

export function percentiles(samples: number[]): Percentiles {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (q: number) => (sorted.length ? (sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] ?? null) : null);
  return { count: sorted.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: sorted.at(-1) ?? null };
}

interface Inputs extends Pick<LoadReport, 'runId' | 'calls' | 'agents' | 'settings' | 'ingestMs' | 'drainMs' | 'webhookErrors' | 'claims'> {
  providerCallIds: string[];
  webhookMs: number[];
}

export async function summarize(prisma: PrismaClient, input: Inputs): Promise<LoadReport> {
  const where = { providerCallId: { in: input.providerCallIds } };
  const calls = await prisma.call.findMany({ where, select: { id: true, status: true, endReason: true, receivedAt: true, assignedAt: true, connectedAt: true } });
  const callIds = calls.map((call) => call.id);
  const offers = await prisma.callOffer.findMany({ where: { callId: { in: callIds } }, select: { status: true, offeredAt: true, deliveredAt: true } });

  const outcomes: Record<string, number> = {};
  for (const call of calls) {
    const key = call.endReason ? `${call.status} (${call.endReason})` : call.status;
    outcomes[key] = (outcomes[key] ?? 0) + 1;
  }
  const doubleAssigned = await prisma.$queryRaw<Array<{ n: bigint }>>`
    SELECT count(*) AS n FROM (SELECT call_id FROM call_offers WHERE status = 'ACCEPTED' AND call_id = ANY(${callIds}) GROUP BY call_id HAVING count(*) > 1) d`;
  const agentsOnTwo = await prisma.$queryRaw<Array<{ n: bigint }>>`
    SELECT count(*) AS n FROM (SELECT winner_agent_id FROM calls WHERE status IN ('ASSIGNED','CONNECTED') GROUP BY winner_agent_id HAVING count(*) > 1) d`;

  const gap = (from: Date | null, to: Date | null) => (from && to ? to.getTime() - from.getTime() : null);
  const defined = (values: Array<number | null>) => values.filter((value): value is number => value !== null);

  return {
    runId: input.runId,
    calls: input.calls,
    agents: input.agents,
    settings: input.settings,
    ingestMs: input.ingestMs,
    drainMs: input.drainMs,
    webhookMs: percentiles(input.webhookMs),
    webhookErrors: input.webhookErrors,
    outcomes,
    timeToAssignMs: percentiles(defined(calls.map((c) => gap(c.receivedAt, c.assignedAt)))),
    deliveryMs: percentiles(defined(offers.map((o) => gap(o.offeredAt, o.deliveredAt)))),
    providerConnectMs: percentiles(defined(calls.map((c) => gap(c.assignedAt, c.connectedAt)))),
    claims: input.claims,
    invariants: {
      doubleAssigned: Number(doubleAssigned[0]?.n ?? 0),
      agentsOnTwoCalls: Number(agentsOnTwo[0]?.n ?? 0),
      acceptedOffers: offers.filter((o) => o.status === 'ACCEPTED').length,
      assignedCalls: calls.filter((c) => c.assignedAt !== null).length,
    },
  };
}

const ms = (value: number | null) => (value === null ? '—' : `${Math.round(value)} ms`);
const row = (label: string, p: Percentiles) => `| ${label} | ${p.count} | ${ms(p.p50)} | ${ms(p.p95)} | ${ms(p.p99)} | ${ms(p.max)} |`;

export function toMarkdown(report: LoadReport): string {
  const lost = Object.entries(report.claims.lost).map(([code, n]) => `${code}: ${n}`).join(', ') || 'ninguna';
  return [
    `### ${report.calls} llamadas concurrentes · ${report.agents} agentes (corrida ${report.runId})`,
    '',
    `Configuración: ${Object.entries(report.settings).map(([k, v]) => `${k}=${v}`).join(', ')}`,
    '',
    `- ${report.calls} webhooks enviados a la vez, respondidos en **${Math.round(report.ingestMs)} ms** (${report.webhookErrors} errores).`,
    `- Todas las llamadas terminaron en ${(report.drainMs / 1000).toFixed(1)} s.`,
    `- Resultados: ${Object.entries(report.outcomes).map(([k, v]) => `${k}: ${v}`).join(' · ')}`,
    `- Reclamos: ${report.claims.attempts} intentos, ${report.claims.won} ganados; rechazados: ${lost}.`,
    `- **Invariantes:** llamadas con más de una aceptación = ${report.invariants.doubleAssigned}; agentes en dos llamadas = ${report.invariants.agentsOnTwoCalls}; ofertas aceptadas = ${report.invariants.acceptedOffers} = llamadas asignadas = ${report.invariants.assignedCalls}.`,
    '',
    '| Medida | n | p50 | p95 | p99 | máx |',
    '|---|---|---|---|---|---|',
    row('Respuesta del webhook', report.webhookMs),
    row('Entrega de la oferta (emit → ack)', report.deliveryMs),
    row('Entrada → asignación', report.timeToAssignMs),
    row('Asignación → conexión del proveedor', report.providerConnectMs),
    '',
  ].join('\n');
}
