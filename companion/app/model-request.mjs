import fs from 'node:fs';
import { withDeadline } from './deadline.mjs';
export async function requestModel(messages, { fetchFn = globalThis.fetch, timeout = 45000, maxTokens = 1024, json = false, signal, onUsage, model = 'deepseek-flash', reasoningEffort = 'off' } = {}) {
  if (!['deepseek-flash', 'deepseek-v4-pro'].includes(model)) throw Object.assign(Error('Unsupported model selection'), { code: 'model-selection-invalid' });
  if (!['off', 'low', 'high', 'max'].includes(reasoningEffort)) throw Object.assign(Error('Unsupported reasoning effort'), { code: 'model-reasoning-invalid' });
  if (signal?.aborted) { const error = Error('Model request cancelled'); error.name = 'AbortError'; throw error; }
  const key = process.env.DEEPSEEK_API_KEY || /DEEPSEEK_API_KEY:\s*(\S+)/u.exec(fs.readFileSync('E:/NimuQDock-dsh/.dsh/.credentials.yaml', 'utf8'))?.[1];
  if (!key) throw Object.assign(Error('Model credential unavailable'), { code: 'model-credential-unavailable' });
  const data = await withDeadline(async requestSignal => {
    const r = await fetchFn('https://api.deepseek.com/chat/completions', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages, max_tokens: maxTokens, stream: false,
        thinking: { type: reasoningEffort === 'off' ? 'disabled' : 'enabled' }, ...(reasoningEffort === 'off' ? {} : { reasoning_effort: reasoningEffort }),
        ...(json ? { response_format: { type: 'json_object' } } : {}) }),
      signal: requestSignal,
    });
    requestSignal.throwIfAborted();
    if (!r.ok) throw Object.assign(Error(`Model HTTP ${r.status}`), { status: r.status, code: 'model-http-error' });
    return await r.json();
  }, { timeout, signal, message: 'Model request timed out' });
  onUsage?.({ model: data.model ?? model, usage: data.usage ?? null, finishReason: data.choices?.[0]?.finish_reason ?? null });
  return String(data.choices?.[0]?.message?.content || '').trim();
}
