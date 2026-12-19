import { api, toast, qs, qsa, paintAvatar, debounce } from './ui.js';
import { initTheme, applyPrefs, applyUser, writeLocal, readLocal, resolveTheme, flashThemeTransition, ACCENTS, SIZES } from './theme.js';
import { navigate } from './motion.js?v=20261211a';

initTheme();

const state = {
  user: null,
  prefs: null
};

/* Remember exactly what we last saved. A stray click handler (or any code that
   calls commit without changing a preference) must never re-save or toast. */
let savedKey = '';
function prefsKey(prefs) {
  return [prefs.theme, prefs.accent, prefs.size, Boolean(prefs.motion)].join('|');
}

/* ------------------------------- Boot ---------------------------------- */

async function boot() {
  try {
    const { user } = await api('/api/auth/me');
    if (!user) throw new Error('not signed in');
    state.user = user;
  } catch {
    navigate('/login?next=%2Fsettings');
    return;
  }

  applyUser(state.user);
  state.prefs = {
    theme: state.user.theme || 'dark',
    accent: state.user.accent || 'chrome',
    size: state.user.fontSize || 'md',
    motion: Boolean(state.user.reduceMotion)
  };
  savedKey = prefsKey(state.prefs);

  renderUser();
  syncControls();
  bindTabs();
  bindAppearance();
  bindProfile();
  bindPassword();
  loadSiteName();

  if (new URLSearchParams(window.location.search).get('avatar') === 'library') {
    showAvatarPanel('library');
  }
}

function renderUser() {
  const user = state.user;
  const avatar = qs('#settings-avatar');
  const name = qs('#settings-name');
  const email = qs('#settings-email');
  paintAvatar(avatar, user);
  if (name) name.textContent = user.name;
  if (email) email.textContent = user.email;

  const profileAvatar = qs('#profile-avatar');
  const displayName = qs('#profile-display-name');
  const nameInput = qs('#profile-name');
  const emailInput = qs('#profile-email');
  paintAvatar(profileAvatar, user);
  if (displayName) displayName.textContent = user.name;
  if (nameInput) nameInput.value = user.name;
  if (emailInput) emailInput.value = user.email;

  // Admin console is for administrators only. The card ships hidden so it can
  // never flash for a normal account before this runs.
  const adminCard = qs('#admin-card');
  if (adminCard) adminCard.hidden = user.role !== 'admin';
}

async function loadSiteName() {
  try {
    const { settings } = await api('/api/public/settings');
    qsa('[data-site-name]').forEach((node) => {
      node.textContent = settings.siteName || 'NovaAI';
    });
    document.title = `Settings — ${settings.siteName || 'NovaAI'}`;
  } catch {
    /* ignore */
  }
}

/* ----------------------------- Tab routing ----------------------------- */

