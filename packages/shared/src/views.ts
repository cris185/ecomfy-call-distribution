import type { AgentStatus, CallStatus, EndReason, OfferStatus, Vertical } from './domain';

/** Instants cross the wire as ISO strings; durations as milliseconds. */
export type Iso = string;

export interface CampaignView {
  id: string;
  name: string;
}

export interface AgentStatsView {
  offered: number;
  accepted: number;
  rejected: number;
  missed: number;
  lost: number;
}

export interface AgentView {
  id: string;
  name: string;
  status: AgentStatus;
  connected: boolean;
  statusSince: Iso;
  campaigns: CampaignView[];
  verticals: Vertical[];
  activeCallId: string | null;
  stats: AgentStatsView;
}

export interface CallView {
  id: string;
  providerCallId: string;
  fromNumber: string;
  campaign: CampaignView;
  vertical: Vertical;
  status: CallStatus;
  endReason: EndReason | null;
  receivedAt: Iso;
  deadline: Iso;
  ringStartedAt: Iso | null;
  assignedAt: Iso | null;
  connectedAt: Iso | null;
  endedAt: Iso | null;
  winner: { id: string; name: string } | null;
  offers: number;
  timeToAssignMs: number | null;
  ringMs: number | null;
  providerConnectMs: number | null;
}

export interface OfferPayload {
  callId: string;
  campaign: CampaignView;
  vertical: Vertical;
  fromNumber: string;
  offeredAt: Iso;
  deadline: Iso;
}

export interface OfferView extends OfferPayload {
  status: OfferStatus;
}

export interface CallEventView {
  id: string;
  type: string;
  agentId: string | null;
  at: Iso;
  data: Record<string, unknown> | null;
}

export interface MetricsView {
  generatedAt: Iso;
  calls: {
    incoming: number;
    distributing: number;
    queued: number;
    ringing: number;
    assigned: number;
    connected: number;
    completed: number;
    unanswered: number;
    abandoned: number;
  };
  agents: { available: number; busy: number; offline: number; connected: number };
  timings: {
    avgTimeToAssignMs: number | null;
    p50TimeToAssignMs: number | null;
    p95TimeToAssignMs: number | null;
    avgRingMs: number | null;
    avgProviderConnectMs: number | null;
    p95NotificationDeliveryMs: number | null;
  };
  health: {
    answerRate: number | null;
    abandonRate: number | null;
    noAgentsRate: number | null;
    offerRejectRate: number | null;
    lostClaims: number;
    duplicateWebhooks: number;
  };
}
