import { createRemoteJWKSet, errors, jwtVerify } from 'jose';
import { z } from 'zod';
import { AppError } from '../../http/errors.ts';

export interface Identity {
  userId: string;
  email: string;
  /** Whether the account has a password. Accounts that came from Google have none. */
  hasPassword: boolean;
}

const claimsSchema = z.object({
  sub: z.uuid(),
  email: z.string().min(1),
  role: z.literal('authenticated'),
  // Written by Supabase. Users cannot change it.
  app_metadata: z.object({ providers: z.array(z.string()).default([]) }).default({ providers: [] }),
});

/** Returns the identity in a valid token, or undefined for an invalid or expired one. */
export type VerifyAccessToken = (token: string) => Promise<Identity | undefined>;

/** Checks signatures locally with the project's public keys, so requests do not wait on Supabase. */
export function createTokenVerifier(supabaseUrl: string): VerifyAccessToken {
  const issuer = `${supabaseUrl}/auth/v1`;
  const keys = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));

  return async (token) => {
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer,
        audience: 'authenticated',
        // Public-key algorithms only. A shared-secret token must never be accepted.
        algorithms: ['ES256', 'RS256'],
        requiredClaims: ['exp', 'sub'],
      });
      const claims = claimsSchema.safeParse(payload);
      if (!claims.success) return undefined;
      const { sub, email, app_metadata } = claims.data;
      return { userId: sub, email, hasPassword: app_metadata.providers.includes('email') };
    } catch (cause) {
      const keysUnavailable = cause instanceof errors.JWKSTimeout || cause instanceof errors.JWKSInvalid;
      // jose reports a failed key download as a plain JOSEError or a network error.
      const isTokenProblem = cause instanceof errors.JOSEError && cause.constructor !== errors.JOSEError;
      if (isTokenProblem && !keysUnavailable) return undefined;
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Sign-in is temporarily unavailable.', { cause });
    }
  };
}
