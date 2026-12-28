import { z } from 'zod';
import { emailSchema } from './auth.ts';

/** Figures about the whole application. Administrators never see photos or file names. */
export const adminOverviewSchema = z.object({
  users: z.number().int(),
  /** Joined in the last 7 days. */
  newUsers: z.number().int(),
  /** Photos counted this month, over all users. */
  photosThisMonth: z.number().int(),
  openBatches: z.number().int(),
  /** Files that storage still holds. */
  storedFiles: z.number().int(),
  storedBytes: z.number().int(),
});
export type AdminOverview = z.infer<typeof adminOverviewSchema>;

export const adminUserSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  joinedAt: z.iso.datetime({ offset: true }),
  isAdmin: z.boolean(),
  /** Created by an administrator, who can also give it a new password. */
  isManaged: z.boolean(),
  /** Cannot use the application until an administrator allows it again. */
  isSuspended: z.boolean(),
  planId: z.string(),
  /** Last day the user has paid for, as an administrator recorded it. The plan ends after it. Null: no payment, and no end. */
  paidUntil: z.iso.date().nullable(),
  /** This month, including photos being saved. */
  used: z.number().int(),
  maxImagesPerPeriod: z.number().int(),
  openBatches: z.number().int(),
});
export type AdminUser = z.infer<typeof adminUserSchema>;

/** Newest first. `next` is the ID to pass as `before` to get older users, or null at the end. */
export const adminUsersSchema = z.object({ users: z.array(adminUserSchema), next: z.uuid().nullable() });
export type AdminUsers = z.infer<typeof adminUsersSchema>;

export const adminUsersQuerySchema = z.object({
  /** Part of an email address. */
  search: z.string().trim().max(254).default(''),
  before: z.uuid().optional(),
});

export const createUserInputSchema = z.object({ email: emailSchema, planId: z.string().min(1).max(50) });

/** The only time this password can be seen. */
export const newPasswordResultSchema = z.object({ user: adminUserSchema, password: z.string() });
export type NewPasswordResult = z.infer<typeof newPasswordResultSchema>;

export const paymentInputSchema = z.object({ paidUntil: z.iso.date().nullable() });
export const suspendInputSchema = z.object({ suspended: z.boolean() });
export const deletedUserSchema = z.object({ id: z.uuid() });
