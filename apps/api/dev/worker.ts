// Local development only; never deployed. Runs the API, with two additions below /storage.
import { env } from 'cloudflare:workers';
import type { ExecutionContext } from 'cloudflare:node';
import api from '../src/worker.ts';

/** Runs the scheduled cleanup now. */
const CLEAN_UP = '/storage/clean-up';
/** Followed by a key: whether the simulated bucket still has this file. Lets tests check deletions. */
const FILES = '/storage/files/';

export default {
  async fetch(request: Request, bindings: unknown, context: ExecutionContext): Promise<Response> {
    const path = decodeURIComponent(new URL(request.url).pathname);
    if (path === CLEAN_UP) {
      await api.scheduled();
      return new Response('done');
    }
    if (path.startsWith(FILES)) {
      const file = await env.PHOTOS.get(path.slice(FILES.length));
      await file?.body.cancel();
      return new Response(file ? 'stored' : 'missing', { status: file ? 200 : 404 });
    }
    return api.fetch(request, bindings, context);
  },
};
