import type { Vertical } from '@ecomfy/shared';
import { ManualClock } from '../../src/clock';
import { buildContainer } from '../../src/container';
import type { DistributionSettings } from '../../src/distribution/context';
import { newCallSid, newEventId, signedWebhook, type SimulatedWebhook } from '../../src/providers/simulated-provider';
import { testPrisma, truncateAll } from './database';
import { RecordingNotifier, RecordingScheduler, TestProvider } from './fakes';

export const TEST_SECRET = 'test-secret-for-simulated-provider';
export const DEFAULT_SETTINGS: DistributionSettings = {
  callAnswerTimeoutMs: 30_000,
  wrapUpMs: 5_000,
  reconnectGraceMs: 10_000,
  ringGroupSize: 5,
};

export const CAMPAIGN = 'fe-florida';
export const VERTICAL: Vertical = 'final_expense';

interface AgentSpec {
  name?: string;
  campaigns?: string[];
  verticals?: Vertical[];
  status?: 'AVAILABLE' | 'OFFLINE';
  connect?: boolean;
}

/**
 * A fresh database, a manual clock and recording fakes around the real engine and the
 * real webhook pipeline. Only the edges are fake: Postgres, the locks and the SQL are real.
 */
export async function createHarness(settings: Partial<DistributionSettings> = {}) {
  const prisma = testPrisma();
  await truncateAll(prisma);
  await prisma.campaign.createMany({
    data: [
      { id: CAMPAIGN, name: 'Final Expense · Florida' },
      { id: 'auto-national', name: 'Auto · National' },
    ],
  });

  const clock = new ManualClock();
  const notifier = new RecordingNotifier();
  const scheduler = new RecordingScheduler();
  const provider = new TestProvider({ secret: TEST_SECRET, connectLatencyMs: () => 0, autoConnect: false });
  const container = buildContainer({
    prisma,
    clock,
    settings: { ...DEFAULT_SETTINGS, ...settings },
    notifier,
    scheduler,
    simulated: provider,
  });

  let agentNumber = 0;
  const createAgent = async (spec: AgentSpec = {}) => {
    agentNumber += 1;
    const agent = await prisma.agent.create({
      data: {
        name: spec.name ?? `Agent ${agentNumber}`,
        status: spec.status ?? 'AVAILABLE',
        statusSince: clock.now(),
        verticals: spec.verticals ?? [VERTICAL],
        campaigns: { create: (spec.campaigns ?? [CAMPAIGN]).map((campaignId) => ({ campaignId })) },
      },
    });
    if (spec.connect ?? true) await container.distribution.agentConnected(agent.id);
    return agent.id;
  };

  const createAgents = async (count: number, spec: AgentSpec = {}) => {
    const ids: string[] = [];
    for (let i = 0; i < count; i += 1) ids.push(await createAgent(spec));
    return ids;
  };

  const sendWebhook = (webhook: SimulatedWebhook) => {
    const { rawBody, headers } = signedWebhook(TEST_SECRET, webhook);
    return container.webhooks.handle(provider.name, rawBody, headers);
  };

  const incomingWebhook = (overrides: Partial<Extract<SimulatedWebhook, { type: 'call.incoming' }>> = {}) => ({
    type: 'call.incoming' as const,
    event_id: newEventId(),
    call_sid: newCallSid(),
    from: '+13055550123',
    campaign_id: CAMPAIGN,
    vertical: VERTICAL,
    timestamp: clock.now().toISOString(),
    ...overrides,
  });

  /** Simulates the carrier's webhook for a new call and returns the call's id. */
  const incoming = async (overrides: Parameters<typeof incomingWebhook>[0] = {}) => {
    const outcome = await sendWebhook(incomingWebhook(overrides));
    if (!outcome.callId) throw new Error('incoming webhook produced no call');
    return outcome.callId;
  };

  const providerCallIdOf = async (callId: string) =>
    (await prisma.call.findUniqueOrThrow({ where: { id: callId } })).providerCallId;

  const callerHangsUp = async (callId: string) =>
    sendWebhook({ type: 'call.hangup', event_id: newEventId(), call_sid: await providerCallIdOf(callId), timestamp: clock.now().toISOString() });

  const providerConnects = async (callId: string) =>
    sendWebhook({ type: 'call.connected', event_id: newEventId(), call_sid: await providerCallIdOf(callId), timestamp: clock.now().toISOString() });

  const call = (callId: string) => prisma.call.findUniqueOrThrow({ where: { id: callId } });
  const agent = (agentId: string) => prisma.agent.findUniqueOrThrow({ where: { id: agentId } });
  const offers = (callId: string) => prisma.callOffer.findMany({ where: { callId }, orderBy: { agentId: 'asc' } });

  return {
    ...container,
    prisma,
    clock,
    notifier,
    scheduler,
    provider,
    createAgent,
    createAgents,
    sendWebhook,
    incomingWebhook,
    incoming,
    callerHangsUp,
    providerConnects,
    call,
    agent,
    offers,
  };
}

export type Harness = Awaited<ReturnType<typeof createHarness>>;

export const settledResults = async <T>(work: Array<Promise<T>>) => {
  const results = await Promise.allSettled(work);
  return {
    fulfilled: results.filter((r): r is PromiseFulfilledResult<Awaited<T>> => r.status === 'fulfilled'),
    rejected: results.filter((r): r is PromiseRejectedResult => r.status === 'rejected').map((r): unknown => r.reason),
  };
};
