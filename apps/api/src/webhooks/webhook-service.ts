import type { PrismaClient } from '@prisma/client';
import type { Clock } from '../clock';
import type { DistributionService } from '../distribution/service';
import { DomainError } from '../errors';
import type { ProviderEvent, TelephonyProvider, WebhookHeaders } from '../providers/telephony-provider';

export type WebhookOutcome =
  | { outcome: 'processed'; event: ProviderEvent['kind']; callId?: string }
  | { outcome: 'duplicate'; event: ProviderEvent['kind']; callId?: string };

const providerCallIdOf = (event: ProviderEvent) =>
  event.kind === 'incoming' ? event.call.providerCallId : event.providerCallId;

/**
 * Entry point for every provider callback: authenticate, parse, deduplicate, dispatch.
 * Deduplication is one statement — INSERT … ON CONFLICT on (provider, event id) — so two
 * deliveries of the same event racing each other still produce exactly one "first".
 */
export class WebhookService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly clock: Clock,
    private readonly providers: ReadonlyMap<string, TelephonyProvider>,
    private readonly distribution: DistributionService,
  ) {}

  async handle(providerName: string, rawBody: string, headers: WebhookHeaders): Promise<WebhookOutcome> {
    const provider = this.providers.get(providerName);
    if (!provider) throw new DomainError('NOT_FOUND', `Unknown provider ${providerName}`);
    if (!provider.verifySignature(rawBody, headers)) throw new DomainError('INVALID_SIGNATURE', 'Bad webhook signature');

    const event = provider.parseWebhook(this.parseJson(rawBody));
    if (!(await this.recordFirstDelivery(provider.name, event))) {
      const call = await this.prisma.call.findUnique({ where: { providerCallId: providerCallIdOf(event) } });
      return { outcome: 'duplicate', event: event.kind, callId: call?.id };
    }

    try {
      return await this.dispatch(event);
    } catch (error) {
      if (!(error instanceof DomainError)) await this.forget(provider.name, event);
      throw error;
    }
  }

  private async dispatch(event: ProviderEvent): Promise<WebhookOutcome> {
    switch (event.kind) {
      case 'incoming': {
        const { callId, duplicate } = await this.distribution.ingest(event.call);
        return { outcome: duplicate ? 'duplicate' : 'processed', event: event.kind, callId };
      }
      case 'hangup':
        await this.distribution.callerHangup(event.providerCallId);
        return { outcome: 'processed', event: event.kind };
      case 'connected':
        await this.distribution.providerConnected(event.providerCallId);
        return { outcome: 'processed', event: event.kind };
    }
  }

  private parseJson(rawBody: string): unknown {
    try {
      return JSON.parse(rawBody);
    } catch {
      throw new DomainError('VALIDATION_FAILED', 'Body is not JSON');
    }
  }

  /** True the first time this provider event is seen; a repeat only bumps duplicate_count. */
  private async recordFirstDelivery(provider: string, event: ProviderEvent): Promise<boolean> {
    const rows = await this.prisma.$queryRaw<Array<{ inserted: boolean }>>`
      INSERT INTO provider_events (provider, provider_event_id, type, provider_call_id, received_at)
      VALUES (${provider}, ${event.eventId}, ${event.kind}, ${providerCallIdOf(event)}, ${this.clock.now()})
      ON CONFLICT (provider, provider_event_id)
      DO UPDATE SET duplicate_count = provider_events.duplicate_count + 1
      RETURNING (xmax = 0) AS inserted`;
    return rows[0]?.inserted === true;
  }

  /** Processing crashed: let the provider's retry through instead of swallowing it as a duplicate. */
  private async forget(provider: string, event: ProviderEvent): Promise<void> {
    await this.prisma.providerEvent
      .deleteMany({ where: { provider, providerEventId: event.eventId, duplicateCount: 0 } })
      .catch(() => undefined);
  }
}
