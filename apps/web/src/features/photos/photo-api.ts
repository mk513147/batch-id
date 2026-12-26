import {
  batchSchema,
  photoSchema,
  presetSchema,
  presetsSchema,
  type NewPreset,
} from '@batch-id/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '../../lib/api-client.ts';

const batchPath = (batchId: string) => `/api/batches/${encodeURIComponent(batchId)}`;
export const photoPath = (batchId: string, photoId: string) => `${batchPath(batchId)}/photos/${encodeURIComponent(photoId)}`;

/** Address of a finished photo, for images and downloads. */
export const finishedFile = (batchId: string, photoId: string) => `${photoPath(batchId, photoId)}/output`;

export const batchDownload = (batchId: string) => `${batchPath(batchId)}/download`;

export const presetsQuery = queryOptions({
  queryKey: ['presets'],
  queryFn: ({ signal }) => apiRequest('/api/presets', presetsSchema, { signal }),
});
export const createPreset = (preset: NewPreset) =>
  apiRequest('/api/presets', presetSchema, { method: 'POST', body: preset });
export const removePreset = (presetId: string) =>
  apiRequest(`/api/presets/${encodeURIComponent(presetId)}`, presetsSchema, { method: 'DELETE' });

/** Tells the server which size the photos have. Finished photos of another size are removed. */
export const setSize = (batchId: string, presetId: string) =>
  apiRequest(`${batchPath(batchId)}/size`, batchSchema, { method: 'PUT', body: { presetId } });
/** Takes a finished photo out of the batch. Saving it again is free. */
export const removeFinished = (batchId: string, photoId: string) =>
  apiRequest(`${photoPath(batchId, photoId)}/output`, photoSchema, { method: 'DELETE' });
