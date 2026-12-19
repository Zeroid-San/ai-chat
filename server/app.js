import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import { rateLimit } from 'express-rate-limit';

import { config } from './config.js';
import { initDb, loadState, saveState, storageBackend } from './db.js';
import { initAnalytics, trackAnalytics, adminAnalytics } from './analytics.js';
import { PROVIDERS, PROVIDER_GROUPS, publicProvider } from './providers.js';
import {
  attachUser,
  requireAuth,
  requireAdmin,
  requireAuthPage,
  requireAdminPage,
  redirectIfAuth,
  signup,
  login,
  logout,
  logoutPage,
  me,
  updateProfile,
  updateAvatar,
  updatePreferences,
  changePassword
} from './auth.js';
import { fetchAvatar, searchAvatars } from './avatar.js';
import { listPhotos, createPhoto, deletePhoto, photoAsAvatar } from './photos.js';
import { createReport, adminReports, adminUpdateReport, adminDeleteReport } from './reports.js';
import { ensureAdmin } from './seed.js';
import { oauthCallback, oauthStart } from './oauth.js';
import { ensureProviders, ensureSettings, getPublicSettings } from './settings.js';
import { analyzeImport, applyImport } from './import.js';
import {
  listChats,
  createChat,
  getChat,
  renameChat,
  deleteChat,
  chatStream
} from './chat.js';
import {
  getAdminSettings,
  putAdminSettings,
  testAdminProvider,
  adminProviders,
  adminCreateProvider,
  adminUpdateProvider,
  adminDeleteProvider,
  adminActivateProvider,
  adminTestSavedProvider,
  adminStorage,
  adminPruneStorage,
  adminStats
} from './admin.js';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(moduleDir, '..', 'public');

export const app = express();
app.disable('x-powered-by');
// The platform proxy (Cloudflare on Antideploy) terminates TLS and may rewrite
// the Host header, so all of it is trusted here. This keeps client IPs, the
// https scheme and the public hostname correct.
app.set('trust proxy', true);

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'https:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"]
      }
    },
    crossOriginEmbedderPolicy: false
  })
);

// Compress responses locally. Production sits behind the platform proxy, but
// compression is still useful for the JSON and streamed HTML responses.
app.use(compression());
app.use(cookieParser());
// Import previews can carry a whole export, so those two routes get a larger
// JSON ceiling. Archives arrive as base64 (about 33% larger than the file), so
// the parser has to allow more than the 32 MB archive ceiling. These routes run
// before the global 2 MB parser so the body is not rejected early;
// express.json skips a body that is already parsed.
app.use(
  ['/api/admin/import/analyze', '/api/admin/import/apply'],
  express.json({ limit: '48mb' })
);
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: false, limit: '200kb' }));
if (!config.isProd) app.use(morgan('dev'));

// CSRF guard. Every state-changing request must carry the custom header the
// frontend fetch helper sets; a cross-site form cannot send it, and a
// cross-site fetch would need a preflight this app never approves.
//
// The Origin header is also checked when APP_ORIGIN is configured, which pins
// the app to its public address no matter what the platform proxy does to the
// Host header.
const pinnedOrigins = new Set(
  String(process.env.APP_ORIGIN || '')
    .split(',')
    .map((value) => {
      try {
        return new URL(value.trim()).host.toLowerCase();
      } catch {
        return '';
      }
    })
    .filter(Boolean)
);

app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('x-nova-request') !== '1') {
    return res.status(403).json({ error: 'Missing request header.' });
  }
  const origin = req.get('origin');
  if (origin && pinnedOrigins.size) {
    try {
      if (!pinnedOrigins.has(new URL(origin).host.toLowerCase())) {
        return res.status(403).json({ error: 'Invalid request origin.' });
      }
    } catch {
      return res.status(403).json({ error: 'Invalid request origin.' });
    }
  }
  next();
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 40,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  // The platform proxy is trusted on purpose; its IP chain is the only one we
  // can see, so the permissive-proxy warning does not apply.
  validate: { trustProxy: false },
  message: { error: 'Too many attempts. Please wait a few minutes and try again.' }
});

const chatLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 50,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  validate: { trustProxy: false },
  message: { error: 'You are sending messages too quickly. Please slow down.' }
});

const avatarLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 40,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  validate: { trustProxy: false },
  message: { error: 'Too many image requests. Please wait a moment.' }
});

const photoLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 12,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  validate: { trustProxy: false },
  message: { error: 'You have created a lot of photos. Please wait a few minutes.' }
});

const reportLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 12,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  validate: { trustProxy: false },
  message: { error: 'You have sent several reports already. Please wait a few minutes.' }
});

const importLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  validate: { trustProxy: false },
  message: { error: 'You have run several imports already. Please wait a few minutes.' }
});

app.use(attachUser);
app.use(trackAnalytics);

/* ----------------------------- Public API ----------------------------- */
app.get('/api/health', (_req, res) =>
  res.json({ ok: true, name: 'NovaAI', storage: storageBackend })
);

app.get('/api/public/settings', async (_req, res) => {
  res.json({ settings: await getPublicSettings() });
});

app.get('/api/providers', (_req, res) => {
  res.json({
    groups: PROVIDER_GROUPS,
    providers: PROVIDERS.map(publicProvider)
  });
});

app.get('/api/auth/me', me);
app.post('/api/auth/signup', authLimiter, signup);
app.post('/api/auth/login', authLimiter, login);
app.post('/api/auth/logout', logout);
app.get('/api/auth/oauth/:provider', authLimiter, oauthStart);
app.get('/api/auth/oauth/:provider/callback', oauthCallback);
app.get('/api/logout', logoutPage);
app.get('/logout', logoutPage);

