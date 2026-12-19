import { api, icon, qs, qsa } from './ui.js';
import { initTheme, toggleTheme, resolveTheme } from './theme.js';
import { navigate } from './motion.js?v=20261211a';

initTheme();

const page = document.body.dataset.authPage;
const form = qs(page === 'signup' ? '#signup-form' : '#login-form');
const submitBtn = qs('#auth-submit');
const errorEl = qs('#auth-error');

/* ----------------------------- Theme toggle ---------------------------- */
const themeBtn = qs('[data-theme-toggle]');
function renderThemeIcon() {
  if (!themeBtn) return;
  const dark = resolveTheme(document.documentElement.dataset.themeChoice) === 'dark';
  themeBtn.innerHTML = icon(dark ? 'sun' : 'moon', 18);
  themeBtn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
}
renderThemeIcon();
themeBtn?.addEventListener('click', () => {
  toggleTheme();
  renderThemeIcon();
});

/* -------------------------------- Site name ---------------------------- */
api('/api/public/settings')
  .then(({ settings }) => {
    if (!settings?.siteName) return;
    qsa('[data-site-name]').forEach((el) => {
      el.textContent = settings.siteName;
    });
    const authHeading = qs('.auth-head h1');
    if (authHeading && page === 'login') authHeading.textContent = `Log in to ${settings.siteName}`;
    if (authHeading && page === 'signup') authHeading.textContent = 'Create your account';
  })
  .catch(() => {});

/* ---------------------------- Password toggle -------------------------- */
qsa('[data-toggle-password]').forEach((button) => {
  button.addEventListener('click', () => {
    const input = button.closest('.password-wrap')?.querySelector('input');
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    button.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    button.style.color = show ? 'var(--accent)' : '';
  });
});

/* --------------------------- Password strength ------------------------- */
const passwordInput = qs('#password');
const strengthEl = qs('#strength');

function scorePassword(value) {
  let score = 0;
  if (!value) return 0;
  if (value.length >= 8) score += 1;
  if (value.length >= 12) score += 1;
  if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score += 1;
  if (/\d/.test(value) && /[^A-Za-z0-9]/.test(value)) score += 1;
  return Math.min(4, score);
}

passwordInput?.addEventListener('input', () => {
  if (!strengthEl) return;
  strengthEl.dataset.level = String(scorePassword(passwordInput.value));
});

/* ------------------------------- Helpers ------------------------------- */
function setError(message) {
  if (errorEl) errorEl.textContent = message || '';
}

function setBusy(busy, label) {
  if (!submitBtn) return;
  const text = submitBtn.querySelector('span');
  if (busy) {
    submitBtn.dataset.label = submitBtn.dataset.label || text?.textContent || '';
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span class="spinner" style="width:16px;height:16px;border-width:2px;border-top-color:#041019"></span>';
  } else {
    submitBtn.disabled = false;
    submitBtn.innerHTML = `<span>${label || submitBtn.dataset.label || 'Continue'}</span>`;
  }
}

function safeNextPath() {
  const next = new URLSearchParams(window.location.search).get('next');
  if (next && next.startsWith('/') && !next.startsWith('//')) return next;
  return '/chat';
}

/* --------------------------- Page transitions -------------------------- */
let leaving = false;

function leaveTo(url) {
  if (leaving) return;
  leaving = true;
  document.body.classList.add('auth-leaving');
  // The shared curtain closes over the form, then the next page opens.
  navigate(url);
  // If a navigation is blocked (for example by an extension), bring the page
  // back instead of leaving the visitor on a faded-out form.
  window.setTimeout(() => document.body.classList.remove('auth-leaving'), 1600);
}

/* Every in-page link fades the panel out first, including social sign-in and
   the "Create an account" switch, so navigation never snaps. */
qsa('a[href]').forEach((link) => {
  link.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const raw = link.getAttribute('href') || '';
    if (!raw || raw.startsWith('#') || raw.startsWith('mailto:') || raw.startsWith('tel:')) return;
    if (link.target === '_blank' || link.hasAttribute('download')) return;
    event.preventDefault();
    leaveTo(link.href);
  });
});

/* -------------------------------- Submit ------------------------------- */
form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  setError('');

  const data = new FormData(form);
  const email = String(data.get('email') || '').trim();
  const password = String(data.get('password') || '');

  if (!email) return setError('Enter your email address.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setError('That email address looks incomplete.');
  if (!password) return setError('Enter your password.');
  if (page === 'signup' && password.length < 8) return setError('Use at least 8 characters for your password.');

  const payload = { email, password };

  if (page === 'signup') {
    const name = String(data.get('name') || '').trim();
    if (name.length < 2) return setError('Please enter your full name.');
    if (!data.get('terms')) return setError('Please accept the usage note to continue.');
    payload.name = name;
  }

  setBusy(true);
  try {
    await api(page === 'signup' ? '/api/auth/signup' : '/api/auth/login', {
      method: 'POST',
      body: payload
    });
    leaveTo(page === 'signup' ? '/chat' : safeNextPath());
  } catch (err) {
    setBusy(false);
    setError(err.message || 'Something went wrong. Please try again.');
    form.querySelector('input')?.focus();
  }
});

/* ------------------------------ OAuth links ---------------------------- */
const oauthNext = new URLSearchParams(window.location.search).get('next');
qsa('[data-oauth]').forEach((link) => {
  if (oauthNext) link.href = `${link.getAttribute('href')}?next=${encodeURIComponent(oauthNext)}`;
});

const oauthNote = qs('#oauth-note');
const oauthError = new URLSearchParams(window.location.search).get('oauth');
if (oauthError && oauthNote) {
  const messages = {
    unconfigured: 'Social sign-in is not configured yet. Use email and password, or ask the site owner to add OAuth credentials.',
    denied: 'Sign-in was cancelled.',
    state: 'That sign-in link expired. Please try again.',
    failed: 'Social sign-in could not be completed. Please try again.'
  };
  oauthNote.hidden = false;
  oauthNote.textContent = messages[oauthError] || messages.failed;
}

qs('input')?.focus({ preventScroll: true });
