import { api, toast, icon, qs, qsa, escapeHtml, renderMarkdown, groupChats, paintAvatar, ApiError } from './ui.js';
import { initTheme, applyUser, toggleTheme, resolveTheme, readLocal } from './theme.js';
import { navigate } from './motion.js?v=20261211a';
import { COMMANDS, expandCommand } from './commands.js?v=20261207g';
import { pickStarter } from './starters.js';

initTheme();

const state = {
  user: null,
  settings: null,
  chats: [],
  currentChatId: null,
  currentTitle: '',
  messages: [],
  streaming: false,
  controller: null,
  query: '',
  menuChatId: null,
  renameChatId: null,
  pendingDeleteId: null,
  slash: { open: false, items: [], active: 0 }
};

const el = {
  sidebar: qs('#sidebar'),
  backdrop: qs('#sidebar-backdrop'),
  recents: qs('#recents-list'),
  title: qs('#chat-title'),
  sub: qs('#chat-sub'),
  scroll: qs('#chat-scroll'),
  empty: qs('#empty-state'),
  messages: qs('#messages'),
  form: qs('#chat-form'),
  input: qs('#chat-input'),
  send: qs('#send-btn'),
  stop: qs('#stop-btn'),
  modelBadge: qs('#model-badge-label'),
  composerModel: qs('#composer-model-label'),
  userMenu: qs('#user-menu'),
  chatMenu: qs('#chat-menu'),
  renameModal: qs('#rename-modal'),
  renameInput: qs('#rename-input'),
  deleteModal: qs('#delete-modal'),
  slashMenu: qs('#slash-menu'),
  slashList: qs('#slash-list'),
  slashCount: qs('#slash-count'),
  reportModal: qs('#report-modal'),
  reportForm: qs('#report-form'),
  reportCategory: qs('#report-category'),
  reportMessage: qs('#report-message'),
  reportSubmit: qs('#report-submit')
};

/* ------------------------------ Boot ------------------------------ */

async function boot() {
  try {
    const { user } = await api('/api/auth/me');
    if (!user) throw new ApiError('Not signed in', 401);
    state.user = user;
  } catch {
    navigate('/login?next=%2Fchat');
    return;
  }

  applyUser(state.user);
  renderUser();
  updateThemeButton();
  refreshStarters();
  await loadSettings();
  await loadChats();

  const pending = sessionStorage.getItem('nova.pendingPrompt');
  if (pending) {
    sessionStorage.removeItem('nova.pendingPrompt');
    el.input.value = pending;
    autoGrow();
    updateSendState();
    el.input.focus();
    toast('Your prompt is ready — press send when you are.', 'info');
  } else {
    el.input.focus();
  }

  const chatId = new URLSearchParams(window.location.search).get('c');
  if (chatId) openChat(chatId, { silent: true });
}

async function loadSettings() {
  try {
    const { settings } = await api('/api/public/settings');
    state.settings = settings;
    const label = settings.model || 'NovaAI';
    if (el.modelBadge) el.modelBadge.textContent = label;
    if (el.composerModel) el.composerModel.textContent = label.length > 28 ? `${label.slice(0, 26)}…` : label;
    qsa('[data-site-name]').forEach((node) => {
      node.textContent = settings.siteName || 'NovaAI';
    });
    document.title = `Chat — ${settings.siteName || 'NovaAI'}`;
    if (el.empty) el.empty.querySelector('h2').textContent = 'Ready when you are.';
  } catch {
    /* non-fatal */
  }
}

async function loadChats() {
  try {
    const { chats } = await api('/api/chats');
    state.chats = chats || [];
    renderChats();
  } catch (err) {
    if (err.status === 401) return redirectLogin();
    toast(err.message, 'error');
  }
}

