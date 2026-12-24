import type { Response } from 'express';

/**
 * Finishes a response with a body of known size, written by `write`. How the bytes travel depends on the
 * runtime: on Workers they must not pass through JavaScript, which would exceed the CPU time allowed.
 */
export type SendBody = (
  res: Response,
  size: number,
  write: (out: WritableStream<Uint8Array>) => Promise<void>,
) => Promise<void>;
