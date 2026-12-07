export const LEASE_DEFAULT_HOURS = 24;
export const LEASE_MAX_HOURS = 72;
export const MAX_LEASES = 2;
export const MAX_CMD_LEN = 500;
export const MAX_CMDS_PER_TURN = 5;
export const MAX_CMDS_PER_RUN = 20;
export const MAX_PROPOSALS_PER_RUN = 3;
export const MAX_FILE_LEN = 20000;
export const MAX_FILE_PATH = 200;
export const MAX_FILES_PER_TURN = 3;
export const MAX_FILES_PER_RUN = 10;

const HOUR_MS = 3600000;
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const META = /[;&|<>`$(){}\\!\r\n]/;

const BLOCK_CMDS = new Set([
  'su', 'sudo', 'env', 'printenv', 'set', 'export', 'declare', 'unset', 'alias',
  'sh', 'bash', 'zsh', 'dash', 'ash', 'ksh', 'fish', 'eval', 'exec', 'source', 'xargs', 'nohup', 'busybox', 'toybox',
  'ssh', 'scp', 'sftp', 'ssh-keygen', 'ssh-add', 'gpg', 'history', 'termux-setup-storage'
]);
const BLOCK_NAME = /(^|\/)(\.ssh|\.git-credentials|\.termux|\.gnupg|\.aws|\.kube|\.netrc|\.npmrc|\.bash_history|\.env(\..*)?|id_rsa|id_ed25519|id_ecdsa|service-?account[^/]*|serviceaccount[^/]*|(keys?|credentials?|secrets?|tokens?)\.(json|txt|ya?ml))(\/|$)/i;
const BLOCK_EXT = /\.(pem|p12|pfx|jks|keystore|key)$/i;
const SAFE_GIT_READ = new Set(['status', 'diff', 'log']);
const GIT_BAD_FLAG = /output|exec|ext-diff|upload-pack|receive-pack|pager|textconv|git-dir|work-tree|config/i;
const GRADLE_BAD_FLAG = new Set(['-I', '--init-script', '-p', '--project-dir', '-g', '--gradle-user-home', '-c', '--settings-file', '-b', '--build-file', '--include-build', '-P', '-D', '--system-prop', '--project-prop']);
const GRADLE_FLAG_OK = new Set(['--stacktrace', '--info', '--warn', '--no-daemon', '--offline', '-q', '--quiet', '-i', '-s', '--console=plain', '--no-build-cache', '--continue']);
const GRADLE_YELLOW = new Set(['assembleDebug', 'test']);
const RED_CMDS = new Set(['rm', 'rmdir', 'pkg', 'apt', 'apt-get', 'dpkg', 'npm', 'npx', 'yarn', 'pnpm', 'pip', 'pip3', 'python', 'python3', 'node', 'curl', 'wget', 'chmod', 'chown', 'kill', 'pkill', 'killall', 'dd', 'ln', 'tar', 'unzip', 'zip', 'find', 'sed', 'awk', 'tee', 'java', 'gradle', 'git', 'cp', 'mv', 'mkdir', 'touch', 'ls', 'cat', 'head', 'tail', 'grep', 'wc', 'pwd', 'echo']);

function tokenize(text) {
  const out = [];
  let cur = '';
  let has = false;
  let q = '';
  for (const ch of text) {
    if (q) {
      if (ch === q) q = '';
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      q = ch;
      has = true;
    } else if (ch === ' ' || ch === '\t') {
      if (has || cur !== '') out.push(cur);
      cur = '';
      has = false;
    } else {
      cur += ch;
      has = true;
    }
  }
  if (q) return null;
  if (has || cur !== '') out.push(cur);
  return out;
}

function badPath(tok) {
  const v = tok.includes('=') && tok.startsWith('-') ? tok.slice(tok.indexOf('=') + 1) : tok;
  if (v === '' || v === '-' || /^-+[A-Za-z0-9]/.test(v) && !v.includes('/')) return '';
  if (v.startsWith('/')) return 'poora raasta (/...) mana hai, sirf project ke andar ka relative path';
  if (v.startsWith('~')) return 'home (~) mana hai';
  if (v.split('/').includes('..')) return 'project folder se bahar (..) jana mana hai';
  if (BLOCK_NAME.test(v) || BLOCK_EXT.test(v)) return 'secret/key wali file ya folder (' + v.slice(0, 40) + ') mana hai';
  return '';
}

function res(color, reason, extra) {
  return { ok: color !== 'block', color, reason, ...(extra || {}) };
}

export function classifyCommand(input) {
  const text = typeof input === 'string' ? input.trim() : '';
  if (text === '') return res('block', 'Command khali hai.');
  if (text.length > MAX_CMD_LEN) return res('block', 'Command bahut lamba hai (max ' + MAX_CMD_LEN + ' akshar).');
  if (META.test(text)) return res('block', 'Shell ke chinh (; & | > < ` $ ( ) { } \\ !) aur nayi line @@CMD me nahi chalte. Ek simple command, ek line me.');
  const t = tokenize(text);
  if (!t || t.length === 0) return res('block', 'Quote (" ya \') band nahi hua.');
  const argv0 = t[0];
  const base = argv0.split('/').pop().toLowerCase();
  if (base.startsWith('termux-') || base === 'termux') return res('block', 'termux-* commands (SMS, camera, mic, location) mana hain.');
  if (BLOCK_CMDS.has(base)) return res('block', base + ' mana hai (secret ya doosra shell/program chalane ka raasta).');
  if (argv0.includes('/')) return res('red', 'Project ki apni script/program chalega, andar kuch bhi ho sakta hai.', { argv: t });
  for (const tok of t.slice(1)) {
    const why = badPath(tok);
    if (why) return res('block', why + '.');
  }
  const args = t.slice(1);
  const flags = args.filter((a) => a.startsWith('-'));
  const plain = args.filter((a) => !a.startsWith('-'));

  if (['ls', 'cat', 'head', 'tail', 'grep', 'wc', 'pwd'].includes(base)) {
    if (flags.some((f) => /^(-f|-F|--follow)/.test(f) && base === 'tail')) return res('red', 'tail -f lagatar chalta rahega.', { argv: t });
    return res('green', 'Sirf padhna.', { argv: t });
  }
  if (base === 'java') {
    if (args.length === 1 && (args[0] === '-version' || args[0] === '--version')) return res('green', 'Sirf version.', { argv: t });
    return res('red', 'java program chalega.', { argv: t });
  }
  if (base === 'gradle') {
    if (args.length >= 1 && args.every((a) => a === '--version' || a === '-v')) return res('green', 'Sirf version.', { argv: t });
    if (flags.some((f) => GRADLE_BAD_FLAG.has(f.split('=')[0]) || /^-[DP]./.test(f))) return res('block', 'gradle ka ye flag (init-script/project-dir/-P/-D) mana hai.');
    const tasks = plain;
    const odd = flags.filter((f) => !GRADLE_FLAG_OK.has(f));
    if (tasks.length >= 1 && tasks.every((x) => GRADLE_YELLOW.has(x)) && odd.length === 0) return res('yellow', 'Build chalega, project me build/ folder badlega.', { argv: t, long: true });
    return res('red', 'Ye gradle kaam (' + (tasks.join(' ') || 'koi task nahi') + ') pehchana hua nahi.', { argv: t, long: true });
  }
  if (base === 'git') {
    if (flags.length && flags[0] === args[0] && /^-(c|C)$|^--(git-dir|work-tree|exec-path|namespace)/.test(args[0])) return res('block', 'git ka ye flag mana hai.');
    const sub = args[0] || '';
    if (SAFE_GIT_READ.has(sub)) {
      if (args.slice(1).some((a) => a.startsWith('-') && GIT_BAD_FLAG.test(a))) return res('red', 'git ke is flag se file likhi ya program chal sakta hai.', { argv: t });
      return res('green', 'Sirf padhna.', { argv: t });
    }
    if (sub === 'add') return res('yellow', 'Staging badlegi.', { argv: t });
    if (sub === 'commit') {
      if (args.slice(1).some((a) => a.startsWith('-') && !/^(-m|-a|-am|--message(=.*)?|--all|--allow-empty|-q|--quiet)$/.test(a))) return res('red', 'git commit ka ye flag pehchana hua nahi.', { argv: t });
      return res('yellow', 'Commit banega.', { argv: t });
    }
    if (sub === 'push') return res('red', 'git push: Zenox ka GitHub login Termux me hai, ye hamesha laal.', { argv: t });
    return res('red', 'git ' + sub.slice(0, 20) + ': history ya files badal sakta hai.', { argv: t });
  }
  if (['mkdir', 'touch', 'cp', 'mv'].includes(base)) {
    if (plain.length === 0) return res('red', base + ' ke saath koi naam nahi.', { argv: t });
    return res('yellow', 'Project me file/folder badlega.', { argv: t });
  }
  if (base === 'echo') return res('green', 'Sirf likhna.', { argv: t });
  if (base === 'rm' || base === 'rmdir') return res('red', 'Delete: wapas nahi aata.', { argv: t });
  if (['pkg', 'apt', 'apt-get', 'dpkg', 'npm', 'npx', 'yarn', 'pnpm', 'pip', 'pip3'].includes(base)) return res('red', 'Software install/badlav: system badal jata hai.', { argv: t });
  if (['curl', 'wget'].includes(base)) return res('red', 'Internet se kuch lega/bhejega.', { argv: t });
  if (['python', 'python3', 'node'].includes(base)) return res('red', 'Code chalega, andar kuch bhi ho sakta hai.', { argv: t });
  if (RED_CMDS.has(base)) return res('red', base + ' laal list me hai.', { argv: t });
  return res('red', 'Command pehchana hua nahi (' + base.slice(0, 30) + '), isliye laal.', { argv: t });
}

