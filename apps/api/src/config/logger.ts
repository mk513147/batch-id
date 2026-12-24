import { pino, type DestinationStream, type Logger } from 'pino';

/**
 * Only these error fields are logged. Database errors also carry `detail` and `where`,
 * which can contain row values such as email addresses.
 */
function serializeError(value: unknown) {
  if (!(value instanceof Error)) return { type: typeof value };
  const code = 'code' in value && typeof value.code === 'string' ? value.code : undefined;
  return { type: value.name, message: value.message, code, stack: value.stack };
}

export function createLogger(level: string, destination?: DestinationStream): Logger {
  const options = {
    level,
    base: { service: 'api' },
    timestamp: pino.stdTimeFunctions.isoTime,
    serializers: { err: serializeError },
  };
  return destination ? pino(options, destination) : pino(options);
}
