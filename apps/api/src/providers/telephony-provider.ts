import type { Vertical } from '@ecomfy/shared';

/** A call as the distribution engine knows it, whatever provider it came from. */
export interface IncomingCall {
  provider: string;
  providerCallId: string;
  fromNumber: string;
  campaignId: string;
  vertical: Vertical;
  /** When the provider says the call arrived, for measuring webhook latency. */
  occurredAt: Date;
}

export type ProviderEvent =
  | { kind: 'incoming'; eventId: string; call: IncomingCall }
  | { kind: 'hangup'; eventId: string; providerCallId: string; occurredAt: Date }
  | { kind: 'connected'; eventId: string; providerCallId: string; occurredAt: Date };

export type WebhookHeaders = Record<string, string | string[] | undefined>;

export interface BridgeRequest {
  callId: string;
  providerCallId: string;
  agentId: string;
}

/**
 * The boundary between Ecomfy's business rules and a telephony vendor. The engine only
 * sees ProviderEvent and calls bridge/hangup; nothing vendor-specific crosses this line.
 * Twilio or Telnyx would each be one more implementation, served at /webhooks/<name>:
 *   - verifySignature: Twilio's X-Twilio-Signature, Telnyx's ed25519 headers;
 *   - parseWebhook: their payloads mapped to ProviderEvent (the dialed number decides
 *     the campaign through a numbers table);
 *   - bridge: <Dial><Client> / a conference join, or Telnyx's call control "transfer";
 *   - hangup: the REST call that ends the prospect's leg.
 */
export interface TelephonyProvider {
  readonly name: string;
  verifySignature(rawBody: string, headers: WebhookHeaders): boolean;
  /** Throws a ZodError when the payload is not one this provider sends. */
  parseWebhook(body: unknown): ProviderEvent;
  /** Asks the provider to connect the prospect to the agent. Confirmation arrives later as a `connected` event. */
  bridge(request: BridgeRequest): Promise<void>;
  hangup(providerCallId: string): Promise<void>;
}
