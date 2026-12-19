import { getProvider } from './providers.js';

function trimSlash(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

function openAiUrl(base) {
  const clean = trimSlash(base);
  if (/\/chat\/completions$/i.test(clean)) return clean;
  return `${clean}/chat/completions`;
}

function anthropicUrl(base) {
  const clean = trimSlash(base);
  if (/\/messages$/i.test(clean)) return clean;
  return `${clean}/messages`;
}

function cohereUrl(base) {
  const clean = trimSlash(base);
  if (/\/chat$/i.test(clean)) return clean;
  return `${clean}/chat`;
}

function azureUrl(base, model) {
  const root = trimSlash(base).replace(/\/openai$/i, '');
  return `${root}/openai/deployments/${encodeURIComponent(model)}/chat/completions?api-version=2024-10-21`;
}

function geminiBase(base) {
  return trimSlash(base).replace(/\/models$/i, '');
}

async function readError(response, providerName) {
  let text = '';
  try {
    text = await response.text();
  } catch {
    text = '';
  }
  let message = text;
  try {
    const parsed = JSON.parse(text);
    message =
      parsed?.error?.message ||
      parsed?.message ||
      parsed?.error ||
      text;
  } catch {
    // keep the raw text
  }
  if (typeof message !== 'string') message = JSON.stringify(message);
  message = message.replace(/\s+/g, ' ').trim().slice(0, 700);
  if (/incorrect api key|invalid api key|api key not valid|invalid_api_key|api key (?:has )?(?:expired|been revoked)/i.test(message)) {
    return new Error(
      `${providerName} rejected the saved API key. Open Admin → Providers & APIs, edit ${providerName}, paste a fresh key, and press Save.`
    );
  }
  if (response.status === 429) {
    return new Error(
      `${providerName} is rate-limiting requests right now (429). Wait a minute, then test again — or choose another provider.`
    );
  }
  if (response.status === 401 || response.status === 403) {
    return new Error(
      `${providerName} rejected the API key (${response.status}). Check the key and that this model is enabled for it.`
    );
  }
  return new Error(`${providerName} returned ${response.status}${message ? `: ${message}` : ''}`);
}

async function* sseData(response) {
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let index;
      while ((index = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        for (const line of block.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const data = trimmed.slice(5).trim();
          if (data && data !== '[DONE]') yield data;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function normalizeMessages(messages) {
  const out = [];
  for (const message of messages || []) {
    const content = String(message?.content || '').trim();
    if (!content) continue;
    const role = message.role === 'assistant' ? 'assistant' : 'user';
    if (out.length && out[out.length - 1].role === role) {
      out[out.length - 1].content += `\n\n${content}`;
    } else {
      out.push({ role, content });
    }
  }
  if (out.length && out[0].role === 'assistant') {
    out.unshift({ role: 'user', content: 'Hello' });
  }
  return out;
}

export async function* streamProvider({
  provider,
  apiKey,
  model,
  baseUrl,
  systemPrompt,
  messages,
  temperature = 0.7,
  maxTokens = 2048,
  signal,
  stream = true
}) {
  const p = typeof provider === 'string' ? getProvider(provider) : provider;
  const apiType = p.api || 'openai';
  const base = trimSlash(baseUrl || p.baseUrl);
  const normalized = normalizeMessages(messages);

  if (!base) {
    throw new Error(`${p.name} needs a Base URL. Add it in the admin console.`);
  }
  if (apiType === 'proxy') {
    throw new Error(
      `${p.name} uses cloud/OAuth credentials and cannot be called with a plain API key. Point the Base URL at an OpenAI-compatible gateway instead.`
    );
  }
  if (!apiKey && p.group !== 'local') {
    throw new Error(`The admin has not configured an API key for ${p.name} yet.`);
  }

  let url;
  let headers = { 'Content-Type': 'application/json' };
  let body;

  if (apiType === 'anthropic') {
    url = anthropicUrl(base);
    headers = {
      ...headers,
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      Accept: stream ? 'text/event-stream' : 'application/json'
    };
    body = {
      model,
      max_tokens: maxTokens,
      temperature,
      system: systemPrompt || '',
      messages: normalized,
      stream: Boolean(stream)
    };
  } else if (apiType === 'gemini') {
    const cleanModel = String(model).replace(/^models\//, '');
    const action = stream ? 'streamGenerateContent' : 'generateContent';
    const suffix = stream ? '?alt=sse&key=' : '?key=';
    url = `${geminiBase(base)}/models/${encodeURIComponent(cleanModel)}:${action}${suffix}${encodeURIComponent(apiKey)}`;
    headers = { ...headers, Accept: stream ? 'text/event-stream' : 'application/json' };
    body = {
      contents: normalized.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }]
      })),
      systemInstruction: systemPrompt ? { parts: [{ text: systemPrompt }] } : undefined,
      generationConfig: {
        temperature,
        maxOutputTokens: maxTokens
      }
    };
  } else if (apiType === 'cohere') {
    url = cohereUrl(base);
    headers = {
      ...headers,
      Authorization: `Bearer ${apiKey}`,
      Accept: stream ? 'text/event-stream' : 'application/json'
    };
    body = {
      model,
      temperature,
      max_tokens: maxTokens,
      messages: [
        ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
        ...normalized
      ],
      stream: Boolean(stream)
    };
  } else if (apiType === 'azure') {
    url = azureUrl(base, model);
    headers = {
      ...headers,
      'api-key': apiKey,
      Accept: stream ? 'text/event-stream' : 'application/json'
    };
    body = {
      messages: [
        ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
        ...normalized
      ],
      temperature,
      max_tokens: maxTokens,
      stream: Boolean(stream)
    };
  } else {
    url = openAiUrl(base);
    headers = {
      ...headers,
      Accept: stream ? 'text/event-stream' : 'application/json'
    };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    if (p.id === 'openrouter') headers['X-Title'] = 'NovaAI';
    if (p.id === 'github') headers.Accept = 'application/vnd.github+json';
    body = {
      model,
      messages: [
        ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
        ...normalized
      ],
      temperature,
      max_tokens: maxTokens,
      stream: Boolean(stream)
    };
  }

  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal
  });

  if (!response.ok) throw await readError(response, p.name);

  const contentType = response.headers.get('content-type') || '';

  if (!stream || !contentType.includes('text/event-stream')) {
    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error(`${p.name} returned an unexpected response.`);
    }

    if (apiType === 'gemini') {
      const text = (data?.candidates?.[0]?.content?.parts || []).map((part) => part.text || '').join('');
      if (!text) {
        const reason = data?.promptFeedback?.blockReason || data?.candidates?.[0]?.finishReason;
        throw new Error(reason ? `${p.name} blocked the response (${reason}).` : `${p.name} returned an empty response.`);
      }
      yield text;
      return;
    }

    if (apiType === 'anthropic') {
      const text = (data?.content || []).map((part) => part.text || '').join('');
      if (!text) throw new Error(`${p.name} returned an empty response.`);
      yield text;
      return;
    }

    if (apiType === 'cohere') {
      const text =
        (data?.message?.content || []).map((part) => part.text || '').join('') ||
        data?.text ||
        '';
      if (!text) throw new Error(`${p.name} returned an empty response.`);
      yield text;
      return;
    }

    const text = data?.choices?.[0]?.message?.content;
    if (!text) throw new Error(data?.error?.message || `${p.name} returned an empty response.`);
    yield text;
    return;
  }

  for await (const raw of sseData(response)) {
    let event;
    try {
      event = JSON.parse(raw);
    } catch {
      continue;
    }

    if (apiType === 'anthropic') {
      if (event?.type === 'content_block_delta' && event?.delta?.text) {
        yield event.delta.text;
      }
      continue;
    }

    if (apiType === 'gemini') {
      const parts = event?.candidates?.[0]?.content?.parts || [];
      const text = parts.map((part) => part.text || '').join('');
      if (text) yield text;
      continue;
    }

    if (apiType === 'cohere') {
      if (event?.type === 'content-delta' && event?.delta?.message?.content?.text) {
        yield event.delta.message.content.text;
      } else if (event?.text) {
        yield event.text;
      }
      continue;
    }

    const delta = event?.choices?.[0]?.delta?.content;
    if (delta) yield delta;
  }
}

