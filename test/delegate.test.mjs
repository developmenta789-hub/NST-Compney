import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { createLimiter } from '../src/ratelimit.js';
import { ProviderError } from '../src/errors.js';
import { STYLE_RULES } from '../src/style.js';
import { parseDelegations, delegationRules, chatWithDelegation, footer, MAX_JOBS } from '../src/delegate.js';

const OWNER = 'owner-uid';
const AGENTS = [
  { id: 'manager', name: 'Manager', enabled: true, core: true, instructions: 'MANAGER-RULES' },
  { id: 'app_builder', name: 'App Builder', description: 'App aur website banata hai', enabled: true, instructions: 'BUILDER-RULES' },
  { id: 'backend', name: 'Backend', description: 'Server banata hai', enabled: true, instructions: 'BACKEND-RULES' },
  { id: 'researcher', name: 'Researcher', enabled: false, instructions: 'RESEARCH-RULES' }
];
const MSGS = [{ role: 'user', text: 'Ek login page aur server banao' }];

function fakeProvider(script = {}) {
  const calls = [];
  return {
    calls,
    async chat(args) {
      calls.push(args);
      if (args.system.startsWith('MANAGER-RULES')) {
        if (args.system.includes('AGENTS KE JAWAB AAYE HAIN')) {
          if (script.summaryFails) throw new ProviderError('ai_timeout');
          return script.summary !== undefined ? script.summary : 'Saar: dono ne kaam kiya.';
        }
        return script.first !== undefined ? script.first : 'Kaam baant raha hoon.\n@@KAAM app_builder: login page banao\n@@KAAM backend: login ka server banao';
      }
      const fail = (script.fail || []).find((f) => args.system.startsWith(f.prefix));
      if (fail) throw new ProviderError(fail.code);
      if (args.system.startsWith('BUILDER-RULES')) return 'Page ready: <html>';
      if (args.system.startsWith('BACKEND-RULES')) return 'Server ready: /login';
      return 'plain';
    }
  };
}
const store = (agents = AGENTS, extra = {}) => ({ async listAgents() { return agents; }, ...extra });

test('parse: sahi lines, kaam ke tukde, saaf text', () => {
  const r = parseDelegations('Theek hai.\n@@KAAM app_builder: page banao\n  @@KAAM backend :  server banao  \nBas.', AGENTS);
  assert.deepEqual(r.jobs.map((j) => [j.agentId, j.task]), [['app_builder', 'page banao'], ['backend', 'server banao']]);
  assert.equal(r.clean, 'Theek hai.\nBas.');
});

test('parse: manager, OFF, galat id aur dohrae hue agent chhod diye jate hain', () => {
  const r = parseDelegations('@@KAAM manager: khud\n@@KAAM researcher: off hai\n@@KAAM ghost: nahi hai\n@@KAAM backend: pehla\n@@KAAM backend: dusra', AGENTS);
  assert.deepEqual(r.jobs.map((j) => j.agentId), ['backend']);
  assert.equal(r.jobs[0].task, 'pehla');
  assert.deepEqual(r.ignored.sort(), ['ghost', 'manager', 'researcher']);
  assert.equal(r.clean, '');
});

test('parse: bigdi hui @@KAAM line bhi Zenox ko nahi dikhti, aur max agents ki limit', () => {
  assert.equal(parseDelegations('Haan\n@@KAAM backend\n@@KAAM', AGENTS).clean, 'Haan');
  const many = Array.from({ length: 9 }, (_, i) => ({ id: 'a' + i, name: 'A' + i, enabled: true, instructions: 'x' }));
  const text = many.map((a) => '@@KAAM ' + a.id + ': kaam').join('\n');
  const r = parseDelegations(text, many);
  assert.equal(r.jobs.length, MAX_JOBS);
  assert.equal(r.ignored.length, 3);
});

test('helperAgents: jis agent ke instructions khali ya string nahi, wo kaam nahi paata', () => {
  const agents = [AGENTS[0], { id: 'blank', name: 'Blank', enabled: true, instructions: '  ' }, { id: 'nostr', name: 'NoStr', enabled: true, instructions: 5 }, AGENTS[1]];
  const r = parseDelegations('@@KAAM blank: x\n@@KAAM nostr: y\n@@KAAM app_builder: z', agents);
  assert.deepEqual(r.jobs.map((j) => j.agentId), ['app_builder']);
  assert.deepEqual(r.ignored.sort(), ['blank', 'nostr']);
  assert.ok(!delegationRules(agents).includes('blank'));
});

test('rules: sirf ON agents ki list; koi nahi to khali', () => {
  const r = delegationRules(AGENTS);
  assert.match(r, /app_builder \(App Builder\): App aur website banata hai/);
  assert.match(r, /backend/);
  assert.ok(!r.includes('researcher'));
  assert.ok(!r.includes('- manager'));
  assert.equal(delegationRules([AGENTS[0], AGENTS[3]]), '');
});

