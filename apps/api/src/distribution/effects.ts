import type { OfferCancelledPayload, OfferPayload, OfferTakenPayload } from '@ecomfy/shared';

/**
 * What a committed change must cause outside the database: notifications, timers,
 * provider commands and follow-up work. Operations collect these inside a transaction
 * and the service acts on them only after the commit, so nobody is ever told about a
 * change that was rolled back.
 */
export class Effects {
  readonly offers: Array<{ agentId: string; payload: OfferPayload }> = [];
  readonly taken: Array<{ agentIds: string[]; payload: OfferTakenPayload }> = [];
  readonly cancelled: Array<{ agentIds: string[]; payload: OfferCancelledPayload }> = [];
  readonly calls = new Set<string>();
  readonly agents = new Set<string>();
  readonly wakeups: Date[] = [];
  readonly bridges: Array<{ provider: string; callId: string; providerCallId: string; agentId: string }> = [];
  readonly hangups: Array<{ provider: string; providerCallId: string }> = [];
  /** Agents who just won a call: their other open offers must be withdrawn. */
  readonly agentsBusied: string[] = [];
  /** Agents who just became free: waiting calls should be offered to them. */
  readonly agentsFreed: string[] = [];

  merge(other: Effects): void {
    this.offers.push(...other.offers);
    this.taken.push(...other.taken);
    this.cancelled.push(...other.cancelled);
    other.calls.forEach((id) => this.calls.add(id));
    other.agents.forEach((id) => this.agents.add(id));
    this.wakeups.push(...other.wakeups);
    this.bridges.push(...other.bridges);
    this.hangups.push(...other.hangups);
    this.agentsBusied.push(...other.agentsBusied);
    this.agentsFreed.push(...other.agentsFreed);
  }

  get isEmpty(): boolean {
    return (
      this.offers.length + this.taken.length + this.cancelled.length + this.calls.size + this.agents.size +
        this.wakeups.length + this.bridges.length + this.hangups.length + this.agentsBusied.length +
        this.agentsFreed.length ===
      0
    );
  }
}
