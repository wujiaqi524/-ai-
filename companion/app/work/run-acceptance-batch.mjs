import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { imageAcceptanceCases } from './image-acceptance-cases.mjs';

const work = import.meta.dirname;
const statusFile = path.join(work, 'acceptance-batch-20261101.json');
const results = [];
const reports = () => fs.readdirSync(work).filter(n => n.startsWith('reference-preview-')).flatMap(n => {
  try { const file = path.join(work, n, 'preview-report.json'); const report = JSON.parse(fs.readFileSync(file, 'utf8')); return report.posePrimary || report.compactPose || report.structureConfig ? [] : [{ file, report }]; }
  catch { return []; }
});
for (const [name, test] of Object.entries(imageAcceptanceCases)) {
  if (!test.seed) continue;
  let match = reports().find(({ report }) => report.caseName === name && report.seed === test.seed && report.liveModel === true);
  if (!match) {
    console.log(`START ${name} ${test.title}`);
    const log = fs.openSync(path.join(work, `acceptance-${name}.log`), 'w');
    try {
      await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [path.join(work, 'reference-combination-preview.mjs'), '--case', name, '--seed', String(test.seed), '--gpu-vae', '--live-model'], { windowsHide: true, stdio: ['ignore', log, log] });
        child.once('error', reject);
        child.once('close', resolve);
      });
    } finally { fs.closeSync(log); }
    match = reports().find(({ report }) => report.caseName === name && report.seed === test.seed && report.liveModel === true);
  }
  const report = match?.report;
  const result = { name, title: test.title, reportFile: match?.file ?? null, image: report?.images?.[0] ?? null,
    automaticApproval: report?.automaticApproval ?? false, elapsedMs: report?.elapsedMs ?? null,
    error: report?.pipelineError ?? report?.rendererError ?? (match ? null : 'No report; see per-case log') };
  results.push(result);
  fs.writeFileSync(statusFile, JSON.stringify({ running: true, total: Object.values(imageAcceptanceCases).filter(c => c.seed).length, completed: results.length, results }, null, 2));
  console.log(`DONE ${name} image=${!!result.image} automaticApproval=${result.automaticApproval} seconds=${(result.elapsedMs / 1000).toFixed(1)}`);
}
fs.writeFileSync(statusFile, JSON.stringify({ running: false, total: results.length, completed: results.length, results }, null, 2));
console.log(`COMPLETE ${results.length} cases; images=${results.filter(r => r.image).length}`);
