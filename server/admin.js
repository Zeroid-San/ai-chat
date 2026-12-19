import { z } from 'zod';
import { get } from './db.js';
import { getProvider } from './providers.js';
import {
  deleteApiProvider,
  getActiveProvider,
  getActiveProviderRow,
  getApiProviderRow,
  getProviderApiKey,
  getSettings,
  listApiProviders,
  publicApiProvider,
  saveApiProvider,
  saveSettings,
  setActiveApiProvider
} from './settings.js';
import { generateImage, testProvider } from './ai.js';
import { pruneAll, storageSnapshot } from './retention.js';
import { getProviderUsesMap, rotationThreshold } from './rotation.js';

const testSchema = z.object({
  providerId: z.string().min(1).max(80),
  model: z.string().min(1).max(200),
  baseUrl: z.string().max(600).optional().default(''),
  apiKey: z.string().max(2000).optional().default('')
});

async function adminSettingsPayload() {
  const settings = await getSettings();
  const active = await getActiveProvider('text');

  return {
    providerId: active?.catalogId || settings?.provider_id || 'openai',
    providerName: active?.providerName || active?.label || 'OpenAI',
    connectionId: active?.id || '',
    connectionLabel: active?.label || '',
    model: active?.defaultModel || settings?.model || 'gpt-4o-mini',
    models: active?.models || [],
    baseUrl: active?.baseUrl || settings?.base_url || '',
    systemPrompt: settings?.system_prompt || '',
    siteName: settings?.site_name || 'NovaAI',
    defaultTheme: settings?.default_theme || 'dark',
    temperature: Number(settings?.temperature ?? 0.7),
    maxTokens: Number(settings?.max_tokens ?? 2048),
    hasApiKey: active ? active.hasApiKey : Boolean(settings?.api_key_enc)
  };
}

export async function getAdminSettings(_req, res) {
  res.json({ settings: await adminSettingsPayload() });
}

export async function putAdminSettings(req, res) {
  await saveSettings(req.body || {});
  res.json({ settings: await adminSettingsPayload() });
}

/* --------------------------- Saved connections --------------------------- */

export async function adminProviders(_req, res) {
  const [text, image] = await Promise.all([listApiProviders('text'), listApiProviders('image')]);
  const [textActive, imageActive, uses] = await Promise.all([
    getActiveProviderRow('text'),
    getActiveProviderRow('image'),
    getProviderUsesMap(text.map((item) => item.id))
  ]);

  res.json({
    kind: {
      text: {
        items: text.map((item) => ({ ...item, uses: uses[item.id] || 0 })),
        activeId: textActive?.id || '',
        rotateAfter: rotationThreshold()
      },
      image: { items: image, activeId: imageActive?.id || '' }
    }
  });
}

export async function adminCreateProvider(req, res) {
  try {
    const provider = await saveApiProvider(req.body || {});
    res.status(201).json({ provider });
  } catch (err) {
    if (err?.name === 'ZodError') throw err;
    res.status(400).json({ error: err?.message || 'Could not save that connection.' });
  }
}

export async function adminUpdateProvider(req, res) {
  const existing = await getApiProviderRow(req.params.id);
  if (!existing) return res.status(404).json({ error: 'That connection no longer exists.' });

  try {
    const provider = await saveApiProvider({
      ...(req.body || {}),
      id: existing.id,
      kind: existing.kind
    });
    res.json({ provider });
  } catch (err) {
    if (err?.name === 'ZodError') throw err;
    res.status(400).json({ error: err?.message || 'Could not save that connection.' });
  }
}

export async function adminDeleteProvider(req, res) {
  const removed = await deleteApiProvider(req.params.id);
  if (!removed) return res.status(404).json({ error: 'That connection no longer exists.' });
  res.json({ ok: true });
}

export async function adminActivateProvider(req, res) {
  const row = await getApiProviderRow(req.params.id);
  if (!row) return res.status(404).json({ error: 'That connection no longer exists.' });
  if (!Number(row.enabled)) {
    return res.status(400).json({ error: 'Enable that connection before making it active.' });
  }

  const ok = await setActiveApiProvider(row.kind, row.id);
  if (!ok) return res.status(400).json({ error: 'Could not activate that connection.' });
  res.json({ ok: true, provider: publicApiProvider(row) });
}

