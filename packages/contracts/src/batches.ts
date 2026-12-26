import { z } from 'zod';
import { photoSchema, presetSchema } from './photos.ts';

/** Size limit of a ZIP download. Larger ones would need a newer ZIP format. */
export const MAX_DOWNLOAD_BYTES = 0xffffffff;

const batchFields = {
  id: z.uuid(),
  /** `deleting`: expired or deleted by the user, but not all files are gone yet. */
  status: z.enum(['open', 'deleting', 'deleted']),
  createdAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }),
  /** When storage had confirmed the deletion of every file. */
  deletedAt: z.iso.datetime({ offset: true }).nullable(),
};

export const batchSchema = z.object({
  ...batchFields,
  /** Empty once the batch is being deleted. */
  photos: z.array(photoSchema),
  /** The photo size. Null until the first photo is saved. */
  preset: presetSchema.nullable(),
});
export type Batch = z.infer<typeof batchSchema>;

/** One line of the batch history. */
export const batchSummarySchema = z.object({
  ...batchFields,
  presetName: z.string().nullable(),
  photoCount: z.number().int(),
  /** Finished photos that can be downloaded. */
  finished: z.number().int(),
});
export type BatchSummary = z.infer<typeof batchSummarySchema>;

/** Newest first. `next` is the ID to pass as `before` to get older batches, or null at the end. */
export const batchHistorySchema = z.object({ batches: z.array(batchSummarySchema), next: z.uuid().nullable() });
export type BatchHistory = z.infer<typeof batchHistorySchema>;

export const createBatchInputSchema = z.object({ requestKey: z.uuid() });
export const chooseSizeInputSchema = z.object({ presetId: z.uuid() });
