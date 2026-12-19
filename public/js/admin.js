import { api, toast, icon, qs, qsa, escapeHtml, initials, paintAvatar, timeAgo } from './ui.js';
import { initTheme, applyUser } from './theme.js';
import { navigate } from './motion.js?v=20261211a';

initTheme();

const state = {
  user: null,
  settings: null,
  providers: [],
  groups: {},
  connections: { text: { items: [], activeId: '' }, image: { items: [], activeId: '' } },
  providerKind: 'text',
  editingId: '',
  storage: null,
  reports: [],
  stats: null,
  analyticsRange: '24h',
  analytics: null
};

const el = {
  providerTabs: qsa('[data-provider-kind]'),
  providerCards: qs('#provider-cards'),
  providerListTitle: qs('#provider-list-title'),
  providerListSub: qs('#provider-list-sub'),
  newProvider: qs('#new-provider'),
  providerFormCard: qs('#provider-form-card'),
  providerForm: qs('#provider-form'),
  providerId: qs('#provider-id'),
  providerKind: qs('#provider-kind'),
  providerCatalogField: qs('#provider-catalog-field'),
  providerCatalog: qs('#provider-catalog'),
  providerLabelInput: qs('#provider-label-input'),
  providerApiField: qs('#provider-api-field'),
  providerApi: qs('#provider-api'),
  providerBaseUrl: qs('#provider-base-url'),
  providerBaseHint: qs('#provider-base-hint'),
  providerApiKey: qs('#provider-api-key'),
  providerKeyHint: qs('#provider-key-hint'),
  providerClearWrap: qs('#provider-clear-wrap'),
  providerClearKey: qs('#provider-clear-key'),
  providerModels: qs('#provider-models'),
  providerDefaultModel: qs('#provider-default-model'),
  providerEnabled: qs('#provider-enabled'),
  providerMakeActive: qs('#provider-make-active'),
  providerFormTitle: qs('#provider-form-title'),
  providerFormStatus: qs('#provider-form-status'),
  providerCancel: qs('#provider-cancel'),
  activeConnPill: qs('#active-conn-pill'),
  temperature: qs('#temperature'),
  temperatureValue: qs('#temperature-value'),
  maxTokens: qs('#max-tokens'),
  systemPrompt: qs('#system-prompt'),
  promptCount: qs('#prompt-count'),
  siteName: qs('#site-name'),
  defaultTheme: qs('#default-theme'),
  reportsBody: qs('#reports-tbody'),
  reportsCount: qs('#reports-count')
};

const PANELS = {
  overview: ['Overview', 'Everything happening across NovaAI.'],
  provider: ['Providers & APIs', 'Add as many chat and photo connections as you need.'],
  import: ['Import API data', 'Turn exported credentials into encrypted connections.'],
  model: ['Model & prompt', 'Tune how the active chat model responds.'],
  appearance: ['Appearance', 'Site name and default theme.'],
  reports: ['Reports', 'Bugs and AI issues reported by users.'],
  analytics: ['Analytics', 'API usage, traffic and response health.'],
  storage: ['Storage', 'Keep the free-tier database small.']
};

const API_LABELS = {
  openai: 'OpenAI-compatible',
  anthropic: 'Anthropic',
  gemini: 'Google Gemini',
  cohere: 'Cohere',
  azure: 'Azure OpenAI',
  proxy: 'Cloud / gateway',
  images: 'Images API',
  pollinations: 'Pollinations'
};

/* -------------------------------- Boot --------------------------------- */

async function boot() {
  try {
    const { user } = await api('/api/auth/me');
    if (!user) throw new Error('not signed in');
    if (user.role !== 'admin') {
      navigate('/chat');
      return;
    }
    state.user = user;
  } catch {
    navigate('/login?next=%2Fadmin');
    return;
  }

  applyUser(state.user);
  renderAdminUser();
  bindNav();
  bindProviderPanel();
  bindImport();
  bindForms();
  bindReports();
  bindAnalytics();
  bindMobileNav();

  document.title = 'Admin console — NovaAI';

  await loadProviders();
  await Promise.all([loadSettings(), loadConnections(), loadStorage()]);
  await refreshOverview();
  await loadReports();
}

function renderAdminUser() {
  const avatar = qs('#admin-avatar');
  const name = qs('#admin-name');
  const email = qs('#admin-email');
  paintAvatar(avatar, state.user);
  if (name) name.textContent = state.user.name;
  if (email) email.textContent = state.user.email;
}

/* -------------------------------- Nav ---------------------------------- */

function bindNav() {
  qsa('[data-panel]').forEach((button) => {
    button.addEventListener('click', () => showPanel(button.dataset.panel));
  });
  qsa('[data-go]').forEach((button) => {
    button.addEventListener('click', () => showPanel(button.dataset.go));
  });
}

function showPanel(name) {
  if (!PANELS[name]) return;
  qsa('.admin-nav [data-panel]').forEach((button) => {
    button.classList.toggle('active', button.dataset.panel === name);
  });
  qsa('.admin-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `panel-${name}`);
  });
  const [title, sub] = PANELS[name];
  if (qs('#panel-title')) qs('#panel-title').textContent = title;
  if (qs('#panel-sub')) qs('#panel-sub').textContent = sub;
  qs('.admin-content')?.scrollTo({ top: 0, behavior: 'smooth' });
  closeMobileNav();
  if (name === 'analytics') loadAnalytics();
}

/* ------------------------------ Providers ------------------------------ */

async function loadProviders() {
  try {
    const data = await api('/api/providers');
    state.providers = data.providers || [];
    state.groups = data.groups || {};
    fillCatalogSelect();
  } catch {
    toast('Could not load the provider catalog.', 'error');
  }
}

function fillCatalogSelect() {
  if (!el.providerCatalog) return;
  const grouped = new Map();
  for (const provider of state.providers) {
    if (!grouped.has(provider.group)) grouped.set(provider.group, []);
    grouped.get(provider.group).push(provider);
  }
  el.providerCatalog.innerHTML = [...grouped.entries()]
    .map(
      ([group, items]) => `<optgroup label="${escapeHtml(state.groups[group] || group)}">
        ${items
          .map(
            (provider) =>
              `<option value="${escapeHtml(provider.id)}">${escapeHtml(provider.name)}</option>`
          )
          .join('')}
      </optgroup>`
    )
    .join('');
}

async function loadConnections() {
  try {
    const data = await api('/api/admin/providers');
    state.connections = data.kind || state.connections;
    renderConnections();
    renderActiveConnection();
  } catch (err) {
    if (err.status === 403) return (navigate('/chat'));
    toast(err.message || 'Could not load saved connections.', 'error');
  }
}

function currentItems() {
  return state.connections[state.providerKind]?.items || [];
}

function currentActiveId() {
  return state.connections[state.providerKind]?.activeId || '';
}

