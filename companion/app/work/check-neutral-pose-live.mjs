// Verify candidate outputs against the actual neutral pose, canonical identity,
// and original request. No gallery write, delivery or production policy change.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { selectCommunityReference, verifyArtwork, hasExplicitOutfitRequest } from '../character-art.mjs';
import { requestModel } from '../model-request.mjs';
import { imageAcceptanceCases } from './image-acceptance-cases.mjs';

const reports = process.argv.slice(2);
if (!reports.length) throw Error('Provide saved candidate preview reports');
const directory = path.join(import.meta.dirname, 'neutral-pose-live-' + crypto.randomUUID().slice(0, 8));
fs.mkdirSync(directory);
const result = { createdAt: new Date().toISOString(),
  scope: 'development candidates, neutral pose replacement in verification only', realCalls: 0, cases: [] };
const save = () => fs.writeFileSync(path.join(directory, 'report.json'), JSON.stringify(result, null, 2));
save();
console.log(JSON.stringify({ directory }));
for (const reportFile of reports) {
  const preview = JSON.parse(fs.readFileSync(reportFile));
  const item = imageAcceptanceCases[preview.caseName];
  if (!item?.developmentOnly || !preview.caseName.startsWith('neutral-')) throw Error('Expected neutral development case');
  if (preview.request !== item.request || preview.scene !== item.scene) throw Error('Saved case changed since generation');
  if (!preview.neutralPoseCrop || preview.images.length !== 1) throw Error('Expected a single neutral-pose candidate');
  const plan = selectCommunityReference(item.request);
  plan.variations = plan.variations.map(reference => reference.use === 'pose'
    ? { ...reference, file: preview.neutralPoseCrop.file, asset: preview.neutralPoseCrop.file, tags: ['reviewed single-person neutral pose crop'] } : reference);
  const alternateOutfit = hasExplicitOutfitRequest(item.request);
  const row = { reportFile, caseName: preview.caseName, request: item.request, scene: item.scene, seed: preview.seed, image: preview.images[0], modelCalls: [],
    imageSha256: crypto.createHash('sha256').update(fs.readFileSync(preview.images[0])).digest('hex'), startedAt: Date.now() };
  try {
    row.verdict = await verifyArtwork(row.image, { scene: item.scene, referencePlan: plan, style: plan.style.id, maidRequired: !alternateOutfit, requestedOutfit: alternateOutfit ? item.request : '',
      model: async (messages, options) => {
        result.realCalls++;
        const call = { startedAt: Date.now(), timeout: options.timeout };
        row.modelCalls.push(call);
        call.raw = await requestModel(messages, { ...options, onUsage: usage => { call.usage = usage; } });
        call.elapsedMs = Date.now() - call.startedAt;
        row.raw = call.raw; return call.raw;
      },
    });
  } catch (error) { row.error = { name: error.name, message: error.message }; }
  row.elapsedMs = Date.now() - row.startedAt;
  result.cases.push(row);
  save();
  console.log(JSON.stringify({ seed: row.seed, passed: row.verdict?.passed, failedChecks: row.verdict?.failedChecks, error: row.error }));
  if (row.error) { process.exitCode = 1; break; }
}
console.log(JSON.stringify({ report: path.join(directory, 'report.json') }));