function redirectLogin() {
  navigate(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
}

/* ------------------------------ Rendering ------------------------------ */

function renderUser() {
  const user = state.user;
  const avatar = qs('#user-avatar');
  const name = qs('#user-name');
  const role = qs('#user-role');
  paintAvatar(avatar, user);
  if (name) name.textContent = user.name;
  if (role) role.textContent = user.role === 'admin' ? 'Administrator' : 'Member';

  const popAvatar = qs('#popover-avatar');
  const popName = qs('#popover-name');
  const popEmail = qs('#popover-email');
  paintAvatar(popAvatar, user);
  if (popName) popName.textContent = user.name;
  if (popEmail) popEmail.textContent = user.email;

  const adminBtn = qs('#menu-admin');
  if (adminBtn) adminBtn.hidden = user.role !== 'admin';
}

function renderChats() {
  if (!el.recents) return;
  const query = state.query.trim().toLowerCase();
  const filtered = query
    ? state.chats.filter((chat) => chat.title.toLowerCase().includes(query))
    : state.chats;

  if (!filtered.length) {
    el.recents.innerHTML = `<p class="recents-empty">${
      query ? 'No chats match that search.' : 'Your conversations will appear here. Start with a message below.'
    }</p>`;
    return;
  }

  const groups = groupChats(filtered);
  el.recents.innerHTML = groups
    .map(
      ([label, items]) => `
      <div class="recents-group-label">${escapeHtml(label)}</div>
      ${items
        .map(
          (chat) => `
        <div class="chat-item ${chat.id === state.currentChatId ? 'active' : ''}" data-id="${chat.id}">
          <button class="chat-item-open" type="button" data-open="${chat.id}">
            ${icon('chat', 14)}
            <span class="chat-item-title">${escapeHtml(chat.title)}</span>
          </button>
          <button class="chat-item-more" type="button" data-more="${chat.id}" aria-label="Chat options">
            ${icon('dots', 15)}
          </button>
        </div>`
        )
        .join('')}`
    )
    .join('');
}

function setHeader(title, sub) {
  state.currentTitle = title || 'New chat';
  if (el.title) el.title.textContent = state.currentTitle;
  if (el.sub) el.sub.textContent = sub || (state.currentChatId ? 'Saved conversation' : 'Start a conversation');
}

function showEmpty(show) {
  if (el.empty) el.empty.hidden = !show;
  if (el.messages) el.messages.hidden = show;
}

function messageElement(message, options = {}) {
  const isUser = message.role === 'user';
  const article = document.createElement('article');
  article.className = `msg ${isUser ? 'user' : 'assistant'}`;
  if (message.id) article.dataset.id = message.id;

  if (isUser) {
    const body = document.createElement('div');
    body.className = 'msg-body';
    body.textContent = message.display || message.content;
    article.appendChild(body);
    return article;
  }

  const avatar = document.createElement('div');
  avatar.className = 'msg-avatar';
  avatar.innerHTML = '<img src="/assets/logo.svg" alt="">';

  const body = document.createElement('div');
  body.className = 'msg-body';

  const head = document.createElement('div');
  head.className = 'msg-head';
  head.innerHTML = `<span class="msg-author">${escapeHtml(state.settings?.siteName || 'NovaAI')}</span>`;

  const content = document.createElement('div');
  content.className = 'msg-content';
  content.innerHTML = renderMarkdown(message.content || '');

  const actions = document.createElement('div');
  actions.className = 'msg-actions';
  actions.innerHTML = `<button class="msg-action" type="button" data-copy="${escapeHtml(
    message.id || ''
  )}">${icon('copy', 13)}<span>Copy</span></button>`;

  body.append(head, content, actions);
  article.append(avatar, body);
  if (options.streaming) {
    const caret = document.createElement('span');
    caret.className = 'streaming-caret';
    content.appendChild(caret);
  }
  return article;
}

function renderMessages() {
  if (!el.messages) return;
  el.messages.innerHTML = '';
  for (const message of state.messages) {
    el.messages.appendChild(messageElement(message));
  }
  showEmpty(state.messages.length === 0);
}

function scrollToBottom(force = false) {
  if (!el.scroll) return;
  const nearBottom =
    el.scroll.scrollHeight - el.scroll.scrollTop - el.scroll.clientHeight < 160;
  if (force || nearBottom) {
    requestAnimationFrame(() => {
      el.scroll.scrollTop = el.scroll.scrollHeight;
    });
  }
}

/* ------------------------------- New chat ------------------------------ */

function newChat() {
  if (state.streaming) stopStreaming();
  state.currentChatId = null;
  state.messages = [];
  state.query = '';
  setHeader('New chat');
  renderMessages();
  renderChats();
  refreshStarters();
  hideChatMenu();
  history.replaceState(null, '', '/chat');
  el.input.value = '';
  autoGrow();
  updateSendState();
  el.input.focus();
  closeSidebar();
}

async function openChat(id, options = {}) {
  if (state.streaming) stopStreaming();
  try {
    const data = await api(`/api/chats/${encodeURIComponent(id)}`);
    state.currentChatId = data.chat.id;
    state.messages = (data.messages || []).map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      display: m.display || ''
    }));
    setHeader(data.chat.title, 'Saved conversation');
    renderMessages();
    renderChats();
    history.replaceState(null, '', `/chat?c=${encodeURIComponent(id)}`);
    showEmpty(state.messages.length === 0);
    scrollToBottom(true);
    closeSidebar();
    if (!options.silent) hideChatMenu();
  } catch (err) {
    if (err.status === 401) return redirectLogin();
    toast(err.message, 'error');
    if (err.status === 404) {
      newChat();
      loadChats();
    }
  }
}

