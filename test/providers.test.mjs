import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGemini } from '../src/providers/gemini.js';
import { createOpenRouter } from '../src/providers/openrouter.js';
import { buildProvider } from '../src/providers/index.js';

function fakeFetch(status, body, capture) {
  return async (url, init) => {
    if (capture) { capture.url = url; capture.init = init; }
    return { ok: status >= 200 && status < 300, status, async text() { return typeof body === 'string' ? body : JSON.stringify(body); } };
  };
}
const msgs = [{ role: 'user', text: 'Hi' }, { role: 'assistant', text: 'Haan' }, { role: 'user', text: 'Plan' }];
async function code(p) { try { await p; return 'no-error'; } catch (e) { return e.code; } }

test('gemini: request ka shape aur key sirf header me', async () => {
  const cap = {};
  const g = createGemini({ apiKey: 'KEY1', model: 'models/gemini-x', fetchImpl: fakeFetch(200, { candidates: [{ content: { parts: [{ text: 'Jawab ' }, { text: 'yeh hai' }] } }] }, cap) });
  const out = await g.chat({ system: 'Rules', messages: msgs });
  assert.equal(out, 'Jawab yeh hai');
  assert.equal(cap.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent');
  assert.ok(!cap.url.includes('KEY1'));
  assert.equal(cap.init.headers['x-goog-api-key'], 'KEY1');
  const body = JSON.parse(cap.init.body);
  assert.deepEqual(body.contents.map((c) => c.role), ['user', 'model', 'user']);
  assert.equal(body.systemInstruction.parts[0].text, 'Rules');
});

test('gemini: errors ka mapping', async () => {
  const mk = (s, b) => createGemini({ apiKey: 'k', model: 'm', fetchImpl: fakeFetch(s, b) }).chat({ messages: msgs });
  assert.equal(await code(mk(429, '{}')), 'ai_limit');
  assert.equal(await code(mk(403, '{}')), 'ai_auth');
  assert.equal(await code(mk(400, '{"error":{"message":"API key not valid"}}')), 'ai_auth');
  assert.equal(await code(mk(400, '{"error":{"message":"bad"}}')), 'ai_error');
  assert.equal(await code(mk(404, '{}')), 'ai_model');
  assert.equal(await code(mk(500, '{}')), 'ai_error');
  assert.equal(await code(mk(200, 'not json')), 'ai_error');
  assert.equal(await code(mk(200, { candidates: [] })), 'empty_reply');
  assert.equal(await code(mk(200, { promptFeedback: { blockReason: 'SAFETY' } })), 'ai_blocked');
  assert.equal(await code(mk(200, { candidates: [{ finishReason: 'SAFETY' }] })), 'ai_blocked');
});

test('timeout aur network error', async () => {
  const keepAlive = setInterval(() => {}, 50);
  const slow = createGemini({ apiKey: 'k', model: 'm', timeoutMs: 20, fetchImpl: (u, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason))) });
  assert.equal(await code(slow.chat({ messages: msgs })), 'ai_timeout');
  clearInterval(keepAlive);
  const down = createGemini({ apiKey: 'k', model: 'm', fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  assert.equal(await code(down.chat({ messages: msgs })), 'ai_error');
});

test('openrouter: request shape aur reply', async () => {
  const cap = {};
  const o = createOpenRouter({ apiKey: 'KEY2', model: 'vendor/model:free', fetchImpl: fakeFetch(200, { choices: [{ message: { content: ' Theek hai ' } }] }, cap) });
  assert.equal(await o.chat({ system: 'Rules', messages: msgs }), 'Theek hai');
  assert.equal(cap.url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(cap.init.headers.authorization, 'Bearer KEY2');
  const body = JSON.parse(cap.init.body);
  assert.equal(body.model, 'vendor/model:free');
  assert.deepEqual(body.messages.map((m) => m.role), ['system', 'user', 'assistant', 'user']);
});

test('openrouter: errors', async () => {
  const mk = (s, b) => createOpenRouter({ apiKey: 'k', model: 'm', fetchImpl: fakeFetch(s, b) }).chat({ messages: msgs });
  assert.equal(await code(mk(429, '{}')), 'ai_limit');
  assert.equal(await code(mk(401, '{}')), 'ai_auth');
  assert.equal(await code(mk(200, { choices: [] })), 'empty_reply');
  assert.equal(await code(mk(200, { choices: [{ message: { content: '' }, finish_reason: 'content_filter' }] })), 'ai_blocked');
});

test('buildProvider: sahi adapter ya null', () => {
  const base = { aiModel: 'm', aiApiKey: 'k' };
  assert.equal(buildProvider({ ...base, aiProvider: 'gemini' }).name, 'gemini');
  assert.equal(buildProvider({ ...base, aiProvider: 'openrouter' }).name, 'openrouter');
  assert.equal(buildProvider({ ...base, aiProvider: 'unknown' }), null);
  assert.equal(buildProvider({ aiProvider: 'gemini', aiModel: '', aiApiKey: 'k' }), null);
  assert.equal(buildProvider({ aiProvider: 'gemini', aiModel: 'm', aiApiKey: '' }), null);
  assert.equal(buildProvider({ aiProvider: '', aiModel: 'm', aiApiKey: 'k' }), null);
});
