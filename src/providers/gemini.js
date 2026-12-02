import { ProviderError } from '../errors.js';
import { callJson } from './shared.js';

export function createGemini({ apiKey, model, fetchImpl = fetch, timeoutMs = 25000 }) {
  const name = String(model).replace(/^models\//, '');
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(name) + ':generateContent';
  return {
    name: 'gemini',
    async chat({ system, messages }) {
      const body = {
        contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.text }] }))
      };
      if (system) body.systemInstruction = { parts: [{ text: system }] };
      const data = await callJson(fetchImpl, url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(body)
      }, timeoutMs);
      const cand = data && Array.isArray(data.candidates) ? data.candidates[0] : null;
      const parts = cand && cand.content && Array.isArray(cand.content.parts) ? cand.content.parts : [];
      const text = parts.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('').trim();
      if (text) return text;
      const blocked = (data && data.promptFeedback && data.promptFeedback.blockReason) ||
        (cand && ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'RECITATION'].includes(cand.finishReason));
      throw new ProviderError(blocked ? 'ai_blocked' : 'empty_reply');
    }
  };
}
