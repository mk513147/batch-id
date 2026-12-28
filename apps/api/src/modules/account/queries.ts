import type { Account, Plan } from '@batch-id/contracts';
import type { Database } from '../../db/client.ts';
import type { AuthenticatedContext } from '../auth/session.ts';

/** Built as JSON because pg returns plain bigint columns as strings. */
const PLAN_JSON = `jsonb_build_object(
  'id', p.id, 'name', p.name,
  'maxImagesPerBatch', p.max_images_per_batch, 'maxImagesPerPeriod', p.max_images_per_period,
  'maxFileBytes', p.max_file_bytes, 'maxUploadBytes', p.max_upload_bytes,
  'maxUnzippedBytes', p.max_unzipped_bytes, 'retentionDays', p.retention_days,
  'outputFormats', to_jsonb(p.output_formats), 'selfService', p.is_self_service,
  'maxBackgroundsPerPeriod', p.max_backgrounds_per_period, 'fullBackgrounds', p.full_backgrounds,
  'singleBackgrounds', p.single_backgrounds,
  'prices', jsonb_build_object(
    'inr', jsonb_build_object('month', p.inr_per_month, 'year', p.inr_per_year),
    'usd', jsonb_build_object('month', p.usd_per_month, 'year', p.usd_per_year)))`;

export async function listPlans(db: Database): Promise<Plan[]> {
  const { rows } = await db.query<{ plan: Plan }>(
    `SELECT ${PLAN_JSON} AS plan FROM app.plans p WHERE p.is_active ORDER BY p.sort_order`,
  );
  return rows.map((row) => row.plan);
}

export async function getAccount({ db, userId, hasPassword, deviceId }: AuthenticatedContext): Promise<Account> {
  const { rows } = await db.query<Pick<Account, 'email' | 'isAdmin' | 'plan' | 'paidUntil'> & Account['usage']>(
    `SELECT u.email, u.is_admin AS "isAdmin", ${PLAN_JSON} AS plan, u.paid_until::text AS "paidUntil",
       app.current_period()::text AS "periodStart",
       (app.current_period() + interval '1 month')::date::text AS "periodEnd",
       coalesce(r.used, 0) AS used, coalesce(r.reserved, 0) AS reserved,
       app.used_by_others(u.id, $2) AS "usedByOthers",
       app.backgrounds_used(u.id, $2) AS backgrounds
     FROM app.users u
     JOIN app.subscriptions s ON s.user_id = u.id AND s.ended_at IS NULL
     JOIN app.plans p ON p.id = s.plan_id
     LEFT JOIN app.usage_records r ON r.user_id = u.id AND r.period_start = app.current_period()
     WHERE u.id = $1`,
    [userId, deviceId],
  );
  const row = rows[0];
  if (!row) throw new Error('account has no active subscription');
  const { email, isAdmin, plan, paidUntil, ...usage } = row;
  return { email, isAdmin, hasPassword, plan, paidUntil, usage };
}

export async function choosePlan(db: Database, userId: string, planId: string): Promise<boolean> {
  const { rows } = await db.query<{ outcome: string }>("SELECT app.set_plan($1, $2, 'user') AS outcome", [
    userId,
    planId,
  ]);
  return rows[0]?.outcome === 'ok';
}
