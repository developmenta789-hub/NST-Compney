import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness, ProviderError, AGENTS } from './roomHarness.mjs';
import { parseMarkers, buildTurnPrompt, roomRules, dayKey, MAX_PAIR, MAX_DEPTH } from '../src/room.js';
import { STYLE_RULES } from '../src/style.js';

const kinds = (h) => h.msgs().map((m) => m.kind);
const by = (h, kind) => h.msgs().filter((m) => m.kind === kind);

test('parse: sab niyam, saaf text, speak, ignored', () => {
  const r = parseMarkers([
    'Pehli line.', '@@TO backend: server banao', '  @@ASK checker :  ye theek hai?', '@@KAAM app_builder: page banao',
    '@@DONE: mera hissa ho gaya', '@@BOARD: plan tay', '@@BOARD_NEW: naya board', '@@ZENOX: kaun sa rang?',
    '@@BOL: Server ban gaya.', '@@BOL Dusri line', '@@CMD ls -la', '@@PROPOSE grant_terminal x', '@@PROPOSE grant_terminal build_deploy 12: gradle chahiye', '@@SH ls', '@@CMD', '@@TO', '@@TO backend', 'Aakhri line.'
  ].join('\n'));
  assert.equal(r.clean, 'Pehli line.\nAakhri line.');
  assert.deepEqual(r.tos.map((x) => [x.agentId, x.text, x.kaam]), [['backend', 'server banao', false], ['app_builder', 'page banao', true]]);
  assert.deepEqual(r.asks.map((x) => [x.agentId, x.text]), [['checker', 'ye theek hai?']]);
  assert.deepEqual(r.done, ['mera hissa ho gaya']);
  assert.deepEqual(r.board, ['plan tay']);
  assert.equal(r.boardNew, 'naya board');
  assert.deepEqual(r.zenox, ['kaun sa rang?']);
  assert.equal(r.speak, 'Server ban gaya. Dusri line');
  assert.deepEqual(r.cmds, ['ls -la']);
  assert.deepEqual(r.proposes.map((x) => [x.type, x.payload.agentId, x.payload.hours]), [['grant_terminal', 'build_deploy', 12]]);
  assert.equal(r.proposeErrors.length, 1);
  assert.deepEqual(r.ignored.sort(), ['CMD', 'SH', 'TO', 'TO']);
});

test('parse: lambi value kat jati hai, khali value ignore', () => {
  const r = parseMarkers('@@TO backend: ' + 'x'.repeat(5000) + '\n@@BOARD:\n@@ZENOX:');
  assert.equal(r.tos[0].text.length, 1500);
  assert.deepEqual([r.board, r.zenox], [[], []]);
  assert.equal(parseMarkers(undefined).clean, '');
});

test('prompt: shaili + room niyam + ON agents (khud aur OFF nahi) + board + context', () => {
  const on = AGENTS.filter((a) => a.enabled);
  const run = { ownerMsgId: 'x', ownerText: 'Login banao', to: ['backend'] };
  const recent = Array.from({ length: 20 }, (_, i) => ({ id: 'm' + i, sender: i % 2 ? 'agent' : 'owner', from: 'backend', kind: 'reply', text: 'msg' + i + ' ' + 'z'.repeat(2000) }));
  recent.push({ id: 'x', sender: 'owner', text: 'ASLI-DUPLICATE' }, { id: 'g', sender: 'system', kind: 'guard', text: 'GUARD-NOTE' });
  const p = buildTurnPrompt({ agent: AGENTS[2], item: { agentId: 'backend', from: 'owner', kind: 'owner', text: '', depth: 0 }, run, board: '- (Manager) plan', recent, agents: on });
  assert.ok(p.system.startsWith('BACKEND-RULES'));
  assert.ok(p.system.includes(STYLE_RULES));
  assert.match(p.system, /TEAM ROOM/);
  assert.match(p.system, /- app_builder \(App Builder\): App banata hai/);
  assert.ok(!p.system.includes('- backend ('));
  assert.ok(!p.system.includes('researcher'));
  assert.ok(!p.system.includes('MANAGER (tum coordinator'));
  assert.match(p.system, /Terminal ya command chalane wali koi line mat likho/);
  const u = p.messages[0].text;
  assert.match(u, /TEAM BOARD[^\n]*\n- \(Manager\) plan/);
  assert.match(u, /ZENOX KA ASLI MESSAGE[^\n]*\nLogin banao/);
  assert.ok(!u.includes('ASLI-DUPLICATE') && !u.includes('GUARD-NOTE'));
  const ctx = u.split('PICHLI BAATCHEET')[1].split('ZENOX KA ASLI')[0].trim().split('\n').slice(1);
  assert.equal(ctx.length, 12);
  assert.ok(ctx.every((l) => l.length <= 800 + 20));
  assert.match(ctx[11], /^\[Backend\]: msg19/);
});

