import { Prisma, type OfferStatus } from '@prisma/client';
import { OPEN_CALL_STATUSES, isOpenCallStatus, type EndReason, type OfferCancelReason } from '@ecomfy/shared';
import { DomainError } from '../errors';
import type { IncomingCall } from '../providers/telephony-provider';
import { inTransaction, recordEvent, withCallLock, type Ctx, type LockedCall, type Tx } from './context';
import type { Effects } from './effects';
import { settleOpenCall } from './offering';

const isOpen = (call: LockedCall) => isOpenCallStatus(call.status);
const isActive = (call: LockedCall) => call.status === 'ASSIGNED' || call.status === 'CONNECTED';

/** Registers the call and rings every eligible agent at once, in one transaction. */
export async function ingestCall(ctx: Ctx, fx: Effects, incoming: IncomingCall): Promise<{ callId: string; duplicate: boolean }> {
  const now = ctx.clock.now();
  const campaign = await ctx.prisma.campaign.findUnique({ where: { id: incoming.campaignId } });
  if (!campaign) throw new DomainError('NOT_FOUND', `Unknown campaign ${incoming.campaignId}`);
  const deadline = new Date(now.getTime() + ctx.settings.callAnswerTimeoutMs);
  try {
    const callId = await inTransaction(ctx, fx, async (tx, local) => {
      const call = await tx.call.create({
        data: {
          providerCallId: incoming.providerCallId,
          provider: incoming.provider,
          fromNumber: incoming.fromNumber,
          campaignId: incoming.campaignId,
          vertical: incoming.vertical,
          providerReceivedAt: incoming.occurredAt,
          receivedAt: now,
          deadline,
        },
        include: { campaign: true },
      });
      await recordEvent(tx, call.id, 'received', now, null, {
        providerLatencyMs: now.getTime() - incoming.occurredAt.getTime(),
      });
      local.calls.add(call.id);
      local.wakeups.push(deadline);
      await settleOpenCall(tx, call, now, local, ctx.settings.ringGroupSize);
      return call.id;
    });
    return { callId, duplicate: false };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const existing = await ctx.prisma.call.findUniqueOrThrow({ where: { providerCallId: incoming.providerCallId } });
      return { callId: existing.id, duplicate: true };
    }
    throw error;
  }
}

async function closeOpenCall(
  tx: Tx,
  call: LockedCall,
  now: Date,
  fx: Effects,
  outcome: { status: 'UNANSWERED' | 'ABANDONED'; endReason: EndReason; offers: OfferStatus; reason: OfferCancelReason },
): Promise<void> {
  const ringing = await tx.callOffer.findMany({ where: { callId: call.id, status: 'PENDING' }, select: { agentId: true } });
  await tx.callOffer.updateMany({
    where: { callId: call.id, status: 'PENDING' },
    data: { status: outcome.offers, cancelReason: outcome.reason },
  });
  await tx.call.update({
    where: { id: call.id },
    data: { status: outcome.status, endReason: outcome.endReason, endedAt: now },
  });
  await recordEvent(tx, call.id, outcome.status.toLowerCase(), now, null, { reason: outcome.endReason });
  const agentIds = ringing.map((offer) => offer.agentId);
  if (agentIds.length) fx.cancelled.push({ agentIds, payload: { callId: call.id, reason: outcome.reason } });
  agentIds.forEach((id) => fx.agents.add(id));
  fx.agentsFreed.push(...agentIds);
  fx.calls.add(call.id);
}

/** Ends a call an agent holds. The agent stays BUSY through wrap-up. */
async function completeActiveCall(tx: Tx, call: LockedCall, now: Date, fx: Effects, endReason: EndReason, wrapUpMs: number) {
  await tx.call.update({ where: { id: call.id }, data: { status: 'COMPLETED', endReason, endedAt: now } });
  await recordEvent(tx, call.id, 'completed', now, call.winnerAgentId, { reason: endReason });
  if (call.winnerAgentId) {
    const wrapUpUntil = new Date(now.getTime() + wrapUpMs);
    await tx.agent.update({ where: { id: call.winnerAgentId }, data: { wrapUpUntil, lastCallEndedAt: now } });
    fx.wakeups.push(wrapUpUntil);
    fx.agents.add(call.winnerAgentId);
  }
  fx.calls.add(call.id);
}