function bindTabs() {
  const tabs = qsa('[data-tab]');
  const sections = qsa('.settings-section');

  const activate = (id) => {
    const target = sections.find((section) => section.id === id) ? id : 'appearance';
    tabs.forEach((tab) => tab.classList.toggle('active', tab.dataset.tab === target));
    sections.forEach((section) => section.classList.toggle('active', section.id === target));
    if (window.location.hash !== `#${target}`) {
      history.replaceState(null, '', `#${target}`);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  tabs.forEach((tab) => {
    tab.addEventListener('click', (event) => {
      event.preventDefault();
      activate(tab.dataset.tab);
    });
  });

  const initial = window.location.hash.replace('#', '') || 'appearance';
  activate(initial);
  window.addEventListener('hashchange', () => {
    activate(window.location.hash.replace('#', ''));
  });
}

/* ---------------------------- Appearance ------------------------------- */

function syncControls() {
  const prefs = state.prefs;

  // Scope these to the option groups. The <html> element also carries
  // data-theme-choice (set by theme.js), so a document-wide selector would
  // bind a click handler to the page itself and save on every click.
  qsa('#theme-options [data-theme-choice]').forEach((button) => {
    button.classList.toggle('active', button.dataset.themeChoice === prefs.theme);
  });
  qsa('#accent-options [data-accent-choice]').forEach((button) => {
    button.classList.toggle('active', button.dataset.accentChoice === prefs.accent);
  });
  qsa('#size-options [data-size-choice]').forEach((button) => {
    button.classList.toggle('active', button.dataset.sizeChoice === prefs.size);
  });
  const motion = qs('#motion-toggle');
  if (motion) motion.checked = prefs.motion;

  const status = qs('#theme-status');
  if (status) {
    const resolved = resolveTheme(prefs.theme);
    status.textContent =
      prefs.theme === 'system'
        ? `Following your device — currently ${resolved}.`
        : `Using the ${resolved} theme.`;
  }
}

const persist = debounce(async () => {
  try {
    await api('/api/me/preferences', {
      method: 'PUT',
      body: {
        theme: state.prefs.theme,
        accent: state.prefs.accent,
        fontSize: state.prefs.size,
        reduceMotion: state.prefs.motion
      }
    });
  } catch (err) {
    if (err.status === 401) {
      navigate('/login?next=%2Fsettings');
      return;
    }
    toast('Could not save your preferences.', 'error');
  }
}, 420);

function commit({ silent = false } = {}) {
  // Nothing actually changed — don't persist, flash or toast.
  if (prefsKey(state.prefs) === savedKey) return;

  const local = {
    theme: state.prefs.theme,
    accent: state.prefs.accent,
    size: state.prefs.size,
    motion: state.prefs.motion ? 'reduce' : 'system'
  };
  const previousTheme = document.documentElement.dataset.themeChoice;
  const previousAccent = document.documentElement.dataset.accent;
  if (previousTheme !== local.theme || previousAccent !== local.accent) flashThemeTransition();
  savedKey = prefsKey(state.prefs);
  writeLocal(local);
  applyPrefs(local);
  syncControls();
  persist();
  if (!silent) {
    const label = local.theme === 'system' ? 'System theme saved.' : 'Appearance saved.';
    toast(label, 'success', 1800);
  }
}

function bindAppearance() {
  qsa('#theme-options [data-theme-choice]').forEach((button) => {
    button.addEventListener('click', () => {
      state.prefs.theme = button.dataset.themeChoice;
      commit();
    });
  });

  qsa('#accent-options [data-accent-choice]').forEach((button) => {
    button.addEventListener('click', () => {
      const accent = button.dataset.accentChoice;
      if (!ACCENTS.includes(accent)) return;
      state.prefs.accent = accent;
      commit();
    });
  });

  qsa('#size-options [data-size-choice]').forEach((button) => {
    button.addEventListener('click', () => {
      const size = button.dataset.sizeChoice;
      if (!SIZES.includes(size)) return;
      state.prefs.size = size;
      commit();
    });
  });

  qs('#motion-toggle')?.addEventListener('change', (event) => {
    state.prefs.motion = event.target.checked;
    commit();
  });

  /* Live theme toggle if the user has the shortcut in the top bar */
  qs('[data-theme-toggle]')?.addEventListener('click', () => {
    const current = resolveTheme(state.prefs.theme);
    state.prefs.theme = current === 'dark' ? 'light' : 'dark';
    commit();
  });
}

/* ------------------------------- Profile ------------------------------- */

function bindProfile() {
  const form = qs('#profile-form');
  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = qs('#profile-name')?.value.trim();
    const status = qs('#profile-status');
    if (!name || name.length < 2) {
      toast('Please enter your full name.', 'error');
      return;
    }

    const button = qs('#profile-save');
    if (button) button.disabled = true;
    try {
      const { user } = await api('/api/me/profile', { method: 'PUT', body: { name } });
      state.user = user;
      renderUser();
      if (status) {
        status.textContent = 'Saved';
        setTimeout(() => {
          status.textContent = '';
        }, 2200);
      }
      toast('Profile updated.', 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      if (button) button.disabled = false;
    }
  });

  bindAvatarPicker();
}

/* --------------------------- Profile pictures --------------------------- */

const LIBRARY = [
  { style: 'personas', seeds: ['Nova', 'Aurora', 'Kai', 'Mira', 'Theo', 'Zara'] },
  { style: 'adventurer', seeds: ['Sky', 'Rowan', 'Luna', 'Finn', 'Iris', 'Milo'] },
  { style: 'notionists', seeds: ['Ash', 'Noor', 'Remy', 'Sage', 'Yuki', 'Ezra'] },
  { style: 'bottts', seeds: ['Bolt', 'Pixel', 'Echo', 'Nano', 'Volt', 'Orbit'] },
  { style: 'fun-emoji', seeds: ['Happy', 'Cool', 'Wink', 'Chill', 'Bright', 'Sunny'] },
  { style: 'lorelei', seeds: ['Ada', 'Elio', 'June', 'Nico', 'Rhea', 'Sol'] }
];

function dicebearUrl(style, seed) {
  return `https://api.dicebear.com/9.x/${style}/svg?seed=${encodeURIComponent(seed)}&size=256`;
}

async function saveAvatar(avatar) {
  const { user } = await api('/api/me/avatar', { method: 'PUT', body: { avatar } });
  state.user = user;
  renderUser();
  closeAvatarPanels();
  toast(avatar ? 'Profile picture updated.' : 'Profile picture reset.', 'success');
}

function showAvatarPanel(which) {
  const tools = qs('#avatar-tools');
  const library = qs('#avatar-library-panel');
  const search = qs('#avatar-search-panel');
  if (!tools) return;
  tools.hidden = false;
  if (library) library.hidden = which !== 'library';
  if (search) search.hidden = which !== 'search';
  if (which === 'library') renderLibrary();
  if (which === 'search') qs('#avatar-search-input')?.focus();
}

function closeAvatarPanels() {
  const tools = qs('#avatar-tools');
  if (tools) tools.hidden = true;
  const library = qs('#avatar-library-panel');
  const search = qs('#avatar-search-panel');
  if (library) library.hidden = true;
  if (search) search.hidden = true;
}

function choiceButton(src, label, onPick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'avatar-choice';
  button.title = label;
  button.setAttribute('aria-label', label);

  const img = document.createElement('img');
  img.src = src;
  img.alt = '';
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  button.appendChild(img);

  button.addEventListener('click', async () => {
    if (button.disabled) return;
    button.disabled = true;
    button.classList.add('loading');
    try {
      await onPick();
    } catch (err) {
      toast(err.message || 'Could not use that image.', 'error');
    } finally {
      button.disabled = false;
      button.classList.remove('loading');
    }
  });

  return button;
}

function renderLibrary() {
  const grid = qs('#avatar-grid');
  if (!grid || grid.childElementCount) return;
  LIBRARY.forEach(({ style, seeds }) => {
    seeds.forEach((seed) => {
      grid.appendChild(
        choiceButton(dicebearUrl(style, seed), `${style} avatar ${seed}`, async () => {
          const { dataUrl } = await api('/api/avatar/fetch', {
            method: 'POST',
            body: { source: 'dicebear', style, seed }
          });
          await saveAvatar(dataUrl);
        })
      );
    });
  });
}

async function searchWeb(query) {
  const status = qs('#avatar-search-status');
  const grid = qs('#avatar-results');
  if (!grid) return;
  if (!query) {
    if (status) status.textContent = 'Type something to search for.';
    return;
  }

  if (status) status.textContent = 'Searching…';
  grid.innerHTML = '';

  try {
    const { results } = await api(`/api/avatar/search?q=${encodeURIComponent(query)}`);
    if (!results.length) {
      if (status) status.textContent = 'No pictures matched that search. Try another word.';
      return;
    }
    if (status) status.textContent = `${results.length} results — pick one to use.`;
    results.forEach((item) => {
      const button = choiceButton(item.thumbnail, item.title || 'Image result', async () => {
        const { dataUrl } = await api('/api/avatar/fetch', {
          method: 'POST',
          body: { source: item.source || 'wikimedia', id: item.id }
        });
        await saveAvatar(dataUrl);
      });
      const credit = [item.creator, item.license].filter(Boolean).join(' · ');
      if (credit) button.title = `${item.title || 'Image'} — ${credit}`;
      grid.appendChild(button);
    });
  } catch (err) {
    if (status) status.textContent = '';
    toast(err.message || 'Image search is unavailable right now.', 'error');
  }
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read that file.'));
    reader.readAsDataURL(file);
  });
}

