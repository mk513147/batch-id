import { createHash, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from 'jose';

const SECRET_KEY = 'sb_secret_test';

interface User {
  id: string;
  email: string;
  password: string;
  confirmed: boolean;
  /** Ways to sign in: email, google or both. */
  providers: string[];
}

interface FakeRequest {
  path: string;
  headers: IncomingMessage['headers'];
}

/**
 * A stand-in for Supabase Auth, written from its public API reference. It proves how this
 * application behaves, not how Supabase behaves.
 */
export async function startFakeSupabase(port = 0) {
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  const users: User[] = [];
  const refreshTokens = new Map<string, User>();
  const codes = new Map<string, { user: User; challenge: string }>();
  const requests: FakeRequest[] = [];
  /** Links as they would arrive by email, already followed to the redirect. */
  const emails: { to: string; link: string }[] = [];
  let url = '';
  let failure: { status: number; code: string } | undefined;

  async function sign(user: Pick<User, 'id' | 'email'> & Partial<User>, options: { expiresAt?: number; key?: CryptoKey; claims?: object } = {}) {
    return new SignJWT({
      email: user.email,
      role: 'authenticated',
      app_metadata: { providers: user.providers ?? ['email'] },
      ...options.claims,
    })
      .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
      .setSubject(user.id)
      .setIssuer(`${url}/auth/v1`)
      .setAudience('authenticated')
      .setExpirationTime(options.expiresAt ?? Math.floor(Date.now() / 1000) + 3600)
      .sign(options.key ?? privateKey);
  }

  async function session(user: User) {
    const refreshToken = randomUUID();
    refreshTokens.set(refreshToken, user);
    return { access_token: await sign(user), refresh_token: refreshToken, token_type: 'bearer', expires_in: 3600 };
  }

  function linkWithCode(user: User, challenge: string, redirectTo: string) {
    const code = randomUUID();
    codes.set(code, { user, challenge });
    return `${redirectTo}?code=${code}`;
  }
  function sendLink(user: User, challenge: string, redirectTo: string) {
    emails.push({ to: user.email, link: linkWithCode(user, challenge, redirectTo) });
  }

  /** The email address of the Google account that people choose, or undefined if they cancel. */
  let googleAccount: string | undefined;
  function returnFromGoogle(params: URLSearchParams) {
    const redirectTo = params.get('redirect_to')!;
    if (!googleAccount) return `${redirectTo}?error=access_denied`;
    let user = users.find((candidate) => candidate.email === googleAccount);
    if (!user) {
      user = { id: randomUUID(), email: googleAccount, password: randomUUID(), confirmed: true, providers: [] };
      users.push(user);
    }
    if (!user.providers.includes('google')) user.providers.push('google');
    return linkWithCode(user, params.get('code_challenge')!, redirectTo);
  }

  const reject = (status: number, code: string) => ({ status, body: { code: status, error_code: code, msg: code } });

  async function handle(req: IncomingMessage, body: Record<string, string>) {
    const { pathname, searchParams } = new URL(req.url ?? '', url);
    if (pathname === '/auth/v1/.well-known/jwks.json') {
      return { status: 200, body: { keys: [{ ...(await exportJWK(publicKey)), kid: 'k1', alg: 'ES256', use: 'sig' }] } };
    }
    requests.push({ path: pathname, headers: req.headers });
    if (failure) return reject(failure.status, failure.code);
    const existing = users.find((user) => user.email === body.email);
    const redirectTo = searchParams.get('redirect_to') ?? '';
    const managedId = /^\/auth\/v1\/admin\/users\/(.+)$/.exec(pathname)?.[1];
    if (managedId) {
      if (req.headers.apikey !== SECRET_KEY) return reject(403, 'not_admin');
      const index = users.findIndex((user) => user.id === managedId);
      if (index < 0) return reject(404, 'user_not_found');
      if (req.method === 'DELETE') users.splice(index, 1);
      else users[index]!.password = body.password!;
      return { status: 200, body: { id: managedId } };
    }

    switch (`${req.method} ${pathname}`) {
      case 'GET /auth/v1/authorize':
        return { status: 302, location: returnFromGoogle(searchParams), body: undefined };
      case 'POST /auth/v1/admin/users': {
        if (req.headers.apikey !== SECRET_KEY) return reject(403, 'not_admin');
        if (existing) return reject(422, 'email_exists');
        const user = { id: randomUUID(), email: body.email!, password: body.password!, confirmed: true, providers: ['email'] };
        users.push(user);
        return { status: 200, body: { id: user.id, email: user.email } };
      }
      case 'POST /auth/v1/signup': {
        if (existing?.confirmed) return { status: 200, body: { id: randomUUID(), email: body.email } };
        const user = existing ?? { id: randomUUID(), email: body.email!, password: body.password!, confirmed: false, providers: ['email'] };
        if (!existing) users.push(user);
        sendLink(user, body.code_challenge!, redirectTo);
        return { status: 200, body: { id: user.id, email: user.email } };
      }
      case 'POST /auth/v1/recover':
        if (existing) sendLink(existing, body.code_challenge!, redirectTo);
        return { status: 200, body: {} };
      case 'POST /auth/v1/token':
        switch (searchParams.get('grant_type')) {
          case 'password':
            if (existing?.password !== body.password) return reject(400, 'invalid_credentials');
            if (!existing?.confirmed) return reject(400, 'email_not_confirmed');
            return { status: 200, body: await session(existing) };
          case 'refresh_token': {
            const user = refreshTokens.get(body.refresh_token!);
            refreshTokens.delete(body.refresh_token!);
            return user ? { status: 200, body: await session(user) } : reject(400, 'refresh_token_not_found');
          }
          case 'pkce': {
            const entry = codes.get(body.auth_code!);
            if (!entry) return reject(404, 'flow_state_not_found');
            const challenge = createHash('sha256').update(body.code_verifier!).digest('base64url');
            if (challenge !== entry.challenge) return reject(400, 'bad_code_verifier');
            codes.delete(body.auth_code!);
            entry.user.confirmed = true;
            return { status: 200, body: await session(entry.user) };
          }
        }
        break;
      case 'PUT /auth/v1/user': {
        const claims = JSON.parse(Buffer.from(req.headers.authorization!.split('.')[1]!, 'base64url').toString());
        const user = users.find((candidate) => candidate.id === claims.sub);
        if (!user) return reject(403, 'user_not_found');
        if (user.password === body.password) return reject(422, 'same_password');
        user.password = body.password!;
        return { status: 200, body: { id: user.id } };
      }
      case 'POST /auth/v1/logout':
        return { status: 204, body: undefined };
    }
    return reject(404, 'not_found');
  }

  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const { status, body, ...reply } = await handle(req, raw ? JSON.parse(raw) : {});
    const location = 'location' in reply ? { Location: reply.location } : {};
    res.writeHead(status, { 'Content-Type': 'application/json', ...location }).end(body && JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    url,
    requests,
    emails,
    users,
    chooseGoogleAccount(email: string | undefined) {
      googleAccount = email;
    },
    addUser(overrides: Partial<User> = {}): User {
      const id = randomUUID();
      const user = { id, email: `${id}@example.com`, password: 'correct horse', confirmed: true, providers: ['email'], ...overrides };
      users.push(user);
      return user;
    },
    sign,
    /** Makes every call except the key download fail. */
    failWith(next: typeof failure) {
      failure = next;
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