// ---------- T18c: @@FILE (agent project me file likhe, Zenox ke tap par) ----------

const FILE_EXT = new Set(['java', 'kt', 'kts', 'xml', 'gradle', 'properties', 'md', 'txt', 'json', 'js', 'mjs', 'cjs', 'html', 'css', 'yml', 'yaml', 'toml', 'csv', 'sh', 'py', 'c', 'h', 'cpp', 'pro', 'cfg', 'ini', 'gitignore']);
const FILE_BARE = new Set(['readme', 'license', 'makefile', 'procfile', '.gitignore']);
const FILE_DOT_OK = new Set(['.gitignore']);

function fres(color, reason, extra) {
  return { ok: color !== 'block', color, reason, ...(extra || {}) };
}

// @@FILE ka text: \r hatao, aakhir me ek newline. Agent ne poore text par ``` fence lagayi ho to wo hatao.
export function normalizeFileContent(text) {
  let s = typeof text === 'string' ? text.replace(/\r\n?/g, '\n') : '';
  const lines = s.split('\n');
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  while (lines.length && lines[0].trim() === '') lines.shift();
  if (lines.length >= 2 && /^[ \t]*```[A-Za-z0-9_+-]*[ \t]*$/.test(lines[0]) && /^[ \t]*```[ \t]*$/.test(lines[lines.length - 1])) {
    lines.shift();
    lines.pop();
  }
  s = lines.join('\n');
  return s === '' ? '' : s + '\n';
}

