import crypto from 'node:crypto';
import { all, get, run } from './db.js';

/**
 * Lightweight, database-backed traffic analytics.
 *
 * Every page and API request is counted after the response finishes. Events are
 * buffered in memory and written in batches so a busy minute never turns into a
 * full database export per request (the local SQLite backend persists on every
 * write, so batching matters). Rows are kept for a bounded window.
 */

const RETENTION_DAYS = 30;
const BUFFER_LIMIT = 240;
const BATCH_SIZE = 70;
const FLUSH_MS = 5000;

const buffer = [];
let flushTimer = null;
let pruneTimer = null;
let pruning = false;
let flushing = false;

const ASSET_RE = /\.(?:css|js|mjs|map|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|eot|txt|xml|json|webmanifest)$/i;
const SKIP_PATHS = new Set(['/api/health', '/favicon.ico', '/robots.txt', '/manifest.webmanifest']);

/** Collapse IDs so one endpoint does not become hundreds of rows. */
function normalizeRoute(pathname) {
  return String(pathname || '/')
    .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '/:id')
    .replace(/\/\d{2,}/g, '/:id')
    .slice(0, 180);
}

export async function initAnalytics() {
  await run(`
    CREATE TABLE IF NOT EXISTS usage_events (
      id TEXT PRIMARY KEY,
      at TEXT NOT NULL,
      method TEXT NOT NULL,
      route TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'api',
      status INTEGER NOT NULL DEFAULT 200,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      user_id TEXT
    )
  `);
  await run('CREATE INDEX IF NOT EXISTS idx_usage_at ON usage_events(at)');
  await run('CREATE INDEX IF NOT EXISTS idx_usage_kind ON usage_events(kind, at)');

  await pruneAnalytics();

  if (!flushTimer) {
    flushTimer = setInterval(() => {
      flushAnalytics();
    }, FLUSH_MS);
    flushTimer.unref?.();
  }

  if (!pruneTimer) {
    pruneTimer = setInterval(() => {
      pruneAnalytics();
    }, 6 * 60 * 60 * 1000);
    pruneTimer.unref?.();
  }
}

/** Express middleware: record the request once its response is done. */
export function trackAnalytics(req, res, next) {
  if (SKIP_PATHS.has(req.path)) return next();
  if (ASSET_RE.test(req.path)) return next();
  if (req.method === 'OPTIONS' || req.method === 'HEAD') return next();

  const start = process.hrtime.bigint();

  res.on('finish', () => {
    try {
      const route = normalizeRoute(req.path);
      if (SKIP_PATHS.has(route)) return;
      const duration = Number(process.hrtime.bigint() - start) / 1e6;
      buffer.push({
        id: crypto.randomUUID(),
        at: new Date().toISOString(),
        method: req.method,
        route,
        kind: route.startsWith('/api/') ? 'api' : 'page',
        status: res.statusCode || 200,
        duration: Math.max(0, Math.round(duration)),
        userId: req.user?.id || null
      });
      if (buffer.length >= BUFFER_LIMIT) flushAnalytics();
    } catch (err) {
      console.error('[analytics] could not record request:', err.message);
    }
  });

  next();
}

/** Write any buffered events; safe to call at shutdown. */
export async function flushAnalytics() {
  if (flushing || !buffer.length) return;
  flushing = true;
  try {
    while (buffer.length) {
      const batch = buffer.splice(0, BATCH_SIZE);
      const placeholders = batch.map(() => '(?,?,?,?,?,?,?,?)').join(',');
      const args = [];
      for (const event of batch) {
        args.push(
          event.id,
          event.at,
          event.method,
          event.route,
          event.kind,
          event.status,
          event.duration,
          event.userId
        );
      }
      await run(
        `INSERT INTO usage_events (id, at, method, route, kind, status, duration_ms, user_id)
         VALUES ${placeholders}`,
        args
      );
    }
  } catch (err) {
    console.error('[analytics] could not persist events:', err.message);
  } finally {
    flushing = false;
  }
}

/** Drop events outside the retention window. */
export async function pruneAnalytics() {
  if (pruning) return;
  pruning = true;
  try {
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
    await run('DELETE FROM usage_events WHERE at < ?', [cutoff]);
  } catch (err) {
    console.error('[analytics] could not prune events:', err.message);
  } finally {
    pruning = false;
  }
}

/* ------------------------------ Reporting ------------------------------ */

function buildBuckets(range) {
  const buckets = [];
  const now = new Date();

  if (range === '24h') {
    const base = new Date(now);
    base.setUTCMinutes(0, 0, 0);
    for (let i = 23; i >= 0; i -= 1) {
      const date = new Date(base.getTime() - i * 60 * 60 * 1000);
      buckets.push({
        key: date.toISOString().slice(0, 13),
        label: `${String(date.getUTCHours()).padStart(2, '0')}:00`
      });
    }
    return buckets;
  }

  const days = range === '7d' ? 7 : 30;
  const base = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  for (let i = days - 1; i >= 0; i -= 1) {
    const date = new Date(base.getTime() - i * 24 * 60 * 60 * 1000);
    buckets.push({
      key: date.toISOString().slice(0, 10),
      label: `${date.getUTCMonth() + 1}/${date.getUTCDate()}`
    });
  }
  return buckets;
}

