import { z } from 'zod';

export const MIN_PASSWORD_LENGTH = 8;
/** Longer passwords would be cut off silently by bcrypt. */
const MAX_PASSWORD_BYTES = 72;

export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address.'));

export const newPasswordSchema = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters.`)
  .refine((value) => new TextEncoder().encode(value).length <= MAX_PASSWORD_BYTES, 'This password is too long.');

/** What the sign-in pages can offer, and who runs the site. */
export const authOptionsSchema = z.object({
  /** Whether emails can be sent, which creating an account by email and resetting a password need. */
  emailEnabled: z.boolean(),
  /** Where to ask for an account: a web page, an email address (mailto:) or a phone number (tel:). */
  contactUrl: z.string().nullable(),
  /** The person or business named in the privacy policy. */
  operatorName: z.string().nullable(),
});
export type AuthOptions = z.infer<typeof authOptionsSchema>;

/** Google's sign-in page, which the browser must open. */
export const googleSignInSchema = z.object({ url: z.url() });

export const signUpInputSchema = z.object({ email: emailSchema, password: newPasswordSchema });
export const signInInputSchema = z.object({ email: emailSchema, password: z.string().min(1).max(200) });
export const recoverInputSchema = z.object({ email: emailSchema });
export const setPasswordInputSchema = z.object({ password: newPasswordSchema });

/** How the browser comes back with a one-time code: from an emailed link, or from signing in with Google. */
export const linkFlowSchema = z.enum(['signup', 'recovery', 'google']);
export type LinkFlow = z.infer<typeof linkFlowSchema>;
export const linkInputSchema = z.object({ flow: linkFlowSchema, code: z.string().min(1).max(200) });

export const authResultSchema = z.object({ status: z.enum(['signed_in', 'signed_out', 'email_sent', 'password_set']) });
export type AuthResult = z.infer<typeof authResultSchema>;