/* ------------------------------- Images -------------------------------- */

const IMAGE_SIZES = {
  square: '1024x1024',
  portrait: '1024x1536',
  landscape: '1536x1024'
};

function imagesUrl(base) {
  const clean = trimSlash(base);
  if (/\/images\/generations$/i.test(clean)) return clean;
  return `${clean}/images/generations`;
}

function pollinationsImageUrl(prompt, width, height, seed, model) {
  const url = new URL(`https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}`);
  url.searchParams.set('width', String(width));
  url.searchParams.set('height', String(height));
  url.searchParams.set('seed', String(seed));
  url.searchParams.set('model', model || 'flux');
  url.searchParams.set('nologo', 'true');
  return url.toString();
}

function pickImageResult(data) {
  const item =
    data?.data?.[0] ||
    data?.images?.[0] ||
    data?.output?.[0] ||
    data?.result?.images?.[0] ||
    data;

  if (typeof item === 'string') {
    return item.startsWith('http') || item.startsWith('data:') ? { url: item } : null;
  }
  if (!item || typeof item !== 'object') return null;

  const url =
    item.url ||
    item.image_url ||
    item.image ||
    item.output ||
    (typeof item.b64_json === 'string' ? `data:image/png;base64,${item.b64_json}` : '');
  if (url) return { url: String(url) };

  const b64 = item.base64 || item.b64 || item.data;
  if (typeof b64 === 'string' && b64.length > 100) {
    return { url: b64.startsWith('data:') ? b64 : `data:image/png;base64,${b64}` };
  }
  return null;
}

