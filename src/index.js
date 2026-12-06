import http from 'node:http';
import { readFileSync } from 'node:fs';
import { loadConfig, bootProblems } from './config.js';
import { buildProvider } from './providers/index.js';
import { createLimiter } from './ratelimit.js';
import { createApp } from './app.js';
import { createRoomStore } from './roomStore.js';

const config = loadConfig(process.env);
const problems = bootProblems(config);
if (problems.length) {
  console.error('Server start nahi hua:');
  problems.forEach((p) => console.error('- ' + p));
  process.exit(1);
}

let key;
try {
  key = JSON.parse(config.serviceAccountJson || readFileSync(config.serviceAccountPath, 'utf8'));
} catch (err) {
  console.error('Service account JSON padh nahi paaye. Value ya path check karo.');
  process.exit(1);
}

const { initializeApp, cert } = await import('firebase-admin/app');
const { getAuth } = await import('firebase-admin/auth');
const { getFirestore, FieldValue, Timestamp } = await import('firebase-admin/firestore');
initializeApp({ credential: cert(key), projectId: config.firebaseProjectId });
const db = getFirestore();

const store = {
  ...createRoomStore({ db, FieldValue, Timestamp }),
  async getSettings() {
    const d = await db.collection('settings').doc('app').get();
    return d.exists ? d.data() : null;
  },
  async getAgent(id) {
    const d = await db.collection('agents').doc(id).get();
    return d.exists ? { id: d.id, ...d.data() } : null;
  },
  async listAgents() {
    const snap = await db.collection('agents').get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },
  async addLog(data) {
    await db.collection('activityLogs').add({ ...data, createdAt: FieldValue.serverTimestamp() });
  },
  async createApproval(data) {
    const ref = await db.collection('approvals').add({ ...data, createdAt: FieldValue.serverTimestamp() });
    return ref.id;
  },
  async decideApproval({ approvalId, decision, makePlan }) {
    return db.runTransaction(async (tx) => {
      const aref = db.collection('approvals').doc(approvalId);
      const snap = await tx.get(aref);
      if (!snap.exists) return { error: 'approval_missing' };
      const approval = snap.data();
      const agentsSnap = await tx.get(db.collection('agents'));
      const settingsSnap = await tx.get(db.collection('settings').doc('app'));
      const agents = agentsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const plan = makePlan(approval, agents, settingsSnap.exists ? settingsSnap.data() : null, decision, Date.now(), approvalId);
      if (plan.error) return { error: plan.error };
      const now = FieldValue.serverTimestamp();
      if (plan.change && plan.change.kind === 'create') {
        tx.set(db.collection('agents').doc(plan.change.id), { ...plan.change.data, createdAt: now, updatedAt: now });
      } else if (plan.change && plan.change.kind === 'set_terminal') {
        tx.update(db.collection('agents').doc(plan.change.id), { terminal: plan.change.terminal === null ? FieldValue.delete() : plan.change.terminal, updatedAt: now });
      } else if (plan.change) {
        tx.update(db.collection('agents').doc(plan.change.id), { enabled: plan.change.enabled, updatedAt: now });
      }
      tx.update(aref, { status: plan.status, decidedAt: now });
      tx.set(db.collection('activityLogs').doc(), { ...plan.log, createdAt: now });
      return { status: plan.status };
    });
  }
};

const provider = buildProvider(config);
if (!provider) console.warn('AI setup baki hai: /chat "setup chahiye" error dega. AI_PROVIDER (gemini ya openrouter), AI_MODEL, AI_API_KEY set karo.');

const handle = createApp({
  config,
  verifyToken: (t) => getAuth().verifyIdToken(t),
  store,
  provider,
  limiter: createLimiter({ max: 10, windowMs: 60000 }),
  roomLimiter: createLimiter({ max: 20, windowMs: 60000 })
});

http.createServer(handle).listen(config.port, () => {
  console.log('Server chal raha hai, port ' + config.port);
});
