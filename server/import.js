import crypto from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import initSqlJs from 'sql.js/dist/sql-wasm-inline.js';
import { z } from 'zod';
import { all } from './db.js';
import { getProvider, PROVIDERS } from './providers.js';
import { normalizeApiKey } from './security.js';
import { streamProvider } from './ai.js';
import {
  getActiveProviderRow,
  getDecryptedApiKey,
  getLegacyApiKey,
  getSettings,
  listEnabledProviderRows,
  providerForSettings,
  publicApiProvider,
  rowApiKey,
  saveApiProvider
} from './settings.js';

const MAX_CONTENT_BYTES = 5 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 32 * 1024 * 1024;
const MAX_TAR_BYTES = 96 * 1024 * 1024;
const MAX_ARCHIVE_TEXT_BYTES = 2 * 1024 * 1024;
const MAX_ARCHIVE_FILES = 200;
const MAX_DEPTH = 40;
const MAX_NODES = 50_000;
const MAX_CSV_ROWS = 10_000;
const MAX_MODELS = 50;
const MAX_AI_SECTIONS = 20;

const KEY_NAME_RE = /(api[_-]?key|apikey|secret|token|access[_-]?token|bearer|auth|authorization|client[_-]?secret|private[_-]?key)/i;
const BASE_FIELD_RE = /(^|[._-])(base[_-]?url|baseurl|endpoint|api[_-]?url|url|host|api[_-]?base|base)$/i;
const MODELS_FIELD_RE = /(^|[._-])(models?|model[_-]?ids?|model[_-]?list|modelid|model[_-]?id)$/i;
const LABEL_FIELD_RE = /(^|[._-])(label|name|provider|service|account|title)$/i;
const DATE_FIELD_RE = /^(date|day|timestamp|period|time|month|week|created[_-]?at|updated[_-]?at|datetime)$/i;
const METRIC_FIELD_RE = /(tokens?|requests?|cost|spend|credits?|count|total|usage|amount|price|calls?|latency|duration)/i;
const MODEL_ID_RE = /^[\w.~-]+\/[\w.:~-]+$/;

const KEY_PREFIXES = [
  ['sk-or-v1-', 'openrouter'],
  ['sk-ant-', 'anthropic'],
  ['sk-proj-', 'openai'],
  ['sk-', 'openai'],
  ['gsk_', 'groq'],
  ['xai-', 'xai'],
  ['AIza', 'google'],
  ['hf_', 'huggingface'],
  ['csk-', 'cerebras'],
  ['pplx-', 'perplexity'],
  ['nvapi-', 'nvidia']
];

const HOST_TO_CATALOG = new Map();
const KNOWN_MODELS = new Set();

for (const provider of PROVIDERS) {
  if (provider.baseUrl) {
    try {
      const host = new URL(provider.baseUrl).hostname.toLowerCase().replace(/^www\./, '');
      if (host && !HOST_TO_CATALOG.has(host)) HOST_TO_CATALOG.set(host, provider.id);
    } catch {
      // A provider with a non-URL base URL is simply not in the host map.
    }
  }
  for (const model of provider.models || []) KNOWN_MODELS.add(model);
}

const KEY_TOKEN_RE = /(sk-or-v1-[A-Za-z0-9_-]{6,}|sk-ant-[A-Za-z0-9_-]{6,}|sk-[A-Za-z0-9_-]{12,}|gsk_[A-Za-z0-9]{6,}|xai-[A-Za-z0-9_-]{6,}|AIza[A-Za-z0-9_-]{12,}|hf_[A-Za-z0-9]{6,}|csk-[A-Za-z0-9]{6,}|pplx-[A-Za-z0-9]{6,}|nvapi-[A-Za-z0-9_-]{6,})/g;

const analyzeSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  content: z.string().min(1),
  encoding: z.enum(['base64']).optional(),
  storageKey: z.string().trim().min(1).max(1000).optional()
});

const applySchema = z.object({
  filename: z.string().trim().min(1).max(255),
  content: z.string().min(1),
  encoding: z.enum(['base64']).optional(),
  storageKey: z.string().trim().min(1).max(1000).optional(),
  selectedIds: z.array(z.string().trim().min(1).max(160)).min(1).max(100),
  activateId: z.string().trim().max(160).optional()
});

/* ------------------------------- Utilities ------------------------------ */