async function fileToAvatar(file) {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file.');
  }
  if (file.type === 'image/svg+xml') {
    if (file.size > 200 * 1024) throw new Error('That SVG is too large. Try a smaller one.');
    return readFileAsDataUrl(file);
  }

  const bitmap = await createImageBitmap(file);
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');

  const scale = Math.max(size / bitmap.width, size / bitmap.height);
  const width = bitmap.width * scale;
  const height = bitmap.height * scale;
  context.drawImage(bitmap, (size - width) / 2, (size - height) / 2, width, height);
  bitmap.close?.();

  return canvas.toDataURL('image/jpeg', 0.9);
}

function bindAvatarPicker() {
  qs('#avatar-upload-btn')?.addEventListener('click', () => qs('#avatar-file')?.click());
  qs('#avatar-library-btn')?.addEventListener('click', () => showAvatarPanel('library'));
  qs('#avatar-search-btn')?.addEventListener('click', () => showAvatarPanel('search'));
  qs('#profile-avatar')?.addEventListener('click', () => showAvatarPanel('library'));

  qsa('[data-close-avatar-panel]').forEach((button) => {
    button.addEventListener('click', closeAvatarPanels);
  });

  qs('#avatar-file')?.addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const avatar = await fileToAvatar(file);
      await saveAvatar(avatar);
    } catch (err) {
      toast(err.message || 'Could not use that image.', 'error');
    }
  });

  qs('#avatar-reset')?.addEventListener('click', async () => {
    try {
      await saveAvatar(null);
    } catch (err) {
      toast(err.message || 'Could not reset your picture.', 'error');
    }
  });

  const submitSearch = () => searchWeb((qs('#avatar-search-input')?.value || '').trim());
  qs('#avatar-search-submit')?.addEventListener('click', submitSearch);
  qs('#avatar-search-input')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submitSearch();
    }
  });
  qsa('[data-avatar-query]').forEach((button) => {
    button.addEventListener('click', () => {
      const input = qs('#avatar-search-input');
      if (input) input.value = button.dataset.avatarQuery || '';
      submitSearch();
    });
  });
}

