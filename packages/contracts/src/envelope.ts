import { z } from 'zod';

/** Stable, machine-readable codes. Clients branch on these, never on messages. */
export const errorCodeSchema = z.enum([
  'BAD_REQUEST',
  'VALIDATION_FAILED',
  'FORBIDDEN_ORIGIN',
  'UNAUTHENTICATED',
  'INVALID_CREDENTIALS',
  'EMAIL_NOT_CONFIRMED',
  'EMAIL_DISABLED',
  'ACCOUNT_EXISTS',
  'WEAK_PASSWORD',
  'SAME_PASSWORD',
  'LINK_EXPIRED',
  'LINK_OTHER_BROWSER',
  'RATE_LIMITED',
  'ADMIN_ONLY',
  'NOT_MANAGED',
  'USER_PROTECTED',
  'ACCOUNT_SUSPENDED',
  'PLAN_NOT_AVAILABLE',
  'BATCH_CLOSED',
  'BATCH_NOT_READY',
  'BATCH_LIMIT',
  'MONTH_LIMIT',
  'BACKGROUND_LIMIT',
  'INVALID_PHOTO',
  'TOO_MANY_PRESETS',
  'NOT_FOUND',
  'PAYLOAD_TOO_LARGE',
  'SERVICE_UNAVAILABLE',
  'INTERNAL_ERROR',
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const fieldIssueSchema = z.object({ path: z.string(), message: z.string() });
export type FieldIssue = z.infer<typeof fieldIssueSchema>;

/** Every failed request has this body. */
export const errorEnvelopeSchema = z.object({
  error: z.object({
    code: errorCodeSchema,
    message: z.string(),
    requestId: z.string(),
    issues: z.array(fieldIssueSchema).optional(),
  }),
});
export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;

/** Every successful JSON response wraps its payload in `data`. */
export const successEnvelopeSchema = <T>(data: z.ZodType<T>) => z.object({ data });
