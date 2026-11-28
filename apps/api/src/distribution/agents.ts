import { OPEN_CALL_STATUSES, isOpenCallStatus, type OfferCancelReason } from '@ecomfy/shared';
import { DomainError } from '../errors';
import { recordEvent, withCallLock, type Ctx } from './context';
import type { Effects } from './effects';
import { BLOCKING_OFFER_STATUSES, settleOpenCall, toOfferPayload } from './offering';

const OPEN = [...OPEN_CALL_STATUSES];

/** Withdraws an agent's ringing offers, one call lock at a time, and re-settles each call. */
export async function withdrawOffers(
  ctx: Ctx,
  fx: Effects,
  agentId: string,
  reason: OfferCancelReason,
): Promise<void> {
  const now = ctx.clock.now();
  const ringing = await ctx.prisma.callOffer.findMany({ where: { agentId, status: 'PENDING' }, select: { callId: true } });
  for (const { callId } of ringing) {
    await withCallLock(ctx, callId, fx, async (tx, call, local) => {
      const offer = await tx.callOffer.updateMany({
        where: { callId, agentId, status: 'PENDING' },
        data: { status: 'CANCELLED', cancelReason: reason },
      });
      if (offer.count === 0) return;
      await recordEvent(tx, callId, 'offer_cancelled', now, agentId, { reason });
      local.cancelled.push({ agentIds: [agentId], payload: { callId, reason } });
      local.agents.add(agentId);
      local.calls.add(callId);
      if (call.status === 'RINGING' && call.deadline > now) await settleOpenCall(tx, call, now, local, ctx.settings.ringGroupSize);
    });
  }
}

const isRinging = async (ctx: Ctx, agentId: string) =>
  (await ctx.prisma.callOffer.count({ where: { agentId, status: 'PENDING' } })) > 0;

/**
 * Rings a newly free agent for the oldest waiting call they can take. Walks the queue
 * oldest first and stops as soon as the agent is ringing (one call at a time).
 */
export async function offerWaitingCalls(ctx: Ctx, fx: Effects, agentId: string): Promise<void> {
  const now = ctx.clock.now();
  const agent = await ctx.prisma.agent.findUnique({ where: { id: agentId }, include: { campaigns: true } });
  if (!agent || agent.status !== 'AVAILABLE' || !agent.connected || (await isRinging(ctx, agentId))) return;
  const waiting = await ctx.prisma.call.findMany({
    where: {
      status: { in: OPEN },
      deadline: { gt: now },
      campaignId: { in: agent.campaigns.map((link) => link.campaignId) },
      vertical: { in: agent.verticals },
      offers: { none: { agentId, status: { in: BLOCKING_OFFER_STATUSES } } },
    },
    orderBy: { receivedAt: 'asc' },
    select: { id: true },
    take: 25,
  });
  for (const { id } of waiting) {
    await withCallLock(ctx, id, fx, async (tx, call, local) => {
      if (!isOpenCallStatus(call.status) || call.deadline <= now) return;
      await settleOpenCall(tx, call, now, local, ctx.settings.ringGroupSize);
    });
    if (await isRinging(ctx, agentId)) return;
  }
}

/** A console opened. It gets back whatever is still ringing for it. */
export async function agentConnected(ctx: Ctx, fx: Effects, agentId: string): Promise<void> {
  const now = ctx.clock.now();
  const agent = await ctx.prisma.agent.update({
    where: { id: agentId },
    data: { connected: true, disconnectedAt: null },
  });
  const ringing = await ctx.prisma.callOffer.findMany({
    where: { agentId, status: 'PENDING', call: { status: 'RINGING', deadline: { gt: now } } },
    include: { call: { include: { campaign: true } } },
  });
  for (const offer of ringing) fx.offers.push({ agentId, payload: toOfferPayload(offer.call, offer.offeredAt) });
  fx.agents.add(agentId);
  if (agent.status === 'AVAILABLE') fx.agentsFreed.push(agentId);
}