/* ------------------------------- Password ------------------------------- */

function scorePassword(value) {
  let score = 0;
  if (!value) return 0;
  if (value.length >= 8) score += 1;
  if (value.length >= 12) score += 1;
  if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score += 1;
  if (/\d/.test(value) && /[^A-Za-z0-9]/.test(value)) score += 1;
  return Math.min(4, score);
}

function bindPassword() {
  const newPassword = qs('#new-password');
  const strength = qs('#pw-strength');
  newPassword?.addEventListener('input', () => {
    if (strength) strength.dataset.level = String(scorePassword(newPassword.value));
  });

  const form = qs('#password-form');
  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const current = qs('#current-password')?.value || '';
    const next = qs('#new-password')?.value || '';
    const confirm = qs('#confirm-password')?.value || '';
    const status = qs('#password-status');

    if (next.length < 8) return toast('Your new password needs at least 8 characters.', 'error');
    if (next !== confirm) return toast('The new passwords do not match.', 'error');

    const button = form.querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    try {
      await api('/api/me/password', {
        method: 'PUT',
        body: { currentPassword: current, newPassword: next }
      });
      form.reset();
      if (strength) strength.dataset.level = '0';
      if (status) {
        status.textContent = 'Password updated';
        setTimeout(() => {
          status.textContent = '';
        }, 2600);
      }
      toast('Password updated successfully.', 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      if (button) button.disabled = false;
    }
  });
}

/* -------------------------------- Logout -------------------------------- */

qs('#logout-btn')?.addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', { method: 'POST', body: {} });
  } catch {
    /* leave anyway */
  }
  navigate('/?loggedout=1');
});

boot();
