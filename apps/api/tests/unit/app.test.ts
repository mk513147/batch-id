import { errorEnvelopeSchema } from '@batch-id/contracts';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createLogger } from '../../src/config/logger.ts';
import type { Database, UseDatabase } from '../../src/db/client.ts';
import { errorHandler, requestContext } from '../../src/http/middleware.ts';
import { parseInput } from '../../src/http/validate.ts';
import { createTestApp, WEB_ORIGIN } from '../support/test-app.ts';

function captureLogs() {
  const lines: string[] = [];
  return { lines, logger: createLogger('info', { write: (line: string) => void lines.push(line) }) };
}

/** A database whose queries succeed, or fail with the given error. */
function setup(error?: Error) {
  const useDatabase = async (work: (db: Database) => Promise<unknown>) => {
    if (error) throw error;
    return work({ query: async () => ({ rows: [] }) } as unknown as Database);
  };
  return createTestApp({ useDatabase: useDatabase as UseDatabase });
}

describe('health', () => {
  it('reports ready when the database responds', async () => {
    const res = await request(setup().app).get('/api/health/ready');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: { status: 'ok' } });
  });

  it('returns 503 without leaking the cause, and logs it', async () => {
    const { app, logs } = setup(new Error('connect ECONNREFUSED 10.0.0.5:5432'));
    const res = await request(app).get('/api/health/ready');
    expect(res.status).toBe(503);
    expect(errorEnvelopeSchema.parse(res.body).error.code).toBe('SERVICE_UNAVAILABLE');
    expect(res.text).not.toContain('10.0.0.5');
    expect(logs()).toContain('ECONNREFUSED');
  });

  it('stays live when the database is down', async () => {
    const { app } = setup(new Error('down'));
    expect((await request(app).get('/api/health/live')).status).toBe(200);
  });
});

describe('HTTP conventions', () => {
  it('sends security headers and disables caching', async () => {
    const res = await request(setup().app).get('/api/health/live');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('returns the error envelope for unknown routes, with a matching request ID', async () => {
    const res = await request(setup().app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(errorEnvelopeSchema.parse(res.body).error.requestId).toBe(res.headers['x-request-id']);
  });

  it.each([undefined, 'https://evil.example', 'null'])('blocks writes from origin %s', async (origin) => {
    const req = request(setup().app).post('/api/anything');
    if (origin) req.set('Origin', origin);
    const res = await req;
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN_ORIGIN');
  });

  it('lets writes from the web app reach routing', async () => {
    expect((await request(setup().app).post('/api/anything').set('Origin', WEB_ORIGIN)).status).toBe(404);
  });

  it('maps malformed and oversized JSON to client errors', async () => {
    const post = (body: string) =>
      request(setup().app).post('/api/x').set('Origin', WEB_ORIGIN).set('Content-Type', 'application/json').send(body);
    expect((await post('{bad')).status).toBe(400);
    const large = await post(JSON.stringify({ a: 'x'.repeat(200_000) }));
    expect(large.status).toBe(413);
    expect(large.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('does not log query strings', async () => {
    const { app, logs } = setup();
    await request(app).get('/api/health/live?token=abc123');
    expect(logs()).toContain('/api/health/live');
    expect(logs()).not.toContain('abc123');
  });
});

describe('error handling', () => {
  function appThrowing(handler: express.RequestHandler) {
    const { lines, logger } = captureLogs();
    const app = express();
    app.use(requestContext(logger));
    app.get('/', handler);
    app.use(errorHandler(logger));
    return { app, lines };
  }

  it('hides unexpected errors, and keeps database row values out of the logs', async () => {
    const { app, lines } = appThrowing(async () => {
      throw Object.assign(new Error('duplicate key'), { code: '23505', detail: 'Key (email)=(a@b.example)' });
    });
    const res = await request(app).get('/');
    expect(res.status).toBe(500);
    expect(res.text).not.toContain('duplicate key');
    expect(lines.join()).toContain('23505');
    expect(lines.join()).not.toContain('a@b.example');
  });

  it('lists the invalid fields', async () => {
    const { app } = appThrowing((req) => {
      parseInput(z.object({ page: z.coerce.number() }), req.query);
    });
    const res = await request(app).get('/?page=abc');
    expect(res.status).toBe(400);
    expect(errorEnvelopeSchema.parse(res.body).error.issues).toMatchObject([{ path: 'page' }]);
  });
});
