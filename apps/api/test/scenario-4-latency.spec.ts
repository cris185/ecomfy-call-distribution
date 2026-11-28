import { describe, expect, it } from 'vitest';
import { createHarness } from './support/harness';

describe('Scenario 4 · latency: every hop of the call is timestamped', () => {
  it('measures webhook, delivery per agent, assignment and provider connection', async () => {
    const h = await createHarness();
    const [fast, slow] = await h.createAgents(2);
    if (!fast || !slow) throw new Error('agents not created');
    const t0 = h.clock.now().getTime();

    const callId = await h.incoming({ timestamp: new Date(t0 - 250).toISOString() });
    const received = await h.prisma.callEvent.findFirstOrThrow({ where: { callId, type: 'received' } });
    expect(received.data).toEqual({ providerLatencyMs: 250 });

    h.clock.advance(40);
    await h.distribution.markDelivered(callId, fast);
    h.clock.advance(80);
    await h.distribution.markDelivered(callId, slow);
    await h.distribution.markDelivered(callId, slow);

    const offers = await h.offers(callId);
    const deliveryMs = Object.fromEntries(
      offers.map((o) => [o.agentId, (o.deliveredAt?.getTime() ?? NaN) - o.offeredAt.getTime()]),
    );
    expect(deliveryMs).toEqual({ [fast]: 40, [slow]: 120 });
    expect(await h.prisma.callEvent.count({ where: { callId, type: 'offer_delivered' } })).toBe(2);

    h.clock.advance(200);
    await h.distribution.accept(callId, fast);
    h.clock.advance(150);
    await h.providerConnects(callId);

    const [view] = await h.views.calls.byIds([callId]);
    expect(view).toMatchObject({ timeToAssignMs: 320, ringMs: 320, providerConnectMs: 150, status: 'CONNECTED' });

    const metrics = await h.views.metrics.read(h.clock.now());
    expect(metrics.timings).toMatchObject({
      avgTimeToAssignMs: 320,
      p50TimeToAssignMs: 320,
      avgRingMs: 320,
      avgProviderConnectMs: 150,
      p95NotificationDeliveryMs: 116,
    });
  });

  it('keeps the full ordered event log of the call', async () => {
    const h = await createHarness();
    const [a, b] = await h.createAgents(2);
    if (!a || !b) throw new Error('agents not created');
    const callId = await h.incoming();
    h.clock.advance(10);
    await h.distribution.markDelivered(callId, a);
    h.clock.advance(10);
    await h.distribution.accept(callId, a);
    await h.providerConnects(callId);
    h.clock.advance(60_000);
    await h.distribution.agentHangup(callId, a);

    const types = (await h.views.calls.events(callId)).map((event) => event.type);
    expect(types).toEqual(['received', 'offered', 'offered', 'offer_delivered', 'assigned', 'offer_lost', 'connected', 'completed']);
  });
});
