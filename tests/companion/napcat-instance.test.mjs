import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveNapcatWebuiPort } from '../../companion/app/napcat-instance.mjs';
const row = (LocalPort, OwningProcess) => ({ LocalPort, OwningProcess });
const resolve = rows => resolveNapcatWebuiPort({ configuredPort: 6099, readListeners: () => rows });
test('uses online bot WebUI instead of stale QR instance', () => {
  assert.equal(resolve([row(6099, 1), row(3000, 2), row(6100, 2), row(3001, 2)]), 6100);
});
test('retains configured port owned by the same bot process', () => {
  assert.equal(resolve([row(3000, 2), row(6099, 2), row(6099, 2)]), 6099);
});
test('does not fall back to an unrelated instance when bot is offline', () => {
  assert.throws(() => resolve([row(6099, 1)]), /unavailable or ambiguous/u);
});
test('refuses ambiguous bot or WebUI owners', () => {
  assert.throws(() => resolve([row(3000, 1), row(3000, 2), row(6100, 2)]), /ambiguous/u);
  assert.throws(() => resolve([row(3000, 2), row(6100, 2), row(6101, 2)]), /ambiguous/u);
});
