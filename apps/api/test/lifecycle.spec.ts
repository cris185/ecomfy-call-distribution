import { describe, expect, it } from 'vitest';
import { buildContainer } from '../src/container';
import { createHarness, DEFAULT_SETTINGS } from './support/harness';
import { RecordingNotifier, RecordingScheduler } from './support/fakes';
import { expectConsistent } from './support/invariants';

describe('Call lifecycle', () => {
  it('happy path: ring, assign, connect, complete, wrap-up, available again', async () => {
    const h = await createHarness();
    const agentId = await h.createAgent();
    const callId = await h.incoming();

    await h.distribution.accept(callId, agentId);
    expect((await h.call(callId)).status).toBe('ASSIGNED');
    expect(h.provider.bridges).toEqual([expect.objectContaining({ callId, agentId })]);

    await h.providerConnects(callId);
    expect((await h.call(callId)).status).toBe('CONNECTED');

    await h.distribution.agentHangup(callId, agentId);
    expect(await h.call(callId)).toMatchObject({ status: 'COMPLETED', endReason: 'completed_by_agent' });
    expect((await h.agent(agentId)).status).toBe('BUSY');

    h.clock.advance(4_999);
    await h.distribution.sweep();
    expect((await h.agent(agentId)).status).toBe('BUSY');
    h.clock.advance(1);
    await h.distribution.sweep();
    expect((await h.agent(agentId)).status).toBe('AVAILABLE');
  });

  it('nobody answers within 30 s: UNANSWERED, offers expire and agents are told', async () => {
    const h = await createHarness();
    const agents = await h.createAgents(2);
    const callId = await h.incoming();

    h.clock.advance(30_000);
    await expect(h.distribution.accept(callId, agents[0] ?? '')).rejects.toMatchObject({ code: 'CALL_NOT_RINGING' });

    await h.distribution.sweep();
    expect(await h.call(callId)).toMatchObject({ status: 'UNANSWERED', endReason: 'no_answer' });
    expect((await h.offers(callId)).map((o) => o.status)).toEqual(['EXPIRED', 'EXPIRED']);
    expect(h.notifier.cancelled[0]?.payload).toEqual({ callId, reason: 'call_unanswered' });
  });

  it('the prospect hangs up while it rings: ABANDONED, offers cancelled, agents move to the next call', async () => {
    const h = await createHarness();
    const agentId = await h.createAgent();
    const first = await h.incoming();
    const second = await h.incoming();
    expect((await h.call(second)).status).toBe('QUEUED');

    await h.callerHangsUp(first);
    expect(await h.call(first)).toMatchObject({ status: 'ABANDONED', endReason: 'caller_hung_up' });
    expect((await h.offers(first))[0]).toMatchObject({ status: 'CANCELLED', cancelReason: 'caller_hung_up' });
    expect((await h.call(second)).status).toBe('RINGING');
    await expect(h.distribution.accept(first, agentId)).rejects.toMatchObject({ code: 'CALL_NOT_RINGING' });
  });

  it('rejections: the call keeps ringing for the rest, then waits, and is never re-offered to who said no', async () => {
    const h = await createHarness();
    const [a, b] = await h.createAgents(2);
    if (!a || !b) throw new Error('agents not created');
    const callId = await h.incoming();

    await h.distribution.reject(callId, a);
    expect((await h.call(callId)).status).toBe('RINGING');
    await h.distribution.reject(callId, b);
    expect((await h.call(callId)).status).toBe('QUEUED');

    await h.distribution.setAgentStatus(a, 'OFFLINE');
    await h.distribution.setAgentStatus(a, 'AVAILABLE');
    expect((await h.call(callId)).status).toBe('QUEUED');

    const c = await h.createAgent();
    expect((await h.call(callId)).status).toBe('RINGING');
    await h.distribution.accept(callId, c);
    expect(await h.prisma.callOffer.count({ where: { callId, status: 'REJECTED' } })).toBe(2);
  });

  it('the ring group is capped and longest-idle agents ring first', async () => {
    const h = await createHarness({ ringGroupSize: 2 });
    const agents: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      agents.push(await h.createAgent());
      h.clock.advance(1_000);
    }
    await h.prisma.agent.update({ where: { id: agents[0] ?? '' }, data: { lastCallEndedAt: h.clock.now() } });

    const callId = await h.incoming();
    const ringing = (await h.offers(callId)).map((o) => o.agentId).sort();
    expect(ringing).toEqual([agents[1], agents[2]].sort());
  });

  it('an agent on a call cannot go offline; one in wrap-up can', async () => {
    const h = await createHarness();
    const agentId = await h.createAgent();
    const callId = await h.incoming();
    await h.distribution.accept(callId, agentId);

    await expect(h.distribution.setAgentStatus(agentId, 'OFFLINE')).rejects.toMatchObject({ code: 'AGENT_HAS_ACTIVE_CALL' });
    await h.distribution.agentHangup(callId, agentId);
    await h.distribution.setAgentStatus(agentId, 'OFFLINE');
    expect((await h.agent(agentId)).status).toBe('OFFLINE');
  });

  it('deadlines live in the database: a fresh process closes what expired while it was down', async () => {
    const h = await createHarness();
    await h.createAgent();
    const callId = await h.incoming();
    h.clock.advance(31_000);

    const restarted = buildContainer({
      prisma: h.prisma,
      clock: h.clock,
      settings: DEFAULT_SETTINGS,
      notifier: new RecordingNotifier(),
      scheduler: new RecordingScheduler(),
      simulated: h.provider,
    });
    await restarted.distribution.sweep();
    expect((await h.call(callId)).status).toBe('UNANSWERED');
    await expectConsistent(h.prisma);
  });
});
