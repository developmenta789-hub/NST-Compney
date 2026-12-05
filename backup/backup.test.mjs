import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runBackup, checkBackup, toPlain, backupFileName, COLLECTIONS } from './backupLogic.js';

const ts = (iso) => ({ toDate: () => new Date(iso) });

function mockStore(extra = {}) {
  const data = {
    agents: [{ id: 'manager', data: { name: 'Manager', core: true, createdAt: ts('2026-12-02T03:00:00Z') } }],
    projects: [{ id: 'p1', data: { name: 'P', createdAt: ts('2026-12-02T04:00:00Z') } }],
    tasks: [],
    approvals: [],
    activityLogs: [{ id: 'l1', data: { actor: 'seed', createdAt: ts('2026-12-02T03:01:00Z') } }],
    settings: [{ id: 'app', data: { pauseAll: false, maxAgents: 12 } }],
    chats: [{ id: 'chat_manager', data: { title: 'Manager', updatedAt: ts('2026-12-02T05:00:00Z') } }],
    ...extra
  };
  const subs = { 'chats/chat_manager/messages': [{ id: 'm1', data: { sender: 'owner', text: 'hi', createdAt: ts('2026-12-02T05:00:01Z') } }, { id: 'm2', data: { sender: 'agent', text: 'hello', createdAt: ts('2026-12-02T05:00:02Z') } }] };
  const calls = [];
  return {
    calls,
    async list(c) { calls.push('list ' + c); return data[c] || []; },
    async listSub(c, id, s) { calls.push('sub ' + c + '/' + id + '/' + s); return subs[c + '/' + id + '/' + s] || []; }
  };
}

test('timestamp ISO text ban jata hai, nested bhi', () => {
  assert.equal(toPlain(ts('2026-01-02T03:04:05Z')), '2026-01-02T03:04:05.000Z');
  assert.deepEqual(toPlain({ a: [ts('2026-01-02T03:04:05Z')], b: undefined, c: 1 }), { a: ['2026-01-02T03:04:05.000Z'], b: null, c: 1 });
});

test('file ka naam sahi banta hai', () => {
  assert.equal(backupFileName(new Date('2026-12-03T07:08:09Z')), 'backup-20261203-070809Z.json');
});

test('poora backup: sab collections, messages, counts', async () => {
  const m = mockStore();
  const b = await runBackup({ store: m, now: new Date('2026-12-03T00:00:00Z') });
  assert.deepEqual(Object.keys(b.collections), COLLECTIONS);
  assert.equal(b.counts.agents, 1);
  assert.equal(b.counts['chats/messages'], 2);
  assert.equal(b.collections.chats[0].messages[1].data.text, 'hello');
  assert.equal(b.collections.agents[0].data.createdAt, '2026-12-02T03:00:00.000Z');
  assert.deepEqual(checkBackup(JSON.parse(JSON.stringify(b))), []);
});

test('backup sirf padhta hai (koi likhne wala function nahi)', async () => {
  const m = mockStore();
  await runBackup({ store: m, now: new Date() });
  assert.ok(m.calls.every((c) => c.startsWith('list') || c.startsWith('sub')));
  assert.deepEqual(Object.keys(m).sort(), ['calls', 'list', 'listSub']);
});

test('check: galat/adhura backup pakda jata hai', async () => {
  const b = JSON.parse(JSON.stringify(await runBackup({ store: mockStore(), now: new Date() })));
  assert.ok(checkBackup(null).length > 0);
  assert.ok(checkBackup({ format: 2 }).length > 0);
  const broken = JSON.parse(JSON.stringify(b));
  broken.collections.tasks.push({ id: 'x', data: {} });
  assert.ok(checkBackup(broken).some((e) => e.startsWith('tasks')));
  const noAgents = JSON.parse(JSON.stringify(b));
  noAgents.collections.agents = [];
  noAgents.counts.agents = 0;
  assert.ok(checkBackup(noAgents).some((e) => e.includes('agents khali')));
  const noMsgs = JSON.parse(JSON.stringify(b));
  noMsgs.collections.chats[0].messages.pop();
  assert.ok(checkBackup(noMsgs).some((e) => e.includes('chats/messages')));
});
