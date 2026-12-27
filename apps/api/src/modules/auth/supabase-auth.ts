import { z } from 'zod';
import { AppError } from '../../http/errors.ts';
import { rateLimited } from '../../http/rate-limit.ts';

const TIMEOUT_MS = 10_000;

const tokensSchema = z.object({ access_token: z.string(), refresh_token: z.string() });

export interface Tokens {
  accessToken: string;
  refreshToken: string;
}

interface PkceOptions {
  codeChallenge: string;
  redirectTo: string;
}

/** Supabase error codes the user can act on. Anything else is treated as an outage. */
const KNOWN_ERRORS: Record<string, () => AppError> = {
  invalid_credentials: () => new AppError(401, 'INVALID_CREDENTIALS', 'The email or password is incorrect.'),
  email_not_confirmed: () =>
    new AppError(403, 'EMAIL_NOT_CONFIRMED', 'Confirm your email address first, using the link we sent you.'),
  weak_password: () => new AppError(400, 'WEAK_PASSWORD', 'Choose a stronger password.'),
  same_password: () => new AppError(400, 'SAME_PASSWORD', 'Choose a password different from your current one.'),
  email_exists: accountExists,
  user_already_exists: accountExists,
  email_address_invalid: () => new AppError(400, 'VALIDATION_FAILED', 'This email address cannot be used.'),
  over_request_rate_limit: rateLimited,
  over_email_send_rate_limit: rateLimited,
  ...Object.fromEntries(
    ['otp_expired', 'flow_state_not_found', 'flow_state_expired', 'bad_code_verifier'].map((code) => [code, linkExpired]),
  ),
  ...Object.fromEntries(
    [
      'refresh_token_not_found',
      'refresh_token_already_used',
      'session_not_found',
      'session_expired',
      'bad_jwt',
      'user_not_found',
      'user_banned',
      'reauthentication_needed',
    ].map((code) => [code, unauthenticated]),
  ),
};

export function unauthenticated(): AppError {
  return new AppError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
}
/** Only administrators may see this. Creating an account by email hides it. */
function accountExists(): AppError {
  return new AppError(409, 'ACCOUNT_EXISTS', 'There is already an account with this email address.');
}
function linkExpired(): AppError {
  return new AppError(400, 'LINK_EXPIRED', 'This link has expired or was already used.');
}

/** Carries the Supabase code for callers that treat a specific one differently. */
export class SupabaseAuthError extends Error {
  readonly code: string;
  constructor(status: number, code: string) {
    super(`Supabase Auth returned ${status} ${code}`);
    this.name = 'SupabaseAuthError';
    this.code = code;
  }
}

function errorCodeOf(body: unknown): string {
  const parsed = z.object({ error_code: z.string().optional(), code: z.unknown() }).safeParse(body);
  if (!parsed.success) return 'unknown';
  const { error_code, code } = parsed.data;
  return error_code ?? (typeof code === 'string' ? code : 'unknown');
}

export function supabaseCodeOf(error: unknown): string | undefined {
  return error instanceof AppError && error.cause instanceof SupabaseAuthError ? error.cause.code : undefined;
}