test('rules: manager ko coordinator niyam milte hain, ask/summary turn par TO mana hai', () => {
  const on = AGENTS.filter((a) => a.enabled);
  assert.match(roomRules({ agent: AGENTS[0], agents: on, item: { kind: 'owner' } }), /MANAGER \(tum coordinator ho\)/);
  assert.match(roomRules({ agent: AGENTS[1], agents: on, item: { kind: 'ask' } }), /Aage kisi ko @@TO ya @@ASK mat karo/);
  assert.match(roomRules({ agent: AGENTS[0], agents: on, item: { kind: 'summary' } }), /Naya @@TO ya @@ASK mat likho/);
  assert.match(roomRules({ agent: AGENTS[1], agents: [AGENTS[1]], item: { kind: 'to' } }), /koi ON agent nahi/);
});

test('seedha jawab: Manager default, ek call, summary nahi, speak field, done', async () => {
  const h = makeHarness({ replies: () => 'Haan Zenox, ye lo.\n@@BOL: Ho gaya.' });
  h.owner('Namaste');
  const outs = await h.runAll();
  assert.equal(outs.length, 1);
  const o = outs[0];
  assert.equal(o.status, 'done');
  assert.equal(o.next, false);
  assert.equal(o.aiCalls, 1);
  assert.deepEqual(o.messages.map((m) => [m.from, m.kind, m.text, m.speak]), [['manager', 'reply', 'Haan Zenox, ye lo.', 'Ho gaya.']]);
  assert.ok(o.messages[0].id);
  assert.deepEqual(o.daily, { used: 1, limit: 150 });
  const stored = h.msgs()[1];
  assert.equal(stored.sender, 'agent');
  assert.equal(stored.agentId, 'manager');
  assert.equal(stored.speak, 'Ho gaya.');
  assert.ok(!stored.text.includes('@@'));
  assert.equal(h.chatDoc().lastSpeaker, 'manager');
  assert.equal(h.run().seq, 1);
  assert.ok(h.logs.some((l) => l.action === 'room_run_started'));
});

