import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  projectSlug, workdirFor, newJobDoc, checkStart, checkResult, prepareOutput, cleanOutput, clipText, jobResultText, busyJob, isStale,
  JOB_TAP_TTL_MS, TIMEOUT_SEC, TIMEOUT_LONG_SEC, OUTPUT_TOTAL
} from '../src/terminalJobs.js';

const NOW = Date.UTC(2026, 11, 6, 6, 0, 0);
const agent = { id: 'backend', enabled: true, terminal: { until: NOW + 3600000, hours: 24 } };
const job = (text, extra = {}) => ({ id: 'j1', status: 'needs_tap', agentId: 'backend', text, color: 'green', long: false, projectSlug: 'tournex', expiresAt: NOW + 1000, ...extra });

test('projectSlug: sirf a-z 0-9 - _, kabhi khali/.. nahi', () => {
  assert.equal(projectSlug('Tournex App!', 'p1'), 'tournex-app');
  assert.equal(projectSlug('  ../../etc  ', 'p1'), 'etc');
  assert.equal(projectSlug('', 'Proj_1'), 'proj_1');
  assert.equal(projectSlug('हिंदी', ''), 'general');
  assert.equal(projectSlug(null, undefined), 'general');
  assert.ok(projectSlug('x'.repeat(100), '').length <= 40);
  for (const n of ['a/b', '..', '~', 'a b', '.ssh', 'C:\\x']) assert.match(projectSlug(n, ''), /^[a-z0-9_-]+$/);
  assert.equal(workdirFor('Tournex App'), 'NTS_Work/tournex-app');
  assert.equal(workdirFor('../..'), 'NTS_Work/general');
});

test('newJobDoc: needs_tap, 2 ghante ki expiry, koi undefined nahi', () => {
  const d = newJobDoc({ chatId: 'c1', messageId: 'm1', runId: 'r1', agentId: 'backend', text: 'ls', argv: ['ls'], color: 'green', long: false, now: NOW });
  assert.deepEqual([d.status, d.expiresAt - d.createdMs, d.projectSlug, d.projectId, d.forwarded], ['needs_tap', JOB_TAP_TTL_MS, 'general', '', false]);
  assert.ok(Object.values(d).every((v) => v !== undefined));
});

test('checkStart: hara command, time-out 120, workdir slug se', () => {
  const r = checkStart({ job: job('ls src'), agent, settings: {}, now: NOW });
  assert.equal(r.ok, true);
  assert.deepEqual(r.run, { argv: ['ls', 'src'], timeoutSec: TIMEOUT_SEC, long: false, color: 'green', workdir: 'NTS_Work/tournex' });
  assert.deepEqual([r.patch.status, r.patch.startedMs], ['running', NOW]);
});

test('checkStart: gradle assembleDebug = peela + lamba (15 min), bina confirm chalta hai', () => {
  const r = checkStart({ job: job('gradle assembleDebug', { color: 'yellow', long: true }), agent, settings: null, now: NOW });
  assert.equal(r.ok, true);
  assert.deepEqual([r.run.color, r.run.timeoutSec], ['yellow', TIMEOUT_LONG_SEC]);
});

test('checkStart: laal command bina confirm nahi, confirm:true se chalta hai', () => {
  const j = job('rm notes.txt', { color: 'red' });
  const a = checkStart({ job: j, agent, settings: {}, now: NOW });
  assert.equal(a.error, 'confirm_needed');
  assert.equal(a.patch, undefined);
  assert.equal(a.extra.color, 'red');
  assert.equal(checkStart({ job: j, agent, settings: {}, now: NOW, confirm: 'yes' }).error, 'confirm_needed');
  assert.equal(checkStart({ job: j, agent, settings: {}, now: NOW, confirm: true }).ok, true);
});

test('checkStart: server nayi jaanch me jo zyada sakht wahi lagta hai (stored rang ko mat maano)', () => {
  const r = checkStart({ job: job('git push', { color: 'green' }), agent, settings: {}, now: NOW });
  assert.equal(r.error, 'confirm_needed');
  assert.equal(r.extra.color, 'red');
  const ok = checkStart({ job: job('git push', { color: 'green' }), agent, settings: {}, now: NOW, confirm: true });
  assert.equal(ok.run.color, 'red');
});

test('checkStart: block command (stored galat ho tab bhi) -> job_blocked + status blocked', () => {
  for (const t of ['cat .env', 'ls | wc', 'env', 'ls ../..', 'termux-sms-send x']) {
    const r = checkStart({ job: job(t), agent, settings: {}, now: NOW, confirm: true });
    assert.equal(r.error, 'job_blocked', t);
    assert.equal(r.patch.status, 'blocked');
  }
});

