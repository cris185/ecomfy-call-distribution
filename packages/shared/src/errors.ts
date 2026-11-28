export const ERROR_CODES = [
  'VALIDATION_FAILED',
  'NOT_FOUND',
  'CALL_ALREADY_TAKEN',
  'CALL_NOT_RINGING',
  'OFFER_NOT_PENDING',
  'AGENT_NOT_AVAILABLE',
  'AGENT_HAS_ACTIVE_CALL',
  'CALL_NOT_ACTIVE',
  'INVALID_SIGNATURE',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiError {
  error: { code: ErrorCode; message: string; details?: unknown };
}
