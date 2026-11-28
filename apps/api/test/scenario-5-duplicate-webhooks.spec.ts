import { describe, expect, it } from 'vitest';
import { signedWebhook } from '../src/providers/simulated-provider';
import { createHarness } from './support/harness';

describe('Scenario 5 · the provider sends the same event more than once', () => {
  it('a webhook delivered twice creates one call and rings the agents once', async () => {
    const h = await createHarness();
    await h.createAgents(2);
    const webhook = h.incomingWebhook();

    const first = await h.sendWebhook(webhook);
    const second = await h.sendWebhook(webhook);

    expect(first.outcome).toBe('processed');
    expect(second).toMatchObject({ outcome: 'duplicate', callId: first.callId });
    expect(await h.prisma.call.count()).toBe(1);
    expect(h.notifier.offers).toHaveLength(2);
    const stored = await h.prisma.providerEvent.findFirstOrThrow();
    expect(stored.duplicateCount).toBe(1);
  });

  it('twenty concurrent deliveries of the same webhook: exactly one is processed', async () => {
    const h = await createHarness();
    await h.createAgents(3);
    const webhook = h.incomingWebhook();

    const outcomes = await Promise.all(Array.from({ length: 20 }, () => h.sendWebhook(webhook)));

    expect(outcomes.filter((o) => o.outcome === 'processed')).toHaveLength(1);
    expect(outcomes.filter((o) => o.outcome === 'duplicate')).toHaveLength(19);
    expect(await h.prisma.call.count()).toBe(1);
    expect(await h.prisma.callOffer.count()).toBe(3);
    const metrics = await h.views.metrics.read(h.clock.now());
    expect(metrics.health.duplicateWebhooks).toBe(19);
  });

  it('the same call resent under a new event id is still one call', async () => {
    const h = await createHarness();
    const webhook = h.incomingWebhook();
    await h.sendWebhook(webhook);
    const resent = await h.sendWebhook({ ...webhook, event_id: 'evt_retry_with_new_id' });

    expect(resent.outcome).toBe('duplicate');
    expect(await h.prisma.call.count()).toBe(1);
  });

  it('a repeated hangup is applied once', async () => {
    const h = await createHarness();
    await h.createAgent();
    const callId = await h.incoming();
    const call = await h.call(callId);
    const hangup = {
      type: 'call.hangup' as const,
      event_id: 'evt_hangup_1',
      call_sid: call.providerCallId,
      timestamp: h.clock.now().toISOString(),
    };

    await Promise.all([h.sendWebhook(hangup), h.sendWebhook(hangup), h.sendWebhook(hangup)]);

    expect((await h.call(callId)).status).toBe('ABANDONED');
    expect(await h.prisma.callEvent.count({ where: { callId, type: 'abandoned' } })).toBe(1);
  });

  it('a webhook with a forged signature is refused and changes nothing', async () => {
    const h = await createHarness();
    const { rawBody } = signedWebhook('not-the-real-secret-value', h.incomingWebhook());
    const forged = signedWebhook('not-the-real-secret-value', h.incomingWebhook());

    await expect(h.webhooks.handle(h.provider.name, rawBody, forged.headers)).rejects.toMatchObject({
      code: 'INVALID_SIGNATURE',
    });
    expect(await h.prisma.call.count()).toBe(0);
  });
});
