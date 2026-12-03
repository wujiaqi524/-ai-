// Full production artwork verification, four saved images. Never renders/sends.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { verifyArtwork, selectCommunityReference, requiresBookGaze } from '../character-art.mjs';
import { requestModel } from '../model-request.mjs';
import { imageAcceptanceCases } from './image-acceptance-cases.mjs';

const root = import.meta.dirname;
const source = JSON.parse(fs.readFileSync(path.join(root, 'gaze-live-b7a1f36c/report.json')));
const directory = path.join(root, 'gaze-full-live-' + crypto.randomUUID().slice(0, 8));
fs.mkdirSync(directory);
const item = imageAcceptanceCases.reading;
const referencePlan = selectCommunityReference(item.request);
const report = { createdAt: new Date().toISOString(), type: 'full verifyArtwork with canonical references',
  request: item.request, scene: item.scene, gazeRequired: requiresBookGaze(item.request),
  verifierSha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(root, '../character-art.mjs'))).digest('hex'),
  realCalls: 0, noPositiveControl: true, qqSent: false, productionGalleryChanged: false, cases: [] };
const save = () => fs.writeFileSync(path.join(directory, 'report.json'), JSON.stringify(report, null, 2));
save();
console.log(JSON.stringify({ directory }));
for (const previous of source.cases) {
  const result = { id: previous.id, seed: previous.seed, variant: previous.variant, file: previous.file,
    imageSha256: crypto.createHash('sha256').update(fs.readFileSync(previous.file)).digest('hex'), startedAt: Date.now() };
  try {
    result.verdict = await verifyArtwork(previous.file, { scene: item.scene, referencePlan, maidRequired: true,
      gazeRequired: report.gazeRequired,
      model: async (messages, options) => {
        report.realCalls++;
        save();
        result.raw = await requestModel(messages, { ...options, onUsage: usage => { result.usage = usage; } });
        return result.raw;
      },
    });
  } catch (error) { result.error = { name: error.name, message: error.message }; }
  result.elapsedMs = Date.now() - result.startedAt;
  report.cases.push(result);
  save();
  console.log(JSON.stringify({ id: result.id, passed: result.verdict?.passed, gazeMatch: result.verdict?.gazeMatch,
    gazeTarget: result.verdict?.gazeTarget, failedChecks: result.verdict?.failedChecks, error: result.error, elapsedMs: result.elapsedMs }));
  if (result.error) { process.exitCode = 1; break; }
}
console.log(JSON.stringify({ report: path.join(directory, 'report.json'), realCalls: report.realCalls }));