/* ------------------------------ Composer ------------------------------- */

function autoGrow() {
  if (!el.input) return;
  el.input.style.height = 'auto';
  el.input.style.height = `${Math.min(el.input.scrollHeight, 200)}px`;
}

function updateSendState() {
  const hasText = el.input.value.trim().length > 0;
  if (el.send) el.send.disabled = !hasText || state.streaming;
  if (el.stop) el.stop.hidden = !state.streaming;
  if (el.send) el.send.hidden = state.streaming;
}

function setStreaming(on) {
  state.streaming = on;
  if (el.scroll) el.scroll.setAttribute('aria-busy', on ? 'true' : 'false');
  updateSendState();
}

el.input?.addEventListener('input', () => {
  autoGrow();
  updateSendState();
  renderSlash();
});

el.input?.addEventListener('keydown', (event) => {
  if (state.slash.open) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveSlash(1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveSlash(-1);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      hideSlash();
      return;
    }
    if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey && !event.isComposing)) {
      event.preventDefault();
      chooseSlash();
      return;
    }
  }

  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    if (!el.send.disabled) el.form.requestSubmit();
  }
});

/* ----------------------------- Multi-skill ----------------------------- */

const skillCatalog = { items: null, promise: null };

function loadSkillCatalog() {
  if (!skillCatalog.promise) {
    skillCatalog.promise = fetch('/data/skills.json?v=20261207f', { credentials: 'same-origin' })
      .then((response) => {
        if (!response.ok) throw new Error('Could not load the skill catalog.');
        return response.json();
      })
      .then((data) => {
        skillCatalog.items = Array.isArray(data.skills) ? data.skills : [];
        return skillCatalog.items;
      })
      .catch((err) => {
        skillCatalog.promise = null;
        throw err;
      });
  }
  return skillCatalog.promise;
}

