import { z } from 'zod';
import { outputFormatSchema } from './photos.ts';

/** Whole amounts. 0 means free. */
const pricesSchema = z.object({ month: z.number().int(), year: z.number().int() });

export const planSchema = z.object({
  id: z.string(),
  name: z.string(),
  maxImagesPerBatch: z.number().int(),
  maxImagesPerPeriod: z.number().int(),
  maxFileBytes: z.number().int(),
  maxUploadBytes: z.number().int(),
  maxUnzippedBytes: z.number().int(),
  retentionDays: z.number().int(),
  outputFormats: z.array(outputFormatSchema),
  /** Whether users can choose this plan themselves. */
  selfService: z.boolean(),
  prices: z.object({ inr: pricesSchema, usd: pricesSchema }),
});
export type Plan = z.infer<typeof planSchema>;
export const plansSchema = z.array(planSchema);

export const accountSchema = z.object({
  email: z.string(),
  /** Whether to offer the admin pages. The API checks this itself on every admin request. */
  isAdmin: z.boolean(),
  /** Whether the user can sign in with a password, and not only with Google. */
  hasPassword: z.boolean(),
  plan: planSchema,
  usage: z.object({
    /** First day of this quota month and of the next, in UTC. */
    periodStart: z.iso.date(),
    periodEnd: z.iso.date(),
    used: z.number().int(),
    /** Held by uploads still in progress. */
    reserved: z.number().int(),
    /** Taken by other accounts from the free allowance that all of them share in this browser. */
    usedByOthers: z.number().int(),
  }),
});
export type Account = z.infer<typeof accountSchema>;

/** Photos the user can still save this month. Below zero after a change to a smaller plan. */
export const photosLeft = ({ plan, usage }: Pick<Account, 'plan' | 'usage'>): number =>
  plan.maxImagesPerPeriod - usage.used - usage.reserved - usage.usedByOthers;

export const choosePlanInputSchema = z.object({ planId: z.string().min(1).max(50) });
