import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

// Team Room ka asli check: login -> nayi chat + Zenox ka message (Firestore REST) -> /room/turn loop.
// Password kabhi file me nahi: sirf NTS_PASSWORD environment variable me.

function readConfigJava() {
  try {
    const p = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'NTSAgent', 'app', 'src', 'main', 'java', 'com', 'nts', 'agent', 'data', 'Config.java');
    const t = readFileSync(p, 'utf8');
    const g = (n) => { const m = new RegExp('String ' + n + ' = "([^"]*)"').exec(t); return m ? m[1] : ''; };
    return { server: g('SERVER_URL'), project: g('PROJECT_ID'), key: g('WEB_API_KEY') };
  } catch (err) {
    return { server: '', project: '', key: '' };
  }
}

async function jfetch(url, init, ms = 120000) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
  let json = null;
  try { json = await res.json(); } catch (err) { json = null; }
  return { status: res.status, json };
}

const ts = () => ({ timestampValue: new Date().toISOString() });

export async function main(env, argv, log) {
  const cfg = readConfigJava();
  const server = (env.NTS_SERVER || cfg.server).replace(/\/+$/, '');
  const project = env.NTS_PROJECT || cfg.project;
  const key = env.NTS_API_KEY || cfg.key;
  const authUrl = env.NTS_AUTH_URL || 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + key;
  const fsUrl = (env.NTS_FS_URL || 'https://firestore.googleapis.com/v1/projects/' + project + '/databases/(default)/documents').replace(/\/+$/, '');
  const email = env.NTS_EMAIL;
  const password = env.NTS_PASSWORD;
  let to;
  const words = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--to' && argv[i + 1]) { to = argv[++i].split(',').map((x) => x.trim()).filter(Boolean); } else words.push(argv[i]);
  }
  const text = words.join(' ').trim();
  if (!server || !project || !key) { log('Server URL / project / web key nahi mila. NTS_SERVER, NTS_PROJECT, NTS_API_KEY set karo.'); return 2; }
  if (!email || !password) { log('NTS_EMAIL aur NTS_PASSWORD set karo (README: server/docs ya TASKS.md T13).'); return 2; }
  if (!text) { log('Message likho. Example: node tools/room-check.mjs "Manager, ek line me hello bolo"'); return 2; }

  log('1/4 Login ho raha hai...');
  const login = await jfetch(authUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) }, 30000);
  if (login.status !== 200 || !login.json || !login.json.idToken) { log('Login nahi hua (HTTP ' + login.status + '). Email/password check karo.'); return 1; }
  const auth = { authorization: 'Bearer ' + login.json.idToken, 'content-type': 'application/json' };

  const chatId = 'roomcheck_' + Date.now().toString(36);
  log('2/4 Test chat bana raha hoon: ' + chatId);
  const c = await jfetch(fsUrl + '/chats?documentId=' + chatId, { method: 'POST', headers: auth, body: JSON.stringify({ fields: { title: { stringValue: 'Room check' }, createdAt: ts(), updatedAt: ts() } }) }, 30000);
  if (c.status !== 200) { log('Chat doc nahi bana (HTTP ' + c.status + '). Rules ya login check karo.'); return 1; }
  const m = await jfetch(fsUrl + '/chats/' + chatId + '/messages', { method: 'POST', headers: auth, body: JSON.stringify({ fields: { sender: { stringValue: 'owner' }, text: { stringValue: text }, createdAt: ts() } }) }, 30000);
  if (m.status !== 200) { log('Zenox ka message save nahi hua (HTTP ' + m.status + ').'); return 1; }

  log('3/4 Team ko bhej raha hoon (pehli baar Render so raha ho to 1 minute lag sakta hai)...');
  let body = { chatId, ...(to ? { to } : {}) };
  let last = null;
  for (let i = 0; i < 25; i++) {
    const r = await jfetch(server + '/room/turn', { method: 'POST', headers: auth, body: JSON.stringify(body) });
    if (!r.json) { log('Server ka jawab samajh nahi aaya (HTTP ' + r.status + ').'); return 1; }
    if (r.json.ok !== true) { log('Server error: ' + r.json.code + ' - ' + r.json.message + ' (HTTP ' + r.status + ')'); return 1; }
    last = r.json;
    for (const x of r.json.messages || []) {
      const to2 = Array.isArray(x.to) && x.to.length ? ' -> ' + x.to.join(',') : '';
      log('  [' + x.kind + (x.cmdColor ? ':' + x.cmdColor : '') + '] ' + x.from + to2 + ': ' + String(x.text).replace(/\s+/g, ' ').slice(0, 300) + (x.speak ? '  (bolega: ' + String(x.speak).slice(0, 80) + ')' : ''));
    }
    log('  -- turn ' + (i + 1) + ': status=' + r.json.status + ', calls ' + r.json.aiCalls + '/' + r.json.maxCalls + (r.json.daily ? ', aaj ' + r.json.daily.used + '/' + r.json.daily.limit : ''));
    if (!r.json.next) break;
    body = { chatId };
  }
  log('4/4 Khatam. Aakhri status: ' + (last ? last.status : '?') + '. Firebase console me chats/' + chatId + ' dekh sakte ho (run, board, messages).');
  return last && (last.status === 'done' || last.status === 'waiting_owner' || last.status === 'budget_over') ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env, process.argv.slice(2), (s) => console.log(s)).then((code) => process.exit(code), (err) => { console.error('Check fail: ' + (err && err.name ? err.name : 'error')); process.exit(1); });
}
