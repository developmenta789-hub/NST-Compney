import { createGemini } from './gemini.js';
import { createOpenRouter } from './openrouter.js';

export const SUPPORTED = ['gemini', 'openrouter'];

export function buildProvider(config, fetchImpl) {
  if (!config.aiProvider || !config.aiModel || !config.aiApiKey) return null;
  const args = { apiKey: config.aiApiKey, model: config.aiModel };
  if (fetchImpl) args.fetchImpl = fetchImpl;
  if (config.aiTimeoutMs) args.timeoutMs = config.aiTimeoutMs;
  if (config.aiProvider === 'gemini') return createGemini(args);
  if (config.aiProvider === 'openrouter') return createOpenRouter(args);
  return null;
}
