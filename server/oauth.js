import crypto from 'node:crypto';
import { config } from './config.js';
import { get, run } from './db.js';
import { hashPassword, randomId, signToken } from './security.js';

/**
 * Google and GitHub sign-in.
 *
 * Both flows are standard OAuth 2.0 authorization-code. Credentials live in the
 * environment so nothing secret ever reaches the browser:
 *   GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET
 *   GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET
 *
 * When a provider is not configured the button sends the visitor back to the
 * login page with a clear explanation instead of a dead end.
 */

const STATE_COOKIE = 'nova_oauth_state';
const STATE_TTL_MS = 10 * 60 * 1000;

export const oauthProviders = {
  google: {
    label: 'Google',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    scope: 'openid email profile',
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || ''
  },
  github: {
    label: 'GitHub',
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    scope: 'read:user user:email',
    clientId: process.env.GITHUB_CLIENT_ID || '',
    clientSecret: process.env.GITHUB_CLIENT_SECRET || ''
  }
};

function isConfigured(provider) {
  const entry = oauthProviders[provider];
  return Boolean(entry?.clientId && entry?.clientSecret);
}

function originFor(req) {
  const pinned = String(process.env.APP_ORIGIN || '')
    .split(',')[0]
    .trim()
    .replace(/\/+$/, '');
  if (pinned) return pinned;

  const proto = req.get('x-forwarded-proto')?.split(',')[0].trim() || req.protocol || 'https';
  const host =
    req.get('x-forwarded-host')?.split(',')[0].trim() ||
    req.get('x-original-host')?.split(',')[0].trim() ||
    req.get('host');
  return `${proto}://${host}`;
}

function redirectUri(req, provider) {
  return `${originFor(req)}/api/auth/oauth/${provider}/callback`;
}

function safeNext(value) {
  if (typeof value !== 'string') return '/chat';
  if (!value.startsWith('/') || value.startsWith('//')) return '/chat';
  return value;
}

function setStateCookie(res, payload) {
  res.cookie(STATE_COOKIE, payload, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    maxAge: STATE_TTL_MS,
    path: '/'
  });
}

function clearStateCookie(res) {
  res.clearCookie(STATE_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    path: '/'
  });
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

function failure(res, code) {
  clearStateCookie(res);
  res.redirect(`/login?oauth=${encodeURIComponent(code)}`);
}

export function oauthStart(req, res) {
  const provider = String(req.params.provider || '').toLowerCase();
  if (!oauthProviders[provider]) return res.redirect('/login?oauth=failed');

  if (!isConfigured(provider)) {
    return res.redirect(`/login?oauth=unconfigured&provider=${provider}`);
  }

  const state = crypto.randomBytes(24).toString('base64url');
  const next = safeNext(req.query.next);
  setStateCookie(res, JSON.stringify({ state, provider, next }));

  const params = new URLSearchParams({
    client_id: oauthProviders[provider].clientId,
    redirect_uri: redirectUri(req, provider),
    response_type: 'code',
    scope: oauthProviders[provider].scope,
    state
  });
  if (provider === 'google') {
    params.set('access_type', 'online');
    params.set('prompt', 'select_account');
    params.set('include_granted_scopes', 'true');
  } else {
    params.set('allow_signup', 'true');
  }

  res.redirect(`${oauthProviders[provider].authorizeUrl}?${params.toString()}`);
}

export async function oauthCallback(req, res) {
  const provider = String(req.params.provider || '').toLowerCase();
  if (!oauthProviders[provider] || !isConfigured(provider)) return failure(res, 'unconfigured');

  let stored = null;
  try {
    stored = JSON.parse(req.cookies?.[STATE_COOKIE] || 'null');
  } catch {
    stored = null;
  }

  const state = String(req.query.state || '');
  if (!stored || stored.provider !== provider || !state || stored.state !== state) {
    return failure(res, 'state');
  }
  if (req.query.error) return failure(res, 'denied');

  const code = String(req.query.code || '');
  if (!code) return failure(res, 'failed');

  let profile;
  try {
    profile =
      provider === 'google'
        ? await googleProfile(req, code)
        : await githubProfile(req, code);
  } catch (err) {
    console.error(`[oauth:${provider}]`, err.message);
    return failure(res, 'failed');
  }

  if (!profile?.email) return failure(res, 'failed');

  try {
    let user = await get('SELECT * FROM users WHERE email = ?', [profile.email]);
    if (!user) {
      const id = randomId();
      const unusable = await hashPassword(randomId() + randomId());
      await run(
        `INSERT INTO users (id, name, email, password_hash, role, theme, accent, font_size, reduce_motion, created_at)
         VALUES (?, ?, ?, ?, 'user', 'dark', 'chrome', 'md', 0, ?)`,
        [id, profile.name || profile.email.split('@')[0], profile.email, unusable, new Date().toISOString()]
      );
      user = await get('SELECT * FROM users WHERE id = ?', [id]);
    }

    setAuthCookie(res, user.id);
    clearStateCookie(res);
    res.redirect(safeNext(stored.next));
  } catch (err) {
    console.error('[oauth:save]', err.message);
    failure(res, 'failed');
  }
}

async function googleProfile(req, code) {
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: oauthProviders.google.clientId,
      client_secret: oauthProviders.google.clientSecret,
      redirect_uri: redirectUri(req, 'google'),
      grant_type: 'authorization_code'
    })
  });
  const token = await tokenRes.json();
  if (!tokenRes.ok || !token.access_token) {
    throw new Error(token.error_description || token.error || 'Token exchange failed');
  }

  const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${token.access_token}` }
  });
  const data = await userRes.json();
  if (!userRes.ok || !data.email) throw new Error('Could not read the Google profile');
  if (data.email_verified === false) throw new Error('The Google email is not verified');

  return {
    email: String(data.email).toLowerCase(),
    name: data.name || data.given_name || ''
  };
}

async function githubProfile(req, code) {
  const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json'
    },
    body: new URLSearchParams({
      code,
      client_id: oauthProviders.github.clientId,
      client_secret: oauthProviders.github.clientSecret,
      redirect_uri: redirectUri(req, 'github')
    })
  });
  const token = await tokenRes.json();
  if (!tokenRes.ok || !token.access_token) {
    throw new Error(token.error_description || token.error || 'Token exchange failed');
  }

  const headers = {
    Authorization: `Bearer ${token.access_token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'NovaAI'
  };
  const userRes = await fetch('https://api.github.com/user', { headers });
  const data = await userRes.json();
  if (!userRes.ok) throw new Error('Could not read the GitHub profile');

  let email = data.email ? String(data.email).toLowerCase() : '';
  if (!email) {
    const emailRes = await fetch('https://api.github.com/user/emails', { headers });
    if (emailRes.ok) {
      const emails = await emailRes.json();
      const primary = emails.find((item) => item.primary && item.verified) || emails.find((item) => item.verified);
      email = primary?.email ? String(primary.email).toLowerCase() : '';
    }
  }

  return {
    email,
    name: data.name || data.login || ''
  };
}

