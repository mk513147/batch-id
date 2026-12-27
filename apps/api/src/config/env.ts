import { z } from 'zod';

const originSchema = z
  .url({ protocol: /^https?$/ })
  .refine((value) => new URL(value).origin === value, 'must be an origin with no path or trailing slash');

const envSchema = z
  .object({
    // Defaults to the strictest setting, so a forgotten variable cannot weaken a deployment.
    APP_ENV: z.enum(['development', 'production']).default('production'),
    LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
    WEB_ORIGIN: originSchema,
    SUPABASE_URL: originSchema,
    // Supabase accepts forwarded client IP addresses only with a secret key.
    SUPABASE_SECRET_KEY: z.string().startsWith('sb_secret_', 'must be a secret key (sb_secret_...)'),
    // Turn on once Supabase can send emails to everyone. Until then, accounts come from Google or an administrator.
    EMAIL_ENABLED: z.enum(['on', 'off']).default('off'),
    // Where people without a Google account can ask for one.
    CONTACT_URL: z
      .string()
      .regex(/^((https:\/\/|mailto:|tel:)\S+)?$/, 'must start with https://, mailto: or tel:')
      .default(''),
    // The person or business that the privacy policy names as responsible.
    OPERATOR_NAME: z.string().trim().max(100).default(''),
  })
  .superRefine((env, context) => {
    if (env.APP_ENV !== 'production') return;
    for (const name of ['WEB_ORIGIN', 'SUPABASE_URL'] as const) {
      if (!env[name].startsWith('https://')) {
        context.addIssue({ code: 'custom', path: [name], message: 'must use https in production' });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

/** Fails fast on bad configuration. The message names variables but never echoes their values. */
export function loadEnv(source: Record<string, unknown>): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`);
  throw new Error(`Invalid environment configuration:\n${problems.join('\n')}`);
}
