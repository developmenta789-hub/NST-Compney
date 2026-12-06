import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { createLimiter } from '../src/ratelimit.js';
import { validateProposal, checkChange, makePlan, clampMaxAgents, proposalMeta } from '../src/proposals.js';

const OWNER = 'owner-uid';
const core = (id) => ({ id, enabled: true, core: true });
const worker = (id, enabled = true) => ({ id, enabled, core: false });
const seven = () => [core('manager'), core('checker'), worker('researcher'), worker('app_builder'), worker('backend'), worker('firebase'), worker('build_deploy', false)];
const newAgent = { id: 'tester', name: 'Tester', description: 'Test likhta hai', instructions: 'Tum Tester ho.' };

test('validateProposal: sahi aur galat', () => {
  assert.equal(validateProposal({ type: 'create_agent', reason: 'Testing chahiye', payload: newAgent }).ok, true);
  assert.equal(validateProposal({ type: 'disable_agent', reason: 'Zarurat nahi', payload: { agentId: 'backend' } }).ok, true);
  for (const bad of [null, [], {}, { type: 'delete', reason: 'x', payload: {} },
    { type: 'create_agent', reason: '', payload: newAgent },
    { type: 'create_agent', reason: 'x', payload: { ...newAgent, id: 'Bad Id' } },
    { type: 'create_agent', reason: 'x', payload: { ...newAgent, name: '' } },
    { type: 'create_agent', reason: 'x', payload: { ...newAgent, instructions: 'a'.repeat(8001) } },
    { type: 'enable_agent', reason: 'x', payload: { agentId: '../x' } },
    { type: 'enable_agent', reason: 'x' }]) assert.equal(validateProposal(bad).ok, false, JSON.stringify(bad));
});

test('checkChange: max 12, duplicate, core, state', () => {
  assert.equal(clampMaxAgents(null), 12);
  assert.equal(clampMaxAgents({ maxAgents: 3 }), 7);
  assert.equal(clampMaxAgents({ maxAgents: 99 }), 12);
  assert.equal(checkChange('create_agent', newAgent, seven(), null).change.data.core, false);
  const twelve = seven().concat(['a1', 'a2', 'a3', 'a4', 'a5'].map((i) => worker(i)));
  assert.equal(twelve.length, 12);
  assert.equal(checkChange('create_agent', newAgent, twelve, null).error, 'max_agents');
  assert.equal(checkChange('create_agent', newAgent, seven(), { maxAgents: 7 }).error, 'max_agents');
  assert.equal(checkChange('create_agent', { ...newAgent, id: 'backend' }, seven(), null).error, 'agent_exists');
  assert.equal(checkChange('disable_agent', { agentId: 'manager' }, seven(), null).error, 'core_agent');
  assert.equal(checkChange('disable_agent', { agentId: 'build_deploy' }, seven(), null).error, 'already_in_state');
  assert.equal(checkChange('disable_agent', { agentId: 'nope' }, seven(), null).error, 'agent_missing');
  assert.deepEqual(checkChange('disable_agent', { agentId: 'backend' }, seven(), null).change, { kind: 'set_enabled', id: 'backend', enabled: false });
  assert.deepEqual(checkChange('enable_agent', { agentId: 'build_deploy' }, seven(), null).change, { kind: 'set_enabled', id: 'build_deploy', enabled: true });
  assert.equal(checkChange('enable_agent', { agentId: 'backend' }, seven(), null).error, 'already_in_state');
});

test('makePlan: reject me koi change nahi, approve me log', () => {
  const ap = { status: 'pending', type: 'create_agent', reason: 'Testing', payload: newAgent, requestedBy: 'manager', title: 'Naya agent: Tester' };
  const rej = makePlan(ap, seven(), null, 'reject');
  assert.equal(rej.status, 'rejected');
  assert.equal(rej.change, null);
  const ok = makePlan(ap, seven(), null, 'approve');
  assert.equal(ok.status, 'approved');
  assert.equal(ok.log.detail, 'Testing');
  assert.equal(ok.log.targetId, 'tester');
  assert.equal(ok.log.requestedBy, 'manager');
  assert.equal(ok.log.approvalTitle, 'Naya agent: Tester');
  assert.equal(rej.log.requestedBy, 'manager');
  assert.equal(makePlan({ ...ap, requestedBy: 5, title: undefined }, seven(), null, 'reject').log.requestedBy, '');
  assert.equal(makePlan({ ...ap, requestedBy: 'm'.repeat(300) }, seven(), null, 'reject').log.requestedBy.length, 100);
  assert.equal(makePlan({ ...ap, status: 'approved' }, seven(), null, 'approve').error, 'not_pending');
});