function renderConnections() {
  if (el.providerTabs?.length) {
    el.providerTabs.forEach((button) => {
      const active = button.dataset.providerKind === state.providerKind;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
    });
  }

  const isImage = state.providerKind === 'image';
  const rotateAfter = Number(state.connections.text?.rotateAfter || 0);
  if (el.providerListTitle) {
    el.providerListTitle.textContent = isImage ? 'Photo model connections' : 'Chat model connections';
  }
  if (el.providerListSub) {
    el.providerListSub.textContent = isImage
      ? 'Add image APIs with their own keys and models. Without one, the keyless Pollinations fallback is used.'
      : rotateAfter > 0
        ? `Add as many APIs as you like. Each key answers ${rotateAfter} chat request${
            rotateAfter === 1 ? '' : 's'
          }, then the next enabled connection takes over automatically.`
        : 'Add as many APIs as you like, then choose the one chat should use.';
  }

  const items = currentItems();
  if (!el.providerCards) return;
  if (!items.length) {
    el.providerCards.innerHTML = `<div class="conn-empty">${
      isImage
        ? 'No photo connections yet. Photos currently use the keyless Pollinations fallback.'
        : 'No chat connections yet. Add one so chat can respond.'
    }</div>`;
    return;
  }

  const activeId = currentActiveId();
  el.providerCards.innerHTML = items
    .map((connection) => {
      const active = connection.id === activeId;
      const enabled = connection.enabled;
      const models = connection.models?.length ? connection.models.join(', ') : 'No models';
      const keyLabel =
        connection.api === 'pollinations'
          ? 'No key needed'
          : connection.hasApiKey
            ? 'Key saved'
            : connection.hasStoredKey
              ? 'Key unreadable — re-enter'
              : 'No key';
      return `<article class="conn-card ${active ? 'is-active' : ''}" data-conn="${escapeHtml(
        connection.id
      )}">
        <div class="conn-main">
          <div class="conn-title">
            <span>${escapeHtml(connection.label)}</span>
            ${active ? '<span class="conn-badge">Active</span>' : ''}
            ${active && !connection.hasApiKey && connection.api !== 'pollinations' ? '<span class="conn-badge off">Key issue</span>' : ''}
            ${enabled ? '' : '<span class="conn-badge off">Disabled</span>'}
          </div>
          <div class="conn-meta">
            <span>${escapeHtml(API_LABELS[connection.api] || connection.api || 'Custom')}</span>
            <span class="mono">${escapeHtml(connection.baseUrl || 'Default endpoint')}</span>
            <span>${connection.models?.length || 0} model${
              (connection.models?.length || 0) === 1 ? '' : 's'
            }</span>
            <span>${keyLabel}</span>
            ${
              !isImage && rotateAfter > 0
                ? `<span>${connection.uses || 0}/${rotateAfter} uses${
                    active ? ' this turn' : ''
                  }</span>`
                : ''
            }
          </div>
          <div class="conn-meta"><span class="mono">${escapeHtml(models)}</span></div>
        </div>
        <div class="conn-actions">
          ${
            active
              ? ''
              : `<button class="btn btn-ghost btn-sm" type="button" data-activate="${
                  connection.enabled ? '1' : '0'
                }" ${connection.enabled ? '' : 'disabled title="Enable it first"'}>Use</button>`
          }
          <button class="btn btn-ghost btn-sm" type="button" data-test>Test</button>
          <button class="btn btn-ghost btn-sm" type="button" data-edit>Edit</button>
          <button class="btn btn-danger btn-sm" type="button" data-delete>Delete</button>
        </div>
      </article>`;
    })
    .join('');
}

function renderActiveConnection() {
  const text = state.connections.text;
  const active = text?.items?.find((item) => item.id === text.activeId);
  if (el.activeConnPill) {
    if (!active) {
      el.activeConnPill.textContent = 'Not configured';
      return;
    }
    const model = active.defaultModel || active.models?.[0] || 'no model';
    const warning =
      !active.hasApiKey && active.api !== 'pollinations' ? ' · key missing' : '';
    el.activeConnPill.textContent = `${active.label} · ${model}${warning}`;
  }
}

function bindProviderPanel() {
  el.providerTabs?.forEach((button) => {
    button.addEventListener('click', () => {
      state.providerKind = button.dataset.providerKind === 'image' ? 'image' : 'text';
      closeProviderForm();
      renderConnections();
      renderActiveConnection();
    });
  });

  el.newProvider?.addEventListener('click', () => openProviderForm(null));
  el.providerCancel?.addEventListener('click', closeProviderForm);
  el.providerModels?.addEventListener('input', syncDefaultModelOptions);
  el.providerCatalog?.addEventListener('change', () => {
    applyCatalogDefaults(el.providerCatalog.value, { force: true });
  });
  el.providerApi?.addEventListener('change', () => updateImageApiUi(true));
  el.providerForm?.addEventListener('submit', saveProvider);

  qs('#toggle-provider-key')?.addEventListener('click', () => {
    if (!el.providerApiKey) return;
    const show = el.providerApiKey.type === 'password';
    el.providerApiKey.type = show ? 'text' : 'password';
    qs('#toggle-provider-key').style.color = show ? 'var(--accent)' : '';
  });

  el.providerCards?.addEventListener('click', async (event) => {
    const card = event.target.closest('[data-conn]');
    if (!card) return;
    const id = card.dataset.conn;
    const connection = currentItems().find((item) => item.id === id);
    if (!connection) return;

    if (event.target.closest('[data-edit]')) {
      openProviderForm(connection);
      return;
    }

    if (event.target.closest('[data-activate]')) {
      try {
        await api(`/api/admin/providers/${encodeURIComponent(id)}/activate`, {
          method: 'POST',
          body: {}
        });
        toast('Active connection changed.', 'success');
        await Promise.all([loadConnections(), loadSettings(), refreshOverview()]);
      } catch (err) {
        toast(err.message, 'error');
      }
      return;
    }

    if (event.target.closest('[data-test]')) {
      const button = event.target.closest('[data-test]');
      button.disabled = true;
      try {
        const result = await api(`/api/admin/providers/${encodeURIComponent(id)}/test`, {
          method: 'POST',
          body: {}
        });
        toast(result.preview || 'Connection test succeeded.', 'success');
      } catch (err) {
        toast(err.message || 'Connection test failed.', 'error');
      } finally {
        button.disabled = false;
      }
      return;
    }

    if (event.target.closest('[data-delete]')) {
      const confirmed = await confirmAction({
        title: 'Delete this connection?',
        message: `${connection.label} and its saved key will be removed. Chats keep working through the next active connection.`,
        confirmLabel: 'Delete connection'
      });
      if (!confirmed) return;
      try {
        await api(`/api/admin/providers/${encodeURIComponent(id)}`, { method: 'DELETE' });
        toast('Connection deleted.', 'success');
        await Promise.all([loadConnections(), loadSettings(), refreshOverview()]);
      } catch (err) {
        toast(err.message, 'error');
      }
    }
  });
}

function openProviderForm(connection) {
  if (!el.providerFormCard) return;
  state.editingId = connection?.id || '';
  const isImage = state.providerKind === 'image';

  el.providerForm.reset();
  el.providerFormStatus.textContent = '';
  el.providerFormCard.hidden = false;
  el.providerFormTitle.textContent = connection
    ? 'Edit connection'
    : isImage
      ? 'Add photo connection'
      : 'Add chat connection';

  el.providerKind.value = state.providerKind;
  el.providerCatalogField.hidden = isImage;
  el.providerApiField.hidden = !isImage;
  el.providerClearWrap.hidden = !connection;
  el.providerClearKey.checked = false;

  el.providerId.value = connection?.id || '';
  el.providerLabelInput.value = connection?.label || '';
  el.providerBaseUrl.value = connection?.baseUrl || '';
  el.providerApiKey.value = '';
  el.providerApiKey.type = 'password';
  el.providerApiKey.disabled = false;
  el.providerModels.value = connection?.models?.join('\n') || '';
  el.providerEnabled.checked = connection ? connection.enabled : true;
  el.providerMakeActive.checked = connection ? false : true;
  el.providerClearKey.checked = false;

  if (isImage) {
    el.providerApi.value = connection?.api === 'pollinations' ? 'pollinations' : 'images';
    updateImageApiUi(!connection, connection);
  } else {
    const catalogId = connection?.catalogId || 'openai';
    el.providerCatalog.value = catalogId;
    applyCatalogDefaults(catalogId, { force: !connection });
  }

  if (connection) {
    el.providerApiKey.placeholder = connection.hasApiKey
      ? 'Leave blank to keep the saved key'
      : 'Paste the key for this connection';
    syncDefaultModelOptions(connection.defaultModel || '');
  }

  el.providerFormCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
  el.providerLabelInput.focus();
}

function closeProviderForm() {
  if (!el.providerFormCard) return;
  el.providerFormCard.hidden = true;
  el.providerForm?.reset();
  state.editingId = '';
  if (el.providerFormStatus) el.providerFormStatus.textContent = '';
}

function applyCatalogDefaults(catalogId, { force = false } = {}) {
  if (state.providerKind !== 'text') return;
  const provider = state.providers.find((item) => item.id === catalogId);
  if (!provider) return;

  if (force || !el.providerLabelInput.value.trim()) {
    el.providerLabelInput.value = provider.name;
  }
  if (force || !el.providerBaseUrl.value.trim()) {
    el.providerBaseUrl.value = provider.baseUrl || '';
  }
  if (force || !el.providerModels.value.trim()) {
    el.providerModels.value = (provider.models || []).join('\n');
  }
  el.providerBaseHint.textContent = provider.baseUrl
    ? 'Filled from the provider, but you can edit it.'
    : 'This provider needs a custom base URL.';
  el.providerKeyHint.textContent = provider.keyHint
    ? `Stored encrypted. Suggested key: ${provider.keyHint}.`
    : 'Stored encrypted on the server. Leave blank when editing to keep the saved key.';
  syncDefaultModelOptions();
}

function updateImageApiUi(resetValues, connection = null) {
  const pollinations = el.providerApi.value === 'pollinations';
  el.providerApiKey.disabled = pollinations;
  el.providerApiKey.placeholder = pollinations
    ? 'No key needed for Pollinations'
    : 'Paste the key for this connection';
  el.providerClearWrap.hidden = pollinations || !state.editingId;

  if (pollinations) {
    if (resetValues || !el.providerBaseUrl.value.trim()) {
      el.providerBaseUrl.value = 'https://image.pollinations.ai';
    }
    if (resetValues || !el.providerModels.value.trim()) {
      el.providerModels.value = 'flux\nkontext';
    }
    el.providerBaseHint.textContent = 'Pollinations is keyless. The base URL is optional.';
  } else {
    if (resetValues || connection === null) {
      el.providerBaseUrl.placeholder = 'https://api.openai.com/v1';
    }
    el.providerBaseHint.textContent = 'Use the images API base URL for this provider.';
  }
  syncDefaultModelOptions(connection?.defaultModel || '');
}

function parseModels(value) {
  return [
    ...new Set(
      String(value || '')
        .split(/[\n,]+/)
        .map((model) => model.trim())
        .filter(Boolean)
    )
  ].slice(0, 50);
}

function syncDefaultModelOptions(preferred = '') {
  if (!el.providerDefaultModel) return;
  const models = parseModels(el.providerModels?.value);
  const current = preferred || el.providerDefaultModel.value;
  el.providerDefaultModel.innerHTML = models.length
    ? models.map((model) => `<option value="${escapeHtml(model)}">${escapeHtml(model)}</option>`).join('')
    : '<option value="">Add a model first</option>';
  if (models.includes(current)) el.providerDefaultModel.value = current;
}

async function saveProvider(event) {
  event.preventDefault();
  const kind = el.providerKind.value === 'image' ? 'image' : 'text';
  const models = parseModels(el.providerModels.value);
  const label = el.providerLabelInput.value.trim();

  if (!label) {
    el.providerFormStatus.textContent = 'Give this connection a name.';
    el.providerLabelInput.focus();
    return;
  }
  if (!models.length) {
    el.providerFormStatus.textContent = 'Add at least one model id.';
    el.providerModels.focus();
    return;
  }

  const payload = {
    kind,
    label,
    catalogId: kind === 'text' ? el.providerCatalog.value : 'custom',
    api: kind === 'image' ? el.providerApi.value : '',
    baseUrl: el.providerBaseUrl.value.trim(),
    models,
    defaultModel: el.providerDefaultModel.value || models[0],
    enabled: el.providerEnabled.checked,
    makeActive: el.providerMakeActive.checked
  };

  const apiKey = el.providerApiKey.value.trim();
  if (apiKey) payload.apiKey = apiKey;
  if (el.providerClearKey.checked && !el.providerApiKey.disabled) payload.clearApiKey = true;

  const button = qs('#provider-save');
  if (button) button.disabled = true;
  el.providerFormStatus.textContent = 'Saving…';

  try {
    if (state.editingId) {
      await api(`/api/admin/providers/${encodeURIComponent(state.editingId)}`, {
        method: 'PUT',
        body: payload
      });
    } else {
      await api('/api/admin/providers', { method: 'POST', body: payload });
    }
    toast('Connection saved.', 'success');
    closeProviderForm();
    await Promise.all([loadConnections(), loadSettings(), refreshOverview()]);
  } catch (err) {
    el.providerFormStatus.textContent = err.message || 'Could not save that connection.';
  } finally {
    if (button) button.disabled = false;
  }
}

/* ------------------------------- Settings ------------------------------- */

async function loadSettings() {
  try {
    const { settings } = await api('/api/admin/settings');
    state.settings = settings;
    applySettingsToForm(settings);
  } catch (err) {
    toast(err.message || 'Could not load settings.', 'error');
  }
}

function applySettingsToForm(settings) {
  if (el.maxTokens) el.maxTokens.value = String(settings.maxTokens ?? 2048);
  if (el.temperature) {
    el.temperature.value = String(settings.temperature ?? 0.7);
    updateTemperature();
  }
  if (el.systemPrompt) el.systemPrompt.value = settings.systemPrompt || '';
  updatePromptCount();
  if (el.siteName) el.siteName.value = settings.siteName || 'NovaAI';
  if (el.defaultTheme) el.defaultTheme.value = settings.defaultTheme || 'dark';

  qsa('[data-site-name]').forEach((node) => {
    node.textContent = settings.siteName || 'NovaAI';
  });
  document.title = `Admin console — ${settings.siteName || 'NovaAI'}`;

  renderOverviewConnection(settings);
  renderActiveConnection();
}

function renderOverviewConnection(settings) {
  const active = state.connections.text?.items?.find(
    (item) => item.id === state.connections.text.activeId
  );
  const providerName =
    active?.providerName || active?.label || settings.providerName || settings.providerId || '—';
  const model = active?.defaultModel || settings.model || '—';
  const hasKey = active ? active.hasApiKey : settings.hasApiKey;

  const set = (id, value) => {
    const node = qs(id);
    if (node) node.textContent = value;
  };
  set('#ov-provider', providerName);
  set('#ov-model', model);
  set('#ov-key', hasKey ? 'Saved · encrypted' : 'Not configured');

  const status = qs('#conn-status');
  if (status) {
    const ok = Boolean(hasKey) || active?.api === 'pollinations';
    status.textContent = ok ? 'Connected' : 'Needs a key';
    status.className = `conn-status ${ok ? 'ok' : 'bad'}`;
  }
}

function collectSettings() {
  const maxTokens = Number(el.maxTokens?.value || 2048);
  const temperature = Number(el.temperature?.value ?? 0.7);
  return {
    systemPrompt: el.systemPrompt?.value || '',
    siteName: el.siteName?.value.trim() || 'NovaAI',
    defaultTheme: el.defaultTheme?.value || 'dark',
    temperature: Number.isFinite(temperature) ? temperature : 0.7,
    maxTokens: Number.isFinite(maxTokens) ? Math.max(128, Math.min(32000, maxTokens)) : 2048
  };
}

async function saveSettings({ successMessage = 'Settings saved.' } = {}) {
  const payload = collectSettings();
  const data = await api('/api/admin/settings', { method: 'PUT', body: payload });
  state.settings = data.settings;
  qsa('[data-site-name]').forEach((node) => {
    node.textContent = data.settings.siteName || 'NovaAI';
  });
  document.title = `Admin console — ${data.settings.siteName || 'NovaAI'}`;
  renderOverviewConnection(data.settings);
  toast(successMessage, 'success');
  refreshOverview();
  return data.settings;
}

/* -------------------------------- Forms -------------------------------- */

function updateTemperature() {
  if (!el.temperature) return;
  const value = Number(el.temperature.value);
  if (el.temperatureValue) el.temperatureValue.textContent = value.toFixed(1);
  el.temperature.style.setProperty('--pct', `${(value / 2) * 100}%`);
}

function updatePromptCount() {
  if (el.promptCount && el.systemPrompt) {
    el.promptCount.textContent = String(el.systemPrompt.value.length);
  }
}

function bindForms() {
  el.temperature?.addEventListener('input', updateTemperature);
  el.systemPrompt?.addEventListener('input', updatePromptCount);

  qs('#save-model')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await saveSettings({ successMessage: 'Model settings saved.' });
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      button.disabled = false;
    }
  });

  qs('#save-appearance')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await saveSettings({ successMessage: 'Appearance saved.' });
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      button.disabled = false;
    }
  });
}

/* ------------------------------- Overview ------------------------------- */

async function refreshOverview() {
  try {
    const data = await api('/api/admin/stats');
    state.stats = data;
    const set = (id, value) => {
      const node = qs(id);
      if (node) node.textContent = String(value);
    };
    const textItems = state.connections.text?.items || [];
    const imageItems = state.connections.image?.items || [];
    set('#stat-chat-connections', data.connections?.text ?? textItems.length);
    set('#stat-image-connections', data.connections?.image ?? imageItems.length);
    set('#stat-provider', data.provider?.name || 'Not configured');
    set('#stat-reports', data.stats.openReports ?? 0);
    if (el.reportsCount) el.reportsCount.textContent = String(data.stats.openReports ?? 0);
  } catch (err) {
    if (err.status === 401) return redirectLogin();
    if (err.status === 403) return (navigate('/chat'));
    toast(err.message, 'error');
  }
}

/* ------------------------------- Analytics ------------------------------ */

const RANGE_LABELS = { '24h': 'last 24 hours', '7d': 'last 7 days', '30d': 'last 30 days' };

function bindAnalytics() {
  qsa('[data-range]').forEach((button) => {
    button.addEventListener('click', () => {
      qsa('[data-range]').forEach((node) => node.classList.toggle('active', node === button));
      state.analyticsRange = button.dataset.range || '24h';
      loadAnalytics();
    });
  });
  qs('#analytics-refresh')?.addEventListener('click', () => loadAnalytics(true));
}

async function loadAnalytics(force = false) {
  const range = state.analyticsRange || '24h';
  if (!state.analytics || force) {
    const chart = qs('#traffic-chart');
    if (chart && !state.analytics) chart.innerHTML = '<div class="skeleton" style="height:220px"></div>';
  }
  try {
    const data = await api(`/api/admin/analytics?range=${encodeURIComponent(range)}`);
    state.analytics = data;
    renderAnalytics(data);
  } catch (err) {
    if (err.status === 401) return redirectLogin();
    if (err.status === 403) return navigate('/chat');
    toast(err.message || 'Could not load analytics.', 'error');
  }
}

function renderAnalytics(data) {
  const totals = data.totals || {};
  const set = (id, value) => {
    const node = qs(id);
    if (node) node.textContent = value;
  };
  set('#stat-an-requests', formatNumber(totals.requests));
  set('#stat-an-views', formatNumber(totals.pages));
  set('#stat-an-users', formatNumber(totals.visitors));
  set('#stat-an-errors', `${Number(totals.errorRate || 0).toFixed(1)}%`);
  set('#stat-an-latency', formatMs(totals.avgMs));
  set('#chart-sub', `Requests per ${data.range === '24h' ? 'hour' : 'day'} · ${RANGE_LABELS[data.range] || data.range}.`);
  set('#analytics-updated', 'Updated just now');

  renderTrafficChart(data.series || [], data.range);
  renderBars('#top-endpoints', (data.topEndpoints || []).map((row) => ({
    label: row.path,
    value: row.count,
    meta: `${formatMs(row.avgMs)}${row.errors ? ` · ${row.errors} error${row.errors === 1 ? '' : 's'}` : ''}`
  })), 'No API calls in this window yet.');
  renderBars('#top-pages', (data.topPages || []).map((row) => ({
    label: row.path,
    value: row.count
  })), 'No page views in this window yet.');
  renderStatuses(data.statuses || []);
  renderActivity(data.activity || {});
  renderRecent(data.recent || []);
}

function renderTrafficChart(series, range) {
  const root = qs('#traffic-chart');
  if (!root) return;

  const W = 820;
  const H = 250;
  const pad = { top: 18, right: 14, bottom: 30, left: 42 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const peak = Math.max(1, ...series.map((point) => Math.max(point.api, point.pages, point.errors)));
  const step = Math.max(1, Math.ceil(peak / 4));
  const max = step * 4;

  const xAt = (index) =>
    pad.left + (series.length <= 1 ? plotW / 2 : (index / (series.length - 1)) * plotW);
  const yAt = (value) => pad.top + plotH - (Math.max(0, value) / max) * plotH;

  const pointsFor = (key) => series.map((point, index) => ({ x: xAt(index), y: yAt(point[key]), point }));
  const apiPoints = pointsFor('api');
  const pagePoints = pointsFor('pages');
  const errorPoints = pointsFor('errors');

  const area = (points) => {
    if (!points.length) return '';
    const line = smoothPath(points);
    return `${line} L ${points[points.length - 1].x} ${pad.top + plotH} L ${points[0].x} ${pad.top + plotH} Z`;
  };

  const grid = [];
  for (let i = 0; i <= 4; i += 1) {
    const value = step * i;
    const y = yAt(value);
    grid.push(
      `<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" class="chart-grid"/>` +
      `<text x="${pad.left - 10}" y="${y + 4}" text-anchor="end" class="chart-tick">${formatNumber(value)}</text>`
    );
  }

  const labelEvery = Math.max(1, Math.ceil(series.length / 7));
  const xLabels = series
    .map((point, index) =>
      index % labelEvery === 0 || index === series.length - 1
        ? `<text x="${xAt(index)}" y="${H - 8}" text-anchor="middle" class="chart-tick">${escapeHtml(point.label)}</text>`
        : ''
    )
    .join('');

  const dots = (points, cls) =>
    points
      .map(
        ({ x, y, point }) =>
          `<circle cx="${x}" cy="${y}" r="3.2" class="chart-dot ${cls}"><title>${escapeHtml(point.label)} — ${formatNumber(point.api)} API, ${formatNumber(point.pages)} pages, ${formatNumber(point.errors)} errors</title></circle>`
      )
      .join('');

  const hasErrors = series.some((point) => point.errors > 0);

  root.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Requests over ${escapeHtml(RANGE_LABELS[range] || range)}">
      <defs>
        <linearGradient id="chartApiFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#22e6ff" stop-opacity=".30"/>
          <stop offset="100%" stop-color="#22e6ff" stop-opacity="0"/>
        </linearGradient>
        <linearGradient id="chartPageFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#a78bfa" stop-opacity=".22"/>
          <stop offset="100%" stop-color="#a78bfa" stop-opacity="0"/>
        </linearGradient>
      </defs>
      ${grid.join('')}
      <path d="${area(pagePoints)}" fill="url(#chartPageFill)"/>
      <path d="${smoothPath(pagePoints)}" class="chart-line page"/>
      <path d="${area(apiPoints)}" fill="url(#chartApiFill)"/>
      <path d="${smoothPath(apiPoints)}" class="chart-line api"/>
      ${hasErrors ? `<path d="${smoothPath(errorPoints)}" class="chart-line error"/>` : ''}
      ${xLabels}
      ${dots(apiPoints, 'api')}
      ${dots(pagePoints, 'page')}
    </svg>`;
}

function smoothPath(points) {
  if (!points.length) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let path = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const current = points[i];
    const next = points[i + 1];
    const mid = (current.x + next.x) / 2;
    path += ` C ${mid} ${current.y}, ${mid} ${next.y}, ${next.x} ${next.y}`;
  }
  return path;
}

function renderBars(selector, rows, emptyText) {
  const root = qs(selector);
  if (!root) return;
  if (!rows.length) {
    root.innerHTML = `<div class="mini-empty">${escapeHtml(emptyText)}</div>`;
    return;
  }
  const max = Math.max(1, ...rows.map((row) => row.value));
  root.innerHTML = rows
    .map(
      (row) => `
      <div class="bar-row">
        <span class="bar-label mono" title="${escapeHtml(row.label)}">${escapeHtml(row.label)}</span>
        <span class="bar-track"><span class="bar-fill" style="width:${Math.max(3, (row.value / max) * 100)}%"></span></span>
        <span class="bar-value">${formatNumber(row.value)}${row.meta ? `<em>${escapeHtml(row.meta)}</em>` : ''}</span>
      </div>`
    )
    .join('');
}

function renderStatuses(statuses) {
  const groups = [
    { key: '2xx', label: 'Success', min: 200, max: 299 },
    { key: '304', label: 'Not modified', min: 304, max: 304 },
    { key: '3xx', label: 'Redirect', min: 300, max: 399, exclude304: true },
    { key: '4xx', label: 'Client error', min: 400, max: 499 },
    { key: '5xx', label: 'Server error', min: 500, max: 599 }
  ];
  const rows = groups
    .map((group) => ({
      label: `${group.key} ${group.label}`,
      value: statuses
        .filter(
          (row) =>
            row.status >= group.min &&
            row.status <= group.max &&
            !(group.exclude304 && row.status === 304)
        )
        .reduce((sum, row) => sum + row.count, 0),
      tone: group.key === '2xx' ? 'good' : group.key === '3xx' || group.key === '304' ? 'info' : group.key === '4xx' ? 'warn' : 'bad'
    }))
    .filter((row) => row.value > 0);

  const root = qs('#status-breakdown');
  if (!root) return;
  if (!rows.length) {
    root.innerHTML = '<div class="mini-empty">No requests in this window yet.</div>';
    return;
  }
  const max = Math.max(1, ...rows.map((row) => row.value));
  root.innerHTML = rows
    .map(
      (row) => `
      <div class="bar-row">
        <span class="bar-label">${escapeHtml(row.label)}</span>
        <span class="bar-track"><span class="bar-fill ${row.tone}" style="width:${Math.max(3, (row.value / max) * 100)}%"></span></span>
        <span class="bar-value">${formatNumber(row.value)}</span>
      </div>`
    )
    .join('');
}

function renderActivity(activity) {
  const root = qs('#activity-stats');
  if (!root) return;
  const tiles = [
    ['New users', activity.signups],
    ['New chats', activity.chats],
    ['Messages', activity.messages],
    ['Photos', activity.photos]
  ];
  root.innerHTML = tiles
    .map(
      ([label, value]) => `
      <div class="mini-stat">
        <strong>${formatNumber(value)}</strong>
        <span>${escapeHtml(label)}</span>
      </div>`
    )
    .join('');
}

function renderRecent(rows) {
  const root = qs('#recent-requests');
  if (!root) return;
  if (!rows.length) {
    root.innerHTML = '<div class="mini-empty">No requests recorded yet. Traffic appears here as it happens.</div>';
    return;
  }
  root.innerHTML = `<table class="data-table analytics-table">
    <thead><tr><th>When</th><th>Method</th><th>Route</th><th>Status</th><th>Latency</th></tr></thead>
    <tbody>${rows
      .map(
        (row) => `
      <tr>
        <td class="small muted">${escapeHtml(timeAgo(row.at))}</td>
        <td><span class="method-chip ${row.kind}">${escapeHtml(row.method)}</span></td>
        <td><span class="mono small">${escapeHtml(row.path)}</span></td>
        <td><span class="status-chip ${statusTone(row.status)}">${row.status}</span></td>
        <td class="small muted">${formatMs(row.ms)}</td>
      </tr>`
      )
      .join('')}</tbody></table>`;
}

function statusTone(status) {
  if (status >= 500) return 'bad';
  if (status >= 400) return 'warn';
  if (status >= 300) return 'info';
  return 'good';
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString();
}

function formatMs(value) {
  const ms = Number(value || 0);
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.round(ms)} ms`;
}

