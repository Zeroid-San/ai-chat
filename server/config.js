import 'dotenv/config';
import crypto from 'node:crypto';

const isProd = process.env.NODE_ENV === 'production';

function requiredInProd(name, fallback) {
  const value = process.env[name];
  if (value) return value;
  if (isProd) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  console.warn(`[config] ${name} is not set — using a development fallback. Do not use this in production.`);
  return fallback;
}

const sessionSecret = requiredInProd(
  'SESSION_SECRET',
  'nova-dev-session-secret-change-me-please'
);

const settingsSecret = requiredInProd(
  'SETTINGS_SECRET',
  'nova-dev-settings-secret-change-me-please'
);

export const config = {
  port: Number(process.env.PORT || 3000),
  isProd,
  sessionSecret,
  settingsSecret,
  cookieName: 'nova_token',
  cookieMaxAgeMs: 7 * 24 * 60 * 60 * 1000,
  databaseUrl: process.env.DATABASE_URL || 'file:data/nova.db',
  databaseAuthToken: process.env.DATABASE_AUTH_TOKEN || undefined,
  adminEmail: (process.env.ADMIN_EMAIL || 'yosecondaccho@gmail.com').trim().toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || '',
  defaultAdminHash:
    '$2b$10$mc.K/lIbRKNhQXoCWQnyb.El9u6UQaa5l.qkj6Kb3hZ7/zB6zkLbO',
  defaultAdminName: 'Shekhar Gnawali',
  defaultSystemPrompt:
    'You are NovaAI, a helpful, friendly and accurate AI assistant. Keep answers clear and concise, use markdown when it helps, and never invent facts.',
  siteName: 'NovaAI'
};

// Derive a stable 32-byte key for AES-256-GCM from the configured secret.
export const settingsKey = crypto.scryptSync(settingsSecret, 'nova-settings-v1', 32);