function hash(value) {
  return crypto.createHash('sha1').update(String(value)).digest('hex');
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function typeName(value) {
  if (Array.isArray(value)) return 'array';
  if (value === null) return 'null';
  if (isPlainObject(value)) return 'object';
  return typeof value;
}

function lastSegment(path) {
  const match = String(path || '').match(/([^.[\]]+)\s*$/);
  return match ? match[1] : String(path || '');
}

function humanize(value) {
  const text = redactText(String(value || ''), 160)
    .replace(/[._\-[\]/]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return 'Section';
  return text.replace(/\b\w/g, (character) => character.toUpperCase()).slice(0, 80);
}

function cleanLabel(value) {
  if (typeof value !== 'string') return '';
  const label = redactText(value, 80).replace(/\s+/g, ' ').trim();
  if (!label) return '';
  if (/^(api|key|token|secret|credentials?|config|configuration|default)$/i.test(label)) return '';
  return label;
}

function normalizeBaseUrl(value) {
  return String(value || '').trim().replace(/\/+$/, '').toLowerCase();
}

function normalizeLabel(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function normalizeUrl(value) {
  let text = String(value || '').trim();
  if (!text) return '';
  if (text.startsWith('//')) text = `https:${text}`;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    if (/^(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(text) || /^[\w.-]+\.[a-z]{2,}(?::\d+)?(?:\/|$)/i.test(text)) {
      text = `https://${text}`;
    }
  }
  return text;
}

function hostForUrl(value) {
  try {
    return new URL(String(value || '')).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function catalogForHost(host) {
  if (!host) return '';
  if (HOST_TO_CATALOG.has(host)) return HOST_TO_CATALOG.get(host);
  for (const [known, id] of HOST_TO_CATALOG) {
    if (host.endsWith(`.${known}`)) return id;
  }
  return '';
}

function catalogForUrl(value) {
  return catalogForHost(hostForUrl(value));
}

function keyPrefix(value) {
  return KEY_PREFIXES.find(([prefix]) => value.startsWith(prefix)) || null;
}

function maskKey(value) {
  const key = normalizeApiKey(value);
  if (!key) return '';
  const prefix = KEY_PREFIXES.find(([head]) => key.startsWith(head));
  const head = prefix ? prefix[0] : key.slice(0, 10);
  if (key.length <= head.length + 4) {
    return `${key.slice(0, Math.min(3, key.length))}…`;
  }
  return `${head}…${key.slice(-4)}`;
}

function redactText(value, max = 240) {
  let text = String(value ?? '');
  text = text.replace(KEY_TOKEN_RE, (match) => maskKey(match));
  text = text.replace(/([?&](?:api[_-]?key|key|token|access_token|secret)=)[^&\s]+/gi, '$1••••');
  text = text.replace(/\/\/([^/@\s]+)@/g, '//••••@');
  if (text.length > max) text = `${text.slice(0, Math.max(1, max - 1))}…`;
  return text;
}

function shannonEntropy(value) {
  if (!value) return 0;
  const counts = new Map();
  for (const character of value) {
    counts.set(character, (counts.get(character) || 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const probability = count / value.length;
    entropy -= probability * Math.log2(probability);
  }
  return entropy;
}

function looksLikeSecret(value) {
  const key = normalizeApiKey(value);
  if (key.length < 8 || key.length > 3000) return false;
  if (/\s/.test(key)) return false;
  if (/^https?:\/\//i.test(key)) return false;
  if (/^(your|example|sample|changeme|change-me|placeholder|replace|none|null|undefined|true|false|bearer|secret|token|key)$/i.test(key)) {
    return false;
  }
  if (/^<.*>$/.test(key)) return false;
  if (/^[x*]{3,}$/i.test(key)) return false;
  if (/^[0-9]+$/.test(key)) return false;
  return true;
}

function isNumeric(value) {
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'string') return false;
  const text = value.trim();
  return Boolean(text) && Number.isFinite(Number(text));
}

function isModelId(value) {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  if (!text || text.length > 200) return false;
  if (KNOWN_MODELS.has(text)) return true;
  return MODEL_ID_RE.test(text) && !text.includes('://');
}

function extractModels(value) {
  if (Array.isArray(value)) {
    return value.filter((item) => typeof item === 'string').map((item) => item.trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    return value.split(/[\n,]+/).map((item) => item.trim()).filter(Boolean);
  }
  return [];
}

function dedupeModels(values) {
  const seen = new Set();
  const out = [];
  for (const value of values || []) {
    const model = String(value || '').trim();
    if (!model || model.length > 200 || seen.has(model)) continue;
    seen.add(model);
    out.push(model);
    if (out.length >= MAX_MODELS) break;
  }
  return out;
}

function scanModels(node, out, limit = 300) {
  let count = 0;
  const walk = (value, depth) => {
    if (count >= limit || depth > 3) return;
    count += 1;
    if (typeof value === 'string') {
      if (isModelId(value)) out.add(value.trim());
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 50)) walk(item, depth + 1);
      return;
    }
    if (isPlainObject(value)) {
      for (const item of Object.values(value).slice(0, 50)) walk(item, depth + 1);
    }
  };
  walk(node, 0);
}

function findField(object, regex, path, { allowArray = false } = {}) {
  if (!isPlainObject(object)) return null;
  for (const [key, value] of Object.entries(object)) {
    const isString = typeof value === 'string' && value.trim();
    const isArray = allowArray && Array.isArray(value) && value.length > 0;
    if (regex.test(key) && (isString || isArray)) {
      return {
        key,
        value: isString ? value.trim() : value,
        path: path ? `${path}.${key}` : key
      };
    }
  }
  return null;
}

function findEnvField(env, group, regex) {
  const prefix = group === 'DEFAULT' ? '' : `${group}_`;
  for (const [name, value] of Object.entries(env)) {
    if (prefix && !name.startsWith(prefix)) continue;
    if (!prefix && name.includes('_') && !/^[A-Z0-9_]+$/.test(name)) continue;
    if (regex.test(name) && String(value || '').trim()) {
      return { name, value: String(value).trim() };
    }
  }
  return null;
}

/* -------------------------------- Parsing ------------------------------- */

function looksLikeYaml(filename, content) {
  if (/\.ya?ml$/i.test(filename)) return true;
  const lines = String(content || '').split(/\r?\n/).slice(0, 60);
  const hasMarker = lines.some((line) => /^\s*---\s*$/.test(line));
  if (!hasMarker) return false;
  return lines.some((line) => /^\s*[A-Za-z0-9_.-]+:\s*(\S|$)/.test(line));
}

function parseDelimited(text, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (character === '"') {
      quoted = true;
    } else if (character === delimiter) {
      row.push(field);
      field = '';
    } else if (character === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (character !== '\r') {
      field += character;
    }
  }

  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((item) => item.some((cell) => String(cell).trim() !== ''));
}

function detectDelimiter(text) {
  const lines = String(text || '').split(/\r?\n/).filter((line) => line.trim()).slice(0, 12);
  if (lines.length < 2) return null;

  let best = null;
  for (const delimiter of [',', '\t', ';']) {
    const rows = lines.map((line) => parseDelimited(line, delimiter)[0] || []);
    const width = rows[0]?.length || 0;
    if (width < 2) continue;
    if (rows.every((row) => row.length === width) && (!best || width > best.width)) {
      best = { delimiter, width };
    }
  }
  return best?.delimiter || null;
}

function detectFormat(text) {
  try {
    JSON.parse(text);
    return 'json';
  } catch {
    // Try the remaining formats.
  }

  const lines = String(text || '').split(/\r?\n/).filter((line) => line.trim());
  if (lines.length) {
    let allJson = true;
    for (const line of lines) {
      try {
        JSON.parse(line);
      } catch {
        allJson = false;
        break;
      }
    }
    if (allJson) return 'jsonl';
  }

  if (detectDelimiter(text)) return 'csv';

  const envLines = lines.filter((line) => !line.trim().startsWith('#'));
  if (envLines.length && envLines.every((line) => /^[A-Z0-9_]+\s*=\s*.+/.test(line.trim()))) {
    return 'env';
  }

  return 'text';
}

function parseEnv(text) {
  const env = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^([A-Za-z0-9_.-]+)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    env[match[1]] = value;
  }
  return env;
}

/* ------------------------------- Analyzer ------------------------------- */

function createContext() {
  return {
    nodes: 0,
    warnings: new Set(),
    apiCandidates: [],
    keyPaths: new Set(),
    seenSecrets: new Set(),
    apiPaths: new Set(),
    analytics: [],
    analyticsPaths: new Set(),
    usageModels: new Set(),
    sections: []
  };
}

function makeApiCandidate(ctx, input) {
  const rawKey = normalizeApiKey(input.rawKey);
  if (!looksLikeSecret(rawKey)) return null;

  const prefix = keyPrefix(rawKey);
  const baseUrl = normalizeUrl(input.baseUrl || '');
  const hostCatalog = catalogForUrl(baseUrl);
  const catalogId =
    input.forceCatalogId || hostCatalog || prefix?.[1] || input.catalogId || 'custom';
  const catalog = getProvider(catalogId);
  const providerName = catalog?.id === catalogId ? catalog.name : '';
  const label =
    cleanLabel(input.labelHint) ||
    providerName ||
    humanize(input.keyName || lastSegment(input.keyPath)) ||
    'Custom connection';

  const models = dedupeModels(input.models || []);
  if (!models.length && catalog?.models?.length) models.push(catalog.models[0]);
  const resolvedBaseUrl = baseUrl || catalog?.baseUrl || '';

  let confidence = 0.5;
  if (input.nameMatch) confidence = 0.7;
  if (prefix) confidence = 0.9;
  if (prefix && hostCatalog && hostCatalog === prefix[1]) confidence = 0.95;
  else if (prefix && hostCatalog) confidence = 0.95;
  else if (input.nameMatch && hostCatalog) confidence = 0.85;

  const notes = [];
  const providerOverride = input.forceCatalogId && input.forceCatalogId !== prefix?.[1]
    ? input.forceCatalogId
    : '';
  if (prefix && !providerOverride) notes.push(`Key prefix matches ${getProvider(prefix[1]).name}`);
  if (hostCatalog) notes.push(`Base URL host matches ${getProvider(hostCatalog).name}`);
  if (providerOverride && input.catalogId && input.catalogId !== 'custom') {
    notes.push(`Provider named ${getProvider(input.catalogId).name} in the export`);
  }
  if (input.nameMatch) notes.push('Credential field name');
  if (!prefix && !input.nameMatch) notes.push('High-entropy value next to API config');
  if (models.length) notes.push(`${models.length} model id${models.length === 1 ? '' : 's'} found`);
  if (!resolvedBaseUrl) notes.push('No base URL found');
  if (prefix && hostCatalog && prefix[1] !== hostCatalog && !providerOverride) {
    ctx.warnings.add('A key prefix and base URL pointed to different providers; the base URL host was used.');
  }

  const fields = [];
  if (input.baseField?.path) {
    fields.push({ path: input.baseField.path, preview: redactText(input.baseField.value, 300) });
  }
  if (input.modelsField?.path) {
    fields.push({ path: input.modelsField.path, preview: redactText(models.join(', '), 300) });
  }
  if (input.labelField?.path) {
    fields.push({ path: input.labelField.path, preview: redactText(input.labelField.value, 120) });
  }

  const keyPath = input.keyPath;
  if (ctx.keyPaths.has(keyPath)) return null;
  const dedupe = hash(`${rawKey}|${normalizeBaseUrl(resolvedBaseUrl)}`);
  if (ctx.seenSecrets.has(dedupe)) return null;

  ctx.keyPaths.add(keyPath);
  ctx.seenSecrets.add(dedupe);
  if (input.parentPath) ctx.apiPaths.add(input.parentPath);

  const candidate = {
    id: hash(`api:${keyPath}`),
    category: 'api',
    confidence,
    label,
    catalogId,
    baseUrl: resolvedBaseUrl,
    models,
    keyMasked: maskKey(rawKey),
    keyPath,
    notes: notes.join(' · '),
    fields,
    rawKey,
    parentPath: input.parentPath || ''
  };
  ctx.apiCandidates.push(candidate);
  return candidate;
}

function collectApiCandidates(object, path, parent, parentPath, ctx) {
  if (!isPlainObject(object)) return;

  const baseField = findField(object, BASE_FIELD_RE, path) || findField(parent, BASE_FIELD_RE, parentPath);
  const modelsField =
    findField(object, MODELS_FIELD_RE, path, { allowArray: true }) ||
    findField(parent, MODELS_FIELD_RE, parentPath, { allowArray: true });
  const labelField = findField(object, LABEL_FIELD_RE, path) || findField(parent, LABEL_FIELD_RE, parentPath);

  const baseUrl = baseField?.value || '';
  const hostCatalog = catalogForUrl(baseUrl);
  let models = extractModels(modelsField?.value);
  const modelSet = new Set(models);
  scanModels(object, modelSet, 200);
  models = [...modelSet];

  for (const [keyName, value] of Object.entries(object)) {
    if (typeof value !== 'string') continue;
    const rawKey = normalizeApiKey(value);
    if (!looksLikeSecret(rawKey)) continue;

    const prefix = keyPrefix(rawKey);
    const nameMatch = KEY_NAME_RE.test(keyName);
    const highEntropy = rawKey.length >= 20 && shannonEntropy(rawKey) >= 3.5;
    const signal =
      nameMatch ||
      Boolean(prefix) ||
      (highEntropy && Boolean(baseUrl)) ||
      (models.length > 0 && Boolean(hostCatalog));
    if (!signal) continue;

    makeApiCandidate(ctx, {
      keyPath: `${path}.${keyName}`,
      parentPath: path,
      rawKey,
      baseUrl,
      models,
      labelHint: labelField?.value,
      nameMatch,
      keyName,
      baseField,
      modelsField,
      labelField
    });
  }
}

function maybeAnalytics(node, path, keyName, ctx) {
  if (ctx.analyticsPaths.has(path) || ctx.apiPaths.has(path)) return;
  for (const known of ctx.analyticsPaths) {
    if (path.startsWith(`${known}.`) || path.startsWith(`${known}[`)) return;
  }

  let columns = [];
  let rows = 0;
  let matched = false;

  if (Array.isArray(node)) {
    if (!node.length) return;
    const sample = node.slice(0, 10);
    if (sample.every((item) => typeof item === 'number')) {
      if (/usage|daily|data|stats|metrics/i.test(keyName || '')) {
        columns = ['value'];
        rows = node.length;
        matched = true;
      }
    } else {
      const objects = sample.filter(isPlainObject);
      if (objects.length) {
        const keySet = new Set();
        for (const item of objects) {
          for (const key of Object.keys(item)) keySet.add(key);
        }
        columns = [...keySet].slice(0, 30);
        const dateColumn = columns.find((column) => DATE_FIELD_RE.test(column));
        const metricColumns = columns.filter(
          (column) =>
            METRIC_FIELD_RE.test(column) &&
            objects.some((item) => isNumeric(item[column]))
        );
        if (dateColumn && metricColumns.length >= 2) matched = true;
        else if (/^(usage|daily|data|stats|metrics)$/i.test(keyName || '') && metricColumns.length >= 2) {
          matched = true;
        }
        rows = node.length;
      }
    }
  } else if (isPlainObject(node)) {
    columns = Object.keys(node).slice(0, 30);
    const dateColumn = columns.find((column) => DATE_FIELD_RE.test(column));
    const metricColumns = columns.filter(
      (column) => METRIC_FIELD_RE.test(column) && isNumeric(node[column])
    );
    if (dateColumn && metricColumns.length >= 2) {
      matched = true;
      rows = 1;
    }
  }

  if (!matched) return;
  ctx.analytics.push({
    id: hash(`analytics:${path}`),
    label: humanize(keyName || lastSegment(path)),
    path,
    rows,
    columns
  });
  ctx.analyticsPaths.add(path);
  scanModels(node, ctx.usageModels, 500);
}

function walk(node, path, depth, parent, parentPath, ctx) {
  ctx.nodes += 1;
  if (ctx.nodes > MAX_NODES) {
    ctx.warnings.add('The file is very large, so the preview stopped after 50,000 values.');
    return;
  }
  if (depth > MAX_DEPTH) {
    ctx.warnings.add('The file nests deeper than 40 levels, so deeper values were skipped.');
    return;
  }

  if (Array.isArray(node)) {
    maybeAnalytics(node, path, lastSegment(path), ctx);
    node.forEach((item, index) => walk(item, `${path}[${index}]`, depth + 1, node, path, ctx));
    return;
  }

  if (isPlainObject(node)) {
    collectApiCandidates(node, path, parent, parentPath, ctx);
    maybeAnalytics(node, path, lastSegment(path), ctx);
    for (const [key, value] of Object.entries(node)) {
      walk(value, `${path}.${key}`, depth + 1, node, path, ctx);
    }
  }
}

function analyzeJson(filename, content, ctx, storageKey) {
  let root;
  try {
    root = JSON.parse(content);
  } catch {
    throw new Error('That JSON could not be parsed. Check for a missing comma, quote, or bracket.');
  }

  const transfer = openProviderTransfer(root, storageKey);
  if (transfer) return analyzeProviderTransfer(filename, transfer, ctx);

  const sections = [];

  if (Array.isArray(root)) {
    sections.push({ path: '$', name: 'root', type: 'array', node: root });
    walk(root, '$', 0, null, '', ctx);
  } else if (isPlainObject(root)) {
    for (const [key, value] of Object.entries(root)) {
      sections.push({ path: `$.${key}`, name: key, type: typeName(value), node: value });
    }
    walk(root, '$', 0, null, '', ctx);
  } else {
    sections.push({ path: '$', name: 'root', type: typeName(root), node: root });
    walk(root, '$', 0, null, '', ctx);
  }

  return sections;
}

const TRANSFER_FORMAT = 'omniroute-provider-transfer';

/**
 * OmniRoute "transfer" exports are a cleartext header plus a scrypt +
 * AES-256-GCM sealed payload. The clear part carries counts only, so the
 * passphrase (typed into the import panel) has to be used to open it.
 */
function openProviderTransfer(root, passphrase) {
  if (!isPlainObject(root) || root.format !== TRANSFER_FORMAT) return null;
  if (Array.isArray(root.providerConnections)) return root;

  const sealed = root.sealed;
  if (!isPlainObject(sealed)) {
    throw new Error('That transfer file is missing its sealed payload.');
  }
  if (String(sealed.alg || '').toLowerCase() !== 'aes-256-gcm') {
    throw new Error('That transfer file uses an unsupported seal.');
  }
  if (String(sealed.kdf || '').toLowerCase() !== 'scrypt') {
    throw new Error('That transfer file uses an unsupported key derivation.');
  }

  const secret = String(passphrase || '').trim();
  if (!secret) {
    throw new Error(
      'This OmniRoute transfer file is passphrase-sealed. Paste the passphrase you chose when exporting it into the OmniRoute storage key field, then analyze again.'
    );
  }

  const n = Number(sealed.n);
  const r = Number(sealed.r);
  const p = Number(sealed.p);
  if (
    !Number.isInteger(n) || n < 1024 || n > 2 ** 18 || (n & (n - 1)) !== 0 ||
    !Number.isInteger(r) || r < 1 || r > 8 ||
    !Number.isInteger(p) || p < 1 || p > 4
  ) {
    throw new Error('That transfer file has an unsupported key-derivation cost.');
  }

  let salt;
  let iv;
  let tag;
  let data;
  try {
    salt = Buffer.from(String(sealed.salt || ''), 'base64');
    iv = Buffer.from(String(sealed.iv || ''), 'base64');
    tag = Buffer.from(String(sealed.tag || ''), 'base64');
    data = Buffer.from(String(sealed.data || ''), 'base64');
  } catch {
    throw new Error('That transfer file has an unreadable sealed payload.');
  }
  if (salt.length < 8 || salt.length > 64 || iv.length !== 12 || tag.length !== 16) {
    throw new Error('That transfer file has an unreadable sealed payload.');
  }
  if (!data.length || data.length > MAX_ARCHIVE_BYTES) {
    throw new Error('That transfer file has an unreadable sealed payload.');
  }

  const version = Number(root.version) || 1;
  let plain;
  try {
    const key = crypto.scryptSync(secret.normalize('NFC'), salt, 32, {
      N: n,
      r,
      p,
      maxmem: 256 * n * r
    });
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
    decipher.setAAD(Buffer.from(`${TRANSFER_FORMAT}:v${version}`, 'utf8'));
    decipher.setAuthTag(tag);
    plain = Buffer.concat([decipher.update(data), decipher.final()]);
  } catch {
    throw new Error(
      'The passphrase did not open this OmniRoute transfer file. Check it and try again.'
    );
  }

  let payload;
  try {
    payload = JSON.parse(plain.toString('utf8'));
  } catch {
    throw new Error('That transfer file did not contain readable JSON.');
  }
  if (!isPlainObject(payload) || !Array.isArray(payload.providerConnections)) {
    throw new Error('That transfer file did not contain any provider connections.');
  }
  return payload;
}

function analyzeProviderTransfer(name, payload, ctx) {
  const sections = [];
  const connections = payload.providerConnections.filter(isPlainObject);
  const nodes = Array.isArray(payload.providerNodes) ? payload.providerNodes.filter(isPlainObject) : [];
  const nodeById = new Map(nodes.map((node) => [String(node.sourceId ?? node.id ?? ''), node]));
  const sectionRows = [];
  let skipped = 0;

  for (let index = 0; index < connections.length; index += 1) {
    const connection = connections[index];
    const rawKey = normalizeApiKey(connection.apiKey);
    if (!rawKey || !looksLikeSecret(rawKey)) {
      skipped += 1;
      continue;
    }

    const providerId = String(connection.provider || '');
    const node = nodeById.get(providerId);
    const catalogId = omniRouteCatalogId(providerId, node);
    // The transfer names the provider explicitly, so that identity wins over
    // key-prefix guessing (a DeepSeek sk- key is not an OpenAI key). Unknown
    // provider ids stay "custom" rather than being guessed from the key shape.
    const forceCatalogId = node
      ? String(node.apiType || '').toLowerCase() === 'anthropic'
        ? 'anthropic'
        : 'custom'
      : catalogId;
    const catalog = getProvider(forceCatalogId || catalogId);
    const specific = isPlainObject(connection.providerSpecificData)
      ? connection.providerSpecificData
      : {};
    let baseUrl = normalizeUrl(node?.baseUrl || node?.base_url || specific.baseUrl || '');
    if (!baseUrl && catalogId === 'cloudflare-workers-ai' && specific.accountId) {
      baseUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
        String(specific.accountId)
      )}/ai/v1`;
    }
    const models = omniRouteModels({ default_model: connection.defaultModel }, specific, catalog);
    const named = cleanLabel(connection.displayName) || cleanLabel(connection.name);
    const usableName =
      named && !/^(main|default|primary|account|main[-_ ]?\d+)$/i.test(named) ? named : '';
    const label =
      usableName ||
      cleanLabel(node?.name) ||
      cleanLabel(connection.email) ||
      catalog?.name ||
      providerId ||
      'OmniRoute connection';

    const candidate = makeApiCandidate(ctx, {
      keyPath: `omniroute.transfer.provider_connections[${index}].apiKey`,
      parentPath: `omniroute.transfer.provider_connections[${index}]`,
      rawKey,
      baseUrl,
      models,
      labelHint: label,
      nameMatch: true,
      catalogId,
      forceCatalogId,
      modelsField: models.length
        ? {
            path: `omniroute.transfer.provider_connections[${index}].models`,
            value: models.join(', ')
          }
        : null
    });
    if (!candidate) continue;

    sectionRows.push({
      provider: providerId,
      auth_type: connection.authType || '',
      name: label,
      default_model: connection.defaultModel || '',
      api_key: '***'
    });
  }

  if (sectionRows.length) {
    sections.push({
      path: 'omniroute.transfer.provider_connections',
      name: 'provider connections',
      type: 'transfer',
      source: name,
      node: sectionRows
    });
  }
  if (skipped) {
    ctx.warnings.add(
      `${skipped} account${skipped === 1 ? '' : 's'} in ${name} had no API key (OAuth or browser-session accounts were skipped) so ${skipped === 1 ? 'it was' : 'they were'} not imported.`
    );
  }
  if (!sectionRows.length && !skipped) {
    ctx.warnings.add(`${name} did not contain any usable API-key connections.`);
  }

  return sections;
}

function analyzeJsonl(filename, content, ctx) {
  let records;
  try {
    records = String(content || '')
      .split(/\r?\n/)
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line));
  } catch {
    throw new Error('That JSONL could not be parsed. Each line needs to be valid JSON.');
  }
  const sections = [{ path: 'records', name: 'records', type: 'array', node: records }];
  walk(records, 'records', 0, null, '', ctx);
  return sections;
}

function analyzeCsv(filename, content, ctx) {
  const delimiter = detectDelimiter(content);
  if (!delimiter) throw new Error('Could not read that CSV. Check that the header row is consistent.');

  const rows = parseDelimited(content, delimiter);
  const header = (rows[0] || []).map((cell) => String(cell).trim());
  const dataRows = rows
    .slice(1)
    .filter((row) => row.some((cell) => String(cell).trim() !== ''))
    .slice(0, MAX_CSV_ROWS);

  if (dataRows.length >= MAX_CSV_ROWS) {
    ctx.warnings.add(`The CSV preview uses the first ${MAX_CSV_ROWS.toLocaleString()} rows.`);
  }

  const keyColumns = header
    .map((column, index) => (KEY_NAME_RE.test(column) ? index : -1))
    .filter((index) => index >= 0);
  const baseColumn = header.findIndex((column) => BASE_FIELD_RE.test(column));
  const modelsColumn = header.findIndex((column) => MODELS_FIELD_RE.test(column));
  const labelColumn = header.findIndex((column) => LABEL_FIELD_RE.test(column));

  for (let rowIndex = 0; rowIndex < dataRows.length; rowIndex += 1) {
    const row = dataRows[rowIndex];
    for (const columnIndex of keyColumns) {
      const rawKey = normalizeApiKey(row[columnIndex]);
      if (!looksLikeSecret(rawKey)) continue;
      const columnName = header[columnIndex] || 'api_key';
      const baseUrl = baseColumn >= 0 ? row[baseColumn] : '';
      const models = modelsColumn >= 0 ? extractModels(row[modelsColumn]) : [];
      const labelHint = labelColumn >= 0 ? row[labelColumn] : '';
      makeApiCandidate(ctx, {
        keyPath: `csv.row[${rowIndex}].${columnName}`,
        parentPath: `csv.row[${rowIndex}]`,
        rawKey,
        baseUrl,
        models,
        labelHint,
        nameMatch: true,
        keyName: columnName,
        baseField: baseColumn >= 0 ? { path: `csv.row[${rowIndex}].${header[baseColumn]}`, value: String(baseUrl || '') } : null,
        modelsField: modelsColumn >= 0 ? { path: `csv.row[${rowIndex}].${header[modelsColumn]}`, value: String(row[modelsColumn] || '') } : null,
        labelField: labelColumn >= 0 ? { path: `csv.row[${rowIndex}].${header[labelColumn]}`, value: String(labelHint || '') } : null
      });
    }
  }

  const numericColumns = header.filter((column, index) =>
    dataRows.some((row) => isNumeric(row[index]))
  );
  const dateColumn = header.find((column) => DATE_FIELD_RE.test(column));
  const metricColumns = header.filter(
    (column, index) => METRIC_FIELD_RE.test(column) && dataRows.some((row) => isNumeric(row[index]))
  );
  const numericRatio = numericColumns.length / Math.max(1, header.length);
  if ((dateColumn && metricColumns.length >= 2) || (numericColumns.length >= 2 && numericRatio >= 0.6)) {
    ctx.analytics.push({
      id: hash('analytics:csv'),
      label: 'CSV rows',
      path: 'csv',
      rows: dataRows.length,
      columns: header
    });
    ctx.analyticsPaths.add('csv');
    scanModels(dataRows, ctx.usageModels, 500);
  }

  return [{ path: 'csv', name: 'csv', type: 'table', node: dataRows }];
}

function analyzeEnv(filename, content, ctx) {
  const env = parseEnv(content);
  const groups = new Map();
  const consumed = new Set();

  for (const [name, value] of Object.entries(env)) {
    const match = name.match(/^(.*?)(?:_|\.)?(API[_-]?KEY|APIKEY|KEY|TOKEN|SECRET|ACCESS[_-]?TOKEN|AUTH[_-]?TOKEN|BEARER)$/i);
    if (!match) continue;
    const group = (match[1] || 'DEFAULT').toUpperCase();
    if (!groups.has(group)) groups.set(group, {});
    groups.get(group)[name] = value;
  }

  for (const [group, vars] of groups) {
    const keyEntry = Object.entries(vars).find(([name]) =>
      /(API[_-]?KEY|APIKEY|KEY|TOKEN|SECRET|ACCESS[_-]?TOKEN|AUTH[_-]?TOKEN|BEARER)$/i.test(name)
    );
    if (!keyEntry) continue;
    const [keyName, keyValue] = keyEntry;
    if (!looksLikeSecret(keyValue)) continue;

    const baseField = findEnvField(env, group, BASE_FIELD_RE);
    const modelsField = findEnvField(env, group, MODELS_FIELD_RE);
    const labelField = findEnvField(env, group, LABEL_FIELD_RE);

    const candidate = makeApiCandidate(ctx, {
      keyPath: `env.${keyName}`,
      parentPath: `env.${group}`,
      rawKey: keyValue,
      baseUrl: baseField?.value || '',
      models: modelsField ? extractModels(modelsField.value) : [],
      labelHint: labelField?.value || (group === 'DEFAULT' ? '' : humanize(group)),
      nameMatch: true,
      keyName,
      baseField: baseField ? { path: `env.${baseField.name}`, value: baseField.value } : null,
      modelsField: modelsField ? { path: `env.${modelsField.name}`, value: modelsField.value } : null,
      labelField: labelField ? { path: `env.${labelField.name}`, value: labelField.value } : null
    });

    if (candidate) {
      for (const name of Object.keys(vars)) consumed.add(name);
      if (baseField) consumed.add(baseField.name);
      if (modelsField) consumed.add(modelsField.name);
      if (labelField) consumed.add(labelField.name);
    }
  }

  if (Object.keys(env).some((name) => !consumed.has(name))) {
    ctx.warnings.add('Some environment variables were not imported because they did not look like API credentials.');
  }

  return [{ path: 'env', name: 'env', type: 'object', node: env }];
}

function analyzeText(filename, content, ctx) {
  const lines = String(content || '').split(/\r?\n/);
  const seen = new Set();

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const match = line.match(/(sk-or-v1-[A-Za-z0-9_-]{8,}|sk-ant-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{16,}|gsk_[A-Za-z0-9]{8,}|xai-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{20,}|hf_[A-Za-z0-9]{8,}|csk-[A-Za-z0-9]{8,}|pplx-[A-Za-z0-9]{8,}|nvapi-[A-Za-z0-9_-]{8,})/);
    if (!match) continue;
    const rawKey = normalizeApiKey(match[1]);
    if (seen.has(rawKey)) continue;
    seen.add(rawKey);

    const nearby = lines.slice(Math.max(0, index - 2), index + 3).join('\n');
    const baseMatch = nearby.match(/(?:base[_-]?url|baseUrl|endpoint|api[_-]?url|url)\s*[:=]\s*(https?:\/\/[^\s"'<>]+)/i);
    const modelsMatch = nearby.match(/(?:models?|model[_-]?ids?)\s*[:=]\s*([^\n]+)/i);

    makeApiCandidate(ctx, {
      keyPath: `text.line[${index}]`,
      parentPath: `text.line[${index}]`,
      rawKey,
      baseUrl: baseMatch?.[1] || '',
      models: modelsMatch ? extractModels(modelsMatch[1]) : [],
      labelHint: '',
      nameMatch: false,
      keyName: 'api_key'
    });
  }

  return [{ path: 'text', name: 'text', type: 'string', node: content }];
}

function classifySections(sections, ctx) {
  const relatedCandidates = (section) =>
    ctx.apiCandidates.filter(
      (candidate) =>
        candidate.parentPath === section.path ||
        candidate.keyPath === section.path ||
        candidate.keyPath.startsWith(`${section.path}.`) ||
        candidate.keyPath.startsWith(`${section.path}[`) ||
        (section.path === '$' && candidate.keyPath.startsWith('$[')) ||
        (candidate.fields || []).some(
          (field) => field.path === section.path || field.path.startsWith(`${section.path}.`)
        )
    );

  return sections.map((section) => {
    const candidates = relatedCandidates(section);
    const analytics = ctx.analytics.filter(
      (entry) =>
        entry.path === section.path ||
        entry.path.startsWith(`${section.path}.`) ||
        entry.path.startsWith(`${section.path}[`)
    );

    let category = 'other';
    let confidence = 0.3;
    if (candidates.length) {
      category = 'api';
      confidence = Math.max(...candidates.map((candidate) => candidate.confidence));
    } else if (analytics.length) {
      category = 'analytics';
      confidence = 0.85;
    }

    return {
      ...section,
      label: humanize(section.name),
      category,
      confidence
    };
  });
}

/* ------------------------------ AI fallback ----------------------------- */

function skeletonNode(value, path, depth = 0) {
  if (depth > 3) return { type: typeName(value) };
  if (value === null) return { type: 'null' };
  if (Array.isArray(value)) {
    return {
      type: 'array',
      length: value.length,
      sample: value.slice(0, 3).map((item) => skeletonNode(item, `${path}[]`, depth + 1))
    };
  }
  if (isPlainObject(value)) {
    return {
      type: 'object',
      keys: Object.entries(value)
        .slice(0, 40)
        .map(([key, item]) => ({
          name: key,
          ...skeletonNode(item, `${path}.${key}`, depth + 1)
        }))
    };
  }
  if (typeof value === 'string') {
    const normalized = normalizeApiKey(value);
    const keyLike = KEY_NAME_RE.test(lastSegment(path)) || Boolean(keyPrefix(normalized));
    return {
      type: 'string',
      length: value.length,
      ...(keyLike && normalized ? { masked: maskKey(normalized) } : {}),
      ...(hostForUrl(value) ? { host: hostForUrl(value) } : {})
    };
  }
  return { type: typeof value };
}

function buildAiSkeleton(sections) {
  return {
    sections: sections.slice(0, MAX_AI_SECTIONS).map((section) => ({
      path: section.path,
      type: section.type,
      value: skeletonNode(section.node, section.path)
    }))
  };
}

async function resolveAiProvider() {
  const settings = await getSettings();
  if (!settings) return null;

  const activeRow = await getActiveProviderRow('text');
  let row = activeRow;
  let provider = row ? getProvider(row.catalog_id || 'openai') : null;
  let apiKey = row ? rowApiKey(row) : '';

  if (row && !apiKey && provider?.group !== 'local') {
    const candidates = await listEnabledProviderRows('text');
    for (const candidate of candidates) {
      if (candidate.id === row.id) continue;
      const candidateProvider = getProvider(candidate.catalog_id);
      const candidateKey = rowApiKey(candidate);
      if (candidateKey || candidateProvider.group === 'local') {
        row = candidate;
        provider = candidateProvider;
        apiKey = candidateKey;
        break;
      }
    }
  }

  if (row && !apiKey && provider?.group !== 'local' && (await getLegacyApiKey())) {
    row = null;
  }

  if (!row) {
    provider = providerForSettings(settings);
    apiKey = await getDecryptedApiKey();
  }

  if (!provider || (!apiKey && provider.group !== 'local')) return null;

  const publicRow = row ? publicApiProvider(row) : null;
  return {
    provider,
    apiKey,
    model: publicRow?.defaultModel || publicRow?.models?.[0] || settings.model,
    baseUrl: publicRow?.baseUrl || provider.baseUrl
  };
}

function parseAiSections(text) {
  const raw = String(text || '').replace(/```(?:json)?/gi, '').trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) return null;

  let parsed;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }

  if (!Array.isArray(parsed?.sections)) return null;
  return parsed.sections
    .filter((section) => section && typeof section.path === 'string')
    .slice(0, 50)
    .map((section) => ({
      path: section.path.slice(0, 500),
      category: ['api', 'analytics', 'other'].includes(section.category) ? section.category : 'other',
      label: typeof section.label === 'string' ? section.label.slice(0, 80) : '',
      confidence: Math.max(0, Math.min(1, Number(section.confidence) || 0.5))
    }));
}

function forceAnalytics(section, ctx) {
  const node = section.node;
  let columns = [];
  let rows = 0;

  if (Array.isArray(node)) {
    const objects = node.filter(isPlainObject).slice(0, 10);
    if (objects.length) {
      const keySet = new Set();
      for (const item of objects) {
        for (const key of Object.keys(item)) keySet.add(key);
      }
      columns = [...keySet].slice(0, 30);
      rows = node.length;
    } else {
      columns = ['value'];
      rows = node.length;
    }
  } else if (isPlainObject(node)) {
    columns = Object.keys(node).slice(0, 30);
    rows = 1;
  }

  if (!columns.length) return;
  const id = hash(`analytics:${section.path}`);
  if (ctx.analytics.some((entry) => entry.id === id)) return;
  ctx.analytics.push({
    id,
    label: section.label,
    path: section.path,
    rows,
    columns
  });
  ctx.analyticsPaths.add(section.path);
  scanModels(node, ctx.usageModels, 300);
}

async function applyAiFallback(sections, ctx) {
  const needsAi = sections.some(
    (section) => section.category === 'other' || section.confidence < 0.6
  );
  if (!needsAi) return false;

  const resolved = await resolveAiProvider();
  if (!resolved) {
    ctx.warnings.add('AI fallback was skipped because no chat provider with a readable key is configured.');
    return false;
  }

  const skeleton = buildAiSkeleton(sections);
  const prompt = [
    'Classify each top-level section of this mixed API/analytics export.',
    'Return strict JSON only, with this shape:',
    '{"sections":[{"path":"...","category":"api|analytics|other","label":"...","confidence":0.0}]}',
    'api = credentials or configuration for an API connection.',
    'analytics = usage metrics with dates and numeric counts, costs, or tokens.',
    'other = profiles, settings, and everything else.',
    'Use the exact paths from the skeleton. Do not invent paths. Do not include any other text.',
    '',
    JSON.stringify(skeleton)
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    let text = '';
    for await (const chunk of streamProvider({
      provider: resolved.provider,
      apiKey: resolved.apiKey,
      model: resolved.model,
      baseUrl: resolved.baseUrl,
      systemPrompt: 'You classify data sections and reply with strict JSON only.',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0,
      maxTokens: 400,
      stream: false,
      signal: controller.signal
    })) {
      text += chunk;
    }

    const results = parseAiSections(text);
    if (!results) {
      ctx.warnings.add('AI fallback returned an unreadable answer; rules-based results are shown.');
      return false;
    }

    let used = false;
    for (const result of results) {
      const section = sections.find((item) => item.path === result.path);
      if (!section) continue;

      if (result.category === 'api') {
        const candidates = ctx.apiCandidates.filter(
          (candidate) =>
            candidate.parentPath === section.path ||
            candidate.keyPath.startsWith(`${section.path}.`) ||
            candidate.keyPath.startsWith(`${section.path}[`)
        );
        if (candidates.length) {
          for (const candidate of candidates) {
            candidate.confidence = Math.max(candidate.confidence, result.confidence);
            if (result.label) candidate.label = cleanLabel(result.label) || candidate.label;
          }
          section.category = 'api';
          section.confidence = Math.max(section.confidence, result.confidence);
          used = true;
        } else {
          ctx.warnings.add(`AI flagged "${section.label}" as an API section, but no key was found.`);
        }
        continue;
      }

      if (result.category === 'analytics') {
        forceAnalytics(section, ctx);
        section.category = 'analytics';
        section.confidence = Math.max(0.7, result.confidence);
        if (result.label) section.label = humanize(result.label);
        used = true;
        continue;
      }

      const hasCandidates = ctx.apiCandidates.some(
        (candidate) =>
          candidate.parentPath === section.path ||
          candidate.keyPath.startsWith(`${section.path}.`)
      );
      const hasAnalytics = ctx.analytics.some(
        (entry) => entry.path === section.path || entry.path.startsWith(`${section.path}.`)
      );
      if (!hasCandidates && !hasAnalytics) {
        section.category = 'other';
        section.confidence = Math.max(0.4, result.confidence);
        if (result.label) section.label = humanize(result.label);
        used = true;
      }
    }

    if (!used) {
      ctx.warnings.add('AI fallback did not change the rules-based classification.');
    }
    return used;
  } catch (err) {
    const message = String(err?.message || 'AI fallback failed.').replace(/\s+/g, ' ').slice(0, 240);
    ctx.warnings.add(`AI fallback was unavailable: ${message}`);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------- Analysis ------------------------------- */

let sqlJsPromise = null;

async function loadSqlJs() {
  if (!sqlJsPromise) sqlJsPromise = initSqlJs();
  return sqlJsPromise;
}

function isArchiveName(filename) {
  return /\.(tar\.gz|tgz)$/i.test(String(filename || ''));
}

function isGzipBuffer(buffer) {
  return buffer.length > 2 && buffer[0] === 0x1f && buffer[1] === 0x8b;
}

function tarText(buffer, offset, length) {
  const slice = buffer.subarray(offset, offset + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? slice.length : end).toString('utf8');
}

function tarOctal(buffer, offset, length) {
  const text = tarText(buffer, offset, length).trim();
  if (!text) return 0;
  const value = Number.parseInt(text, 8);
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

function parsePaxPath(data) {
  let offset = 0;
  let path = '';
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset);
    if (space === -1) break;
    const length = Number.parseInt(data.subarray(offset, space).toString('utf8'), 10);
    if (!Number.isFinite(length) || length <= 0 || offset + length > data.length) break;
    const record = data.subarray(space + 1, offset + length - 1).toString('utf8');
    const equals = record.indexOf('=');
    if (equals !== -1 && record.slice(0, equals) === 'path') {
      path = record.slice(equals + 1);
    }
    offset += length;
  }
  return path;
}

/** Minimal USTAR/GNU reader for the files inside an OmniRoute export. */
function parseTar(buffer) {
  const files = [];
  let offset = 0;
  let longName = '';
  let paxPath = '';
  let total = 0;

  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    let empty = true;
    for (let index = 0; index < 512; index += 1) {
      if (header[index] !== 0) {
        empty = false;
        break;
      }
    }
    if (empty) break;

    const name = tarText(header, 0, 100);
    const prefix = tarText(header, 345, 155);
    const size = tarOctal(header, 124, 12);
    const type = String.fromCharCode(header[156] || 0);
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > buffer.length) break;
    const data = buffer.subarray(dataStart, dataEnd);
    offset = dataStart + Math.ceil(size / 512) * 512;

    if (type === 'L') {
      longName = tarText(data, 0, data.length);
      continue;
    }
    if (type === 'x') {
      paxPath = parsePaxPath(data) || paxPath;
      continue;
    }
    if (type === 'g') continue;
    if (type === '5' || type === '1' || type === '2') {
      longName = '';
      paxPath = '';
      continue;
    }

    const fullName = (paxPath || longName || (prefix ? `${prefix}/${name}` : name)).replace(
      /\\/g,
      '/'
    );
    paxPath = '';
    longName = '';
    if (!fullName || fullName.endsWith('/')) continue;
    if (type !== '0' && type !== '\0' && type !== '7') continue;

    total += size;
    if (total > MAX_TAR_BYTES) throw new Error('That archive is too large to read.');
    files.push({ name: fullName, data });
    if (files.length >= MAX_ARCHIVE_FILES) break;
  }

  return files;
}

function extractArchive(buffer) {
  let tar;
  try {
    tar = gunzipSync(buffer, { maxOutputLength: MAX_TAR_BYTES });
  } catch {
    throw new Error(
      'That archive could not be opened. Export a fresh .tar.gz from OmniRoute and try again.'
    );
  }
  return parseTar(tar);
}

function isSqliteFile(name, data) {
  if (/\.(sqlite|sqlite3|db)$/i.test(name)) return true;
  return data.length >= 16 && data.subarray(0, 16).toString('latin1').startsWith('SQLite format 3');
}

function isArchiveTextFile(name) {
  return /\.(json|jsonl|ndjson|csv|tsv|env|txt|log)$/i.test(name);
}

function parseJsonObject(value) {
  if (!value) return {};
  if (isPlainObject(value)) return value;
  if (typeof value !== 'string') return {};
  try {
    const parsed = JSON.parse(value);
    return isPlainObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function sqliteRows(db, sql) {
  const result = db.exec(sql);
  if (!result.length) return [];
  const { columns, values } = result[0];
  return values.map((row) => {
    const out = {};
    columns.forEach((column, index) => {
      out[column] = row[index];
    });
    return out;
  });
}

function sqliteTables(db) {
  return new Set(
    sqliteRows(db, "SELECT name FROM sqlite_master WHERE type = 'table'").map((row) =>
      String(row.name)
    )
  );
}

const OMNIROUTE_STATIC_SALT = 'omniroute-field-encryption-v1';
let omniRouteEnvKeysCache = null;

function deriveOmniRouteKeys(secret) {
  const keys = [];
  try {
    keys.push(crypto.scryptSync(secret, OMNIROUTE_STATIC_SALT, 32));
  } catch {
    // Fall through to the legacy derivation.
  }
  try {
    const legacySalt = crypto.createHash('sha256').update(secret).digest().subarray(0, 16);
    keys.push(crypto.scryptSync(secret, legacySalt, 32));
  } catch {
    // A failed legacy derivation just means one fewer candidate key.
  }
  return keys;
}

/**
 * Keys come from a key typed into the import panel when one is supplied,
 * otherwise from the server environment. A typed key is derived per request
 * and never cached on the module.
 */
function omniRouteKeys(secretOverride) {
  const typed = String(secretOverride || '').trim();
  if (typed) return deriveOmniRouteKeys(typed);

  if (omniRouteEnvKeysCache !== null) return omniRouteEnvKeysCache;
  const secret = String(
    process.env.OMNIROUTE_STORAGE_ENCRYPTION_KEY || process.env.STORAGE_ENCRYPTION_KEY || ''
  ).trim();
  omniRouteEnvKeysCache = secret ? deriveOmniRouteKeys(secret) : [];
  return omniRouteEnvKeysCache;
}

/** OmniRoute stores AES-256-GCM fields as enc:v1:<iv>:<data>:<tag>. */
function decryptOmniRouteKey(value, keys) {
  if (typeof value !== 'string' || !value.startsWith('enc:v1:')) return value;
  const parts = value.slice('enc:v1:'.length).split(':');
  if (parts.length !== 3) return null;

  let iv;
  let data;
  let tag;
  try {
    iv = Buffer.from(parts[0], 'hex');
    data = Buffer.from(parts[1], 'hex');
    tag = Buffer.from(parts[2], 'hex');
  } catch {
    return null;
  }
  if (iv.length !== 16 || tag.length !== 16) return null;

  for (const key of keys || []) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(data), decipher.final()]);
      return plain.toString('utf8');
    } catch {
      // Try the legacy derivation next.
    }
  }
  return null;
}

const OMNIROUTE_PROVIDER_ALIASES = {
  gemini: 'google',
  'google-ai': 'google',
  'google-ai-studio': 'google',
  'google-gemini': 'google',
  'x-ai': 'xai',
  'x.ai': 'xai',
  grok: 'xai',
  mistralai: 'mistral',
  together: 'togetherai',
  'together-ai': 'togetherai',
  fireworks: 'fireworks-ai',
  novita: 'novita-ai',
  'deep-infra': 'deepinfra',
  'hugging-face': 'huggingface',
  huggingchat: 'huggingface',
  'cloudflare-ai': 'cloudflare-workers-ai',
  'nvidia-nim': 'nvidia',
  'github-models': 'github',
  'azure-openai': 'azure',
  'aws-bedrock': 'amazon-bedrock',
  bedrock: 'amazon-bedrock',
  'google-vertex-ai': 'google-vertex',
  cloudflare: 'cloudflare-workers-ai',
  'lm-studio': 'lmstudio',
  'openai-compatible': 'custom',
  openai_compatible: 'custom',
  custom: 'custom'
};

function omniRouteCatalogId(providerId, node) {
  const raw = String(providerId || '').trim();
  if (!raw) return node ? 'custom' : 'custom';
  const alias = OMNIROUTE_PROVIDER_ALIASES[raw.toLowerCase()];
  if (alias) return alias;
  const direct = getProvider(raw);
  if (direct?.id === raw) return raw;
  return 'custom';
}

function omniRouteBaseUrl(row, node, specific, catalog) {
  const specificBase = findField(specific, BASE_FIELD_RE, 'provider_specific_data');
  return normalizeUrl(node?.base_url || specificBase?.value || '') || catalog?.baseUrl || '';
}

function omniRouteModels(row, specific, catalog) {
  const models = [];
  const add = (value) => {
    if (Array.isArray(value)) {
      for (const item of value) add(item);
      return;
    }
    if (typeof value !== 'string') return;
    for (const item of value.split(/[\n,]+/)) {
      const model = item.trim();
      if (model) models.push(model);
    }
  };

  add(row.default_model);
  const modelsField = findField(specific, MODELS_FIELD_RE, 'provider_specific_data', {
    allowArray: true
  });
  if (modelsField) add(modelsField.value);
  const modelField = findField(specific, /(^|[._-])model$/i, 'provider_specific_data');
  if (modelField) add(modelField.value);
  if (catalog && catalog.id !== 'custom') {
    for (const model of catalog.models || []) add(model);
  }
  return dedupeModels(models);
}

async function analyzeOmniRouteDatabase(name, data, ctx, sections, storageKey) {
  const SQL = await loadSqlJs();
  const keys = omniRouteKeys(storageKey);
  let db;
  try {
    db = new SQL.Database(data);
  } catch {
    ctx.warnings.add(`Could not open ${name} as a SQLite database.`);
    return;
  }

  try {
    const tables = sqliteTables(db);
    if (!tables.has('provider_connections')) {
      ctx.warnings.add(`${name} has no provider_connections table.`);
      return;
    }

    const connections = sqliteRows(db, 'SELECT * FROM provider_connections');
    const nodes = tables.has('provider_nodes')
      ? sqliteRows(db, 'SELECT * FROM provider_nodes')
      : [];
    const nodeById = new Map(nodes.map((node) => [String(node.id), node]));
    const sectionRows = [];
    let encryptedSkipped = 0;
    let imported = 0;

    for (let index = 0; index < connections.length; index += 1) {
      const row = connections[index];
      if (!row.api_key || typeof row.api_key !== 'string') continue;

      const decrypted = decryptOmniRouteKey(row.api_key, keys);
      if (!decrypted) {
        encryptedSkipped += 1;
        continue;
      }

      const rawKey = normalizeApiKey(decrypted);
      if (!looksLikeSecret(rawKey)) continue;

      const providerId = String(row.provider || '');
      const node = nodeById.get(providerId);
      const catalogId = omniRouteCatalogId(providerId, node);
      const forceCatalogId = node
        ? String(node.api_type || '').toLowerCase() === 'anthropic'
          ? 'anthropic'
          : 'custom'
        : undefined;
      const catalog = getProvider(forceCatalogId || catalogId);
      const specific = parseJsonObject(row.provider_specific_data);
      const baseUrl = omniRouteBaseUrl(row, node, specific, catalog);
      const models = omniRouteModels(row, specific, catalog);
      const label =
        cleanLabel(row.display_name) ||
        cleanLabel(row.name) ||
        cleanLabel(node?.name) ||
        catalog?.name ||
        providerId ||
        'OmniRoute connection';
      const keyPath = `omniroute.provider_connections[${index}].api_key`;

      const candidate = makeApiCandidate(ctx, {
        keyPath,
        parentPath: `omniroute.provider_connections[${index}]`,
        rawKey,
        baseUrl,
        models,
        labelHint: label,
        nameMatch: true,
        catalogId,
        forceCatalogId,
        modelsField: models.length
          ? {
              path: `omniroute.provider_connections[${index}].models`,
              value: models.join(', ')
            }
          : null
      });
      if (!candidate) continue;
      imported += 1;
      sectionRows.push({
        provider: providerId,
        auth_type: row.auth_type || '',
        name: label,
        default_model: row.default_model || '',
        api_key: '***'
      });
    }

    if (sectionRows.length) {
      sections.push({
        path: 'omniroute.provider_connections',
        name: 'provider connections',
        type: 'database',
        source: name,
        node: sectionRows
      });
    }

    if (encryptedSkipped) {
      const typed = String(storageKey || '').trim();
      const hint = !keys.length
        ? 'no storage key is configured'
        : typed
          ? 'the storage key entered could not decrypt them'
          : 'the configured storage key could not decrypt them';
      const passphrase = typed
        ? 'Check the OmniRoute storage key you entered, then analyze again.'
        : 'Paste the OmniRoute storage key in the import panel, or set OMNIROUTE_STORAGE_ENCRYPTION_KEY, then analyze again.';
      ctx.warnings.add(
        `${encryptedSkipped} encrypted credential${encryptedSkipped === 1 ? '' : 's'} in ${name} were skipped because ${hint}. ${passphrase}`
      );
    }
    if (!imported && !encryptedSkipped) {
      ctx.warnings.add(`${name} did not contain any usable API-key connections.`);
    }
  } catch (err) {
    ctx.warnings.add(
      `Could not read ${name}: ${String(err?.message || 'unknown error').slice(0, 200)}`
    );
  } finally {
    try {
      db.close();
    } catch {
      // The database is already gone.
    }
  }
}

function mergeAnalysisContext(target, source, sourceName) {
  for (const warning of source.warnings) target.warnings.add(warning);
  for (const model of source.usageModels) target.usageModels.add(model);

  for (const entry of source.analytics) {
    const dedupe = `${entry.path}|${entry.label}`;
    if (target.analytics.some((existing) => `${existing.path}|${existing.label}` === dedupe)) {
      continue;
    }
    target.analytics.push({ ...entry, source: sourceName });
    target.analyticsPaths.add(entry.path);
  }

  for (const candidate of source.apiCandidates) {
    const dedupe = hash(`${candidate.rawKey}|${normalizeBaseUrl(candidate.baseUrl)}`);
    if (target.seenSecrets.has(dedupe)) continue;
    target.seenSecrets.add(dedupe);
    target.keyPaths.add(candidate.keyPath);
    if (candidate.parentPath) target.apiPaths.add(candidate.parentPath);
    candidate.source = sourceName;
    candidate.id = hash(`api:${sourceName}:${candidate.keyPath}`);
    target.apiCandidates.push(candidate);
  }
}

async function analyzeArchive(filename, buffer, { skipAi = false, storageKey } = {}) {
  if (buffer.length > MAX_ARCHIVE_BYTES) {
    throw new Error('That archive is larger than 32 MB. Export a smaller archive or split the file.');
  }

  const entries = extractArchive(buffer);
  if (!entries.length) throw new Error('That archive is empty.');

  const merged = createContext();
  const sections = [];
  const sources = [];
  const seenNames = new Set();

  for (const entry of entries) {
    const name = entry.name.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!name || seenNames.has(name)) continue;
    seenNames.add(name);

    const lower = name.toLowerCase();
    if (lower.includes('__macosx/') || lower.split('/').pop().startsWith('._')) continue;
    if (lower.startsWith('call_logs/') || lower.includes('/call_logs/')) continue;

    if (isSqliteFile(name, entry.data)) {
      const fileCtx = createContext();
      const fileSections = [];
      await analyzeOmniRouteDatabase(name, entry.data, fileCtx, fileSections, storageKey);
      mergeAnalysisContext(merged, fileCtx, name);
      for (const section of fileSections) sections.push({ ...section, source: name });
      sources.push(name);
      continue;
    }

    if (entry.data.length > MAX_ARCHIVE_TEXT_BYTES) {
      merged.warnings.add(`Skipped ${name} because it is larger than 2 MB.`);
      continue;
    }
    if (!isArchiveTextFile(name)) continue;

    let text;
    try {
      text = entry.data.toString('utf8').replace(/^\uFEFF/, '');
    } catch {
      continue;
    }
    if (!text.trim()) continue;
    if (looksLikeYaml(name, text)) {
      merged.warnings.add(`Skipped ${name}: YAML is not supported.`);
      continue;
    }

    const format = detectFormat(text);
    const fileCtx = createContext();
    let fileSections;
    try {
      if (format === 'json') fileSections = analyzeJson(name, text, fileCtx, storageKey);
      else if (format === 'jsonl') fileSections = analyzeJsonl(name, text, fileCtx);
      else if (format === 'csv') fileSections = analyzeCsv(name, text, fileCtx);
      else if (format === 'env') fileSections = analyzeEnv(name, text, fileCtx);
      else fileSections = analyzeText(name, text, fileCtx);
    } catch (err) {
      merged.warnings.add(
        `Skipped ${name}: ${String(err?.message || 'could not read it').slice(0, 200)}`
      );
      continue;
    }

    mergeAnalysisContext(merged, fileCtx, name);
    for (const section of fileSections) sections.push({ ...section, source: name });
    sources.push(name);
  }

  if (!sources.length) {
    throw new Error(
      'That archive did not contain any readable JSON, CSV, .env, text, or SQLite files.'
    );
  }

  // Archive parsing is deterministic (the SQLite tables and sidecars are
  // already understood), so do not spend an AI round-trip on classification.
  return finalizeAnalysis({
    filename,
    format: 'archive',
    ctx: merged,
    sections,
    skipAi: true,
    size: buffer.length,
    sources: [...new Set(sources)]
  });
}