test('checkStart: pause, Terminal band, lease khatam, agent OFF, job halat, expiry', () => {
  assert.equal(checkStart({ job: job('ls'), agent, settings: { pauseAll: true }, now: NOW }).error, 'paused');
  assert.equal(checkStart({ job: job('ls'), agent, settings: { terminalOff: true }, now: NOW }).error, 'terminal_off');
  assert.equal(checkStart({ job: job('ls'), agent: { ...agent, terminal: { until: NOW - 1 } }, settings: {}, now: NOW }).error, 'no_lease');
  assert.equal(checkStart({ job: job('ls'), agent: { id: 'backend', enabled: true }, settings: {}, now: NOW }).error, 'no_lease');
  assert.equal(checkStart({ job: job('ls'), agent: { ...agent, enabled: false }, settings: {}, now: NOW }).error, 'agent_off');
  assert.equal(checkStart({ job: job('ls'), agent: null, settings: {}, now: NOW }).error, 'agent_off');
  assert.equal(checkStart({ job: null, agent, settings: {}, now: NOW }).error, 'job_missing');
  for (const st of ['running', 'done', 'denied', 'blocked', 'expired']) assert.equal(checkStart({ job: job('ls', { status: st }), agent, settings: {}, now: NOW }).error, 'job_state');
  const ex = checkStart({ job: job('ls', { expiresAt: NOW - 1 }), agent, settings: {}, now: NOW });
  assert.equal(ex.error, 'job_expired');
  assert.equal(ex.patch.status, 'expired');
});

test('busyJob / isStale: atka hua running job naye command ko nahi rokta', () => {
  const run = { id: 'a', status: 'running', startedMs: NOW, long: false };
  assert.equal(busyJob([run], NOW + 1000).id, 'a');
  assert.equal(isStale(run, NOW + (TIMEOUT_SEC + 61) * 1000), true);
  assert.equal(busyJob([run], NOW + (TIMEOUT_SEC + 61) * 1000), null);
  assert.equal(busyJob([{ ...run, long: true }], NOW + (TIMEOUT_SEC + 61) * 1000).id, 'a');
  assert.equal(busyJob([], NOW), null);
  assert.equal(busyJob(undefined, NOW), null);
});

test('checkResult: kaun si halat se kaun sa outcome', () => {
  const run = { status: 'running' };
  const pend = { status: 'needs_tap' };
  assert.equal(checkResult({ job: run, outcome: 'done', exitCode: 0, now: NOW }).status, 'done');
  assert.equal(checkResult({ job: run, outcome: 'done', exitCode: 1, now: NOW }).status, 'failed');
  assert.equal(checkResult({ job: run, outcome: 'timeout', now: NOW }).status, 'timeout');
  assert.equal(checkResult({ job: run, outcome: 'termux_unreachable', now: NOW }).status, 'termux_unreachable');
  assert.equal(checkResult({ job: run, outcome: 'error', now: NOW }).status, 'error');
  assert.equal(checkResult({ job: pend, outcome: 'denied', now: NOW }).status, 'denied');
  assert.equal(checkResult({ job: run, outcome: 'denied', now: NOW }).error, 'job_state');
  assert.equal(checkResult({ job: pend, outcome: 'done', exitCode: 0, now: NOW }).error, 'job_state');
  assert.equal(checkResult({ job: { status: 'done' }, outcome: 'done', exitCode: 0, now: NOW }).error, 'job_state');
  assert.equal(checkResult({ job: run, outcome: 'done', now: NOW }).error, 'bad_request');
  assert.equal(checkResult({ job: run, outcome: 'done', exitCode: 1.5, now: NOW }).error, 'bad_request');
  assert.equal(checkResult({ job: run, outcome: 'hack', now: NOW }).error, 'bad_request');
  assert.equal(checkResult({ job: null, outcome: 'done', exitCode: 0, now: NOW }).error, 'job_missing');
});

test('cleanOutput: ANSI, control, \\r hatte hain; secret hatte hain', () => {
  const key = 'AIza' + 'a'.repeat(30);
  const raw = '\u001b[32mBUILD OK\u001b[0m\r\nprogress 10%\rprogress 100%\u0007\u0000\nkey=' + key + '\nGITHUB_TOKEN=ghp_' + 'x'.repeat(30) + '\n';
  const out = cleanOutput(raw);
  assert.ok(!out.includes('\u001b') && !out.includes('\r') && !out.includes('\u0000'));
  assert.ok(!out.includes(key));
  assert.ok(!/ghp_x/.test(out));
  assert.match(out, /BUILD OK/);
  assert.match(out, /progress 100%/);
  assert.equal(cleanOutput(undefined), '');
});

test('cleanOutput: KEY=value wale secret hatte hain, normal text nahi', () => {
  assert.match(cleanOutput('API_KEY=abcdef123456'), /API_KEY=\[SECRET HATAYA\]/);
  assert.match(cleanOutput('password: "hunter2hunter2"'), /\[SECRET HATAYA\]/);
  assert.equal(cleanOutput('token: abc'), 'token: abc');
  assert.equal(cleanOutput('BUILD SUCCESSFUL in 4s\n12 actionable tasks'), 'BUILD SUCCESSFUL in 4s\n12 actionable tasks');
});

