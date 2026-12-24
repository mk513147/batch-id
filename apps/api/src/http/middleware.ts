import { randomUUID } from 'node:crypto';
import type { ErrorEnvelope } from '@batch-id/contracts';
import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import type { Logger } from 'pino';
import { AppError } from './errors.ts';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Set by Cloudflare. Undefined in local development and tests. */
export function clientIp(req: Request): string | undefined {
  return req.get('cf-connecting-ip');
}

function requestIdOf(res: Response): string {
  return String(res.locals.requestId);
}

/** Assigns a request ID and logs completion. Query strings are left out: they may carry tokens. */
export function requestContext(logger: Logger): RequestHandler {
  return (req, res, next) => {
    const startedAt = performance.now();
    const { method, path } = req;
    res.locals.requestId = randomUUID();
    res.setHeader('X-Request-Id', requestIdOf(res));
    res.on('close', () => {
      logger.info(
        {
          requestId: requestIdOf(res),
          method,
          path,
          status: res.statusCode,
          completed: res.writableFinished,
          durationMs: Math.round(performance.now() - startedAt),
        },
        'request',
      );
    });
    next();
  };
}

/** CSRF defence: browsers always send Origin on cross-site writes, and it must be our own. */
export function requireTrustedOrigin(webOrigin: string): RequestHandler {
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method) || req.get('origin') === webOrigin) return next();
    next(new AppError(403, 'FORBIDDEN_ORIGIN', 'This request did not come from the application.'));
  };
}

export const notFound: RequestHandler = (_req, _res, next) => {
  next(new AppError(404, 'NOT_FOUND', 'Not found.'));
};

/** Express and its body parser mark client mistakes with a 4xx `status`. */
function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const status = err instanceof Error && 'status' in err ? err.status : undefined;
  if (status === 413) return new AppError(413, 'PAYLOAD_TOO_LARGE', 'The request is too large.', { cause: err });
  if (typeof status === 'number' && status >= 400 && status < 500) {
    return new AppError(status, 'BAD_REQUEST', 'The request could not be understood.', { cause: err });
  }
  return new AppError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.', { cause: err });
}

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err, _req, res, next) => {
    const appError = toAppError(err);
    const requestId = requestIdOf(res);
    if (res.headersSent) {
      // Mostly downloads that the user cancelled. The connection breaks off, so nobody mistakes it for a success.
      logger.warn({ requestId, err: appError.cause ?? appError }, 'response interrupted');
      if (!res.writableEnded) next(err);
      return;
    }
    if (appError.status >= 500) logger.error({ requestId, err: appError.cause ?? appError }, 'request failed');
    const body: ErrorEnvelope = {
      error: { code: appError.code, message: appError.message, requestId, issues: appError.issues },
    };
    res.status(appError.status).json(body);
  };
}