async function finalizeAnalysis({ filename, format, ctx, sections, skipAi, size, sources = [] }) {
  ctx.sections = classifySections(sections, ctx);
  const aiUsed = skipAi ? false : await applyAiFallback(ctx.sections, ctx);

  // Prefer models that also appear in usage data, then keep the list stable.
  for (const candidate of ctx.apiCandidates) {
    candidate.models = dedupeModels(candidate.models).sort((left, right) => {
      const leftUsed = ctx.usageModels.has(left) ? 1 : 0;
      const rightUsed = ctx.usageModels.has(right) ? 1 : 0;
      return rightUsed - leftUsed;
    });
    if (!candidate.models.length) {
      const catalog = getProvider(candidate.catalogId);
      if (catalog?.models?.length) candidate.models = [catalog.models[0]];
    }
    if (!candidate.baseUrl) {
      ctx.warnings.add('An API connection had no base URL and may need editing after import.');
    }
  }

  const publicPath = (value) => redactText(value, 300);

  const other = ctx.sections
    .filter((section) => section.category === 'other')
    .map((section) => ({
      id: hash(`other:${section.source || ''}:${section.path}`),
      label: section.label,
      path: publicPath(section.path),
      source: section.source || '',
      type: section.type
    }));

  const publicCandidates = ctx.apiCandidates
    .slice()
    .sort((left, right) => right.confidence - left.confidence)
    .map(({ rawKey, parentPath, ...candidate }) => ({
      ...candidate,
      source: candidate.source || '',
      baseUrl: redactText(candidate.baseUrl, 600),
      keyPath: publicPath(candidate.keyPath),
      fields: (candidate.fields || []).map((field) => ({
        path: publicPath(field.path),
        preview: redactText(field.preview, 300)
      }))
    }));

  const publicAnalytics = ctx.analytics
    .slice()
    .sort((left, right) => left.path.localeCompare(right.path))
    .map((entry) => ({
      ...entry,
      label: redactText(entry.label, 120),
      path: publicPath(entry.path),
      columns: (entry.columns || []).map((column) => redactText(column, 80))
    }));

  return {
    public: {
      filename,
      format,
      size,
      sources,
      summary: {
        apiConnections: publicCandidates.length,
        analytics: publicAnalytics.length,
        other: other.length,
        warnings: [...ctx.warnings].map((warning) => redactText(warning, 400))
      },
      candidates: publicCandidates,
      analytics: publicAnalytics,
      other: other.sort((left, right) => left.path.localeCompare(right.path)),
      aiUsed
    },
    internal: {
      candidates: ctx.apiCandidates
    }
  };
}

