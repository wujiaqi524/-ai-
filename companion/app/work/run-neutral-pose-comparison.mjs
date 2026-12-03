import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

const root = import.meta.dirname;
const directory = path.join(root, 'neutral-pose-check-' + crypto.randomUUID().slice(0, 8));
fs.mkdirSync(directory);
const candidateFlags = ['--compact-pose', '--compact-palette', '--palette-guidance', '--palette-head', '--positive-palette', '--neutral-pose'];
const cases = [{ id: 'original-same-seed', seed: 43001, flags: [] }, { id: 'candidate-new-seed', seed: 43002, flags: candidateFlags }];
const files = ['../image-engine.mjs', '../character-art.mjs', 'reference-combination-preview.mjs', 'image-acceptance-cases.mjs'];
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex');
const plan = { createdAt: new Date().toISOString(), caseName: 'neutral-standing-dev',
  existingCandidate: path.join(root, 'reference-preview-1d9a6deb/preview-report.json'),
  sourceHashes: Object.fromEntries(files.map(file => [file, hash(file)])),
  limitation: 'Combined reference-set and prompt strategy change, not isolated effect of one crop. Two development seeds are not an accuracy estimate.', cases, results: [] };
const save = () => fs.writeFileSync(path.join(directory, 'comparison.json'), JSON.stringify(plan, null, 2));
save();
console.log(JSON.stringify({ directory }));
for (const item of cases) {
  for (const [file, expected] of Object.entries(plan.sourceHashes)) assert.equal(hash(file), expected, `Source changed: ${file}`);
  const log = path.join(directory, item.id + '.log');
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'reference-combination-preview.mjs'), '--case', plan.caseName, '--seed', String(item.seed), ...item.flags], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    child.stdout.on('data', bytes => { stdout += bytes; fs.appendFileSync(log, bytes); process.stdout.write(bytes); });
    child.stderr.on('data', bytes => fs.appendFileSync(log, bytes));
    child.once('error', reject);
    child.once('close', exitCode => {
      let output;
      try { output = JSON.parse(stdout.trim().split(/\r?\n/).at(-1)); } catch {}
      resolve({ id: item.id, seed: item.seed, log, exitCode, report: output?.sandbox ? path.join(output.sandbox, 'preview-report.json') : null });
    });
  });
  plan.results.push(result);
  save();
  if (result.exitCode !== 0 || !result.report) { process.exitCode = 1; break; }
}
console.log(JSON.stringify({ comparison: path.join(directory, 'comparison.json') }));
