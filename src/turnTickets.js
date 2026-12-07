import { randomUUID } from 'node:crypto';

// T20: /room/turn ka lamba AI kaam background me. App ek chhota "ticket" leti hai aur poll karti hai,
// isliye ek HTTP call ko AI ke poore samay tak khula nahi rakhna padta (timeout ki wajah).
// Tickets server ki memory me hain: server dobara shuru ho to kho jate hain (app `ticket_lost` par chat dobara padhti hai).

export const RESULT_TTL_MS = 10 * 60 * 1000; // natija 10 min tak (dobara poll karne par wahi milta hai)
export const STALE_MS = 4 * 60 * 1000;       // itni der se atka ticket = AI ne jawab hi nahi diya
export const MAX_TICKETS = 200;

export function createTickets({ now = Date.now, newId = randomUUID, ttlMs = RESULT_TTL_MS, staleMs = STALE_MS, max = MAX_TICKETS } = {}) {
  const map = new Map(); // id -> { id, chatId, startedAt, status: 'running' | 'done', result?, finishedAt? }

  function sweep() {
    const t = now();
    for (const [id, tk] of map) {
      if (tk.status === 'done' && t - tk.finishedAt > ttlMs) map.delete(id);
    }
    if (map.size > max) {
      const done = [...map.values()].filter((x) => x.status === 'done').sort((a, b) => a.finishedAt - b.finishedAt);
      for (const tk of done) {
        if (map.size <= max) break;
        map.delete(tk.id);
      }
    }
  }

  // Is chat ka chalta hua ticket (agar hai)
  function pendingFor(chatId) {
    for (const tk of map.values()) {
      if (tk.chatId === chatId && tk.status === 'running' && now() - tk.startedAt <= staleMs) return tk;
    }
    return null;
  }

  // runner() ko background me chalata hai. Chat ka ticket pehle se chal raha ho to wahi lautata hai (naya kaam shuru nahi).
  // runner ko { status, body } lautana hai; throw kare to `fallback` ({status, body}) natija ban jata hai.
  function start(chatId, runner, fallback) {
    sweep();
    const existing = pendingFor(chatId);
    if (existing) return { ticket: existing.id, resumed: true };
    const tk = { id: newId(), chatId, startedAt: now(), status: 'running' };
    map.set(tk.id, tk);
    Promise.resolve()
      .then(runner)
      .then((r) => ({ status: r.status, body: r.body }), () => fallback)
      .then((r) => {
        if (tk.status === 'done') return; // stale ho kar band ho chuka: der se aaya jawab natija nahi badalta
        tk.result = r;
        tk.status = 'done';
        tk.finishedAt = now();
      });
    return { ticket: tk.id, resumed: false };
  }

  // null = ticket nahi mila (ya kisi aur chat ka). Warna { done:false, elapsedMs } ya { done:true, result }.
  function get(id, chatId, staleResult) {
    sweep();
    const tk = map.get(id);
    if (!tk || tk.chatId !== chatId) return null;
    if (tk.status === 'done') return { done: true, result: tk.result };
    const elapsedMs = now() - tk.startedAt;
    if (elapsedMs > staleMs) {
      // AI ka jawab hi nahi aaya: ticket band karo, app ko time-out do (aakhir me aaya jawab discard)
      tk.result = staleResult;
      tk.status = 'done';
      tk.finishedAt = now();
      return { done: true, result: tk.result };
    }
    return { done: false, elapsedMs };
  }

  return { start, get, pendingFor, size: () => map.size };
}
