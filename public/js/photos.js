import { api, qs, qsa, toast } from './ui.js';
import { initTheme } from './theme.js';
import { navigate } from './motion.js?v=20261211a';

initTheme();

const state = {
  photos: [],
  aspect: 'square',
  busy: false
};

const el = {
  form: qs('#photo-form'),
  prompt: qs('#photo-prompt'),
  status: qs('#photo-status'),
  generate: qs('#photo-generate'),
  aspects: qs('#photo-aspects'),
  chars: qs('#photo-chars'),
  grid: qs('#photo-grid'),
  empty: qs('#photos-empty'),
  count: qs('#photo-count'),
  composer: qs('.photo-composer')
};

const ASPECT_LABEL = { square: 'Square', portrait: 'Portrait', landscape: 'Landscape' };

/* ------------------------------- Rendering ------------------------------ */

function setStatus(message, kind = '') {
  if (!el.status) return;
  el.status.textContent = message;
  el.status.className = `photo-status${kind ? ` ${kind}` : ''}`;
}

function photoCard(photo) {
  const card = document.createElement('article');
  card.className = 'photo-card';
  card.dataset.id = photo.id;

  const frame = document.createElement('a');
  frame.className = 'photo-frame';
  if (photo.height > photo.width) frame.classList.add('tall');
  if (photo.width > photo.height) frame.classList.add('wide');
  frame.href = photo.url;
  frame.target = '_blank';
  frame.rel = 'noopener noreferrer';
  frame.title = 'Open full size';

  const img = document.createElement('img');
  img.src = photo.url;
  img.alt = photo.prompt || 'Generated photo';
  img.loading = 'lazy';
  img.decoding = 'async';
  frame.appendChild(img);

  const body = document.createElement('div');
  body.className = 'photo-body';

  const prompt = document.createElement('p');
  prompt.className = 'photo-prompt';
  prompt.textContent = photo.prompt || 'Untitled photo';

  const actions = document.createElement('div');
  actions.className = 'photo-actions';

  const avatarBtn = document.createElement('button');
  avatarBtn.type = 'button';
  avatarBtn.className = 'btn btn-ghost btn-sm';
  avatarBtn.dataset.avatar = photo.id;
  avatarBtn.textContent = 'Use as avatar';

  const downloadBtn = document.createElement('button');
  downloadBtn.type = 'button';
  downloadBtn.className = 'btn btn-ghost btn-sm';
  downloadBtn.dataset.download = photo.id;
  downloadBtn.textContent = 'Download';

  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'btn btn-ghost btn-sm danger';
  deleteBtn.dataset.delete = photo.id;
  deleteBtn.textContent = 'Delete';

  actions.append(avatarBtn, downloadBtn, deleteBtn);
  body.append(prompt, actions);
  card.append(frame, body);
  return card;
}

function renderAll() {
  if (!el.grid) return;
  el.grid.innerHTML = '';
  for (const photo of state.photos) {
    el.grid.appendChild(photoCard(photo));
  }
  updateMeta();
}

function updateMeta() {
  const total = state.photos.length;
  if (el.count) {
    el.count.textContent = total
      ? `${total} ${total === 1 ? 'photo' : 'photos'}`
      : '';
  }
  if (el.empty) el.empty.hidden = total > 0;
}

/* -------------------------------- Actions ------------------------------- */

