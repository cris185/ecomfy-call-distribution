import type { PrismaClient } from '@prisma/client';
import { AgentAdmin } from './agents/agent-admin';
import type { Clock } from './clock';
import type { DistributionSettings } from './distribution/context';
import { DistributionService, type Notifier, type Scheduler } from './distribution/service';
import type { SimulatedProvider } from './providers/simulated-provider';
import type { TelephonyProvider } from './providers/telephony-provider';
import { AgentViews } from './views/agent-views';
import { CallViews } from './views/call-views';
import { MetricsReader } from './views/metrics';
import { WebhookService } from './webhooks/webhook-service';

export interface ContainerDeps {
  prisma: PrismaClient;
  clock: Clock;
  settings: DistributionSettings;
  notifier: Notifier;
  scheduler: Scheduler;
  simulated: SimulatedProvider;
}

export function buildViews(prisma: PrismaClient) {
  return { calls: new CallViews(prisma), agents: new AgentViews(prisma), metrics: new MetricsReader(prisma) };
}

/** The composition root, shared by the server and the tests so both run the same wiring. */
export function buildContainer(deps: ContainerDeps) {
  const providers = new Map<string, TelephonyProvider>([[deps.simulated.name, deps.simulated]]);
  const distribution = new DistributionService(
    { prisma: deps.prisma, clock: deps.clock, settings: deps.settings },
    deps.notifier,
    deps.scheduler,
    providers,
  );
  const webhooks = new WebhookService(deps.prisma, deps.clock, providers, distribution);
  deps.simulated.connectTo((rawBody, headers) => webhooks.handle(deps.simulated.name, rawBody, headers));
  return {
    prisma: deps.prisma,
    clock: deps.clock,
    distribution,
    webhooks,
    simulated: deps.simulated,
    agentAdmin: new AgentAdmin(deps.prisma, deps.clock, distribution),
    views: buildViews(deps.prisma),
  };
}

export type Container = ReturnType<typeof buildContainer>;
