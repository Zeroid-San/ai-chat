import { z } from 'zod';
import { all, get, run } from './db.js';
import { randomId } from './security.js';
import { getProvider } from './providers.js';
import {
  getActiveProviderRow,
  getLegacyApiKey,
  getSettings,
  listEnabledProviderRows,
  providerForSettings,
  publicApiProvider,
  rememberWorkingProvider,
  rowApiKey
} from './settings.js';
import { pruneChatMessages, pruneUserChats } from './retention.js';
import { streamProvider } from './ai.js';
import {
  recordProviderUse,
  resetProviderUse,
  rotateActiveProvider,
  rotationThreshold
} from './rotation.js';

const chatBodySchema = z.object({
  chatId: z.string().min(1).max(80).optional(),
  message: z.string().trim().min(1).max(12000),
  display: z.string().trim().max(12000).optional()
});

const renameSchema = z.object({
  title: z.string().trim().min(1).max(120)
});

function titleFromMessage(message) {
  const clean = message.replace(/\s+/g, ' ').trim();
  return clean.length > 60 ? `${clean.slice(0, 57)}…` : clean;
}

export async function listChats(req, res) {
  const rows = await all(
    `SELECT c.id, c.title, c.created_at, c.updated_at,
       (SELECT COUNT(*) FROM messages m WHERE m.chat_id = c.id) AS message_count
     FROM chats c
     WHERE c.user_id = ?
     ORDER BY c.updated_at DESC`,
    [req.user.id]
  );
  res.json({ chats: rows });
}

export async function createChat(req, res) {
  const id = randomId();
  const now = new Date().toISOString();
  const title = String(req.body?.title || 'New chat').trim().slice(0, 120) || 'New chat';
  await run(
    'INSERT INTO chats (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    [id, req.user.id, title, now, now]
  );
  res.status(201).json({ chat: { id, title, created_at: now, updated_at: now, message_count: 0 } });
}

export async function getChat(req, res) {
  const chat = await get('SELECT * FROM chats WHERE id = ? AND user_id = ?', [
    req.params.id,
    req.user.id
  ]);
  if (!chat) return res.status(404).json({ error: 'Chat not found.' });

  const messages = await all(
    'SELECT id, role, content, display, created_at FROM messages WHERE chat_id = ? ORDER BY created_at ASC',
    [chat.id]
  );
  res.json({ chat, messages });
}

export async function renameChat(req, res) {
  const data = renameSchema.parse(req.body || {});
  const chat = await get('SELECT id FROM chats WHERE id = ? AND user_id = ?', [
    req.params.id,
    req.user.id
  ]);
  if (!chat) return res.status(404).json({ error: 'Chat not found.' });

  await run('UPDATE chats SET title = ?, updated_at = ? WHERE id = ?', [
    data.title,
    new Date().toISOString(),
    chat.id
  ]);
  res.json({ ok: true });
}

export async function deleteChat(req, res) {
  const chat = await get('SELECT id FROM chats WHERE id = ? AND user_id = ?', [
    req.params.id,
    req.user.id
  ]);
  if (!chat) return res.status(404).json({ error: 'Chat not found.' });

  await run('DELETE FROM messages WHERE chat_id = ?', [chat.id]);
  await run('DELETE FROM chats WHERE id = ?', [chat.id]);
  res.json({ ok: true });
}

const MAX_ATTEMPTS_PER_PROVIDER = 8;
const MAX_CHAT_ATTEMPTS = 24;

/** Models to try for one connection: its default first, then the rest. */
function chatModelsForRow(row, settings) {
  const active = publicApiProvider(row);
  const models = [];
  const add = (value) => {
    const model = String(value || '').trim();
    if (model && !models.includes(model)) models.push(model);
  };
  add(active?.defaultModel);
  for (const model of active?.models || []) add(model);
  if (!models.length) add(settings.model);
  return models.slice(0, MAX_ATTEMPTS_PER_PROVIDER);
}

