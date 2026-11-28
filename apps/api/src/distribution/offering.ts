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
  let slots: number | undefined;
  if (ringGroupSize > 0) {
    slots = ringGroupSize - (await tx.callOffer.count({ where: { callId: call.id, status: 'PENDING' } }));
    if (slots <= 0) return 0;
  }
  const candidates = await tx.agent.findMany({
    where: {
      status: 'AVAILABLE',
      connected: true,
      verticals: { has: call.vertical },
      campaigns: { some: { campaignId: call.campaignId } },
      AND: [
        { offers: { none: { callId: call.id, status: { in: BLOCKING_OFFER_STATUSES } } } },
        { offers: { none: { status: 'PENDING' } } },
      ],
    },
    select: { id: true },
    orderBy: [{ lastCallEndedAt: { sort: 'asc', nulls: 'first' } }, { statusSince: 'asc' }, { id: 'asc' }],
    take: slots,
  });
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