/* -------------------------------- Storage ------------------------------- */

async function loadStorage() {
  try {
    const { storage } = await api('/api/admin/storage');
    state.storage = storage;
    renderStorage(storage);
  } catch (err) {
    if (err.status === 403) return (navigate('/chat'));
    toast(err.message || 'Could not load storage stats.', 'error');
  }
}

function renderStorage(storage) {
  const set = (id, value) => {
    const node = qs(id);
    if (node) node.textContent = String(value);
  };
  set('#storage-chats', storage.chats);
  set('#storage-messages', storage.messages);
  set('#storage-photos', storage.photos);
  set('#storage-reports', storage.reports);
  set('#storage-bytes', formatBytes(storage.bytes));
}

function bindStorage() {
  qs('#prune-storage')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const status = qs('#storage-status');
    button.disabled = true;
    if (status) status.textContent = 'Cleaning up old data…';
    try {
      const result = await api('/api/admin/storage/prune', { method: 'POST', body: {} });
      state.storage = result.storage;
      renderStorage(result.storage);
      if (status) {
        status.textContent = `Removed ${result.removed.chats} old chat${
          result.removed.chats === 1 ? '' : 's'
        }, ${result.removed.photos} photo${result.removed.photos === 1 ? '' : 's'}, and ${
          result.removed.reports
        } old report${result.removed.reports === 1 ? '' : 's'}.`;
      }
      toast('Storage cleaned up.', 'success');
      await refreshOverview();
    } catch (err) {
      if (status) status.textContent = err.message || 'Could not clean up storage.';
      toast(err.message, 'error');
    } finally {
      button.disabled = false;
    }
  });
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

