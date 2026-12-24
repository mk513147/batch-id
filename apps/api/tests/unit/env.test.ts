import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.ts';

const development = {
  APP_ENV: 'development',
  WEB_ORIGIN: 'http://localhost:5173',
  SUPABASE_URL: 'https://project.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_abc',
};

describe('loadEnv', () => {
  it('accepts a development configuration', () => {
    expect(loadEnv(development)).toEqual({ ...development, LOG_LEVEL: 'info' });
  });

  it('names missing variables', () => {
    expect(() => loadEnv({})).toThrow(/WEB_ORIGIN[\s\S]*SUPABASE_URL[\s\S]*SUPABASE_SECRET_KEY/);
  });

  it('does not reveal values in the error', () => {
    const load = () => loadEnv({ ...development, SUPABASE_SECRET_KEY: 'sb_publishable_s3cret' });
    expect(load).toThrow(/SUPABASE_SECRET_KEY/);
    expect(load).not.toThrow(/s3cret/);
  });

  it.each(['http://localhost:5173/', 'http://localhost:5173/app'])('rejects %s as an origin', (WEB_ORIGIN) => {
    expect(() => loadEnv({ ...development, WEB_ORIGIN })).toThrow(/WEB_ORIGIN/);
  });

  it('assumes production, which requires https', () => {
    const unset = { ...development, APP_ENV: undefined };
    expect(() => loadEnv(unset)).toThrow(/WEB_ORIGIN: must use https/);
    expect(() => loadEnv({ ...unset, WEB_ORIGIN: 'https://example.com', SUPABASE_URL: 'http://localhost:1' })).toThrow(
      /SUPABASE_URL: must use https/,
    );
    expect(loadEnv({ ...unset, WEB_ORIGIN: 'https://example.com' }).APP_ENV).toBe('production');
  });
});
