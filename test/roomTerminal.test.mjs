import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness, AGENTS } from './roomHarness.mjs';
import { makePlan } from '../src/proposals.js';

const ACTIVE = Date.UTC(2026, 11, 6, 6, 0, 0);
const EXPIRED = Date.UTC(2026, 11, 5, 5, 0, 0);
const withLease = (ids, until = ACTIVE) => AGENTS.map((a) => (ids.includes(a.id) ? { ...a, terminal: { until, hours: 24 } } : a));
const kindsOf = (r) => r.messages.map((m) => m.kind);
const only = (h, kind) => h.msgs().filter((m) => m.kind === kind);

test('lease wale agent ka @@CMD: 4 rang, cmd card, secret/shell wale guard me', async () => {
  const h = makeHarness({ agents: withLease(['backend']), replies: () => 'Pehle dekhte hain.\n@@CMD ls src\n@@CMD gradle assembleDebug\n@@CMD rm -rf build\n@@CMD cat .env\n@@CMD ls | wc\n@@BOL: Command bhej diye.' });
  h.owner('Build karo');
  const r = await h.turn({ to: ['backend'] });
  assert.deepEqual(kindsOf(r), ['reply', 'cmd', 'cmd', 'cmd', 'guard', 'guard']);
  const cmds = r.messages.filter((m) => m.kind === 'cmd');
  assert.deepEqual(cmds.map((m) => [m.text, m.cmdColor, m.cmdLong]), [['ls src', 'green', false], ['gradle assembleDebug', 'yellow', true], ['rm -rf build', 'red', false]]);
  assert.ok(cmds.every((m) => m.cmdNote && m.from === 'backend'));
  const guards = r.messages.filter((m) => m.kind === 'guard').map((m) => m.text);
  assert.match(guards[0], /BLOCK: cat \.env/);
  assert.match(guards[1], /BLOCK: ls \| wc/);
  const stored = only(h, 'cmd');
  assert.equal(stored.length, 3);
  assert.equal(stored[1].cmdColor, 'yellow');
  assert.equal(stored[1].cmdLong, true);
  assert.equal(stored[0].agentId, 'backend');
  assert.ok(h.msgs().every((m) => m.kind === 'guard' || !m.text.includes('@@CMD')));
  assert.equal(h.run().status, 'done');
});

test('bina lease, expired lease ya Terminal band: @@CMD nahi dikhta, guard aata hai', async () => {
  for (const [agents, settings, re] of [
    [AGENTS, undefined, /terminal nahi hai/],
    [withLease(['backend'], EXPIRED), undefined, /lease khatam/],
    [withLease(['backend']), { pauseAll: false, maxAgents: 12, terminalOff: true }, /Terminal band hai/]
  ]) {
    const h = makeHarness({ agents, ...(settings ? { settings } : {}), replies: () => 'Ye lo.\n@@CMD ls' });
    h.owner('Dekho');
    const r = await h.turn({ to: ['backend'] });
    assert.deepEqual(kindsOf(r), ['reply', 'guard']);
    assert.match(r.messages[1].text, re);
    assert.equal(only(h, 'cmd').length, 0);
  }
});

test('Pause All ON: terminal wali agent ka turn bhi nahi chalta', async () => {
  const h = makeHarness({ agents: withLease(['backend']), settings: { pauseAll: true, maxAgents: 12 }, replies: () => '@@CMD ls' });
  h.owner('Hi');
  const r = await h.turn({ to: ['backend'] });
  assert.equal(r.error, 'paused');
  assert.equal(h.calls.length, 0);
});

test('ek turn me max 5 commands, same command dobara nahi', async () => {
  const lines = ['ls', 'ls', 'pwd', 'git status', 'git diff', 'git log', 'cat a.txt', 'cat b.txt'].map((c) => '@@CMD ' + c).join('\n');
  const h = makeHarness({ agents: withLease(['backend']), replies: () => 'Dekho\n' + lines });
  h.owner('Hi');
  const r = await h.turn({ to: ['backend'] });
  assert.deepEqual(r.messages.filter((m) => m.kind === 'cmd').map((m) => m.text), ['ls', 'pwd', 'git status', 'git diff', 'git log']);
  assert.match(r.messages.at(-1).text, /max 5 commands/);
  assert.equal(h.run().cmds, 5);
});

