import type { OfferStatus } from '@prisma/client';
import { isVertical, type OfferPayload, type Vertical } from '@ecomfy/shared';
import type { Effects } from './effects';
import { recordEvent, type LockedCall, type Tx } from './context';

/**
 * An agent with one of these offers for a call is not offered it again: they are
 * ringing already, they won it, they said no, or somebody else won it. A CANCELLED or
 * EXPIRED offer does not block: an agent who reconnects can be offered the call again.
 */
export const BLOCKING_OFFER_STATUSES: OfferStatus[] = ['PENDING', 'ACCEPTED', 'REJECTED', 'LOST'];

/** The column is text; every writer validated it against VERTICALS first. */
export function verticalOf(value: string): Vertical {
  if (!isVertical(value)) throw new Error(`Unknown vertical stored: ${value}`);
  return value;
}

export const toOfferPayload = (call: LockedCall, offeredAt: Date): OfferPayload => ({
  callId: call.id,
  campaign: { id: call.campaign.id, name: call.campaign.name },
  vertical: verticalOf(call.vertical),
  fromNumber: call.fromNumber,
  offeredAt: offeredAt.toISOString(),
  deadline: call.deadline.toISOString(),
});

/**
 * The eligible agents free to ring for this call, longest idle first, locked with
 * SKIP LOCKED: calls arriving together each take different agents instead of queueing
 * behind one another for the same few. Measured: with 500 simultaneous calls and 500
 * agents, plain ordering made every call wait for the same five agents (p50 to assign
 * 12.5 s); skipping locked rows spreads them out.
 */
async function lockFreeCandidates(tx: Tx, call: LockedCall, limit: number | null): Promise<Array<{ id: string }>> {
  return tx.$queryRaw<Array<{ id: string }>>`
    SELECT a.id FROM agents a
    WHERE a.status = 'AVAILABLE' AND a.connected
      AND ${call.vertical} = ANY (a.verticals)
      AND EXISTS (SELECT 1 FROM agent_campaigns ac WHERE ac.agent_id = a.id AND ac.campaign_id = ${call.campaignId})
      AND NOT EXISTS (
        SELECT 1 FROM call_offers o
        WHERE o.agent_id = a.id
          AND (o.status = 'PENDING' OR (o.call_id = ${call.id} AND o.status::text = ANY (${BLOCKING_OFFER_STATUSES})))
      )
    ORDER BY a.last_call_ended_at ASC NULLS FIRST, a.status_since ASC, a.id ASC
    LIMIT ${limit}
    FOR UPDATE OF a SKIP LOCKED`;
}

/**
 * Adaptive ring group. Ringing five agents for one call buys the fastest responder of
 * five, but it ties up five agents for one assignment. When other calls are waiting with
 * nobody ringing for them, that trade is wrong: each call rings one agent (longest idle)
 * so free agents spread over the backlog. Once the backlog clears, calls ring the full
 * group again, and calls already ringing pick up agents as they free up.
 *
 * Measured with 500 simultaneous calls and 500 agents: a fixed group of 5 assigned about
 * 30 calls per second after the first burst; see docs/load-test-*.md for the numbers.
 */
async function effectiveGroupSize(tx: Tx, call: LockedCall, now: Date, ringGroupSize: number): Promise<number> {
  const backlog = await tx.call.count({
    where: {
      id: { not: call.id },
      status: { in: ['RECEIVED', 'QUEUED'] },
      deadline: { gt: now },
      campaignId: call.campaignId,
      vertical: call.vertical,
    },
  });
  return backlog > 0 ? 1 : ringGroupSize;
}

/**
 * Rings, at the same time, the eligible agents who are free to ring: available, with a
 * console connected, in the call's campaign, able to sell its vertical, not ringing for
 * another call, and not already done with this one. Longest idle first, up to the ring
 * group size (0 = everyone). Returns how many offers were opened. The caller holds the
 * call's lock.
 *
 * An agent rings for one call at a time (oldest call first). The partial unique index
 * call_offers_one_pending_per_agent enforces it: if two calls race to ring the same
 * agent, the second insert is skipped by ON CONFLICT DO NOTHING.
 */
export async function offerToEligibleAgents(
  tx: Tx,
  call: LockedCall,
  now: Date,
  fx: Effects,
  ringGroupSize: number,
): Promise<number> {
  let slots: number | null = null;
  if (ringGroupSize > 0) {
    slots = (await effectiveGroupSize(tx, call, now, ringGroupSize)) -
      (await tx.callOffer.count({ where: { callId: call.id, status: 'PENDING' } }));
    if (slots <= 0) return 0;
  }
  const candidates = await lockFreeCandidates(tx, call, slots);
  if (candidates.length === 0) return 0;

  const candidateIds = candidates.map((agent) => agent.id);
  await tx.callOffer.deleteMany({
    where: { callId: call.id, agentId: { in: candidateIds }, status: { in: ['CANCELLED', 'EXPIRED'] } },
  });
  await tx.callOffer.createMany({
    data: candidateIds.map((agentId) => ({ callId: call.id, agentId, status: 'PENDING' as const, offeredAt: now })),
    skipDuplicates: true,
  });
  const agents = await tx.callOffer.findMany({
    where: { callId: call.id, agentId: { in: candidateIds }, status: 'PENDING', offeredAt: now },
    select: { agentId: true },
  });
  if (agents.length === 0) return 0;

  await tx.call.update({
    where: { id: call.id },
    data: { status: 'RINGING', ringStartedAt: call.ringStartedAt ?? now },
  });
  await tx.callEvent.createMany({
    data: agents.map(({ agentId }) => ({ callId: call.id, agentId, type: 'offered', at: now })),
  });

  const payload = toOfferPayload(call, now);
  for (const { agentId } of agents) {
    fx.offers.push({ agentId, payload });
    fx.agents.add(agentId);
  }
  fx.calls.add(call.id);
  return agents.length;
}

/**
 * Brings an open call to a consistent state after anything changed around it: ring
 * whoever became eligible, and if nobody is ringing any more, put it back in the queue.
 */
export async function settleOpenCall(
  tx: Tx,
  call: LockedCall,
  now: Date,
  fx: Effects,
  ringGroupSize: number,
): Promise<void> {
  if (await offerToEligibleAgents(tx, call, now, fx, ringGroupSize)) return;
  const ringing = await tx.callOffer.count({ where: { callId: call.id, status: 'PENDING' } });
  if (ringing > 0 || call.status === 'QUEUED') return;
  await tx.call.update({ where: { id: call.id }, data: { status: 'QUEUED' } });
  await recordEvent(tx, call.id, 'queued', now, null, {
    reason: call.status === 'RECEIVED' ? 'no_eligible_agents' : 'no_open_offers',
  });
  fx.calls.add(call.id);
}
