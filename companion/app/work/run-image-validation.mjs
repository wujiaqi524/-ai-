// Sequential real local rendering. No live model, QQ delivery or service restart.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { selectCommunityReference } from '../character-art.mjs';
import { imageValidationCases, commonValidationChecks } from './image-validation-cases.mjs';

const root = import.meta.dirname;
const directory = path.join(root, 'quality-validation-' + crypto.randomUUID().slice(0, 8));
const materialChecks = Object.fromEntries(Object.entries(imageValidationCases).map(([name, item]) => [name, selectCommunityReference(item.request).missingFacets]));
fs.mkdirSync(directory);
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const plan = { schemaVersion: 1, frozenAt: new Date().toISOString(),
  cases: imageValidationCases, commonChecks: commonValidationChecks,
  reviewValues: ['pass', 'fail', 'uncertain', 'not-visible'],
  rules: 'Any fail/uncertain in required visible checks prevents acceptance. Record natural crop as not-visible. No retuning or cherry-picking. One render per case, no repairs.',
  sourceHashes: Object.fromEntries(['image-engine.mjs', 'character-art.mjs', 'image-renderer.mjs'].map(name => [name, hash(path.join(root, '..', name))])),
  caseFileSha256: hash(path.join(root, 'image-validation-cases.mjs')),
  materialChecks, automaticModelCheck: false, qqDelivery: false, results: [],
};
const save = () => fs.writeFileSync(path.join(directory, 'evaluation.json'), JSON.stringify(plan, null, 2));
save();
console.log(JSON.stringify({ directory, cases: Object.keys(plan.cases) }));
for (const [name, item] of Object.entries(imageValidationCases)) {
  if (materialChecks[name].length) {
    plan.results.push({ caseName: name, state: 'blocked-missing-materials', missingFacets: materialChecks[name], accepted: false, manualReview: null });
    save();
    console.log(`Blocked ${name}: missing ${materialChecks[name].join(', ')}`);
    continue;
  }
  // Refuse mixing changed production sources into the same evaluation batch.
  for (const [file, expected] of Object.entries(plan.sourceHashes)) assert.equal(hash(path.join(root, '..', file)), expected, `Source changed: ${file}`);
  console.log(`Starting ${name}: ${item.title}`);
  const log = path.join(directory, name + '.log');
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'reference-combination-preview.mjs'), '--validation-set', '--case', name], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    child.stdout.on('data', bytes => { stdout += bytes; fs.appendFileSync(log, bytes); process.stdout.write(bytes); });
    child.stderr.on('data', bytes => fs.appendFileSync(log, bytes));
    child.once('error', reject);
    child.once('close', code => {
      const last = stdout.trim().split(/\r?\n/).at(-1);
      let output;
      try { output = JSON.parse(last); } catch {}
      resolve({ caseName: name, exitCode: code, log, report: output?.sandbox ? path.join(output.sandbox, 'preview-report.json') : null });
    });
  });
  result.manualReview = Object.fromEntries([...commonValidationChecks, ...item.specificChecks].map(key => [key, 'uncertain']));
  result.accepted = false;
  plan.results.push(result);
  save();
  // Rendering failure is retained, and stops this run instead of retrying.
  if (result.exitCode !== 0 || !result.report) { process.exitCode = 1; break; }
}
console.log(JSON.stringify({ evaluation: path.join(directory, 'evaluation.json'), attemptedRenders: plan.results.filter(item => item.report).length, reviewRequired: true }));
