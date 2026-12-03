import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
for (const args of [['--test', 'tests/companion/service-status.test.mjs', 'tests/companion/media-transport.test.mjs', 'tests/companion/access-policy.test.mjs', 'tests/companion/user-registry.test.mjs', 'tests/companion/onebot-ingress.test.mjs', 'tests/companion/turn-budget.test.mjs', 'tests/companion/asr-client.test.mjs', 'tests/companion/qq-audio.test.mjs', 'tests/companion/turn-plan.test.mjs', 'tests/companion/voice-text.test.mjs', 'tests/companion/context-sources.test.mjs', 'tests/companion/voice-mode.test.mjs'], ['companion/app/work/run-chat-checks.mjs'], ['scripts/test-image.mjs']]) {
  if (args[0] === '--test') args.push('tests/companion/launcher-ingress.test.mjs', 'tests/companion/natural-dialogue.test.mjs', 'tests/companion/peer-isolation.test.mjs', 'tests/companion/task-recovery.test.mjs', 'tests/companion/voice-live-fix.test.mjs', 'tests/companion/voice-library.test.mjs', 'tests/companion/image-adjustment.test.mjs', 'tests/companion/image-capabilities.test.mjs', 'tests/companion/personal-voice.test.mjs');
  if (args[0] === '--test') args.push('tests/companion/reception-status.test.mjs');
  if (args[0] === '--test') args.push('tests/companion/image-evidence.test.mjs');
  if (args[0] === '--test') args.push('tests/companion/reply-observations.test.mjs');
  if (args[0] === '--test') args.push('tests/companion/turn-metrics.test.mjs');
  if (args[0] === '--test') args.push('tests/companion/failure-diagnostics.test.mjs');
  if (args[0] === '--test') args.push('tests/companion/member-lifecycle.test.mjs');
  if (args[0] === '--test') args.push('tests/companion/friendly-startup.test.mjs');
  if (args[0] === '--test') args.push('tests/companion/napcat-instance.test.mjs');
  if (args[0] === '--test') args.push('tests/companion/qq-login-recovery.test.mjs');
  if (args[0] === '--test') args.push('tests/companion/qq-login-recovery-cli.test.mjs');
  if (args[0] === '--test') args.push('tests/companion/desktop-callback.test.mjs');
  if (args[0] === '--test') args.push('tests/companion/stale-napcat.test.mjs');
  if (args[0] === '--test') args.push('tests/companion/natural-chat-prompt.test.mjs');
  if (args[0] === '--test') args.push('tests/companion/context-followup.test.mjs');
  if (args[0] === '--test') args.push('tests/companion/image-feedback.test.mjs');
  if (args[0] === '--test') args.push('tests/companion/content-sharing.test.mjs');
  if (args[0] === '--test') args.push('tests/companion/voice-content-check.test.mjs');
  if (args[0] === '--test') args.push('tests/companion/style-feedback.test.mjs');
  if (args[0] === '--test') args.push('tests/companion/repair-thread.test.mjs');
  const child = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', windowsHide: true, timeout: 120000 });
  if (child.error || child.status !== 0) {
    console.error('Offline checks failed: ' + args.join(' '));
    process.exit(child.status || 1);
  }
}