function skillSlug(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function matchSkill(items, needle) {
  const query = needle.trim().toLowerCase();
  if (!query) return null;
  const querySlug = skillSlug(query);

  const exact = items.find(
    (skill) => skill.id === query || skill.name.toLowerCase() === query
  );
  if (exact) return exact;

  const slugged = items.find(
    (skill) => skill.id === querySlug || skillSlug(skill.name) === querySlug
  );
  if (slugged) return slugged;

  const partial = items.filter(
    (skill) =>
      skill.name.toLowerCase().includes(query) || skill.id.includes(querySlug)
  );
  return partial.length === 1 ? partial[0] : null;
}

/**
 * `/skill name one, name two -- my task` combines several catalog skills into
 * one prompt. `/skill` on its own opens the catalog page.
 */
async function parseSkillCommand(text) {
  const match = text.match(/^\/skill(?:\s+([\s\S]*))?$/i);
  if (!match) return null;

  const args = (match[1] || '').trim();
  if (!args) return { openCatalog: true };

  const separator = args.search(/\s+--\s+/);
  const hasList = /[,;|]/.test(args);
  let namesPart = separator === -1 ? args : args.slice(0, separator);
  let task = separator === -1 ? '' : args.slice(separator).replace(/^\s+--\s+/, '').trim();
  let names = namesPart
    .split(/[,;|]/)
    .map((name) => name.trim())
    .filter(Boolean);

  if (!names.length) return { openCatalog: true };

  let items;
  try {
    items = await loadSkillCatalog();
  } catch {
    return { error: 'Could not load the skill catalog. Try again in a moment.' };
  }

  let chosen = [];
  let missing = [];
  const collect = () => {
    chosen = [];
    missing = [];
    for (const name of names) {
      const skill = matchSkill(items, name);
      if (skill) chosen.push(skill);
      else missing.push(name);
    }
  };
  collect();

  // `/skill code-review audit this form` — with no comma and no `--`, use the
  // first word as the skill name and the rest as the task when the full text
  // does not match a skill on its own.
  if (separator === -1 && !hasList && !chosen.length) {
    const [first, ...rest] = args.split(/\s+/);
    if (rest.length && matchSkill(items, first)) {
      names = [first];
      task = rest.join(' ');
      collect();
    }
  }

  if (!chosen.length) {
    return {
      error: `No matching skills for ${missing.join(', ')}. Open /skills to browse the catalog.`
    };
  }
  if (missing.length) {
    return { error: `Could not find ${missing.join(', ')}. Remove or fix those names and send again.` };
  }

  const prompt =
    chosen.length === 1
      ? `Use the "${chosen[0].name}" skill.\n\n${chosen[0].description}\n\nMy task: ${task}`
      : (() => {
          const list = chosen
            .map((skill, index) => `${index + 1}. "${skill.name}" — ${skill.description}`)
            .join('\n');
          return `Use the following skills together as one combined skill set. Follow all of their guidance at once, and call out any conflicts instead of silently choosing one.\n\n${list}\n\nMy task: ${task}`;
        })();

  return { prompt, display: text };
}

/**
 * Any unknown slash command is checked against the skill catalog, so
 * `/code-review fix this` works exactly like `/skill code-review -- fix this`.
 */
async function parseNamedSkillCommand(text) {
  const match = text.match(/^\/([a-z0-9][a-z0-9_-]*)(?:\s+([\s\S]*))?$/i);
  if (!match) return null;

  let name = match[1];
  if (/^skill_/i.test(name)) name = name.slice(6);
  const task = (match[2] || '').trim();

  let items;
  try {
    items = await loadSkillCatalog();
  } catch {
    return null;
  }

  const skill = matchSkill(items, name);
  if (!skill) return null;

  return {
    prompt: `Use the "${skill.name}" skill.\n\n${skill.description}\n\nMy task: ${task}`,
    display: text
  };
}

el.form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = el.input.value.trim();
  if (!text || state.streaming) return;
  hideSlash();

  const skills = await parseSkillCommand(text);
  if (skills?.openCatalog) {
    navigate('/skills');
    return;
  }
  if (skills?.error) {
    toast(skills.error, 'error', 4200);
    return;
  }
  if (skills?.prompt) {
    sendMessage(skills.prompt, { display: skills.display });
    return;
  }

  const expanded = expandCommand(text);
  if (expanded) {
    sendMessage(expanded.prompt, { display: expanded.display });
    return;
  }

  const namedSkill = await parseNamedSkillCommand(text);
  if (namedSkill) {
    sendMessage(namedSkill.prompt, { display: namedSkill.display });
    return;
  }

  sendMessage(text);
});

el.stop?.addEventListener('click', stopStreaming);

el.scroll?.addEventListener('scroll', () => {
  /* reserved for future jump-to-latest affordance */
});

qsa('#starter-grid [data-prompt]').forEach((button) => {
  button.addEventListener('click', () => {
    el.input.value = button.dataset.prompt || '';
    autoGrow();
    updateSendState();
    el.input.focus();
  });
});

/* ------------------------------ Slash skills ---------------------------- */

function refreshStarters() {
  qsa('#starter-grid .starter').forEach((button) => {
    const kind = button.dataset.kind || 'write';
    const previous = button.dataset.topic || '';
    const { topic, prompt } = pickStarter(kind, previous);
    button.dataset.topic = topic;
    button.dataset.prompt = prompt;
    const label = button.querySelector('em');
    if (label) label.textContent = topic;
  });
}

function slashQuery() {
  const value = el.input?.value || '';
  if (!value.startsWith('/')) return null;
  if (/\s/.test(value)) return null;
  return value.slice(1);
}

