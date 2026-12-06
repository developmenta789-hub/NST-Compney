import { LEASE_MAX_HOURS, cleanHours, leaseActive, activeLeases, leaseFor, terminalMax, terminalOff } from './terminalPolicy.js';

export const AGENT_TYPES = ['create_agent', 'disable_agent', 'enable_agent', 'grant_terminal', 'revoke_terminal'];
export const PLIMITS = { name: 60, description: 300, instructions: 8000, reason: 2000, title: 200 };
const ID_RE = /^[a-z][a-z0-9_]{1,39}$/;

export function clampMaxAgents(settings) {
  const n = settings && Number.isInteger(settings.maxAgents) ? settings.maxAgents : 12;
  return Math.min(12, Math.max(7, n));
}

function str(v, min, max) {
  return typeof v === 'string' && v.trim().length >= min && v.length <= max;
}

export function validateProposal(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { ok: false };
  if (!AGENT_TYPES.includes(b.type)) return { ok: false };
  if (!str(b.reason, 1, PLIMITS.reason)) return { ok: false };
  const p = b.payload;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return { ok: false };
  if (b.type === 'create_agent') {
    if (typeof p.id !== 'string' || !ID_RE.test(p.id)) return { ok: false };
    if (!str(p.name, 1, PLIMITS.name) || !str(p.instructions, 1, PLIMITS.instructions)) return { ok: false };
    if (p.description !== undefined && !str(p.description, 0, PLIMITS.description)) return { ok: false };
    return {
      ok: true,
      type: b.type,
      reason: b.reason.trim(),
      title: ('Naya agent: ' + p.name.trim()).slice(0, PLIMITS.title),
      payload: { id: p.id, name: p.name.trim(), description: (p.description || '').trim(), instructions: p.instructions }
    };
  }
  if (typeof p.agentId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(p.agentId)) return { ok: false };
  if (b.type === 'grant_terminal') {
    const hours = cleanHours(p.hours);
    if (hours === null) return { ok: false };
    return { ok: true, type: b.type, reason: b.reason.trim(), title: ('Terminal do: ' + p.agentId + ' (' + hours + ' ghante)').slice(0, PLIMITS.title), payload: { agentId: p.agentId, hours } };
  }
  if (b.type === 'revoke_terminal') {
    return { ok: true, type: b.type, reason: b.reason.trim(), title: ('Terminal wapas lo: ' + p.agentId).slice(0, PLIMITS.title), payload: { agentId: p.agentId } };
  }
  const verb = b.type === 'disable_agent' ? 'OFF karo: ' : 'ON karo: ';
  return { ok: true, type: b.type, reason: b.reason.trim(), title: (verb + p.agentId).slice(0, PLIMITS.title), payload: { agentId: p.agentId } };
}

export function proposalMeta(type) {
  if (type === 'grant_terminal') return { risk: 'high', rollback: 'Approvals se ya Manager ke revoke_terminal se wapas lo. Lease ' + 'apne aap khatam ho jata hai (max ' + LEASE_MAX_HOURS + ' ghante).' };
  if (type === 'revoke_terminal') return { risk: 'low', rollback: 'Zarurat padi to dobara terminal de sakte ho.' };
  return { risk: 'medium', rollback: type === 'create_agent' ? 'Agent ko OFF kar do (delete nahi hota).' : 'Agent ko wapas ON/OFF kar do.' };
}

export function checkChange(type, payload, agents, settings, now = Date.now()) {
  const byId = new Map(agents.map((a) => [a.id, a]));
  if (type === 'create_agent') {
    if (byId.has(payload.id)) return { error: 'agent_exists' };
    if (agents.length >= clampMaxAgents(settings)) return { error: 'max_agents' };
    return { change: { kind: 'create', id: payload.id, data: { name: payload.name, description: payload.description || '', instructions: payload.instructions, enabled: true, core: false, createdBy: 'manager_proposal' } } };
  }
  const a = byId.get(payload.agentId);
  if (!a) return { error: 'agent_missing' };
  if (type === 'grant_terminal') {
    if (terminalOff(settings) || terminalMax(settings) === 0) return { error: 'terminal_off' };
    if (a.enabled !== true) return { error: 'agent_off' };
    if (leaseActive(a, now)) return { error: 'already_leased' };
    if (activeLeases(agents, now).length >= terminalMax(settings)) return { error: 'terminal_max' };
    const hours = cleanHours(payload.hours);
    if (hours === null) return { error: 'bad_proposal' };
    return { change: { kind: 'set_terminal', id: a.id, terminal: leaseFor(hours, now) } };
  }
  if (type === 'revoke_terminal') {
    if (!a.terminal || typeof a.terminal !== 'object') return { error: 'no_lease' };
    return { change: { kind: 'set_terminal', id: a.id, terminal: null } };
  }
  if (type === 'disable_agent') {
    if (a.core === true) return { error: 'core_agent' };
    if (a.enabled !== true) return { error: 'already_in_state' };
    return { change: { kind: 'set_enabled', id: a.id, enabled: false } };
  }
  if (a.enabled === true) return { error: 'already_in_state' };
  return { change: { kind: 'set_enabled', id: a.id, enabled: true } };
}

export function makePlan(approval, agents, settings, decision, now = Date.now(), approvalId = '') {
  if (!approval || approval.status !== 'pending') return { error: 'not_pending' };
  const log = (action, targetId, detail) => ({
    actor: 'owner',
    action,
    targetType: 'agent',
    targetId: targetId || '',
    detail: String(detail || '').slice(0, 2000),
    requestedBy: typeof approval.requestedBy === 'string' ? approval.requestedBy.slice(0, 100) : '',
    approvalTitle: typeof approval.title === 'string' ? approval.title.slice(0, 200) : ''
  });
  const target = approval.payload && (approval.payload.id || approval.payload.agentId);
  if (decision === 'reject') {
    return { status: 'rejected', change: null, log: log('approval_rejected:' + approval.type, target, approval.reason) };
  }
  const r = checkChange(approval.type, approval.payload || {}, agents, settings, now);
  if (r.error) return { error: r.error };
  if (r.change && r.change.kind === 'set_terminal' && r.change.terminal && typeof approvalId === 'string' && approvalId !== '') r.change.terminal.approvalId = approvalId;
  return { status: 'approved', change: r.change, log: log('approval_approved:' + approval.type, target, approval.reason) };
}