/* -------------------------------- Reports ------------------------------- */

const REPORT_LABELS = {
  bug: 'Bug',
  'wrong-answer': 'Wrong answer',
  safety: 'Safety',
  ui: 'UI / UX',
  performance: 'Performance',
  other: 'Other'
};

async function loadReports() {
  try {
    const { reports } = await api('/api/admin/reports');
    state.reports = reports || [];
    renderReports();
  } catch (err) {
    if (err.status === 403) return (navigate('/chat'));
    toast(err.message, 'error');
  }
}

function renderReports() {
  if (!el.reportsBody) return;
  const query = (qs('#report-search')?.value || '').trim().toLowerCase();
  const filtered = query
    ? state.reports.filter((report) =>
        `${report.name} ${report.email} ${report.category} ${report.message} ${report.page}`
          .toLowerCase()
          .includes(query)
      )
    : state.reports;

  if (!filtered.length) {
    el.reportsBody.innerHTML = `<tr><td colspan="7"><div class="table-empty">${
      query ? 'No reports match that search.' : 'No reports yet. Bug reports from the chat header will appear here.'
    }</div></td></tr>`;
    return;
  }

  el.reportsBody.innerHTML = filtered
    .map((report) => {
      const open = report.status !== 'resolved';
      return `<tr>
        <td>
          <div class="cell-user">
            <span class="avatar sm">${escapeHtml(initials(report.name || report.email || '?'))}</span>
            <div>
              <strong>${escapeHtml(report.name || 'Unknown')}</strong>
              <span>${escapeHtml(report.email || '')}</span>
            </div>
          </div>
        </td>
        <td><span class="badge ${report.category === 'safety' ? 'badge-gold' : 'badge-accent'}">${escapeHtml(
        REPORT_LABELS[report.category] || report.category
      )}</span></td>
        <td><div class="report-text">${escapeHtml(report.message)}</div></td>
        <td class="small muted">${escapeHtml(report.page || '—')}</td>
        <td class="small muted">${escapeHtml(formatDateTime(report.created_at))}</td>
        <td><span class="badge ${open ? 'badge-gold' : 'badge-accent'}">${open ? 'Open' : 'Resolved'}</span></td>
        <td class="right">
          <span class="row-actions">
            <button class="btn btn-ghost btn-sm" type="button" data-report-status="${report.id}" data-next="${
        open ? 'resolved' : 'open'
      }">${open ? 'Resolve' : 'Reopen'}</button>
            <button class="btn btn-danger btn-sm" type="button" data-delete-report="${report.id}">Delete</button>
          </span>
        </td>
      </tr>`;
    })
    .join('');
}