function hideSlash() {
  state.slash.open = false;
  if (el.slashMenu) el.slashMenu.hidden = true;
  if (el.slashList) el.slashList.innerHTML = '';
}

function renderSlash() {
  const query = slashQuery();
  if (query === null) {
    hideSlash();
    return;
  }

  const needle = query.toLowerCase();
  const matches = COMMANDS.filter(
    (item) =>
      item.command.startsWith(needle) || item.title.toLowerCase().includes(needle)
  ).sort((a, b) => {
    const ap = a.command.startsWith(needle) ? 0 : 1;
    const bp = b.command.startsWith(needle) ? 0 : 1;
    if (ap !== bp) return ap - bp;
    return a.command.localeCompare(b.command);
  });

  state.slash.items = matches;
  state.slash.active = Math.min(state.slash.active, Math.max(0, matches.length - 1));
  state.slash.open = true;
  if (el.slashMenu) el.slashMenu.hidden = false;
  if (el.slashCount) {
    el.slashCount.textContent = `${matches.length} skill${matches.length === 1 ? '' : 's'}`;
  }

  if (!matches.length) {
    if (el.slashList) {
      el.slashList.innerHTML = `<div class="slash-empty">No skill matches “/${escapeHtml(
        query
      )}”.</div>`;
    }
    return;
  }

  if (el.slashList) {
    el.slashList.innerHTML = matches
      .map(
        (item, index) => `
      <button type="button" class="slash-item ${
        index === state.slash.active ? 'active' : ''
      }" data-command="${escapeHtml(item.command)}" role="option" aria-selected="${
          index === state.slash.active
        }">
        <span class="slash-cmd">/${escapeHtml(item.command)}</span>
        <span class="slash-title">${escapeHtml(item.title)}</span>
        <span class="slash-cat">${escapeHtml(item.category)}</span>
      </button>`
      )
      .join('');
    el.slashList
      .querySelector('.slash-item.active')
      ?.scrollIntoView({ block: 'nearest' });
  }
}

function moveSlash(delta) {
  if (!state.slash.open) return;
  const total = state.slash.items.length;
  if (!total) return;
  state.slash.active = (state.slash.active + delta + total) % total;
  qsa('.slash-item', el.slashList).forEach((node, index) => {
    const active = index === state.slash.active;
    node.classList.toggle('active', active);
    node.setAttribute('aria-selected', String(active));
  });
  qsa('.slash-item', el.slashList)[state.slash.active]?.scrollIntoView({ block: 'nearest' });
}

function chooseSlash(command) {
  const chosen = command || state.slash.items[state.slash.active]?.command;
  if (!chosen) return;
  el.input.value = `/${chosen} `;
  autoGrow();
  updateSendState();
  hideSlash();
  el.input.focus();
  if (el.input.setSelectionRange) {
    const end = el.input.value.length;
    el.input.setSelectionRange(end, end);
  }
}

el.slashList?.addEventListener('mousedown', (event) => {
  if (event.target.closest('[data-command]')) event.preventDefault();
});

el.slashList?.addEventListener('click', (event) => {
  const item = event.target.closest('[data-command]');
  if (!item) return;
  chooseSlash(item.dataset.command);
});

document.addEventListener('click', (event) => {
  if (!event.target.closest('#slash-menu') && event.target !== el.input) hideSlash();
});

/* ------------------------------- Sending ------------------------------- */