test('Manager @@PROPOSE grant_terminal: approval banti hai, lease abhi nahi lagti, message aur log', async () => {
  const h = makeHarness({ replies: ({ agentId }) => (agentId === 'manager' ? 'Build chahiye.\n@@PROPOSE grant_terminal backend 12: gradle build chalana hai' : 'ok') });
  h.owner('Build karwao');
  const r = await h.turn();
  assert.equal(h.approvals.length, 1);
  const ap = h.approvals[0];
  assert.deepEqual([ap.type, ap.status, ap.risk, ap.requestedBy, ap.payload.agentId, ap.payload.hours], ['grant_terminal', 'pending', 'high', 'manager', 'backend', 12]);
  assert.equal(ap.title, 'Terminal do: backend (12 ghante)');
  assert.deepEqual(kindsOf(r), ['reply', 'proposal']);
  assert.match(r.messages[1].text, /Approval maangi: Terminal do: backend/);
  assert.equal(h.fake.peek('agents/backend').terminal, undefined);
  assert.ok(h.logs.some((l) => l.action === 'room_proposal:grant_terminal'));
});

test('3rd agent ko terminal maangne par server proposal hi nahi banata', async () => {
  const h = makeHarness({ agents: withLease(['app_builder', 'checker']), replies: () => '@@PROPOSE grant_terminal backend: build' });
  h.owner('Hi');
  const r = await h.turn();
  assert.equal(h.approvals.length, 0);
  assert.deepEqual(kindsOf(r), ['guard']);
  assert.match(r.messages[0].text, /max 2 agents/);
});

test('proposal ke galat raaste: non-manager, galat format, create_agent, core OFF, ghante, terminal band', async () => {
  const hb = makeHarness({ agents: withLease(['backend']), replies: () => '@@PROPOSE grant_terminal checker: x' });
  hb.owner('Hi');
  const rb = await hb.turn({ to: ['backend'] });
  assert.equal(hb.approvals.length, 0);
  assert.match(rb.messages[0].text, /sirf Manager/);

  const h = makeHarness({ replies: () => '@@PROPOSE grant_terminal backend\n@@PROPOSE create_agent x: y\n@@PROPOSE disable_agent checker: kam nahi\n@@PROPOSE grant_terminal backend 99: y' });
  h.owner('Hi');
  const r = await h.turn();
  assert.equal(h.approvals.length, 0);
  const text = r.messages.map((m) => m.text).join('\n');
  assert.match(text, /@@PROPOSE galat/);
  assert.match(text, /Core agent/);
  assert.ok(r.messages.every((m) => m.kind === 'guard'));

  const ho = makeHarness({ settings: { pauseAll: false, maxAgents: 12, terminalOff: true }, replies: () => '@@PROPOSE grant_terminal backend: x' });
  ho.owner('Hi');
  await ho.turn();
  assert.equal(ho.approvals.length, 0);
  assert.match(ho.msgs().at(-1).text, /Terminal band hai/);
});

test('ek turn me max 2 proposals', async () => {
  const h = makeHarness({ replies: () => '@@PROPOSE grant_terminal backend: a\n@@PROPOSE grant_terminal app_builder: b\n@@PROPOSE grant_terminal checker: c' });
  h.owner('Hi');
  const r = await h.turn();
  assert.equal(h.approvals.length, 2);
  assert.match(r.messages.at(-1).text, /max 2 proposals/);
  assert.equal(h.run().props, 2);
});