test('poora flow: Manager -> workers -> board -> Manager ka saar (reserve wali call)', async () => {
  const h = makeHarness({
    chat: { projectId: 'p1' },
    replies: ({ agentId, kind, user }) => {
      if (agentId === 'manager' && kind === 'owner') return 'Kaam baant raha hoon.\n@@BOARD_NEW: Goal: login screen\n@@KAAM app_builder: login screen banao\n@@TO backend: users ka server banao\n@@TO researcher: off hai\n@@BOL: Kaam baant diya.';
      if (agentId === 'app_builder') return 'Screen ready: <xml>\n@@DONE: screen ban gayi';
      if (agentId === 'backend') return 'Server ready\n@@BOARD: server /login ready\n@@DONE: server ready';
      if (kind === 'summary') { assert.match(user, /### App Builder\nScreen ready/); assert.match(user, /### Backend\nServer ready/); return 'Saar: dono kaam ho gaye.\n@@BOL: Dono ne kaam kiya.'; }
      return 'plain';
    }
  });
  h.owner('Login screen banao');
  const outs = await h.runAll();
  assert.equal(h.calls.length, 4);
  assert.deepEqual(h.calls.map((c) => [c.agentId, c.kind]), [['manager', 'owner'], ['app_builder', 'to'], ['backend', 'to'], ['manager', 'summary']]);
  const last = outs[outs.length - 1];
  assert.equal(last.status, 'done');
  assert.equal(h.calls[1].system.includes('MANAGER-RULES'), false);
  assert.match(h.calls[1].user, /TEAM BOARD[^\n]*\n- \(Manager\) Goal: login screen/);
  assert.match(h.calls[2].user, /Manager ne tumhe ye kaam diya:\nusers ka server banao/);
  assert.match(h.calls[2].user, /App Builder\]: Screen ready/);
  assert.deepEqual(kinds(h).slice(1), ['reply', 'a2a', 'a2a', 'guard', 'work', 'done', 'work', 'done', 'reply']);
  assert.equal(h.chatDoc().board, '- (Manager) Goal: login screen\n- (Backend) server /login ready');
  assert.match(by(h, 'guard')[0].text, /researcher ON agent nahi hai/);
  const a2a = by(h, 'a2a');
  assert.deepEqual(a2a.map((m) => [m.from, m.to]), [['manager', ['app_builder']], ['manager', ['backend']]]);
  assert.equal(by(h, 'reply').at(-1).text, 'Saar: dono kaam ho gaye.');
  assert.equal(by(h, 'reply').at(-1).speak, 'Dono ne kaam kiya.');
  assert.equal(by(h, 'work')[0].speak, undefined);
  assert.deepEqual(h.tasks.map((t) => [t.projectId, t.assignedAgentId, t.status, t.title]), [['p1', 'app_builder', 'new', 'login screen banao']]);
  assert.deepEqual(h.calls.map((c) => c.n), [0, 1, 2, 3]);
});

test('kaam bina project ke task doc nahi banta; sirf Manager ka @@KAAM', async () => {
  const h = makeHarness({ replies: ({ agentId, kind }) => (agentId === 'manager' && kind === 'owner' ? '@@KAAM backend: server' : (kind === 'summary' ? 'Saar' : 'ok')) });
  h.owner('Kaam do');
  await h.runAll();
  assert.equal(h.tasks.length, 0);
});

test('sirf chune hue agent ko message: Manager beech me nahi, summary nahi', async () => {
  const h = makeHarness({ replies: ({ agentId }) => 'Main ' + agentId + ' hoon' });
  h.owner('Backend, ye dekho');
  const outs = await h.runAll({ to: ['backend', 'checker', 'backend'] });
  assert.deepEqual(h.calls.map((c) => c.agentId), ['backend', 'checker']);
  assert.equal(outs.at(-1).status, 'done');
  assert.deepEqual(by(h, 'reply').map((m) => m.from), ['backend', 'checker']);
  assert.match(h.calls[0].user, /ye message in agents ko bheja gaya: backend, checker/);
  assert.deepEqual(h.run().to, ['backend', 'checker']);
});

test('explicit to: galat agent -> agent_missing, OFF agent -> agent_off, koi call nahi', async () => {
  const h = makeHarness({ replies: () => 'x' });
  h.owner('Hi');
  assert.equal((await h.turn({ to: ['ghost'] })).error, 'agent_missing');
  assert.equal((await h.turn({ to: ['researcher'] })).error, 'agent_off');
  assert.equal(h.calls.length, 0);
  const o = await h.turn({ to: ['ghost', 'backend'] });
  assert.equal(o.ok, true);
  assert.equal(h.calls[0].agentId, 'backend');
});

test('@@ASK: jawab puchhne wale ke paas wapas aata hai, jawab me aage @@TO hat jata hai', async () => {
  const h = makeHarness({
    replies: ({ agentId, kind, user }) => {
      if (agentId === 'backend' && kind === 'owner') return 'Pehle checker se puchta hoon.\n@@ASK checker: rules me ye field allowed hai?';
      if (agentId === 'checker' && kind === 'ask') return 'Haan allowed hai.\n@@TO app_builder: tum bhi dekho\n@@ASK backend: aur ek sawal';
      if (agentId === 'backend' && kind === 'answer') { assert.match(user, /Checker ne tumhare sawal ka jawab diya:\nHaan allowed hai\./); return 'Theek, field jod di.\n@@DONE: ho gaya'; }
      return 'unexpected ' + agentId + kind;
    }
  });
  h.owner('Field jodo');
  const outs = await h.runAll({ to: ['backend'] });
  assert.deepEqual(h.calls.map((c) => [c.agentId, c.kind]), [['backend', 'owner'], ['checker', 'ask'], ['backend', 'answer']]);
  assert.equal(outs.at(-1).status, 'done');
  assert.deepEqual(kinds(h).slice(1), ['reply', 'a2a', 'work', 'guard', 'work', 'done']);
  assert.match(by(h, 'guard')[0].text, /sawal ke jawab me @@TO\/@@ASK likha, hata diya/);
  assert.match(h.calls[1].system, /tumse sawal pucha gaya hai/);
});

test('loop guard: do agent ek doosre ko baar baar bhejein to jodi ki limit par ruk jata hai', async () => {
  let n = 0;
  const h = makeHarness({
    replies: ({ agentId }) => (agentId === 'app_builder' ? 'Code v' + (++n) + '\n@@TO checker: review karo version ' + n : 'FAIL ' + (++n) + '\n@@TO app_builder: fix karo ' + n)
  });
  h.owner('Banao');
  const outs = await h.runAll({ to: ['app_builder'] }, 40);
  const last = outs.at(-1);
  assert.equal(last.status, 'done');
  assert.ok(h.calls.length <= 8, 'calls ' + h.calls.length);
  const pairs = h.run().pairs;
  assert.ok(Object.values(pairs).every((c) => c <= MAX_PAIR));
  assert.ok(by(h, 'guard').some((m) => /2 baar baat kar li|chain bahut lambi/.test(m.text)));
});

test('loop guard: wahi baat dobara bhejna roka jata hai; khud ko bhejna roka jata hai', async () => {
  const h = makeHarness({
    replies: ({ agentId, kind }) => {
      if (agentId === 'manager' && kind === 'owner') return '@@TO backend: ek kaam\n@@TO backend:  EK   kaam\n@@TO manager: khud ko';
      if (kind === 'summary') return 'Saar';
      return 'ok';
    }
  });
  h.owner('Kaam');
  await h.runAll();
  const g = by(h, 'guard').map((m) => m.text);
  assert.ok(g.some((t) => /wahi baat dobara bheji/.test(t)));
  assert.ok(g.some((t) => /khud ko message nahi bhej sakte/.test(t)));
  assert.equal(h.calls.filter((c) => c.agentId === 'backend').length, 1);
});

test('chain ki gehrai: MAX_DEPTH se aage message nahi jata', async () => {
  const ring = ['backend', 'checker', 'app_builder'];
  let i = 0;
  const h = makeHarness({ replies: ({ agentId }) => 'step' + i + '\n@@TO ' + ring[(ring.indexOf(agentId) + 1) % 3] + ': agla kaam ' + (++i) });
  h.owner('Chain');
  await h.runAll({ to: ['backend'] }, 40);
  assert.equal(h.calls.length, MAX_DEPTH + 1);
  assert.ok(by(h, 'guard').some((m) => /chain bahut lambi/.test(m.text)));
});

test('budget: limit par ruk kar Manager ka saar (reserve call), phir "more" se aage', async () => {
  let k = 0;
  const h = makeHarness({
    settings: { pauseAll: false, maxAgents: 12, maxCallsPerRun: 4 },
    replies: ({ agentId, kind }) => {
      if (kind === 'summary') return 'Saar-' + (++k);
      if (agentId === 'manager') return '@@TO backend: kaam 1\n@@TO app_builder: kaam 2\n@@TO checker: kaam 3\n@@TO backend: kaam 4';
      return 'natija ' + agentId;
    }
  });
  h.owner('Bada kaam');
  const outs = await h.runAll();
  const last = outs.at(-1);
  assert.equal(last.status, 'budget_over');
  assert.equal(last.next, false);
  assert.equal(last.aiCalls, 4);
  assert.equal(last.maxCalls, 4);
  assert.deepEqual(h.calls.map((c) => c.kind), ['owner', 'to', 'to', 'summary']);
  assert.equal(h.run().queue.length, 2);
  assert.ok(h.logs.some((l) => l.action === 'room_budget_over'));
  const idle = await h.turn();
  assert.equal(idle.noop, true);
  assert.equal(h.calls.length, 4);

  const more = await h.runAll({ action: 'more' });
  assert.equal(more[0].maxCalls, 8);
  assert.equal(more.at(-1).status, 'done');
  assert.deepEqual(h.calls.map((c) => c.kind), ['owner', 'to', 'to', 'summary', 'to', 'to', 'summary']);
  assert.equal(by(h, 'reply').filter((m) => /^Saar-/.test(m.text)).length, 2);
});

test('budget: Manager ke bina run me poori limit kaam ke liye, phir budget_over', async () => {
  let n = 0;
  const h = makeHarness({ settings: { pauseAll: false, maxAgents: 12, maxCallsPerRun: 4 }, replies: ({ agentId }) => 'k' + (++n) + '\n@@TO ' + (agentId === 'backend' ? 'checker' : 'backend') + ': kaam ' + n });
  h.owner('Chalo');
  const outs = await h.runAll({ to: ['backend'] });
  assert.equal(h.calls.length, 4);
  assert.equal(outs.at(-1).status, 'budget_over');
});

test('"more" tabhi chalta hai jab budget_over ho; limit 40 se upar nahi', async () => {
  const h = makeHarness({ replies: () => 'ok' });
  h.owner('Hi');
  await h.runAll();
  assert.equal((await h.turn({ action: 'more' })).error, 'not_over');
  const h2 = makeHarness({ replies: () => 'ok' });
  assert.equal((await h2.turn({ action: 'more' })).error, 'not_over');
});

test('daily budget: counter badhta hai, limit par day_limit aur koi AI call nahi, naye din reset', async () => {
  const h = makeHarness({ settings: { pauseAll: false, maxAgents: 12, dailyAiBudget: 2 }, replies: () => 'ok' });
  const day = dayKey(h.clock.t + 1000);
  h.owner('Ek');
  assert.equal((await h.turn()).daily.used, 1);
  assert.deepEqual([h.fake.peek('settings/app').aiCallsDay, h.fake.peek('settings/app').aiCallsToday], [day, 1]);
  h.owner('Do');
  assert.equal((await h.turn()).daily.used, 2);
  h.owner('Teen');
  const r = await h.turn();
  assert.equal(r.error, 'day_limit');
  assert.deepEqual(r.extra, { daily: { used: 2, limit: 2 } });
  assert.equal(h.calls.length, 2);
  h.clock.t += 24 * 3600 * 1000;
  const r2 = await h.turn();
  assert.equal(r2.ok, true);
  assert.equal(r2.daily.used, 1);
});

test('Pause All: 423 jaisa error, koi AI call nahi; Stop pause me bhi chalta hai', async () => {
  const h = makeHarness({ settings: { pauseAll: true, maxAgents: 12 }, replies: () => 'x' });
  h.owner('Hi');
  assert.equal((await h.turn()).error, 'paused');
  assert.equal((await h.turn({ action: 'more' })).error, 'paused');
  assert.equal(h.calls.length, 0);
  assert.equal(h.chatDoc().runLock, undefined);
  assert.equal((await h.turn({ action: 'stop' })).ok, true);
});

test('@@ZENOX: run ruk jata hai, jab tak naya owner message na aaye koi AI call nahi; phir sawal puchhne wale se aage', async () => {
  const h = makeHarness({
    replies: ({ agentId, kind, user }) => {
      if (agentId === 'backend' && kind === 'owner') return 'Rukna padega.\n@@ZENOX: Kaunsa database chahiye?\n@@BOL: Database batao.';
      if (agentId === 'backend' && kind === 'owner_answer') { assert.match(user, /ZENOX KA ASLI MESSAGE[^\n]*\nFirestore chahiye/); return 'Firestore le liya.'; }
      return 'x';
    }
  });
  h.owner('Server banao');
  const outs = await h.runAll({ to: ['backend'] });
  const o = outs.at(-1);
  assert.equal(o.status, 'waiting_owner');
  assert.equal(o.next, false);
  assert.equal(o.asker, 'backend');
  const q = by(h, 'question')[0];
  assert.equal(q.text, 'Kaunsa database chahiye?');
  assert.equal(q.speak, 'Database batao.');
  const idle = await h.turn();
  assert.equal(idle.noop, true);
  assert.equal(h.calls.length, 1);
  h.owner('Firestore chahiye');
  const outs2 = await h.runAll();
  assert.deepEqual(h.calls.map((c) => [c.agentId, c.kind]), [['backend', 'owner'], ['backend', 'owner_answer']]);
  assert.equal(outs2.at(-1).status, 'done');
  assert.equal(h.run().asker, null);
  assert.equal(outs2[0].aiCalls, 1);
});

test('naya owner message chalte run ko badal deta hai; wahi message dobara bhejne par run dohrata nahi', async () => {
  const h = makeHarness({ replies: ({ agentId, kind }) => (agentId === 'manager' && kind === 'owner' ? '@@TO backend: kaam' : (kind === 'summary' ? 'Saar' : 'ok')) });
  const m1 = h.owner('Pehla');
  const a = await h.turn();
  assert.equal(a.status, 'running');
  const runId = h.run().id;
  const b = await h.turn();
  assert.equal(h.run().id, runId);
  assert.equal(h.run().ownerMsgId, m1);
  assert.deepEqual(h.calls.map((c) => c.agentId), ['manager', 'backend']);
  h.owner('Dusra');
  await h.turn();
  assert.notEqual(h.run().id, runId);
  assert.equal(h.calls[2].agentId, 'manager');
  assert.equal(b.ok, true);
});

test('khatam run par dobara turn: noop, koi AI call nahi', async () => {
  const h = makeHarness({ replies: () => 'ok' });
  h.owner('Hi');
  await h.runAll();
  const n = h.calls.length;
  const r = await h.turn();
  assert.equal(r.noop, true);
  assert.equal(r.status, 'done');
  assert.equal(h.calls.length, n);
  assert.equal(h.chatDoc().runLock, undefined);
});

test('Stop: run stopped, aage turn noop; beech ke turn ka natija discard (run_changed)', async () => {
  let h;
  h = makeHarness({
    replies: async ({ agentId, kind }) => {
      if (agentId === 'manager' && kind === 'owner') return '@@TO backend: kaam';
      await h.turn({ action: 'stop' });
      return 'dair se aaya jawab';
    }
  });
  h.owner('Chalo');
  await h.turn();
  const msgsBefore = h.msgs().length;
  const r = await h.turn();
  assert.equal(r.error, 'run_changed');
  assert.equal(h.run().status, 'stopped');
  assert.equal(h.msgs().length, msgsBefore + 1);
  assert.equal(by(h, 'guard').length, 1);
  assert.match(by(h, 'guard')[0].text, /Zenox ne Stop dabaya/);
  assert.equal((await h.turn()).noop, true);
  assert.equal(h.chatDoc().runLock, undefined);
  const again = await h.turn({ action: 'stop' });
  assert.equal(again.changed, false);
  assert.ok(h.logs.some((l) => l.action === 'room_run_stopped'));
});

test('ek saath do turn: dusra turn_busy, AI sirf ek baar; purana lock expire hone par chal jata hai', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const h = makeHarness({ replies: async () => { await gate; return 'ok'; } });
  h.owner('Hi');
  const p1 = h.turn();
  await new Promise((r) => setTimeout(r, 20));
  const p2 = await h.turn();
  assert.equal(p2.error, 'turn_busy');
  release();
  assert.equal((await p1).ok, true);
  assert.equal(h.calls.length, 1);
  const h2 = makeHarness({ replies: () => 'ok' });
  h2.owner('Hi');
  h2.fake.seed('chats/c1', { ...h2.chatDoc(), runLock: { token: 'purana', until: h2.clock.t + 5000 } });
  assert.equal((await h2.turn()).error, 'turn_busy');
  h2.clock.t += 200000;
  assert.equal((await h2.turn()).ok, true);
});

