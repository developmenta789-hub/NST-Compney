export const AGENT_TYPES = ['create_agent', 'disable_agent', 'enable_agent'];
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
  const verb = b.type === 'disable_agent' ? 'OFF karo: ' : 'ON karo: ';
  return { ok: true, type: b.type, reason: b.reason.trim(), title: (verb + p.agentId).slice(0, PLIMITS.title), payload: { agentId: p.agentId } };
}

export function checkChange(type, payload, agents, settings) {
  const byId = new Map(agents.map((a) => [a.id, a]));
  if (type === 'create_agent') {
    if (byId.has(payload.id)) return { error: 'agent_exists' };
    if (agents.length >= clampMaxAgents(settings)) return { error: 'max_agents' };
    return { change: { kind: 'create', id: payload.id, data: { name: payload.name, description: payload.description || '', instructions: payload.instructions, enabled: true, core: false, createdBy: 'manager_proposal' } } };
  }
  const a = byId.get(payload.agentId);
  if (!a) return { error: 'agent_missing' };
  if (type === 'disable_agent') {
    if (a.core === true) return { error: 'core_agent' };
    if (a.enabled !== true) return { error: 'already_in_state' };
    return { change: { kind: 'set_enabled', id: a.id, enabled: false } };
  }
  if (a.enabled === true) return { error: 'already_in_state' };
  return { change: { kind: 'set_enabled', id: a.id, enabled: true } };
}

export function makePlan(approval, agents, settings, decision) {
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
  const r = checkChange(approval.type, approval.payload || {}, agents, settings);
  if (r.error) return { error: r.error };
  return { status: 'approved', change: r.change, log: log('approval_approved:' + approval.type, target, approval.reason) };
}