async function analyzeContent(filename, rawContent, { skipAi = false, storageKey } = {}) {
  const content = String(rawContent || '').replace(/^\uFEFF/, '');
  if (!content.trim()) throw new Error('That file is empty.');
  if (looksLikeYaml(filename, content)) {
    throw new Error('YAML is not supported. Export JSON, JSONL, CSV, or .env instead.');
  }

  const format = detectFormat(content);
  const ctx = createContext();
  let sections;

  if (format === 'json') sections = analyzeJson(filename, content, ctx, storageKey);
  else if (format === 'jsonl') sections = analyzeJsonl(filename, content, ctx);
  else if (format === 'csv') sections = analyzeCsv(filename, content, ctx);
  else if (format === 'env') sections = analyzeEnv(filename, content, ctx);
  else sections = analyzeText(filename, content, ctx);

  for (const candidate of ctx.apiCandidates) candidate.source = filename;

  return finalizeAnalysis({
    filename,
    format,
    ctx,
    sections,
    skipAi,
    size: Buffer.byteLength(content, 'utf8')
  });
}

function importSizeError(data) {
  const isArchive = data.encoding === 'base64' || isArchiveName(data.filename);
  const bytes =
    data.encoding === 'base64'
      ? Math.floor((data.content.length * 3) / 4)
      : Buffer.byteLength(data.content, 'utf8');
  const limit = isArchive ? MAX_ARCHIVE_BYTES : MAX_CONTENT_BYTES;
  if (bytes <= limit) return '';
  return isArchive
    ? 'That archive is larger than 32 MB. Export a smaller archive or split the file.'
    : 'That file is larger than 5 MB. Split it or export a smaller range.';
}

