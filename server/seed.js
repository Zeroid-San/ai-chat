import { pathToFileURL } from 'node:url';
import { config } from './config.js';
import { get, run, initDb } from './db.js';
import { hashPassword, randomId } from './security.js';
import { ensureSettings } from './settings.js';

export async function ensureAdmin() {
  const existingAdmin = await get("SELECT id FROM users WHERE role = 'admin' LIMIT 1");
  if (existingAdmin) return existingAdmin;

  const email = config.adminEmail;
  const existing = await get('SELECT * FROM users WHERE email = ?', [email]);

  if (existing) {
    await run("UPDATE users SET role = 'admin' WHERE id = ?", [existing.id]);
    console.log(`[seed] Promoted ${email} to admin.`);
    return { id: existing.id };
  }

  const passwordHash = config.adminPassword
    ? await hashPassword(config.adminPassword)
    : config.defaultAdminHash;

  const id = randomId();
  await run(
    `INSERT INTO users (id, name, email, password_hash, role, theme, accent, font_size, reduce_motion, created_at)
     VALUES (?, ?, ?, ?, 'admin', 'dark', 'cyan', 'md', 0, ?)`,
    [id, config.defaultAdminName, email, passwordHash, new Date().toISOString()]
  );

  console.log(`[seed] Created admin account: ${email}`);
  if (!config.adminPassword) {
    console.log('[seed] Using the built-in admin password. Change it after your first login.');
  }
  return { id };
}

async function main() {
  await initDb();
  await ensureAdmin();
  await ensureSettings();
  console.log('[seed] Database is ready.');
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main().catch((err) => {
    console.error('[seed] Failed:', err);
    process.exit(1);
  });
}
