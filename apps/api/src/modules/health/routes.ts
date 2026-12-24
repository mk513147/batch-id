import type { Health } from '@batch-id/contracts';
import { Router } from 'express';
import type { UseDatabase } from '../../db/client.ts';
import { AppError } from '../../http/errors.ts';

export function healthRoutes(useDatabase: UseDatabase): Router {
  const router = Router();
  const ok: { data: Health } = { data: { status: 'ok' } };

  /** The process is running. */
  router.get('/live', (_req, res) => {
    res.json(ok);
  });

  /** The process can serve requests, which requires the database. */
  router.get('/ready', async (_req, res) => {
    try {
      await useDatabase((db) => db.query('SELECT 1'));
    } catch (cause) {
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'The service is temporarily unavailable.', { cause });
    }
    res.json(ok);
  });

  return router;
}