test('poora flow: Manager -> sirf chune hue agents -> saar + footer', async () => {
  const p = fakeProvider();
  const out = await chatWithDelegation({ provider: p, store: store(), agent: AGENTS[0], messages: MSGS });
  assert.equal(p.calls.length, 4);
  const first = p.calls[0];
  assert.ok(first.system.startsWith('MANAGER-RULES'));
  assert.ok(first.system.includes(STYLE_RULES));
  assert.match(first.system, /KAAM BAANTNA/);
  const workers = p.calls.filter((c) => !c.system.startsWith('MANAGER-RULES'));
  assert.deepEqual(workers.map((c) => c.system.split('\n')[0]).sort(), ['BACKEND-RULES', 'BUILDER-RULES']);
  assert.ok(workers.every((c) => !c.system.includes('MANAGER-RULES')));
  assert.match(workers[0].messages[0].text, /Manager ka kaam:\n(login page banao|login ka server banao)/);
  assert.match(workers[0].messages[0].text, /Ek login page aur server banao/);
  assert.ok(!p.calls.some((c) => c.system.startsWith('RESEARCH-RULES')));
  const last = p.calls[3];
  assert.deepEqual(last.messages.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.match(last.messages[2].text, /### App Builder\nPage ready/);
  assert.match(last.messages[2].text, /### Backend\nServer ready/);
  assert.equal(out.reply, 'Saar: dono ne kaam kiya.\n\nKaam diya: App Builder, Backend. Poora jawab in agents ki chat me save hai.');
  assert.equal(out.delegations.length, 2);
  assert.deepEqual(out.delegations.map((d) => d.ok), [true, true]);
  assert.equal(out.delegations[0].reply, 'Page ready: <html>');
  assert.ok(!out.reply.includes('@@KAAM'));
});

test('koi kaam nahi baantna: sirf ek call, jawab seedha', async () => {
  const p = fakeProvider({ first: 'Ye sirf salah hai, kisi agent ki zaroorat nahi.' });
  const out = await chatWithDelegation({ provider: p, store: store(), agent: AGENTS[0], messages: MSGS });
  assert.equal(p.calls.length, 1);
  assert.deepEqual(out, { reply: 'Ye sirf salah hai, kisi agent ki zaroorat nahi.', delegations: [] });
});

test('sirf Manager hi kaam baantta hai: dusra agent @@KAAM likhe to kuch nahi hota', async () => {
  const p = { calls: [], async chat(a) { this.calls.push(a); return 'Dekho\n@@KAAM backend: kuch'; } };
  const out = await chatWithDelegation({ provider: p, store: store(), agent: AGENTS[1], messages: MSGS });
  assert.equal(p.calls.length, 1);
  assert.equal(p.calls[0].system, 'BUILDER-RULES\n\n' + STYLE_RULES);
  assert.equal(out.delegations.length, 0);
});

test('Manager akela ON ho (baaki OFF): purana seedha chat, naye rules nahi', async () => {
  const p = fakeProvider({ first: 'Namaste' });
  const out = await chatWithDelegation({ provider: p, store: store([AGENTS[0], AGENTS[3]]), agent: AGENTS[0], messages: MSGS });
  assert.equal(p.calls[0].system, 'MANAGER-RULES\n\n' + STYLE_RULES);
  assert.equal(out.reply, 'Namaste');
});

test('ek agent fail: baaki ka saar aata hai, footer me fail dikhta hai', async () => {
  const p = fakeProvider({ fail: [{ prefix: 'BACKEND-RULES', code: 'ai_limit' }] });
  const out = await chatWithDelegation({ provider: p, store: store(), agent: AGENTS[0], messages: MSGS });
  assert.equal(p.calls.length, 4);
  assert.ok(!p.calls[3].messages[2].text.includes('Backend'));
  assert.match(out.reply, /Kaam diya: App Builder\./);
  assert.match(out.reply, /Fail hua: Backend \(ai_limit\)\./);
  assert.deepEqual(out.delegations.map((d) => [d.agentId, d.ok, d.code]), [['app_builder', true, undefined], ['backend', false, 'ai_limit']]);
});

test('sab agents fail: saar ka call nahi hota, Manager ki baat + fail footer', async () => {
  const p = fakeProvider({ fail: [{ prefix: 'BACKEND-RULES', code: 'ai_limit' }, { prefix: 'BUILDER-RULES', code: 'ai_timeout' }] });
  const out = await chatWithDelegation({ provider: p, store: store(), agent: AGENTS[0], messages: MSGS });
  assert.equal(p.calls.length, 3);
  assert.equal(out.reply, 'Kaam baant raha hoon.\n\nFail hua: App Builder (ai_timeout), Backend (ai_limit). Baad me dobara kehna.');
});

test('saar wala call fail: Manager ki pehli baat + footer, chat nahi tutti', async () => {
  const p = fakeProvider({ summaryFails: true });
  const out = await chatWithDelegation({ provider: p, store: store(), agent: AGENTS[0], messages: MSGS });
  assert.equal(out.reply, 'Kaam baant raha hoon.\n\nKaam diya: App Builder, Backend. Poora jawab in agents ki chat me save hai.');
  assert.equal(out.delegations.length, 2);
});

test('saar me @@KAAM likha ho to hata diya jata hai, naya round nahi chalta', async () => {
  const p = fakeProvider({ summary: 'Saar.\n@@KAAM backend: aur kaam' });
  const out = await chatWithDelegation({ provider: p, store: store(), agent: AGENTS[0], messages: MSGS });
  assert.equal(p.calls.length, 4);
  assert.ok(!out.reply.includes('@@KAAM'));
  assert.ok(out.reply.startsWith('Saar.'));
});

test('Manager ka pehla call fail ho to error upar jata hai (purani tarah)', async () => {
  const p = { async chat() { throw new ProviderError('ai_limit'); } };
  await assert.rejects(chatWithDelegation({ provider: p, store: store(), agent: AGENTS[0], messages: MSGS }), (e) => e.code === 'ai_limit');
});

test('log: kaam baantne par withLog chalta hai, uske fail hone par chat nahi tutti', async () => {
  let logged = null;
  await chatWithDelegation({ provider: fakeProvider(), store: store(), agent: AGENTS[0], messages: MSGS, withLog: async (r) => { logged = r; } });
  assert.equal(logged.length, 2);
  const out = await chatWithDelegation({ provider: fakeProvider(), store: store(), agent: AGENTS[0], messages: MSGS, withLog: async () => { throw new Error('log fail'); } });
  assert.equal(out.delegations.length, 2);
});

test('footer: khali results par khali', () => {
  assert.equal(footer([]), '');
});

async function startHttp({ settings = { pauseAll: false }, agents = AGENTS, provider = fakeProvider() } = {}) {
  const logs = [];
  const handle = createApp({
    config: { ownerUid: OWNER, allowedOrigin: 'https://hub.example.com' },
    verifyToken: async (t) => { if (t === 'good') return { uid: OWNER }; throw new Error('bad'); },
    store: {
      async getSettings() { return settings; },
      async getAgent(id) { return agents.find((a) => a.id === id) || null; },
      async listAgents() { return agents; },
      async addLog(d) { logs.push(d); }
    },
    provider,
    limiter: createLimiter({ max: 100 })
  });
  const server = http.createServer(handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = async (body) => {
    const res = await fetch(base + '/chat', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer good' }, body: JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  return { post, logs, provider, close: () => new Promise((r) => server.close(r)) };
}

test('HTTP: Manager chat me delegations aur activity log', async () => {
  const s = await startHttp();
  const r = await s.post({ agentId: 'manager', messages: [{ sender: 'owner', text: 'Login page aur server banao' }] });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.agentId, 'manager');
  assert.match(r.json.reply, /^Saar: dono ne kaam kiya\./);
  assert.deepEqual(r.json.delegations.map((d) => d.agentId), ['app_builder', 'backend']);
  assert.equal(s.logs.length, 1);
  assert.equal(s.logs[0].action, 'manager_delegated');
  assert.equal(s.logs[0].actor, 'manager');
  assert.equal(s.logs[0].targetId, 'app_builder,backend');
  assert.match(s.logs[0].detail, /App Builder: ho gaya - login page banao/);
  await s.close();
});

test('HTTP: Pause All ON ho to koi agent nahi bulaya jata', async () => {
  const p = fakeProvider();
  const s = await startHttp({ settings: { pauseAll: true }, provider: p });
  const r = await s.post({ agentId: 'manager', messages: [{ sender: 'owner', text: 'Kaam karo' }] });
  assert.equal(r.status, 423);
  assert.equal(p.calls.length, 0);
  assert.equal(s.logs.length, 0);
  await s.close();
});

test('HTTP: koi kaam nahi baantna to purana jawab ka shape (delegations nahi)', async () => {
  const s = await startHttp({ provider: fakeProvider({ first: 'Sirf salah' }) });
  const r = await s.post({ agentId: 'manager', messages: [{ sender: 'owner', text: 'Salah do' }] });
  assert.deepEqual(r.json, { ok: true, agentId: 'manager', reply: 'Sirf salah' });
  assert.equal(s.logs.length, 0);
  await s.close();
});

test('HTTP: Manager ka AI call fail ho to purana error code', async () => {
  const s = await startHttp({ provider: { async chat() { throw new ProviderError('ai_limit'); } } });
  const r = await s.post({ agentId: 'manager', messages: [{ sender: 'owner', text: 'Hi' }] });
  assert.equal(r.status, 429);
  assert.equal(r.json.code, 'ai_limit');
  await s.close();
});