// Server ki jaanch: raasta project ke andar, chhupi/secret file nahi, sirf text ke type, andar secret nahi.
// App ek aur baar (Bridge.checkFilePath) jaanchti hai, aur Termux ki script symlink se bahar jana rokti hai.
export function classifyFile(pathIn, contentIn) {
  const p = typeof pathIn === 'string' ? pathIn.trim() : '';
  if (p === '') return fres('block', 'File ka naam khali hai.');
  if (p.length > MAX_FILE_PATH) return fres('block', 'File ka raasta bahut lamba hai (max ' + MAX_FILE_PATH + ' akshar).');
  if (!/^[A-Za-z0-9._\/-]+$/.test(p)) return fres('block', 'Raaste me sirf A-Z a-z 0-9 . _ - / chalte hain (space, quote, @ nahi).');
  if (p.startsWith('/') || p.endsWith('/') || p.includes('//')) return fres('block', 'Raasta project ke andar ka relative hona chahiye, jaise src/Main.java.');
  const segs = p.split('/');
  if (segs.some((x) => x === '.' || x === '..')) return fres('block', 'project folder se bahar (..) jana mana hai.');
  if (segs.some((x) => x.startsWith('-'))) return fres('block', 'File/folder ka naam "-" se shuru nahi ho sakta.');
  if (segs.some((x) => x.startsWith('.') && !FILE_DOT_OK.has(x.toLowerCase()))) return fres('block', 'chhupi file ya folder (.git, .env, .nts-bak...) me likhna mana hai.');
  if (BLOCK_NAME.test(p) || BLOCK_EXT.test(p)) return fres('block', 'secret/key wali file (' + p.slice(0, 40) + ') me likhna mana hai.');
  const base = segs[segs.length - 1].toLowerCase();
  const dot = base.lastIndexOf('.');
  const ext = dot > 0 ? base.slice(dot + 1) : '';
  if (!(FILE_BARE.has(base) || (ext !== '' && FILE_EXT.has(ext)))) return fres('block', 'is type ki file (' + (ext || base).slice(0, 12) + ') nahi likh sakte. Sirf text/code (java kt xml gradle md json js html css yml sh py...).');
  const content = normalizeFileContent(contentIn);
  if (content === '') return fres('block', 'File ka text khali hai.');
  if (content.length > MAX_FILE_LEN) return fres('block', 'File bahut badi hai (' + content.length + ' akshar, max ' + MAX_FILE_LEN + '). Chhote tukdon me baanto.');
  if (content.includes('\u0000')) return fres('block', 'File me null akshar hai.');
  if (redactSecrets(content) !== content) return fres('block', 'File ke andar secret/key jaisa text mila, isliye nahi likhi.');
  return fres('yellow', 'Project me file likhi jayegi. Purani file ho to badal jati hai (purani ek copy .nts-bak me).', { path: p, content, bytes: Buffer.byteLength(content, 'utf8') });
}

