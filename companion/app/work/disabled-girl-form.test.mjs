import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { selectCommunityReference } from '../character-art.mjs';

test('removed girl form is blocked instead of borrowing Q-version anchors', () => {
  assert.throws(() => selectCommunityReference('画少女版全身'), /已按用户要求移除/);
  assert.throws(() => selectCommunityReference('微笑', { form: 'girl' }), /已按用户要求移除/);
});
test('Q-version identity and supported styles still have usable references', () => {
  for (const style of ['classic-canon', 'clean-cel', 'ink-sketch']) {
    const plan = selectCommunityReference('画Q版微笑', { style });
    assert.equal(plan.form, 'chibi');
    for (const file of [...plan.identityAnchors, ...(plan.styleReference ? [plan.styleReference] : []), ...plan.variations.map(v => v.file)]) {
      assert.ok(fs.existsSync(file), file);
    }
  }
});
