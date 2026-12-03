import { withDeadline } from './deadline.mjs';
// Read effective settings without generation, mutation, credentials or raw config.
export async function inspectChatModelSettings(llm, selection, { timeoutMs = 3000 } = {}) {
  if (typeof llm?.resolveCallConfig !== 'function') return { state: 'unavailable', reason: 'host-resolver-unavailable' };
  try {
    const resolved = await withDeadline(signal => llm.resolveCallConfig({ provider: selection.provider, model: selection.model, maxTokens: 2048 }, signal),
      { timeout: timeoutMs, message: 'Model settings lookup timed out' });
    if (resolved?.provider !== selection.provider || resolved?.model !== selection.model) throw Error('Resolved model differs');
    const number = value => Number.isFinite(value) ? value : null;
    return { state: 'ready', source: 'host-resolved-call-config', provider: resolved.provider, model: resolved.model,
      maxTokens: number(resolved.maxTokens), reasoningEffort: typeof resolved.reasoningEffort === 'string' ? resolved.reasoningEffort : null,
      temperature: number(resolved.temperature), topP: number(resolved.topP),
      samplingNullMeans: 'not-explicitly-set-by-application', settingsChanged: false, modelCalls: 0 };
  } catch (error) {
    return { state: 'unavailable', reason: error?.name === 'TimeoutError' ? 'lookup-timeout' : 'lookup-failed' };
  }
}
