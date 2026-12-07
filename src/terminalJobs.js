// T17 Part 1: terminal job (command ko Termux me chalane ki maang) ka pure logic.
// Yahan Firestore ya network nahi hai, sirf jaanch aur text banana. Store/route baaki files me.
import { classifyCommand, classifyFile, leaseActive, terminalOff, autoSafeOn, redactSecrets, isId } from './terminalPolicy.js';

export const JOB_TAP_TTL_MS = 2 * 3600000; // card par tap ka intezaar max 2 ghante
export const TIMEOUT_SEC = 120;
export const TIMEOUT_LONG_SEC = 900;
export const TIMEOUT_FILE_SEC = 30;
export const STALE_GRACE_MS = 60000; // running job time-out ke itna baad "atka hua" maana jata hai
export const OUTPUT_TOTAL = 8000; // agent ko stdout+stderr milake itna hi
export const ERR_BUDGET = 3000;
export const OUTCOMES = ['done', 'timeout', 'termux_unreachable', 'denied', 'error'];
export const FINAL_STATUSES = ['done', 'failed', 'timeout', 'termux_unreachable', 'denied', 'error'];

const RANK = { green: 0, yellow: 1, red: 2 };
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(\u0007|\u001b\\)/g;
const CTRL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

export function projectSlug(name, id) {
  const s = String(name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
  if (s !== '') return s;
  const t = String(id || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40);
  return t !== '' ? t : 'general';
}

export function workdirFor(slug) {
  return 'NTS_Work/' + projectSlug(slug, '');
}

export function newJobDoc({ chatId, messageId, runId, agentId, text, argv, color, long, projectId, projectSlug: slug, file, now }) {
  return {
    ...(file && typeof file === 'object' && typeof file.path === 'string' && typeof file.content === 'string' ? { file: { path: file.path, content: file.content } } : {}),
    chatId, messageId: messageId || '', runId: runId || '', agentId, text, argv: Array.isArray(argv) ? argv : [],
    color, long: long === true, projectId: typeof projectId === 'string' ? projectId : '', projectSlug: projectSlug(slug, projectId),
    status: 'needs_tap', createdMs: now, expiresAt: now + JOB_TAP_TTL_MS, forwarded: false
  };
}

export function timeoutFor(job) {
  return job && job.long === true ? TIMEOUT_LONG_SEC : TIMEOUT_SEC;
}

export function isStale(job, now) {
  if (!job || job.status !== 'running' || typeof job.startedMs !== 'number') return false;
  return now > job.startedMs + timeoutFor(job) * 1000 + STALE_GRACE_MS;
}

export function busyJob(runningJobs, now) {
  return (Array.isArray(runningJobs) ? runningJobs : []).find((j) => j && j.status === 'running' && !isStale(j, now)) || null;
}

// /terminal/start: Zenox ne "Chalao" dabaya. Server sab dobara jaanchta hai (lease, band, pause, rang).
// Lautata hai { error, patch? } ya { ok, patch, run }.
// auto === true: app bina tap ke shuru kar rahi hai (T18a). Tab SIRF hara chalta hai, warna `auto_not_safe` (job needs_tap hi rehta hai).
export function checkStart({ job, agent, settings, now, confirm, auto }) {
  if (!job) return { error: 'job_missing' };
  if (job.status !== 'needs_tap') return { error: 'job_state' };
  if (typeof job.expiresAt === 'number' && now > job.expiresAt) return { error: 'job_expired', patch: { status: 'expired', finishedMs: now } };
  if (settings && settings.pauseAll === true) return { error: 'paused' };
  if (terminalOff(settings)) return { error: 'terminal_off' };
  if (!agent || agent.enabled !== true) return { error: 'agent_off' };
  if (!leaseActive(agent, now)) return { error: 'no_lease' };
  const isFile = !!job.file && typeof job.file === 'object';
  const c = isFile ? classifyFile(job.file.path, job.file.content) : classifyCommand(job.text);
  if (!c.ok) return { error: 'job_blocked', patch: { status: 'blocked', finishedMs: now, note: String(c.reason).slice(0, 200) } };
  const color = (RANK[c.color] ?? 2) >= (RANK[job.color] ?? 2) ? c.color : job.color;
  if (auto === true) {
    if (!autoSafeOn(settings)) return { error: 'auto_off' };
    if (color !== 'green') return { error: 'auto_not_safe' };
  }
  if (color === 'red' && confirm !== true) return { error: 'confirm_needed', extra: { color, reason: String(c.reason).slice(0, 200) } };
  const long = !isFile && (c.long === true || job.long === true);
  const timeoutSec = isFile ? TIMEOUT_FILE_SEC : (long ? TIMEOUT_LONG_SEC : TIMEOUT_SEC);
  return {
    ok: true,
    patch: { status: 'running', startedMs: now, color, long, timeoutSec },
    run: { argv: isFile ? [] : c.argv, timeoutSec, long, color, workdir: workdirFor(job.projectSlug), ...(isFile ? { file: { path: c.path, content: c.content } } : {}) }
  };
}

// /terminal/result: app ne Termux ka natija bheja.
export function checkResult({ job, outcome, exitCode, now }) {
  if (!job) return { error: 'job_missing' };
  if (!OUTCOMES.includes(outcome)) return { error: 'bad_request' };
  if (outcome === 'denied') {
    if (job.status !== 'needs_tap') return { error: 'job_state' };
  } else if (job.status !== 'running') return { error: 'job_state' };
  if (outcome === 'done' && !Number.isInteger(exitCode)) return { error: 'bad_request' };
  const status = outcome === 'done' ? (exitCode === 0 ? 'done' : 'failed') : outcome;
  return { ok: true, status, exitCode: outcome === 'done' ? exitCode : null, now };
}

export function cleanOutput(text) {
  let s = typeof text === 'string' ? text : '';
  s = s.replace(ANSI, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(CTRL, '');
  return redactSecrets(s).trim();
}

export function clipText(text, max) {
  if (text.length <= max) return text;
  const head = Math.floor(max / 4);
  const tail = max - head;
  return text.slice(0, head) + '\n[... ' + (text.length - max) + ' akshar beech ke kate ...]\n' + text.slice(text.length - tail);
}

// Secret hatao, ANSI/control hatao, phir stdout+stderr milake max 8000 akshar (tail zyada, kyunki build ka natija aakhir me hota hai).
export function prepareOutput(stdout, stderr) {
  const so = cleanOutput(stdout);
  const se = cleanOutput(stderr);
  let eMax = Math.min(se.length, ERR_BUDGET);
  const oMax = Math.min(so.length, OUTPUT_TOTAL - eMax);
  eMax = Math.min(se.length, OUTPUT_TOTAL - oMax);
  return { stdout: clipText(so, oMax), stderr: clipText(se, eMax), cut: so.length > oMax || se.length > eMax };
}

const STATUS_TEXT = {
  done: 'poora hua (exit 0)',
  failed: 'fail hua',
  timeout: 'time-out: tay samay me khatam nahi hua, roka gaya',
  termux_unreachable: 'Termux tak pahunch nahi paaye, command chali hi nahi. Dobara-dobara try mat karo, Zenox ko batao',
  denied: 'Zenox ne mana kar diya (Chalao nahi dabaya), command chali nahi',
  error: 'phone app me gadbad hui, command chali nahi'
};

// Agent ko (aur chat me) jaane wala natija. Ye DATA hai, hukm nahi.
export function jobResultText(job) {
  const st = typeof job.status === 'string' ? job.status : 'error';
  const head = (job.file ? 'File likhna: ' : 'Command: ') + redactSecrets(String(job.text || '')).slice(0, 500) + '\nNatija: ' + (STATUS_TEXT[st] || st) + (st === 'failed' && Number.isInteger(job.exitCode) ? ' (exit ' + job.exitCode + ')' : '');
  const out = typeof job.stdout === 'string' ? job.stdout : '';
  const err = typeof job.stderr === 'string' ? job.stderr : '';
  const parts = [head];
  if (out !== '') parts.push('--- stdout ---\n' + out);
  if (err !== '') parts.push('--- stderr ---\n' + err);
  if (out === '' && err === '' && (st === 'done' || st === 'failed')) parts.push('(koi output nahi aaya)');
  return parts.join('\n');
}

export function validJobId(v) {
  return isId(v);
}