test('AI fail: error code, run aage nahi badhta, lock chhoot jata hai, dobara try chalta hai', async () => {
  let fail = true;
  const h = makeHarness({ replies: () => (fail ? new ProviderError('ai_limit') : 'ab chal gaya') });
  h.owner('Hi');
  const r = await h.turn();
  assert.equal(r.error, 'ai_limit');
  assert.equal(h.chatDoc().runLock, undefined);
  assert.equal(h.run(), undefined);
  assert.equal(h.msgs().length, 1);
  fail = false;
  const r2 = await h.turn();
  assert.equal(r2.status, 'done');
  assert.equal(r2.messages[0].text, 'ab chal gaya');
  const h3 = makeHarness({ replies: () => new Error('kuch aur') });
  h3.owner('Hi');
  assert.equal((await h3.turn()).error, 'ai_error');
});

test('OFF ho chuka agent queue me ho to chhoda jata hai (guard), baaki kaam chalta hai', async () => {
  const h = makeHarness({ replies: ({ agentId, kind }) => (agentId === 'manager' && kind === 'owner' ? '@@TO backend: a\n@@TO app_builder: b' : (kind === 'summary' ? 'Saar' : 'ok')) });
  h.owner('Kaam');
  await h.turn();
  h.fake.seed('agents/backend', { ...AGENTS[2], enabled: false });
  await h.runAll();
  assert.deepEqual(h.calls.map((c) => c.agentId), ['manager', 'app_builder', 'manager']);
  assert.ok(by(h, 'guard').some((m) => /backend abhi ON nahi hai/.test(m.text)));
});

