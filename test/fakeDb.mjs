const DEL = { del: true };
const SRV = { srv: true };

function check(v, path) {
  if (v === undefined) throw new Error('undefined value Firestore me nahi jata: ' + path);
  if (v && typeof v === 'object' && v !== DEL && v !== SRV && !(v._ms !== undefined)) {
    for (const k of Object.keys(v)) check(v[k], path + '.' + k);
  }
}

export function createFakeDb() {
  const data = new Map();
  let auto = 0;
  let clock = 1;
  const FieldValue = { delete: () => DEL, serverTimestamp: () => SRV };
  const Timestamp = { fromMillis: (ms) => ({ _ms: ms }) };

  function put(path, patch, mode) {
    check(patch, path);
    const cur = data.get(path);
    if (mode === 'update' && !cur) throw new Error('NOT_FOUND ' + path);
    const next = mode === 'set' ? {} : { ...cur };
    for (const k of Object.keys(patch)) {
      const v = patch[k];
      if (v === DEL) delete next[k];
      else if (v === SRV) next[k] = { _ms: clock++ };
      else next[k] = structuredClone(v);
    }
    data.set(path, next);
  }
  const snap = (path) => {
    const d = data.get(path);
    const revive = (o) => {
      const c = structuredClone(o);
      for (const k of Object.keys(c)) if (c[k] && typeof c[k] === 'object' && c[k]._ms !== undefined) { const ms = c[k]._ms; c[k] = { _ms: ms, toMillis: () => ms }; }
      return c;
    };
    return { exists: !!d, id: path.split('/').pop(), data: () => (d ? revive(d) : undefined) };
  };
  function docRef(path) {
    return {
      id: path.split('/').pop(), path,
      collection: (n) => colRef(path + '/' + n),
      async get() { return snap(path); }
    };
  }
  function colRef(path) {
    const children = () => [...data.keys()].filter((k) => k.startsWith(path + '/') && k.slice(path.length + 1).indexOf('/') === -1);
    return {
      doc: (id) => docRef(path + '/' + (id || 'auto' + (++auto))),
      orderBy(field, dir) {
        let lim = Infinity;
        const q = {
          limit(n) { lim = n; return q; },
          async get() {
            const docs = children().map((k) => ({ k, v: data.get(k) }))
              .sort((a, b) => (dir === 'desc' ? -1 : 1) * ((a.v[field]?._ms || 0) - (b.v[field]?._ms || 0)))
              .slice(0, lim).map((x) => snap(x.k));
            return { docs };
          }
        };
        return q;
      },
      where(field, op, val) {
        if (op !== '==') throw new Error('fakeDb: sirf == chalta hai');
        return { async get() { return { docs: children().filter((k) => data.get(k)[field] === val).map(snap) }; } };
      },
      async get() { return { docs: children().map(snap) }; },
      async add(v) { const r = this.doc(); put(r.path, v, 'set'); return r; }
    };
  }
  return {
    FieldValue, Timestamp,
    collection: (n) => colRef(n),
    async runTransaction(fn) {
      const writes = [];
      let wrote = false;
      const tx = {
        async get(ref) { if (wrote) throw new Error('read after write'); return snap(ref.path); },
        set(ref, v) { wrote = true; writes.push(() => put(ref.path, v, 'set')); },
        update(ref, v) { wrote = true; writes.push(() => put(ref.path, v, 'update')); }
      };
      const out = await fn(tx);
      writes.forEach((w) => w());
      return out;
    },
    seed(path, v) { put(path, v, 'set'); },
    peek(path) { const d = data.get(path); return d ? structuredClone(d) : undefined; },
    ids(coll) { return [...data.keys()].filter((k) => k.startsWith(coll + '/') && k.slice(coll.length + 1).indexOf('/') === -1).map((k) => k.slice(coll.length + 1)); }
  };
}
