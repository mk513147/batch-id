import type { z } from 'zod';
import { AppError } from './errors.ts';

/** Parses untrusted input. Route handlers use only the returned value. */
export function parseInput<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  throw new AppError(400, 'VALIDATION_FAILED', 'Some fields are invalid.', {
    issues: result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
  });
}
