import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';

const directory = path.resolve(process.argv[2]);
const comparison = JSON.parse(fs.readFileSync(path.join(directory, 'comparison.json')));
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
assert.equal(comparison.results.length, 3);
const rows = comparison.results.map(item => {
  assert.equal(item.exitCode, 0);
  const preview = JSON.parse(fs.readFileSync(item.report));
  assert.equal(preview.seed, item.seed);
  assert.equal(preview.images.length, 1);
  assert.equal(preview.renderRecords.length, 1);
  assert.equal(preview.neutralFacets, true);
  const record = JSON.parse(fs.readFileSync(preview.renderRecords[0]));
  assert.equal(record.outputSha256, hash(preview.images[0]));
  assert.equal(record.seed, item.seed);
  for (const ref of record.references) assert.equal(ref.sha256, hash(ref.file));
  assert.equal(preview.neutralPoseCrop.sourceSha256, hash(preview.neutralPoseCrop.source));
  assert.equal(preview.paletteHeadCrop.sourceSha256, hash(preview.paletteHeadCrop.source));
  const promptIndex = record.args.indexOf('-p');
  assert.ok(promptIndex >= 0);
  const prompt = record.args[promptIndex + 1];
  assert.ok(!/book|reading|keep its existing limb arrangement and costume/iu.test(prompt));
  assert.match(prompt, /Replace its white base suit/u);
  assert.match(record.references[0].role, /pose ONLY/u);
  assert.match(record.references[1].role, /^environment only/u);
  assert.match(record.references[2].role, /color/u);
  // This manifest's soft-painted option has no bitmap reference: it uses text guidance.
  // Record that limitation rather than pretending a style image was supplied.
  if (item.id === 'neutral-soft-dev') assert.match(prompt, /Soft painted anime illustration/u);
  if (item.id === 'neutral-sport-dev') assert.ok(record.references.some(ref => ref.role.startsWith('requested replacement garment')));
  return { caseName: item.id, seed: item.seed, image: preview.images[0], imageSha256: record.outputSha256,
    record: preview.renderRecords[0], preview: item.report, referenceCount: record.references.length,
    renderDurationMs: record.renderDurationMs, actualPrompt: prompt,
    styleReferenceUsed: record.references.some(ref => ref.role === 'rendering style only'), auditPassed: true };
});
fs.writeFileSync(path.join(directory, 'artifact-audit.json'), JSON.stringify({ createdAt: new Date().toISOString(), rows }, null, 2));
console.log('PASS: 3 saved renders, output/reference/source hashes, seeds, facet inputs and removal of reading/costume conflicts. Image quality is evaluated separately.');
