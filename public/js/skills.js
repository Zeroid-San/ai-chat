import { qs, qsa, escapeHtml, toast, debounce } from './ui.js';
import { initTheme } from './theme.js';
import { navigate } from './motion.js?v=20261211a';

initTheme();

const BATCH = 60;

const state = {
  all: [],
  filtered: [],
  category: 'all',
  query: '',
  shown: 0
};

const CATEGORY_LABELS = {
  'ai-ml': 'AI & ML',
  'api-integration': 'API & Integrations',
  'game-development': 'Game Dev',
  'web-development': 'Web Dev',
  other: 'General'
};

const el = {
  grid: qs('#skills-grid'),
  empty: qs('#skills-empty'),
  count: qs('#skills-count'),
  more: qs('#skills-more'),
  chips: qs('#skill-categories'),
  search: qs('#skill-search'),
  clear: qs('#skill-clear'),
  total: qs('#skill-total')
};

function labelFor(category) {
  const label = CATEGORY_LABELS[category] || category.replace(/-/g, ' ');
  return label.replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatNumber(value) {
  return new Intl.NumberFormat('en-US').format(value);
}

function promptFor(skill) {
  return `Use the "${skill.name}" skill.\n\n${skill.description}\n\nMy task: `;
}

/* ------------------------------- Rendering ------------------------------ */

function card(skill) {
  return `
    <article class="skill-card">
      <span class="skill-cat">${escapeHtml(labelFor(skill.category))}</span>
      <code class="skill-command">/${escapeHtml(skill.id)}</code>
      <h3>${escapeHtml(skill.name)}</h3>
      <p>${escapeHtml(skill.description)}</p>
      <div class="skill-actions">
        <button class="btn btn-primary btn-sm" type="button" data-use="${escapeHtml(skill.id)}">Use in chat</button>
        <button class="btn btn-ghost btn-sm" type="button" data-copy="${escapeHtml(skill.id)}">Copy</button>
      </div>
    </article>
  `;
}

function updateCount() {
  if (!el.count) return;
  el.count.innerHTML =
    state.filtered.length === 0
      ? 'No matching skills'
      : `Showing <b>${formatNumber(state.shown)}</b> of <b>${formatNumber(
          state.filtered.length
        )}</b> ${state.filtered.length === 1 ? 'skill' : 'skills'}`;
}

function renderMore() {
  if (!el.grid) return;
  const slice = state.filtered.slice(state.shown, state.shown + BATCH);
  if (!slice.length && state.shown === 0) {
    el.empty.hidden = false;
    el.more.hidden = true;
    updateCount();
    return;
  }
  el.empty.hidden = true;
  el.grid.insertAdjacentHTML('beforeend', slice.map(card).join(''));
  state.shown += slice.length;

  const remaining = state.filtered.length - state.shown;
  el.more.hidden = remaining <= 0;
  if (remaining > 0) {
    el.more.textContent = `Load more skills (${formatNumber(remaining)} left)`;
  }

  updateCount();
}

function applyFilters({ reset = true } = {}) {
  const query = state.query.trim().toLowerCase();
  const tokens = query.split(/\s+/).filter(Boolean);

  state.filtered = state.all.filter((skill) => {
    if (state.category !== 'all' && skill.category !== state.category) return false;
    if (!tokens.length) return true;
    const haystack = `${skill.name} ${skill.description} ${skill.category} ${skill.id}`.toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });

  if (reset) {
    state.shown = 0;
    if (el.grid) el.grid.innerHTML = '';
  }
  renderMore();
}

function renderCategories() {
  if (!el.chips) return;
  const counts = new Map();
  for (const skill of state.all) {
    counts.set(skill.category, (counts.get(skill.category) || 0) + 1);
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);

  const chips = [
    `<button type="button" class="chip active" data-category="all">All <span class="n">${formatNumber(
      state.all.length
    )}</span></button>`,
    ...sorted.map(
      ([category, count]) =>
        `<button type="button" class="chip" data-category="${escapeHtml(category)}">${escapeHtml(
          labelFor(category)
        )} <span class="n">${formatNumber(count)}</span></button>`
    )
  ];
  el.chips.innerHTML = chips.join('');
}

/* -------------------------------- Actions ------------------------------- */

function useSkill(id) {
  const skill = state.all.find((item) => item.id === id);
  if (!skill) return;
  try {
    sessionStorage.setItem('nova.pendingPrompt', promptFor(skill));
  } catch {
    toast('Could not open that skill in chat.', 'error');
    return;
  }
  navigate('/chat');
}

async function copySkill(id) {
  const skill = state.all.find((item) => item.id === id);
  if (!skill) return;
  const text = promptFor(skill);
  try {
    await navigator.clipboard.writeText(text);
    toast(`Copied “${skill.name}” prompt.`, 'success', 2200);
  } catch {
    toast('Your browser blocked clipboard access.', 'error');
  }
}

/* --------------------------------- Boot --------------------------------- */

function bind() {
  el.grid?.addEventListener('click', (event) => {
    const use = event.target.closest('[data-use]');
    if (use) return useSkill(use.dataset.use);
    const copy = event.target.closest('[data-copy]');
    if (copy) copySkill(copy.dataset.copy);
  });

  el.chips?.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-category]');
    if (!chip) return;
    state.category = chip.dataset.category;
    qsa('.chip', el.chips).forEach((node) => node.classList.toggle('active', node === chip));
    applyFilters();
  });

  const updateSearch = debounce(() => {
    state.query = el.search?.value || '';
    if (el.clear) el.clear.hidden = !state.query;
    applyFilters();
  }, 130);

  el.search?.addEventListener('input', updateSearch);
  el.search?.addEventListener('search', updateSearch);

  el.clear?.addEventListener('click', () => {
    if (el.search) el.search.value = '';
    state.query = '';
    if (el.clear) el.clear.hidden = true;
    applyFilters();
    el.search?.focus();
  });

  qs('#skills-reset')?.addEventListener('click', () => {
    state.category = 'all';
    state.query = '';
    if (el.search) el.search.value = '';
    if (el.clear) el.clear.hidden = true;
    qsa('.chip', el.chips).forEach((node, index) => node.classList.toggle('active', index === 0));
    applyFilters();
  });

  el.more?.addEventListener('click', () => renderMore());
}

