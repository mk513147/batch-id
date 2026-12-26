import { z } from 'zod';
import { outputFormatSchema } from './photos.ts';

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
});
export type Plan = z.infer<typeof planSchema>;
export const plansSchema = z.array(planSchema);

export const accountSchema = z.object({
  email: z.string(),
  /** Whether to offer the admin pages. The API checks this itself on every admin request. */
  isAdmin: z.boolean(),
  plan: planSchema,
  usage: z.object({
    /** First day of this quota month and of the next, in UTC. */
    periodStart: z.iso.date(),
    periodEnd: z.iso.date(),
    used: z.number().int(),
    /** Held by uploads still in progress. */
    reserved: z.number().int(),
  }),
});
export type Account = z.infer<typeof accountSchema>;

export const choosePlanInputSchema = z.object({ planId: z.string().min(1).max(50) });