/* --------------------------- Account settings -------------------------- */
app.put('/api/me/profile', requireAuth, updateProfile);
app.put('/api/me/avatar', requireAuth, updateAvatar);
app.put('/api/me/preferences', requireAuth, updatePreferences);
app.put('/api/me/password', requireAuth, changePassword);

/* --------------------------- Profile pictures -------------------------- */
app.get('/api/avatar/search', requireAuth, avatarLimiter, searchAvatars);
app.post('/api/avatar/fetch', requireAuth, avatarLimiter, fetchAvatar);

/* ------------------------------- Photos -------------------------------- */
app.get('/api/photos', requireAuth, listPhotos);
app.post('/api/photos', requireAuth, photoLimiter, createPhoto);
app.delete('/api/photos/:id', requireAuth, deletePhoto);
app.post('/api/photos/:id/avatar', requireAuth, avatarLimiter, photoAsAvatar);

/* ------------------------------ Reports -------------------------------- */
app.post('/api/reports', requireAuth, reportLimiter, createReport);

/* ------------------------------- Chats -------------------------------- */
app.get('/api/chats', requireAuth, listChats);
app.post('/api/chats', requireAuth, createChat);
app.get('/api/chats/:id', requireAuth, getChat);
app.patch('/api/chats/:id', requireAuth, renameChat);
app.delete('/api/chats/:id', requireAuth, deleteChat);
app.post('/api/chat', requireAuth, chatLimiter, chatStream);

/* ------------------------------- Admin -------------------------------- */
app.get('/api/admin/settings', requireAdmin, getAdminSettings);
app.put('/api/admin/settings', requireAdmin, putAdminSettings);
app.post('/api/admin/test-provider', requireAdmin, testAdminProvider);
app.post('/api/admin/import/analyze', requireAdmin, importLimiter, analyzeImport);
app.post('/api/admin/import/apply', requireAdmin, importLimiter, applyImport);
app.get('/api/admin/providers', requireAdmin, adminProviders);
app.post('/api/admin/providers', requireAdmin, adminCreateProvider);
app.put('/api/admin/providers/:id', requireAdmin, adminUpdateProvider);
app.delete('/api/admin/providers/:id', requireAdmin, adminDeleteProvider);
app.post('/api/admin/providers/:id/activate', requireAdmin, adminActivateProvider);
app.post('/api/admin/providers/:id/test', requireAdmin, adminTestSavedProvider);
app.get('/api/admin/storage', requireAdmin, adminStorage);
app.post('/api/admin/storage/prune', requireAdmin, adminPruneStorage);
app.get('/api/admin/stats', requireAdmin, adminStats);
app.get('/api/admin/analytics', requireAdmin, adminAnalytics);
app.get('/api/admin/reports', requireAdmin, adminReports);
app.patch('/api/admin/reports/:id', requireAdmin, adminUpdateReport);
app.delete('/api/admin/reports/:id', requireAdmin, adminDeleteReport);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

/* ------------------------------- Pages -------------------------------- */
const page = (name) => path.join(publicDir, name);

app.get('/', (_req, res) => res.sendFile(page('index.html')));
app.get('/login', redirectIfAuth, (_req, res) => res.sendFile(page('login.html')));
app.get('/signup', redirectIfAuth, (_req, res) => res.sendFile(page('signup.html')));
app.get('/chat', requireAuthPage, (_req, res) => res.sendFile(page('chat.html')));
app.get('/skills', (_req, res) => res.sendFile(page('skills.html')));
// Convenience alias for people who type /skill.
app.get('/skill', (_req, res) => res.redirect('/skills'));
app.get('/photos', requireAuthPage, (_req, res) => res.sendFile(page('photos.html')));
app.get('/settings', requireAuthPage, (_req, res) => res.sendFile(page('settings.html')));
app.get('/privacy', (_req, res) => res.sendFile(page('privacy.html')));
app.get('/terms', (_req, res) => res.sendFile(page('terms.html')));
app.get('/admin', requireAdminPage, (_req, res) => res.sendFile(page('admin.html')));

app.use(express.static(publicDir, { index: false, maxAge: config.isProd ? '1h' : 0 }));

app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'Not found.' });
  }
  res.redirect('/');
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  if (err?.name === 'ZodError') {
    const issue = err.issues?.[0];
    const message = issue ? `${issue.path.join('.') || 'Input'}: ${issue.message}` : 'Invalid input.';
    return res.status(400).json({ error: message });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON body.' });
  }
  if (err?.type === 'entity.too.large') {
    const isImport = String(req.path || '').startsWith('/api/admin/import/');
    return res.status(413).json({
      error: isImport
        ? 'That import is larger than 48 MB. Export a smaller archive or split the file.'
        : 'That file is larger than 5 MB. Split it or export a smaller range.'
    });
  }
  console.error('[server]', err);
  if (res.headersSent) return res.end();
  res.status(500).json({ error: 'Something went wrong on the server.' });
});

/**
 * Load the database and seed it the first time it is created.
 * Called once at container boot.
 */
export async function initialize() {
  if (config.isProd && !/^postgres(ql)?:\/\//i.test(config.databaseUrl)) {    throw new Error(
      'Production needs a durable database. Set DATABASE_URL to a Postgres URL ' +
        '(Antideploy provisions one and injects it automatically).'
    );
  }

  await loadState();
  // Each statement is idempotent, so this is safe on a fresh database and on
  // every container boot.
  await initDb();
  await initAnalytics();
  await ensureAdmin();
  await ensureSettings();
  await ensureProviders();
  await saveState();
}
