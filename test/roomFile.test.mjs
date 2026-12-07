import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { createLimiter } from '../src/ratelimit.js';
import { makeHarness, AGENTS } from './roomHarness.mjs';
import { parseMarkers } from '../src/room.js';
import { classifyFile, normalizeFileContent, MAX_FILE_LEN } from '../src/terminalPolicy.js';
import { checkStart, jobResultText, newJobDoc } from '../src/terminalJobs.js';

const OWNER = 'owner-uid';
const T0 = Date.UTC(2026, 11, 5, 6, 30, 0);
const LEASE = Date.UTC(2026, 11, 6, 6, 0, 0);
const withLease = (ids, until = LEASE) => AGENTS.map((a) => (ids.includes(a.id) ? { ...a, terminal: { until, hours: 24 } } : a));
const JAVA = 'package app;\n\npublic class Main {\n}\n';
const fileReply = (path, body) => 'Ye lo file.\n@@FILE ' + path + '\n' + body + '\n@@END\n@@DONE: likh di';

async function start({ replies, agents = withLease(['backend']), settings } = {}) {
  const h = makeHarness({ agents, replies, ...(settings ? { settings } : {}) });
  h.owner('File banao');
  const clock = { t: T0 };
  const handle = createApp({
    config: { ownerUid: OWNER, allowedOrigin: 'https://hub.example.com' },
    verifyToken: async (t) => { if (t === 'good') return { uid: OWNER }; throw new Error('bad'); },
    store: h.store, provider: h.provider, limiter: createLimiter({ max: 100 }), roomLimiter: createLimiter({ max: 100 }), now: () => clock.t
  });
  const server = http.createServer(handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (path, body) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer good' }, body: JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  return { h, call, close: () => new Promise((r) => server.close(r)), jobs: () => h.fake.ids('terminalJobs').map((id) => ({ id, ...h.fake.peek('terminalJobs/' + id) })) };
}

test('parser: @@FILE ... @@END, beech ki @@ line file ka hissa, baaki niyam alag', () => {
  const r = parseMarkers('Shuru\n@@FILE src/A.java\nclass A {}\n@@TO backend: kuch\n@@END\n@@DONE: ho gaya');
  assert.deepEqual(r.files, [{ path: 'src/A.java', content: 'class A {}\n@@TO backend: kuch' }]);
  assert.equal(r.tos.length, 0);
  assert.deepEqual(r.done, ['ho gaya']);
  assert.equal(r.clean, 'Shuru');
  assert.ok(!r.clean.includes('class A'));
});

test('parser: @@END na ho to file nahi, baaki text bhi file ka maana jata hai (chat me aadha code nahi)', () => {
  const r = parseMarkers('Hi\n@@FILE a.txt\nbahut\n@@DONE: x');
  assert.equal(r.files.length, 0);
  assert.equal(r.fileErrors.length, 1);
  assert.match(r.fileErrors[0], /@@END nahi mila/);
  assert.equal(r.clean, 'Hi');
  assert.deepEqual(r.done, []);
});

test('normalizeFileContent: \\r hata, fence hata, aakhir me ek newline', () => {
  assert.equal(normalizeFileContent('```java\r\nclass A {}\r\n```\r\n\r\n'), 'class A {}\n');
  assert.equal(normalizeFileContent('\n\nx\n\n\n'), 'x\n');
  assert.equal(normalizeFileContent('```\nonly\n'), '```\nonly\n');
  assert.equal(normalizeFileContent('   '), '');
});

test('classifyFile: theek raaste yellow, galat raaste/type/secret block', () => {
  const ok = (p) => classifyFile(p, JAVA);
  for (const p of ['src/Main.java', 'app/build.gradle', 'README.md', '.gitignore', 'a/b/c/d.json', 'Makefile', 'x_y-z.1.txt']) {
    const c = ok(p);
    assert.equal(c.ok, true, p);
    assert.equal(c.color, 'yellow');
    assert.equal(c.path, p);
    assert.equal(c.content, JAVA);
  }
  for (const p of ['', '/etc/x.txt', '../a.txt', 'a/../b.txt', 'a//b.txt', 'a/', '~/a.txt', 'a b.txt', 'a"b.txt', '.env', 'src/.env.txt', '.git/hooks/pre-commit', '.nts-bak/a.txt', 'a/.hidden/x.txt', 'id_rsa', 'keys.json', 'service-account.json', 'x.pem', 'a.apk', 'a.exe', 'bin/tool', 'a.', '-weird.txt', 'src/-x.java']) {
    assert.equal(ok(p).ok, false, 'block hona chahiye: ' + p);
    assert.equal(ok(p).color, 'block');
  }
  assert.equal(ok('x'.repeat(201) + '.txt').ok, false);
});

test('classifyFile: text ki jaanch (khali, bahut lamba, secret, null)', () => {
  assert.equal(classifyFile('a.txt', '   \n').ok, false);
  assert.equal(classifyFile('a.txt', 'x'.repeat(MAX_FILE_LEN - 1)).ok, true); // aakhri newline mila kar max 20000
  assert.equal(classifyFile('a.txt', 'x'.repeat(MAX_FILE_LEN)).ok, false);
  assert.match(classifyFile('a.txt', 'x'.repeat(MAX_FILE_LEN + 5)).reason, /bahut badi/);
  assert.match(classifyFile('a.txt', 'k=AIza' + 'k'.repeat(30)).reason, /secret/);
  assert.match(classifyFile('a.txt', '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----').reason, /secret/);
  assert.equal(classifyFile('a.txt', 'a\u0000b').ok, false);
  assert.equal(classifyFile('a.txt', 5).ok, false);
  assert.equal(classifyFile(null, 'x').ok, false);
});

test('lease wale agent ka @@FILE: cmd card (peela), poori file message me, chat text me code nahi, job doc me file', async () => {
  const s = await start({ replies: () => fileReply('src/Main.java', JAVA) });
  const r = await s.h.turn({ to: ['backend'] });
  assert.equal(r.error, undefined);
  const card = r.messages.find((m) => m.kind === 'cmd');
  assert.deepEqual([card.text, card.cmdColor, card.cmdLong, card.filePath, card.fileContent], ['FILE src/Main.java', 'yellow', false, 'src/Main.java', JAVA]);
  assert.ok(card.cmdJobId);
  const reply = r.messages.find((m) => m.kind === 'work' || m.kind === 'reply');
  assert.ok(reply && !reply.text.includes('package app') && !reply.text.includes('@@'));
  const stored = s.h.msgs().find((m) => m.kind === 'cmd');
  assert.deepEqual([stored.filePath, stored.fileContent, stored.cmdJobId], ['src/Main.java', JAVA, card.cmdJobId]);
  const j = s.jobs();
  assert.equal(j.length, 1);
  assert.deepEqual([j[0].status, j[0].text, j[0].argv, j[0].color, j[0].file], ['needs_tap', 'FILE src/Main.java', [], 'yellow', { path: 'src/Main.java', content: JAVA }]);
  await s.close();
});

test('@@FILE bina lease / Terminal band: card nahi, guard', async () => {
  for (const [agents, settings, re] of [
    [AGENTS, undefined, /terminal nahi hai/],
    [withLease(['backend']), { pauseAll: false, maxAgents: 12, terminalOff: true }, /Terminal band hai/]
  ]) {
    const s = await start({ agents, ...(settings ? { settings } : {}), replies: () => fileReply('a.txt', 'x') });
    const r = await s.h.turn({ to: ['backend'] });
    assert.ok(!r.messages.some((m) => m.kind === 'cmd'));
    assert.match(r.messages.find((m) => m.kind === 'guard').text, re);
    assert.equal(s.jobs().length, 0);
    await s.close();
  }
});

test('galat file: secret wali file, secret wala text, galat raasta, adhoora, dohra, max 3 -> guard, job nahi', async () => {
  const body = [
    fileReply('src/Ok1.java', 'a'), '@@FILE .env', 'K=1', '@@END',
    '@@FILE src/Key.txt', 'k=AIza' + 'k'.repeat(30), '@@END',
    '@@FILE ../x.txt', 'x', '@@END',
    '@@FILE src/Ok1.java', 'dobara', '@@END',
    '@@FILE src/Ok2.java', 'b', '@@END',
    '@@FILE src/Ok3.java', 'c', '@@END',
    '@@FILE src/Ok4.java', 'd', '@@END'
  ].join('\n');
  const s = await start({ replies: () => body });
  const r = await s.h.turn({ to: ['backend'] });
  assert.deepEqual(r.messages.filter((m) => m.kind === 'cmd').map((m) => m.filePath), ['src/Ok1.java', 'src/Ok2.java', 'src/Ok3.java']);
  assert.equal(s.jobs().length, 3);
  const guards = r.messages.filter((m) => m.kind === 'guard').map((m) => m.text).join(' | ');
  assert.match(guards, /BLOCK: \.env/);
  assert.ok(!guards.includes('AIza'));
  assert.ok(s.h.msgs().every((m) => !String(m.fileContent || '').includes('AIza') && !String(m.text).includes('AIza')));
  await s.close();
});

test('run me max 10 file; ek turn me max 3 (baaki guard)', async () => {
  const many = Array.from({ length: 5 }, (_, i) => '@@FILE f' + i + '.txt\nx\n@@END').join('\n');
  const s = await start({ replies: () => 'Ye\n' + many });
  const r = await s.h.turn({ to: ['backend'] });
  assert.equal(r.messages.filter((m) => m.kind === 'cmd').length, 3);
  assert.ok(r.messages.some((m) => m.kind === 'guard' && /max 3 file/.test(m.text)));
  await s.close();
});

test('prompt: lease wale ko @@FILE niyam, bina lease wale ko nahi', async () => {
  const s = await start({ replies: () => 'ok' });
  await s.h.turn({ to: ['backend'] });
  assert.match(s.h.calls[0].system, /FILE LIKHNA \(@@FILE\)/);
  assert.match(s.h.calls[0].system, /@@END/);
  assert.ok(!s.h.calls[0].system.includes('@@FILE aur @@SH abhi kaam nahi karte'));
  const s2 = await start({ agents: AGENTS, replies: () => 'ok' });
  await s2.h.turn({ to: ['backend'] });
  assert.ok(!s2.h.calls[0].system.includes('FILE LIKHNA'));
  assert.match(s2.h.calls[0].system, /@@CMD aur @@FILE bhi nahi/);
  await s.close();
  await s2.close();
});

test('poora flow: Chalao (file job) -> run me file, timeout 30 -> natija -> agent ko "File likhna"', async () => {
  const s = await start({ replies: (c) => (c.kind === 'cmd_result' ? 'Dekha.\n@@DONE: ok' : fileReply('src/Main.java', JAVA)) });
  const r = await s.h.turn({ to: ['backend'] });
  const jobId = r.messages.find((m) => m.kind === 'cmd').cmdJobId;
  const st = await s.call('/terminal/start', { jobId });
  assert.equal(st.status, 200);
  assert.deepEqual(st.json.job, { id: jobId, agentId: 'backend', chatId: 'c1', text: 'FILE src/Main.java', argv: [], timeoutSec: 30, long: false, color: 'yellow', workdir: 'NTS_Work/general', file: { path: 'src/Main.java', content: JAVA } });
  assert.ok(s.h.logs.some((l) => l.action === 'terminal_start' && /FILE src\/Main\.java/.test(l.detail) && !String(l.detail).includes('package app')));
  const rs = await s.call('/terminal/result', { jobId, outcome: 'done', exitCode: 0, stdout: 'NAYI file likhi: src/Main.java (30 akshar)', stderr: '' });
  assert.equal(rs.status, 200);
  assert.match(rs.json.text, /^File likhna: FILE src\/Main\.java\nNatija: poora hua \(exit 0\)/);
  assert.match(rs.json.text, /NAYI file likhi/);
  const back = await s.call('/room/turn', { chatId: 'c1', jobId });
  assert.equal(back.status, 200);
  await s.close();
});

test('Auto-safe (auto:true) file ko kabhi nahi chalata: auto_not_safe, job needs_tap hi rehta hai', async () => {
  const s = await start({ replies: () => fileReply('a.txt', 'x') });
  const r = await s.h.turn({ to: ['backend'] });
  const jobId = r.messages.find((m) => m.kind === 'cmd').cmdJobId;
  const st = await s.call('/terminal/start', { jobId, auto: true });
  assert.equal(st.status, 409);
  assert.equal(st.json.code, 'auto_not_safe');
  assert.equal(s.h.fake.peek('terminalJobs/' + jobId).status, 'needs_tap');
  const ok = await s.call('/terminal/start', { jobId });
  assert.equal(ok.status, 200);
  await s.close();
});

test('checkStart: job me badla hua/secret wala file ya galat raasta dobara jaanch me block', () => {
  const base = { chatId: 'c', agentId: 'backend', text: 'FILE a.txt', argv: [], color: 'yellow', long: false, projectSlug: 'general', now: T0 };
  const agent = { id: 'backend', enabled: true, terminal: { until: LEASE } };
  const mk = (file) => ({ id: 'j1', ...newJobDoc({ ...base, file }) });
  const ok = checkStart({ job: mk({ path: 'a.txt', content: 'x\n' }), agent, settings: {}, now: T0 });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.run.file, { path: 'a.txt', content: 'x\n' });
  assert.equal(ok.run.timeoutSec, 30);
  for (const f of [{ path: '../a.txt', content: 'x' }, { path: '.env', content: 'x' }, { path: 'a.txt', content: 'k=AIza' + 'k'.repeat(30) }]) {
    const bad = checkStart({ job: mk(f), agent, settings: {}, now: T0 });
    assert.equal(bad.error, 'job_blocked');
    assert.equal(bad.patch.status, 'blocked');
  }
  assert.equal(checkStart({ job: mk({ path: 'a.txt', content: 'x\n' }), agent: { ...agent, terminal: { until: T0 - 1 } }, settings: {}, now: T0 }).error, 'no_lease');
  assert.equal(checkStart({ job: mk({ path: 'a.txt', content: 'x\n' }), agent, settings: { pauseAll: true }, now: T0 }).error, 'paused');
});

test('jobResultText: command ka head pehle jaisa, file ka "File likhna"', () => {
  assert.match(jobResultText({ text: 'ls', status: 'done', stdout: 'a', stderr: '' }), /^Command: ls\nNatija/);
  assert.match(jobResultText({ text: 'FILE a.txt', file: { path: 'a.txt', content: 'x' }, status: 'failed', exitCode: 6, stdout: '', stderr: 'bad' }), /^File likhna: FILE a\.txt\nNatija: fail hua \(exit 6\)/);
});
