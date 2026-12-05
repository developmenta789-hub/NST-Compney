export const COLLECTIONS = ['agents', 'projects', 'tasks', 'approvals', 'activityLogs', 'settings', 'chats'];
export const SUBCOLLECTIONS = { chats: ['messages'] };

export function toPlain(v) {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object' && typeof v.toDate === 'function') return v.toDate().toISOString();
  if (Array.isArray(v)) return v.map(toPlain);
  if (typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v)) out[k] = toPlain(v[k]);
    return out;
  }
  return v;
}

export function backupFileName(date) {
  const p = (n) => String(n).padStart(2, '0');
  return 'backup-' + date.getUTCFullYear() + p(date.getUTCMonth() + 1) + p(date.getUTCDate()) + '-' + p(date.getUTCHours()) + p(date.getUTCMinutes()) + p(date.getUTCSeconds()) + 'Z.json';
}

export async function runBackup({ store, now }) {
  const collections = {};
  const counts = {};
  for (const col of COLLECTIONS) {
    const docs = await store.list(col);
    collections[col] = [];
    counts[col] = docs.length;
    for (const d of docs) {
      const item = { id: d.id, data: toPlain(d.data) };
      for (const sub of SUBCOLLECTIONS[col] || []) {
        const subDocs = await store.listSub(col, d.id, sub);
        item[sub] = subDocs.map((s) => ({ id: s.id, data: toPlain(s.data) }));
        counts[col + '/' + sub] = (counts[col + '/' + sub] || 0) + subDocs.length;
      }
      collections[col].push(item);
    }
  }
  return { format: 1, createdAt: now.toISOString(), counts, collections };
}

export function checkBackup(b) {
  const errors = [];
  if (!b || typeof b !== 'object' || b.format !== 1) return ['Ye hamare backup file jaisi nahi hai (format 1 nahi mila)'];
  if (typeof b.createdAt !== 'string' || Number.isNaN(Date.parse(b.createdAt))) errors.push('createdAt galat hai');
  if (!b.collections || typeof b.collections !== 'object') return errors.concat(['collections nahi mili']);
  for (const col of COLLECTIONS) {
    const list = b.collections[col];
    if (!Array.isArray(list)) { errors.push(col + ' ki list nahi mili'); continue; }
    if (b.counts[col] !== list.length) errors.push(col + ': count (' + b.counts[col] + ') aur asli docs (' + list.length + ') alag hain');
    for (const sub of SUBCOLLECTIONS[col] || []) {
      const total = list.reduce((n, it) => n + (Array.isArray(it[sub]) ? it[sub].length : 0), 0);
      if ((b.counts[col + '/' + sub] || 0) !== total) errors.push(col + '/' + sub + ': count alag hai');
    }
  }
  if (b.collections.agents && b.collections.agents.length === 0) errors.push('agents khali hain, ye backup shayad adhura hai');
  return errors;
}
