import { ProviderError } from '../errors.js';
import { callJson } from './shared.js';

export function createOpenRouter({ apiKey, model, fetchImpl = fetch, timeoutMs = 25000 }) {
  const url = 'https://openrouter.ai/api/v1/chat/completions';
  return {
    name: 'openrouter',
    async chat({ system, messages }) {
      const list = [];
      if (system) list.push({ role: 'system', content: system });
      messages.forEach((m) => list.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.text }));
      const data = await callJson(fetchImpl, url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiKey },
        body: JSON.stringify({ model, messages: list })
      }, timeoutMs);
      const choice = data && Array.isArray(data.choices) ? data.choices[0] : null;
      const content = choice && choice.message ? choice.message.content : '';
      const text = typeof content === 'string' ? content.trim() : '';
      if (text) return text;
      throw new ProviderError(choice && choice.finish_reason === 'content_filter' ? 'ai_blocked' : 'empty_reply');
    }
  };
}
