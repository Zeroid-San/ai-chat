import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { config } from './config.js';

/**
 * NovaAI database layer.
 *
 * Two interchangeable backends behind one tiny API (execute/all/get/run):
 *   - Postgres  → set DATABASE_URL=postgres://… (production)
 *   - local     → data/nova.db on disk (development default)
 *
 * Nothing outside this file knows which one is active.
 */

const databaseUrl = String(process.env.DATABASE_URL || '');
const pgMode = /^postgres(ql)?:\/\//i.test(databaseUrl);

/** Which storage backend this process is using. Surfaced by /api/health. */
export const storageBackend = pgMode ? 'postgres' : 'sqlite';

let SQL = null;
let database = null;
let pool = null;
let dirty = false;
let fresh = false;
let saveChain = Promise.resolve();

const localPath = path.resolve(
  config.databaseUrl.startsWith('file:')
    ? config.databaseUrl.slice('file:'.length)
    : 'data/nova.db'
);

/* ------------------------------- Backends ------------------------------- */

async function getSql() {
  if (!SQL) {
    const mod = await import('sql.js/dist/sql-wasm-inline.js');
    const initSqlJs = mod.default || mod;
    SQL = await initSqlJs();
  }
  return SQL;
}

async function getPool() {
  if (pool) return pool;
  pool = new pg.Pool({
    connectionString: databaseUrl,
    max: Number(process.env.PG_POOL_MAX || 4),
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    ssl: /sslmode=require/i.test(databaseUrl) ? { rejectUnauthorized: false } : undefined
  });
  pool.on('error', (err) => console.error('[db] Postgres pool error:', err.message));
  return pool;
}

/* ------------------------------- Lifecycle ------------------------------ */

/**
 * Prepare the active backend. Local/Blob modes load a snapshot into memory;
 * Postgres connects lazily on the first query.
 */
export async function loadState() {
  if (pgMode) {
    await getPool();
    fresh = false;
    dirty = false;
    return { fresh };
  }

  const sql = await getSql();
  let bytes = null;

  try {
    bytes = new Uint8Array(fs.readFileSync(localPath));
  } catch {
    bytes = null;
  }

  fresh = !bytes || bytes.length === 0;
  database = new sql.Database(bytes || undefined);
  database.run('PRAGMA foreign_keys = ON');
  dirty = false;
  return { fresh };
}

/** True when the loaded database had no data before this process opened it. */
export function isFresh() {
  return fresh;
}

/** Persist the in-memory database. Postgres writes directly, so this is a no-op. */
export function saveState() {
  if (pgMode) return Promise.resolve();
  saveChain = saveChain.then(doSave).catch((err) => {
    console.error('[db] Could not persist the database:', err.message);
  });
  return saveChain;
}

async function doSave() {
  if (!database || !dirty) return;

  const data = Buffer.from(database.export());
  const dir = path.dirname(localPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${localPath}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, localPath);
  dirty = false;
}

/* -------------------------------- Queries ------------------------------- */

function normalizeArgs(args) {
  return (args || []).map((value) => {
    if (value === undefined) return null;
    if (typeof value === 'boolean') return value ? 1 : 0;
    return value;
  });
}

