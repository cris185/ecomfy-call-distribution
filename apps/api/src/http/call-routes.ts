import { Router } from 'express';
import { z } from 'zod';
import { agentActionInput } from '@ecomfy/shared';
import type { Container } from '../container';
import { DomainError } from '../errors';
import { handler } from './handler';

type IdParams = { id: string };

const listQuery = z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) });
const metricsQuery = z.object({ windowMinutes: z.coerce.number().int().min(1).max(24 * 60).default(60) });

export function callRoutes(container: Container): Router {
  const router = Router();
  const { distribution, views, clock } = container;

  const callView = async (id: string) => {
    const [call] = await views.calls.byIds([id]);
    if (!call) throw new DomainError('NOT_FOUND', 'Call not found');
    return call;
  };

  router.get(
    '/calls',
    handler(async (req, res) => {
      res.json(await views.calls.latest(listQuery.parse(req.query).limit));
    }),
  );

  router.get(
    '/calls/:id/events',
    handler<IdParams>(async (req, res) => {
      res.json(await views.calls.events(req.params.id));
    }),
  );

  router.post(
    '/calls/:id/accept',
    handler<IdParams>(async (req, res) => {
      const { agentId } = agentActionInput.parse(req.body);
      await distribution.accept(req.params.id, agentId);
      res.json(await callView(req.params.id));
    }),
  );

  router.post(
    '/calls/:id/reject',
    handler<IdParams>(async (req, res) => {
      const { agentId } = agentActionInput.parse(req.body);
      await distribution.reject(req.params.id, agentId);
      res.json(await callView(req.params.id));
    }),
  );

  router.post(
    '/calls/:id/hangup',
    handler<IdParams>(async (req, res) => {
      const { agentId } = agentActionInput.parse(req.body);
      await distribution.agentHangup(req.params.id, agentId);
      res.json(await callView(req.params.id));
    }),
  );

  router.get(
    '/metrics',
    handler(async (req, res) => {
      res.json(await views.metrics.read(clock.now(), metricsQuery.parse(req.query).windowMinutes));
    }),
  );

  return router;
}
