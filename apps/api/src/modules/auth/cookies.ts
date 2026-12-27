import { randomUUID } from 'node:crypto';
import type { LinkFlow } from '@batch-id/contracts';
import type { CookieOptions, Request, Response } from 'express';
import { z } from 'zod';
import type { Tokens } from './supabase-auth.ts';

const DAY_MS = 86_400_000;
const SESSION_DAYS = 30;
/** The longest that browsers allow. */
const DEVICE_DAYS = 400;

export function readCookie(req: Request, name: string): string | undefined {
  for (const part of req.headers.cookie?.split(';') ?? []) {
    const separator = part.indexOf('=');
    if (separator > 0 && part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim();
  }
  return undefined;
}

/**
 * Tokens live in cookies that scripts cannot read. In production the __Host- prefix makes the
 * browser reject copies set by other subdomains or over plain HTTP.
 */
export function createAuthCookies(production: boolean) {
  const prefix = production ? '__Host-' : '';
  const accessName = `${prefix}bid_access`;
  const refreshName = `${prefix}bid_refresh`;
  const deviceName = `${prefix}bid_device`;
  const verifierName = (flow: LinkFlow) => `${prefix}bid_link_${flow}`;
  const base: CookieOptions = { httpOnly: true, secure: production, sameSite: 'strict', path: '/' };

  const deviceId = (req: Request) => z.uuid().safeParse(readCookie(req, deviceName)).data;

  return {
    /**
     * A random ID that tells which accounts were used in this browser, so that they share one free allowance.
     * It stays when the user signs out.
     */
    deviceId,
    /** Gives the browser an ID if it has none, and keeps the one it has from expiring. */
    renewDevice(req: Request, res: Response) {
      res.cookie(deviceName, deviceId(req) ?? randomUUID(), { ...base, maxAge: DEVICE_DAYS * DAY_MS });
    },
    /** Both cookies last as long as the session. The access token inside expires much sooner. */
    setSession(res: Response, tokens: Tokens) {
      res.cookie(accessName, tokens.accessToken, { ...base, maxAge: SESSION_DAYS * DAY_MS });
      res.cookie(refreshName, tokens.refreshToken, { ...base, maxAge: SESSION_DAYS * DAY_MS });
    },
    clearSession(res: Response) {
      res.clearCookie(accessName, base);
      res.clearCookie(refreshName, base);
    },
    accessToken: (req: Request) => readCookie(req, accessName),
    refreshToken: (req: Request) => readCookie(req, refreshName),
    /** Ties the one-time code to the browser that asked for it. */
    setLinkVerifier(res: Response, flow: LinkFlow, verifier: string) {
      res.cookie(verifierName(flow), verifier, { ...base, maxAge: DAY_MS });
    },
    linkVerifier: (req: Request, flow: LinkFlow) => readCookie(req, verifierName(flow)),
    clearLinkVerifier(res: Response, flow: LinkFlow) {
      res.clearCookie(verifierName(flow), base);
    },
  };
}

export type AuthCookies = ReturnType<typeof createAuthCookies>;