async function start(initialAgents = seven(), settings = null) {
  const state = { agents: initialAgents.map((a) => ({ ...a })), approvals: {}, logs: [], n: 0, settings };
  const store = {
    async getSettings() { return state.settings; },
    async getAgent(id) { return state.agents.find((a) => a.id === id) || null; },
    async listAgents() { return state.agents.map((a) => ({ ...a })); },
    async createApproval(d) { const id = 'ap' + (++state.n); state.approvals[id] = { ...d }; return id; },
    async decideApproval({ approvalId, decision, makePlan: mp }) {
      const ap = state.approvals[approvalId];
      if (!ap) return { error: 'approval_missing' };
      const plan = mp(ap, state.agents, state.settings, decision);
      if (plan.error) return { error: plan.error };
      if (plan.change && plan.change.kind === 'create') state.agents.push({ id: plan.change.id, ...plan.change.data });
      else if (plan.change && plan.change.kind === 'set_terminal') { const ag = state.agents.find((a) => a.id === plan.change.id); if (plan.change.terminal === null) delete ag.terminal; else ag.terminal = plan.change.terminal; }
      else if (plan.change) state.agents.find((a) => a.id === plan.change.id).enabled = plan.change.enabled;
      ap.status = plan.status;
      state.logs.push(plan.log);
      return { status: plan.status };
    }
  };
  const handle = createApp({
    config: { ownerUid: OWNER, allowedOrigin: 'https://hub.example.com' },
    verifyToken: async (t) => { if (t === 'good') return { uid: OWNER }; if (t === 'other') return { uid: 'x' }; throw new Error('bad'); },
    store, provider: null, limiter: createLimiter({ max: 100 })
  });
  const server = http.createServer(handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (path, body, token = 'good') => {
    const headers = { 'content-type': 'application/json' };
    if (token) headers.authorization = 'Bearer ' + token;
    const res = await fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  return { state, call, close: () => new Promise((r) => server.close(r)) };
}

test('proposal: sirf owner, approval pending banta hai, agent abhi nahi badalta', async () => {
  const s = await start();
  assert.equal((await s.call('/proposals', {}, null)).status, 401);
  assert.equal((await s.call('/proposals', { type: 'create_agent', reason: 'x', payload: newAgent }, 'other')).status, 403);
  assert.equal((await s.call('/proposals', { type: 'bogus' })).json.code, 'bad_proposal');
  const r = await s.call('/proposals', { type: 'create_agent', reason: 'Testing chahiye', payload: newAgent });
  assert.equal(r.status, 200);
  const ap = s.state.approvals[r.json.approvalId];
  assert.equal(ap.status, 'pending');
  assert.equal(ap.requestedBy, 'manager');
  assert.equal(ap.type, 'create_agent');
  assert.equal(s.state.agents.length, 7);
  await s.close();
});

test('approve ke baad hi agent banta hai, log likhta hai, dobara approve nahi', async () => {
  const s = await start();
  const { json } = await s.call('/proposals', { type: 'create_agent', reason: 'Testing chahiye', payload: newAgent });
  const d = await s.call('/approvals/decide', { approvalId: json.approvalId, decision: 'approve' });
  assert.deepEqual(d.json, { ok: true, status: 'approved' });
  assert.equal(s.state.agents.length, 8);
  assert.equal(s.state.agents.at(-1).createdBy, 'manager_proposal');
  assert.equal(s.state.agents.at(-1).core, false);
  assert.equal(s.state.logs.length, 1);
  assert.equal((await s.call('/approvals/decide', { approvalId: json.approvalId, decision: 'approve' })).json.code, 'not_pending');
  assert.equal(s.state.agents.length, 8);
  await s.close();
});

test('reject par kuch nahi badalta; galat input aur non-owner', async () => {
  const s = await start();
  const { json } = await s.call('/proposals', { type: 'disable_agent', reason: 'Zarurat nahi', payload: { agentId: 'backend' } });
  assert.equal((await s.call('/approvals/decide', { approvalId: json.approvalId, decision: 'approve' }, 'other')).status, 403);
  assert.equal((await s.call('/approvals/decide', { approvalId: json.approvalId, decision: 'maybe' })).json.code, 'bad_request');
  assert.equal((await s.call('/approvals/decide', { approvalId: 'nahi', decision: 'approve' })).json.code, 'approval_missing');
  const r = await s.call('/approvals/decide', { approvalId: json.approvalId, decision: 'reject' });
  assert.equal(r.json.status, 'rejected');
  assert.equal(s.state.agents.find((a) => a.id === 'backend').enabled, true);
  await s.close();
});

test('max 12: proposal aur approve dono jagah check', async () => {
  const eleven = seven().concat(['a1', 'a2', 'a3', 'a4'].map((i) => worker(i)));
  const s = await start(eleven);
  const p1 = await s.call('/proposals', { type: 'create_agent', reason: 'Ek', payload: newAgent });
  const p2 = await s.call('/proposals', { type: 'create_agent', reason: 'Do', payload: { ...newAgent, id: 'tester2' } });
  assert.equal(p1.status, 200);
  assert.equal(p2.status, 200);
  assert.equal((await s.call('/approvals/decide', { approvalId: p1.json.approvalId, decision: 'approve' })).status, 200);
  assert.equal(s.state.agents.length, 12);
  const blocked = await s.call('/approvals/decide', { approvalId: p2.json.approvalId, decision: 'approve' });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.json.code, 'max_agents');
  assert.equal(s.state.agents.length, 12);
  assert.equal(s.state.approvals[p2.json.approvalId].status, 'pending');
  assert.equal((await s.call('/proposals', { type: 'create_agent', reason: 'Teen', payload: { ...newAgent, id: 'tester3' } })).json.code, 'max_agents');
  await s.close();
});

test('core agent OFF ka proposal hi nahi banta; OFF aur ON approve par chalte hain', async () => {
  const s = await start();
  assert.equal((await s.call('/proposals', { type: 'disable_agent', reason: 'x', payload: { agentId: 'manager' } })).json.code, 'core_agent');
  const off = await s.call('/proposals', { type: 'disable_agent', reason: 'Zarurat nahi', payload: { agentId: 'backend' } });
  await s.call('/approvals/decide', { approvalId: off.json.approvalId, decision: 'approve' });
  assert.equal(s.state.agents.find((a) => a.id === 'backend').enabled, false);
  const on = await s.call('/proposals', { type: 'enable_agent', reason: 'Wapas chahiye', payload: { agentId: 'backend' } });
  await s.call('/approvals/decide', { approvalId: on.json.approvalId, decision: 'approve' });
  assert.equal(s.state.agents.find((a) => a.id === 'backend').enabled, true);
  assert.equal(s.state.logs.length, 2);
  await s.close();
});

const NOW = Date.UTC(2026, 11, 6, 6, 0, 0);
const leased = (id, until) => ({ ...worker(id), terminal: { until } });

test('terminal proposal: validate, title, hours', () => {
  const g = validateProposal({ type: 'grant_terminal', reason: 'Gradle build chahiye', payload: { agentId: 'build_deploy' } });
  assert.equal(g.ok, true);
  assert.deepEqual(g.payload, { agentId: 'build_deploy', hours: 24 });
  assert.equal(g.title, 'Terminal do: build_deploy (24 ghante)');
  assert.equal(validateProposal({ type: 'grant_terminal', reason: 'x', payload: { agentId: 'a1', hours: 72 } }).payload.hours, 72);
  for (const hours of [0, 73, 1.5, 'abc']) assert.equal(validateProposal({ type: 'grant_terminal', reason: 'x', payload: { agentId: 'a1', hours } }).ok, false, String(hours));
  assert.equal(validateProposal({ type: 'revoke_terminal', reason: 'Kaam khatam', payload: { agentId: 'backend' } }).title, 'Terminal wapas lo: backend');
  assert.equal(validateProposal({ type: 'grant_terminal', reason: 'x', payload: { agentId: '../x' } }).ok, false);
});

test('checkChange grant_terminal: lease banti hai, max 2, off, already, OFF agent', () => {
  const ag = seven();
  const ok = checkChange('grant_terminal', { agentId: 'backend', hours: 12 }, ag, null, NOW);
  assert.equal(ok.change.kind, 'set_terminal');
  assert.equal(ok.change.id, 'backend');
  assert.equal(ok.change.terminal.until, NOW + 12 * 3600000);
  assert.equal(ok.change.terminal.hours, 12);
  assert.equal(checkChange('grant_terminal', { agentId: 'backend' }, ag, null, NOW).change.terminal.hours, 24);
  const two = ag.map((a) => (a.id === 'build_deploy' || a.id === 'app_builder' ? { ...a, enabled: true, terminal: { until: NOW + 1000 } } : a));
  assert.equal(checkChange('grant_terminal', { agentId: 'backend' }, two, null, NOW).error, 'terminal_max');
  assert.equal(checkChange('grant_terminal', { agentId: 'app_builder' }, two, null, NOW).error, 'already_leased');
  const expired = two.map((a) => (a.id === 'app_builder' ? { ...a, terminal: { until: NOW - 1 } } : a));
  assert.equal(checkChange('grant_terminal', { agentId: 'backend' }, expired, null, NOW).change.id, 'backend');
  assert.equal(checkChange('grant_terminal', { agentId: 'backend' }, two, { terminalMax: 3 }, NOW).error, 'terminal_max');
  assert.equal(checkChange('grant_terminal', { agentId: 'backend' }, ag, { terminalMax: 0 }, NOW).error, 'terminal_off');
  assert.equal(checkChange('grant_terminal', { agentId: 'backend' }, ag, { terminalOff: true }, NOW).error, 'terminal_off');
  assert.equal(checkChange('grant_terminal', { agentId: 'build_deploy' }, ag, null, NOW).error, 'agent_off');
  assert.equal(checkChange('grant_terminal', { agentId: 'nope' }, ag, null, NOW).error, 'agent_missing');
  assert.equal(checkChange('grant_terminal', { agentId: 'backend', hours: 100 }, ag, null, NOW).error, 'bad_proposal');
  assert.equal(checkChange('grant_terminal', { agentId: 'backend' }, [leased('backend', NOW + 1), leased('x', NOW + 1)], { terminalMax: 1 }, NOW).error, 'already_leased');
});

test('checkChange revoke_terminal', () => {
  const ag = [leased('backend', NOW + 1000), worker('checker')];
  assert.deepEqual(checkChange('revoke_terminal', { agentId: 'backend' }, ag, null, NOW).change, { kind: 'set_terminal', id: 'backend', terminal: null });
  assert.equal(checkChange('revoke_terminal', { agentId: 'checker' }, ag, null, NOW).error, 'no_lease');
  assert.equal(checkChange('revoke_terminal', { agentId: 'zzz' }, ag, null, NOW).error, 'agent_missing');
});

test('makePlan terminal: approve me lease + approvalId + log, reject me change nahi, kill-switch approve ko rokta hai', () => {
  const ap = { status: 'pending', type: 'grant_terminal', title: 'Terminal do: backend (24 ghante)', reason: 'Build', payload: { agentId: 'backend', hours: 24 }, requestedBy: 'manager' };
  const ok = makePlan(ap, seven(), null, 'approve', NOW, 'ap7');
  assert.equal(ok.status, 'approved');
  assert.equal(ok.change.terminal.approvalId, 'ap7');
  assert.equal(ok.change.terminal.until, NOW + 86400000);
  assert.equal(ok.log.action, 'approval_approved:grant_terminal');
  assert.equal(ok.log.targetId, 'backend');
  const rej = makePlan(ap, seven(), null, 'reject', NOW, 'ap7');
  assert.equal(rej.status, 'rejected');
  assert.equal(rej.change, null);
  assert.equal(makePlan(ap, seven(), { terminalOff: true }, 'approve', NOW, 'ap7').error, 'terminal_off');
  assert.equal(makePlan(ap, seven(), { terminalOff: true }, 'reject', NOW, 'ap7').status, 'rejected');
});

test('proposalMeta: grant high risk, revoke low, purane jaise', () => {
  assert.equal(proposalMeta('grant_terminal').risk, 'high');
  assert.equal(proposalMeta('revoke_terminal').risk, 'low');
  assert.deepEqual(proposalMeta('create_agent'), { risk: 'medium', rollback: 'Agent ko OFF kar do (delete nahi hota).' });
  assert.deepEqual(proposalMeta('disable_agent'), { risk: 'medium', rollback: 'Agent ko wapas ON/OFF kar do.' });
});

test('/proposals route: grant_terminal approval banti hai (risk high), 3rd lease par mana', async () => {
  const s = await start([...seven().map((a) => (a.id === 'build_deploy' ? { ...a, enabled: true } : a))]);
  const r = await s.call('/proposals', { type: 'grant_terminal', reason: 'Build chahiye', payload: { agentId: 'build_deploy', hours: 6 } });
  assert.equal(r.status, 200);
  const ap = s.state.approvals[r.json.approvalId];
  assert.equal(ap.risk, 'high');
  assert.equal(ap.type, 'grant_terminal');
  assert.deepEqual(ap.payload, { agentId: 'build_deploy', hours: 6 });
  const d = await s.call('/approvals/decide', { approvalId: r.json.approvalId, decision: 'approve' });
  assert.equal(d.status, 200);
  assert.equal((await s.call('/proposals', { type: 'grant_terminal', reason: 'x', payload: { agentId: 'build_deploy' } })).json.code, 'already_leased');
  await s.close();
});
