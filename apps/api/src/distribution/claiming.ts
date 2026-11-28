import { DomainError } from '../errors';
import { recordEvent, withCallLock, type Ctx } from './context';
import type { Effects } from './effects';
import { settleOpenCall } from './offering';

/**
 * The single-assignment guarantee. With the call's row locked:
 *   1. the call must still be RINGING inside its answer window;
 *   2. this agent's offer must still be PENDING;
 *   3. the agent must still be AVAILABLE (they may have won another call a moment ago);
 * then the call, the offer and the agent change together, or not at all.
 *
 * Concurrent claims for the same call queue on the lock. The first commits; the rest
 * wake up, read ASSIGNED and get CALL_ALREADY_TAKEN. Two partial unique indexes in the
 * schema back this up even if this code had a bug.
 */
export async function acceptOffer(ctx: Ctx, fx: Effects, callId: string, agentId: string): Promise<void> {
  const now = ctx.clock.now();
  try {
    const found = await withCallLock(ctx, callId, fx, async (tx, call, local) => {
      if (call.status !== 'RINGING') {
        if (call.winnerAgentId) {
          const winner = await tx.agent.findUnique({ where: { id: call.winnerAgentId }, select: { name: true } });
          throw new DomainError('CALL_ALREADY_TAKEN', 'Another agent already took this call', {
            winnerAgentId: call.winnerAgentId,
            winnerName: winner?.name ?? null,
          });
        }
        throw new DomainError('CALL_NOT_RINGING', `The call is ${call.status.toLowerCase()}`);
      }
      if (call.deadline <= now) throw new DomainError('CALL_NOT_RINGING', 'The answer window has closed');

      const offer = await tx.callOffer.updateMany({
        where: { callId, agentId, status: 'PENDING' },
        data: { status: 'ACCEPTED', respondedAt: now },
      });
      if (offer.count !== 1) throw new DomainError('OFFER_NOT_PENDING', 'This agent has no open offer for the call');

      const agent = await tx.agent.updateMany({
        where: { id: agentId, status: 'AVAILABLE' },
        data: { status: 'BUSY', statusSince: now },
      });
      if (agent.count !== 1) throw new DomainError('AGENT_NOT_AVAILABLE', 'The agent is no longer available');

      await tx.call.update({
        where: { id: callId },
        data: { status: 'ASSIGNED', winnerAgentId: agentId, assignedAt: now },
      });

      const losers = await tx.callOffer.findMany({ where: { callId, status: 'PENDING' }, select: { agentId: true } });
      await tx.callOffer.updateMany({ where: { callId, status: 'PENDING' }, data: { status: 'LOST' } });
      const winner = await tx.agent.findUniqueOrThrow({ where: { id: agentId }, select: { name: true } });

      await tx.callEvent.createMany({
        data: [
          { callId, agentId, type: 'assigned', at: now, data: { msSinceReceived: now.getTime() - call.receivedAt.getTime() } },
          ...losers.map((loser) => ({ callId, agentId: loser.agentId, type: 'offer_lost', at: now })),
        ],
      });

      const loserIds = losers.map((loser) => loser.agentId);
      if (loserIds.length) local.taken.push({ agentIds: loserIds, payload: { callId, winnerName: winner.name } });
      loserIds.forEach((id) => local.agents.add(id));
      local.agentsFreed.push(...loserIds);
      local.agents.add(agentId);
      local.calls.add(callId);
      local.bridges.push({ provider: call.provider, callId, providerCallId: call.providerCallId, agentId });
      local.agentsBusied.push(agentId);
    });
    if (found === null) throw new DomainError('NOT_FOUND', 'Call not found');
  } catch (error) {
    if (error instanceof DomainError && error.code === 'CALL_ALREADY_TAKEN') {
      await ctx.prisma.callEvent.create({ data: { callId, agentId, type: 'claim_lost', at: now } });
      fx.agents.add(agentId);
    }
    throw error;
  }
}

/** A rejecting agent is not offered this call again. */
export async function rejectOffer(ctx: Ctx, fx: Effects, callId: string, agentId: string): Promise<void> {
  const now = ctx.clock.now();
  const found = await withCallLock(ctx, callId, fx, async (tx, call, local) => {
    const offer = await tx.callOffer.updateMany({
      where: { callId, agentId, status: 'PENDING' },
      data: { status: 'REJECTED', respondedAt: now },
    });
    if (offer.count !== 1) throw new DomainError('OFFER_NOT_PENDING', 'This agent has no open offer for the call');
    await recordEvent(tx, callId, 'rejected', now, agentId);
    local.agents.add(agentId);
    local.agentsFreed.push(agentId);
    local.calls.add(callId);
    if (call.status === 'RINGING' && call.deadline > now) await settleOpenCall(tx, call, now, local, ctx.settings.ringGroupSize);
  });
  if (found === null) throw new DomainError('NOT_FOUND', 'Call not found');
}
