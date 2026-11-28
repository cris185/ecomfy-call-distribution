import type { PrismaClient } from '@prisma/client';
import type { MetricsView } from '@ecomfy/shared';

interface CallAggregates {
  incoming: bigint;
  queued: bigint;
  ringing: bigint;
  received: bigint;
  assigned: bigint;
  connected: bigint;
  completed: bigint;
  unanswered: bigint;
  abandoned: bigint;
  no_agents: bigint;
  ever_assigned: bigint;
  avg_assign_ms: number | null;
  p50_assign_ms: number | null;
  p95_assign_ms: number | null;
  avg_ring_ms: number | null;
  avg_connect_ms: number | null;
}

interface OfferAggregates {
  offers: bigint;
  rejected: bigint;
  p95_delivery_ms: number | null;
}

const ms = (from: string, to: string) => `EXTRACT(EPOCH FROM (${to} - ${from})) * 1000`;
const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : null);
const rounded = (value: number | null) => (value === null ? null : Math.round(value));

/**
 * Everything is computed over calls received in the window, in Postgres, so the panel
 * and the load test read the same numbers.
 */
export class MetricsReader {
  constructor(private readonly prisma: PrismaClient) {}

  async read(now: Date, windowMinutes = 60): Promise<MetricsView> {
    const since = new Date(now.getTime() - windowMinutes * 60_000);
    const [calls] = await this.prisma.$queryRawUnsafe<CallAggregates[]>(
      `SELECT
         count(*) AS incoming,
         count(*) FILTER (WHERE status = 'QUEUED') AS queued,
         count(*) FILTER (WHERE status = 'RINGING') AS ringing,
         count(*) FILTER (WHERE status = 'RECEIVED') AS received,
         count(*) FILTER (WHERE status = 'ASSIGNED') AS assigned,
         count(*) FILTER (WHERE status = 'CONNECTED') AS connected,
         count(*) FILTER (WHERE status = 'COMPLETED') AS completed,
         count(*) FILTER (WHERE status = 'UNANSWERED') AS unanswered,
         count(*) FILTER (WHERE status = 'ABANDONED') AS abandoned,
         count(*) FILTER (WHERE end_reason = 'no_agents') AS no_agents,
         count(*) FILTER (WHERE assigned_at IS NOT NULL) AS ever_assigned,
         avg(${ms('received_at', 'assigned_at')}) AS avg_assign_ms,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY ${ms('received_at', 'assigned_at')}) AS p50_assign_ms,
         percentile_cont(0.95) WITHIN GROUP (ORDER BY ${ms('received_at', 'assigned_at')}) AS p95_assign_ms,
         avg(${ms('ring_started_at', 'COALESCE(assigned_at, ended_at)')}) AS avg_ring_ms,
         avg(${ms('assigned_at', 'connected_at')}) AS avg_connect_ms
       FROM calls WHERE received_at >= $1`,
      since,
    );
    const [offers] = await this.prisma.$queryRawUnsafe<OfferAggregates[]>(
      `SELECT
         count(*) AS offers,
         count(*) FILTER (WHERE o.status = 'REJECTED') AS rejected,
         percentile_cont(0.95) WITHIN GROUP (ORDER BY ${ms('o.offered_at', 'o.delivered_at')}) AS p95_delivery_ms
       FROM call_offers o JOIN calls c ON c.id = o.call_id
       WHERE c.received_at >= $1`,
      since,
    );
    const [lostClaims, duplicates, agents] = await Promise.all([
      this.prisma.callEvent.count({ where: { type: 'claim_lost', at: { gte: since } } }),
      this.prisma.providerEvent.aggregate({ _sum: { duplicateCount: true }, where: { receivedAt: { gte: since } } }),
      this.prisma.agent.groupBy({ by: ['status', 'connected'], _count: { _all: true } }),
    ]);
    if (!calls || !offers) throw new Error('metrics query returned no row');

    const n = (value: bigint) => Number(value);
    const resolved = n(calls.ever_assigned) + n(calls.unanswered) + n(calls.abandoned);
    const agentCount = (predicate: (row: (typeof agents)[number]) => boolean) =>
      agents.filter(predicate).reduce((sum, row) => sum + row._count._all, 0);

    return {
      generatedAt: now.toISOString(),
      calls: {
        incoming: n(calls.incoming),
        distributing: n(calls.received) + n(calls.queued) + n(calls.ringing),
        queued: n(calls.queued),
        ringing: n(calls.ringing),
        assigned: n(calls.ever_assigned),
        connected: n(calls.connected),
        completed: n(calls.completed),
        unanswered: n(calls.unanswered),
        abandoned: n(calls.abandoned),
      },
      agents: {
        available: agentCount((row) => row.status === 'AVAILABLE' && row.connected),
        busy: agentCount((row) => row.status === 'BUSY'),
        offline: agentCount((row) => row.status === 'OFFLINE' || (row.status === 'AVAILABLE' && !row.connected)),
        connected: agentCount((row) => row.connected),
      },
      timings: {
        avgTimeToAssignMs: rounded(calls.avg_assign_ms),
        p50TimeToAssignMs: rounded(calls.p50_assign_ms),
        p95TimeToAssignMs: rounded(calls.p95_assign_ms),
        avgRingMs: rounded(calls.avg_ring_ms),
        avgProviderConnectMs: rounded(calls.avg_connect_ms),
        p95NotificationDeliveryMs: rounded(offers.p95_delivery_ms),
      },
      health: {
        answerRate: ratio(n(calls.ever_assigned), resolved),
        abandonRate: ratio(n(calls.abandoned), resolved),
        noAgentsRate: ratio(n(calls.no_agents), resolved),
        offerRejectRate: ratio(n(offers.rejected), n(offers.offers)),
        lostClaims,
        duplicateWebhooks: duplicates._sum.duplicateCount ?? 0,
      },
    };
  }
}
