import { all, get, run } from './db.js';
import { rememberWorkingProvider, rowApiKey } from './settings.js';
import { getProvider } from './providers.js';

/**
 * Automatic key rotation.
 *
 * Every text connection answers at most PROVIDER_ROTATE_AFTER chat requests
 * before the active connection advances to the next enabled one (2 by default).
 * That keeps a free-tier key from being hammered and means nobody has to press
 * "Use" after a key runs out. Set PROVIDER_ROTATE_AFTER=0 to switch it off.
 */
const DEFAULT_ROTATE_AFTER = 2;

export function rotationThreshold() {
  const raw = Number(process.env.PROVIDER_ROTATE_AFTER ?? DEFAULT_ROTATE_AFTER);
  if (!Number.isFinite(raw)) return DEFAULT_ROTATE_AFTER;
  return Math.max(0, Math.min(1000, Math.floor(raw)));
}

export async function getProviderUses(id) {
  if (!id) return 0;
  const row = await get('SELECT uses FROM provider_rotation WHERE provider_id = ?', [id]);
  return Number(row?.uses || 0);
}

export async function getProviderUsesMap(ids) {
  const map = {};
  for (const id of ids || []) {
    if (id) map[id] = await getProviderUses(id);
  }
  return map;
}

/** Count one successful answer from this connection and return the new total. */
export async function recordProviderUse(id) {
  if (!id) return 0;
  const now = new Date().toISOString();
  const row = await get('SELECT uses FROM provider_rotation WHERE provider_id = ?', [id]);
  if (row) {
    await run(
      'UPDATE provider_rotation SET uses = uses + 1, updated_at = ? WHERE provider_id = ?',
      [now, id]
    );
    return Number(row.uses || 0) + 1;
  }
  await run('INSERT INTO provider_rotation (provider_id, uses, updated_at) VALUES (?, 1, ?)', [
    id,
    now
  ]);
  return 1;
}

export async function resetProviderUse(id) {
  if (!id) return;
  await run('DELETE FROM provider_rotation WHERE provider_id = ?', [id]);
}

/** Enabled connections that can actually answer, in a stable rotation order. */
async function usableProviders(kind) {
  const rows = await all(
    'SELECT * FROM api_providers WHERE kind = ? AND enabled = 1 ORDER BY created_at ASC, id ASC',
    [kind]
  );
  return rows.filter((row) => {
    const provider = getProvider(row.catalog_id || 'openai');
    return Boolean(rowApiKey(row)) || provider?.group === 'local';
  });
}

/**
 * Advance the active connection after its turn is used up. Returns the new
 * active row, or null when there is only one usable connection (nothing to
 * rotate to) or rotation is disabled.
 */
export async function rotateActiveProvider(kind, usedId) {
  if (rotationThreshold() <= 0) return null;
  const rows = await usableProviders(kind);
  if (rows.length < 2) {
    // Nothing to rotate to yet. Start this connection's turn fresh instead of
    // letting the counter climb past the threshold.
    await resetProviderUse(usedId);
    return null;
  }

  const index = rows.findIndex((row) => row.id === usedId);
  if (index < 0) return null;

  const next = rows[(index + 1) % rows.length];
  if (!next || next.id === usedId) return null;

  await rememberWorkingProvider(next.id, next.default_model);
  await resetProviderUse(usedId);
  await resetProviderUse(next.id);
  return next;
}
