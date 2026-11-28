import { Router } from 'express';
import { simulateCallInput, simulateHangupInput } from '@ecomfy/shared';
import type { Container } from '../container';
import { DomainError } from '../errors';
import { newCallSid, newEventId, signedWebhook } from '../providers/simulated-provider';
import { handler } from './handler';

const randomUsNumber = () => `+1${2 + Math.floor(Math.random() * 8)}${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;

/**
 * The carrier simulator behind the web UI's buttons. It builds and signs the same webhook
 * a real carrier would post and runs it through the normal webhook pipeline, so the UI
 * exercises exactly the path the load test and a real provider would.
 */
export function simulatorRoutes(container: Container, secret: string): Router {
  const router = Router();
  const deliver = (webhook: Parameters<typeof signedWebhook>[1]) => {
    const { rawBody, headers } = signedWebhook(secret, webhook);
    return container.webhooks.handle(container.simulated.name, rawBody, headers);
  };

  router.post(
    '/simulator/calls',
    handler(async (req, res) => {
      const input = simulateCallInput.parse(req.body);
      const webhook = {
        type: 'call.incoming' as const,
        event_id: newEventId(),
        call_sid: newCallSid(),
        from: input.fromNumber ?? randomUsNumber(),
        campaign_id: input.campaignId,
        vertical: input.vertical,
        timestamp: new Date().toISOString(),
      };
      const deliveries = input.duplicate
        ? await Promise.all([deliver(webhook), deliver(webhook)])
        : [await deliver(webhook)];
      res.status(201).json({ deliveries });
    }),
  );

  router.post(
    '/simulator/hangup',
    handler(async (req, res) => {
      const { callId } = simulateHangupInput.parse(req.body);
      const call = await container.prisma.call.findUnique({ where: { id: callId } });
      if (!call) throw new DomainError('NOT_FOUND', 'Call not found');
      const outcome = await deliver({
        type: 'call.hangup',
        event_id: newEventId(),
        call_sid: call.providerCallId,
        timestamp: new Date().toISOString(),
      });
      res.json(outcome);
    }),
  );

  return router;
}