/** The last console closed. Nothing is withdrawn until the grace period runs out. */
export async function agentDisconnected(ctx: Ctx, fx: Effects, agentId: string): Promise<void> {
  const now = ctx.clock.now();
  await ctx.prisma.agent.updateMany({ where: { id: agentId }, data: { connected: false, disconnectedAt: now } });
  fx.wakeups.push(new Date(now.getTime() + ctx.settings.reconnectGraceMs));
  fx.agents.add(agentId);
}

export async function setAgentStatus(ctx: Ctx, fx: Effects, agentId: string, status: 'AVAILABLE' | 'OFFLINE'): Promise<void> {
  const now = ctx.clock.now();
  const agent = await ctx.prisma.agent.findUnique({ where: { id: agentId } });
  if (!agent) throw new DomainError('NOT_FOUND', 'Agent not found');
  if (agent.status === status) return;

  const changed = await ctx.prisma.agent.updateMany({
    where: {
      id: agentId,
      OR: [{ status: status === 'AVAILABLE' ? 'OFFLINE' : 'AVAILABLE' }, { status: 'BUSY', wrapUpUntil: { not: null } }],
    },
    data: { status, statusSince: now, wrapUpUntil: null },
  });
  if (changed.count === 0) throw new DomainError('AGENT_HAS_ACTIVE_CALL', 'The agent is on a call');
  fx.agents.add(agentId);
  if (status === 'AVAILABLE') fx.agentsFreed.push(agentId);
  else await withdrawOffers(ctx, fx, agentId, 'agent_offline');
}

/** Wrap-up is over: back to AVAILABLE, or OFFLINE if nobody is at the console. */
export async function releaseWrappedUpAgents(ctx: Ctx, fx: Effects): Promise<void> {
  const now = ctx.clock.now();
  const due = await ctx.prisma.agent.findMany({
    where: { status: 'BUSY', wrapUpUntil: { lte: now } },
    select: { id: true, connected: true },
  });
  for (const agent of due) {
    const next = agent.connected ? 'AVAILABLE' : 'OFFLINE';
    const released = await ctx.prisma.agent.updateMany({
      where: { id: agent.id, status: 'BUSY', wrapUpUntil: { lte: now } },
      data: { status: next, statusSince: now, wrapUpUntil: null },
    });
    if (released.count === 0) continue;
    fx.agents.add(agent.id);
    if (next === 'AVAILABLE') fx.agentsFreed.push(agent.id);
  }
}

/** Agents whose grace period ran out: their offers go to the others and they go OFFLINE. */
export async function dropVanishedAgents(ctx: Ctx, fx: Effects): Promise<void> {
  const now = ctx.clock.now();
  const cutoff = new Date(now.getTime() - ctx.settings.reconnectGraceMs);
  const vanished = await ctx.prisma.agent.findMany({
    where: {
      connected: false,
      disconnectedAt: { lte: cutoff },
      OR: [{ status: 'AVAILABLE' }, { offers: { some: { status: 'PENDING' } } }],
    },
    select: { id: true },
  });
  for (const { id } of vanished) {
    await withdrawOffers(ctx, fx, id, 'agent_disconnected');
    const dropped = await ctx.prisma.agent.updateMany({
      where: { id, connected: false, status: 'AVAILABLE' },
      data: { status: 'OFFLINE', statusSince: now },
    });
    if (dropped.count) fx.agents.add(id);
  }
}

/** Records when the agent's browser acknowledged the offer. */
export async function markOfferDelivered(ctx: Ctx, callId: string, agentId: string): Promise<void> {
  const now = ctx.clock.now();
  const offer = await ctx.prisma.callOffer.findUnique({ where: { callId_agentId: { callId, agentId } } });
  if (!offer || offer.deliveredAt) return;
  const marked = await ctx.prisma.callOffer.updateMany({
    where: { callId, agentId, deliveredAt: null, offeredAt: offer.offeredAt },
    data: { deliveredAt: now },
  });
  if (marked.count === 0) return;
  await ctx.prisma.callEvent.create({
    data: { callId, agentId, type: 'offer_delivered', at: now, data: { latencyMs: now.getTime() - offer.offeredAt.getTime() } },
  });
}
