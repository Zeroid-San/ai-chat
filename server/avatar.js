import { z } from 'zod';

/**
 * Profile-picture helpers.
 *
 * Two no-key image sources keep this working without an API budget:
 *   - Wikimedia Commons → public-domain / Creative-Commons image search
 *   - DiceBear          → illustrated avatar library
 *
 * Remote fetches are restricted to those hosts on purpose, so this can never be
 * used as an SSRF proxy. The chosen image is returned as a data URL and stored
 * on the user row, which means it survives redeploys and does not depend on the
 * source staying online.
 */

const DICEBEAR_STYLES = new Set([
  'adventurer',
  'avataaars',
  'bottts',
  'fun-emoji',
  'lorelei',
  'micah',
  'miniavs',
  'notionists',
  'open-peeps',
  'personas',
  'pixel-art',
  'thumbs'
]);

const MAX_IMAGE_BYTES = 600 * 1024;

const searchSchema = z.object({
  q: z.string().trim().min(1).max(80)
});

const fetchSchema = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('wikimedia'),
    id: z.string().trim().min(1).max(20)
  }),
  z.object({
    source: z.literal('openverse'),
    id: z.string().trim().min(8).max(64)
  }),
  z.object({
    source: z.literal('dicebear'),
    style: z.string().trim().min(1).max(40),
    seed: z.string().trim().min(1).max(40)
  })
]);

const USER_AGENT = 'NovaAI/1.0 (profile picture picker)';

function withTimeout(ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { controller, clear: () => clearTimeout(timer) };
}

export async function downloadImage(url) {
  const { controller, clear } = withTimeout(10_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT }
    });
    if (!response.ok) throw new Error('That image source returned an error.');

    const type = String(response.headers.get('content-type') || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (!/^image\/(png|jpe?g|webp|gif|svg\+xml)$/.test(type)) {
      throw new Error('That source is not a supported image.');
    }

    const declared = Number(response.headers.get('content-length') || 0);
    if (declared && declared > MAX_IMAGE_BYTES) {
      throw new Error('That image is too large. Try a smaller one.');
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_IMAGE_BYTES) {
      throw new Error('That image is too large. Try a smaller one.');
    }

    return `data:${type};base64,${buffer.toString('base64')}`;
  } finally {
    clear();
  }
}

const GENERIC_WORDS = /\b(profile|pfp|avatar|picture|photo|image|pic|wallpaper|background|search|find)\b/gi;

