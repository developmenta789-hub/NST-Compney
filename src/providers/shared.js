import { ProviderError } from '../errors.js';

export function mapStatus(status, text) {
  if (status === 429) return 'ai_limit';
  if (status === 401 || status === 403) return 'ai_auth';
  if (status === 400 && /api key/i.test(text || '')) return 'ai_auth';
  if (status === 404) return 'ai_model';
  return 'ai_error';
}

export async function callJson(fetchImpl, url, init, timeoutMs) {
  let res;
  try {
    res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) throw new ProviderError('ai_timeout');
    throw new ProviderError('ai_error');
  }
  let text = '';
  try {
    text = await res.text();
  } catch (err) {
    throw new ProviderError('ai_error');
  }
  if (!res.ok) {
    console.error('AI provider error: HTTP ' + res.status);
    throw new ProviderError(mapStatus(res.status, text));
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new ProviderError('ai_error');
  }
}
