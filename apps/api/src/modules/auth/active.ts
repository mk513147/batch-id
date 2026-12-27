import type { Database } from '../../db/client.ts';
import { AppError } from '../../http/errors.ts';
import { unauthenticated } from './supabase-auth.ts';

/** Throws unless the user may use the application. A token stays valid for a while after that has changed. */
function requireStatus(status: string): void {
  if (status === 'suspended') throw new AppError(403, 'ACCOUNT_SUSPENDED', 'Your account is suspended.');
  if (status !== 'active') throw unauthenticated();
}

/** Also creates the account on first use. */
export async function requireActiveUser(db: Database, userId: string, email: string): Promise<void> {
  const { rows } = await db.query<{ status: string }>('SELECT app.ensure_user($1, $2) AS status', [userId, email]);
  requireStatus(rows[0]!.status);
}
