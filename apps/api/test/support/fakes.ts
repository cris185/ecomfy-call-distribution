import type { OfferCancelledPayload, OfferPayload, OfferTakenPayload } from '@ecomfy/shared';
import type { Notifier, Scheduler } from '../../src/distribution/service';
import { SimulatedProvider } from '../../src/providers/simulated-provider';
import type { BridgeRequest } from '../../src/providers/telephony-provider';

export interface RecordedOffer {
  agentId: string;
  payload: OfferPayload;
  deliver: () => void;
}

/** Captures what the engine would push to browsers. `deliver()` plays the browser's ack. */
export class RecordingNotifier implements Notifier {
  readonly offers: RecordedOffer[] = [];
  readonly taken: Array<{ agentIds: string[]; payload: OfferTakenPayload }> = [];
  readonly cancelled: Array<{ agentIds: string[]; payload: OfferCancelledPayload }> = [];
  readonly calls: string[] = [];
  readonly agents: string[] = [];

  offer(agentId: string, payload: OfferPayload, onDelivered: () => void): void {
    this.offers.push({ agentId, payload, deliver: onDelivered });
  }

  offerTaken(agentIds: string[], payload: OfferTakenPayload): void {
    this.taken.push({ agentIds, payload });
  }

  offerCancelled(agentIds: string[], payload: OfferCancelledPayload): void {
    this.cancelled.push({ agentIds, payload });
  }

  callChanged(callId: string): void {
    this.calls.push(callId);
  }

  agentChanged(agentId: string): void {
    this.agents.push(agentId);
  }

  offersTo(agentId: string): RecordedOffer[] {
    return this.offers.filter((offer) => offer.agentId === agentId);
  }
}

export class RecordingScheduler implements Scheduler {
  readonly wakeups: Date[] = [];

  wakeAt(at: Date): void {
    this.wakeups.push(at);
  }
}

/** The simulated carrier without its timers: tests send `call.connected` themselves. */
export class TestProvider extends SimulatedProvider {
  readonly bridges: BridgeRequest[] = [];
  failBridges = false;

  override async bridge(request: BridgeRequest): Promise<void> {
    this.bridges.push(request);
    if (this.failBridges) throw new Error('agent device unreachable');
  }
}
