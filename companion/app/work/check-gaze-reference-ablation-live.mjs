// Diagnostic only: same full verification instruction, same encoded actual image,
// compare presence/absence of reference images. Never use no-reference mode live.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { verifyArtwork, selectCommunityReference } from '../character-art.mjs';
import { requestModel } from '../model-request.mjs';
import { imageAcceptanceCases } from './image-acceptance-cases.mjs';

const root = import.meta.dirname;
const previous = JSON.parse(fs.readFileSync(path.join(root, 'gaze-full-live-5276a3df/report.json')));
const cases = previous.cases.filter(item => ['A', 'D'].includes(item.id));
const directory = path.join(root, 'gaze-reference-ablation-' + crypto.randomUUID().slice(0, 8));
fs.mkdirSync(directory);
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const reading = imageAcceptanceCases.reading;
const plan = selectCommunityReference(reading.request);
const report = { createdAt: new Date().toISOString(), purpose: 'diagnostic reference presence comparison',
  controlled: 'same full instruction and same JPEG-encoded actual image for each pair',
  limitation: 'No trusted positive; two same-scene images; no-reference instruction still mentions references; stochastic API sampling is uncontrolled. Do not infer causality or production quality from overall verdicts.',
  candidateReview: 'A has uncertain page fixation; D was viewer-directed in prior assistant/specialist review. Neither is externally labelled ground truth.',
  verifierSha256: hash(fs.readFileSync(path.join(root, '../character-art.mjs'))), realCalls: 0, cases: [] };
const save = () => fs.writeFileSync(path.join(directory, 'report.json'), JSON.stringify(report, null, 2));
save();
console.log(JSON.stringify({ directory }));
const pairInputs = new Map();
for (const mode of ['with-references', 'actual-only']) {
  for (const item of cases) {
    const result = { id: item.id, mode, file: item.file, imageSha256: hash(fs.readFileSync(item.file)), startedAt: Date.now() };
    try {
      result.verdict = await verifyArtwork(item.file, { scene: reading.scene, referencePlan: plan, maidRequired: true, gazeRequired: true,
        model: async (messages, options) => {
          const content = messages[0].content;
          const instruction = content[0].text;
          const actualImage = content.at(-1);
          assert.equal(actualImage.type, 'image_url');
          result.instructionSha256 = hash(instruction);
          result.encodedActualSha256 = hash(actualImage.image_url.url);
          const input = { instructionSha256: result.instructionSha256, encodedActualSha256: result.encodedActualSha256 };
          if (mode === 'with-references') pairInputs.set(item.id, input);
          else assert.deepEqual(input, pairInputs.get(item.id));
          const selected = mode === 'actual-only' ? [content[0], content.at(-2), actualImage] : content;
          result.sentImageCount = selected.filter(block => block.type === 'image_url').length;
          report.realCalls++;
          save();
          result.raw = await requestModel([{ role: 'user', content: selected }], {
            ...options, onUsage: usage => { result.usage = usage; },
          });
          return result.raw;
        },
      });
    } catch (error) { result.error = { name: error.name, message: error.message }; }
    result.elapsedMs = Date.now() - result.startedAt;
    report.cases.push(result);
    save();
    console.log(JSON.stringify({ id: result.id, mode, gazeMatch: result.verdict?.gazeMatch, gazeTarget: result.verdict?.gazeTarget,
      gazeEvidence: result.verdict?.gazeEvidence, error: result.error, elapsedMs: result.elapsedMs }));
    if (result.error) process.exit(1);
  }
}
console.log(JSON.stringify({ report: path.join(directory, 'report.json'), realCalls: report.realCalls }));
