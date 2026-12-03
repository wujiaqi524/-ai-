import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const guard = new URL('./image-offline-guard.mjs', import.meta.url).href;
// Explicit list: never discover live generation or QQ integration scripts by glob.
const tests = [
  'artwork-verification', 'strict-reference-assets', 'outfit-reference-matching', 'image-coverage-cases',
  'disabled-girl-form', 'image-engine-routing', 'image-renderer', 'image-progress-offline',
  'image-reply-state', 'image-intent', 'local-edit-pixels',
  'mouth-region-pixels', 'mouth-repair', 'qq-send',
].map(name => `companion/app/work/${name}.test.mjs`);
tests.push('tests/companion/image-capabilities.test.mjs');
tests.push('tests/companion/image-reference-plan.test.mjs');

for (const args of [
  ['--test', ...tests],
  ['companion/app/work/image-offline-check.mjs'],
]) {
  const result = spawnSync(process.execPath, ['--import', guard, ...args], {
    cwd: root, stdio: 'inherit', windowsHide: true,
  });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log('Image offline suite passed. Real image quality requires separate visual evaluation.');
