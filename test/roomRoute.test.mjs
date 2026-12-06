import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { createLimiter } from '../src/ratelimit.js';
import { makeHarness } from './roomHarness.mjs';
import { dayKey } from '../src/room.js';

const OWNER = 'owner-uid';

async function start(opts = {}) {
  const h = makeHarness({ replies: opts.replies || (() => 'Namaste Zenox'), ...(opts.harness || {}) });
  h.owner('Hi');
  const handle = createApp({
    config: { ownerUid: OWNER, allowedOrigin: 'https://hub.example.com' },
    verifyToken: async (t) => { if (t === 'good') return { uid: OWNER }; if (t === 'other') return { uid: 'x' }; throw new Error('bad'); },
    store: h.store,
    provider: opts.provider === null ? null : h.provider,
    limiter: createLimiter({ max: 100 }),
    roomLimiter: opts.roomLimiter || createLimiter({ max: 100 })
  });
  const server = http.createServer(handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  return { h, base, close: () => new Promise((r) => server.close(r)) };
}
async function post(base, body, token = 'good', method = 'POST') {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = 'Bearer ' + token;
  const res = await fetch(base + '/room/turn', { method, headers, ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) });
  return { status: res.status, json: await res.json() };
}

test('route: sahi turn 200, jawab me messages aur status', async () => {
  const s = await start();
  const r = await post(s.base, { chatId: 'c1' });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.status, 'done');
  assert.equal(r.json.messages[0].text, 'Namaste Zenox');
  assert.equal(r.json.next, false);
  await s.close();
});

test('route: login, owner, method, galat body', async () => {
  const s = await start();
  assert.equal((await post(s.base, { chatId: 'c1' }, null)).status, 401);
  assert.equal((await post(s.base, { chatId: 'c1' }, 'bad')).status, 401);
  assert.equal((await post(s.base, { chatId: 'c1' }, 'other')).status, 403);
  assert.equal((await post(s.base, {}, 'good', 'GET')).status, 405);
  for (const b of ['not json', '[]', {}, { chatId: '../x' }, { chatId: 'c1', action: 'hack' }, { chatId: 'c1', to: 'manager' }, { chatId: 'c1', to: ['a b'] }, { chatId: 'c1', to: Array.from({ length: 9 }, (_, i) => 'a' + i) }]) {
    const r = await post(s.base, b);
    assert.equal(r.status, 400, JSON.stringify(b));
    assert.equal(r.json.code, 'bad_request');
  }
  assert.equal(s.h.calls.length, 0);
  await s.close();
});

test('route: chat nahi 404, agent off 409, pause 423, day limit 429', async () => {
  const s = await start();
  assert.equal((await post(s.base, { chatId: 'nahi_hai' })).status, 404);
  assert.equal((await post(s.base, { chatId: 'c1', to: ['researcher'] })).status, 409);
  s.h.setSettings({ pauseAll: true });
  const p = await post(s.base, { chatId: 'c1' });
  assert.equal(p.status, 423);
  assert.equal(p.json.code, 'paused');
  s.h.setSettings({ pauseAll: false, dailyAiBudget: 1, aiCallsDay: dayKey(Date.now()), aiCallsToday: 1 });
  const d = await post(s.base, { chatId: 'c1' });
  assert.equal(d.status, 429);
  assert.equal(d.json.code, 'day_limit');
  assert.equal(d.json.daily.limit, 1);
  await s.close();
});

test('route: AI setup nahi to 503; Stop bina AI ke chalta hai', async () => {
  const s = await start({ provider: null });
  assert.equal((await post(s.base, { chatId: 'c1' })).status, 503);
  const r = await post(s.base, { chatId: 'c1', action: 'stop' });
  assert.equal(r.status, 200);
  assert.equal(r.json.status, 'none');
  await s.close();
});

test('route: rate limit 429 retry-after, Stop par nahi lagta', async () => {
  const s = await start({ roomLimiter: createLimiter({ max: 1 }) });
  assert.equal((await post(s.base, { chatId: 'c1' })).status, 200);
  const r = await post(s.base, { chatId: 'c1' });
  assert.equal(r.status, 429);
  assert.equal(r.json.code, 'rate_limit');
  assert.equal((await post(s.base, { chatId: 'c1', action: 'stop' })).status, 200);
  await s.close();
});

test('route: AI error ka code seedha, aur /chat jaisa hi purana raasta alag chalta hai', async () => {
  const { ProviderError } = await import('../src/errors.js');
  const s = await start({ replies: () => new ProviderError('ai_timeout') });
  const r = await post(s.base, { chatId: 'c1' });
  assert.equal(r.status, 504);
  assert.equal(r.json.code, 'ai_timeout');
  await s.close();
});

test('route: andar ki asli gadbad par 500 "internal", server girta nahi', async () => {
  const s = await start();
  s.h.store.lockRun = async () => { throw new Error('firestore down'); };
  const r = await post(s.base, { chatId: 'c1' });
  assert.equal(r.status, 500);
  assert.equal(r.json.code, 'internal');
  await s.close();
});
