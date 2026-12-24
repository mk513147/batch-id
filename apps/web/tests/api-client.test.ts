import { healthSchema } from '@batch-id/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '../src/lib/api-client.ts';

const respond = (body: string, status = 200) => vi.stubGlobal('fetch', async () => new Response(body, { status }));
const call = () => apiRequest('/api/health/ready', healthSchema);

afterEach(() => vi.unstubAllGlobals());

describe('apiRequest', () => {
  it('unwraps data', async () => {
    respond('{"data":{"status":"ok"}}');
    await expect(call()).resolves.toEqual({ status: 'ok' });
  });

  it('exposes the API error code and request ID', async () => {
    respond('{"error":{"code":"SERVICE_UNAVAILABLE","message":"Down","requestId":"r1"}}', 503);
    await expect(call()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', requestId: 'r1' });
  });

  it.each([
    ['an HTML error page', '<html>', 502],
    ['a success body of the wrong shape', '{"data":{"status":"bad"}}', 200],
  ])('rejects %s', async (_name, body, status) => {
    respond(body, status);
    await expect(call()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('reports network failures', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('failed')));
    await expect(call()).rejects.toMatchObject({ code: 'NETWORK' });
  });
});
