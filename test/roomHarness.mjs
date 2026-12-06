import { createFakeDb } from './fakeDb.mjs';
import { createRoomStore } from '../src/roomStore.js';
import { roomTurn } from '../src/room.js';
import { ProviderError } from '../src/errors.js';

export const AGENTS = [
  { id: 'manager', name: 'Manager', enabled: true, core: true, description: 'Coordinator', instructions: 'MANAGER-RULES' },
  { id: 'app_builder', name: 'App Builder', enabled: true, description: 'App banata hai', instructions: 'BUILDER-RULES' },
  { id: 'backend', name: 'Backend', enabled: true, description: 'Server banata hai', instructions: 'BACKEND-RULES' },
  { id: 'checker', name: 'Checker', enabled: true, core: true, description: 'Jaanchta hai', instructions: 'CHECKER-RULES' },
  { id: 'researcher', name: 'Researcher', enabled: false, instructions: 'RESEARCH-RULES' }
];
const PREFIX = { 'MANAGER-RULES': 'manager', 'BUILDER-RULES': 'app_builder', 'BACKEND-RULES': 'backend', 'CHECKER-RULES': 'checker', 'RESEARCH-RULES': 'researcher' };

export function kindOf(user) {
  const t = user.split('TUMHARA KAAM:\n')[1] || '';
  if (t.includes('Agents ka kaam aa gaya')) return 'summary';
  if (t.includes('ne tumhare sawal ka jawab diya')) return 'answer';
  if (t.includes('ka sawal:')) return 'ask';
  if (t.includes('ne tumhe ye kaam diya')) return 'to';
  if (t.includes('Tumne Zenox se sawal poocha')) return 'owner_answer';
  if (t.includes('Zenox ne tumhara command Termux me chalaya')) return 'cmd_result';
  return 'owner';
}

export function makeHarness({ agents = AGENTS, settings = { pauseAll: false, maxAgents: 12 }, chat = {}, replies, withChat = true } = {}) {
  const fake = createFakeDb();
  const clock = { t: Date.UTC(2026, 11, 5, 6, 0, 0) };
  fake.seed('settings/app', settings);
  for (const a of agents) fake.seed('agents/' + a.id, a);
  if (withChat) fake.seed('chats/c1', { title: 'Test chat', createdAt: { _ms: 1 }, updatedAt: { _ms: 1 }, ...chat });
  const logs = [];
  const room = createRoomStore({ db: fake, FieldValue: fake.FieldValue, Timestamp: fake.Timestamp });
  const tasks = [];
  const approvals = [];
  const store = {
    ...room,
    async getSettings() { return fake.peek('settings/app') || null; },
    async listAgents() { return fake.ids('agents').map((id) => ({ id, ...fake.peek('agents/' + id) })); },
    async addLog(x) { logs.push(x); },
    async createTask(x) { tasks.push(x); },
    async createApproval(x) { approvals.push(x); return 'ap' + approvals.length; }
  };
  const calls = [];
  const provider = {
    async chat(args) {
      const agentId = PREFIX[args.system.split('\n')[0]];
      const user = args.messages[0].text;
      const ctx = { agentId, kind: kindOf(user), user, system: args.system, n: calls.length };
      calls.push(ctx);
      const r = await replies(ctx);
      if (r instanceof Error) throw r;
      return r;
    }
  };
  const now = () => { clock.t += 1000; return clock.t; };
  let seq = 0;
  const h = {
    fake, store, provider, calls, logs, tasks, approvals, clock,
    owner(text) {
      clock.t += 1000;
      const id = 'o' + (++seq);
      fake.seed('chats/c1/messages/' + id, { sender: 'owner', text, createdAt: { _ms: clock.t } });
      return id;
    },
    turn(body = {}, extra = {}) {
      return roomTurn({ store, provider, now, newId: () => 'id' + (++seq), ...extra }, { chatId: 'c1', action: 'turn', ...body });
    },
    async runAll(body = {}, cap = 30) {
      const outs = [];
      let b = body;
      for (let i = 0; i < cap; i++) {
        const o = await h.turn(b);
        outs.push(o);
        if (o.error || !o.next) break;
        b = {};
      }
      return outs;
    },
    run: () => fake.peek('chats/c1').run,
    chatDoc: () => fake.peek('chats/c1'),
    msgs() {
      return fake.ids('chats/c1/messages').map((id) => ({ id, ...fake.peek('chats/c1/messages/' + id) })).sort((a, b) => a.createdAt._ms - b.createdAt._ms);
    },
    setSettings(p) { fake.seed('settings/app', { ...fake.peek('settings/app'), ...p }); }
  };
  return h;
}
export { ProviderError };
