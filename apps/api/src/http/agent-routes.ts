import { Router } from 'express';
import { createAgentInput, updateAgentInput } from '@ecomfy/shared';
import type { Container } from '../container';
import { DomainError } from '../errors';
import { handler } from './handler';

type IdParams = { id: string };

export function agentRoutes(container: Container): Router {
  const router = Router();
  const { agentAdmin, views, clock } = container;

  const agentView = async (id: string) => {
    const [agent] = await views.agents.byIds([id]);
    if (!agent) throw new DomainError('NOT_FOUND', 'Agent not found');
    return agent;
  };

  router.get(
    '/campaigns',
    handler(async (_req, res) => {
      res.json(await container.prisma.campaign.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }));
    }),
  );

  router.get(
    '/agents',
    handler(async (_req, res) => {
      res.json(await views.agents.all());
    }),
  );

  router.post(
    '/agents',
    handler(async (req, res) => {
      const id = await agentAdmin.create(createAgentInput.parse(req.body));
      res.status(201).json(await agentView(id));
    }),
  );

  router.patch(
    '/agents/:id',
    handler<IdParams>(async (req, res) => {
      await agentAdmin.update(req.params.id, updateAgentInput.parse(req.body));
      res.json(await agentView(req.params.id));
    }),
  );

  router.get(
    '/agents/:id/offers',
    handler<IdParams>(async (req, res) => {
      res.json(await views.calls.ringingFor(req.params.id, clock.now()));
    }),
  );

  return router;
}