/**
 * Ask a configured image provider for one picture.
 * Returns `{ url }` where url is either remote or a data URL.
 */
export async function generateImage({
  provider,
  apiKey,
  model,
  baseUrl,
  prompt,
  aspect = 'square',
  width,
  height,
  seed = Math.floor(Math.random() * 1_000_000_000),
  signal
}) {
  const p = typeof provider === 'string' ? getProvider(provider) : provider || {};
  const name = p.name || p.label || 'The image provider';

  if (p.api === 'pollinations') {
    const w = Number(width) || (aspect === 'portrait' ? 768 : aspect === 'landscape' ? 1024 : 1024);
    const h = Number(height) || (aspect === 'portrait' ? 1024 : aspect === 'landscape' ? 768 : 1024);
    return {
      url: pollinationsImageUrl(prompt, w, h, seed, model || 'flux'),
      width: w,
      height: h,
      provider: name,
      model: model || 'flux',
      needsVerify: true
    };
  }

  const base = trimSlash(baseUrl);
  if (!base) throw new Error(`${name} needs a Base URL. Add it in the admin console.`);
  if (!apiKey) throw new Error(`The admin has not added an API key for ${name} yet.`);
  if (!model) throw new Error(`${name} needs at least one model id.`);

  const requestedSize = IMAGE_SIZES[aspect] || IMAGE_SIZES.square;
  const variants = [
    { size: requestedSize, response_format: 'url' },
    { size: requestedSize },
    { size: IMAGE_SIZES.square }
  ];

  let response;
  let lastError = null;
  for (const variant of variants) {
    const body = {
      model,
      prompt,
      n: 1,
      size: variant.size,
      ...(variant.response_format ? { response_format: variant.response_format } : {})
    };
    response = await fetch(imagesUrl(base), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json'
      },
      body: JSON.stringify(body),
      signal
    });
    if (response.ok) break;
    lastError = await readError(response, name);
    if (response.status !== 400) throw lastError;
  }

  if (!response?.ok) throw lastError || new Error(`${name} returned an unexpected response.`);

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(`${name} returned an unexpected response.`);
  }

  const result = pickImageResult(data);
  if (!result?.url) throw new Error(`${name} did not return an image.`);

  const [w, h] = requestedSize.split('x').map(Number);
  return {
    url: result.url,
    width: w,
    height: h,
    provider: name,
    model
  };
}

export async function testProvider(options) {
  let text = '';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    for await (const chunk of streamProvider({
      ...options,
      messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
      systemPrompt: 'You are a connection test. Reply with exactly: OK',
      temperature: 0,
      maxTokens: 24,
      stream: false,
      signal: controller.signal
    })) {
      text += chunk;
      if (text.length > 120) break;
    }
    return { ok: true, preview: text.slice(0, 120) };
  } finally {
    clearTimeout(timer);
  }
}
