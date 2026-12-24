import type { ArchiveFileRejection, Rejection } from '@batch-id/contracts';

/** What to tell the user about each reason a file was refused. */
export const REJECTION_TEXT: Record<Rejection | ArchiveFileRejection, string> = {
  unsupported_type: 'Not a JPEG, PNG or WebP photo',
  file_too_large: 'Larger than your plan allows',
  checksum_mismatch: 'Damaged while uploading. Add it again',
  duplicate: 'Already in this batch',
  batch_limit: 'More photos than your plan allows in one batch',
  period_limit: 'Not enough photos left this month',
  batch_too_large: 'This batch has reached its upload size limit',
  batch_closed: 'This batch no longer accepts files',
  cancelled: 'Cancelled',
  timed_out: 'Took too long to upload. Add it again',
  invalid_archive: 'Not a readable ZIP file',
  archive_too_large: 'The unpacked files are larger than allowed',
  archive_too_many_files: 'Contains too many files',
  no_photos: 'Contains no usable photos',
  processing_failed: 'Could not be opened. Try again later',
  encrypted: 'Password-protected',
  damaged: 'Damaged or unreadable',
};
