import { errorEnvelopeSchema, successEnvelopeSchema, type ErrorCode } from '@batch-id/contracts';
import type { z } from 'zod';

/** NETWORK: no response arrived. INVALID_RESPONSE: the reply was not in the agreed format. */
export type ClientErrorCode = ErrorCode | 'NETWORK' | 'INVALID_RESPONSE';

export class ApiClientError extends Error {
  readonly code: ClientErrorCode;
  readonly requestId: string | undefined;

  constructor(code: ClientErrorCode, message: string, options?: { requestId?: string; cause?: unknown }) {
    super(message, { cause: options?.cause });
    this.name = 'ApiClientError';
    this.code = code;
    this.requestId = options?.requestId;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** Sent as JSON, or as it is if it is a file. */
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

/** Calls the API and returns its validated `data`, or throws an ApiClientError. */
export async function apiRequest<T>(path: string, schema: z.ZodType<T>, options: RequestOptions = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? 'GET',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...options.headers },
      body: options.body === undefined ? null : options.body instanceof Blob ? options.body : JSON.stringify(options.body),
      signal: options.signal ?? null,
    });
  } catch (cause) {
    throw new ApiClientError('NETWORK', 'Could not reach the service. Check your connection.', { cause });
  }

  const text = await response.text().catch((cause: unknown) => {
    throw new ApiClientError('NETWORK', 'The connection was interrupted. Please try again.', { cause });
  });
  return parseReply(response.ok, text, schema);
}

/** Validates a reply body. A proxy can answer with HTML, so it is not trusted to be JSON. */
function parseReply<T>(ok: boolean, text: string, schema: z.ZodType<T>): T {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  if (ok) {
    const parsed = successEnvelopeSchema(schema).safeParse(body);
    if (parsed.success) return parsed.data.data;
  } else {
    const parsed = errorEnvelopeSchema.safeParse(body);
    if (parsed.success) {
      const { code, message, requestId, issues } = parsed.data.error;
      throw new ApiClientError(code, issues?.[0]?.message ?? message, { requestId });
    }
  }
  throw new ApiClientError('INVALID_RESPONSE', 'The service sent an unexpected response.');
}

export function errorMessage(error: unknown): string {
  return error instanceof ApiClientError ? error.message : 'Something went wrong. Please try again.';
}
