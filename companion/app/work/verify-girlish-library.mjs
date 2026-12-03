import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { voiceLibrary } from '../voice-library.mjs';
const dir = 'docs/review-20261129/girlish-voices';
const registration = JSON.parse(await fs.readFile(dir + '/registration.json', 'utf8'));
const real = JSON.parse(await fs.readFile(dir + '/selected-pipeline.json', 'utf8'));
const library = voiceLibrary.list();
assert.equal(library.currentId, 'girl-clear-20261130');
assert.equal(library.voices.length, 6);
assert.equal(real.codecValid, true); assert.equal(real.identityVerified, true); assert.equal(real.qqMessagesSent, 0);
const checks = [];
for (const style of registration.styles) {
  const response = await fetch('http://127.0.0.1:3081/self/api/voice-sample?id=' + style.id);
  assert.equal(response.status, 200);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.deepEqual(bytes, voiceLibrary.sample(style.id));
  checks.push({ label: style.label, httpStatus: response.status, sampleBytesVerified: true });
}
let links = 0;
for (const file of ['用户使用说明.md', 'README.md', dir + '/少女音调整记录.md']) {
  const text = await fs.readFile(file, 'utf8');
  assert.ok(!text.includes('\uFFFD'));
  for (const match of text.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/gu)) {
    const link = match[1].split('#')[0];
    if (!link || /^(?:https?:|\/)/iu.test(link)) continue;
    await fs.access(path.resolve(path.dirname(file), link)); links++;
  }
}
const result = { checkedAt: new Date().toISOString(), currentId: library.currentId, voiceCount: 6,
  styles: checks, localLinksChecked: links, listeningReview: 'pending', actualSelectedPipelineVerified: true,
  qqMessagesSent: 0, next: 'User listening feedback on three original girlish styles' };
await fs.writeFile(dir + '/completion-summary.json', JSON.stringify(result, null, 2) + '\n');
const validationFile = 'docs/review-20261129/plan-v4-validation.json';
const previous = JSON.parse(await fs.readFile(validationFile, 'utf8'));
await fs.writeFile(validationFile, JSON.stringify({ ...previous, checkedAt: result.checkedAt,
  latestImplementationEvidence: 'girlish-voices/completion-summary.json', nextTask: result.next,
  scope: 'User requested all three girlish styles. Original clear/soft/lively references registered; clear selected through live idle guard. Sample HTTP links, fixed identity, QQ codec and actual selected generation verified; subjective preference pending.' }, null, 2) + '\n');
console.log(JSON.stringify(result));
