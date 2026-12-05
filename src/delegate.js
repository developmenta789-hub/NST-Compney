import { withStyle } from './style.js';

export const MAX_JOBS = 6;
const MAX_TASK = 1500;
const MAX_REPLY = 20000;
const MAX_FOR_SUMMARY = 2500;
const MARK = /^[ \t]*@@KAAM[ \t]+([A-Za-z0-9_-]{1,100})[ \t]*:[ \t]*(.+?)[ \t]*$/gm;
const ANY_MARK = /^[ \t]*@@KAAM.*(?:\r?\n|$)/gm;

const WORKER_RULES = [
  'MANAGER KA DIYA KAAM:',
  '- Manager ne tumhe Zenox ke liye ye kaam diya hai. Apne role ke andar kaam poora karo aur natija do (jo maanga hai: code, list, plan).',
  '- Shuru me 2 line ka saar likho. Bhoomika aur bekar baatein nahi.',
  '- Kaam tumhare role ka nahi ya zaroori jaankari kam hai, to ek line me batao kya chahiye.',
  '- Language simple Hinglish.'
].join('\n');

const SUMMARY_RULES = [
  'AGENTS KE JAWAB AAYE HAIN:',
  '- Tumne agents ko kaam diya tha. Zenox ko in sabka chhota saar do, maximum 5 lines: kisne kya kiya, kya adhura ya fail hua.',
  '- Naya @@KAAM mat likho. Agents ka poora jawab unki chat me save hai, use dobara mat likho.'
].join('\n');

function helperAgents(agents) {
  return (Array.isArray(agents) ? agents : []).filter((a) => a && a.id !== 'manager' && a.enabled === true && typeof a.id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(a.id) && typeof a.instructions === 'string' && a.instructions.trim() !== '');
}

function agentLabel(a) {
  const name = typeof a.name === 'string' && a.name.trim() !== '' ? a.name.trim() : a.id;
  const desc = typeof a.description === 'string' ? a.description.trim().replace(/\s+/g, ' ').slice(0, 120) : '';
  return '- ' + a.id + ' (' + name + ')' + (desc ? ': ' + desc : '');
}

export function delegationRules(agents) {
  const list = helperAgents(agents);
  if (list.length === 0) return '';
  return [
    'KAAM BAANTNA (sirf Manager ke liye):',
    '- Agar Zenox ka kaam baaki agents ka hai, to sirf utne agents ko kaam do jinka kaam sach me hai. Baaki ko mat bulao.',
    '- Har agent ke liye jawab ke bilkul aakhir me alag line likho, is format me: @@KAAM agent_id: us agent ko kya karna hai (1-3 line, saaf)',
    '- Ek message me zyada se zyada ' + MAX_JOBS + ' agents. Agar kaam sirf salah/sawal ka hai, koi @@KAAM mat likho.',
    '- Ye lines Zenox ko nahi dikhengi, server inhe padhkar agents ko bhejega.',
    'ON agents (sirf inhi ke id likho):',
    ...list.map(agentLabel)
  ].join('\n');
}

export function parseDelegations(text, agents) {
  const src = typeof text === 'string' ? text : '';
  const allowed = new Map(helperAgents(agents).map((a) => [a.id, a]));
  const jobs = [];
  const ignored = [];
  const seen = new Set();
  src.replace(MARK, (full, id, task) => {
    const a = allowed.get(id);
    if (!a) { ignored.push(id); return ''; }
    if (seen.has(id)) return '';
    if (jobs.length >= MAX_JOBS) { ignored.push(id); return ''; }
    seen.add(id);
    jobs.push({ agentId: id, agentName: typeof a.name === 'string' && a.name.trim() !== '' ? a.name.trim() : id, task: task.trim().slice(0, MAX_TASK) });
    return '';
  });
  const clean = src.replace(ANY_MARK, '').replace(/\n{3,}/g, '\n\n').trim();
  return { clean, jobs, ignored };
}

function errCode(err) {
  return !!err && typeof err.code === 'string' && (err.code.startsWith('ai_') || err.code === 'empty_reply') ? err.code : 'ai_error';
}

export function lastOwnerText(messages) {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === 'user') return messages[i].text;
  return '';
}

async function runJobs({ provider, jobs, agents, ownerText }) {
  const byId = new Map(agents.map((a) => [a.id, a]));
  return Promise.all(jobs.map(async (job) => {
    const a = byId.get(job.agentId);
    try {
      const reply = await provider.chat({
        system: a.instructions + '\n\n' + WORKER_RULES,
        messages: [{ role: 'user', text: 'Manager ka kaam:\n' + job.task + '\n\nZenox ka asli message:\n' + ownerText.slice(0, 3000) }]
      });
      return { agentId: job.agentId, agentName: job.agentName, task: job.task, ok: true, reply: String(reply).slice(0, MAX_REPLY) };
    } catch (err) {
      return { agentId: job.agentId, agentName: job.agentName, task: job.task, ok: false, code: errCode(err) };
    }
  }));
}

export function footer(results) {
  const done = results.filter((r) => r.ok).map((r) => r.agentName);
  const failed = results.filter((r) => !r.ok).map((r) => r.agentName + ' (' + r.code + ')');
  const lines = [];
  if (done.length) lines.push('Kaam diya: ' + done.join(', ') + '. Poora jawab in agents ki chat me save hai.');
  if (failed.length) lines.push('Fail hua: ' + failed.join(', ') + '. Baad me dobara kehna.');
  return lines.join('\n');
}

export async function chatWithDelegation({ provider, store, agent, messages, withLog }) {
  const agents = agent.id === 'manager' && typeof store.listAgents === 'function' ? await store.listAgents() : [];
  const rules = agent.id === 'manager' ? delegationRules(agents) : '';
  if (rules === '') {
    return { reply: await provider.chat({ system: withStyle(agent.instructions), messages }), delegations: [] };
  }
  const first = await provider.chat({ system: withStyle(agent.instructions) + '\n\n' + rules, messages });
  const { clean, jobs } = parseDelegations(first, agents);
  if (jobs.length === 0) {
    return { reply: clean !== '' ? clean : String(first).trim(), delegations: [] };
  }
  const results = await runJobs({ provider, jobs, agents, ownerText: lastOwnerText(messages) });
  if (typeof withLog === 'function') {
    try { await withLog(results); } catch (err) { /* log na likha jaye to chat na tute */ }
  }
  const foot = footer(results);
  const doneAny = results.some((r) => r.ok);
  let body = clean;
  if (doneAny) {
    const text = results.filter((r) => r.ok).map((r) => '### ' + r.agentName + '\n' + r.reply.slice(0, MAX_FOR_SUMMARY)).join('\n\n');
    try {
      const summary = await provider.chat({
        system: withStyle(agent.instructions) + '\n\n' + SUMMARY_RULES,
        messages: [...messages, { role: 'assistant', text: clean !== '' ? clean : 'Theek hai, kaam baant raha hoon.' }, { role: 'user', text: 'Agents ke jawab:\n' + text }]
      });
      const cleaned = parseDelegations(summary, []).clean;
      if (cleaned !== '') body = cleaned;
    } catch (err) {
      /* saar na bane to Manager ki pehli baat aur footer bhejenge */
    }
  }
  if (body === '') body = 'Kaam baant diya.';
  return { reply: (body + '\n\n' + foot).trim(), delegations: results };
}
