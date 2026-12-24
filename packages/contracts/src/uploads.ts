import { z } from 'zod';
import { photoSchema, presetSchema } from './photos.ts';

/** Cloudflare's limit for one request on its free plan. ZIP files must fit in it. */
export const MAX_ARCHIVE_BYTES = 100_000_000;

/** Size limit of a ZIP download. Larger ones would need a newer ZIP format. */
export const MAX_DOWNLOAD_BYTES = 0xffffffff;

/** Why a file was not accepted. Keep in step with the check on app.uploads.rejection. */
export const rejectionSchema = z.enum([
  'unsupported_type',
  'file_too_large',
  'checksum_mismatch',
  'duplicate',
  'batch_limit',
  'period_limit',
  'batch_too_large',
  'batch_closed',
  'cancelled',
  'timed_out',
  'invalid_archive',
  'archive_too_large',
  'archive_too_many_files',
  'no_photos',
  'processing_failed',
]);
export type Rejection = z.infer<typeof rejectionSchema>;

/** Why one file inside a ZIP was not accepted. */
export const archiveFileRejectionSchema = z.enum(['unsupported_type', 'file_too_large', 'duplicate', 'encrypted', 'damaged']);
export type ArchiveFileRejection = z.infer<typeof archiveFileRejectionSchema>;

export const uploadKindSchema = z.enum(['photo', 'archive']);
export type UploadKind = z.infer<typeof uploadKindSchema>;

export const uploadSchema = z.object({
  /** Chosen by the client. Sending the same key again never charges twice. */
  key: z.uuid(),
  kind: uploadKindSchema,
  name: z.string(),
  /** `extracting`: a ZIP that the image worker has not finished opening. */
  status: z.enum(['uploading', 'extracting', 'accepted', 'rejected']),
  rejection: rejectionSchema.nullable(),
  acceptedCount: z.number().int(),
  rejectedFiles: z.array(z.object({ name: z.string(), reason: archiveFileRejectionSchema })),
});
export type Upload = z.infer<typeof uploadSchema>;

const batchFields = {
  id: z.uuid(),
  /** `deleting`: expired or deleted by the user, but not all files are gone yet. */
  status: z.enum(['open', 'submitted', 'deleting', 'deleted']),
  createdAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }),
  /** When storage had confirmed the deletion of every file. */
  deletedAt: z.iso.datetime({ offset: true }).nullable(),
};

/** Uploads and photos are empty once the batch is being deleted. */
export const batchSchema = z.object({
  ...batchFields,
  /** Cancelled uploads are left out. */
  uploads: z.array(uploadSchema),
  photos: z.array(photoSchema),
  /** The photo size. Null until the batch is processed. */
  preset: presetSchema.nullable(),
});
export type Batch = z.infer<typeof batchSchema>;

/** One line of the batch history. */
export const batchSummarySchema = z.object({
  ...batchFields,
  presetName: z.string().nullable(),
  photoCount: z.number().int(),
  processing: z.number().int(),
  needsReview: z.number().int(),
  /** Final photos that can be downloaded. */
  finished: z.number().int(),
});
export type BatchSummary = z.infer<typeof batchSummarySchema>;

/** Newest first. `next` is the ID to pass as `before` to get older batches, or null at the end. */
export const batchHistorySchema = z.object({ batches: z.array(batchSummarySchema), next: z.uuid().nullable() });
export type BatchHistory = z.infer<typeof batchHistorySchema>;

export const createBatchInputSchema = z.object({ requestKey: z.uuid() });

/** Uploads send the raw file as the body, with this content type and these headers. */
export const UPLOAD_CONTENT_TYPE = 'application/octet-stream';
export const uploadHeadersSchema = z
  .object({
    'x-upload-kind': uploadKindSchema,
    /** URI-encoded, because headers cannot carry every character. */
    'x-file-name': z.string().min(1).max(3000),
    /** Hex. Required for photos. */
    'x-content-sha256': z.string().regex(/^[0-9a-f]{64}$/).optional(),
    'content-length': z.coerce.number().int().positive(),
  })
  .refine((headers) => headers['x-upload-kind'] === 'archive' || headers['x-content-sha256'], {
    path: ['x-content-sha256'],
    message: 'Required for photos.',
  });
