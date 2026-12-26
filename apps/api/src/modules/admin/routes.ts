import { adminUsersQuerySchema, choosePlanInputSchema } from '@batch-id/contracts';
import { Router } from 'express';
import type { Logger } from 'pino';
import { z } from 'zod';
import { AppError } from '../../http/errors.ts';
import { parseInput } from '../../http/validate.ts';
import type { Authenticated } from '../auth/session.ts';
import { assignPlan, getOverview, getUser, isAdmin, listUsers } from './queries.ts';

const userParams = z.object({ userId: z.uuid() });

export function adminRoutes(authenticated: Authenticated, logger: Logger): Router {
  const router = Router();

  /** Looked up on every request, so taking the right away works at once. */
  const adminOnly: Authenticated = (handler) =>
    authenticated(async (context) => {
      if (!(await isAdmin(context.db, context.userId))) {
        throw new AppError(403, 'ADMIN_ONLY', 'Only administrators can do this.');
      }
      return handler(context);
    });

  router.get(
    '/overview',
    adminOnly(({ db }) => getOverview(db)),
  );

  router.get(
    '/users',
    adminOnly(({ req, db }) => {
      const { search, before } = parseInput(adminUsersQuerySchema, req.query);
      return listUsers(db, search, before);
    }),
  );

  router.put(
    '/users/:userId/plan',
    adminOnly(async ({ req, db, userId: adminId }) => {
      const { userId } = parseInput(userParams, req.params);
      const { planId } = parseInput(choosePlanInputSchema, req.body);
      const outcome = await assignPlan(db, userId, planId);
      if (outcome === 'user_not_found') throw new AppError(404, 'NOT_FOUND', 'This user does not exist.');
      if (outcome !== 'ok') throw new AppError(400, 'PLAN_NOT_AVAILABLE', 'This plan does not exist.');
      logger.info({ adminId, userId, planId }, 'plan assigned by an administrator');
      return getUser(db, userId);
    }),
  );

  return router;
}