/**
 * Build the failover chain: the active connection first (default model, then
 * the rest), then every other enabled text connection. A connection without a
 * readable key is skipped instead of blocking the whole conversation.
 */
async function buildChatAttempts(settings, activeRow) {
  const attempts = [];
  const seen = new Set();

  const addAttempt = ({ row, provider, apiKey, model, baseUrl }) => {
    if (attempts.length >= MAX_CHAT_ATTEMPTS) return;
    const modelId = String(model || '').trim();
    if (!modelId) return;
    const dedupe = `${provider.id}|${modelId}|${String(baseUrl || '')}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    attempts.push({ row, provider, apiKey, model: modelId, baseUrl });
  };

  const addRow = (row) => {
    if (!row) return;
    const provider = getProvider(row.catalog_id || 'openai');
    const apiKey = rowApiKey(row);
    if (!apiKey && provider.group !== 'local') return;
    const baseUrl = row.base_url || provider.baseUrl;
    for (const model of chatModelsForRow(row, settings)) {
      addAttempt({ row, provider, apiKey, model, baseUrl });
    }
  };

  if (activeRow) addRow(activeRow);

  // A broken connection should not hide a working legacy key either.
  const activeProvider = activeRow ? getProvider(activeRow.catalog_id || 'openai') : null;
  const activeUsable = Boolean(
    activeRow && (rowApiKey(activeRow) || activeProvider?.group === 'local')
  );
  const legacyKey = await getLegacyApiKey();
  if (legacyKey && !activeUsable) {
    const provider = providerForSettings(settings);
    addAttempt({
      row: null,
      provider,
      apiKey: legacyKey,
      model: settings.model || provider.models[0],
      baseUrl: settings.base_url || provider.baseUrl
    });
  }

  for (const row of await listEnabledProviderRows('text')) {
    if (activeRow && row.id === activeRow.id) continue;
    addRow(row);
  }

  return attempts;
}

export async function chatStream(req, res) {
  const data = chatBodySchema.parse(req.body || {});

  const settings = await getSettings();
  if (!settings) {
    return res.status(400).json({ error: 'The admin has not configured the AI provider yet.' });
  }

  const activeRow = await getActiveProviderRow('text');
  const attempts = await buildChatAttempts(settings, activeRow);

  if (!attempts.length) {
    return res.status(400).json({
      error:
        'No enabled text provider has a readable API key. Open Admin → Providers & APIs, add a connection key, and press Use.'
    });
  }

  const originalModel = activeRow
    ? chatModelsForRow(activeRow, settings)[0]
    : settings.model;

  let chat;
  let isNew = false;
  if (data.chatId) {
    chat = await get('SELECT * FROM chats WHERE id = ? AND user_id = ?', [
      data.chatId,
      req.user.id
    ]);
    if (!chat) return res.status(404).json({ error: 'Chat not found.' });
  } else {
    isNew = true;
    const id = randomId();
    const now = new Date().toISOString();
    chat = {
      id,
      user_id: req.user.id,
      title: titleFromMessage(data.display || data.message),
      created_at: now,
      updated_at: now
    };
    await run(
      'INSERT INTO chats (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      [chat.id, req.user.id, chat.title, now, now]
    );
  }

  const userMessageId = randomId();
  const now = new Date().toISOString();
  await run(
    'INSERT INTO messages (id, chat_id, role, content, display, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [userMessageId, chat.id, 'user', data.message, data.display || null, now]
  );

  const history = await all(
    'SELECT role, content FROM messages WHERE chat_id = ? ORDER BY created_at ASC',
    [chat.id]
  );

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const send = (payload) => {
    if (res.writableEnded || res.destroyed) return;
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  const controller = new AbortController();
  const onClose = () => controller.abort();
  req.on('close', onClose);

  let assistantText = '';
  let usedAttempt = null;
  let lastError = null;

  try {
    send({ type: 'start', chatId: chat.id, userMessageId, isNew });

    for (const attempt of attempts) {
      let attemptText = '';
      try {
        for await (const chunk of streamProvider({
          provider: attempt.provider,
          apiKey: attempt.apiKey,
          model: attempt.model,
          baseUrl: attempt.baseUrl,
          systemPrompt: settings.system_prompt,
          messages: history.map((m) => ({ role: m.role, content: m.content })),
          temperature: Number(settings.temperature ?? 0.7),
          maxTokens: Number(settings.max_tokens ?? 2048),
          signal: controller.signal,
          stream: true
        })) {
          attemptText += chunk;
          assistantText += chunk;
          send({ type: 'delta', text: chunk });
        }

        if (!attemptText.trim()) {
          throw new Error('The model returned an empty response.');
        }

        usedAttempt = attempt;
        lastError = null;
        break;
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) throw err;
        lastError = err;
        // Once text has reached the client, retrying would duplicate it.
        if (assistantText.trim()) throw err;
        // Otherwise try the next model or connection in the chain.
      }
    }

    if (!usedAttempt) {
      throw lastError || new Error('No AI provider could answer that message.');
    }

    const changed =
      Boolean(usedAttempt.row) &&
      (!activeRow || activeRow.id !== usedAttempt.row.id || originalModel !== usedAttempt.model);

    if (changed) {
      try {
        await rememberWorkingProvider(usedAttempt.row.id, usedAttempt.model);
      } catch {
        // A persistence failure must not throw away a good answer.
      }
    }

    // A connection answers at most PROVIDER_ROTATE_AFTER requests before the
    // active connection moves to the next enabled one. No manual switching.
    let rotatedTo = null;
    const usedId = usedAttempt.row?.id;
    if (usedId && rotationThreshold() > 0) {
      try {
        if (!activeRow || activeRow.id !== usedId) {
          // Failover landed on another key; that key starts a fresh turn.
          await resetProviderUse(usedId);
          if (activeRow?.id) await resetProviderUse(activeRow.id);
        }
        const uses = await recordProviderUse(usedId);
        if (uses >= rotationThreshold()) {
          const next = await rotateActiveProvider('text', usedId);
          if (next) {
            const nextProvider = getProvider(next.catalog_id || 'openai');
            rotatedTo = {
              id: next.id,
              label: next.label,
              provider: nextProvider?.name || next.label,
              model: next.default_model || ''
            };
          }
        }
      } catch {
        // Rotation bookkeeping must not throw away a good answer.
      }
    }

    send({
      type: 'provider',
      provider: usedAttempt.provider.name,
      model: usedAttempt.model,
      changed,
      rotatedTo
    });

    const assistantMessageId = randomId();
    const finishedAt = new Date().toISOString();
    await run(
      'INSERT INTO messages (id, chat_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)',
      [assistantMessageId, chat.id, 'assistant', assistantText, finishedAt]
    );
    await run('UPDATE chats SET updated_at = ? WHERE id = ?', [finishedAt, chat.id]);
    await pruneChatMessages(chat.id);
    await pruneUserChats(req.user.id);

    send({
      type: 'done',
      chatId: chat.id,
      messageId: assistantMessageId,
      title: chat.title
    });
    res.end();
  } catch (err) {
    if (err?.name === 'AbortError') {
      if (assistantText.trim()) {
        const stoppedId = randomId();
        await run(
          'INSERT INTO messages (id, chat_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)',
          [stoppedId, chat.id, 'assistant', assistantText, new Date().toISOString()]
        );
        await run('UPDATE chats SET updated_at = ? WHERE id = ?', [new Date().toISOString(), chat.id]);
        await pruneChatMessages(chat.id);
        await pruneUserChats(req.user.id);
      }
      if (!res.writableEnded) {
        send({ type: 'stopped', chatId: chat.id });
        res.end();
      }
      return;
    }

    const message = err?.message || 'Something went wrong while contacting the AI provider.';
    send({ type: 'error', error: message, chatId: chat.id });
    if (!res.writableEnded) res.end();
  } finally {
    req.off('close', onClose);
  }
}