async function sendMessage(text, options = {}) {
  hideChatMenu();

  const display = options.display || '';
  const userMessage = {
    role: 'user',
    content: text,
    display,
    created_at: new Date().toISOString()
  };
  state.messages.push(userMessage);
  showEmpty(false);
  el.messages.appendChild(messageElement(userMessage));
  scrollToBottom(true);

  el.input.value = '';
  autoGrow();
  setStreaming(true);

  const article = messageElement({ role: 'assistant', content: '' }, { streaming: true });
  el.messages.appendChild(article);
  const contentEl = article.querySelector('.msg-content');
  contentEl.innerHTML = '<span class="typing"><span></span><span></span><span></span></span>';

  scrollToBottom(true);

  const controller = new AbortController();
  state.controller = controller;

  let assistantText = '';
  let receivedStart = false;
  let failure = null;
  let stopped = false;

  const paint = () => {
    contentEl.innerHTML = `${renderMarkdown(assistantText)}<span class="streaming-caret"></span>`;
    scrollToBottom();
  };

  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'x-nova-request': '1' },
      body: JSON.stringify({
        chatId: state.currentChatId || undefined,
        message: text,
        display: display || undefined
      }),
      signal: controller.signal
    });

    if (!response.ok) {
      let message = `Request failed (${response.status}).`;
      try {
        const data = await response.json();
        if (data?.error) message = data.error;
      } catch {
        /* ignore */
      }
      throw new ApiError(message, response.status);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let index;
      while ((index = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        for (const line of block.split('\n')) {
          if (!line.startsWith('data:')) continue;
          const raw = line.slice(5).trim();
          if (!raw) continue;
          let payload;
          try {
            payload = JSON.parse(raw);
          } catch {
            continue;
          }
          handleEvent(payload);
        }
      }
    }
  } catch (err) {
    if (err.name === 'AbortError' || controller.signal.aborted) {
      stopped = true;
    } else {
      failure = err;
    }
  } finally {
    setStreaming(false);
    state.controller = null;

    if (failure) {
      if (assistantText.trim()) {
        contentEl.innerHTML = renderMarkdown(assistantText);
      } else {
        article.remove();
      }
      const errorBox = document.createElement('div');
      errorBox.className = 'msg-error';
      errorBox.innerHTML = `${icon('alert', 15)}<span>${escapeHtml(failure.message || 'Something went wrong.')}</span>`;
      (assistantText.trim() ? contentEl.parentElement : el.messages)?.appendChild(errorBox);
      scrollToBottom(true);
    } else {
      contentEl.innerHTML = renderMarkdown(assistantText || '_(stopped)_');
      const actions = document.createElement('div');
      actions.className = 'msg-actions';
      actions.innerHTML = `<button class="msg-action" type="button" data-copy="">${icon(
        'copy',
        13
      )}<span>Copy</span></button>`;
      article.querySelector('.msg-body')?.appendChild(actions);
      if (assistantText.trim()) {
        state.messages.push({ role: 'assistant', content: assistantText });
      }
    }

    if (receivedStart && state.currentChatId) {
      loadChats();
    }
    setTimeout(() => el.input?.focus(), 40);
    if (stopped) scrollToBottom(true);
  }

  function handleEvent(payload) {
    if (payload.type === 'start') {
      receivedStart = true;
      const isNew = !state.currentChatId;
      state.currentChatId = payload.chatId;
      if (isNew) {
        history.replaceState(null, '', `/chat?c=${encodeURIComponent(payload.chatId)}`);
        setHeader(payload.title || firstLine(display || text), 'Saved conversation');
      }
      return;
    }
    if (payload.type === 'delta') {
      assistantText += payload.text || '';
      paint();
      return;
    }
    if (payload.type === 'done' || payload.type === 'stopped') {
      return;
    }
    if (payload.type === 'error') {
      failure = new Error(payload.error || 'The model could not finish that response.');
    }
  }
}

function stopStreaming() {
  if (!state.streaming) return;
  state.controller?.abort();
  setStreaming(false);
}

function firstLine(text) {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > 60 ? `${clean.slice(0, 57)}…` : clean;
}

/* -------------------------------- Copy -------------------------------- */

document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-copy]');
  if (!button) return;
  const article = button.closest('.msg');
  const content = article?.querySelector('.msg-content');
  const text = content ? content.innerText : article?.querySelector('.msg-body')?.innerText;
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text.replace(/\n?Copy$/, '').trim());
    button.querySelector('span').textContent = 'Copied';
    setTimeout(() => {
      const label = button.querySelector('span');
      if (label) label.textContent = 'Copy';
    }, 1600);
  } catch {
    toast('Could not copy to clipboard.', 'error');
  }
});

/* ---------------------------- Recents interactions --------------------- */

