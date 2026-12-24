import { createServer } from 'node:http';
import { httpServerHandler } from 'cloudflare:node';
import { env as bindings } from 'cloudflare:workers';
import { loadEnv } from './config/env.ts';
import { createLogger } from './config/logger.ts';
import { createDatabase } from './db/client.ts';
import { createApp } from './http/app.ts';

const env = loadEnv(bindings);
// Workers has no stdout file to write to; console output is what Cloudflare collects.
// eslint-disable-next-line no-console
const logger = createLogger(env.LOG_LEVEL, { write: (line) => console.log(line.trimEnd()) });
const app = createApp({
  env,
  logger,
  useDatabase: (work) => createDatabase(bindings.HYPERDRIVE.connectionString)(work),
  authLimiter: bindings.AUTH_LIMITER,
});

const server = createServer(app);
server.listen(8080);
export default httpServerHandler(server);
