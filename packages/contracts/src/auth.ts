import { z } from 'zod';

export const MIN_PASSWORD_LENGTH = 8;
/** Longer passwords would be cut off silently by bcrypt. */
const MAX_PASSWORD_BYTES = 72;

const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address.'));

export const newPasswordSchema = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters.`)
  .refine((value) => new TextEncoder().encode(value).length <= MAX_PASSWORD_BYTES, 'This password is too long.');

export const signUpInputSchema = z.object({ email: emailSchema, password: newPasswordSchema });
export const signInInputSchema = z.object({ email: emailSchema, password: z.string().min(1).max(200) });
export const recoverInputSchema = z.object({ email: emailSchema });
export const setPasswordInputSchema = z.object({ password: newPasswordSchema });

/** Which email a link came from. */
export const linkFlowSchema = z.enum(['signup', 'recovery']);
export type LinkFlow = z.infer<typeof linkFlowSchema>;
export const linkInputSchema = z.object({ flow: linkFlowSchema, code: z.string().min(1).max(200) });

export const authResultSchema = z.object({ status: z.enum(['signed_in', 'signed_out', 'email_sent', 'password_set']) });
export type AuthResult = z.infer<typeof authResultSchema>;
