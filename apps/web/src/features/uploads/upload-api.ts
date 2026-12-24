import { batchSchema, presetsSchema, uploadSchema, type Batch } from '@batch-id/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '../../lib/api-client.ts';

const POLL_MS = 3_000;

/** True while the image worker is opening a ZIP file or analysing photos. */
const workerIsBusy = (batch: Batch) =>
  batch.uploads.some((upload) => upload.status === 'extracting') || batch.photos.some((photo) => photo.status === 'processing');

export const createBatch = (requestKey: string) =>
  apiRequest('/api/batches', batchSchema, { method: 'POST', body: { requestKey } });

export const batchQuery = (batchId: string) =>
  queryOptions({
    queryKey: ['batch', batchId],
    queryFn: ({ signal }) => apiRequest(`/api/batches/${encodeURIComponent(batchId)}`, batchSchema, { signal }),
    refetchInterval: (query) => (query.state.data && workerIsBusy(query.state.data) ? POLL_MS : false),
  });

export const presetsQuery = queryOptions({
  queryKey: ['presets'],
  queryFn: ({ signal }) => apiRequest('/api/presets', presetsSchema, { signal }),
});

export const processBatch = (batchId: string, presetId: string) =>
  apiRequest(`/api/batches/${encodeURIComponent(batchId)}/process`, batchSchema, { method: 'POST', body: { presetId } });

export const uploadPath = (batchId: string, key: string) => `/api/batches/${encodeURIComponent(batchId)}/uploads/${key}`;

export const cancelUpload = (batchId: string, key: string) =>
  apiRequest(uploadPath(batchId, key), uploadSchema, { method: 'DELETE' });
