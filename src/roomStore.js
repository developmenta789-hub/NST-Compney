import { newJobDoc, checkResult, prepareOutput, jobResultText } from './terminalJobs.js';

const KINDS_DONE = ['done', 'stopped'];

function msgDoc(m, runId, ts, ms, jobId) {
  const d = { sender: m.sender, from: m.from, kind: m.kind, text: m.text, runId, createdAt: ts(ms) };
  if (m.sender === 'agent' && typeof m.from === 'string') d.agentId = m.from;
  if (Array.isArray(m.to) && m.to.length) d.to = m.to;
  if (typeof m.speak === 'string' && m.speak !== '') d.speak = m.speak;
  if (typeof m.cmdColor === 'string' && m.cmdColor !== '') { d.cmdColor = m.cmdColor; d.cmdNote = typeof m.cmdNote === 'string' ? m.cmdNote : ''; d.cmdLong = m.cmdLong === true; }
  if (typeof m.fileContent === 'string' && m.fileContent !== '' && typeof m.filePath === 'string') { d.filePath = m.filePath; d.fileContent = m.fileContent; }
  if (typeof jobId === 'string' && jobId !== '') d.cmdJobId = jobId;
  return d;
}

export function createRoomStore({ db, FieldValue, Timestamp }) {
  const chatRef = (id) => db.collection('chats').doc(id);
  const ts = (ms) => Timestamp.fromMillis(ms);

  return {
    async listMessages(chatId, limit) {
      const snap = await chatRef(chatId).collection('messages').orderBy('createdAt', 'desc').limit(limit).get();
      return snap.docs.map((d) => {
        const x = d.data();
        return { id: d.id, ...x, createdMs: x.createdAt && typeof x.createdAt.toMillis === 'function' ? x.createdAt.toMillis() : 0 };
      }).reverse();
    },

    async lockRun(chatId, { token, ttlMs, now }) {
      return db.runTransaction(async (tx) => {
        const ref = chatRef(chatId);
        const snap = await tx.get(ref);
        if (!snap.exists) return { ok: false, error: 'chat_missing' };
        const chat = snap.data();
        const lock = chat.runLock;
        if (lock && typeof lock.until === 'number' && lock.until > now) return { ok: false, error: 'turn_busy' };
        tx.update(ref, { runLock: { token, until: now + ttlMs } });
        return { ok: true, chat: { id: snap.id, ...chat } };
      });
    },

    async releaseLock(chatId, token) {
      await db.runTransaction(async (tx) => {
        const ref = chatRef(chatId);
        const snap = await tx.get(ref);
        if (!snap.exists) return;
        const lock = snap.data().runLock;
        if (lock && lock.token === token) tx.update(ref, { runLock: FieldValue.delete() });
      });
    },

    async saveTurn(chatId, { token, expectSeq, run, board, boardChanged, messages, createdMs, lastSpeaker, markJob }) {
      return db.runTransaction(async (tx) => {
        const ref = chatRef(chatId);
        const snap = await tx.get(ref);
        if (!snap.exists) return { ok: false, error: 'chat_missing' };
        const jsnap = markJob ? await tx.get(db.collection('terminalJobs').doc(markJob)) : null;
        const chat = snap.data();
        const mine = !!chat.runLock && chat.runLock.token === token;
        const curSeq = chat.run && typeof chat.run.seq === 'number' ? chat.run.seq : 0;
        if (curSeq !== expectSeq) {
          if (mine) tx.update(ref, { runLock: FieldValue.delete() });
          return { ok: false, error: 'run_changed' };
        }
        if (!mine) return { ok: false, error: 'turn_busy' };
        if (markJob && (!jsnap.exists || jsnap.data().forwarded === true || jsnap.data().chatId !== chatId)) {
          tx.update(ref, { runLock: FieldValue.delete() });
          return { ok: false, error: 'job_state' };
        }
        const ids = [];
        const jobIds = [];
        messages.forEach((m, i) => {
          const mref = ref.collection('messages').doc();
          ids.push(mref.id);
          let jobId = null;
          if (m.job && typeof m.job === 'object') {
            const jref = db.collection('terminalJobs').doc();
            jobId = jref.id;
            tx.set(jref, { ...newJobDoc({ ...m.job, chatId, messageId: mref.id, runId: run.id, now: createdMs + i }), createdAt: ts(createdMs + i) });
          }
          jobIds.push(jobId);
          tx.set(mref, msgDoc(m, run.id, ts, createdMs + i, jobId));
        });
        if (markJob) tx.update(db.collection('terminalJobs').doc(markJob), { forwarded: true, forwardedMs: createdMs });
        const upd = { run: { ...run, seq: curSeq + 1 }, updatedAt: FieldValue.serverTimestamp(), runLock: FieldValue.delete() };
        if (boardChanged) { upd.board = board; upd.boardUpdatedAt = FieldValue.serverTimestamp(); }
        if (typeof lastSpeaker === 'string' && lastSpeaker !== '') upd.lastSpeaker = lastSpeaker;
        tx.update(ref, upd);
        return { ok: true, ids, jobIds };
      });
    },

    async stopRun(chatId, { message, createdMs }) {
      return db.runTransaction(async (tx) => {
        const ref = chatRef(chatId);
        const snap = await tx.get(ref);
        if (!snap.exists) return { ok: false, error: 'chat_missing' };
        const run = snap.data().run;
        if (!run || typeof run !== 'object' || KINDS_DONE.includes(run.status)) return { ok: true, changed: false, run: run || null };
        const next = { ...run, status: 'stopped', seq: (typeof run.seq === 'number' ? run.seq : 0) + 1, updatedAt: createdMs };
        tx.set(ref.collection('messages').doc(), msgDoc(message, run.id, ts, createdMs));
        tx.update(ref, { run: next, updatedAt: FieldValue.serverTimestamp(), runLock: FieldValue.delete() });
        return { ok: true, changed: true, run: next };
      });
    },

    async bumpAiCalls(day) {
      return db.runTransaction(async (tx) => {
        const ref = db.collection('settings').doc('app');
        const snap = await tx.get(ref);
        const data = snap.exists ? snap.data() : null;
        const used = (data && data.aiCallsDay === day && Number.isFinite(data.aiCallsToday) ? data.aiCallsToday : 0) + 1;
        if (snap.exists) tx.update(ref, { aiCallsDay: day, aiCallsToday: used });
        else tx.set(ref, { pauseAll: false, maxAgents: 12, aiCallsDay: day, aiCallsToday: used });
        return used;
      });
    },

    async getProject(id) {
      if (typeof id !== 'string' || id === '') return null;
      const d = await db.collection('projects').doc(id).get();
      return d.exists ? { id: d.id, ...d.data() } : null;
    },

    async getJob(jobId) {
      const d = await db.collection('terminalJobs').doc(jobId).get();
      return d.exists ? { id: d.id, ...d.data() } : null;
    },

    async listRunningJobs() {
      const snap = await db.collection('terminalJobs').where('status', '==', 'running').get();
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    },

    // Zenox ne Chalao dabaya: job, agent aur settings ek transaction me padhke decide() se jaanchte hain.
    async startJob(jobId, decide) {
      return db.runTransaction(async (tx) => {
        const jref = db.collection('terminalJobs').doc(jobId);
        const js = await tx.get(jref);
        if (!js.exists) return { error: 'job_missing' };
        const job = { id: js.id, ...js.data() };
        const as = await tx.get(db.collection('agents').doc(job.agentId));
        const ss = await tx.get(db.collection('settings').doc('app'));
        const out = decide(job, as.exists ? { id: as.id, ...as.data() } : null, ss.exists ? ss.data() : null);
        if (out.patch) tx.update(jref, out.patch);
        if (out.error) return { error: out.error, ...(out.extra ? { extra: out.extra } : {}) };
        return { ok: true, job: { ...job, ...out.patch }, run: out.run };
      });
    },

    // Termux ka natija: job band, chat me `cmdresult` message. Secret yahin hatte hain (redact + clip).
    async finishJob(jobId, { outcome, exitCode, stdout, stderr, now }) {
      return db.runTransaction(async (tx) => {
        const jref = db.collection('terminalJobs').doc(jobId);
        const js = await tx.get(jref);
        if (!js.exists) return { error: 'job_missing' };
        const job = { id: js.id, ...js.data() };
        const chk = checkResult({ job, outcome, exitCode, now });
        if (chk.error) return { error: chk.error };
        const cref = chatRef(job.chatId);
        const cs = await tx.get(cref);
        const o = outcome === 'denied' ? { stdout: '', stderr: '', cut: false } : prepareOutput(stdout, stderr);
        const patch = { status: chk.status, finishedMs: now, exitCode: chk.exitCode, stdout: o.stdout, stderr: o.stderr, outputCut: o.cut };
        const text = jobResultText({ ...job, ...patch });
        tx.update(jref, patch);
        let messageId = null;
        if (cs.exists) {
          const mref = cref.collection('messages').doc();
          messageId = mref.id;
          tx.set(mref, msgDoc({ sender: 'system', from: job.agentId, kind: 'cmdresult', to: [job.agentId], text }, job.runId || '', ts, now, jobId));
          tx.update(cref, { updatedAt: FieldValue.serverTimestamp() });
        }
        return { ok: true, job: { ...job, ...patch }, messageId, text };
      });
    },

    async createTask(data) {
      await db.collection('tasks').add({ ...data, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    }
  };
}
