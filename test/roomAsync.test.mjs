import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { createLimiter } from '../src/ratelimit.js';
import { createTickets } from '../src/turnTickets.js';
import { ProviderError } from '../src/errors.js';
import { makeHarness } from './roomHarness.mjs';

// T20: /room/turn {async:true} -> 202 ticket, /room/turn/status se poll. Mock Firestore + jhootha AI.

const OWNER = 'owner-uid';

function gate() {
  let open;
  const p = new Promise((r) => { open = r; });
  return { p, open };
}

async function start(opts = {}) {
  const h = makeHarness({ replies: opts.replies || (() => 'Namaste Zenox'), ...(opts.harness || {}) });
  h.owner('Hi');
  const handle = createApp({
    config: { ownerUid: OWNER, allowedOrigin: 'https://hub.example.com' },
    verifyToken: async (t) => { if (t === 'good') return { uid: OWNER }; if (t === 'other') return { uid: 'x' }; throw new Error('bad'); },
    store: h.store,
    provider: h.provider,
    limiter: createLimiter({ max: 100 }),
    roomLimiter: opts.roomLimiter || createLimiter({ max: 100 }),
    ...(opts.tickets ? { tickets: opts.tickets } : {})
  });
  const server = http.createServer(handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  return { h, base, close: () => new Promise((r) => server.close(r)) };
}

async function call(base, path, body, token = 'good', method = 'POST') {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = 'Bearer ' + token;
  const res = await fetch(base + path, { method, headers, ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) });
  return { status: res.status, json: await res.json() };
}
const turn = (base, body, token) => call(base, '/room/turn', body, token);
const status = (base, body, token, method) => call(base, '/room/turn/status', body, token, method);

async function waitDone(base, chatId, ticket) {
  for (let i = 0; i < 200; i++) {
    const r = await status(base, { chatId, ticket });
    if (r.status !== 202) return r;
    await new Promise((x) => setTimeout(x, 5));
  }
  throw new Error('ticket khatam nahi hua');
}

test('T20 async: turant 202 + ticket, AI ruki ho tab poll 202 pending, phir 200 wahi jawab jo seedhi call deti', async () => {
  const g = gate();
  const s = await start({ replies: async () => { await g.p; return 'Namaste Zenox'; } });
  const r = await turn(s.base, { chatId: 'c1', async: true });
  assert.equal(r.status, 202);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.pending, true);
  assert.equal(r.json.resumed, false);
  assert.match(r.json.ticket, /^[A-Za-z0-9_-]+$/);
  assert.equal(r.json.pollMs, 2000);
  const p1 = await status(s.base, { chatId: 'c1', ticket: r.json.ticket });
  assert.equal(p1.status, 202);
  assert.equal(p1.json.pending, true);
  assert.equal(typeof p1.json.elapsedSec, 'number');
  g.open();
  const done = await waitDone(s.base, 'c1', r.json.ticket);
  assert.equal(done.status, 200);
  assert.equal(done.json.ok, true);
  assert.equal(done.json.status, 'done');
  assert.equal(done.json.messages[0].text, 'Namaste Zenox');
  assert.equal(done.json.next, false);
  assert.equal(s.h.calls.length, 1);
  await s.close();
});

test('T20 async: natija dobara poll karne par wahi milta hai (jawab raste me kho jaye to bhi)', async () => {
  const s = await start();
  const r = await turn(s.base, { chatId: 'c1', async: true });
  const a = await waitDone(s.base, 'c1', r.json.ticket);
  const b = await status(s.base, { chatId: 'c1', ticket: r.json.ticket });
  assert.equal(b.status, 200);
  assert.deepEqual(b.json, a.json);
  assert.equal(s.h.calls.length, 1);
  await s.close();
});

