export const LIMITS = { maxMessages: 30, maxText: 20000, maxTotal: 60000, maxAgentId: 100 };

export function validateChatBody(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { ok: false };
  if (typeof b.agentId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(b.agentId)) return { ok: false };
  if (!Array.isArray(b.messages) || b.messages.length === 0 || b.messages.length > LIMITS.maxMessages) return { ok: false };
  let total = 0;
  const messages = [];
  for (const m of b.messages) {
    if (!m || typeof m !== 'object') return { ok: false };
    if (m.sender !== 'owner' && m.sender !== 'agent') return { ok: false };
    if (typeof m.text !== 'string' || m.text.trim() === '' || m.text.length > LIMITS.maxText) return { ok: false };
    total += m.text.length;
    messages.push({ role: m.sender === 'owner' ? 'user' : 'assistant', text: m.text });
  }
  if (total > LIMITS.maxTotal) return { ok: false, tooLarge: true };
  if (messages[0].role !== 'user' || messages[messages.length - 1].role !== 'user') return { ok: false };
  return { ok: true, agentId: b.agentId, messages };
}