test('chat nahi, ya owner message nahi: saaf error', async () => {
  const h = makeHarness({ withChat: false, replies: () => 'x' });
  assert.equal((await h.turn()).error, 'chat_missing');
  assert.equal((await h.turn({ action: 'stop' })).error, 'chat_missing');
  const h2 = makeHarness({ replies: () => 'x' });
  assert.equal((await h2.turn()).error, 'bad_request');
  assert.equal(h2.calls.length, 0);
});

test('board: @@BOARD jodta hai, Manager ka @@BOARD_NEW saaf karta hai, doosre ka BOARD_NEW sirf jodta hai, 20000 par purani lines hat jati hain', async () => {
  const h = makeHarness({
    chat: { board: '- (Manager) purana plan' },
    replies: ({ agentId, kind }) => {
      if (agentId === 'manager' && kind === 'owner') return '@@BOARD_NEW: naya goal\n@@TO backend: kaam';
      if (agentId === 'backend') return 'done\n@@BOARD_NEW: backend ne naya likha\n@@BOARD: ' + 'b'.repeat(400);
      return 'Saar';
    }
  });
  h.owner('Kaam');
  await h.runAll();
  const b = h.chatDoc().board.split('\n');
  assert.equal(b[0], '- (Manager) naya goal');
  assert.equal(b[1], '- (Backend) backend ne naya likha');
  assert.equal(b.length, 3);
  assert.ok(h.chatDoc().boardUpdatedAt);
  const big = Array.from({ length: 80 }, (_, i) => '- (Manager) ' + String(i).padStart(3, '0') + 'x'.repeat(380)).join('\n');
  const h2 = makeHarness({ chat: { board: big }, replies: () => 'ok\n@@BOARD: AAKHRI' });
  h2.owner('Hi');
  await h2.turn();
  const board = h2.chatDoc().board;
  assert.ok(board.length <= 20000);
  assert.ok(board.endsWith('AAKHRI'));
  assert.ok(!board.includes('- (Manager) 000'));
});

