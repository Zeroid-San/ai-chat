import { z } from 'zod';
import { config } from './config.js';
import { get, run } from './db.js';
import {
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  publicUser,
  randomId
} from './security.js';

const emailSchema = z.string().trim().min(3).max(200).email().transform((v) => v.toLowerCase());

const signupSchema = z.object({
  name: z.string().trim().min(2).max(60),
  email: emailSchema,
  password: z.string().min(8).max(200)
});

const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(200)
});

const profileSchema = z.object({
  name: z.string().trim().min(2).max(60)
});

const avatarSchema = z.object({
  avatar: z.string().max(700_000).nullable()
});

const AVATAR_DATA_URL = /^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/;

const preferencesSchema = z.object({
  theme: z.enum(['dark', 'light', 'system']),
  accent: z.enum(['chrome', 'chatgpt', 'cyan', 'violet', 'emerald', 'amber', 'rose', 'sky', 'orange']),
  fontSize: z.enum(['sm', 'md', 'lg']),
  reduceMotion: z.boolean()
});

const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(8).max(200)
});

export async function attachUser(req, _res, next) {
  try {
    const token = req.cookies?.[config.cookieName];
    if (!token) return next();
    const userId = verifyToken(token);
    if (!userId) return next();
    const user = await get('SELECT * FROM users WHERE id = ?', [userId]);
    if (user) req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in to continue.' });
  next();
}

export function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in to continue.' });
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin access required.' });
  next();
}

export function requireAuthPage(req, res, next) {
  if (!req.user) {
    const nextPath = encodeURIComponent(req.originalUrl || '/chat');
    return res.redirect(`/login?next=${nextPath}`);
  }
  next();
}

export function requireAdminPage(req, res, next) {
  if (!req.user) return res.redirect(`/login?next=${encodeURIComponent('/admin')}`);
  if (req.user.role !== 'admin') return res.redirect('/chat');
  next();
}

export function redirectIfAuth(req, res, next) {
  if (req.user) return res.redirect('/chat');
  next();
}

function setAuthCookie(res, userId) {
  res.cookie(config.cookieName, signToken(userId), {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    maxAge: config.cookieMaxAgeMs,
    path: '/'
  });
}

function clearAuthCookie(res) {
  res.clearCookie(config.cookieName, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    path: '/'
  });
}

export async function signup(req, res) {
  const data = signupSchema.parse(req.body || {});
  const existing = await get('SELECT id FROM users WHERE email = ?', [data.email]);
  if (existing) {
    return res.status(409).json({ error: 'An account with this email already exists.' });
  }

  const id = randomId();
  const passwordHash = await hashPassword(data.password);
  const createdAt = new Date().toISOString();

  await run(
    `INSERT INTO users (id, name, email, password_hash, role, theme, accent, font_size, reduce_motion, created_at)
     VALUES (?, ?, ?, ?, 'user', 'dark', 'chrome', 'md', 0, ?)`,
    [id, data.name, data.email, passwordHash, createdAt]
  );

  setAuthCookie(res, id);
  const user = await get('SELECT * FROM users WHERE id = ?', [id]);
  res.status(201).json({ user: publicUser(user) });
}

export async function login(req, res) {
  const data = loginSchema.parse(req.body || {});
  const user = await get('SELECT * FROM users WHERE email = ?', [data.email]);
  if (!user || !(await verifyPassword(data.password, user.password_hash))) {
    return res.status(401).json({ error: 'Incorrect email or password.' });
  }

  setAuthCookie(res, user.id);
  res.json({ user: publicUser(user) });
}

export async function logout(_req, res) {
  clearAuthCookie(res);
  res.json({ ok: true });
}

export function logoutPage(_req, res) {
  clearAuthCookie(res);
  res.redirect('/');
}

export async function me(req, res) {
  res.json({ user: publicUser(req.user) });
}

export async function updateProfile(req, res) {
  const data = profileSchema.parse(req.body || {});
  await run('UPDATE users SET name = ? WHERE id = ?', [data.name, req.user.id]);
  const user = await get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  res.json({ user: publicUser(user) });
}

export async function updateAvatar(req, res) {
  const data = avatarSchema.parse(req.body || {});
  const avatar = data.avatar || null;

  if (avatar && !AVATAR_DATA_URL.test(avatar)) {
    return res.status(400).json({ error: 'That image could not be used as a profile picture.' });
  }

  await run('UPDATE users SET avatar = ? WHERE id = ?', [avatar, req.user.id]);
  const user = await get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  res.json({ user: publicUser(user) });
}

export async function updatePreferences(req, res) {
  const data = preferencesSchema.parse(req.body || {});
  await run(
    'UPDATE users SET theme = ?, accent = ?, font_size = ?, reduce_motion = ? WHERE id = ?',
    [data.theme, data.accent, data.fontSize, data.reduceMotion ? 1 : 0, req.user.id]
  );
  const user = await get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  res.json({ user: publicUser(user) });
}

export async function changePassword(req, res) {
  const data = passwordSchema.parse(req.body || {});
  const ok = await verifyPassword(data.currentPassword, req.user.password_hash);
  if (!ok) return res.status(400).json({ error: 'Your current password is incorrect.' });

  const hash = await hashPassword(data.newPassword);
  await run('UPDATE users SET password_hash = ? WHERE id = ?', [hash, req.user.id]);
  res.json({ ok: true });
}

