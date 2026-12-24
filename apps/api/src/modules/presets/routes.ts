import { newPresetSchema } from '@batch-id/contracts';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../http/errors.ts';
import { parseInput } from '../../http/validate.ts';
import type { Authenticated } from '../auth/session.ts';
import { createPreset, listPresets, removePreset } from './queries.ts';

const presetParams = z.object({ presetId: z.uuid() });

export function presetRoutes(authenticated: Authenticated): Router {
  const router = Router();

  router.get(
    '/',
    authenticated(({ db, userId }) => listPresets(db, userId)),
  );

  router.post(
    '/',
    authenticated(async ({ req, db, userId }) => {
      const preset = await createPreset(db, userId, parseInput(newPresetSchema, req.body));
      if (!preset) throw new AppError(409, 'TOO_MANY_PRESETS', 'Remove one of your own sizes before adding another.');
      return preset;
    }),
  );

  router.delete(
    '/:presetId',
    authenticated(async ({ req, db, userId }) => {
      const { presetId } = parseInput(presetParams, req.params);
      if (!(await removePreset(db, userId, presetId))) throw new AppError(404, 'NOT_FOUND', 'This size does not exist.');
      return listPresets(db, userId);
    }),
  );

  return router;
}
