import { Router } from 'express';

/** `GET /health` is the only route that needs no pass. It says the server is up, and nothing else. */
export const healthRouter = Router();

healthRouter.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});
