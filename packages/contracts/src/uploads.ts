import { z } from 'zod';
import { photoSchema, presetSchema } from './photos.ts';

/** Cloudflare's limit for one request on its free plan. ZIP files must fit in it. */
export const MAX_ARCHIVE_BYTES = 100_000_000;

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

export const batchSchema = z.object({
  id: z.uuid(),
  status: z.enum(['open', 'submitted', 'deleting', 'deleted']),
  createdAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }),
  /** Cancelled uploads are left out. */
  uploads: z.array(uploadSchema),
  photos: z.array(photoSchema),
  /** The photo size. Null until the batch is processed. */
  preset: presetSchema.nullable(),
});
export type Batch = z.infer<typeof batchSchema>;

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
