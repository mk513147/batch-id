import {
  adminUsersQuerySchema,
  choosePlanInputSchema,
  createUserInputSchema,
  paymentInputSchema,
  suspendInputSchema,
  type NewPasswordResult,
} from '@batch-id/contracts';
import { Router } from 'express';
import type { Logger } from 'pino';
import { z } from 'zod';
import { AppError } from '../../http/errors.ts';
import { parseInput } from '../../http/validate.ts';
import type { Authenticated } from '../auth/session.ts';
import { supabaseCodeOf, type SupabaseAuth } from '../auth/supabase-auth.ts';
import { generatePassword } from './password.ts';
import {
  addManagedUser,
  assignPlan,
  deleteUser,
  getOverview,
  getUser,
  isAdmin,
  listUsers,
  setPaidUntil,
  setSuspended,
} from './queries.ts';

const userParams = z.object({ userId: z.uuid() });

const noSuchUser = () => new AppError(404, 'NOT_FOUND', 'This user does not exist.');
/** So that no administrator can be locked out, not even by themselves. */
const protectedUser = () => new AppError(403, 'USER_PROTECTED', 'Administrators cannot be suspended or deleted.');
const noSuchPlan = () => new AppError(400, 'PLAN_NOT_AVAILABLE', 'This plan does not exist.');

export function adminRoutes(authenticated: Authenticated, auth: SupabaseAuth, logger: Logger): Router {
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

  /** Supabase and the database cannot change together, so an account that was not recorded is deleted again. */
  async function undoCreation(userId: string) {
    try {
      await auth.deleteUser(userId);
    } catch (error) {
      logger.error({ err: error, userId }, 'unrecorded account not deleted: delete it in Supabase');
    }
  }

  // For people without a Google account.
  router.post(
    '/users',
    adminOnly(async ({ req, db, userId: adminId }): Promise<NewPasswordResult> => {
      const { email, planId } = parseInput(createUserInputSchema, req.body);
      const password = generatePassword();
      const userId = await auth.createUser({ email, password });
      try {
        if ((await addManagedUser(db, { id: userId, email, planId })) !== 'ok') throw noSuchPlan();
      } catch (error) {
        await undoCreation(userId);
        throw error;
      }
      logger.info({ adminId, userId, planId }, 'account created by an administrator');
      return { user: (await getUser(db, userId))!, password };
    }),
  );

  router.post(
    '/users/:userId/password',
    adminOnly(async ({ req, db, userId: adminId }): Promise<NewPasswordResult> => {
      const { userId } = parseInput(userParams, req.params);
      const user = await getUser(db, userId);
      if (!user) throw noSuchUser();
      // All others choose their own password or have none. This would open their account to the administrator.
      if (!user.isManaged || user.isAdmin) {
        throw new AppError(403, 'NOT_MANAGED', 'Only accounts created by an administrator can get a new password here.');
      }
      const password = generatePassword();
      try {
        await auth.resetPassword(userId, password);
      } catch (error) {
        // Not about the administrator's own session.
        if (supabaseCodeOf(error) === 'user_not_found') throw noSuchUser();
        throw error;
      }
      logger.info({ adminId, userId }, 'password replaced by an administrator');
      return { user, password };
    }),
  );

  router.put(
    '/users/:userId/plan',
    adminOnly(async ({ req, db, userId: adminId }) => {
      const { userId } = parseInput(userParams, req.params);
      const { planId } = parseInput(choosePlanInputSchema, req.body);
      if (!(await getUser(db, userId))) throw noSuchUser();
      const outcome = await assignPlan(db, userId, planId);
      if (outcome === 'user_not_found') throw noSuchUser();
      if (outcome !== 'ok') throw noSuchPlan();
      logger.info({ adminId, userId, planId }, 'plan assigned by an administrator');
      return getUser(db, userId);
    }),
  );

  // Payments are arranged outside the application. This only keeps track of them.
  router.put(
    '/users/:userId/payment',
    adminOnly(async ({ req, db, userId: adminId }) => {
      const { userId } = parseInput(userParams, req.params);
      const { paidUntil } = parseInput(paymentInputSchema, req.body);
      if (!(await getUser(db, userId))) throw noSuchUser();
      await setPaidUntil(db, userId, paidUntil);
      logger.info({ adminId, userId, paidUntil }, 'payment recorded by an administrator');
      return getUser(db, userId);
    }),
  );

  // Takes effect with the user's next request. Their photos still expire as usual.
  router.put(
    '/users/:userId/suspension',
    adminOnly(async ({ req, db, userId: adminId }) => {
      const { userId } = parseInput(userParams, req.params);
      const { suspended } = parseInput(suspendInputSchema, req.body);
      const user = await getUser(db, userId);
      if (!user) throw noSuchUser();
      if (user.isAdmin) throw protectedUser();
      await setSuspended(db, userId, suspended);
      logger.info({ adminId, userId, suspended }, 'suspension changed by an administrator');
      return getUser(db, userId);
    }),
  );

  router.delete(
    '/users/:userId',
    adminOnly(async ({ req, db, userId: adminId }) => {
      const { userId } = parseInput(userParams, req.params);
      const user = await getUser(db, userId);
      if (!user) throw noSuchUser();
      if (user.isAdmin) throw protectedUser();
      try {
        // First, because the user stays in the list if this fails, and the administrator can try again.
        await auth.deleteUser(userId);
      } catch (error) {
        if (supabaseCodeOf(error) !== 'user_not_found') throw error;
      }
      const outcome = await deleteUser(db, userId);
      if (outcome === 'is_admin') throw protectedUser();
      logger.info({ adminId, userId }, 'user deleted by an administrator');
      return { id: userId };
    }),
  );

  return router;
}
