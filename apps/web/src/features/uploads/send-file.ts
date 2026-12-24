import { UPLOAD_CONTENT_TYPE, uploadSchema, type Upload } from '@batch-id/contracts';
import { ApiClientError, parseReply } from '../../lib/api-client.ts';
import { kindOf } from './check-file.ts';
import { uploadPath } from './upload-api.ts';

/** Gives up when nothing is sent for this long. Slow but moving uploads may take any time. */
const STALLED_MS = 60_000;
/** How long the API may take to answer after receiving the whole file. */
const REPLY_MS = 120_000;

export interface SendOptions {
  batchId: string;
  key: string;
  file: File;
  signal: AbortSignal;
  /** Called with a fraction from 0 to 1. */
  onProgress: (sent: number) => void;
}

async function sha256(file: File): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Uploads one file. Uses XMLHttpRequest because fetch cannot report upload progress. */
export async function sendFile({ batchId, key, file, signal, onProgress }: SendOptions): Promise<Upload> {
  const kind = kindOf(file);
  const headers: Record<string, string> = {
    'Content-Type': UPLOAD_CONTENT_TYPE,
    'X-Upload-Kind': kind,
    'X-File-Name': encodeURIComponent(file.name.toWellFormed().slice(-255)),
  };
  if (kind === 'photo') headers['X-Content-SHA256'] = await sha256(file);
  signal.throwIfAborted();

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let timer: ReturnType<typeof setTimeout>;
    const abort = () => xhr.abort();
    const expectActivity = (withinMs: number) => {
      clearTimeout(timer);
      timer = setTimeout(abort, withinMs);
    };
    const fail = () => reject(new ApiClientError('NETWORK', 'The upload was interrupted. Check your connection.'));

    xhr.open('PUT', uploadPath(batchId, key));
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => {
      expectActivity(STALLED_MS);
      onProgress(event.loaded / event.total);
    };
    xhr.upload.onload = () => expectActivity(REPLY_MS);
    xhr.onload = () => {
      try {
        resolve(parseReply(xhr.status >= 200 && xhr.status < 300, xhr.responseText, uploadSchema));
      } catch (error) {
        reject(error);
      }
    };
    xhr.onerror = fail;
    // Also runs when the user cancels. The caller tells the two apart by its signal.
    xhr.onabort = fail;
    xhr.onloadend = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    };
    signal.addEventListener('abort', abort);
    expectActivity(STALLED_MS);
    xhr.send(file);
  });
}
