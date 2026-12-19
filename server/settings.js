import { z } from 'zod';
import { config } from './config.js';
import { all, get, run } from './db.js';
import { getProvider } from './providers.js';
import { decryptSecret, encryptSecret, normalizeApiKey, randomId } from './security.js';

const THEMES = ['dark', 'light', 'system'];

/* ------------------------------ General site ----------------------------- */

export const settingsSchema = z.object({
  systemPrompt: z.string().max(12000),
  siteName: z.string().trim().min(1).max(60),
  defaultTheme: z.enum(THEMES),
  temperature: z.coerce.number().min(0).max(2),
  maxTokens: z.coerce.number().int().min(128).max(32000)
});

export async function ensureSettings() {
  const existing = await get('SELECT id FROM settings WHERE id = ?', ['global']);
  if (existing) return;

  const provider = getProvider('openai');
  await run(
    `INSERT INTO settings
      (id, provider_id, model, base_url, api_key_enc, system_prompt, site_name, default_theme, temperature, max_tokens, active_provider_id, active_image_provider_id, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      'global',
      provider.id,
      provider.models[0] || 'gpt-4o-mini',
      provider.baseUrl,
      '',
      config.defaultSystemPrompt,
      config.siteName,
      'dark',
      0.7,
      2048,
      null,
      null,
      new Date().toISOString()
    ]
  );
}

export async function getSettings() {
  const row = await get('SELECT * FROM settings WHERE id = ?', ['global']);
  return row || null;
}

/* ---------------------------- Provider records --------------------------- */

const providerSchema = z.object({
  id: z.string().max(80).optional(),
  kind: z.enum(['text', 'image']).default('text'),
  label: z.string().trim().min(1).max(80),
  catalogId: z.string().trim().max(80).optional().default('custom'),
  api: z.string().trim().max(40).optional().default(''),
  baseUrl: z.string().trim().max(600).optional().default(''),
  apiKey: z.string().max(3000).optional(),
  clearApiKey: z.boolean().optional().default(false),
  models: z.array(z.string().trim().min(1).max(200)).min(1).max(50),
  defaultModel: z.string().trim().max(200).optional().default(''),
  enabled: z.boolean().optional().default(true),
  makeActive: z.boolean().optional().default(false)
});

const IMAGE_APIS = new Set(['images', 'pollinations']);

function parseModels(value) {
  try {
    const parsed = JSON.parse(value || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((model) => String(model || '').trim())
      .filter(Boolean)
      .slice(0, 50);
  } catch {
    return [];
  }
}

/** Safe shape for the admin UI and public settings — never includes the key. */
export function publicApiProvider(row) {
  if (!row) return null;
  const models = parseModels(row.models);
  const catalog = row.kind === 'text' ? getProvider(row.catalog_id) : null;
  const key = row.api_key_enc ? normalizeApiKey(decryptSecret(row.api_key_enc)) : '';
  return {
    id: row.id,
    kind: row.kind,
    label: row.label,
    catalogId: row.catalog_id,
    providerName: catalog?.name || row.label,
    api: row.api,
    baseUrl: row.base_url,
    models,
    defaultModel: row.default_model || models[0] || '',
    enabled: Boolean(Number(row.enabled)),
    hasApiKey: Boolean(key),
    hasStoredKey: Boolean(row.api_key_enc),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export async function listApiProviders(kind) {
  const rows = await all(
    'SELECT * FROM api_providers WHERE kind = ? ORDER BY created_at ASC',
    [kind]
  );
  return rows.map(publicApiProvider);
}

export async function listEnabledProviderRows(kind) {
  return all(
    'SELECT * FROM api_providers WHERE kind = ? AND enabled = 1 ORDER BY updated_at DESC',
    [kind]
  );
}

/** Decrypt a provider row's stored key without another database read. */
export function rowApiKey(row) {
  return row?.api_key_enc ? normalizeApiKey(decryptSecret(row.api_key_enc)) : '';
}

export async function getApiProviderRow(id) {
  return get('SELECT * FROM api_providers WHERE id = ?', [id]);
}

export async function getActiveProviderRow(kind) {
  const settings = await getSettings();
  const column = kind === 'image' ? 'active_image_provider_id' : 'active_provider_id';
  const pinned = settings?.[column] ? String(settings[column]) : '';

  if (pinned) {
    const row = await get(
      'SELECT * FROM api_providers WHERE id = ? AND kind = ? AND enabled = 1',
      [pinned, kind]
    );
    if (row) return row;
  }

  return get(
    'SELECT * FROM api_providers WHERE kind = ? AND enabled = 1 ORDER BY created_at ASC LIMIT 1',
    [kind]
  );
}

export async function getActiveProvider(kind) {
  return publicApiProvider(await getActiveProviderRow(kind));
}

export async function getProviderApiKey(id) {
  const row = await getApiProviderRow(id);
  return rowApiKey(row);
}

/** Key saved by the old single-provider settings panel, if it still reads. */
export async function getLegacyApiKey() {
  const settings = await getSettings();
  return settings?.api_key_enc ? normalizeApiKey(decryptSecret(settings.api_key_enc)) : '';
}

/** Backwards-compatible helper used by older code paths. */
export async function getDecryptedApiKey() {
  const row = await getActiveProviderRow('text');
  const activeKey = rowApiKey(row);
  if (activeKey) return activeKey;
  return getLegacyApiKey();
}

export function providerForSettings(settings) {
  return getProvider(settings?.provider_id || 'openai');
}

/**
 * Seed one text connection from the legacy single-provider settings, so an
 * upgrade never leaves chat without a provider.
 */
export async function ensureProviders() {
  const existing = await get(
    "SELECT COUNT(*) AS count FROM api_providers WHERE kind = 'text'"
  );
  if (Number(existing?.count || 0) > 0) return;

  const settings = await getSettings();
  if (!settings) return;

  const catalog = getProvider(settings.provider_id || 'openai');
  const id = randomId();
  const model = String(settings.model || catalog.models[0] || 'gpt-4o-mini').trim();
  await run(
    `INSERT INTO api_providers
      (id, kind, label, catalog_id, api, base_url, api_key_enc, models, default_model, enabled, created_at, updated_at)
     VALUES (?, 'text', ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    [
      id,
      catalog.name,
      catalog.id,
      catalog.api || 'openai',
      settings.base_url || catalog.baseUrl || '',
      settings.api_key_enc || '',
      JSON.stringify([model]),
      model,
      new Date().toISOString(),
      new Date().toISOString()
    ]
  );

  await run(
    'UPDATE settings SET active_provider_id = ?, updated_at = ? WHERE id = ?',
    [id, new Date().toISOString(), 'global']
  );
}

export async function saveApiProvider(input) {
  const parsed = providerSchema.parse(input);
  const existing = parsed.id ? await getApiProviderRow(parsed.id) : null;
  if (parsed.id && !existing) throw new Error('That connection no longer exists.');

  const kind = parsed.kind;
  const catalog = kind === 'text' ? getProvider(parsed.catalogId) : null;

  let api;
  if (kind === 'text') {
    api = catalog?.api || 'openai';
  } else {
    api = IMAGE_APIS.has(parsed.api) ? parsed.api : 'images';
  }

  let baseUrl = parsed.baseUrl.trim();
  if (!baseUrl && kind === 'text') baseUrl = catalog?.baseUrl || '';
  if (!baseUrl && kind === 'image' && api === 'pollinations') {
    baseUrl = 'https://image.pollinations.ai';
  }

  const models = parsed.models.map((model) => model.trim()).filter(Boolean);
  const defaultModel =
    (parsed.defaultModel || '').trim() ||
    (models.includes(existing?.default_model || '') ? existing.default_model : '') ||
    models[0] ||
    '';

  let apiKeyEnc = existing?.api_key_enc || '';
  if (parsed.clearApiKey) {
    apiKeyEnc = '';
  } else if (typeof parsed.apiKey === 'string' && parsed.apiKey.trim()) {
    apiKeyEnc = encryptSecret(normalizeApiKey(parsed.apiKey));
  }

  const now = new Date().toISOString();
  let id = existing?.id;

  if (existing) {
    await run(
      `UPDATE api_providers SET
        label = ?, catalog_id = ?, api = ?, base_url = ?, api_key_enc = ?,
        models = ?, default_model = ?, enabled = ?, updated_at = ?
       WHERE id = ?`,
      [
        parsed.label,
        kind === 'text' ? catalog.id : parsed.catalogId || 'custom',
        api,
        baseUrl,
        apiKeyEnc,
        JSON.stringify(models),
        defaultModel,
        parsed.enabled ? 1 : 0,
        now,
        id
      ]
    );
  } else {
    id = randomId();
    await run(
      `INSERT INTO api_providers
        (id, kind, label, catalog_id, api, base_url, api_key_enc, models, default_model, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        kind,
        parsed.label,
        kind === 'text' ? catalog.id : parsed.catalogId || 'custom',
        api,
        baseUrl,
        apiKeyEnc,
        JSON.stringify(models),
        defaultModel,
        parsed.enabled ? 1 : 0,
        now,
        now
      ]
    );
  }

  const settings = await getSettings();
  const activeColumn = kind === 'image' ? 'active_image_provider_id' : 'active_provider_id';
  const activeId = settings?.[activeColumn] ? String(settings[activeColumn]) : '';

  // A newly added connection becomes active automatically when there is no
  // usable active one. This prevents a stale, keyless connection from keeping
  // chat pointed at a provider that cannot answer.
  const newKey = apiKeyEnc ? decryptSecret(apiKeyEnc) : '';
  const newCatalog = kind === 'text' ? getProvider(parsed.catalogId) : null;
  const newUsable =
    kind === 'image'
      ? api === 'pollinations' || Boolean(newKey)
      : Boolean(newKey) || newCatalog?.group === 'local';

  const activeRow = activeId ? await getApiProviderRow(activeId) : null;
  const activeKey = rowApiKey(activeRow);
  const activeCatalog = activeRow?.kind === 'text' ? getProvider(activeRow.catalog_id) : null;
  const activeUsable = activeRow
    ? activeRow.kind === 'image'
      ? activeRow.api === 'pollinations' || Boolean(activeKey)
      : activeCatalog?.group === 'local' || Boolean(activeKey)
    : false;

  const shouldActivate =
    parsed.enabled &&
    newUsable &&
    (parsed.makeActive || !activeId || !activeRow || !activeUsable);

  if (shouldActivate) {
    await run(
      `UPDATE settings SET ${activeColumn} = ?, updated_at = ? WHERE id = ?`,
      [id, now, 'global']
    );
  } else if (activeId === id && (!parsed.enabled || !newUsable)) {
    await run(
      `UPDATE settings SET ${activeColumn} = NULL, updated_at = ? WHERE id = ?`,
      [now, 'global']
    );
  }

  // An edited key or model gets a fresh two uses before it rotates out.
  await run('DELETE FROM provider_rotation WHERE provider_id = ?', [id]);

  return publicApiProvider(await getApiProviderRow(id));
}

export async function setActiveApiProvider(kind, id) {
  const row = await get('SELECT id FROM api_providers WHERE id = ? AND kind = ? AND enabled = 1', [
    id,
    kind
  ]);
  if (!row) return false;
  const column = kind === 'image' ? 'active_image_provider_id' : 'active_provider_id';
  await run(`UPDATE settings SET ${column} = ?, updated_at = ? WHERE id = ?`, [
    id,
    new Date().toISOString(),
    'global'
  ]);
  // Choosing a connection by hand starts its rotation turn from zero.
  await run('DELETE FROM provider_rotation WHERE provider_id = ?', [id]);
  return true;
}

/**
 * Remember which connection and model actually answered. Called after chat
 * failover so the next message starts from a working provider instead of a
 * broken one.
 */
export async function rememberWorkingProvider(id, model) {
  if (!id) return;
  const now = new Date().toISOString();
  const clean = String(model || '').trim();
  if (clean) {
    await run('UPDATE api_providers SET default_model = ?, updated_at = ? WHERE id = ?', [
      clean,
      now,
      id
    ]);
  }
  await run('UPDATE settings SET active_provider_id = ?, updated_at = ? WHERE id = ?', [
    id,
    now,
    'global'
  ]);
}

export async function deleteApiProvider(id) {
  const row = await getApiProviderRow(id);
  if (!row) return false;

  const settings = await getSettings();
  const column = row.kind === 'image' ? 'active_image_provider_id' : 'active_provider_id';
  if (String(settings?.[column] || '') === id) {
    await run(`UPDATE settings SET ${column} = NULL, updated_at = ? WHERE id = ?`, [
      new Date().toISOString(),
      'global'
    ]);
  }
  await run('DELETE FROM provider_rotation WHERE provider_id = ?', [id]);
  await run('DELETE FROM api_providers WHERE id = ?', [id]);
  return true;
}

/* ------------------------------- Public view ----------------------------- */

export async function getPublicSettings() {
  const settings = await getSettings();
  const active = await getActiveProvider('text');
  const catalog = active ? getProvider(active.catalogId) : null;

  return {
    siteName: settings?.site_name || config.siteName,
    providerId: active?.catalogId || settings?.provider_id || 'openai',
    providerName: catalog?.name || active?.label || 'OpenAI',
    connectionLabel: active?.label || '',
    model: active?.defaultModel || settings?.model || 'gpt-4o-mini',
    models: active?.models || [],
    defaultTheme: settings?.default_theme || 'dark',
    hasApiKey: active ? active.hasApiKey : Boolean(settings?.api_key_enc)
  };
}

/* ------------------------------ General save ----------------------------- */

export async function saveSettings(input) {
  const parsed = settingsSchema.parse(input);
  const updatedAt = new Date().toISOString();

  await run(
    `UPDATE settings SET
      system_prompt = ?,
      site_name = ?,
      default_theme = ?,
      temperature = ?,
      max_tokens = ?,
      updated_at = ?
     WHERE id = ?`,
    [
      parsed.systemPrompt,
      parsed.siteName,
      parsed.defaultTheme,
      parsed.temperature,
      parsed.maxTokens,
      updatedAt,
      'global'
    ]
  );

  return getPublicSettings();
}
