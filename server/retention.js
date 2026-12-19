import { all, get, run } from './db.js';

/**
 * Storage retention.
 *
 * Antideploy's free tier has a small database, so NovaAI keeps a bounded slice
 * of every account's history instead of growing forever:
 *   - the newest 40 conversations per account
 *   - the newest 30 generated photos per account
 *
 * Nothing here touches the active conversation; it only trims the oldest rows.
 * The limits are intentionally generous for normal use and are documented in
 * the admin Storage panel.
 */

export const MAX_CHATS_PER_USER = 40;
export const MAX_MESSAGES_PER_CHAT = 200;
export const MAX_PHOTOS_PER_USER = 30;

export async function pruneUserChats(userId) {
  const rows = await all(
    'SELECT id FROM chats WHERE user_id = ? ORDER BY updated_at DESC',
    [userId]
  );
  const stale = rows.slice(MAX_CHATS_PER_USER);
  for (const row of stale) {
    await run('DELETE FROM messages WHERE chat_id = ?', [row.id]);
    await run('DELETE FROM chats WHERE id = ?', [row.id]);
  }
  return stale.length;
}

/** Keep a very long conversation from growing without limit. */
export async function pruneChatMessages(chatId) {
  const rows = await all(
    'SELECT id FROM messages WHERE chat_id = ? ORDER BY created_at DESC',
    [chatId]
  );
  const stale = rows.slice(MAX_MESSAGES_PER_CHAT);
  for (const row of stale) {
    await run('DELETE FROM messages WHERE id = ?', [row.id]);
  }
  return stale.length;
}

export async function pruneUserPhotos(userId) {
  const rows = await all(
    'SELECT id FROM photos WHERE user_id = ? ORDER BY created_at DESC',
    [userId]
  );
  const stale = rows.slice(MAX_PHOTOS_PER_USER);
  for (const row of stale) {
    await run('DELETE FROM photos WHERE id = ?', [row.id]);
  }
  return stale.length;
}

/** Apply the retention policy for every account. Used by the admin console. */
export async function pruneAll() {
  const users = await all('SELECT id FROM users');
  let chats = 0;
  let photos = 0;
  for (const user of users) {
    chats += await pruneUserChats(user.id);
    photos += await pruneUserPhotos(user.id);
  }

  // Trim exceptionally long conversations too.
  const remainingChats = await all('SELECT id FROM chats');
  for (const chat of remainingChats) {
    await pruneChatMessages(chat.id);
  }

  // Resolved reports are useful for a while, but not forever.
  const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  const oldReports = await all(
    "SELECT id FROM reports WHERE status = 'resolved' AND created_at < ?",
    [cutoff]
  );
  for (const report of oldReports) {
    await run('DELETE FROM reports WHERE id = ?', [report.id]);
  }

  return { chats, photos, reports: oldReports.length };
}

/** Compact view of how much room the data takes. */
export async function storageSnapshot() {
  const [users, chats, messages, photos, reports] = await Promise.all([
    get('SELECT COUNT(*) AS count FROM users'),
    get('SELECT COUNT(*) AS count FROM chats'),
    get('SELECT COUNT(*) AS count FROM messages'),
    get('SELECT COUNT(*) AS count FROM photos'),
    get('SELECT COUNT(*) AS count FROM reports')
  ]);

  const [messageBytes, photoBytes, reportBytes] = await Promise.all([
    get('SELECT COALESCE(SUM(LENGTH(content)), 0) AS bytes FROM messages'),
    get('SELECT COALESCE(SUM(LENGTH(url)), 0) AS bytes FROM photos'),
    get('SELECT COALESCE(SUM(LENGTH(message)), 0) AS bytes FROM reports')
  ]);

  return {
    users: Number(users?.count || 0),
    chats: Number(chats?.count || 0),
    messages: Number(messages?.count || 0),
    photos: Number(photos?.count || 0),
    reports: Number(reports?.count || 0),
    bytes:
      Number(messageBytes?.bytes || 0) +
      Number(photoBytes?.bytes || 0) +
      Number(reportBytes?.bytes || 0),
    limits: {
      chatsPerUser: MAX_CHATS_PER_USER,
      messagesPerChat: MAX_MESSAGES_PER_CHAT,
      photosPerUser: MAX_PHOTOS_PER_USER,
      resolvedReportDays: 90
    }
  };
}
