import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { VERTICALS } from '@ecomfy/shared';
import type { BridgeRequest, ProviderEvent, TelephonyProvider, WebhookHeaders } from './telephony-provider';

export const SIMULATED_PROVIDER = 'simulated';
export const SIGNATURE_HEADER = 'x-simulated-signature';

const eventId = z.string().min(1).max(128);
const callSid = z.string().min(1).max(128);
const timestamp = z.string().datetime();

const webhookSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('call.incoming'),
    event_id: eventId,
    call_sid: callSid,
    from: z.string().regex(/^\+1[2-9]\d{9}$/),
    campaign_id: z.string().min(1).max(64),
    vertical: z.enum(VERTICALS),
    timestamp,
  }),
  z.object({ type: z.literal('call.hangup'), event_id: eventId, call_sid: callSid, timestamp }),
  z.object({ type: z.literal('call.connected'), event_id: eventId, call_sid: callSid, timestamp }),
]);

/** The payload our simulated carrier posts, shaped like a real vendor's (snake_case, its own ids). */
export type SimulatedWebhook = z.infer<typeof webhookSchema>;

export const signSimulated = (secret: string, rawBody: string): string =>
  createHmac('sha256', secret).update(rawBody).digest('hex');

export function signedWebhook(secret: string, webhook: SimulatedWebhook): { rawBody: string; headers: WebhookHeaders } {
  const rawBody = JSON.stringify(webhook);
  return { rawBody, headers: { [SIGNATURE_HEADER]: signSimulated(secret, rawBody), 'content-type': 'application/json' } };
}

export const newCallSid = () => `SIM${randomUUID().replace(/-/g, '')}`;
export const newEventId = () => `evt_${randomUUID()}`;

type Deliver = (rawBody: string, headers: WebhookHeaders) => Promise<unknown>;

export interface SimulatedProviderOptions {
  secret: string;
  /** How long the carrier takes to join the two legs after a bridge request. */
  connectLatencyMs: () => number;
  /** Tests switch this off and send `call.connected` themselves. */
  autoConnect: boolean;
}

/**
 * Stands in for Twilio/Telnyx. It signs its webhooks with HMAC-SHA256 like a real
 * carrier would, and answers a bridge request by posting `call.connected` back through
 * the same webhook pipeline after a simulated network delay.
 */
export class SimulatedProvider implements TelephonyProvider {
  readonly name = SIMULATED_PROVIDER;
  private deliver: Deliver | null = null;

  constructor(private readonly options: SimulatedProviderOptions) {}

  /** Where the carrier "posts" its callbacks: the app's own webhook handler. */
  connectTo(deliver: Deliver): void {
    this.deliver = deliver;
  }

  verifySignature(rawBody: string, headers: WebhookHeaders): boolean {
    const given = headers[SIGNATURE_HEADER];
    if (typeof given !== 'string' || !/^[0-9a-f]{64}$/.test(given)) return false;
    const expected = Buffer.from(signSimulated(this.options.secret, rawBody), 'hex');
    return timingSafeEqual(Buffer.from(given, 'hex'), expected);
  }

  parseWebhook(body: unknown): ProviderEvent {
    const webhook = webhookSchema.parse(body);
    const occurredAt = new Date(webhook.timestamp);
    if (webhook.type === 'call.incoming') {
      return {
        kind: 'incoming',
        eventId: webhook.event_id,
        call: {
          provider: this.name,
          providerCallId: webhook.call_sid,
          fromNumber: webhook.from,
          campaignId: webhook.campaign_id,
          vertical: webhook.vertical,
          occurredAt,
        },
      };
    }
    const kind = webhook.type === 'call.hangup' ? 'hangup' : 'connected';
    return { kind, eventId: webhook.event_id, providerCallId: webhook.call_sid, occurredAt };
  }

  async bridge(request: BridgeRequest): Promise<void> {
    const deliver = this.deliver;
    if (!this.options.autoConnect || !deliver) return;
    const delay = this.options.connectLatencyMs();
    setTimeout(() => {
      const { rawBody, headers } = signedWebhook(this.options.secret, {
        type: 'call.connected',
        event_id: `evt_${request.providerCallId}_connected`,
        call_sid: request.providerCallId,
        timestamp: new Date().toISOString(),
      });
      deliver(rawBody, headers).catch((error: unknown) => console.error('[simulated] connected callback failed', error));
    }, delay);
  }

  async hangup(): Promise<void> {
    return Promise.resolve();
  }
}
