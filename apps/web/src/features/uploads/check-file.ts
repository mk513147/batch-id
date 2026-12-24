import { MAX_ARCHIVE_BYTES, type Plan, type Rejection, type UploadKind } from '@batch-id/contracts';

const PHOTO_NAME = /\.(jpe?g|png|webp)$/i;

export const ACCEPTED_FILES = '.jpg,.jpeg,.png,.webp,.zip';

export const kindOf = (file: { name: string }): UploadKind => (/\.zip$/i.test(file.name) ? 'archive' : 'photo');

/** Refuses obvious mistakes before sending them. The API checks everything again by content. */
export function checkFile(file: File, plan: Plan): Rejection | undefined {
  if (kindOf(file) === 'archive') {
    if (file.size === 0) return 'invalid_archive';
    return file.size > Math.min(MAX_ARCHIVE_BYTES, plan.maxUploadBytes) ? 'batch_too_large' : undefined;
  }
  if (!PHOTO_NAME.test(file.name) || file.size === 0) return 'unsupported_type';
  return file.size > plan.maxFileBytes ? 'file_too_large' : undefined;
}
