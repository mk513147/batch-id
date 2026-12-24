import { z } from 'zod';

/** What a person should check in a photo. Keep in step with the check on app.images.quality_flags. */
export const photoFlagSchema = z.enum([
  'no_face',
  'multiple_faces',
  'low_confidence',
  'blurry',
  'low_resolution',
  'excessive_tilt',
  'turned_away',
  'tight_framing',
]);
export type PhotoFlag = z.infer<typeof photoFlagSchema>;

export const photoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** `pending`: the batch has not been submitted yet. `failed`: the file cannot be processed. */
  status: z.enum(['pending', 'processing', 'ready', 'needs_review', 'failed', 'skipped']),
  flags: z.array(photoFlagSchema),
});
export type Photo = z.infer<typeof photoSchema>;

/** A photo size, in pixels, with the resolution it is meant to be printed at. */
export const presetSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  width: z.number().int(),
  height: z.number().int(),
  dpi: z.number().int(),
});
export type Preset = z.infer<typeof presetSchema>;
export const presetsSchema = z.array(presetSchema);

export const processBatchInputSchema = z.object({ presetId: z.uuid() });