function bindReports() {
  qs('#report-search')?.addEventListener('input', renderReports);

  el.reportsBody?.addEventListener('click', async (event) => {
    const statusButton = event.target.closest('[data-report-status]');
    if (statusButton) {
      try {
        await api(`/api/admin/reports/${encodeURIComponent(statusButton.dataset.reportStatus)}`, {
          method: 'PATCH',
          body: { status: statusButton.dataset.next }
        });
        toast(`Report marked ${statusButton.dataset.next}.`, 'success');
        await Promise.all([loadReports(), refreshOverview()]);
      } catch (err) {
        toast(err.message, 'error');
      }
      return;
    }

    const deleteButton = event.target.closest('[data-delete-report]');
    if (deleteButton) {
      const confirmed = await confirmAction({
        title: 'Delete this report?',
        message: 'The report will be permanently removed from the admin console.',
        confirmLabel: 'Delete report'
      });
      if (!confirmed) return;
      try {
        await api(`/api/admin/reports/${encodeURIComponent(deleteButton.dataset.deleteReport)}`, {
          method: 'DELETE'
        });
        toast('Report deleted.', 'success');
        await Promise.all([loadReports(), refreshOverview()]);
      } catch (err) {
        toast(err.message, 'error');
      }
    }
  });
}

/* -------------------------------- Import -------------------------------- */