el.recents?.addEventListener('click', (event) => {
  const open = event.target.closest('[data-open]');
  if (open) {
    openChat(open.dataset.open);
    return;
  }

  const more = event.target.closest('[data-more]');
  if (more) {
    event.stopPropagation();
    state.menuChatId = more.dataset.more;
    const rect = more.getBoundingClientRect();
    if (!el.chatMenu) return;
    el.chatMenu.hidden = false;
    const width = 178;
    el.chatMenu.style.left = `${Math.min(rect.left, window.innerWidth - width - 12)}px`;
    el.chatMenu.style.top = `${Math.min(rect.bottom + 6, window.innerHeight - 110)}px`;
  }
});

function hideChatMenu() {
  if (el.chatMenu) el.chatMenu.hidden = true;
  state.menuChatId = null;
}

qs('#chat-rename')?.addEventListener('click', () => {
  const chat = state.chats.find((c) => c.id === state.menuChatId);
  if (!chat) return;
  state.renameChatId = chat.id;
  hideChatMenu();
  if (el.renameInput) el.renameInput.value = chat.title;
  if (el.renameModal) el.renameModal.hidden = false;
  el.renameInput?.focus();
  el.renameInput?.select();
});

qs('#rename-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const title = el.renameInput?.value.trim();
  const id = state.renameChatId || state.currentChatId;
  if (!title || !id) return;
  try {
    await api(`/api/chats/${encodeURIComponent(id)}`, { method: 'PATCH', body: { title } });
    el.renameModal.hidden = true;
    state.renameChatId = null;
    if (id === state.currentChatId) setHeader(title, 'Saved conversation');
    await loadChats();
    toast('Chat renamed.', 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
});

qs('#chat-delete')?.addEventListener('click', () => {
  state.pendingDeleteId = state.menuChatId;
  hideChatMenu();
  if (el.deleteModal) el.deleteModal.hidden = false;
});

qs('#confirm-delete')?.addEventListener('click', async () => {
  const id = state.pendingDeleteId;
  if (!id) return;
  try {
    await api(`/api/chats/${encodeURIComponent(id)}`, { method: 'DELETE' });
    el.deleteModal.hidden = true;
    state.pendingDeleteId = null;
    if (id === state.currentChatId) newChat();
    await loadChats();
    toast('Chat deleted.', 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
});

/* ------------------------------- Modals -------------------------------- */

document.addEventListener('click', (event) => {
  if (event.target.closest('[data-close-modal]')) {
    qsa('.modal').forEach((modal) => {
      modal.hidden = true;
    });
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    qsa('.modal').forEach((modal) => {
      modal.hidden = true;
    });
    hideChatMenu();
    hideUserMenu();
    closeSidebar();

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      newChat();
    }
  }
});

/* ------------------------------ Navigation ----------------------------- */

qs('#new-chat')?.addEventListener('click', newChat);
qs('#recents-new')?.addEventListener('click', newChat);

qsa('[data-soon]').forEach((button) => {
  button.addEventListener('click', () => {
    toast(`${button.dataset.soon} is coming soon.`, 'info');
  });
});

qs('#settings-link')?.addEventListener('click', () => {
  navigate('/settings');
});
qs('#topbar-settings')?.addEventListener('click', () => {
  navigate('/settings');
});
qs('#menu-settings')?.addEventListener('click', () => {
  navigate('/settings');
});
qs('#menu-admin')?.addEventListener('click', () => {
  navigate('/admin');
});

/* ------------------------------ Bug reports ----------------------------- */

function openReport() {
  if (!el.reportModal) return;
  el.reportModal.hidden = false;
  if (el.reportCategory) el.reportCategory.value = 'bug';
  if (el.reportMessage) el.reportMessage.value = '';
  el.reportMessage?.focus();
}

qs('#topbar-report')?.addEventListener('click', openReport);

el.reportForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const message = el.reportMessage?.value.trim() || '';
  if (message.length < 5) {
    toast('Please add a little more detail.', 'error');
    return;
  }

  if (el.reportSubmit) el.reportSubmit.disabled = true;
  try {
    await api('/api/reports', {
      method: 'POST',
      body: {
        category: el.reportCategory?.value || 'bug',
        message,
        page: window.location.pathname,
        chatId: state.currentChatId || undefined
      }
    });
    el.reportModal.hidden = true;
    el.reportForm?.reset();
    toast('Thanks — your report was sent to the admin.', 'success');
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    if (el.reportSubmit) el.reportSubmit.disabled = false;
  }
});

