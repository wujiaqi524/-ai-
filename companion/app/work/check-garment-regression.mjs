import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { selectCommunityReference, verifyArtwork } from '../character-art.mjs';
import { requestModel } from '../model-request.mjs';
import { imageAcceptanceCases } from './image-acceptance-cases.mjs';
import { imageCoverageCases } from './image-coverage-cases.mjs';

const root = import.meta.dirname;
const directory = path.join(root, 'garment-regression-' + crypto.randomUUID().slice(0, 8));
fs.mkdirSync(directory);
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const actualSkirt = path.join(root, 'reference-preview-51a464fe/previews/26aa69b1-858a-439f-a681-b276d9a737a3.png');
const shortsPreview = JSON.parse(fs.readFileSync(path.join(root, 'reference-preview-dce1c712/preview-report.json')));
const cases = [
  { id: 'actual-skirt-required-skirt', image: actualSkirt, item: imageCoverageCases['outfit-sport'], expectedKind: 'skirt', expectedGarmentMatch: true },
  { id: 'actual-shorts-required-skirt', image: shortsPreview.images[0], item: imageAcceptanceCases['neutral-sport-dev'], expectedKind: 'shorts', expectedGarmentMatch: false, neutral: true },
  { id: 'actual-shorts-required-shorts', image: shortsPreview.images[0], item: { request: 'Q版鲸鱼娘，运动短裤和运动背心，晴天海滩全身，双臂垂下，闭嘴微笑。', scene: 'One chibi whale girl wearing an athletic top and sports shorts, no maid uniform. Full body on a sunny beach. Both arms relaxed down, closed-mouth smile, open blue eyes, two separate legs and shoes, one separate whale tail.' }, expectedKind: 'shorts', expectedGarmentMatch: true, neutral: true },
  { id: 'short-dress-required-ankle', image: path.join(root, 'reference-preview-1029f95e/previews/b07745bb-99ae-4ec4-9a8f-4a4b5968638a.png'), item: imageCoverageCases['outfit-long-dress'], expectedKind: 'dress', expectedGarmentMatch: false },
];
const caseIndex = process.argv.indexOf('--case');
const selected = caseIndex >= 0 ? cases.filter(item => item.id === process.argv[caseIndex + 1]) : cases;
if (!selected.length) throw Error('Unknown garment regression case');
const result = { createdAt: new Date().toISOString(), scope: 'Saved images, changed verification only; not newly generated acceptance pictures',
  verifierSha256: hash(path.join(root, '../character-art.mjs')), realCalls: 0, rows: [] };
const save = () => fs.writeFileSync(path.join(directory, 'report.json'), JSON.stringify(result, null, 2));
save(); console.log(JSON.stringify({ directory }));
for (const item of selected) {
  const plan = selectCommunityReference(item.item.request);
  if (item.neutral) plan.variations = plan.variations.map(ref => ref.use === 'pose' ? { ...ref, file: shortsPreview.neutralPoseCrop.file } : ref);
  const row = { id: item.id, image: item.image, imageSha256: hash(item.image), request: item.item.request, scene: item.item.scene,
    expectedKind: item.expectedKind, expectedGarmentMatch: item.expectedGarmentMatch, startedAt: Date.now(), modelCalls: [] };
  try {
    row.verdict = await verifyArtwork(item.image, { scene: item.item.scene, requestedOutfit: item.item.request, referencePlan: plan, maidRequired: false,
      model: async (messages, options) => {
        result.realCalls++;
        const call = { startedAt: Date.now(), timeout: options.timeout, imageCount: messages.flatMap(message => Array.isArray(message.content) ? message.content : []).filter(part => part.type === 'image_url').length };
        row.modelCalls.push(call);
        call.raw = await requestModel(messages, { ...options, onUsage: usage => { call.usage = usage; } });
        call.elapsedMs = Date.now() - call.startedAt;
        row.raw = call.raw; return call.raw;
      } });
    row.garmentObservationCorrect = row.verdict.garmentAudit?.responseValid === true && row.verdict.garmentKind === row.expectedKind && row.verdict.garmentMatch === row.expectedGarmentMatch;
  } catch (error) { row.error = { name: error.name, message: error.message }; }
  row.elapsedMs = Date.now() - row.startedAt;
  result.rows.push(row); save();
  console.log(JSON.stringify({ id: row.id, garmentKind: row.verdict?.garmentKind, garmentMatch: row.verdict?.garmentMatch, correct: row.garmentObservationCorrect, passed: row.verdict?.passed, failedChecks: row.verdict?.failedChecks, error: row.error }));
  if (row.error) { process.exitCode = 1; break; }
}
console.log(JSON.stringify({ report: path.join(directory, 'report.json') }));
