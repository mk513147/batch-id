import type { AdminOverview, AdminUser, AdminUsers } from '@batch-id/contracts';
import type { Database } from '../../db/client.ts';

const USERS_PAGE = 20;

export async function isAdmin(db: Database, userId: string): Promise<boolean> {
  const { rowCount } = await db.query('SELECT 1 FROM app.users WHERE id = $1 AND is_admin', [userId]);
  return rowCount === 1;
}

export async function getOverview(db: Database): Promise<AdminOverview> {
  const { rows } = await db.query<{ overview: AdminOverview }>(
    `SELECT jsonb_build_object(
       'users', (SELECT count(*) FROM app.users WHERE deleted_at IS NULL),
       'newUsers', (SELECT count(*) FROM app.users WHERE deleted_at IS NULL AND created_at > now() - interval '7 days'),
       'photosThisMonth', (SELECT coalesce(sum(used), 0) FROM app.usage_records WHERE period_start = app.current_period()),
       'openBatches', (SELECT count(*) FROM app.upload_batches b
                       WHERE status = 'open' AND expires_at > now()
                         AND EXISTS (SELECT 1 FROM app.images WHERE batch_id = b.id)),
       'storedFiles', count(*), 'storedBytes', coalesce(sum(byte_size), 0)) AS overview
     FROM app.stored_objects WHERE deleted_at IS NULL`,
  );
  return rows[0]!.overview;
}

/** Expects users as u, their active subscription as s and its plan as p. */
const USER_JSON = `jsonb_build_object(
  'id', u.id, 'email', u.email, 'joinedAt', u.created_at, 'isAdmin', u.is_admin, 'isManaged', u.is_managed,
  'isSuspended', u.suspended_at IS NOT NULL,
  'planId', p.id, 'paidUntil', u.paid_until, 'maxImagesPerPeriod', p.max_images_per_period,
  'used', coalesce((SELECT r.used + r.reserved FROM app.usage_records r
                    WHERE r.user_id = u.id AND r.period_start = app.current_period()), 0),
  'openBatches', (SELECT count(*) FROM app.upload_batches b
                  WHERE b.user_id = u.id AND b.status = 'open' AND b.expires_at > now()
                    AND EXISTS (SELECT 1 FROM app.images WHERE batch_id = b.id)))`;
const USERS = `(SELECT * FROM app.users WHERE deleted_at IS NULL) u
  JOIN app.subscriptions s ON s.user_id = u.id AND s.ended_at IS NULL
  JOIN app.plans p ON p.id = s.plan_id`;

/** A page of users whose email contains `search`, starting after `before`. */
export async function listUsers(db: Database, search: string, before: string | undefined): Promise<AdminUsers> {
  const { rows } = await db.query<{ user: AdminUser }>(
    // Not LIKE, in which % and _ in an address would have a special meaning.
    `SELECT ${USER_JSON} AS user FROM ${USERS}
     WHERE strpos(lower(u.email), lower($1)) > 0
       AND ($2::uuid IS NULL OR (u.created_at, u.id) < (SELECT created_at, id FROM app.users WHERE id = $2))
     ORDER BY u.created_at DESC, u.id DESC LIMIT ${USERS_PAGE + 1}`,
    [search, before],
  );
  const users = rows.slice(0, USERS_PAGE).map((row) => row.user);
  return { users, next: rows.length > USERS_PAGE ? users.at(-1)!.id : null };
}

export async function getUser(db: Database, userId: string): Promise<AdminUser | undefined> {
  const { rows } = await db.query<{ user: AdminUser }>(`SELECT ${USER_JSON} AS user FROM ${USERS} WHERE u.id = $1`, [userId]);
  return rows[0]?.user;
}

export async function setSuspended(db: Database, userId: string, suspended: boolean): Promise<void> {
  await db.query('UPDATE app.users SET suspended_at = CASE WHEN $2 THEN coalesce(suspended_at, now()) END WHERE id = $1 AND NOT is_admin', [
    userId,
    suspended,
  ]);
}

/** Records until when a user has paid. After that day, cleanup moves them to the default plan. Null: the plan has no end. */
export async function setPaidUntil(db: Database, userId: string, paidUntil: string | null): Promise<void> {
  await db.query('UPDATE app.users SET paid_until = $2::date WHERE id = $1', [userId, paidUntil]);
}

export type DeleteUserOutcome = 'ok' | 'user_not_found' | 'is_admin';

/** Cleanup then deletes the files, and everything else about the user after a day. */
export async function deleteUser(db: Database, userId: string): Promise<DeleteUserOutcome> {
  const { rows } = await db.query<{ outcome: DeleteUserOutcome }>('SELECT app.delete_user($1) AS outcome', [userId]);
  return rows[0]!.outcome;
}

export type SetPlanOutcome = 'ok' | 'user_not_found' | 'plan_not_available';

/** Records an account just created in Supabase, on this plan. */
export async function addManagedUser(
  db: Database,
  user: { id: string; email: string; planId: string },
): Promise<Exclude<SetPlanOutcome, 'user_not_found'>> {
  const { rows } = await db.query('SELECT app.add_managed_user($1, $2, $3) AS outcome', [user.id, user.email, user.planId]);
  return rows[0].outcome;
}

export async function assignPlan(db: Database, userId: string, planId: string): Promise<SetPlanOutcome> {
  const { rows } = await db.query<{ outcome: SetPlanOutcome }>("SELECT app.set_plan($1, $2, 'admin') AS outcome", [userId, planId]);
  return rows[0]!.outcome;
}
