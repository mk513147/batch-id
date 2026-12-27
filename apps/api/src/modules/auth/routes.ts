import { createHash, randomBytes } from 'node:crypto';
import {
  linkInputSchema,
  recoverInputSchema,
  setPasswordInputSchema,
  signInInputSchema,
  signUpInputSchema,
  type AuthOptions,
  type AuthResult,
  type LinkFlow,
} from '@batch-id/contracts';
import { Router, type Request, type Response } from 'express';
import type { Logger } from 'pino';
import { AppError } from '../../http/errors.ts';
import { clientIp } from '../../http/middleware.ts';
import { rateLimited, type RateLimiter } from '../../http/rate-limit.ts';
import { parseInput } from '../../http/validate.ts';
import type { AuthCookies } from './cookies.ts';
import type { RequireSession } from './session.ts';
import { supabaseCodeOf, type SupabaseAuth, type Tokens } from './supabase-auth.ts';

interface AuthRouteDependencies {
  auth: SupabaseAuth;
  cookies: AuthCookies;
  requireSession: RequireSession;
  limiter: RateLimiter;
  logger: Logger;
  webOrigin: string;
  options: AuthOptions;
}

/** Where the browser comes back to. All must be allowed redirect URLs in Supabase. */
const LINK_PATHS: Record<LinkFlow, string> = { signup: '/auth/confirm', recovery: '/auth/reset', google: '/auth/google' };

const hash = (value: string) => createHash('sha256').update(value).digest('base64url');

export function authRoutes(deps: AuthRouteDependencies): Router {
  const { auth, cookies, requireSession, limiter, logger, webOrigin, options } = deps;
  const router = Router();

  const send = (res: Response, status: AuthResult['status']) => {
    const data: AuthResult = { status };
    res.json({ data });
  };

  async function enforceLimit(key: string) {
    if (!(await limiter.limit({ key })).success) throw rateLimited();
  }
  /** Slows down password guessing against one account from many addresses. */
  const enforceEmailLimit = (email: string) => enforceLimit(`email:${hash(email)}`);

  function requireEmail() {
    if (!options.emailEnabled) throw new AppError(403, 'EMAIL_DISABLED', 'This is not possible by email yet.');
  }
  function signedIn(req: Request, res: Response, tokens: Tokens) {
    cookies.setSession(res, tokens);
    cookies.renewDevice(req, res);
    send(res, 'signed_in');
  }

  function startLinkFlow(res: Response, flow: LinkFlow) {
    const verifier = randomBytes(32).toString('base64url');
    cookies.setLinkVerifier(res, flow, verifier);
    return { codeChallenge: hash(verifier), redirectTo: `${webOrigin}${LINK_PATHS[flow]}` };
  }

  /** Swallows errors that would reveal whether an address has an account. */
  function hideAccountState(error: unknown, hidden: string[]) {
    const code = supabaseCodeOf(error);
    if (!code || !hidden.includes(code)) throw error;
    logger.warn({ code }, 'auth email not sent');
  }

  router.get('/options', (_req, res) => {
    res.json({ data: options });
  });

  router.post('/sign-out', async (req: Request, res: Response) => {
    const accessToken = cookies.accessToken(req);
    cookies.clearSession(res);
    if (accessToken) {
      try {
        await auth.signOut(accessToken, clientIp(req));
      } catch (error) {
        // This browser is signed out either way. An expired token has nothing left to revoke.
        if (!(error instanceof AppError && error.status === 401)) logger.warn({ err: error }, 'session not revoked');
      }
    }
    send(res, 'signed_out');
  });

  router.use(async (req, _res, next) => {
    await enforceLimit(`ip:${clientIp(req) ?? 'unknown'}`);
    next();
  });

  router.post('/google', (_req, res) => {
    res.json({ data: { url: auth.googleUrl(startLinkFlow(res, 'google')) } });
  });

  router.post('/sign-up', async (req, res) => {
    requireEmail();
    const input = parseInput(signUpInputSchema, req.body);
    await enforceEmailLimit(input.email);
    try {
      const tokens = await auth.signUp(input, startLinkFlow(res, 'signup'), clientIp(req));
      if (tokens) return signedIn(req, res, tokens);
    } catch (error) {
      hideAccountState(error, ['user_already_exists', 'email_exists', 'over_email_send_rate_limit']);
    }
    send(res, 'email_sent');
  });

  router.post('/sign-in', async (req, res) => {
    const input = parseInput(signInInputSchema, req.body);
    await enforceEmailLimit(input.email);
    signedIn(req, res, await auth.signIn(input, clientIp(req)));
  });

  router.post('/recover', async (req, res) => {
    requireEmail();
    const { email } = parseInput(recoverInputSchema, req.body);
    await enforceEmailLimit(email);
    try {
      await auth.sendRecoveryEmail(email, startLinkFlow(res, 'recovery'), clientIp(req));
    } catch (error) {
      hideAccountState(error, ['user_not_found', 'over_email_send_rate_limit']);
    }
    send(res, 'email_sent');
  });

  /** Exchanges the one-time code from an emailed link or from Google for a session. */
  router.post('/link', async (req, res) => {
    const { flow, code } = parseInput(linkInputSchema, req.body);
    const verifier = cookies.linkVerifier(req, flow);
    if (!verifier) {
      throw new AppError(400, 'LINK_OTHER_BROWSER', 'Open this link in the browser where you requested it.');
    }
    const tokens = await auth.exchangeCode(code, verifier, clientIp(req));
    cookies.clearLinkVerifier(res, flow);
    signedIn(req, res, tokens);
  });

  router.post('/password', async (req, res) => {
    const { password } = parseInput(setPasswordInputSchema, req.body);
    const { accessToken } = await requireSession(req, res);
    await auth.setPassword(accessToken, password, clientIp(req));
    send(res, 'password_set');
  });

  return router;
}
