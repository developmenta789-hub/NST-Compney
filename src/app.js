import { errorBody } from './errors.js';
import { validateChatBody } from './validate.js';
import { validateProposal, checkChange, makePlan } from './proposals.js';
import { chatWithDelegation } from './delegate.js';
import { splitSpeak } from './style.js';
import { roomTurn } from './room.js';

const ROOM_ID = /^[A-Za-z0-9_-]{1,100}$/;

const MAX_BODY = 256 * 1024;

function readBody(req) {
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    let done = false;
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > MAX_BODY) {
        done = true;
        resolve({ tooLarge: true });
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!done) {
        done = true;
        resolve({ text: Buffer.concat(chunks).toString('utf8') });
      }
    });
    req.on('error', () => {
      if (!done) {
        done = true;
        resolve({ error: true });
      }
    });
  });
}

export function createApp({ config, verifyToken, store, provider, limiter, roomLimiter }) {
  function send(req, res, status, body, extraHeaders) {
    const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...(extraHeaders || {}) };
    const origin = req.headers.origin;
    if (config.allowedOrigin && origin === config.allowedOrigin) {
      headers['access-control-allow-origin'] = origin;
      headers['vary'] = 'Origin';
    }
    res.writeHead(status, headers);
    res.end(JSON.stringify(body));
  }

  function fail(req, res, code, extra) {
    const e = errorBody(code, extra);
    const headers = extra && extra.retryAfterSec ? { 'retry-after': String(extra.retryAfterSec) } : undefined;
    send(req, res, e.status, e.body, headers);
  }

  async function ownerOnly(req, res) {
    const m = /^Bearer\s+(\S+)$/.exec(req.headers.authorization || '');
    if (!m) { fail(req, res, 'login'); return null; }
    let user;
    try {
      user = await verifyToken(m[1]);
    } catch (err) {
      fail(req, res, 'login');
      return null;
    }
    if (!user || !config.ownerUid || user.uid !== config.ownerUid) { fail(req, res, 'not_owner'); return null; }
    return user;
  }

  async function readJson(req, res) {
    const raw = await readBody(req);
    if (raw.tooLarge) { fail(req, res, 'too_large'); return null; }
    if (raw.error) { fail(req, res, 'bad_request'); return null; }
    try {
      return { value: JSON.parse(raw.text) };
    } catch (err) {
      fail(req, res, 'bad_request');
      return null;
    }
  }

  async function propose(req, res) {
    if (!(await ownerOnly(req, res))) return;
    const body = await readJson(req, res);
    if (!body) return;
    const v = validateProposal(body.value);
    if (!v.ok) return fail(req, res, 'bad_proposal');
    const r = checkChange(v.type, v.payload, await store.listAgents(), await store.getSettings());
    if (r.error) return fail(req, res, r.error);
    const id = await store.createApproval({
      type: v.type, title: v.title, reason: v.reason, risk: 'medium',
      rollback: v.type === 'create_agent' ? 'Agent ko OFF kar do (delete nahi hota).' : 'Agent ko wapas ON/OFF kar do.',
      cost: 'Free', payload: v.payload, status: 'pending', requestedBy: 'manager'
    });
    return send(req, res, 200, { ok: true, approvalId: id });
  }

  async function decide(req, res) {
    if (!(await ownerOnly(req, res))) return;
    const body = await readJson(req, res);
    if (!body) return;
    const b = body.value;
    if (!b || typeof b.approvalId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(b.approvalId) || (b.decision !== 'approve' && b.decision !== 'reject')) return fail(req, res, 'bad_request');
    const out = await store.decideApproval({ approvalId: b.approvalId, decision: b.decision, makePlan });
    if (out.error) return fail(req, res, out.error);
    return send(req, res, 200, { ok: true, status: out.status });
  }

  async function room(req, res) {
    const user = await ownerOnly(req, res);
    if (!user) return;
    const body = await readJson(req, res);
    if (!body) return;
    const b = body.value;
    if (!b || typeof b !== 'object' || Array.isArray(b) || typeof b.chatId !== 'string' || !ROOM_ID.test(b.chatId)) return fail(req, res, 'bad_request');
    const action = b.action === undefined ? 'turn' : b.action;
    if (action !== 'turn' && action !== 'stop' && action !== 'more') return fail(req, res, 'bad_request');
    let to;
    if (b.to !== undefined) {
      if (!Array.isArray(b.to) || b.to.length > 8 || !b.to.every((x) => typeof x === 'string' && ROOM_ID.test(x))) return fail(req, res, 'bad_request');
      to = [...new Set(b.to)];
    }
    if (action !== 'stop') {
      if (!provider) return fail(req, res, 'setup');
      const lim = (roomLimiter || limiter).check(user.uid);
      if (!lim.ok) return fail(req, res, 'rate_limit', { retryAfterSec: lim.retryAfterSec });
    }
    try {
      const out = await roomTurn({ store, provider }, { chatId: b.chatId, action, to });
      if (out.error) return fail(req, res, out.error, out.extra);
      return send(req, res, 200, out);
    } catch (err) {
      console.error('Room error:', err && err.name ? err.name : 'unknown');
      return fail(req, res, 'internal');
    }
  }

  async function chat(req, res) {
    const auth = req.headers.authorization || '';
    const m = /^Bearer\s+(\S+)$/.exec(auth);
    if (!m) return fail(req, res, 'login');
    let user;
    try {
      user = await verifyToken(m[1]);
    } catch (err) {
      return fail(req, res, 'login');
    }
    if (!user || !config.ownerUid || user.uid !== config.ownerUid) return fail(req, res, 'not_owner');

    if (!provider) return fail(req, res, 'setup');

    const raw = await readBody(req);
    if (raw.tooLarge) return fail(req, res, 'too_large');
    if (raw.error) return fail(req, res, 'bad_request');
    let parsed;
    try {
      parsed = JSON.parse(raw.text);
    } catch (err) {
      return fail(req, res, 'bad_request');
    }
    const v = validateChatBody(parsed);
    if (!v.ok) return fail(req, res, v.tooLarge ? 'too_large' : 'bad_request');

    const settings = await store.getSettings();
    if (settings && settings.pauseAll === true) return fail(req, res, 'paused');

    const agent = await store.getAgent(v.agentId);
    if (!agent) return fail(req, res, 'agent_missing');
    if (agent.enabled !== true) return fail(req, res, 'agent_off');
    if (typeof agent.instructions !== 'string' || agent.instructions.trim() === '') return fail(req, res, 'bad_request');

    const lim = limiter.check(user.uid);
    if (!lim.ok) return fail(req, res, 'rate_limit', { retryAfterSec: lim.retryAfterSec });

    try {
      const out = await chatWithDelegation({
        provider, store, agent, messages: v.messages,
        withLog: (results) => (typeof store.addLog === 'function' ? store.addLog({
          actor: 'manager', action: 'manager_delegated', targetType: 'agent', targetId: results.map((r) => r.agentId).join(',').slice(0, 100),
          detail: results.map((r) => r.agentName + ': ' + (r.ok ? 'ho gaya' : 'fail ' + r.code) + ' - ' + r.task).join('\n').slice(0, 2000), requestedBy: 'owner'
        }) : null)
      });
      const sp = splitSpeak(out.reply);
      const replyText = sp.text !== '' ? sp.text : out.reply;
      return send(req, res, 200, { ok: true, agentId: agent.id, reply: replyText, ...(sp.speak ? { speak: sp.speak } : {}), ...(out.delegations.length ? { delegations: out.delegations } : {}) });
    } catch (err) {
      const known = !!err && typeof err.code === 'string' && (err.code.startsWith('ai_') || err.code === 'empty_reply');
      const code = known ? err.code : 'ai_error';
      return fail(req, res, code);
    }
  }

  return async function handle(req, res) {
    const started = Date.now();
    const url = (req.url || '/').split('?')[0];
    try {
      if (req.method === 'OPTIONS') {
        const headers = {};
        if (config.allowedOrigin && req.headers.origin === config.allowedOrigin) {
          headers['access-control-allow-origin'] = req.headers.origin;
          headers['access-control-allow-headers'] = 'authorization, content-type';
          headers['access-control-allow-methods'] = 'GET, POST, OPTIONS';
          headers['access-control-max-age'] = '600';
          headers['vary'] = 'Origin';
        }
        res.writeHead(204, headers);
        res.end();
      } else if (url === '/health') {
        if (req.method !== 'GET' && req.method !== 'HEAD') fail(req, res, 'method');
        else send(req, res, 200, { ok: true, ai: provider ? 'ready' : 'setup_needed' });
      } else if (url === '/chat') {
        if (req.method !== 'POST') fail(req, res, 'method');
        else await chat(req, res);
      } else if (url === '/room/turn') {
        if (req.method !== 'POST') fail(req, res, 'method');
        else await room(req, res);
      } else if (url === '/proposals') {
        if (req.method !== 'POST') fail(req, res, 'method');
        else await propose(req, res);
      } else if (url === '/approvals/decide') {
        if (req.method !== 'POST') fail(req, res, 'method');
        else await decide(req, res);
      } else {
        fail(req, res, 'not_found');
      }
    } catch (err) {
      console.error('Server error:', err && err.name ? err.name : 'unknown');
      if (!res.headersSent) fail(req, res, 'internal');
      else res.end();
    }
    console.log(req.method + ' ' + url + ' ' + res.statusCode + ' ' + (Date.now() - started) + 'ms');
  };
}