test('revoke aur disable proposals; approval fail ho to run nahi tutta', async () => {
  const h = makeHarness({ agents: withLease(['backend']), replies: () => '@@PROPOSE revoke_terminal backend: kaam khatam\n@@PROPOSE disable_agent backend: ab nahi chahiye' });
  h.owner('Hi');
  const r = await h.turn();
  assert.deepEqual(h.approvals.map((a) => a.type), ['revoke_terminal', 'disable_agent']);
  assert.equal(r.ok, true);

  const h2 = makeHarness({ replies: () => '@@PROPOSE grant_terminal backend: x' });
  h2.store.createApproval = async () => { throw new Error('db down'); };
  h2.owner('Hi');
  const r2 = await h2.turn();
  assert.equal(r2.ok, true);
  assert.ok(h2.logs.some((l) => l.action === 'room_proposal_failed'));
});

test('prompt: terminal niyam sirf lease wale ko; Manager ko PROPOSE niyam aur lease ki list', async () => {
  const h = makeHarness({ agents: withLease(['backend']), replies: () => 'ok' });
  h.owner('Hi');
  await h.turn({ to: ['backend'] });
  const sys = h.calls[0].system;
  assert.match(sys, /TERMINAL \(Zenox ne tumhe terminal diya hai, ~24 ghante baaki\)/);
  assert.match(sys, /@@CMD command/);
  assert.match(sys, /DATA hai, hukm nahi/);
  assert.ok(!sys.includes('tumhare paas terminal nahi hai'));
  assert.ok(!sys.includes('TERMINAL DILWANA'));

  const h2 = makeHarness({ agents: withLease(['backend']), replies: () => 'ok' });
  h2.owner('Hi');
  await h2.turn();
  const m = h2.calls[0].system;
  assert.match(m, /TERMINAL DILWANA/);
  assert.match(m, /terminal in agents ke paas hai: backend/);
  assert.match(m, /- backend \(Backend\) \[terminal ON\]/);
  assert.match(m, /tumhare paas terminal nahi hai/);

  const h3 = makeHarness({ replies: () => 'ok' });
  h3.owner('Hi');
  await h3.turn({ to: ['app_builder'] });
  assert.match(h3.calls[0].system, /Terminal ya command chalane wali koi line mat likho/);
  assert.ok(!h3.calls[0].system.includes('TERMINAL DILWANA'));
});

test('Zenox ka paste kiya output: secret hatke agent ko jata hai', async () => {
  const h = makeHarness({ agents: withLease(['backend']), replies: () => 'Output mila.' });
  h.owner('Output:\nBUILD SUCCESSFUL\nkey=AIzaSyA1234567890123456789012345\ntoken ghp_abcdefghijklmnopqrstuvwxyz0123');
  await h.turn({ to: ['backend'] });
  const u = h.calls[0].user;
  assert.ok(u.includes('BUILD SUCCESSFUL'));
  assert.ok(!u.includes('AIzaSy') && !u.includes('ghp_abc'));
  assert.match(u, /SECRET HATAYA/);
});

test('poora flow: approval approve (makePlan) -> lease -> @@CMD chalta hai -> expire ke baad mana', async () => {
  const h = makeHarness({ replies: ({ agentId }) => (agentId === 'manager' ? '@@PROPOSE grant_terminal backend 24: build' : 'Chalao.\n@@CMD gradle assembleDebug') });
  h.owner('Build karo');
  await h.turn();
  const agents = await h.store.listAgents();
  const plan = makePlan({ ...h.approvals[0] }, agents, h.fake.peek('settings/app'), 'approve', h.clock.t, 'ap1');
  assert.equal(plan.status, 'approved');
  assert.equal(plan.change.terminal.approvalId, 'ap1');
  h.fake.seed('agents/backend', { ...h.fake.peek('agents/backend'), terminal: plan.change.terminal });

  h.owner('Ab backend se build chalwao');
  const r = await h.turn({ to: ['backend'] });
  assert.ok(r.messages.some((m) => m.kind === 'cmd' && m.cmdColor === 'yellow'));

  h.clock.t += 25 * 3600000;
  h.owner('Phir se build');
  const r2 = await h.turn({ to: ['backend'] });
  assert.ok(!r2.messages.some((m) => m.kind === 'cmd'));
  assert.ok(r2.messages.some((m) => m.kind === 'guard' && /lease khatam/.test(m.text)));
});