function number(value) {
  return Number(value || 0);
}

export async function adminAnalytics(req, res) {
  const range = ['24h', '7d', '30d'].includes(String(req.query.range))
    ? String(req.query.range)
    : '24h';

  const spanMs = range === '24h' ? 24 * 60 * 60 * 1000 : (range === '7d' ? 7 : 30) * 24 * 60 * 60 * 1000;
  const since = new Date(Date.now() - spanMs).toISOString();
  const bucketExpr = range === '24h' ? 'substr(at, 1, 13)' : 'substr(at, 1, 10)';

  const [seriesRows, totalsRow, topEndpoints, topPages, statuses, recent, signups, chats, messages, photos] =
    await Promise.all([
      all(
        `SELECT ${bucketExpr} AS bucket,
           COUNT(*) AS total,
           SUM(CASE WHEN kind = 'api' THEN 1 ELSE 0 END) AS api,
           SUM(CASE WHEN kind = 'page' THEN 1 ELSE 0 END) AS pages,
           SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END) AS errors,
           AVG(duration_ms) AS avg_ms
         FROM usage_events
         WHERE at >= ?
         GROUP BY ${bucketExpr}
         ORDER BY bucket ASC`,
        [since]
      ),
      get(
        `SELECT COUNT(*) AS requests,
           SUM(CASE WHEN kind = 'api' THEN 1 ELSE 0 END) AS api,
           SUM(CASE WHEN kind = 'page' THEN 1 ELSE 0 END) AS pages,
           SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END) AS errors,
           AVG(duration_ms) AS avg_ms,
           COUNT(DISTINCT user_id) AS visitors
         FROM usage_events
         WHERE at >= ?`,
        [since]
      ),
      all(
        `SELECT route AS path,
           COUNT(*) AS count,
           AVG(duration_ms) AS avg_ms,
           SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END) AS errors
         FROM usage_events
         WHERE kind = 'api' AND at >= ?
         GROUP BY route
         ORDER BY count DESC
         LIMIT 8`,
        [since]
      ),
      all(
        `SELECT route AS path, COUNT(*) AS count
         FROM usage_events
         WHERE kind = 'page' AND at >= ?
         GROUP BY route
         ORDER BY count DESC
         LIMIT 6`,
        [since]
      ),
      all(
        `SELECT status, COUNT(*) AS count
         FROM usage_events
         WHERE at >= ?
         GROUP BY status
         ORDER BY count DESC`,
        [since]
      ),
      all(
        `SELECT at, method, route, kind, status, duration_ms
         FROM usage_events
         WHERE at >= ?
         ORDER BY at DESC
         LIMIT 14`,
        [since]
      ),
      get('SELECT COUNT(*) AS count FROM users WHERE created_at >= ?', [since]),
      get('SELECT COUNT(*) AS count FROM chats WHERE created_at >= ?', [since]),
      get('SELECT COUNT(*) AS count FROM messages WHERE created_at >= ?', [since]),
      get('SELECT COUNT(*) AS count FROM photos WHERE created_at >= ?', [since])
    ]);

  const byBucket = new Map(seriesRows.map((row) => [row.bucket, row]));
  const series = buildBuckets(range).map((bucket) => {
    const row = byBucket.get(bucket.key);
    return {
      key: bucket.key,
      label: bucket.label,
      total: number(row?.total),
      api: number(row?.api),
      pages: number(row?.pages),
      errors: number(row?.errors),
      avgMs: Math.round(number(row?.avg_ms))
    };
  });

  const requests = number(totalsRow?.requests);
  const errors = number(totalsRow?.errors);

  res.json({
    range,
    since,
    generatedAt: new Date().toISOString(),
    retentionDays: RETENTION_DAYS,
    series,
    totals: {
      requests,
      api: number(totalsRow?.api),
      pages: number(totalsRow?.pages),
      errors,
      errorRate: requests ? Math.round((errors / requests) * 1000) / 10 : 0,
      avgMs: Math.round(number(totalsRow?.avg_ms)),
      visitors: number(totalsRow?.visitors)
    },
    topEndpoints: topEndpoints.map((row) => ({
      path: row.path,
      count: number(row.count),
      avgMs: Math.round(number(row.avg_ms)),
      errors: number(row.errors)
    })),
    topPages: topPages.map((row) => ({ path: row.path, count: number(row.count) })),
    statuses: statuses.map((row) => ({ status: number(row.status), count: number(row.count) })),
    recent: recent.map((row) => ({
      at: row.at,
      method: row.method,
      path: row.route,
      kind: row.kind,
      status: number(row.status),
      ms: number(row.duration_ms)
    })),
    activity: {
      signups: number(signups?.count),
      chats: number(chats?.count),
      messages: number(messages?.count),
      photos: number(photos?.count)
    }
  });
}