test('board na badle to chat doc me board nahi likha jata aur response me boardChanged nahi', async () => {
  const h = makeHarness({ replies: () => 'ok' });
  h.owner('Hi');
  const r = await h.turn();
  assert.equal(r.boardChanged, undefined);
  assert.equal(h.chatDoc().board, undefined);
});

test('abhi supported nahi wale niyam (@@FILE, @@SH) kabhi Zenox ko nahi dikhte aur kuch nahi chalate', async () => {
  const h = makeHarness({ replies: () => 'Dekho.\n@@FILE a.txt: x\n@@SH ls' });
  h.owner('Hi');
  const r = await h.turn();
  assert.equal(r.messages[0].text, 'Dekho.');
  assert.match(r.messages[1].text, /@@FILE, @@SH/);
  assert.ok(h.msgs().every((m) => m.kind === 'guard' || !m.text.includes('@@')));
});

test('Zenox ka message aur chhote messages me jo likha hai wahi store hota hai; speak sirf Zenox wale messages me', async () => {
  const h = makeHarness({ replies: ({ agentId, kind }) => (agentId === 'manager' && kind === 'owner' ? '@@TO backend: kaam' : 'Kaam ho gaya\n@@BOL: Backend bol raha hai\n@@DONE: ok') });
  h.owner('Hi');
  await h.runAll();
  assert.ok(h.msgs().filter((m) => m.kind === 'work').every((m) => m.speak === undefined));
});

