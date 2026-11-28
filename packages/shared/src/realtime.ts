import type { OfferCancelReason } from './domain';
import type { AgentView, CallView, MetricsView, OfferPayload } from './views';

export interface OfferTakenPayload {
  callId: string;
  winnerName: string;
}

export interface OfferCancelledPayload {
  callId: string;
  reason: OfferCancelReason;
}

export interface ServerToClientEvents {
  /** The agent's browser acknowledges, which is the delivery timestamp. */
  'offer:new': (offer: OfferPayload, ack: (received: true) => void) => void;
  'offer:taken': (payload: OfferTakenPayload) => void;
  'offer:cancelled': (payload: OfferCancelledPayload) => void;
  'call:updated': (call: CallView) => void;
  'agent:updated': (agent: AgentView) => void;
  'metrics:updated': (metrics: MetricsView) => void;
}

export type ClientToServerEvents = Record<string, never>;

export type SocketAuth = { role: 'agent'; agentId: string } | { role: 'monitor' };

export const MONITOR_ROOM = 'monitor';
export const agentRoom = (agentId: string) => `agent:${agentId}`;
