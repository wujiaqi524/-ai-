// Offline checks only. Each child replaces live transport with a throwing stub.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = name => fileURLToPath(new URL(name, import.meta.url));
const groups = [
  ['--test', here('chat-scheduler.test.mjs')],
  ['--test', here('../../../scripts/test-reply-voice.mjs'), here('../../../scripts/test-voice-client.mjs'), here('../../../scripts/test-voice-resident.mjs'), here('../../../scripts/test-voice-readiness.mjs'), here('../../../scripts/test-voice-settings.mjs')],
  ['--test', ...['chat-integration.test.mjs', 'preference-scope.test.mjs', 'conversation-thread.test.mjs', 'conversation-scenarios.test.mjs', 'gallery-context.test.mjs', 'image-intent.test.mjs', 'reply-format.test.mjs', 'chat-patch.test.mjs', 'chat-storage.test.mjs', 'chat-deadlines.test.mjs', 'qq-input-history.test.mjs', 'qq-send.test.mjs', 'media-followup.test.mjs', 'image-progress-offline.test.mjs', 'image-reply-state.test.mjs', 'gallery-index.test.mjs', 'gallery-search.test.mjs'].map(here)],
  ...['check-chat-pacing-20261028.mjs', 'check-reply-lifecycle.mjs', 'check-reply-review.mjs',
    'check-qzone-dynamic-intent-20261027.mjs', 'check-qzone-confirmed-context-20261027.mjs'].map(file => [here(file)]),
];
for (const args of groups) {
  const child = spawnSync(process.execPath, args, { stdio: 'inherit', timeout: 30000 });
  if (child.error) { console.error(child.error.message); process.exit(1); }
  if (child.status !== 0) process.exit(child.status ?? 1);
}
console.log('PASS: all offline tests and 5 regression scripts. No live model, QQ or QZone calls.');
