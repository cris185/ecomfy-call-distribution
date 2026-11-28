import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { DomainError } from '../src/errors';
import { createApp } from '../src/http/app';
import { createHarness, settledResults } from './support/harness';
import { expectConsistent } from './support/invariants';

const codeOf = (reason: unknown) => (reason instanceof DomainError ? reason.code : String(reason));

describe('Scenario 1 · several agents accept the same call at the same time', () => {
  it('three agents race: exactly one wins, the other two are told it was taken', async () => {
    const h = await createHarness();
    const agents = await h.createAgents(3);
    const callId = await h.incoming();

    expect((await h.call(callId)).status).toBe('RINGING');
    expect(h.notifier.offers.map((offer) => offer.agentId).sort()).toEqual([...agents].sort());

    const { fulfilled, rejected } = await settledResults(agents.map((agentId) => h.distribution.accept(callId, agentId)));

    expect(fulfilled).toHaveLength(1);
    expect(rejected.map(codeOf)).toEqual(['CALL_ALREADY_TAKEN', 'CALL_ALREADY_TAKEN']);

    const call = await h.call(callId);
    expect(call.status).toBe('ASSIGNED');
    expect(agents).toContain(call.winnerAgentId);

    const offers = await h.offers(callId);
    expect(offers.filter((offer) => offer.status === 'ACCEPTED')).toHaveLength(1);
    expect(offers.filter((offer) => offer.status === 'LOST')).toHaveLength(2);

    const statuses = await Promise.all(agents.map(async (id) => (await h.agent(id)).status));
    expect(statuses.filter((status) => status === 'BUSY')).toHaveLength(1);

    const losers = agents.filter((id) => id !== call.winnerAgentId).sort();
    expect(h.notifier.taken.flatMap((t) => t.agentIds).sort()).toEqual(losers);
    expect(await h.prisma.callEvent.count({ where: { callId, type: 'claim_lost' } })).toBe(2);
    await expectConsistent(h.prisma);
  });

  it('holds over 50 rounds of 10 agents racing for the same call (ring group: everyone)', async () => {
    const h = await createHarness({ wrapUpMs: 0, ringGroupSize: 0 });
    const agents = await h.createAgents(10);

    for (let round = 0; round < 50; round += 1) {
      const callId = await h.incoming();
      const { fulfilled, rejected } = await settledResults(agents.map((agentId) => h.distribution.accept(callId, agentId)));
      expect(fulfilled).toHaveLength(1);
      expect(new Set(rejected.map(codeOf))).toEqual(new Set(['CALL_ALREADY_TAKEN']));
      await expectConsistent(h.prisma);

      const { winnerAgentId } = await h.call(callId);
      if (!winnerAgentId) throw new Error('no winner');
      await h.distribution.agentHangup(callId, winnerAgentId);
      await h.distribution.sweep();
    }
    expect(await h.prisma.call.count({ where: { status: 'COMPLETED' } })).toBe(50);
  });

  it('the guarantee lives in the backend: concurrent HTTP requests get one 200 and 409s naming the winner', async () => {
    const h = await createHarness();
    const app = createApp(h, { webOrigin: '*', simulatorSecret: 'unused-secret-for-this-test' });
    const agents = await h.createAgents(3);
    const callId = await h.incoming();

    const responses = await Promise.all(
      agents.map((agentId) => request(app).post(`/calls/${callId}/accept`).send({ agentId })),
    );

    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([200, 409, 409]);
    const winner = responses.find((response) => response.status === 200);
    const winnerName = winner?.body.winner?.name;
    for (const response of responses.filter((r) => r.status === 409)) {
      expect(response.body.error.code).toBe('CALL_ALREADY_TAKEN');
      expect(response.body.error.details.winnerName).toBe(winnerName);
    }
  });

  it('one agent cannot win two calls at once', async () => {
    const h = await createHarness();
    const [first, second] = [await h.createAgent(), await h.createAgent()];
    if (!first || !second) throw new Error('agents not created');
    const callA = await h.incoming();
    const callB = await h.incoming();

    expect((await h.offers(callA)).map((offer) => offer.agentId).sort()).toEqual([first, second].sort());
    expect(await h.offers(callB)).toHaveLength(0);

    await h.distribution.accept(callA, first);
    expect((await h.offers(callB)).map((offer) => offer.agentId)).toEqual([second]);
    await expect(h.distribution.accept(callB, first)).rejects.toMatchObject({ code: 'OFFER_NOT_PENDING' });
    await h.distribution.accept(callB, second);
    await expectConsistent(h.prisma);
  });
});
