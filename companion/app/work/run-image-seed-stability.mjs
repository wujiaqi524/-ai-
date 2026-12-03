// Two predetermined development seeds, sequential render, no retries or live model.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

const root = import.meta.dirname;
const directory = path.join(root, 'seed-stability-' + crypto.randomUUID().slice(0, 8));
const flags = ['--case', 'reading', '--compact-pose', '--compact-palette', '--palette-guidance', '--palette-head', '--positive-palette'];
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const sources = ['../image-engine.mjs', '../character-art.mjs', '../image-renderer.mjs', 'reference-combination-preview.mjs', 'image-acceptance-cases.mjs'];
const plan = { createdAt: new Date().toISOString(), purpose: 'development stability, not independent acceptance',
  seeds: [32021, 32022], flags, sourceHashes: Object.fromEntries(sources.map(file => [file, hash(path.join(root, file))])), results: [] };
fs.mkdirSync(directory);
const save = () => fs.writeFileSync(path.join(directory, 'stability.json'), JSON.stringify(plan, null, 2));
save();
console.log(JSON.stringify({ directory, seeds: plan.seeds }));
for (const seed of plan.seeds) {
  for (const [file, expected] of Object.entries(plan.sourceHashes)) assert.equal(hash(path.join(root, file)), expected, `Source changed: ${file}`);
  const log = path.join(directory, seed + '.log');
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'reference-combination-preview.mjs'), ...flags, '--seed', String(seed)], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    child.stdout.on('data', bytes => { stdout += bytes; fs.appendFileSync(log, bytes); process.stdout.write(bytes); });
    child.stderr.on('data', bytes => fs.appendFileSync(log, bytes));
    child.once('error', reject);
    child.once('close', exitCode => {
      let output;
      try { output = JSON.parse(stdout.trim().split(/\r?\n/).at(-1)); } catch {}
      resolve({ seed, exitCode, log, report: output?.sandbox ? path.join(output.sandbox, 'preview-report.json') : null, reviewPending: true });
    });
  });
  plan.results.push(result);
  save();
  if (result.exitCode !== 0 || !result.report) { process.exitCode = 1; break; }
}
console.log(JSON.stringify({ plan: path.join(directory, 'stability.json') }));
