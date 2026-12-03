// Read-only diagnostics. Exit 0: all checked capabilities ready; 1: core/reload failure;
// 2: text can be attempted, but an optional capability is unavailable.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectChatPatch } from '../companion/app/maintain-chat-patch.mjs';
import { collectServiceStatus, SERVICE_STATUS_VERSION } from '../companion/app/service-status.mjs';
import { withDeadline } from '../companion/app/deadline.mjs';

export async function checkRuntime({ baseUrl = 'http://127.0.0.1:3081', fetchFn = globalThis.fetch,
  inspectPatch = inspectChatPatch, collect = collectServiceStatus, timeoutMs = 6000 } = {}) {
  let patch;
  try { patch = { current: inspectPatch().current === true }; }
  catch { patch = { current: false, reason: 'patch-check-unavailable' }; }
  let status, runtimeApi;
  try {
    status = await withDeadline(async signal => {
      const response = await fetchFn(baseUrl.replace(/\/$/u, '') + '/self/api/service-status', {
        method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: '{}', signal,
      });
      if (!response.ok) throw Object.assign(Error(), { status: response.status });
      const data = await response.json();
      if (data?.ok !== true || data.value?.schemaVersion !== 1 || data.value.version !== SERVICE_STATUS_VERSION
        || typeof data.value.readiness?.text?.canAttempt !== 'boolean') throw Object.assign(Error(), { status: 404 });
      return data.value;
    }, { timeout: timeoutMs });
    runtimeApi = { state: 'ready', reason: 'current-status-api-loaded', loadedVersion: status.version };
  } catch (error) {
    runtimeApi = { state: 'unknown', reason: error?.status === 404 ? 'needs-reload'
      : [401, 403].includes(error?.status) ? 'authentication-error' : error?.name === 'TimeoutError' ? 'timeout' : 'service-unavailable', loadedVersion: null };
    status = await collect({ baseUrl, fetchFn });
  }
  const degradedCapabilities = ['speech', 'image', 'recognition'].filter(key =>
    key === 'recognition' ? status.readiness[key]?.available !== true : status.readiness[key]?.canAttempt !== true);
  const readyForUserTest = patch.current && runtimeApi.state === 'ready' && status.readiness.text.canAttempt;
  return { ...status, patch, runtimeApi, source: runtimeApi.state === 'ready' ? 'runtime-api' : 'local-fallback',
    readyForUserTest, degradedCapabilities, exitCode: !readyForUserTest ? 1 : degradedCapabilities.length ? 2 : 0 };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = await checkRuntime();
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.exitCode;
  } catch {
    console.log(JSON.stringify({ state: 'unknown', reason: 'diagnostic-unavailable', readyForUserTest: false, exitCode: 1 }));
    process.exitCode = 1;
  }
}