test('T20 async: chat ka ticket chal raha ho to wahi ticket (resumed), naya AI call nahi, limiter nahi lagta', async () => {
  const g = gate();
  const s = await start({ replies: async () => { await g.p; return 'ok'; }, roomLimiter: createLimiter({ max: 1 }) });
  const a = await turn(s.base, { chatId: 'c1', async: true });
  const b = await turn(s.base, { chatId: 'c1', async: true });
  assert.equal(b.status, 202);
  assert.equal(b.json.resumed, true);
  assert.equal(b.json.ticket, a.json.ticket);
  g.open();
  await waitDone(s.base, 'c1', a.json.ticket);
  assert.equal(s.h.calls.length, 1);
  await s.close();
});

test('T20 async: AI ki galti, Pause, aur baaki galtiyan seedhi call jaise code/status ke saath', async () => {
  const s = await start({ replies: () => new ProviderError('ai_timeout') });
  const r = await turn(s.base, { chatId: 'c1', async: true });
  const d = await waitDone(s.base, 'c1', r.json.ticket);
  assert.equal(d.status, 504);
  assert.equal(d.json.code, 'ai_timeout');
  assert.equal(d.json.ok, false);
  await s.close();

  const p = await start({ harness: { settings: { pauseAll: true, maxAgents: 12 } } });
  const r2 = await turn(p.base, { chatId: 'c1', async: true });
  assert.equal(r2.status, 202);
  const d2 = await waitDone(p.base, 'c1', r2.json.ticket);
  assert.equal(d2.status, 423);
  assert.equal(d2.json.code, 'paused');
  assert.equal(p.h.calls.length, 0);
  await p.close();

  const m = await start({ harness: { withChat: false } });
  const r3 = await turn(m.base, { chatId: 'nahi_hai', async: true });
  const d3 = await waitDone(m.base, 'nahi_hai', r3.json.ticket);
  assert.equal(d3.status, 404);
  assert.equal(d3.json.code, 'chat_missing');
  await m.close();
});

test('T20 async: ek chat ka ticket doosri chat ke naam se nahi khulta, ajnabi ticket = ticket_lost', async () => {
  const s = await start();
  const r = await turn(s.base, { chatId: 'c1', async: true });
  await waitDone(s.base, 'c1', r.json.ticket);
  const wrong = await status(s.base, { chatId: 'c2', ticket: r.json.ticket });
  assert.equal(wrong.status, 404);
  assert.equal(wrong.json.code, 'ticket_lost');
  const unknown = await status(s.base, { chatId: 'c1', ticket: 'nahi-hai-123' });
  assert.equal(unknown.status, 404);
  assert.equal(unknown.json.code, 'ticket_lost');
  await s.close();
});

test('T20 async: status route me login, owner, method, galat body', async () => {
  const s = await start();
  assert.equal((await status(s.base, { chatId: 'c1', ticket: 'a' }, null)).status, 401);
  assert.equal((await status(s.base, { chatId: 'c1', ticket: 'a' }, 'bad')).status, 401);
  assert.equal((await status(s.base, { chatId: 'c1', ticket: 'a' }, 'other')).status, 403);
  assert.equal((await status(s.base, {}, 'good', 'GET')).status, 405);
  for (const b of ['not json', '[]', {}, { chatId: 'c1' }, { ticket: 'a' }, { chatId: '../x', ticket: 'a' }, { chatId: 'c1', ticket: 'a b' }, { chatId: 'c1', ticket: 5 }]) {
    const r = await status(s.base, b);
    assert.equal(r.status, 400, JSON.stringify(b));
    assert.equal(r.json.code, 'bad_request');
  }
  await s.close();
});

test('T20 async: async galat type ya stop ke saath = 400; stop seedha chalta rahe; async na do to purana raasta', async () => {
  const s = await start();
  for (const b of [{ chatId: 'c1', async: 'yes' }, { chatId: 'c1', async: 1 }, { chatId: 'c1', action: 'stop', async: true }]) {
    const r = await turn(s.base, b);
    assert.equal(r.status, 400, JSON.stringify(b));
  }
  const st = await turn(s.base, { chatId: 'c1', action: 'stop' });
  assert.equal(st.status, 200);
  const sync = await turn(s.base, { chatId: 'c1' });
  assert.equal(sync.status, 200);
  assert.equal(sync.json.messages[0].text, 'Namaste Zenox');
  await s.close();
});

