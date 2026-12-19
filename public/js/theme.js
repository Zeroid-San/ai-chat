/* NovaAI — theme + appearance manager */

const KEYS = {
  theme: 'nova.theme',
  accent: 'nova.accent',
  size: 'nova.size',
  motion: 'nova.motion'
};

export const ACCENTS = ['chrome', 'chatgpt', 'cyan', 'violet', 'emerald', 'amber', 'rose', 'sky', 'orange'];
export const THEMES = ['dark', 'light', 'system'];
export const SIZES = ['sm', 'md', 'lg'];

const media = window.matchMedia('(prefers-color-scheme: light)');

export function readLocal() {
  return {
    theme: localStorage.getItem(KEYS.theme) || 'dark',
    accent: localStorage.getItem(KEYS.accent) || 'chrome',
    size: localStorage.getItem(KEYS.size) || 'md',
    motion: localStorage.getItem(KEYS.motion) || 'system'
  };
}

export function writeLocal(prefs = {}) {
  if (prefs.theme) localStorage.setItem(KEYS.theme, prefs.theme);
  if (prefs.accent) localStorage.setItem(KEYS.accent, prefs.accent);
  if (prefs.size) localStorage.setItem(KEYS.size, prefs.size);
  if (prefs.motion) localStorage.setItem(KEYS.motion, prefs.motion);
}

export function resolveTheme(theme) {
  if (theme === 'system') return media.matches ? 'light' : 'dark';
  return theme === 'light' ? 'light' : 'dark';
}

export function applyPrefs(prefs = {}) {
  const merged = { ...readLocal(), ...prefs };
  const root = document.documentElement;
  root.dataset.theme = resolveTheme(merged.theme);
  root.dataset.themeChoice = merged.theme;
  root.dataset.accent = ACCENTS.includes(merged.accent) ? merged.accent : 'chrome';
  root.dataset.size = SIZES.includes(merged.size) ? merged.size : 'md';
  if (merged.motion === 'reduce') root.dataset.motion = 'reduce';
  else root.removeAttribute('data-motion');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = root.dataset.theme === 'light' ? '#ffffff' : '#212121';
  return merged;
}

/* Cross-fade the whole interface for one short beat when the theme changes. */
let animTimer = 0;
export function flashThemeTransition() {
  const root = document.documentElement;
  root.classList.add('theme-anim');
  window.clearTimeout(animTimer);
  animTimer = window.setTimeout(() => root.classList.remove('theme-anim'), 480);
}

export function setTheme(theme) {
  const prefs = applyPrefs({ theme });
  writeLocal({ theme });
  return prefs;
}

export function toggleTheme() {
  const current = resolveTheme(readLocal().theme);
  flashThemeTransition();
  return setTheme(current === 'dark' ? 'light' : 'dark');
}

/** Apply a user record coming from the server (theme, accent, fontSize, reduceMotion). */
export function applyUser(user) {
  if (!user) return readLocal();
  const prefs = {
    theme: user.theme || 'dark',
    accent: user.accent || 'chrome',
    size: user.fontSize || 'md',
    motion: user.reduceMotion ? 'reduce' : 'system'
  };
  writeLocal(prefs);
  return applyPrefs(prefs);
}

export function initTheme(user = null) {
  applyPrefs(user ? {
    theme: user.theme || readLocal().theme,
    accent: user.accent || readLocal().accent,
    size: user.fontSize || readLocal().size,
    motion: user.reduceMotion ? 'reduce' : 'system'
  } : {});
  if (!window.__novaThemeBound) {
    window.__novaThemeBound = true;
    media.addEventListener('change', () => {
      if (readLocal().theme === 'system') applyPrefs({});
    });
  }
}

