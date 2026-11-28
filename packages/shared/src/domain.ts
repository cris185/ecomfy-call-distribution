export const CALL_STATUSES = [
  'RECEIVED',
  'QUEUED',
  'RINGING',
  'ASSIGNED',
  'CONNECTED',
  'COMPLETED',
  'UNANSWERED',
  'ABANDONED',
] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

/** Waiting for an agent: the answer window still applies. */
export const OPEN_CALL_STATUSES = ['RECEIVED', 'QUEUED', 'RINGING'] as const satisfies readonly CallStatus[];
/** An agent holds the call. */
export const ACTIVE_CALL_STATUSES = ['ASSIGNED', 'CONNECTED'] as const satisfies readonly CallStatus[];
export const isOpenCallStatus = (status: string): boolean => (OPEN_CALL_STATUSES as readonly string[]).includes(status);
export const FINAL_CALL_STATUSES = ['COMPLETED', 'UNANSWERED', 'ABANDONED'] as const satisfies readonly CallStatus[];

export const AGENT_STATUSES = ['AVAILABLE', 'BUSY', 'OFFLINE'] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

export const OFFER_STATUSES = ['PENDING', 'ACCEPTED', 'REJECTED', 'LOST', 'CANCELLED', 'EXPIRED'] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

export const END_REASONS = [
  'completed_by_agent',
  'completed_by_caller',
  'no_agents',
  'no_answer',
  'caller_hung_up',
] as const;
export type EndReason = (typeof END_REASONS)[number];
export const isEndReason = (value: string): value is EndReason => (END_REASONS as readonly string[]).includes(value);

export const VERTICALS = ['final_expense', 'life', 'health', 'auto', 'home'] as const;
export type Vertical = (typeof VERTICALS)[number];
export const isVertical = (value: string): value is Vertical => (VERTICALS as readonly string[]).includes(value);

/** Why an offer stopped ringing for an agent. */
export const OFFER_CANCEL_REASONS = [
  'caller_hung_up',
  'call_unanswered',
  'agent_busy',
  'agent_disconnected',
  'agent_offline',
  'bridge_failed',
] as const;
export type OfferCancelReason = (typeof OFFER_CANCEL_REASONS)[number];