test('T20 async: login/owner galat ho to ticket banta hi nahi', async () => {
  const s = await start();
  assert.equal((await turn(s.base, { chatId: 'c1', async: true }, null)).status, 401);
  assert.equal((await turn(s.base, { chatId: 'c1', async: true }, 'other')).status, 403);
  await new Promise((x) => setTimeout(x, 20));
  assert.equal(s.h.calls.length, 0);
  await s.close();
});

test('T20 async: rate limit naye ticket par lagti hai (429), poll par nahi', async () => {
  const s = await start({ roomLimiter: createLimiter({ max: 1 }) });
  const a = await turn(s.base, { chatId: 'c1', async: true });
  assert.equal(a.status, 202);
  await waitDone(s.base, 'c1', a.json.ticket);
  for (let i = 0; i < 5; i++) assert.equal((await status(s.base, { chatId: 'c1', ticket: a.json.ticket })).status, 200);
  const b = await turn(s.base, { chatId: 'c1', async: true });
  assert.equal(b.status, 429);
  assert.equal(b.json.code, 'rate_limit');
  await s.close();
});

test('T20 async: AI jawab hi na de (4 min se zyada) to poll par ai_timeout, late aaya jawab ticket nahi badalta', async () => {
  const clock = { t: 1000000 };
  const g = gate();
  const s = await start({
    replies: async () => { await g.p; return 'der se'; },
    tickets: createTickets({ now: () => clock.t, staleMs: 60000 })
  });
  const r = await turn(s.base, { chatId: 'c1', async: true });
  assert.equal((await status(s.base, { chatId: 'c1', ticket: r.json.ticket })).status, 202);
  clock.t += 61000;
  const late = await status(s.base, { chatId: 'c1', ticket: r.json.ticket });
  assert.equal(late.status, 504);
  assert.equal(late.json.code, 'ai_timeout');
  g.open();
  await new Promise((x) => setTimeout(x, 20));
  const again = await status(s.base, { chatId: 'c1', ticket: r.json.ticket });
  assert.equal(again.status, 504);
  await s.close();
});

// ---- turnTickets.js (pure) ----

test('tickets: runner throw kare to fallback natija, server nahi girta', async () => {
  const t = createTickets();
  const st = t.start('c1', async () => { throw new Error('boom'); }, { status: 500, body: { ok: false, code: 'internal' } });
  await new Promise((x) => setTimeout(x, 5));
  const r = t.get(st.ticket, 'c1', null);
  assert.equal(r.done, true);
  assert.equal(r.result.status, 500);
});

test('tickets: purana natija 10 min baad hat jata hai, chalta ticket nahi', async () => {
  const clock = { t: 1000 };
  const g = gate();
  const t = createTickets({ now: () => clock.t, staleMs: 60 * 60 * 1000 });
  const a = t.start('c1', async () => ({ status: 200, body: { ok: true } }), null);
  const b = t.start('c2', async () => { await g.p; return { status: 200, body: { ok: true } }; }, null);
  await new Promise((x) => setTimeout(x, 5));
  clock.t += 10 * 60 * 1000 + 1;
  assert.equal(t.get(a.ticket, 'c1', null), null);
  assert.equal(t.get(b.ticket, 'c2', null).done, false);
  g.open();
});

test('tickets: max se zyada ho to sabse purane khatam natije hatte hain', async () => {
  let n = 0;
  const clock = { t: 1 };
  const t = createTickets({ now: () => clock.t, max: 3, newId: () => 'id' + (++n) });
  for (let i = 0; i < 6; i++) {
    t.start('c' + i, async () => ({ status: 200, body: { i } }), null);
    await new Promise((x) => setTimeout(x, 2));
    clock.t += 10;
  }
  t.start('cx', async () => ({ status: 200, body: {} }), null);
  assert.ok(t.size() <= 4);
});
