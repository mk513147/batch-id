import { batchSchema, uploadSchema, type Batch } from '@batch-id/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '../../lib/api-client.ts';

const POLL_MS = 3_000;
const LONGEST_TIMER_MS = 2 ** 31 - 1;

/** Follows the image worker, and otherwise looks again when the batch expires, so its photos disappear. */
function nextLook(batch: Batch): number | false {
  if (batch.status === 'deleted') return false;
  if (batch.status === 'deleting' || workerIsBusy(batch)) return POLL_MS;
  const left = new Date(batch.expiresAt).getTime() - Date.now();
  return Math.min(Math.max(left, 30_000), LONGEST_TIMER_MS);
}

/** True while the image worker has something to do for this batch. */
const workerIsBusy = (batch: Batch) =>
  batch.uploads.some((upload) => upload.status === 'extracting') ||
  batch.photos.some((photo) => photo.status === 'processing' || photo.output?.status === 'rendering');

export const createBatch = (requestKey: string) =>
  apiRequest('/api/batches', batchSchema, { method: 'POST', body: { requestKey } });

export const batchQuery = (batchId: string) =>
  queryOptions({
    queryKey: ['batch', batchId],
    queryFn: ({ signal }) => apiRequest(`/api/batches/${encodeURIComponent(batchId)}`, batchSchema, { signal }),
    refetchInterval: (query) => (query.state.data ? nextLook(query.state.data) : false),
  });

export const uploadPath = (batchId: string, key: string) => `/api/batches/${encodeURIComponent(batchId)}/uploads/${key}`;

export const cancelUpload = (batchId: string, key: string) =>
  apiRequest(uploadPath(batchId, key), uploadSchema, { method: 'DELETE' });
