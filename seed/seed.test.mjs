import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runSeed, validateAgents } from './seedLogic.js';

const agents = JSON.parse(readFileSync(new URL('./agents.json', import.meta.url), 'utf8'));

function mockStore(existing = {}) {
  const docs = { ...existing };
  const logs = [];
  return {
    docs,
    logs,
    store: {
      async exists(c, id) { return (c + '/' + id) in docs; },
      async create(c, id, d) {
        if ((c + '/' + id) in docs) throw new Error('already exists');
        docs[c + '/' + id] = d;
      },
      async add(c, d) { logs.push(d); }
    }
  };
}

test('asli agents.json valid hai', () => {
  assert.deepEqual(validateAgents(agents), []);
  assert.equal(agents.length, 7);
});

test('pehli baar: 7 agents + settings + 1 log', async () => {
  const m = mockStore();
  const r = await runSeed({ agents, store: m.store, serverTimestamp: 'TS', dryRun: false });
  assert.equal(r.ok, true);
  assert.equal(r.created.length, 7);
  assert.equal(m.docs['settings/app'].maxAgents, 12);
  assert.equal(m.docs['settings/app'].pauseAll, false);
  assert.equal(m.docs['agents/manager'].createdBy, 'seed');
  assert.equal(m.docs['agents/manager'].createdAt, 'TS');
  assert.equal(m.logs.length, 1);
});

test('dobara chalao: kuch overwrite nahi, koi naya log nahi', async () => {
  const m = mockStore();
  await runSeed({ agents, store: m.store, serverTimestamp: 'TS', dryRun: false });
  m.docs['agents/researcher'].enabled = false;
  const r = await runSeed({ agents, store: m.store, serverTimestamp: 'TS', dryRun: false });
  assert.equal(r.created.length, 0);
  assert.equal(r.skipped.length, 7);
  assert.equal(m.docs['agents/researcher'].enabled, false);
  assert.equal(m.logs.length, 1);
});

test('dry-run kuch nahi likhta', async () => {
  const m = mockStore();
  const r = await runSeed({ agents, store: m.store, serverTimestamp: 'TS', dryRun: true });
  assert.equal(r.created.length, 7);
  assert.equal(Object.keys(m.docs).length, 0);
  assert.equal(m.logs.length, 0);
});

test('galat data pakda jata hai', () => {
  const bad = JSON.parse(JSON.stringify(agents));
  bad[0].core = false;
  bad[1].name = 'x'.repeat(61);
  bad[2].id = 'Bad Id';
  bad[3].id = bad[4].id;
  assert.ok(validateAgents(bad).length >= 4);
  assert.ok(validateAgents(agents.slice(1)).some((e) => e.includes('manager')));
  const many = Array.from({ length: 13 }, (_, i) => ({ ...agents[1], id: 'a' + i }));
  assert.ok(validateAgents(many).some((e) => e.includes('12')));
});

test('galat data par kuch likha nahi jata', async () => {
  const m = mockStore();
  const bad = JSON.parse(JSON.stringify(agents));
  bad[0].enabled = false;
  const r = await runSeed({ agents: bad, store: m.store, serverTimestamp: 'TS', dryRun: false });
  assert.equal(r.ok, false);
  assert.equal(Object.keys(m.docs).length, 0);
});
