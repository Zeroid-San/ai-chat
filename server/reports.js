import { z } from 'zod';
import { all, get, run } from './db.js';
import { randomId } from './security.js';

const CATEGORIES = ['bug', 'wrong-answer', 'safety', 'ui', 'performance', 'other'];

const reportSchema = z.object({
  category: z.enum(CATEGORIES).default('bug'),
  message: z.string().trim().min(5).max(4000),
  page: z.string().trim().max(300).optional().default(''),
  chatId: z.string().trim().max(80).optional()
});

const statusSchema = z.object({
  status: z.enum(['open', 'resolved'])
});

/** Anyone signed in can send a report; the user's identity is snapshotted. */
export async function createReport(req, res) {
  const data = reportSchema.parse(req.body || {});
  const id = randomId();
  const now = new Date().toISOString();

  await run(
    `INSERT INTO reports (id, user_id, name, email, category, message, page, chat_id, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
    [
      id,
      req.user.id,
      req.user.name || '',
      req.user.email || '',
      data.category,
      data.message,
      data.page || '',
      data.chatId || null,
      now
    ]
  );

  res.status(201).json({ report: { id, created_at: now } });
}

/** Admin: every report, newest first, with the reported user's details. */
export async function adminReports(_req, res) {
  const reports = await all(
    `SELECT id, user_id, name, email, category, message, page, chat_id, status, created_at
     FROM reports
     ORDER BY created_at DESC
     LIMIT 500`
  );
  res.json({ reports });
}

export async function adminUpdateReport(req, res) {
  const data = statusSchema.parse(req.body || {});
  const report = await get('SELECT id FROM reports WHERE id = ?', [req.params.id]);
  if (!report) return res.status(404).json({ error: 'Report not found.' });

  await run('UPDATE reports SET status = ? WHERE id = ?', [data.status, report.id]);
  res.json({ ok: true });
}

export async function adminDeleteReport(req, res) {
  const report = await get('SELECT id FROM reports WHERE id = ?', [req.params.id]);
  if (!report) return res.status(404).json({ error: 'Report not found.' });

  await run('DELETE FROM reports WHERE id = ?', [report.id]);
  res.json({ ok: true });
}
