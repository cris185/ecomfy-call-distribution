import type { ErrorCode } from '@ecomfy/shared';

export class DomainError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export const HTTP_STATUS_BY_CODE: Record<ErrorCode, number> = {
  VALIDATION_FAILED: 400,
  INVALID_SIGNATURE: 401,
  NOT_FOUND: 404,
  CALL_ALREADY_TAKEN: 409,
  CALL_NOT_RINGING: 409,
  OFFER_NOT_PENDING: 409,
  AGENT_NOT_AVAILABLE: 409,
  AGENT_HAS_ACTIVE_CALL: 409,
  CALL_NOT_ACTIVE: 409,
};