/** The prospect hung up: abandoned if nobody had taken it yet, completed otherwise. */
export async function callerHungUp(ctx: Ctx, fx: Effects, providerCallId: string): Promise<void> {
  const now = ctx.clock.now();
  const row = await ctx.prisma.call.findUnique({ where: { providerCallId }, select: { id: true } });
  if (!row) return;
  await withCallLock(ctx, row.id, fx, async (tx, call, local) => {
    if (isOpen(call)) {
      await closeOpenCall(tx, call, now, local, {
        status: 'ABANDONED',
        endReason: 'caller_hung_up',
        offers: 'CANCELLED',
        reason: 'caller_hung_up',
      });
    } else if (isActive(call)) {
      await completeActiveCall(tx, call, now, local, 'completed_by_caller', ctx.settings.wrapUpMs);
    }
  });
}

export async function agentHungUp(ctx: Ctx, fx: Effects, callId: string, agentId: string): Promise<void> {
  const now = ctx.clock.now();
  const found = await withCallLock(ctx, callId, fx, async (tx, call, local) => {
    if (!isActive(call) || call.winnerAgentId !== agentId) {
      throw new DomainError('CALL_NOT_ACTIVE', 'This agent is not on this call');
    }
    await completeActiveCall(tx, call, now, local, 'completed_by_agent', ctx.settings.wrapUpMs);
    local.hangups.push({ provider: call.provider, providerCallId: call.providerCallId });
  });
  if (found === null) throw new DomainError('NOT_FOUND', 'Call not found');
}

/** The provider joined the prospect's leg and the agent's leg. */
export async function providerConnected(ctx: Ctx, fx: Effects, providerCallId: string): Promise<void> {
  const now = ctx.clock.now();
  const row = await ctx.prisma.call.findUnique({ where: { providerCallId }, select: { id: true } });
  if (!row) return;
  await withCallLock(ctx, row.id, fx, async (tx, call, local) => {
    if (call.status !== 'ASSIGNED') return;
    await tx.call.update({ where: { id: call.id }, data: { status: 'CONNECTED', connectedAt: now } });
    await recordEvent(tx, call.id, 'connected', now, call.winnerAgentId, {
      msSinceAssigned: call.assignedAt ? now.getTime() - call.assignedAt.getTime() : null,
    });
    local.calls.add(call.id);
  });
}

/**
 * The provider could not reach the winning agent. The agent goes OFFLINE (their device
 * is not answering) and the call goes back to the others inside the same window.
 */
export async function bridgeFailed(ctx: Ctx, fx: Effects, callId: string, agentId: string): Promise<void> {
  const now = ctx.clock.now();
  await withCallLock(ctx, callId, fx, async (tx, call, local) => {
    if (call.status !== 'ASSIGNED' || call.winnerAgentId !== agentId) return;
    await tx.callOffer.update({
      where: { callId_agentId: { callId, agentId } },
      data: { status: 'CANCELLED', cancelReason: 'bridge_failed' },
    });
    await tx.callOffer.deleteMany({ where: { callId, status: 'LOST' } });
    await tx.agent.update({ where: { id: agentId }, data: { status: 'OFFLINE', statusSince: now } });
    const reopened = await tx.call.update({
      where: { id: callId },
      data: { status: 'QUEUED', winnerAgentId: null, assignedAt: null },
      include: { campaign: true },
    });
    await recordEvent(tx, callId, 'bridge_failed', now, agentId);
    local.agents.add(agentId);
    local.calls.add(callId);
    if (reopened.deadline > now) await settleOpenCall(tx, reopened, now, local, ctx.settings.ringGroupSize);
  });
}

/** Closes every open call whose answer window has passed. */
export async function expireDueCalls(ctx: Ctx, fx: Effects): Promise<number> {
  const now = ctx.clock.now();
  const due = await ctx.prisma.call.findMany({
    where: { status: { in: [...OPEN_CALL_STATUSES] }, deadline: { lte: now } },
    select: { id: true },
    orderBy: { deadline: 'asc' },
    take: 500,
  });
  let expired = 0;
  for (const { id } of due) {
    await withCallLock(ctx, id, fx, async (tx, call, local) => {
      if (!isOpen(call) || call.deadline > now) return;
      await closeOpenCall(tx, call, now, local, {
        status: 'UNANSWERED',
        endReason: call.ringStartedAt ? 'no_answer' : 'no_agents',
        offers: 'EXPIRED',
        reason: 'call_unanswered',
      });
      expired += 1;
    });
  }
  return expired;
}