test('prepareOutput: stdout+stderr milake 8000 ke andar, tail bachta hai, cut flag', () => {
  const big = 'a'.repeat(20000) + 'END_OF_BUILD';
  const o = prepareOutput(big, big);
  assert.ok(o.stdout.length + o.stderr.length <= OUTPUT_TOTAL + 200, 'total ' + (o.stdout.length + o.stderr.length));
  assert.ok(o.stdout.endsWith('END_OF_BUILD') && o.stderr.endsWith('END_OF_BUILD'));
  assert.match(o.stdout, /akshar beech ke kate/);
  assert.equal(o.cut, true);
  const small = prepareOutput('ok', '');
  assert.deepEqual(small, { stdout: 'ok', stderr: '', cut: false });
  const onlyErr = prepareOutput('x', 'e'.repeat(7000));
  assert.equal(onlyErr.cut, false);
  assert.equal(onlyErr.stderr.length, 7000);
  assert.equal(clipText('abc', 10), 'abc');
});

test('jobResultText: natija ka label, exit code, khali output', () => {
  assert.match(jobResultText({ text: 'ls', status: 'done', exitCode: 0, stdout: 'a\nb', stderr: '' }), /Command: ls\nNatija: poora hua \(exit 0\)\n--- stdout ---\na\nb$/);
  const f = jobResultText({ text: 'gradle test', status: 'failed', exitCode: 1, stdout: '', stderr: 'FAILED' });
  assert.match(f, /fail hua \(exit 1\)/);
  assert.match(f, /--- stderr ---\nFAILED/);
  assert.match(jobResultText({ text: 'ls', status: 'done', exitCode: 0, stdout: '', stderr: '' }), /koi output nahi aaya/);
  assert.match(jobResultText({ text: 'ls', status: 'termux_unreachable' }), /Termux tak pahunch nahi paaye/);
  assert.match(jobResultText({ text: 'ls', status: 'denied' }), /Zenox ne mana kar diya/);
  assert.match(jobResultText({ text: 'ls', status: 'timeout' }), /time-out/);
});

// ===== T18a: auto (bina tap) sirf hara =====
test('checkStart auto: hara chalta hai (default ON, settings khali/null)', () => {
  for (const settings of [{}, null, undefined, { terminalAuto: true }]) {
    const r = checkStart({ job: job('ls src'), agent, settings, now: NOW, auto: true });
    assert.equal(r.ok, true);
    assert.equal(r.run.color, 'green');
  }
});

test('checkStart auto: peela / laal / agent ka dabaya rang auto me nahi chalte', () => {
  assert.equal(checkStart({ job: job('gradle assembleDebug', { color: 'yellow', long: true }), agent, settings: {}, now: NOW, auto: true }).error, 'auto_not_safe');
  assert.equal(checkStart({ job: job('rm a.txt', { color: 'red' }), agent, settings: {}, now: NOW, auto: true }).error, 'auto_not_safe');
  assert.equal(checkStart({ job: job('git status', { color: 'yellow' }), agent, settings: {}, now: NOW, auto: true }).error, 'auto_not_safe', 'job me rang peela tha to server ka rang bhi sakht hi rehta hai');
  // job me galat se "green" likha ho par command laal hai: server dobara classify karta hai
  assert.equal(checkStart({ job: job('rm a.txt', { color: 'green' }), agent, settings: {}, now: NOW, auto: true }).error, 'auto_not_safe');
  assert.equal(checkStart({ job: job('npm install', { color: 'green' }), agent, settings: {}, now: NOW, auto: true }).error, 'auto_not_safe');
});

test('checkStart auto: band switch (terminalAuto=false) = auto_off, par haath se Chalao chalta hai', () => {
  assert.equal(checkStart({ job: job('ls'), agent, settings: { terminalAuto: false }, now: NOW, auto: true }).error, 'auto_off');
  assert.equal(checkStart({ job: job('ls'), agent, settings: { terminalAuto: false }, now: NOW }).ok, true);
  assert.equal(checkStart({ job: job('ls'), agent, settings: { terminalAuto: false }, now: NOW, auto: false }).ok, true);
});

test('checkStart auto: baaki saari rok pehle jaisi (pause, terminal band, lease, expiry, state, block)', () => {
  const a = (extra, o = {}) => checkStart({ job: job('ls', o.job), agent: o.agent === undefined ? agent : o.agent, settings: extra, now: o.now || NOW, auto: true });
  assert.equal(a({ pauseAll: true }).error, 'paused');
  assert.equal(a({ terminalOff: true }).error, 'terminal_off');
  assert.equal(a({}, { agent: { ...agent, terminal: { until: NOW - 1, hours: 24 } } }).error, 'no_lease');
  assert.equal(a({}, { agent: { ...agent, enabled: false } }).error, 'agent_off');
  assert.equal(a({}, { now: NOW + 5000 }).error, 'job_expired');
  assert.equal(a({}, { job: { status: 'running' } }).error, 'job_state');
  assert.equal(a({}, { job: { text: 'ls; rm -rf /' } }).error, 'job_blocked');
});

test('checkStart auto: auto_not_safe job ki halat nahi badalta (patch nahi)', () => {
  const r = checkStart({ job: job('rm a.txt', { color: 'red' }), agent, settings: {}, now: NOW, auto: true });
  assert.equal(r.patch, undefined);
});
