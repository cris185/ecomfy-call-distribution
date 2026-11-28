import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { ZodError } from 'zod';
import type { ApiError } from '@ecomfy/shared';
import type { Container } from '../container';
import { DomainError, HTTP_STATUS_BY_CODE } from '../errors';
import { agentRoutes } from './agent-routes';
import { callRoutes } from './call-routes';
import { simulatorRoutes } from './simulator-routes';

export interface AppOptions {
  webOrigin: string;
  simulatorSecret: string;
}

export function createApp(container: Container, options: AppOptions) {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors({ origin: options.webOrigin }));

  app.post(
    '/webhooks/:provider',
    express.text({ type: '*/*', limit: '64kb' }),
    (req: Request<{ provider: string }>, res: Response, next: NextFunction) => {
      const rawBody = typeof req.body === 'string' ? req.body : '';
      container.webhooks
        .handle(req.params.provider, rawBody, req.headers)
        .then((outcome) => res.json(outcome))
        .catch(next);
    },
  );

  app.use(express.json({ limit: '64kb' }));
  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });
  app.use(agentRoutes(container));
  app.use(callRoutes(container));
  app.use(simulatorRoutes(container, options.simulatorSecret));
  app.use(errorHandler);
  return app;
}

function errorHandler(error: unknown, _req: Request, res: Response<ApiError>, _next: NextFunction): void {
  if (error instanceof DomainError) {
    res.status(HTTP_STATUS_BY_CODE[error.code]).json({ error: { code: error.code, message: error.message, details: error.details } });
    return;
  }
  if (error instanceof ZodError) {
    res.status(400).json({ error: { code: 'VALIDATION_FAILED', message: 'Invalid input', details: error.issues } });
    return;
  }
  console.error(error);
  res.status(500).json({ error: { code: 'VALIDATION_FAILED', message: 'Unexpected error' } });
}
