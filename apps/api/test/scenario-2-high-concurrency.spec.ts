import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { createHarness, settledResults } from './support/harness';
import { expectConsistent } from './support/invariants';

const OPEN = ['RECEIVED', 'QUEUED', 'RINGING'] as const;

describe('Scenario 2 · high concurrency', () => {
  it('500 calls arrive at once for 50 agents: every call ends up assigned exactly once', async () => {
    const h = await createHarness({ wrapUpMs: 0, callAnswerTimeoutMs: 60 * 60_000 });
    const agents = await h.createAgents(50);

    const ingestStarted = performance.now();
    const callIds = await Promise.all(Array.from({ length: 500 }, () => h.incoming()));
    const ingestMs = performance.now() - ingestStarted;

    expect(new Set(callIds).size).toBe(500);
    expect(await h.prisma.callOffer.count({ where: { status: 'PENDING' } })).toBe(agents.length);
    await expectConsistent(h.prisma);

    let rounds = 0;
    let claimAttempts = 0;
    let claimsLost = 0;
    const roundsStarted = performance.now();
    while ((await h.prisma.call.count({ where: { status: { in: [...OPEN] } } })) > 0) {
      rounds += 1;
      if (rounds > 200) throw new Error('calls are not draining');

      const ringing = await h.prisma.callOffer.findMany({ where: { status: 'PENDING' } });
      const { rejected } = await settledResults(ringing.map((offer) => h.distribution.accept(offer.callId, offer.agentId)));
      claimAttempts += ringing.length;
      claimsLost += rejected.length;
      await expectConsistent(h.prisma);

      const live = await h.prisma.call.findMany({ where: { status: 'ASSIGNED' } });
      expect(live.length).toBeLessThanOrEqual(agents.length);
      await Promise.all(
        live.map((call) => (call.winnerAgentId ? h.distribution.agentHangup(call.id, call.winnerAgentId) : null)),
      );
      await h.distribution.sweep();
    }
    const drainMs = performance.now() - roundsStarted;

    expect(await h.prisma.call.count({ where: { status: 'COMPLETED' } })).toBe(500);
    expect(await h.prisma.callOffer.count({ where: { status: 'ACCEPTED' } })).toBe(500);
    await expectConsistent(h.prisma);

    console.log(
      `[scenario 2] 500 webhooks ingested concurrently in ${ingestMs.toFixed(0)} ms; ` +
        `drained in ${rounds} rounds / ${drainMs.toFixed(0)} ms; ${claimAttempts} claims, ${claimsLost} lost races`,
    );
  });

  it('every ringing agent plus five strangers per call claim at once: never a double assignment', async () => {
    const h = await createHarness();
    const agents = await h.createAgents(100);
    const callIds = await Promise.all(Array.from({ length: 100 }, () => h.incoming()));
    const ringing = await h.prisma.callOffer.findMany({ where: { status: 'PENDING' } });

    const claims = [
      ...ringing.map((offer) => [offer.callId, offer.agentId] as const),
      ...callIds.flatMap((callId, i) => agents.slice(i % 95, (i % 95) + 5).map((agentId) => [callId, agentId] as const)),
    ];
    const { fulfilled } = await settledResults(claims.map(([callId, agentId]) => h.distribution.accept(callId, agentId)));
    const assigned = await h.prisma.call.count({ where: { status: 'ASSIGNED' } });
    expect(fulfilled).toHaveLength(assigned);
    await expectConsistent(h.prisma);
  });
});
