import type { NewPreset, Preset } from '@batch-id/contracts';
import type { Database } from '../../db/client.ts';

const MAX_OWN_PRESETS = 20;

/** Expects crop_presets as p. */
export const PRESET_JSON = `jsonb_build_object(
  'id', p.id, 'name', p.name, 'width', p.width_px, 'height', p.height_px, 'dpi', p.dpi,
  'eyeLine', p.eye_line, 'headHeight', p.head_height, 'own', p.user_id IS NOT NULL)`;

/** The sizes available to everyone, then the user's own. */
export async function listPresets(db: Database, userId: string): Promise<Preset[]> {
  const { rows } = await db.query<{ preset: Preset }>(
    `SELECT ${PRESET_JSON} AS preset FROM app.crop_presets p
     WHERE (user_id IS NULL OR user_id = $1) AND removed_at IS NULL
     ORDER BY user_id NULLS FIRST, created_at, id`,
    [userId],
  );
  return rows.map((row) => row.preset);
}

/** Undefined if the user already has as many as allowed. */
export async function createPreset(db: Database, userId: string, preset: NewPreset): Promise<Preset | undefined> {
  const { rows } = await db.query<{ preset: Preset }>(
    `INSERT INTO app.crop_presets AS p (user_id, name, width_px, height_px, dpi, eye_line, head_height)
     SELECT $1, $2, $3, $4, $5, $6, $7
     WHERE (SELECT count(*) FROM app.crop_presets WHERE user_id = $1 AND removed_at IS NULL) < ${MAX_OWN_PRESETS}
     RETURNING ${PRESET_JSON} AS preset`,
    [userId, preset.name, preset.width, preset.height, preset.dpi, preset.eyeLine, preset.headHeight],
  );
  return rows[0]?.preset;
}

/** Batches that use the size keep it. */
export async function removePreset(db: Database, userId: string, presetId: string): Promise<boolean> {
  const { rowCount } = await db.query(
    'UPDATE app.crop_presets SET removed_at = now() WHERE id = $1 AND user_id = $2 AND removed_at IS NULL',
    [presetId, userId],
  );
  return rowCount === 1;
}
