import {
  batchSchema,
  photoSchema,
  presetSchema,
  presetsSchema,
  type Batch,
  type CropEdit,
  type ExportInput,
  type NewPreset,
  type Photo,
} from '@batch-id/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '../../lib/api-client.ts';

const batchPath = (batchId: string) => `/api/batches/${encodeURIComponent(batchId)}`;
const photoPath = (batchId: string, photoId: string) => `${batchPath(batchId)}/photos/${encodeURIComponent(photoId)}`;

/** Address of a photo's file, for images and downloads. */
export const photoFile = (batchId: string, photoId: string, kind: 'preview' | 'output') =>
  `${photoPath(batchId, photoId)}/${kind}`;

export const batchDownload = (batchId: string) => `${batchPath(batchId)}/download`;

export const presetsQuery = queryOptions({
  queryKey: ['presets'],
  queryFn: ({ signal }) => apiRequest('/api/presets', presetsSchema, { signal }),
});
export const createPreset = (preset: NewPreset) =>
  apiRequest('/api/presets', presetSchema, { method: 'POST', body: preset });
export const removePreset = (presetId: string) =>
  apiRequest(`/api/presets/${encodeURIComponent(presetId)}`, presetsSchema, { method: 'DELETE' });

export const processBatch = (batchId: string, presetId: string) =>
  apiRequest(`${batchPath(batchId)}/process`, batchSchema, { method: 'POST', body: { presetId } });
export const changeSize = (batchId: string, presetId: string) =>
  apiRequest(`${batchPath(batchId)}/size`, batchSchema, { method: 'PUT', body: { presetId } });
export const exportBatch = (batchId: string, input: ExportInput) =>
  apiRequest(`${batchPath(batchId)}/export`, batchSchema, { method: 'POST', body: input });

export const saveCrop = (batchId: string, photoId: string, crop: CropEdit) =>
  apiRequest(`${photoPath(batchId, photoId)}/crop`, photoSchema, { method: 'PUT', body: { crop } });
export const resetCrop = (batchId: string, photoId: string) =>
  apiRequest(`${photoPath(batchId, photoId)}/crop`, photoSchema, { method: 'DELETE' });
export const alignPhoto = (batchId: string, photoId: string, crop: CropEdit) =>
  apiRequest(`${photoPath(batchId, photoId)}/align`, photoSchema, { method: 'POST', body: { crop } });
export const skipPhoto = (batchId: string, photoId: string, skipped: boolean) =>
  apiRequest(`${photoPath(batchId, photoId)}/skipped`, photoSchema, { method: 'PUT', body: { skipped } });
export const applyToAll = (batchId: string, photoId: string) =>
  apiRequest(`${photoPath(batchId, photoId)}/apply-to-all`, batchSchema, { method: 'POST' });

export const withPhoto = (batch: Batch, photo: Photo): Batch => ({
  ...batch,
  photos: batch.photos.map((existing) => (existing.id === photo.id ? photo : existing)),
});
