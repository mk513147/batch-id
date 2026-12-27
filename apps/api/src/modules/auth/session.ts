import type { Request, RequestHandler, Response } from 'express';
import type { Database, UseDatabase } from '../../db/client.ts';
import { AppError } from '../../http/errors.ts';
import { clientIp } from '../../http/middleware.ts';
import { requireActiveUser } from './active.ts';
import type { Identity, VerifyAccessToken } from './access-token.ts';
import type { AuthCookies } from './cookies.ts';
import { unauthenticated, type SupabaseAuth } from './supabase-auth.ts';

export interface Session extends Identity {
  accessToken: string;
}

interface SessionDependencies {
  auth: SupabaseAuth;
  cookies: AuthCookies;
  verify: VerifyAccessToken;
}

export type RequireSession = (req: Request, res: Response) => Promise<Session>;

/**
 * Identifies the signed-in user without renewing an expired access token. Uploads use this: their
 * response, and any new cookies in it, can arrive minutes later, when the refresh token has been replaced.
 */
export function createCurrentSessionReader({ cookies, verify }: Omit<SessionDependencies, 'auth'>): RequireSession {
  return async (req) => {
    const accessToken = cookies.accessToken(req);
    const identity = accessToken ? await verify(accessToken) : undefined;
    if (!accessToken || !identity) throw unauthenticated();
    return { ...identity, accessToken };
  };
}

/** Identifies the signed-in user, renewing an expired access token when possible. */
export function createSessionReader({ auth, cookies, verify }: SessionDependencies): RequireSession {
  return async (req, res) => {
    const accessToken = cookies.accessToken(req);
    const identity = accessToken ? await verify(accessToken) : undefined;
    if (accessToken && identity) return { ...identity, accessToken };

    const refreshToken = cookies.refreshToken(req);
    if (!refreshToken) throw unauthenticated();
    try {
      const tokens = await auth.refresh(refreshToken, clientIp(req));
      const renewed = await verify(tokens.accessToken);
      if (!renewed) throw unauthenticated();
      cookies.setSession(res, tokens);
      return { ...renewed, accessToken: tokens.accessToken };
    } catch (error) {
      // Only a rejected session is cleared. An outage must not sign people out.
      if (error instanceof AppError && error.status === 401) cookies.clearSession(res);
      throw error;
    }
  };
}

export interface AuthenticatedContext {
  req: Request;
  db: Database;
  /** Always filter by this ID. Never take a user ID from the request. */
  userId: string;
  hasPassword: boolean;
  /** This browser, or undefined if it does not keep cookies. */
  deviceId: string | undefined;
}

export type Authenticated = (handler: (context: AuthenticatedContext) => Promise<unknown>) => RequestHandler;

/** Wraps a handler that needs a signed-in user. Its return value is sent as `data`. */
export function createAuthenticated(
  requireSession: RequireSession,
  cookies: AuthCookies,
  useDatabase: UseDatabase,
): Authenticated {
  return (handler) => async (req, res) => {
    const { userId, email, hasPassword } = await requireSession(req, res);
    const deviceId = cookies.deviceId(req);
    // Sessions from before this cookie existed have none.
    if (!deviceId) cookies.renewDevice(req, res);
    const data = await useDatabase(async (db) => {
      await requireActiveUser(db, userId, email);
      return handler({ req, db, userId, hasPassword, deviceId });
    });
    res.json({ data });
  };
}