qs('#menu-logout')?.addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', { method: 'POST', body: {} });
  } catch {
    /* still leave */
  }
  navigate('/?loggedout=1');
});

/* ------------------------------- Sidebar ------------------------------- */

function openSidebar() {
  el.sidebar?.classList.add('open');
  if (el.backdrop) el.backdrop.hidden = false;
  document.body.classList.add('sidebar-open');
}
function closeSidebar() {
  el.sidebar?.classList.remove('open');
  el.sidebar?.classList.remove('expanded');
  if (el.backdrop) el.backdrop.hidden = true;
  document.body.classList.remove('sidebar-open');
}

function expandSidebar() {
  if (window.matchMedia('(min-width: 861px)').matches) {
    el.sidebar?.classList.add('expanded');
  } else {
    openSidebar();
  }
}

qs('#open-sidebar')?.addEventListener('click', openSidebar);
qs('#close-sidebar')?.addEventListener('click', closeSidebar);
el.backdrop?.addEventListener('click', closeSidebar);

qs('#recents-btn')?.addEventListener('click', expandSidebar);

qs('#photos-btn')?.addEventListener('click', () => {
  navigate('/photos');
});

document.addEventListener('click', (event) => {
  if (!event.target.closest('#sidebar')) {
    el.sidebar?.classList.remove('expanded');
  }
});

/* Pin the sidebar open on desktop. Unpinned, it reveals on hover from the
   left edge so the conversation keeps the whole screen. */
const shell = qs('.chat-shell');
const pinBtn = qs('#pin-sidebar');
const PIN_KEY = 'nova.sidebarPinned';

function setPinned(pinned) {
  shell?.classList.toggle('sidebar-pinned', pinned);
  pinBtn?.classList.toggle('active', pinned);
  pinBtn?.setAttribute('aria-pressed', String(pinned));
  pinBtn?.setAttribute('aria-label', pinned ? 'Unpin sidebar' : 'Pin sidebar');
  if (pinned && pinBtn) {
    // A small pop confirms the pin without moving the whole layout.
    pinBtn.classList.remove('pin-pop');
    void pinBtn.offsetWidth;
    pinBtn.classList.add('pin-pop');
  }
  try { localStorage.setItem(PIN_KEY, pinned ? '1' : '0'); } catch { /* ignore */ }
}

try { setPinned(localStorage.getItem(PIN_KEY) === '1'); } catch { setPinned(false); }
pinBtn?.addEventListener('click', () => {
  setPinned(!shell?.classList.contains('sidebar-pinned'));
});

qs('#theme-btn')?.addEventListener('click', () => {
  toggleTheme();
  updateThemeButton();
});

function updateThemeButton() {
  const resolved = resolveTheme(readLocal().theme);
  const iconSlot = qs('[data-theme-icon]');
  const label = qs('[data-theme-label]');
  if (iconSlot) iconSlot.innerHTML = icon(resolved === 'dark' ? 'sun' : 'moon', 17);
  if (label) label.textContent = resolved === 'dark' ? 'Light mode' : 'Dark mode';
}

/* ------------------------------ User menu ------------------------------ */

function hideUserMenu() {
  if (el.userMenu) el.userMenu.hidden = true;
  qs('#user-btn')?.setAttribute('aria-expanded', 'false');
}

qs('#user-btn')?.addEventListener('click', (event) => {
  event.stopPropagation();
  if (!el.userMenu) return;
  const open = el.userMenu.hidden;
  el.userMenu.hidden = !open;
  qs('#user-btn')?.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (!open) return;
  const rect = qs('#user-btn').getBoundingClientRect();
  const width = 258;
  el.userMenu.style.left = `${Math.min(rect.left, window.innerWidth - width - 12)}px`;
  el.userMenu.style.bottom = `${window.innerHeight - rect.top + 8}px`;
});

document.addEventListener('click', (event) => {
  if (!event.target.closest('#user-menu') && !event.target.closest('#user-btn')) hideUserMenu();
  if (!event.target.closest('#chat-menu') && !event.target.closest('[data-more]')) hideChatMenu();
});

window.addEventListener('resize', () => {
  hideChatMenu();
  hideUserMenu();
});

/* --------------------------------- Start -------------------------------- */
boot();