/** Convert SQLite-style `?` placeholders to Postgres `$1, $2, …`. */
function pgSql(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

const READ_ONLY = /^\s*(select|with|pragma|explain)\b/i;

export async function execute(sql, args = []) {
  const params = normalizeArgs(args);

  if (pgMode) {
    const client = await getPool();
    const result = await client.query(pgSql(sql), params);
    const rows = Array.isArray(result.rows) ? result.rows : [];
    return { rows, rowsAffected: result.rowCount || 0 };
  }

  if (!database) throw new Error('The database has not been loaded yet.');

  if (READ_ONLY.test(sql)) {
    const statement = database.prepare(sql);
    try {
      statement.bind(params);
      const rows = [];
      while (statement.step()) rows.push(statement.getAsObject());
      return { rows, rowsAffected: 0 };
    } finally {
      statement.free();
    }
  }

  database.run(sql, params);
  const rowsAffected = database.getRowsModified();
  dirty = true;

  // Local disk keeps its own copy up to date immediately.
  await saveState();

  return { rows: [], rowsAffected };
}

export async function all(sql, args = []) {
  const result = await execute(sql, args);
  return result.rows || [];
}

export async function get(sql, args = []) {
  const result = await execute(sql, args);
  return (result.rows && result.rows[0]) || null;
}

export async function run(sql, args = []) {
  return execute(sql, args);
}

/* -------------------------------- Schema -------------------------------- */

export async function initDb() {
  if (!pgMode) await execute('PRAGMA foreign_keys = ON');

  await execute(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      avatar TEXT,
      role TEXT NOT NULL DEFAULT 'user',
      theme TEXT NOT NULL DEFAULT 'dark',
      accent TEXT NOT NULL DEFAULT 'cyan',
      font_size TEXT NOT NULL DEFAULT 'md',
      reduce_motion INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )
  `);

  // Existing databases predate profile pictures. Add the column once; both
  // backends get the same treatment so upgrades are seamless.
  if (pgMode) {
    await execute('ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar TEXT');
  } else {
    const columns = await all('PRAGMA table_info(users)');
    if (!columns.some((column) => column.name === 'avatar')) {
      await execute('ALTER TABLE users ADD COLUMN avatar TEXT');
    }
  }

  await execute(`
    CREATE TABLE IF NOT EXISTS settings (
      id TEXT PRIMARY KEY,
      provider_id TEXT NOT NULL DEFAULT 'openai',
      model TEXT NOT NULL DEFAULT 'gpt-4o-mini',
      base_url TEXT NOT NULL DEFAULT 'https://api.openai.com/v1',
      api_key_enc TEXT,
      system_prompt TEXT NOT NULL,
      site_name TEXT NOT NULL DEFAULT 'NovaAI',
      default_theme TEXT NOT NULL DEFAULT 'dark',
      temperature REAL NOT NULL DEFAULT 0.7,
      max_tokens INTEGER NOT NULL DEFAULT 2048,
      active_provider_id TEXT,
      active_image_provider_id TEXT,
      updated_at TEXT NOT NULL
    )
  `);

  // Older databases predate the multi-provider picker. Add the active-connection
  // columns once; every other existing value stays exactly as it was.
  if (pgMode) {
    await execute('ALTER TABLE settings ADD COLUMN IF NOT EXISTS active_provider_id TEXT');
    await execute('ALTER TABLE settings ADD COLUMN IF NOT EXISTS active_image_provider_id TEXT');
  } else {
    const settingColumns = await all('PRAGMA table_info(settings)');
    if (!settingColumns.some((column) => column.name === 'active_provider_id')) {
      await execute('ALTER TABLE settings ADD COLUMN active_provider_id TEXT');
    }
    if (!settingColumns.some((column) => column.name === 'active_image_provider_id')) {
      await execute('ALTER TABLE settings ADD COLUMN active_image_provider_id TEXT');
    }
  }

  // Every saved API connection lives here. `kind` separates chat models from
  // photo models so one admin screen can manage both.
  await execute(`
    CREATE TABLE IF NOT EXISTS api_providers (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL DEFAULT 'text',
      label TEXT NOT NULL,
      catalog_id TEXT NOT NULL DEFAULT 'custom',
      api TEXT NOT NULL DEFAULT 'openai',
      base_url TEXT NOT NULL DEFAULT '',
      api_key_enc TEXT,
      models TEXT NOT NULL DEFAULT '[]',
      default_model TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  // How many chat requests each connection's key has answered in its current
  // rotation turn. Cleared whenever a connection becomes active, so a key that
  // has rotated out starts a fresh turn when it comes back around.
  await execute(`
    CREATE TABLE IF NOT EXISTS provider_rotation (
      provider_id TEXT PRIMARY KEY,
      uses INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    )
  `);

  await execute(`
    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  await execute(`
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      display TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE
    )
  `);

  // Existing databases predate slash skills. `display` keeps the short command
  // the user typed, while `content` holds the expanded prompt sent to the model.
  if (pgMode) {
    await execute('ALTER TABLE messages ADD COLUMN IF NOT EXISTS display TEXT');
  } else {
    const messageColumns = await all('PRAGMA table_info(messages)');
    if (!messageColumns.some((column) => column.name === 'display')) {
      await execute('ALTER TABLE messages ADD COLUMN display TEXT');
    }
  }

  await execute(`
    CREATE TABLE IF NOT EXISTS photos (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      prompt TEXT NOT NULL,
      url TEXT NOT NULL,
      width INTEGER NOT NULL,
      height INTEGER NOT NULL,
      provider TEXT,
      model TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  if (pgMode) {
    await execute('ALTER TABLE photos ADD COLUMN IF NOT EXISTS provider TEXT');
    await execute('ALTER TABLE photos ADD COLUMN IF NOT EXISTS model TEXT');
  } else {
    const photoColumns = await all('PRAGMA table_info(photos)');
    if (!photoColumns.some((column) => column.name === 'provider')) {
      await execute('ALTER TABLE photos ADD COLUMN provider TEXT');
    }
    if (!photoColumns.some((column) => column.name === 'model')) {
      await execute('ALTER TABLE photos ADD COLUMN model TEXT');
    }
  }

  await execute(`
    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'bug',
      message TEXT NOT NULL,
      page TEXT,
      chat_id TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL
    )
  `);

  await execute('CREATE INDEX IF NOT EXISTS idx_chats_user ON chats(user_id, updated_at)');
  await execute('CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, created_at)');
  await execute('CREATE INDEX IF NOT EXISTS idx_photos_user ON photos(user_id, created_at)');
  await execute('CREATE INDEX IF NOT EXISTS idx_reports_created ON reports(created_at)');
  await execute('CREATE INDEX IF NOT EXISTS idx_providers_kind ON api_providers(kind, enabled)');
}