async function analyzeImportSource(filename, content, { encoding, skipAi = false, storageKey } = {}) {
  if (encoding === 'base64') {
    let buffer;
    try {
      buffer = Buffer.from(content, 'base64');
    } catch {
      throw new Error('That archive could not be decoded.');
    }
    if (!buffer.length) throw new Error('That archive is empty.');
    if (isGzipBuffer(buffer)) return analyzeArchive(filename, buffer, { skipAi, storageKey });
    return analyzeContent(filename, buffer.toString('utf8'), { skipAi, storageKey });
  }

  if (isArchiveName(filename)) {
    throw new Error('Archives must be uploaded as base64. Reload the admin page and try again.');
  }
  return analyzeContent(filename, content, { skipAi, storageKey });
}

/* -------------------------------- Handlers ------------------------------ */

function readImportBody(req) {
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      return null;
    }
  }
  return req.body;
}

function zodMessage(error) {
  const issue = error?.issues?.[0];
  return issue ? `${issue.path.join('.') || 'input'}: ${issue.message}` : 'Invalid import request.';
}

export async function analyzeImport(req, res) {
  const data = readImportBody(req);
  if (!data || typeof data !== 'object') {
    return res.status(400).json({ error: 'Send a JSON body with filename and content.' });
  }

  const parsed = analyzeSchema.safeParse(data);
  if (!parsed.success) return res.status(400).json({ error: zodMessage(parsed.error) });

  const sizeError = importSizeError(parsed.data);
  if (sizeError) return res.status(413).json({ error: sizeError });

  try {
    const result = await analyzeImportSource(parsed.data.filename, parsed.data.content, {
      encoding: parsed.data.encoding,
      storageKey: parsed.data.storageKey
    });
    if (!result.public.candidates.length) {
      const warning = result.public.summary?.warnings?.[0];
      return res.status(400).json({
        error:
          warning ||
          'No API connections were found. This file looks like analytics or plain data, so there is nothing to import.'
      });
    }
    res.json(result.public);
  } catch (err) {
    res.status(400).json({ error: err?.message || 'Could not read that file.' });
  }
}