test('store: koi undefined value Firestore me nahi jati (fake db check), run state chhota rehta hai', async () => {
  const h = makeHarness({ replies: ({ agentId, kind }) => (agentId === 'manager' && kind === 'owner' ? '@@TO backend: kaam\n@@TO checker: dekho' : (kind === 'summary' ? 'Saar' : 'x'.repeat(5000))) });
  h.owner('Hi');
  await h.runAll();
  assert.ok(JSON.stringify(h.run()).length < 60000);
  assert.equal(h.run().seq, 4);
});

test('createdAt: server clock aage-peeche ho to bhi agent ke messages Zenox ke message ke baad dikhte hain', async () => {
  const h = makeHarness({ replies: ({ agentId, kind }) => (agentId === 'manager' && kind === 'owner' ? '@@TO backend: kaam' : (kind === 'summary' ? 'Saar' : 'ok')) });
  h.clock.t += 600000;
  const id = h.owner('Hi');
  h.clock.t -= 600000;
  await h.runAll();
  const list = h.msgs();
  assert.equal(list[0].id, id);
  assert.ok(list.slice(1).every((m, i) => m.createdAt._ms > (i === 0 ? list[0].createdAt._ms : list[i].createdAt._ms)));
  assert.equal(new Set(list.map((m) => m.createdAt._ms)).size, list.length);
});

test('lamba owner message (15000 akshar ki file) poora jata hai; 16000 se upar kata hua note ke saath', async () => {
  const h = makeHarness({ replies: () => 'ok' });
  h.owner('A'.repeat(15000));
  await h.turn();
  assert.ok(h.calls[0].user.includes('A'.repeat(15000)));
  const h2 = makeHarness({ replies: () => 'ok' });
  h2.owner('B'.repeat(20000));
  await h2.turn();
  assert.ok(h2.calls[0].user.includes('B'.repeat(16000) + '\n[...message bahut lamba tha'));
  assert.ok(!h2.calls[0].user.includes('B'.repeat(16001)));
});
