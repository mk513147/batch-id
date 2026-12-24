import { z } from 'zod';
import { cropEditSchema, cropSchema } from './crop.ts';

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

export const outputFormatSchema = z.enum(['jpeg', 'png']);
export type OutputFormat = z.infer<typeof outputFormatSchema>;

/** The final photo. It is removed whenever the crop changes, so it always matches the current crop. */
export const photoOutputSchema = z.object({
  status: z.enum(['rendering', 'ready', 'failed']),
  format: outputFormatSchema,
  /** Null until it is ready. */
  bytes: z.number().int().nullable(),
});

export const photoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** `pending`: the batch has not been submitted yet. `failed`: the file cannot be processed. */
  status: z.enum(['pending', 'processing', 'ready', 'needs_review', 'failed', 'skipped']),
  flags: z.array(photoFlagSchema),
  /** Size of the original, turned the right way up. Null until it has been analysed. */
  size: z.object({ width: z.number().int(), height: z.number().int() }).nullable(),
  crop: cropSchema.nullable(),
  /** Whether the crop differs from the automatic one. */
  edited: z.boolean(),
  hasFace: z.boolean(),
  hasPreview: z.boolean(),
  output: photoOutputSchema.nullable(),
});
export type Photo = z.infer<typeof photoSchema>;

/** A photo size, in pixels, with the resolution it is meant to be printed at. */
export const presetSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  width: z.number().int(),
  height: z.number().int(),
  dpi: z.number().int(),
  /** Fractions of the height: from the top to the eyes, and from chin to crown. */
  eyeLine: z.number(),
  headHeight: z.number(),
  /** Whether the user created it and can remove it. */
  own: z.boolean(),
});
export type Preset = z.infer<typeof presetSchema>;
export const presetsSchema = z.array(presetSchema);

/** The eyes sit a little below the middle of the head. Same share as in the image worker's analysis.py. */
export const EYES_FROM_CROWN = 1.1 / 2.1;

/** Limits match the checks on app.crop_presets. */
export const newPresetSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    width: z.number().int().min(50).max(6000),
    height: z.number().int().min(50).max(6000),
    dpi: z.number().int().min(72).max(1200),
    eyeLine: z.number().min(0.1).max(0.9),
    headHeight: z.number().min(0.1).max(1),
  })
  .refine(({ width, height }) => width / height <= 5 && height / width <= 5, {
    path: ['width'],
    message: 'The longer side can be at most 5 times the shorter one.',
  })
  .refine(
    ({ eyeLine, headHeight }) =>
      eyeLine >= headHeight * EYES_FROM_CROWN - 0.001 && eyeLine + headHeight * (1 - EYES_FROM_CROWN) <= 1.001,
    { path: ['headHeight'], message: 'The head would not fit. Make it smaller or move the eye line.' },
  );
export type NewPreset = z.infer<typeof newPresetSchema>;

/** Used to process a batch and to change its size later. */
export const chooseSizeInputSchema = z.object({ presetId: z.uuid() });
export const saveCropInputSchema = z.object({ crop: cropEditSchema });
export const skipPhotoInputSchema = z.object({ skipped: z.boolean() });
export const exportInputSchema = z.object({
  format: outputFormatSchema,
  /** Also make photos that have fewer pixels than the output, by enlarging them. */
  enlarge: z.boolean(),
});
export type ExportInput = z.infer<typeof exportInputSchema>;
