import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { main } from '../tools/room-check.mjs';

async function fake(turns, opts = {}) {
  const seen = { fs: [], turns: [] };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
    const send = (st, o) => { res.writeHead(st, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url.startsWith('/auth')) return opts.badLogin ? send(400, { error: 'x' }) : send(200, { idToken: 'tok' });
    if (req.headers.authorization !== 'Bearer tok' && !req.url.startsWith('/auth')) return send(401, { ok: false });
    if (req.url.startsWith('/fs')) { seen.fs.push({ url: req.url, body }); return send(200, {}); }
    if (req.url === '/room/turn') { seen.turns.push(body); return send(200, turns.shift()); }
    return send(404, {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  return { seen, base, close: () => new Promise((r) => server.close(r)) };
}
const env = (base) => ({ NTS_EMAIL: 'a@b.c', NTS_PASSWORD: 'pw', NTS_SERVER: base, NTS_PROJECT: 'p', NTS_API_KEY: 'k', NTS_AUTH_URL: base + '/auth', NTS_FS_URL: base + '/fs' });

test('room-check: login, chat + message, turn loop jab tak next true, --to pehli call me hi', async () => {
  const f = await fake([
    { ok: true, status: 'running', next: true, aiCalls: 1, maxCalls: 8, messages: [{ kind: 'reply', from: 'manager', text: 'Kaam baant diya', speak: 'Ho gaya' }, { kind: 'a2a', from: 'manager', to: ['backend'], text: 'server banao' }], daily: { used: 1, limit: 150 } },
    { ok: true, status: 'done', next: false, aiCalls: 2, maxCalls: 8, messages: [{ kind: 'work', from: 'backend', text: 'ready' }] }
  ]);
  const out = [];
  const code = await main(env(f.base), ['--to', 'manager,backend', 'Server', 'banao'], (s) => out.push(s));
  assert.equal(code, 0);
  assert.equal(f.seen.turns.length, 2);
  assert.deepEqual(f.seen.turns[0].to, ['manager', 'backend']);
  assert.equal(f.seen.turns[1].to, undefined);
  assert.match(f.seen.fs[0].url, /\/fs\/chats\?documentId=roomcheck_/);
  assert.equal(f.seen.fs[1].body.fields.text.stringValue, 'Server banao');
  assert.equal(f.seen.fs[1].body.fields.sender.stringValue, 'owner');
  const t = out.join('\n');
  assert.match(t, /\[a2a\] manager -> backend: server banao/);
  assert.match(t, /bolega: Ho gaya/);
  assert.match(t, /Aakhri status: done/);
  assert.ok(!t.includes('pw') && !t.includes('tok'));
  await f.close();
});

test('room-check: server error, galat login, env/message na ho to saaf message', async () => {
  const f = await fake([{ ok: false, code: 'paused', message: 'Pause All ON hai.' }]);
  const out = [];
  assert.equal(await main(env(f.base), ['Hi'], (s) => out.push(s)), 1);
  assert.match(out.join('\n'), /Server error: paused - Pause All ON hai/);
  const bad = await fake([], { badLogin: true });
  const out2 = [];
  assert.equal(await main(env(bad.base), ['Hi'], (s) => out2.push(s)), 1);
  assert.match(out2.join('\n'), /Login nahi hua/);
  const out3 = [];
  assert.equal(await main({ ...env(f.base), NTS_PASSWORD: '' }, ['Hi'], (s) => out3.push(s)), 2);
  assert.equal(await main(env(f.base), [], (s) => out3.push(s)), 2);
  await f.close();
  await bad.close();
});