function downloadPhoto(photo) {
  const link = document.createElement('a');
  link.href = photo.url;
  link.download = `nova-photo-${photo.id}.jpg`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function useAsAvatar(id, button) {
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try {
    await api(`/api/photos/${encodeURIComponent(id)}/avatar`, { method: 'POST', body: {} });
    toast('Profile picture updated.', 'success');
  } catch (err) {
    toast(err.message || 'Could not use that photo.', 'error');
  } finally {
    if (button) button.disabled = false;
  }
}

async function deletePhoto(id, card) {
  if (!window.confirm('Delete this photo? This cannot be undone.')) return;
  try {
    await api(`/api/photos/${encodeURIComponent(id)}`, { method: 'DELETE' });
    state.photos = state.photos.filter((photo) => photo.id !== id);
    card?.remove();
    updateMeta();
    toast('Photo deleted.', 'success', 2200);
  } catch (err) {
    toast(err.message || 'Could not delete that photo.', 'error');
  }
}

/* -------------------------------- Generate ------------------------------ */

let timer = 0;

function startTimer() {
  const started = Date.now();
  window.clearInterval(timer);
  timer = window.setInterval(() => {
    const seconds = Math.round((Date.now() - started) / 1000);
    setStatus(`Creating your photo… ${seconds}s`, 'busy');
  }, 1000);
}

function stopTimer() {
  window.clearInterval(timer);
  timer = 0;
}

async function generate(event) {
  event.preventDefault();
  if (state.busy) return;

  const prompt = (el.prompt?.value || '').trim();
  if (prompt.length < 3) {
    setStatus('Please describe the photo you want.', 'error');
    el.prompt?.focus();
    return;
  }

  state.busy = true;
  if (el.generate) el.generate.disabled = true;
  el.composer?.classList.add('is-busy');
  setStatus('Creating your photo… 0s', 'busy');
  startTimer();

  try {
    const { photo } = await api('/api/photos', {
      method: 'POST',
      body: { prompt, aspect: state.aspect }
    });
    state.photos.unshift(photo);
    if (el.grid) el.grid.prepend(photoCard(photo));
    updateMeta();
    setStatus(`${ASPECT_LABEL[state.aspect]} photo created.`, 'success');
    window.setTimeout(() => setStatus(''), 3200);
  } catch (err) {
    if (err.status === 401) {
      navigate('/login?next=%2Fphotos');
      return;
    }
    setStatus(err.message || 'Could not create that photo.', 'error');
  } finally {
    state.busy = false;
    stopTimer();
    if (el.generate) el.generate.disabled = false;
    el.composer?.classList.remove('is-busy');
  }
}

/* --------------------------------- Boot --------------------------------- */

function bind() {
  el.form?.addEventListener('submit', generate);

  el.prompt?.addEventListener('input', () => {
    if (el.chars) el.chars.textContent = String(el.prompt.value.length);
  });
  el.prompt?.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      el.form?.requestSubmit();
    }
  });

  qsa('[data-photo-prompt]').forEach((button) => {
    button.addEventListener('click', () => {
      if (!el.prompt) return;
      el.prompt.value = button.dataset.photoPrompt || '';
      if (el.chars) el.chars.textContent = String(el.prompt.value.length);
      el.prompt.focus();
    });
  });

  el.aspects?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-aspect]');
    if (!button) return;
    state.aspect = button.dataset.aspect || 'square';
    qsa('[data-aspect]', el.aspects).forEach((node) =>
      node.classList.toggle('active', node === button)
    );
  });

  el.grid?.addEventListener('click', (event) => {
    const avatar = event.target.closest('[data-avatar]');
    if (avatar) {
      useAsAvatar(avatar.dataset.avatar, avatar);
      return;
    }
    const download = event.target.closest('[data-download]');
    if (download) {
      const photo = state.photos.find((item) => item.id === download.dataset.download);
      if (photo) downloadPhoto(photo);
      return;
    }
    const remove = event.target.closest('[data-delete]');
    if (remove) {
      deletePhoto(remove.dataset.delete, remove.closest('.photo-card'));
    }
  });
}

async function load() {
  bind();

  try {
    const { photos } = await api('/api/photos');
    state.photos = Array.isArray(photos) ? photos : [];
    renderAll();
  } catch (err) {
    if (err.status === 401) {
      navigate('/login?next=%2Fphotos');
      return;
    }
    toast(err.message || 'Could not load your photos.', 'error');
  }

  fetch('/api/public/settings')
    .then((response) => (response.ok ? response.json() : null))
    .then((payload) => {
      if (!payload?.settings) return;
      const name = payload.settings.siteName || 'NovaAI';
      qsa('[data-site-name]').forEach((node) => {
        node.textContent = name;
      });
      document.title = `Photos — ${name}`;
    })
    .catch(() => {});
}

load();
