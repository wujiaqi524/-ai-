import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { imageCoverageCases } from './image-coverage-cases.mjs';
import { isCharacterArt, selectCommunityReference } from '../character-art.mjs';

const root = import.meta.dirname;
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function writeSummary(directory, plan) {
  const link = file => path.relative(directory, file).replaceAll('\\', '/');
  const lines = ['# 分类生图测试图片索引', '', '这是覆盖基线，尚非最终验收。原图、参数记录均可点击；没有出图的案例明确记为无图片。', '',
    '| 案例 | 请求 | 测试原图 | 参数和质检 | 自动结论 | 人工结论 |', '| --- | --- | --- | --- | --- | --- |'];
  const reviews = fs.existsSync(path.join(directory, 'manual-review.json')) ? JSON.parse(fs.readFileSync(path.join(directory, 'manual-review.json'))) : {};
  for (const result of plan.results) {
    const item = plan.cases[result.id];
    const review = reviews[result.id];
    const images = result.images?.map(file => `[打开原图](${link(file)})`).join('、') || '无图片';
    const records = result.renderRecords?.map(file => `[参数记录](${link(file)})`).join('、') || '';
    lines.push(`| ${result.id}：${item.title} | ${item.request} | ${images} | ${records} ${result.report ? `[完整记录](${link(result.report)})` : ''} | ${result.automaticApproval ? '真实模型通过' : result.images?.length ? '真实模型未通过' : result.state ?? '失败'} | ${review?.conclusion ?? '待查看'} |`);
  }
  lines.push('', '每个案例固定一次，不自动重抽。在线提示词整理保持固定英文场景，真实视觉模型核验启用；因此不代表聊天端到端验收。未发送 QQ、未写正式图库。');
  fs.writeFileSync(path.join(directory, '图片测试索引.md'), lines.join('\n') + '\n');
}
if (process.argv[2] === '--refresh') {
  const directory = path.resolve(process.argv[3]);
  assert.ok(directory.startsWith(root + path.sep), 'Summary directory must be inside work');
  const plan = JSON.parse(fs.readFileSync(path.join(directory, 'coverage.json')));
  writeSummary(directory, plan);
  process.exit(0);
}
const ids = process.argv.slice(2);
assert.ok(ids.length && ids.every(id => Object.hasOwn(imageCoverageCases, id)), 'Specify coverage case IDs');
const directory = path.join(root, 'coverage-batch-' + crypto.randomUUID().slice(0, 8));
fs.mkdirSync(directory);
const sources = ['../image-engine.mjs', '../character-art.mjs', '../image-renderer.mjs', 'reference-combination-preview.mjs', 'image-coverage-cases.mjs'];
const plan = { createdAt: new Date().toISOString(), phase: 'coverage baseline',
  cases: Object.fromEntries(ids.map(id => [id, imageCoverageCases[id]])),
  sourceHashes: Object.fromEntries(sources.map(file => [file, hash(fs.readFileSync(path.join(root, file)))])), results: [] };
const save = () => { fs.writeFileSync(path.join(directory, 'coverage.json'), JSON.stringify(plan, null, 2)); writeSummary(directory, plan); };
save();
console.log(JSON.stringify({ directory, ids }));
for (const id of ids) {
  for (const [file, expected] of Object.entries(plan.sourceHashes)) assert.equal(hash(fs.readFileSync(path.join(root, file))), expected, `Source changed: ${file}`);
  const item = plan.cases[id];
  const result = { id, images: [], renderRecords: [] };
  if (isCharacterArt(item.request) !== item.character) result.state = 'route-mismatch';
  else if (item.character) {
    const materials = selectCommunityReference(item.request);
    if (materials.missingFacets.length) { result.state = 'missing-materials'; result.missingFacets = materials.missingFacets; }
  }
  if (!result.state) {
    result.log = path.join(directory, id + '.log');
    console.log(`Starting ${id}`);
    const execution = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(root, 'reference-combination-preview.mjs'), '--coverage-set', '--case', id, '--seed', String(item.seed), '--live-model', '--frozen-scene'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      child.stdout.on('data', bytes => { stdout += bytes; fs.appendFileSync(result.log, bytes); process.stdout.write(bytes); });
      child.stderr.on('data', bytes => fs.appendFileSync(result.log, bytes));
      child.once('error', reject);
      child.once('close', exitCode => {
        let output;
        try { output = JSON.parse(stdout.trim().split(/\r?\n/).at(-1)); } catch {}
        resolve({ exitCode, sandbox: output?.sandbox });
      });
    });
    result.exitCode = execution.exitCode;
    if (execution.sandbox) {
      result.report = path.join(execution.sandbox, 'preview-report.json');
      const report = JSON.parse(fs.readFileSync(result.report));
      result.images = report.images;
      result.renderRecords = report.renderRecords;
      result.automaticApproval = report.automaticApproval;
      result.pipelineError = report.pipelineError;
      result.imageHashes = Object.fromEntries(result.images.map(file => [file, hash(fs.readFileSync(file))]));
    }
  }
  plan.results.push(result);
  save();
  // Missing materials are recorded; a renderer failure stops GPU work.
  if (result.exitCode != null && (result.exitCode !== 0 || !result.images.length)) { process.exitCode = 1; break; }
}
console.log(JSON.stringify({ index: path.join(directory, '图片测试索引.md') }));
