import { z } from 'zod';
import { all, get, run } from './db.js';
import { publicUser, randomId } from './security.js';
import { downloadImage } from './avatar.js';
import { generateImage } from './ai.js';
import { getActiveProviderRow, getProviderApiKey } from './settings.js';
import { pruneUserPhotos } from './retention.js';

/**
 * AI photo creation.
 *
 * The admin can save one or more photo APIs in the admin console. The active
 * image provider is used when present; otherwise the keyless Pollinations
 * endpoint keeps the feature working out of the box.
 *
 * Only the resulting URL (or a compact data URL for providers that return
 * base64) is stored. The library keeps the newest 30 photos per account so a
 * busy free-tier database cannot grow without bound.
 */

const ASPECTS = {
  square: [1024, 1024],
  portrait: [768, 1024],
  landscape: [1024, 768]
};

const MAX_DATA_URL = 3_000_000;

const createSchema = z.object({
  prompt: z.string().trim().min(3).max(500),
  aspect: z.enum(['square', 'portrait', 'landscape']).optional()
});

function withTimeout(ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { controller, clear: () => clearTimeout(timer) };
}

async function verifyImageUrl(url) {
  // Data URLs are already complete and need no network round trip.
  if (url.startsWith('data:')) return;

  const { controller, clear } = withTimeout(60_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': 'NovaAI/1.0 (photo creator)' }
    });
    if (response.status === 402 || response.status === 429) {
      const retry = Number(response.headers.get('retry-after') || 30);
      const error = new Error(
        `The photo service is busy right now. Please try again in about ${Math.max(
          10,
          Math.round(retry)
        )} seconds.`
      );
      error.status = 429;
      throw error;
    }
    if (!response.ok) throw new Error(`Image service returned ${response.status}.`);

    const type = String(response.headers.get('content-type') || '').toLowerCase();
    if (!type.startsWith('image/')) {
      throw new Error('The image service did not return a picture.');
    }
    await response.arrayBuffer();
  } finally {
    clear();
  }
}

export async function listPhotos(req, res) {
  const photos = await all(
    `SELECT id, prompt, url, width, height, provider, model, created_at
     FROM photos
     WHERE user_id = ?
     ORDER BY created_at DESC
     LIMIT 60`,
    [req.user.id]
  );
  res.json({ photos });
}

export async function createPhoto(req, res) {
  const data = createSchema.parse(req.body || {});
  const aspect = data.aspect || 'square';
  const [width, height] = ASPECTS[aspect];

  const active = await getActiveProviderRow('image');
  let generated;

  try {
    if (active) {
      const apiKey = active.api === 'pollinations' ? '' : await getProviderApiKey(active.id);
      const models = (() => {
        try {
          const parsed = JSON.parse(active.models || '[]');
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      })();
      const model = active.default_model || models[0] || 'flux';
      generated = await generateImage({
        provider: { name: active.label, api: active.api },
        apiKey,
        model,
        baseUrl: active.base_url,
        prompt: data.prompt,
        aspect,
        width,
        height
      });
    } else {
      generated = await generateImage({
        provider: { name: 'Pollinations', api: 'pollinations' },
        model: 'flux',
        prompt: data.prompt,
        aspect,
        width,
        height
      });
    }

    if (generated.url.startsWith('data:') && generated.url.length > MAX_DATA_URL) {
      return res.status(413).json({
        error: 'That provider returned an image that is too large to store. Try a smaller size.'
      });
    }

    await verifyImageUrl(generated.url);
  } catch (err) {
    const status = err?.status === 429 ? 429 : err?.name === 'AbortError' ? 504 : 502;
    return res.status(status).json({
      error:
        err?.status === 429
          ? err.message
          : err?.name === 'AbortError'
            ? 'The photo took too long to create. Please try again.'
            : err?.message && status === 502 && /API key|Base URL|model id/i.test(err.message)
              ? err.message
              : 'Could not create that photo right now. Please try again.'
    });
  }

  const photo = {
    id: randomId(),
    user_id: req.user.id,
    prompt: data.prompt,
    url: generated.url,
    width: generated.width || width,
    height: generated.height || height,
    provider: generated.provider || null,
    model: generated.model || null,
    created_at: new Date().toISOString()
  };

  await run(
    `INSERT INTO photos (id, user_id, prompt, url, width, height, provider, model, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      photo.id,
      photo.user_id,
      photo.prompt,
      photo.url,
      photo.width,
      photo.height,
      photo.provider,
      photo.model,
      photo.created_at
    ]
  );

  await pruneUserPhotos(req.user.id);

  res.status(201).json({
    photo: {
      id: photo.id,
      prompt: photo.prompt,
      url: photo.url,
      width: photo.width,
      height: photo.height,
      provider: photo.provider,
      model: photo.model,
      created_at: photo.created_at
    }
  });
}

export async function deletePhoto(req, res) {
  const photo = await get('SELECT id FROM photos WHERE id = ? AND user_id = ?', [
    req.params.id,
    req.user.id
  ]);
  if (!photo) return res.status(404).json({ error: 'Photo not found.' });

  await run('DELETE FROM photos WHERE id = ?', [photo.id]);
  res.json({ ok: true });
}

/** Turn one of the user's generated photos into their profile picture. */
export async function photoAsAvatar(req, res) {
  const photo = await get('SELECT * FROM photos WHERE id = ? AND user_id = ?', [
    req.params.id,
    req.user.id
  ]);
  if (!photo) return res.status(404).json({ error: 'Photo not found.' });

  let image;
  try {
    if (String(photo.url).startsWith('data:')) {
      image = photo.url;
    } else {
      image = await downloadImage(photo.url);
    }
  } catch {
    return res.status(502).json({ error: 'Could not use that photo as an avatar.' });
  }

  if (image.length > 700_000) {
    return res.status(413).json({ error: 'That photo is too large to use as a profile picture.' });
  }

  await run('UPDATE users SET avatar = ? WHERE id = ?', [image, req.user.id]);
  const user = await get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  res.json({ user: publicUser(user) });
}