export async function applyImport(req, res) {
  const data = readImportBody(req);
  if (!data || typeof data !== 'object') {
    return res.status(400).json({ error: 'Send a JSON body with filename, content, and selectedIds.' });
  }

  const parsed = applySchema.safeParse(data);
  if (!parsed.success) return res.status(400).json({ error: zodMessage(parsed.error) });

  const sizeError = importSizeError(parsed.data);
  if (sizeError) return res.status(413).json({ error: sizeError });

  let result;
  try {
    result = await analyzeImportSource(parsed.data.filename, parsed.data.content, {
      encoding: parsed.data.encoding,
      storageKey: parsed.data.storageKey,
      skipAi: true
    });
  } catch (err) {
    return res.status(400).json({ error: err?.message || 'Could not read that file.' });
  }

  const selected = new Set(parsed.data.selectedIds);
  const candidates = result.internal.candidates.filter((candidate) => selected.has(candidate.id));
  const missing = parsed.data.selectedIds.filter(
    (id) => !result.internal.candidates.some((candidate) => candidate.id === id)
  );

  if (!candidates.length) {
    return res.status(400).json({
      error: 'No importable API connections were found in the selected items. Re-run the analysis and try again.'
    });
  }

  const existingRows = await all('SELECT * FROM api_providers WHERE kind = ?', ['text']);
  const providers = [];
  const warnings = [];
  let imported = 0;
  let updated = 0;
  let skipped = missing.length;

  for (const candidate of candidates) {
    if (!candidate.rawKey || !candidate.baseUrl || !candidate.models.length) {
      skipped += 1;
      warnings.push(`Skipped ${candidate.label}: it needs a key, base URL, and at least one model.`);
      continue;
    }

    const existing = existingRows.find(
      (row) =>
        normalizeBaseUrl(row.base_url) === normalizeBaseUrl(candidate.baseUrl) &&
        normalizeLabel(row.label) === normalizeLabel(candidate.label)
    );

    try {
      const saved = await saveApiProvider({
        ...(existing ? { id: existing.id } : {}),
        kind: 'text',
        label: candidate.label,
        catalogId: candidate.catalogId,
        baseUrl: candidate.baseUrl,
        models: candidate.models,
        defaultModel: candidate.models[0],
        enabled: true,
        makeActive: candidate.id === parsed.data.activateId,
        apiKey: candidate.rawKey
      });
      providers.push(saved);
      if (existing) updated += 1;
      else imported += 1;
    } catch (err) {
      skipped += 1;
      warnings.push(`Could not import ${candidate.label}: ${String(err?.message || 'unknown error').slice(0, 200)}`);
    }
  }

  if (!providers.length) {
    return res.status(400).json({
      error: warnings[0] || 'Nothing was imported. The selected items have no usable key, base URL, or model.'
    });
  }

  res.json({ imported, updated, skipped, providers, warnings });
}
