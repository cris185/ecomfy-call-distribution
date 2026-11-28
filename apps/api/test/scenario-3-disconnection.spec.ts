import { describe, expect, it, vi } from 'vitest';
import { createHarness } from './support/harness';
import { expectConsistent } from './support/invariants';

const GRACE = 10_000;

describe('Scenario 3 · an agent loses the connection', () => {
  it('before accepting: the offer survives the grace period, then goes to the others', async () => {
    const h = await createHarness();
    const [dropped, steady] = await h.createAgents(2);
    if (!dropped || !steady) throw new Error('agents not created');
    const callId = await h.incoming();

    await h.distribution.agentDisconnected(dropped);
    expect((await h.agent(dropped)).connected).toBe(false);
    expect((await h.offers(callId)).find((o) => o.agentId === dropped)?.status).toBe('PENDING');

    h.clock.advance(GRACE + 1);
    await h.distribution.sweep();

    const offer = (await h.offers(callId)).find((o) => o.agentId === dropped);
    expect(offer).toMatchObject({ status: 'CANCELLED', cancelReason: 'agent_disconnected' });
    expect((await h.agent(dropped)).status).toBe('OFFLINE');
    expect((await h.call(callId)).status).toBe('RINGING');
    expect(h.notifier.cancelled).toContainEqual({
      agentIds: [dropped],
      payload: { callId, reason: 'agent_disconnected' },
    });

    await h.distribution.accept(callId, steady);
    expect((await h.call(callId)).winnerAgentId).toBe(steady);
    await expectConsistent(h.prisma);
  });

  it('if the only ringing agent drops, the call goes back to the queue and to the next agent who appears', async () => {
    const h = await createHarness();
    const dropped = await h.createAgent();
    const callId = await h.incoming();

    await h.distribution.agentDisconnected(dropped);
    h.clock.advance(GRACE + 1);
    await h.distribution.sweep();
    expect((await h.call(callId)).status).toBe('QUEUED');

    const newcomer = await h.createAgent();
    expect((await h.call(callId)).status).toBe('RINGING');
    await h.distribution.accept(callId, newcomer);
    expect((await h.call(callId)).status).toBe('ASSIGNED');
  });

  it('reconnecting within the grace period brings the same offer back, and it can still be accepted', async () => {
    const h = await createHarness();
    const agentId = await h.createAgent();
    const callId = await h.incoming();
    expect(h.notifier.offersTo(agentId)).toHaveLength(1);

    await h.distribution.agentDisconnected(agentId);
    h.clock.advance(GRACE / 2);
    await h.distribution.agentConnected(agentId);
    expect(h.notifier.offersTo(agentId).map((o) => o.payload.callId)).toEqual([callId, callId]);

    h.clock.advance(GRACE);
    await h.distribution.sweep();
    expect((await h.offers(callId))[0]?.status).toBe('PENDING');
    await h.distribution.accept(callId, agentId);
    expect((await h.call(callId)).winnerAgentId).toBe(agentId);
  });

  it('a disconnected agent is not offered new calls', async () => {
    const h = await createHarness();
    const [dropped, steady] = await h.createAgents(2);
    if (!dropped || !steady) throw new Error('agents not created');
    await h.distribution.agentDisconnected(dropped);

    const callId = await h.incoming();
    expect((await h.offers(callId)).map((o) => o.agentId)).toEqual([steady]);
  });

  it('right after accepting: the assignment stands, the call goes on, and the agent ends OFFLINE', async () => {
    const h = await createHarness();
    const agentId = await h.createAgent();
    const callId = await h.incoming();
    await h.distribution.accept(callId, agentId);
    await h.distribution.agentDisconnected(agentId);

    await h.providerConnects(callId);
    h.clock.advance(GRACE + 1);
    await h.distribution.sweep();
    expect((await h.call(callId)).status).toBe('CONNECTED');
    expect((await h.agent(agentId)).status).toBe('BUSY');

    await h.callerHangsUp(callId);
    expect((await h.call(callId)).endReason).toBe('completed_by_caller');
    h.clock.advance(5_000);
    await h.distribution.sweep();
    expect((await h.agent(agentId)).status).toBe('OFFLINE');
  });

  it('if the provider cannot reach the winner, the call goes back to the agents who lost it', async () => {
    const h = await createHarness();
    const [winner, other] = await h.createAgents(2);
    if (!winner || !other) throw new Error('agents not created');
    const callId = await h.incoming();
    h.provider.failBridges = true;

    await h.distribution.accept(callId, winner);
    await vi.waitFor(async () => expect((await h.call(callId)).status).toBe('RINGING'));

    expect((await h.agent(winner)).status).toBe('OFFLINE');
    expect((await h.offers(callId)).find((o) => o.agentId === other)?.status).toBe('PENDING');
    h.provider.failBridges = false;
    await h.distribution.accept(callId, other);
    expect((await h.call(callId)).winnerAgentId).toBe(other);
    await expectConsistent(h.prisma);
  });
});