export async function adminTestSavedProvider(req, res) {
  const row = await getApiProviderRow(req.params.id);
  if (!row) return res.status(404).json({ error: 'That connection no longer exists.' });

  const provider = publicApiProvider(row);
  const apiKey = await getProviderApiKey(row.id);
  const unreadableKey = Boolean(row.api_key_enc) && !apiKey;

  try {
    if (row.kind === 'image') {
      if (row.api === 'pollinations') {
        return res.json({ ok: true, preview: 'Pollinations needs no key and is ready.' });
      }
      if (unreadableKey) {
        return res.status(400).json({
          error: 'The saved API key cannot be read. Paste it again and save the connection.'
        });
      }
      if (!apiKey) {
        return res.status(400).json({ error: 'Add an API key for this photo provider first.' });
      }
      const result = await generateImage({
        provider: { name: provider.label, api: provider.api },
        apiKey,
        model: provider.defaultModel || provider.models[0],
        baseUrl: provider.baseUrl,
        prompt: 'A small blue circle centered on a white background',
        aspect: 'square'
      });
      if (!result?.url) throw new Error('The provider did not return an image.');
      return res.json({ ok: true, preview: 'The provider returned an image.' });
    }

    const catalog = getProvider(provider.catalogId);
    if (unreadableKey) {
      return res.status(400).json({
        error: 'The saved API key cannot be read. Paste it again and save the connection.'
      });
    }
    if (!apiKey && catalog.group !== 'local') {
      return res.status(400).json({ error: 'Add an API key for this chat provider first.' });
    }

    const result = await testProvider({
      provider: catalog,
      apiKey,
      model: provider.defaultModel || provider.models[0],
      baseUrl: provider.baseUrl,
      systemPrompt: 'You are a connection test.',
      temperature: 0,
      maxTokens: 24
    });
    res.json({ ok: true, preview: result.preview, provider: provider.label, model: provider.defaultModel });
  } catch (err) {
    res.status(400).json({ error: err?.message || 'Connection test failed.' });
  }
}

/** Kept for older clients: tests the active catalog provider with an optional new key. */
export async function testAdminProvider(req, res) {
  const data = testSchema.parse(req.body || {});
  const provider = getProvider(data.providerId);
  const active = await getActiveProviderRow('text');
  const savedKey = active ? await getProviderApiKey(active.id) : '';
  const apiKey = data.apiKey.trim() || savedKey;
  const baseUrl = data.baseUrl.trim() || provider.baseUrl;

  if (!apiKey && provider.group !== 'local') {
    return res.status(400).json({
      error: `Add a ${provider.name} API key first, then test the connection.`
    });
  }

  try {
    const result = await testProvider({
      provider,
      apiKey,
      model: data.model,
      baseUrl,
      systemPrompt: 'You are a connection test.',
      temperature: 0,
      maxTokens: 24
    });
    res.json({ ok: true, preview: result.preview, provider: provider.name, model: data.model });
  } catch (err) {
    res.status(400).json({ error: err?.message || 'Connection test failed.' });
  }
}

/* -------------------------------- Storage -------------------------------- */

export async function adminStorage(_req, res) {
  res.json({ storage: await storageSnapshot() });
}

export async function adminPruneStorage(_req, res) {
  const removed = await pruneAll();
  res.json({ removed, storage: await storageSnapshot() });
}

/* -------------------------------- Overview ------------------------------- */

export async function adminStats(_req, res) {
  const [reportCount, openReportCount, textConnections, imageConnections] = await Promise.all([
    get('SELECT COUNT(*) AS count FROM reports'),
    get("SELECT COUNT(*) AS count FROM reports WHERE status = 'open'"),
    get("SELECT COUNT(*) AS count FROM api_providers WHERE kind = 'text'"),
    get("SELECT COUNT(*) AS count FROM api_providers WHERE kind = 'image'")
  ]);
  const settings = await getSettings();
  const provider = await getActiveProvider('text');

  res.json({
    stats: {
      reports: Number(reportCount?.count || 0),
      openReports: Number(openReportCount?.count || 0)
    },
    connections: {
      text: Number(textConnections?.count || 0),
      image: Number(imageConnections?.count || 0)
    },
    provider: {
      id: provider?.catalogId || settings?.provider_id || '',
      name: provider?.providerName || provider?.label || 'Not configured',
      model: provider?.defaultModel || settings?.model || '',
      hasApiKey: provider ? provider.hasApiKey : Boolean(settings?.api_key_enc)
    }
  });
}

/* -------------------------------- Records ------------------------------- */
