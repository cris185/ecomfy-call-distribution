import type { OfferCancelledPayload, OfferPayload, OfferTakenPayload } from '@ecomfy/shared';
import type { IncomingCall, TelephonyProvider } from '../providers/telephony-provider';
import {
  agentConnected,
  agentDisconnected,
  dropVanishedAgents,
  markOfferDelivered,
  offerIdleAgents,
  offerWaitingCalls,
  releaseWrappedUpAgents,
  setAgentStatus,
  withdrawOffers,
} from './agents';
import { acceptOffer, rejectOffer } from './claiming';
import type { Ctx } from './context';
import { Effects } from './effects';
import { agentHungUp, bridgeFailed, callerHungUp, expireDueCalls, ingestCall, providerConnected } from './lifecycle';

/** How the engine reaches people. The Socket.io gateway in production, a recorder in tests. */
export interface Notifier {
  offer(agentId: string, payload: OfferPayload, onDelivered: () => void): void;
  offerTaken(agentIds: string[], payload: OfferTakenPayload): void;
  offerCancelled(agentIds: string[], payload: OfferCancelledPayload): void;
  callChanged(callId: string): void;
  agentChanged(agentId: string): void;
}

/** Asks to be woken at an instant; the wake-up runs the sweeper, which re-checks the database. */
export interface Scheduler {
  wakeAt(at: Date): void;
}

type Logger = Pick<Console, 'error'>;

export class DistributionService {
  private sweeping = false;
  private sweepRequested = false;

  constructor(
    private readonly ctx: Ctx,
    private readonly notifier: Notifier,
    private readonly scheduler: Scheduler,
    private readonly providers: ReadonlyMap<string, TelephonyProvider>,
    private readonly log: Logger = console,
  ) {}

  ingest(incoming: IncomingCall) {
    return this.run((fx) => ingestCall(this.ctx, fx, incoming));
  }

  accept(callId: string, agentId: string) {
    return this.run((fx) => acceptOffer(this.ctx, fx, callId, agentId));
  }

  reject(callId: string, agentId: string) {
    return this.run((fx) => rejectOffer(this.ctx, fx, callId, agentId));
  }

  agentHangup(callId: string, agentId: string) {
    return this.run((fx) => agentHungUp(this.ctx, fx, callId, agentId));
  }

  callerHangup(providerCallId: string) {
    return this.run((fx) => callerHungUp(this.ctx, fx, providerCallId));
  }

  providerConnected(providerCallId: string) {
    return this.run((fx) => providerConnected(this.ctx, fx, providerCallId));
  }

  agentConnected(agentId: string) {
    return this.run((fx) => agentConnected(this.ctx, fx, agentId));
  }

  agentDisconnected(agentId: string) {
    return this.run((fx) => agentDisconnected(this.ctx, fx, agentId));
  }

  setAgentStatus(agentId: string, status: 'AVAILABLE' | 'OFFLINE') {
    return this.run((fx) => setAgentStatus(this.ctx, fx, agentId, status));
  }

  markDelivered(callId: string, agentId: string) {
    return markOfferDelivered(this.ctx, callId, agentId);
  }

  /**
   * Closes whatever is due: answer windows, wrap-ups and reconnection grace periods.
   * Timers only wake it; it always decides from the database, so a restart loses nothing.
   */
  async sweep(): Promise<void> {
    if (this.sweeping) {
      this.sweepRequested = true;
      return;
    }
    this.sweeping = true;
    try {
      do {
        this.sweepRequested = false;
        await this.run(async (fx) => {
          await expireDueCalls(this.ctx, fx);
          await releaseWrappedUpAgents(this.ctx, fx);
          await dropVanishedAgents(this.ctx, fx);
          await offerIdleAgents(this.ctx, fx);
        });
      } while (this.sweepRequested);
    } finally {
      this.sweeping = false;
    }
  }

  private async run<T>(operation: (fx: Effects) => Promise<T>): Promise<T> {
    const fx = new Effects();
    try {
      return await operation(fx);
    } finally {
      await this.apply(fx);
    }
  }

  private async apply(fx: Effects): Promise<void> {
    for (const { agentId, payload } of fx.offers) {
      this.notifier.offer(agentId, payload, () => {
        this.markDelivered(payload.callId, agentId).catch((error: unknown) => this.log.error('markDelivered', error));
      });
    }
    for (const { agentIds, payload } of fx.taken) this.notifier.offerTaken(agentIds, payload);
    for (const { agentIds, payload } of fx.cancelled) this.notifier.offerCancelled(agentIds, payload);
    fx.calls.forEach((id) => this.notifier.callChanged(id));
    fx.agents.forEach((id) => this.notifier.agentChanged(id));
    fx.wakeups.forEach((at) => this.scheduler.wakeAt(at));

    for (const bridge of fx.bridges) {
      const provider = this.providers.get(bridge.provider);
      if (!provider) continue;
      provider.bridge(bridge).catch((error: unknown) => {
        this.log.error(`bridge failed for call ${bridge.callId}`, error);
        this.run((next) => bridgeFailed(this.ctx, next, bridge.callId, bridge.agentId)).catch((e: unknown) =>
          this.log.error('bridgeFailed', e),
        );
      });
    }
    for (const hangup of fx.hangups) {
      this.providers
        .get(hangup.provider)
        ?.hangup(hangup.providerCallId)
        .catch((error: unknown) => this.log.error('hangup failed', error));
    }

    await this.followUp(fx.agentsBusied, (next, agentId) => withdrawOffers(this.ctx, next, agentId, 'agent_busy'));
    await this.followUp(fx.agentsFreed, (next, agentId) => offerWaitingCalls(this.ctx, next, agentId));
  }

  private async followUp(agentIds: string[], work: (fx: Effects, agentId: string) => Promise<void>): Promise<void> {
    for (const agentId of new Set(agentIds)) {
      try {
        await this.run((next) => work(next, agentId));
      } catch (error) {
        this.log.error(`follow-up for agent ${agentId} failed`, error);
      }
    }
  }
}