const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
const IMPORT_ARCHIVE_MAX_BYTES = 32 * 1024 * 1024;
const importState = { files: [], busy: false };

function importUid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `f-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function isImportArchive(name) {
  return /\.(tar\.gz|tgz)$/i.test(String(name || ''));
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

function importStorageKey() {
  return qs('#import-storage-key')?.value.trim() || '';
}

function bindImport() {
  const drop = qs('#import-drop');
  const input = qs('#import-files');
  if (!drop || !input) return;

  drop.addEventListener('click', () => input.click());
  drop.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      input.click();
    }
  });
  input.addEventListener('change', () => {
    addImportFiles([...(input.files || [])]);
    input.value = '';
  });

  for (const type of ['dragenter', 'dragover']) {
    drop.addEventListener(type, (event) => {
      event.preventDefault();
      drop.classList.add('is-drag');
    });
  }
  for (const type of ['dragleave', 'dragend', 'drop']) {
    drop.addEventListener(type, (event) => {
      event.preventDefault();
      drop.classList.remove('is-drag');
    });
  }
  drop.addEventListener('drop', (event) => {
    addImportFiles([...(event.dataTransfer?.files || [])]);
  });

  qs('#import-clear')?.addEventListener('click', resetImport);
  qs('#import-analyze')?.addEventListener('click', analyzeImportFiles);
  qs('#import-confirm')?.addEventListener('click', confirmImport);
  qs('#import-report')?.addEventListener('change', (event) => {
    const box = event.target.closest('[data-import-cand]');
    if (!box) return;
    const card = box.closest('.import-cand');
    card?.classList.toggle('is-selected', box.checked);
    card?.classList.toggle('is-off', !box.checked);
    updateImportSummary();
  });
  qs('#import-file-list')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-import-remove]');
    if (!button || importState.busy) return;
    importState.files = importState.files.filter((file) => file.id !== button.dataset.importRemove);
    renderImportFiles();
    resetReport();
    syncImportButtons();
  });
}

async function addImportFiles(fileList) {
  const files = fileList.filter(Boolean);
  if (!files.length || importState.busy) return;

  const additions = [];
  for (const file of files) {
    const archive = isImportArchive(file.name);
    const limit = archive ? IMPORT_ARCHIVE_MAX_BYTES : IMPORT_MAX_BYTES;
    if (file.size > limit) {
      toast(
        `${file.name} is larger than ${archive ? '32 MB' : '5 MB'}.`,
        'error'
      );
      continue;
    }
    if (importState.files.some((item) => item.filename === file.name && item.size === file.size)) {
      continue;
    }

    let content = '';
    try {
      content = archive ? arrayBufferToBase64(await file.arrayBuffer()) : await file.text();
    } catch {
      toast(`Could not read ${file.name}.`, 'error');
      continue;
    }
    if (!content.trim()) {
      toast(`${file.name} is empty.`, 'error');
      continue;
    }
    additions.push({
      id: importUid(),
      filename: file.name,
      content,
      size: file.size,
      encoding: archive ? 'base64' : undefined,
      archive,
      analysis: null,
      error: ''
    });
  }

  if (!additions.length) return;
  importState.files.push(...additions);
  renderImportFiles();
  resetReport();
  syncImportButtons();
}

function renderImportFiles() {
  const list = qs('#import-file-list');
  if (!list) return;
  list.innerHTML = importState.files
    .map(
      (file) => `<div class="import-file">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="flex:0 0 auto;color:var(--muted)"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>
        <div class="grow">
          <strong>${escapeHtml(file.filename)}</strong>
          <span class="small muted">${file.archive ? 'Archive · ' : ''}${formatBytes(file.size)}</span>
        </div>
        <button class="icon-btn sm plain" type="button" data-import-remove="${escapeHtml(file.id)}" aria-label="Remove ${escapeHtml(file.filename)}">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>
        </button>
      </div>`
    )
    .join('');
}

function syncImportButtons() {
  const hasFiles = importState.files.length > 0;
  const analyze = qs('#import-analyze');
  const clear = qs('#import-clear');
  if (analyze) analyze.disabled = importState.busy || !hasFiles;
  if (clear) clear.disabled = importState.busy || !hasFiles;
  if (!importState.busy) {
    const status = qs('#import-status');
    if (status && !status.textContent) {
      status.textContent = hasFiles
        ? `${importState.files.length} file${importState.files.length === 1 ? '' : 's'} ready.`
        : '';
    }
  }
}

function setImportBusy(busy, message = '') {
  importState.busy = busy;
  const analyze = qs('#import-analyze');
  const clear = qs('#import-clear');
  const confirm = qs('#import-confirm');
  if (analyze) analyze.disabled = busy || !importState.files.length;
  if (clear) clear.disabled = busy || !importState.files.length;
  if (confirm) confirm.disabled = busy;
  const status = qs('#import-status');
  if (status) status.textContent = message;
  if (!busy) {
    updateImportSummary();
    syncImportButtons();
  }
}

async function analyzeImportFiles() {
  if (importState.busy || !importState.files.length) return;
  setImportBusy(true, 'Analyzing files…');
  const storageKey = importStorageKey();
  for (const file of importState.files) {
    try {
      file.analysis = await api('/api/admin/import/analyze', {
        method: 'POST',
        body: {
          filename: file.filename,
          content: file.content,
          ...(file.encoding ? { encoding: file.encoding } : {}),
          ...(storageKey ? { storageKey } : {})
        }
      });
      file.error = '';
    } catch (err) {
      file.analysis = null;
      file.error = err.message || 'Could not analyze this file.';
    }
  }
  setImportBusy(false, '');
  renderImportReport();
}

function confidenceClass(value) {
  return Number(value) >= 0.8 ? 'badge-accent' : 'badge-gold';
}

function candidateUsable(candidate) {
  return Boolean(candidate.baseUrl && Array.isArray(candidate.models) && candidate.models.length);
}

function renderImportReport() {
  const card = qs('#import-report-card');
  const report = qs('#import-report');
  const sub = qs('#import-report-sub');
  if (!card || !report) return;

  if (!importState.files.length) {
    card.hidden = true;
    report.innerHTML = '';
    return;
  }

  card.hidden = false;
  const analyzed = importState.files.filter((file) => file.analysis).length;
  if (sub) {
    sub.textContent = analyzed
      ? `${analyzed} of ${importState.files.length} file${importState.files.length === 1 ? '' : 's'} analyzed. Keys stay masked; analytics are preview only.`
      : 'Nothing is saved until you confirm.';
  }

  report.innerHTML = importState.files
    .map((file) => {
      if (file.error) {
        return `<div class="import-file-block">
          <div class="import-file-head">
            <div>
              <strong>${escapeHtml(file.filename)}</strong>
              <span class="small muted">${formatBytes(file.size)}</span>
            </div>
            <span class="badge badge-gold">Not analyzed</span>
          </div>
          <div class="import-file-body"><div class="import-error">${escapeHtml(file.error)}</div></div>
        </div>`;
      }
      if (!file.analysis) {
        return `<div class="import-file-block">
          <div class="import-file-head">
            <div>
              <strong>${escapeHtml(file.filename)}</strong>
              <span class="small muted">${formatBytes(file.size)}</span>
            </div>
            <span class="badge">Waiting</span>
          </div>
        </div>`;
      }

      const analysis = file.analysis;
      const summary = analysis.summary || {};
      const candidates = analysis.candidates || [];
      const analytics = analysis.analytics || [];
      const other = analysis.other || [];
      const warnings = summary.warnings || [];

      const candidateHtml = candidates.length
        ? candidates
            .map((candidate) => {
              const usable = candidateUsable(candidate);
              const models = candidate.models || [];
              return `<label class="import-cand ${usable ? 'is-selected' : 'is-off'}">
                <input type="checkbox" data-import-file="${escapeHtml(file.id)}" data-import-cand="${escapeHtml(
                candidate.id
              )}" ${usable ? 'checked' : ''}>
                <div class="import-cand-main">
                  <div class="import-cand-top">
                    <strong>${escapeHtml(candidate.label)}</strong>
                    <span class="badge ${confidenceClass(candidate.confidence)}">${Math.round(
                (Number(candidate.confidence) || 0) * 100
              )}% confidence</span>
                    <span class="badge">${escapeHtml(candidate.catalogId || 'custom')}</span>
                  </div>
                  <div><span class="import-key">${escapeHtml(candidate.keyMasked || 'key hidden')}</span></div>
                  <div class="import-meta">
                    <span>Base URL: <code>${escapeHtml(candidate.baseUrl || 'not found')}</code></span>
                    <span>Source: <code>${escapeHtml(
                      [candidate.source, candidate.keyPath].filter(Boolean).join(' · ') || ''
                    )}</code></span>
                  </div>
                  ${
                    models.length
                      ? `<div class="import-chips">${models
                          .slice(0, 12)
                          .map((model) => `<span class="import-chip">${escapeHtml(model)}</span>`)
                          .join('')}</div>`
                      : '<div class="import-empty">No model ids found — this one needs a model before it can be imported.</div>'
                  }
                  <div class="import-notes">${escapeHtml(candidate.notes || '')}</div>
                  ${
                    usable
                      ? ''
                      : '<div class="import-empty">Missing a base URL or model, so this connection is unchecked.</div>'
                  }
                </div>
              </label>`;
            })
            .join('')
        : '<div class="import-empty">No API connections were found in this file.</div>';

      const analyticsHtml = analytics.length
        ? `<div>
            <div class="import-section-title">Analytics preview · never imported</div>
            ${analytics
              .map(
                (entry) => `<div class="import-preview-row">
                  <span><strong>${escapeHtml(entry.label)}</strong> <span class="small muted">${escapeHtml(
                  entry.path
                )}</span></span>
                  <span class="small muted">${Number(entry.rows || 0)} row${
                  Number(entry.rows || 0) === 1 ? '' : 's'
                } · ${(entry.columns || []).slice(0, 8).map((column) => escapeHtml(column)).join(', ')}</span>
                </div>`
              )
              .join('')}
          </div>`
        : '';

      const otherHtml = other.length
        ? `<div>
            <div class="import-section-title">Other sections</div>
            ${other
              .slice(0, 8)
              .map(
                (entry) => `<div class="import-preview-row">
                  <span>${escapeHtml(entry.label)}</span>
                  <span class="small muted">${escapeHtml(entry.type || '')} · ${escapeHtml(entry.path || '')}</span>
                </div>`
              )
              .join('')}
            ${other.length > 8 ? `<div class="import-empty" style="margin-top:6px">+${other.length - 8} more</div>` : ''}
          </div>`
        : '';

      return `<div class="import-file-block">
        <div class="import-file-head">
          <div>
            <strong>${escapeHtml(file.filename)}</strong>
            <span class="small muted">${escapeHtml(String(analysis.format || 'file').toUpperCase())} · ${formatBytes(
        analysis.size
      )} · ${Number(summary.apiConnections || 0)} API · ${Number(summary.analytics || 0)} analytics · ${Number(
        summary.other || 0
      )} other</span>
          </div>
          <span class="badge ${analysis.aiUsed ? 'badge-gold' : 'badge-accent'}">${
        analysis.aiUsed ? 'AI assisted' : 'Rules based'
      }</span>
        </div>
        <div class="import-file-body">
          ${warnings.length ? `<ul class="import-warnings">${warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join('')}</ul>` : ''}
          ${candidateHtml}
          ${analyticsHtml}
          ${otherHtml}
        </div>
      </div>`;
    })
    .join('');

  fillImportActivate();
  updateImportSummary();
}

function fillImportActivate() {
  const select = qs('#import-activate');
  if (!select) return;
  const previous = select.value;
  const options = ['<option value="">Keep current active connection</option>'];
  for (const file of importState.files) {
    for (const candidate of file.analysis?.candidates || []) {
      if (!candidateUsable(candidate)) continue;
      options.push(
        `<option value="${escapeHtml(file.id)}::${escapeHtml(candidate.id)}">${escapeHtml(
          candidate.label
        )} — ${escapeHtml(file.filename)}</option>`
      );
    }
  }
  select.innerHTML = options.join('');
  if ([...select.options].some((option) => option.value === previous)) select.value = previous;
}

function selectedImportIds(fileId) {
  return [...document.querySelectorAll(`[data-import-file="${CSS.escape(fileId)}"][data-import-cand]`)]
    .filter((box) => box.checked)
    .map((box) => box.dataset.importCand);
}

function updateImportSummary() {
  const summary = qs('#import-confirm-summary');
  const confirm = qs('#import-confirm');
  if (!summary || !confirm) return;

  let total = 0;
  let files = 0;
  for (const file of importState.files) {
    const count = file.analysis ? selectedImportIds(file.id).length : 0;
    if (count) {
      total += count;
      files += 1;
    }
  }

  summary.textContent = total
    ? `${total} connection${total === 1 ? '' : 's'} from ${files} file${files === 1 ? '' : 's'} will be saved.`
    : 'No connections selected.';
  confirm.disabled = importState.busy || total === 0;
  confirm.textContent = total ? `Import ${total} connection${total === 1 ? '' : 's'}` : 'Import selected';
}

async function confirmImport() {
  if (importState.busy) return;

  const plans = [];
  for (const file of importState.files) {
    if (!file.analysis) continue;
    const ids = selectedImportIds(file.id);
    if (ids.length) plans.push({ file, ids });
  }
  if (!plans.length) {
    toast('Select at least one connection to import.', 'error');
    return;
  }

  const activateValue = qs('#import-activate')?.value || '';
  const [activateFile, activateCandidate] = activateValue.split('::');

  setImportBusy(true, 'Importing…');
  let imported = 0;
  let updated = 0;
  let skipped = 0;
  const warnings = [];
  const failures = [];
  const storageKey = importStorageKey();

  for (const { file, ids } of plans) {
    try {
      const result = await api('/api/admin/import/apply', {
        method: 'POST',
        body: {
          filename: file.filename,
          content: file.content,
          ...(file.encoding ? { encoding: file.encoding } : {}),
          ...(storageKey ? { storageKey } : {}),
          selectedIds: ids,
          ...(activateFile === file.id && activateCandidate ? { activateId: activateCandidate } : {})
        }
      });
      imported += Number(result.imported || 0);
      updated += Number(result.updated || 0);
      skipped += Number(result.skipped || 0);
      for (const warning of result.warnings || []) warnings.push(warning);
    } catch (err) {
      failures.push(`${file.filename}: ${err.message || 'import failed'}`);
    }
  }

  setImportBusy(false, '');
  if (imported || updated) {
    toast(
      `${imported} connection${imported === 1 ? '' : 's'} added${
        updated ? `, ${updated} updated` : ''
      }${skipped ? `, ${skipped} skipped` : ''}.`,
      'success'
    );
    if (warnings.length) toast(warnings[0], 'error');
    await Promise.all([loadConnections(), loadSettings(), refreshOverview()]);
    resetImport();
  } else {
    toast(failures[0] || warnings[0] || 'Nothing was imported.', 'error');
  }

  for (const failure of failures.slice(0, 3)) toast(failure, 'error');
}

function resetReport() {
  const card = qs('#import-report-card');
  const report = qs('#import-report');
  const select = qs('#import-activate');
  if (card) card.hidden = true;
  if (report) report.innerHTML = '';
  if (select) select.innerHTML = '<option value="">Keep current active connection</option>';
  updateImportSummary();
}

function resetImport() {
  if (importState.busy) return;
  importState.files = [];
  renderImportFiles();
  resetReport();
  const status = qs('#import-status');
  if (status) status.textContent = '';
  const storageKey = qs('#import-storage-key');
  if (storageKey) storageKey.value = '';
  syncImportButtons();
}

/* ------------------------------- Helpers -------------------------------- */

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatDateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function redirectLogin() {
  navigate('/login?next=%2Fadmin');
}

function bindMobileNav() {
  const sidebar = qs('#admin-sidebar');
  const backdrop = qs('#admin-backdrop');
  const open = () => {
    sidebar?.classList.add('open');
    if (backdrop) backdrop.hidden = false;
  };
  const close = () => {
    sidebar?.classList.remove('open');
    if (backdrop) backdrop.hidden = true;
  };
  qs('#admin-menu')?.addEventListener('click', open);
  qs('#admin-close')?.addEventListener('click', close);
  backdrop?.addEventListener('click', close);
  window.__closeAdminNav = close;
}

function closeMobileNav() {
  if (typeof window.__closeAdminNav === 'function') window.__closeAdminNav();
}

/** Lightweight confirm dialog that matches the app's look. */
function confirmAction({ title, message, confirmLabel = 'Confirm' }) {
  return new Promise((resolve) => {
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.innerHTML = `
      <div class="modal-backdrop"></div>
      <div class="modal-card">
        <h3 style="margin-bottom:6px">${escapeHtml(title)}</h3>
        <p class="small muted" style="margin-bottom:22px">${escapeHtml(message)}</p>
        <div class="row gap-8" style="justify-content:flex-end">
          <button class="btn btn-ghost btn-sm" type="button" data-cancel>Cancel</button>
          <button class="btn btn-danger btn-sm" type="button" data-confirm>${escapeHtml(confirmLabel)}</button>
        </div>
      </div>`;
    document.body.appendChild(modal);

    const finish = (value) => {
      modal.remove();
      resolve(value);
    };
    modal.querySelector('[data-cancel]')?.addEventListener('click', () => finish(false));
    modal.querySelector('.modal-backdrop')?.addEventListener('click', () => finish(false));
    modal.querySelector('[data-confirm]')?.addEventListener('click', () => finish(true));
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape' && document.body.contains(modal)) finish(false);
      },
      { once: true }
    );
    modal.querySelector('[data-confirm]')?.focus();
  });
}

// Storage uses its own binder because the panel is independent of the others.
bindStorage();

boot();
