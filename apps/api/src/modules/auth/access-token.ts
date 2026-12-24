import { createRemoteJWKSet, errors, jwtVerify } from 'jose';
import { z } from 'zod';
import { AppError } from '../../http/errors.ts';

export interface Identity {
  userId: string;
  email: string;
}

const claimsSchema = z.object({ sub: z.uuid(), email: z.string().min(1), role: z.literal('authenticated') });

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
      return claims.success ? { userId: claims.data.sub, email: claims.data.email } : undefined;
    } catch (cause) {
      const keysUnavailable = cause instanceof errors.JWKSTimeout || cause instanceof errors.JWKSInvalid;
      // jose reports a failed key download as a plain JOSEError or a network error.
      const isTokenProblem = cause instanceof errors.JOSEError && cause.constructor !== errors.JOSEError;
      if (isTokenProblem && !keysUnavailable) return undefined;
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Sign-in is temporarily unavailable.', { cause });
    }
  };
}
