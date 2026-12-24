import { describe, expect, it } from 'vitest';
import { errorEnvelopeSchema, healthSchema, successEnvelopeSchema } from '../src/index.ts';

describe('response envelopes', () => {
  it('accepts a well-formed error', () => {
    const body = { error: { code: 'NOT_FOUND', message: 'Not found', requestId: 'r1' } };
    expect(errorEnvelopeSchema.parse(body)).toEqual(body);
  });

  it('rejects an unknown error code', () => {
    const body = { error: { code: 'NOPE', message: 'x', requestId: 'r1' } };
    expect(errorEnvelopeSchema.safeParse(body).success).toBe(false);
  });

  it('requires the data wrapper', () => {
    const schema = successEnvelopeSchema(healthSchema);
    expect(schema.safeParse({ data: { status: 'ok' } }).success).toBe(true);
    expect(schema.safeParse({ status: 'ok' }).success).toBe(false);
  });
});
