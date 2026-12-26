// Local development only; never deployed. Runs the API, and also serves its simulated R2 bucket through
// the few S3 operations the image worker uses, so that worker runs the same code as in production.
import { env } from 'cloudflare:workers';
import type { ExecutionContext } from 'cloudflare:node';
import api from '../src/worker.ts';

const PREFIX = `/storage/${String(env.STORAGE_BUCKET)}/`;

/** Runs the scheduled cleanup now. */
const CLEAN_UP = '/storage/clean-up';

const s3Error = (status: number, code: string) =>
  new Response(`<?xml version="1.0"?><Error><Code>${code}</Code></Error>`, { status });

async function serveStorage(request: Request, key: string): Promise<Response> {
  // Not a signature check. It keeps out other websites, which cannot send this header without permission.
  if (!request.headers.get('authorization')?.includes(`Credential=${String(env.STORAGE_ACCESS_KEY_ID)}/`)) {
    return s3Error(403, 'AccessDenied');
  }
  switch (request.method) {
    case 'GET': {
      const object = await env.PHOTOS.get(key);
      return object
        ? new Response(object.body, { headers: { 'Content-Length': String(object.size) } })
        : s3Error(404, 'NoSuchKey');
    }
    case 'PUT':
      await env.PHOTOS.put(key, await request.arrayBuffer());
      return new Response(null, { headers: { ETag: '"local"' } });
    case 'DELETE':
      await env.PHOTOS.delete([key]);
      return new Response(null, { status: 204 });
    default:
      return s3Error(405, 'MethodNotAllowed');
  }
}

export default {
  async fetch(request: Request, bindings: unknown, context: ExecutionContext): Promise<Response> {
    const path = decodeURIComponent(new URL(request.url).pathname);
    if (path === CLEAN_UP) {
      await api.scheduled();
      return new Response('done');
    }
    if (path.startsWith(PREFIX)) return serveStorage(request, path.slice(PREFIX.length));
    return api.fetch(request, bindings, context);
  },
};