export function terminalMax(settings) {
  const n = settings && typeof settings.terminalMax === 'number' && Number.isFinite(settings.terminalMax) ? Math.floor(settings.terminalMax) : MAX_LEASES;
  return Math.min(MAX_LEASES, Math.max(0, n));
}

export function terminalOff(settings) {
  return !!settings && settings.terminalOff === true;
}

// T18a: hara (safe) command bina tap ke chale ya nahi. Default ON; settings/app.terminalAuto === false se band.
export function autoSafeOn(settings) {
  return !(settings && settings.terminalAuto === false);
}

export function leaseActive(agent, now) {
  const l = agent && typeof agent === 'object' ? agent.terminal : null;
  return !!l && typeof l === 'object' && typeof l.until === 'number' && Number.isFinite(now) && l.until > now;
}

export function activeLeases(agents, now) {
  return (Array.isArray(agents) ? agents : []).filter((a) => leaseActive(a, now)).map((a) => a.id);
}

export function leaseFor(hours, now) {
  return { until: now + hours * HOUR_MS, grantedAt: now, hours };
}

export function cleanHours(v) {
  if (v === undefined || v === null || v === '') return LEASE_DEFAULT_HOURS;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/h$/i, ''));
  if (!Number.isInteger(n) || n < 1 || n > LEASE_MAX_HOURS) return null;
  return n;
}

const PROPOSE_TYPES = ['grant_terminal', 'revoke_terminal', 'enable_agent', 'disable_agent'];

export function parsePropose(rest) {
  const m = /^[ \t]+([a-z_]+)[ \t]+([A-Za-z0-9_-]{1,100})(?:[ \t]+(\d{1,3})h?)?[ \t]*:[ \t]*(.+?)[ \t]*$/.exec(rest);
  if (!m) return { ok: false, why: 'format: @@PROPOSE grant_terminal agent_id 24: wajah' };
  const type = m[1];
  if (!PROPOSE_TYPES.includes(type)) return { ok: false, why: type + ' @@PROPOSE se abhi nahi ho sakta (sirf ' + PROPOSE_TYPES.join(', ') + ')' };
  if (m[3] !== undefined && type !== 'grant_terminal') return { ok: false, why: 'ghante sirf grant_terminal me likhte hain' };
  const payload = { agentId: m[2] };
  if (type === 'grant_terminal') {
    const hours = cleanHours(m[3]);
    if (hours === null) return { ok: false, why: 'ghante 1 se ' + LEASE_MAX_HOURS + ' ke beech likho' };
    payload.hours = hours;
  }
  return { ok: true, type, reason: m[4].slice(0, 500), payload };
}

const SECRETS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[SECRET HATAYA: private key]'],
  [/"private_key"\s*:\s*"[^"]*"/g, '"private_key": "[SECRET HATAYA]"'],
  [/AIza[0-9A-Za-z_-]{20,}/g, '[SECRET HATAYA: Google key]'],
  [/github_pat_[0-9A-Za-z_]{20,}/g, '[SECRET HATAYA: GitHub token]'],
  [/gh[pousr]_[0-9A-Za-z]{20,}/g, '[SECRET HATAYA: GitHub token]'],
  [/Bearer\s+[A-Za-z0-9._~+/=-]{16,}/g, 'Bearer [SECRET HATAYA]'],
  [/\b([A-Za-z0-9_]*(?:API_?KEY|SECRET|TOKEN|PASSWORD|PASSWD))(\s*[=:]\s*)(["']?)[^\s"']{8,}\3/gi, '$1$2[SECRET HATAYA]']
];

export function redactSecrets(text) {
  let s = typeof text === 'string' ? text : '';
  for (const [re, rep] of SECRETS) s = s.replace(re, rep);
  return s;
}

export function isId(v) {
  return typeof v === 'string' && ID_RE.test(v);
}
