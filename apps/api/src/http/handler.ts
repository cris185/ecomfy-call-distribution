import type { NextFunction, Request, Response } from 'express';

/** Express 4 does not forward rejected promises; this does. */
export const handler =
  <P>(work: (req: Request<P>, res: Response) => Promise<unknown>) =>
  (req: Request<P>, res: Response, next: NextFunction) => {
    work(req, res).catch(next);
  };
