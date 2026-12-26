import type { PhotoFailure } from '../workspace/photo-view.ts';

/** What to tell the user about each reason a file or photo cannot be used. */
export const REJECTION_TEXT: Record<PhotoFailure, string> = {
  unsupported_type: 'Not a JPEG, PNG or WebP photo',
  file_too_large: 'Larger than your plan allows',
  duplicate: 'Already in this batch',
  batch_limit: 'More photos than your plan allows in one batch',
  period_limit: 'Not enough photos left this month',
  invalid_archive: 'Not a readable ZIP file',
  archive_too_large: 'The unpacked files are larger than allowed',
  archive_too_many_files: 'Contains too many files',
  no_photos: 'Contains no photos that can be added',
  encrypted: 'Password-protected',
  damaged: 'Damaged or unreadable',
  too_many_pixels: 'Has more than 65 megapixels, which is too large to open',
  gone: 'Could not be read. Check that it has not been moved, then add it again',
  failed: 'Could not be processed. Add it again to retry',
};
