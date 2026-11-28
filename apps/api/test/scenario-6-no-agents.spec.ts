import { describe, expect, it } from 'vitest';
import { createHarness } from './support/harness';

describe('Scenario 6 · a call arrives and no eligible agent is available', () => {
  it('the call waits in the queue and nobody is rung', async () => {
    const h = await createHarness();
    await h.createAgent({ campaigns: ['auto-national'], verticals: ['auto'] });
    await h.createAgent({ status: 'OFFLINE' });
    await h.createAgent({ connect: false });
    await h.createAgent({ verticals: ['life'] });

    const callId = await h.incoming();

    expect((await h.call(callId)).status).toBe('QUEUED');
    expect(h.notifier.offers).toHaveLength(0);
    const queued = await h.prisma.callEvent.findFirstOrThrow({ where: { callId, type: 'queued' } });
    expect(queued.data).toEqual({ reason: 'no_eligible_agents' });
  });

  it('an agent who comes online inside the window gets the call at once', async () => {
    const h = await createHarness();
    const agentId = await h.createAgent({ status: 'OFFLINE' });
    const callId = await h.incoming();
    expect((await h.call(callId)).status).toBe('QUEUED');

    h.clock.advance(12_000);
    await h.distribution.setAgentStatus(agentId, 'AVAILABLE');

    expect((await h.call(callId)).status).toBe('RINGING');
    await h.distribution.accept(callId, agentId);
    const [view] = await h.views.calls.byIds([callId]);
    expect(view?.timeToAssignMs).toBe(12_000);
  });

  it('waiting calls are handed out oldest first', async () => {
    const h = await createHarness();
    const agentId = await h.createAgent({ status: 'OFFLINE' });
    const older = await h.incoming();
    h.clock.advance(1_000);
    const newer = await h.incoming();

    await h.distribution.setAgentStatus(agentId, 'AVAILABLE');
    expect((await h.call(older)).status).toBe('RINGING');
    expect((await h.call(newer)).status).toBe('QUEUED');
  });

  it('nobody within the 30 s window: UNANSWERED with reason no_agents', async () => {
    const h = await createHarness();
    const callId = await h.incoming();

    h.clock.advance(29_999);
    await h.distribution.sweep();
    expect((await h.call(callId)).status).toBe('QUEUED');

    h.clock.advance(1);
    await h.distribution.sweep();
    const call = await h.call(callId);
    expect(call).toMatchObject({ status: 'UNANSWERED', endReason: 'no_agents' });

    const metrics = await h.views.metrics.read(h.clock.now());
    expect(metrics.health.noAgentsRate).toBe(1);
    expect(metrics.calls.unanswered).toBe(1);
  });
});
