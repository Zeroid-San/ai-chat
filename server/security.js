import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config, settingsKey } from './config.js';

export async function hashPassword(password) {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password, hash) {
  if (!hash) return false;
  return bcrypt.compare(password, hash);
}

/**
 * Accept keys pasted from docs or env files: trim, take the first line, drop
 * an `XAI_API_KEY=` style prefix, a `Bearer ` prefix, and wrapping quotes.
 */
export function normalizeApiKey(value) {
  if (typeof value !== 'string') return '';
  let key = value.trim();
  if (!key) return '';

  const firstLine = key.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
  key = firstLine || '';

  const env = key.match(/^[A-Z][A-Z0-9_]{1,39}\s*=\s*(.+)$/);
  if (env) key = env[1].trim();

  key = key.replace(/^bearer\s+/i, '');
  key = key.replace(/^["'`]+|["'`]+$/g, '').trim();
  return key;
}

export function encryptSecret(plainText) {
  if (!plainText) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', settingsKey, iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(payload) {
  if (!payload) return '';
  try {
    const [version, ivB64, tagB64, dataB64] = String(payload).split(':');
    if (version !== 'v1' || !ivB64 || !tagB64 || !dataB64) return '';
    const decipher = crypto.createDecipheriv('aes-256-gcm', settingsKey, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64')),
      decipher.final()
    ]).toString('utf8');
  } catch {
    return '';
  }
}

export function signToken(userId) {
  return jwt.sign({ sub: userId }, config.sessionSecret, { expiresIn: '7d' });
}

export function verifyToken(token) {
  try {
    const payload = jwt.verify(token, config.sessionSecret);
    return typeof payload === 'object' && payload.sub ? String(payload.sub) : null;
  } catch {
    return null;
  }
}

export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    avatar: user.avatar || null,
    role: user.role,
    theme: user.theme || 'dark',
    accent: user.accent || 'cyan',
    fontSize: user.font_size || 'md',
    reduceMotion: Boolean(user.reduce_motion),
    createdAt: user.created_at
  };
}

export function randomId() {
  return crypto.randomUUID();
}
