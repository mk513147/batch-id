import { generateKeyPair, SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { startFakeSupabase } from '../support/fake-supabase.ts';
import { createTestApp, WEB_ORIGIN } from '../support/test-app.ts';

let supabase: Awaited<ReturnType<typeof startFakeSupabase>>;
beforeAll(async () => {
  supabase = await startFakeSupabase();
});
afterEach(() => supabase.failWith(undefined));
afterAll(() => supabase.close());

/** A browser: keeps cookies between requests. */
function createBrowser(options: Parameters<typeof createTestApp>[0] = {}) {
  const { app, logs } = createTestApp({ ...options, env: { SUPABASE_URL: supabase.url, ...options.env } });
  const agent = request.agent(app);
  return {
    logs,
    get: (path: string) => agent.get(`/api/auth${path}`),
    post: (path: string, body: object = {}) => agent.post(`/api/auth${path}`).set('Origin', WEB_ORIGIN).send(body),
    cookie: (cookie: string) => request(app).post('/api/auth/password').set('Origin', WEB_ORIGIN).set('Cookie', cookie),
  };
}

const cookiesOf = (res: request.Response) => ([] as string[]).concat(res.headers['set-cookie'] ?? []);
const codeFrom = (link: string) => new URL(link).searchParams.get('code');
const NEW_PASSWORD = { password: 'a new password' };

describe('sign-in', () => {
  it('sets HttpOnly cookies and returns no tokens', async () => {
    const { email, password } = supabase.addUser();
    const res = await createBrowser().post('/sign-in', { email: ` ${email.toUpperCase()} `, password });
    expect(res.body).toEqual({ data: { status: 'signed_in' } });
    expect(cookiesOf(res)).toHaveLength(3);
    for (const cookie of cookiesOf(res)) expect(cookie).toMatch(/HttpOnly; SameSite=Strict/);
  });

  it('uses Secure host-only cookies in production', async () => {
    const { email, password } = supabase.addUser();
    const res = await createBrowser({ env: { APP_ENV: 'production' } }).post('/sign-in', { email, password });
    for (const cookie of cookiesOf(res)) {
      expect(cookie).toMatch(/^__Host-/);
      expect(cookie).toContain('Secure');
      expect(cookie).not.toContain('Domain');
    }
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const { email } = supabase.addUser();
    const browser = createBrowser();
    const wrong = await browser.post('/sign-in', { email, password: 'wrong' });
    const unknown = await browser.post('/sign-in', { email: 'nobody@example.com', password: 'wrong' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
    expect({ ...unknown.body.error, requestId: '' }).toEqual({ ...wrong.body.error, requestId: '' });
  });

  it('never logs credentials', async () => {
    const { email, password } = supabase.addUser();
    const browser = createBrowser();
    await browser.post('/sign-in', { email, password });
    supabase.failWith({ status: 500, code: 'unexpected_failure' });
    expect((await browser.post('/sign-in', { email, password })).status).toBe(503);
    expect(browser.logs()).toContain('unexpected_failure');
    expect(browser.logs()).not.toContain(email);
    expect(browser.logs()).not.toContain(password);
  });

  it('forwards the client IP with the secret key, so users do not share rate limits', async () => {
    const { email, password } = supabase.addUser();
    await createBrowser().post('/sign-in', { email, password }).set('CF-Connecting-IP', '203.0.113.7');
    expect(supabase.requests.at(-1)?.headers).toMatchObject({
      'sb-forwarded-for': '203.0.113.7',
      apikey: 'sb_secret_test',
    });
  });
});

describe('sign-up', () => {
  it('confirms the email, then allows sign-in', async () => {
    const browser = createBrowser();
    const credentials = { email: 'new@example.com', password: 'long enough' };
    expect((await browser.post('/sign-up', credentials)).body.data.status).toBe('email_sent');
    expect((await browser.post('/sign-in', credentials)).body.error.code).toBe('EMAIL_NOT_CONFIRMED');

    const { link } = supabase.emails.at(-1)!;
    expect(link).toContain(`${WEB_ORIGIN}/auth/confirm?code=`);
    expect((await browser.post('/link', { flow: 'signup', code: codeFrom(link) })).body.data.status).toBe('signed_in');
    expect((await browser.post('/sign-in', credentials)).status).toBe(200);
    // The code works once.
    expect((await browser.post('/link', { flow: 'signup', code: codeFrom(link) })).status).toBe(400);
  });

  it('does not reveal that an account exists', async () => {
    const { email } = supabase.addUser();
    const browser = createBrowser();
    expect((await browser.post('/sign-up', { email, password: 'long enough' })).body.data.status).toBe('email_sent');
    supabase.failWith({ status: 422, code: 'user_already_exists' });
    expect((await browser.post('/sign-up', { email, password: 'long enough' })).body.data.status).toBe('email_sent');
  });

  it('rejects unusable passwords and emails', async () => {
    const browser = createBrowser();
    for (const body of [
      { email: 'a@example.com', password: 'short' },
      { email: 'a@example.com', password: 'é'.repeat(37) },
      { email: 'not-an-email', password: 'long enough' },
    ]) {
      expect((await browser.post('/sign-up', body)).body.error.code).toBe('VALIDATION_FAILED');
    }
  });
});

describe('without an email provider', () => {
  const env = { EMAIL_ENABLED: 'off', CONTACT_URL: 'mailto:help@example.com', OPERATOR_NAME: 'Studio' } as const;

  it('tells the sign-in pages what they can offer', async () => {
    const options = async (browser: ReturnType<typeof createBrowser>) => (await browser.get('/options')).body.data;
    expect(await options(createBrowser())).toEqual({ emailEnabled: true, contactUrl: null, operatorName: null });
    expect(await options(createBrowser({ env }))).toEqual({
      emailEnabled: false,
      contactUrl: 'mailto:help@example.com',
      operatorName: 'Studio',
    });
  });

  it('refuses what needs emails, and still signs in with a password', async () => {
    const { email, password } = supabase.addUser();
    const browser = createBrowser({ env });
    const sent = supabase.requests.length;
    expect((await browser.post('/sign-up', { email: 'b@example.com', password })).body.error.code).toBe('EMAIL_DISABLED');
    expect((await browser.post('/recover', { email })).body.error.code).toBe('EMAIL_DISABLED');
    expect(supabase.requests).toHaveLength(sent);
    expect((await browser.post('/sign-in', { email, password })).status).toBe(200);
  });
});

describe('Google', () => {
  /** What the browser does at Supabase and Google. Returns where it is sent back to. */
  async function visit(url: string) {
    const reply = await fetch(url, { redirect: 'manual' });
    return new URL(reply.headers.get('location')!);
  }

  it('signs in with a code that only this browser can use', async () => {
    supabase.chooseGoogleAccount('g@example.com');
    const browser = createBrowser();
    const { url } = (await browser.post('/google')).body.data;
    const params = new URL(url).searchParams;
    expect(url.startsWith(`${supabase.url}/auth/v1/authorize?`)).toBe(true);
    expect(Object.fromEntries(params)).toMatchObject({
      provider: 'google',
      redirect_to: `${WEB_ORIGIN}/auth/google`,
      code_challenge_method: 's256',
      prompt: 'select_account',
    });
    const back = await visit(url);
    expect(back.pathname).toBe('/auth/google');
    const link = { flow: 'google', code: codeFrom(back.href) };
    expect((await createBrowser().post('/link', link)).body.error.code).toBe('LINK_OTHER_BROWSER');
    expect((await browser.post('/link', link)).body.data.status).toBe('signed_in');
    expect((await browser.post('/link', link)).status).toBe(400);
  });
});

describe('browser ID', () => {
  const deviceOf = (res: request.Response) =>
    cookiesOf(res).find((cookie) => cookie.startsWith('bid_device='))?.split(/[=;]/)[1];

  it('stays the same for all accounts in one browser, also after signing out', async () => {
    const [first, second] = [supabase.addUser(), supabase.addUser()];
    const browser = createBrowser();
    const id = deviceOf(await browser.post('/sign-in', first));
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(deviceOf(await browser.post('/sign-out'))).toBeUndefined();
    expect(deviceOf(await browser.post('/sign-in', second))).toBe(id);
    expect(deviceOf(await createBrowser().post('/sign-in', first))).not.toBe(id);
  });

  it('replaces one that is not valid', async () => {
    const res = await createBrowser().post('/sign-in', supabase.addUser()).set('Cookie', "bid_device=1'--");
    expect(deviceOf(res)).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('password recovery', () => {
  it('sets a new password through the emailed link', async () => {
    const { email } = supabase.addUser();
    const browser = createBrowser();
    await browser.post('/recover', { email });
    const { link } = supabase.emails.at(-1)!;
    expect(link).toContain(`${WEB_ORIGIN}/auth/reset?code=`);
    await browser.post('/link', { flow: 'recovery', code: codeFrom(link) });
    expect((await browser.post('/password', NEW_PASSWORD)).body.data.status).toBe('password_set');
    expect((await browser.post('/sign-in', { email, ...NEW_PASSWORD })).status).toBe(200);
  });

  it('answers the same for an unknown email', async () => {
    const res = await createBrowser().post('/recover', { email: 'nobody@example.com' });
    expect(res.body).toEqual({ data: { status: 'email_sent' } });
  });

  it('rejects a stolen link opened in another browser', async () => {
    const { email } = supabase.addUser();
    await createBrowser().post('/recover', { email });
    const code = codeFrom(supabase.emails.at(-1)!.link);
    const thief = createBrowser();
    expect((await thief.post('/link', { flow: 'recovery', code })).body.error.code).toBe('LINK_OTHER_BROWSER');
    // Having started a recovery of their own does not help.
    await thief.post('/recover', { email: supabase.addUser().email });
    expect((await thief.post('/link', { flow: 'recovery', code })).body.error.code).toBe('LINK_EXPIRED');
  });
});

describe('sessions', () => {
  const attempt = (token: string, refresh = '') =>
    createBrowser().cookie(`bid_access=${token}; bid_refresh=${refresh}`).send(NEW_PASSWORD);

  it('rejects forged, expired and unsigned tokens', async () => {
    const user = supabase.addUser();
    const { privateKey } = await generateKeyPair('ES256');
    const now = Math.floor(Date.now() / 1000);
    const hs256 = new SignJWT({ email: user.email, role: 'authenticated' })
      .setProtectedHeader({ alg: 'HS256', kid: 'k1' })
      .setSubject(user.id)
      .setIssuer(`${supabase.url}/auth/v1`)
      .setAudience('authenticated')
      .setExpirationTime(now + 60)
      .sign(new Uint8Array(32));
    const payload = (await supabase.sign(user)).split('.')[1];
    const unsigned = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${payload}.`;
    const tokens = [
      await supabase.sign(user, { key: privateKey }),
      await supabase.sign(user, { expiresAt: now - 60 }),
      await supabase.sign(user, { claims: { role: 'anon' } }),
      await hs256,
      unsigned,
      'garbage',
      '',
    ];
    for (const token of tokens) expect((await attempt(token)).body.error?.code, token).toBe('UNAUTHENTICATED');
    // The same request succeeds with a valid token.
    expect((await attempt(await supabase.sign(user))).status).toBe(200);
  });

  it('renews an expired access token', async () => {
    const { email, password } = supabase.addUser();
    const signedIn = await createBrowser().post('/sign-in', { email, password });
    const refresh = cookiesOf(signedIn)
      .find((cookie) => cookie.startsWith('bid_refresh='))!
      .split(/[=;]/)[1]!;
    const res = await attempt('expired', refresh);
    expect(res.status).toBe(200);
    expect(cookiesOf(res).some((cookie) => cookie.startsWith('bid_access=ey'))).toBe(true);
  });

  it('clears a rejected session but keeps it during an outage', async () => {
    const rejected = await attempt('expired', 'revoked');
    expect(rejected.status).toBe(401);
    expect(cookiesOf(rejected).join()).toMatch(/bid_refresh=;/);
    supabase.failWith({ status: 500, code: 'unexpected_failure' });
    const outage = await attempt('expired', 'valid');
    expect(outage.status).toBe(503);
    expect(cookiesOf(outage)).toEqual([]);
  });

  it('reports an outage, not a sign-out, when the signing keys are unreachable', async () => {
    const token = await supabase.sign(supabase.addUser());
    const res = await createBrowser({ env: { SUPABASE_URL: 'http://127.0.0.1:1' } })
      .cookie(`bid_access=${token}`)
      .send(NEW_PASSWORD);
    expect(res.status).toBe(503);
  });

  it('signs out even when Supabase is down', async () => {
    const { email, password } = supabase.addUser();
    const browser = createBrowser();
    await browser.post('/sign-in', { email, password });
    supabase.failWith({ status: 500, code: 'unexpected_failure' });
    expect((await browser.post('/sign-out')).status).toBe(200);
    supabase.failWith(undefined);
    expect((await browser.post('/password', NEW_PASSWORD)).status).toBe(401);
  });
});

describe('rate limiting', () => {
  it('limits by IP address and by email, and always allows sign-out', async () => {
    const blockedPrefix = { current: 'ip:' };
    const authLimiter = {
      limit: async ({ key }: { key: string }) => ({ success: !key.startsWith(blockedPrefix.current) }),
    };
    const browser = createBrowser({ authLimiter });
    const body = { email: 'a@example.com', password: 'wrong' };
    expect((await browser.post('/sign-in', body)).status).toBe(429);
    expect((await browser.post('/sign-out')).status).toBe(200);
    blockedPrefix.current = 'email:';
    expect((await browser.post('/sign-in', body)).body.error.code).toBe('RATE_LIMITED');
  });
});
