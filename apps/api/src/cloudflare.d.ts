// The parts of the Workers runtime this API uses.
declare module 'cloudflare:workers' {
  export const env: Record<string, unknown> & {
    HYPERDRIVE: { connectionString: string };
    AUTH_LIMITER: { limit(options: { key: string }): Promise<{ success: boolean }> };
  };
}

declare module 'cloudflare:node' {
  import type { Server } from 'node:http';
  export function httpServerHandler(server: Server): { fetch: (...args: unknown[]) => Promise<Response> };
}