/** Calls Supabase Auth from the server. Passwords and tokens pass through and are never logged. */
export function createSupabaseAuth(baseUrl: string, secretKey: string) {
  async function call(
    path: string,
    clientIp: string | undefined,
    options: { method?: string; body?: unknown; accessToken?: string } = {},
  ): Promise<unknown> {
    const headers: Record<string, string> = {
      apikey: secretKey,
      'Content-Type': 'application/json',
      'User-Agent': 'batch-id-api',
    };
    // Without this, all users would share the rate limits of this server's IP address.
    if (clientIp) headers['Sb-Forwarded-For'] = clientIp;
    if (options.accessToken) headers.Authorization = `Bearer ${options.accessToken}`;

    let response: Response;
    let body: unknown;
    try {
      response = await fetch(`${baseUrl}/auth/v1${path}`, {
        method: options.method ?? 'POST',
        headers,
        body: options.body === undefined ? null : JSON.stringify(options.body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const text = await response.text();
      body = response.headers.get('content-type')?.includes('json') && text ? JSON.parse(text) : undefined;
    } catch (cause) {
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Sign-in is temporarily unavailable.', { cause });
    }
    if (response.ok) return body;

    const cause = new SupabaseAuthError(response.status, errorCodeOf(body));
    const known = response.status === 429 ? rateLimited : KNOWN_ERRORS[cause.code];
    const { status, code, message } =
      known?.() ?? new AppError(503, 'SERVICE_UNAVAILABLE', 'Sign-in is temporarily unavailable.');
    throw new AppError(status, code, message, { cause });
  }

  function toTokens(body: unknown): Tokens {
    const { access_token, refresh_token } = tokensSchema.parse(body);
    return { accessToken: access_token, refreshToken: refresh_token };
  }

  const pkceBody = ({ codeChallenge }: PkceOptions) => ({
    code_challenge: codeChallenge,
    code_challenge_method: 's256',
  });
  const redirectQuery = ({ redirectTo }: PkceOptions) => `?redirect_to=${encodeURIComponent(redirectTo)}`;

  return {
    /** Returns tokens only if the project does not require email confirmation. */
    async signUp(credentials: { email: string; password: string }, pkce: PkceOptions, ip?: string) {
      const body = await call(`/signup${redirectQuery(pkce)}`, ip, { body: { ...credentials, ...pkceBody(pkce) } });
      return tokensSchema.safeParse(body).success ? toTokens(body) : undefined;
    },
    async signIn(credentials: { email: string; password: string }, ip?: string) {
      return toTokens(await call('/token?grant_type=password', ip, { body: credentials }));
    },
    async refresh(refreshToken: string, ip?: string) {
      return toTokens(await call('/token?grant_type=refresh_token', ip, { body: { refresh_token: refreshToken } }));
    },
    async exchangeCode(code: string, codeVerifier: string, ip?: string) {
      const body = { auth_code: code, code_verifier: codeVerifier };
      return toTokens(await call('/token?grant_type=pkce', ip, { body }));
    },
    async sendRecoveryEmail(email: string, pkce: PkceOptions, ip?: string) {
      await call(`/recover${redirectQuery(pkce)}`, ip, { body: { email, ...pkceBody(pkce) } });
    },
    async setPassword(accessToken: string, password: string, ip?: string) {
      await call('/user', ip, { method: 'PUT', accessToken, body: { password } });
    },
    /** Where the browser goes to sign in with Google. Google then returns to Supabase, and Supabase to us. */
    googleUrl(pkce: PkceOptions): string {
      const params = new URLSearchParams({
        provider: 'google',
        redirect_to: pkce.redirectTo,
        ...pkceBody(pkce),
        // Lets people with several Google accounts choose, even if only one is signed in.
        prompt: 'select_account',
      });
      return `${baseUrl}/auth/v1/authorize?${params}`;
    },
    /** Creates an account that needs no confirmation email. Returns its ID. */
    async createUser(credentials: { email: string; password: string }): Promise<string> {
      const body = await call('/admin/users', undefined, { body: { ...credentials, email_confirm: true } });
      return z.object({ id: z.uuid() }).parse(body).id;
    },
    async deleteUser(userId: string) {
      await call(`/admin/users/${userId}`, undefined, { method: 'DELETE' });
    },
    async resetPassword(userId: string, password: string) {
      await call(`/admin/users/${userId}`, undefined, { method: 'PUT', body: { password } });
    },
    async signOut(accessToken: string, ip?: string) {
      await call('/logout?scope=local', ip, { accessToken });
    },
  };
}

export type SupabaseAuth = ReturnType<typeof createSupabaseAuth>;