async function load() {
  bind();

  try {
    const response = await fetch('/data/skills.json?v=20261206a', { credentials: 'same-origin' });
    if (!response.ok) throw new Error('Could not load the skill catalog.');
    const data = await response.json();
    state.all = Array.isArray(data.skills) ? data.skills : [];

    if (el.total) el.total.textContent = formatNumber(state.all.length);
    if (qs('[data-skill-count]')) qs('[data-skill-count]').textContent = formatNumber(state.all.length);

    const params = new URLSearchParams(window.location.search);
    const query = params.get('q');
    const category = params.get('category');
    if (query && el.search) {
      el.search.value = query;
      state.query = query;
      if (el.clear) el.clear.hidden = false;
    }
    if (category && state.all.some((skill) => skill.category === category)) {
      state.category = category;
    }

    renderCategories();
    qsa('.chip', el.chips).forEach((node) =>
      node.classList.toggle('active', node.dataset.category === state.category)
    );
    applyFilters();

    fetch('/api/public/settings')
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => {
        if (!payload?.settings) return;
        const name = payload.settings.siteName || 'NovaAI';
        qsa('[data-site-name]').forEach((node) => {
          node.textContent = name;
        });
        document.title = `Skills — ${name}`;
      })
      .catch(() => {});
  } catch (err) {
    if (el.count) el.count.textContent = '';
    if (el.empty) {
      el.empty.hidden = false;
      el.empty.querySelector('h2').textContent = 'The skill catalog could not load.';
      el.empty.querySelector('p').textContent = err.message || 'Please refresh the page and try again.';
      const reset = qs('#skills-reset');
      if (reset) reset.hidden = true;
    }
  }
}

load();
