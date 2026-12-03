// Development comparison; never use the frozen validation set for tuning.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { imageAcceptanceCases } from './image-acceptance-cases.mjs';

const root = import.meta.dirname;
const caseName = process.argv[2] ?? 'reading';
assert.ok(['reading', 'umbrella-surprise'].includes(caseName), 'Choose an existing development holding-object case');
const seed = caseName === 'reading' ? 32011 : 32012;
const directory = path.join(root, 'pose-comparison-' + crypto.randomUUID().slice(0, 8));
fs.mkdirSync(directory);
const hashes = Object.fromEntries(['image-engine.mjs', 'character-art.mjs', 'image-renderer.mjs'].map(name => [name,
  crypto.createHash('sha256').update(fs.readFileSync(path.join(root, '..', name))).digest('hex')]));
const plan = { caseName, case: imageAcceptanceCases[caseName], seed, sourceHashes: hashes,
  createdAt: new Date().toISOString(), purpose: 'development comparison, not independent validation',
  treatment: 'compact pose changes reference set, roles and prompt together; cannot attribute causality to one reference',
  results: [] };
const save = () => fs.writeFileSync(path.join(directory, 'comparison.json'), JSON.stringify(plan, null, 2));
save();
console.log(JSON.stringify({ directory, caseName, seed }));
for (const strategy of ['baseline', 'compact-pose']) {
  for (const [name, expected] of Object.entries(hashes)) {
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root, '..', name))).digest('hex'), expected, `Source changed: ${name}`);
  }
  const args = [path.join(root, 'reference-combination-preview.mjs'), '--case', caseName, '--seed', String(seed),
    ...(strategy === 'compact-pose' ? ['--compact-pose'] : [])];
  console.log(`Starting ${strategy}`);
  const log = path.join(directory, strategy + '.log');
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    child.stdout.on('data', bytes => { stdout += bytes; fs.appendFileSync(log, bytes); process.stdout.write(bytes); });
    child.stderr.on('data', bytes => fs.appendFileSync(log, bytes));
    child.once('error', reject);
    child.once('close', exitCode => {
      let output;
      try { output = JSON.parse(stdout.trim().split(/\r?\n/).at(-1)); } catch {}
      resolve({ strategy, exitCode, log, report: output?.sandbox ? path.join(output.sandbox, 'preview-report.json') : null });
    });
  });
  plan.results.push(result);
  save();
  if (result.exitCode !== 0 || !result.report) { process.exitCode = 1; break; }
}
console.log(JSON.stringify({ comparison: path.join(directory, 'comparison.json'), manualReviewRequired: true }));
