import { choosePlanInputSchema } from '@batch-id/contracts';
import { Router } from 'express';
import type { UseDatabase } from '../../db/client.ts';
import { AppError } from '../../http/errors.ts';
import { parseInput } from '../../http/validate.ts';
import type { Authenticated } from '../auth/session.ts';
import { choosePlan, getAccount, listPlans } from './queries.ts';

export function planRoutes(useDatabase: UseDatabase): Router {
  const router = Router();
  router.get('/', async (_req, res) => {
    res.json({ data: await useDatabase(listPlans) });
  });
  return router;
}

export function accountRoutes(authenticated: Authenticated): Router {
  const router = Router();

  router.get(
    '/',
    authenticated(({ db, userId }) => getAccount(db, userId)),
  );

  router.put(
    '/plan',
    authenticated(async ({ req, db, userId }) => {
      const { planId } = parseInput(choosePlanInputSchema, req.body);
      if (!(await choosePlan(db, userId, planId))) {
        throw new AppError(403, 'PLAN_NOT_AVAILABLE', 'You cannot choose this plan yourself.');
      }
      return getAccount(db, userId);
    }),
  );

  return router;
}
