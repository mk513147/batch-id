import { photoSchema, UPLOAD_CONTENT_TYPE, type FinishedPhoto, type Photo } from '@batch-id/contracts';
import { apiRequest } from '../../lib/api-client.ts';
import { photoPath } from '../photos/photo-api.ts';

/** Gives up on a finished photo, which is small, after this long. */
const TIME_LIMIT_MS = 120_000;

export interface FinishedFile {
  file: Blob;
  sha256: string;
  details: FinishedPhoto;
}

/** Sends a finished photo. Sending it again replaces it and is free. */
export async function sendPhoto(
  batchId: string,
  fingerprint: string,
  { file, sha256, details }: FinishedFile,
  signal: AbortSignal,
): Promise<Photo> {
  // AbortSignal.any would be shorter, but the oldest supported Safari does not have it.
  const request = new AbortController();
  const stop = () => request.abort();
  const timer = setTimeout(stop, TIME_LIMIT_MS);
  signal.addEventListener('abort', stop);
  try {
    return await apiRequest(photoPath(batchId, fingerprint), photoSchema, {
      method: 'PUT',
      body: file,
      headers: {
        'Content-Type': UPLOAD_CONTENT_TYPE,
        'X-Photo-Details': encodeURIComponent(JSON.stringify(details)),
        'X-Content-SHA256': sha256,
      },
      signal: request.signal,
    });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}
