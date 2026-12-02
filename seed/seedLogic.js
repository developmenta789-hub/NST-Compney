export const MAX_AGENTS = 12;
export const LIMITS = { name: 60, description: 300, instructions: 8000 };
export const REQUIRED_CORE = ['manager', 'checker'];

export function validateAgents(list) {
  const errors = [];
  if (!Array.isArray(list) || list.length === 0) {
    return ['agents.json me agents ki list nahi mili'];
  }
  if (list.length > MAX_AGENTS) {
    errors.push('Agents ' + MAX_AGENTS + ' se zyada nahi ho sakte (mile: ' + list.length + ')');
  }
  const seen = new Set();
  list.forEach((a, i) => {
    const tag = 'agent #' + (i + 1) + (a && a.id ? ' (' + a.id + ')' : '');
    if (!a || typeof a !== 'object') {
      errors.push(tag + ': object nahi hai');
      return;
    }
    if (typeof a.id !== 'string' || !/^[a-z][a-z0-9_]{1,39}$/.test(a.id)) {
      errors.push(tag + ': id chhote letters/number/_ me honi chahiye');
    } else if (seen.has(a.id)) {
      errors.push(tag + ': id dobara aayi');
    } else {
      seen.add(a.id);
    }
    if (typeof a.name !== 'string' || a.name.length < 1 || a.name.length > LIMITS.name) {
      errors.push(tag + ': name 1 se ' + LIMITS.name + ' akshar ka hona chahiye');
    }
    if (typeof a.description !== 'string' || a.description.length > LIMITS.description) {
      errors.push(tag + ': description ' + LIMITS.description + ' akshar se chhoti honi chahiye');
    }
    if (typeof a.instructions !== 'string' || a.instructions.length < 1 || a.instructions.length > LIMITS.instructions) {
      errors.push(tag + ': instructions 1 se ' + LIMITS.instructions + ' akshar ki honi chahiye');
    }
    if (typeof a.enabled !== 'boolean') errors.push(tag + ': enabled true/false hona chahiye');
    if (typeof a.core !== 'boolean') errors.push(tag + ': core true/false hona chahiye');
  });
  REQUIRED_CORE.forEach((id) => {
    const a = list.find((x) => x && x.id === id);
    if (!a) errors.push(id + ' agent list me hona zaroori hai');
    else if (a.core !== true || a.enabled !== true) errors.push(id + ' core aur enabled dono true hona chahiye');
  });
  return errors;
}

export function agentDoc(a, serverTimestamp) {
  return {
    name: a.name,
    description: a.description,
    instructions: a.instructions,
    enabled: a.enabled,
    core: a.core,
    createdBy: 'seed',
    createdAt: serverTimestamp,
    updatedAt: serverTimestamp
  };
}

export async function runSeed({ agents, store, serverTimestamp, dryRun }) {
  const errors = validateAgents(agents);
  if (errors.length) return { ok: false, errors, created: [], skipped: [], settingsCreated: false };

  const created = [];
  const skipped = [];
  for (const a of agents) {
    const exists = await store.exists('agents', a.id);
    if (exists) {
      skipped.push(a.id);
      continue;
    }
    if (!dryRun) await store.create('agents', a.id, agentDoc(a, serverTimestamp));
    created.push(a.id);
  }

  let settingsCreated = false;
  if (!(await store.exists('settings', 'app'))) {
    if (!dryRun) await store.create('settings', 'app', { pauseAll: false, maxAgents: MAX_AGENTS });
    settingsCreated = true;
  }

  if (!dryRun && (created.length > 0 || settingsCreated)) {
    await store.add('activityLogs', {
      actor: 'seed',
      action: 'seed_agents',
      targetType: 'agents',
      targetId: 'all',
      detail: 'created: ' + (created.join(', ') || 'none') + '; skipped: ' + (skipped.join(', ') || 'none'),
      createdAt: serverTimestamp
    });
  }
  return { ok: true, errors: [], created, skipped, settingsCreated };
}