function cleanQuery(query) {
  const core = query
    .replace(/["'“”]/g, ' ')
    .replace(GENERIC_WORDS, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // "profile picture" on its own has no subject. Portrait is the closest
  // useful interpretation, and it beats returning random stock photos.
  return core || 'portrait';
}

// Wikimedia Commons powers the web image search. It is keyless, returns direct
// thumbnail URLs that actually load, and carries licensing metadata. Openverse's
// thumbnail endpoint currently answers 424 for most images, so it is no longer
// used for search (the old fetch branch stays for compatibility).
const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const COMMONS_HOSTS = new Set(['upload.wikimedia.org', 'thumb.wikimedia.org']);
const SEARCH_TTL = 10 * 60 * 1000;
const searchCache = new Map();

function stripHtml(value) {
  return String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function commonsThumb(raw) {
  try {
    const url = new URL(raw);
    if (!COMMONS_HOSTS.has(url.hostname)) return '';
    url.search = '';
    return url.toString();
  } catch {
    return '';
  }
}

async function searchCommons(query) {
  const cached = searchCache.get(query);
  if (cached && Date.now() - cached.at < SEARCH_TTL) return cached.results;

  const url = new URL(COMMONS_API);
  url.searchParams.set('action', 'query');
  url.searchParams.set('generator', 'search');
  url.searchParams.set('gsrsearch', query);
  url.searchParams.set('gsrnamespace', '6');
  url.searchParams.set('gsrlimit', '24');
  url.searchParams.set('prop', 'imageinfo');
  url.searchParams.set('iiprop', 'url|extmetadata');
  url.searchParams.set('iiurlwidth', '256');
  url.searchParams.set('format', 'json');
  url.searchParams.set('origin', '*');

  const { controller, clear } = withTimeout(15_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'user-agent': USER_AGENT, accept: 'application/json' }
    });
    if (!response.ok) {
      const error = new Error('Image search is unavailable right now.');
      error.status = response.status;
      throw error;
    }
    const data = await response.json();
    const pages = Object.values(data?.query?.pages || {});
    pages.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));

    const results = [];
    for (const page of pages) {
      const info = page?.imageinfo?.[0];
      if (!info) continue;
      if (/\.(tiff?|pdf|djvu|webm|ogv)$/i.test(page.title || '')) continue;

      const thumb = commonsThumb(info.thumburl || info.url);
      if (!thumb) continue;

      const meta = info.extmetadata || {};
      results.push({
        id: String(page.pageid),
        source: 'wikimedia',
        title: stripHtml(
          String(page.title || '')
            .replace(/^File:/i, '')
            .replace(/\.[a-z0-9]+$/i, '')
        ).slice(0, 120),
        thumbnail: thumb,
        creator: stripHtml(meta.Artist?.value || '').slice(0, 80),
        license: stripHtml(meta.LicenseShortName?.value || '').slice(0, 40)
      });
      if (results.length >= 24) break;
    }

    if (searchCache.size > 120) {
      const oldest = searchCache.keys().next().value;
      if (oldest) searchCache.delete(oldest);
    }
    searchCache.set(query, { at: Date.now(), results });
    return results;
  } finally {
    clear();
  }
}

async function commonsImageUrl(pageId) {
  const url = new URL(COMMONS_API);
  url.searchParams.set('action', 'query');
  url.searchParams.set('pageids', pageId);
  url.searchParams.set('prop', 'imageinfo');
  url.searchParams.set('iiprop', 'url');
  url.searchParams.set('iiurlwidth', '256');
  url.searchParams.set('format', 'json');

  const { controller, clear } = withTimeout(12_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'user-agent': USER_AGENT, accept: 'application/json' }
    });
    if (!response.ok) throw new Error('That image is unavailable right now.');
    const data = await response.json();
    const page = Object.values(data?.query?.pages || {})[0];
    const info = page?.imageinfo?.[0];
    const thumb = commonsThumb(info?.thumburl || info?.url);
    if (!thumb) throw new Error('That image is no longer available.');
    return thumb;
  } finally {
    clear();
  }
}

export async function searchAvatars(req, res) {
  const { q } = searchSchema.parse({ q: req.query.q });
  const query = cleanQuery(q);

  try {
    const results = await searchCommons(query);
    res.json({ results });
  } catch (err) {
    const busy = err?.status === 429;
    res.status(busy ? 429 : 502).json({
      error:
        err?.name === 'AbortError'
          ? 'Image search timed out. Please try again.'
          : busy
            ? 'Image search is busy right now. Please try again in a moment.'
            : 'Image search is unavailable right now.'
    });
  }
}

export async function fetchAvatar(req, res) {
  const data = fetchSchema.parse(req.body || {});

  let url;
  if (data.source === 'wikimedia') {
    try {
      url = await commonsImageUrl(data.id);
    } catch (err) {
      return res.status(502).json({ error: err?.message || 'Could not fetch that image.' });
    }
  } else if (data.source === 'openverse') {
    url = `https://api.openverse.org/v1/images/${encodeURIComponent(data.id)}/thumb/`;
  } else {
    if (!DICEBEAR_STYLES.has(data.style)) {
      return res.status(400).json({ error: 'That avatar style is not available.' });
    }
    url = `https://api.dicebear.com/9.x/${encodeURIComponent(data.style)}/svg?seed=${encodeURIComponent(
      data.seed
    )}&size=256`;
  }

  try {
    const dataUrl = await downloadImage(url);
    res.json({ dataUrl });
  } catch (err) {
    res.status(502).json({ error: err?.message || 'Could not fetch that image.' });
  }
}
