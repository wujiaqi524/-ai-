// Aggregate every batch without treating material preflight as image acceptance.
import fs from 'node:fs';
import path from 'node:path';
import { imageCoverageCases } from './image-coverage-cases.mjs';

const root = import.meta.dirname;
const workspace = path.resolve(root, '../../..');
const batches = fs.readdirSync(root, { withFileTypes: true })
  .filter(item => item.isDirectory() && item.name.startsWith('coverage-batch-'))
  .map(item => path.join(root, item.name)).filter(directory => fs.existsSync(path.join(directory, 'coverage.json')));
const summary = { createdAt: new Date().toISOString(), scope: '14 classification baseline cases; animals excluded by user; does not cover every project function', excludedCaseIds: ['noncharacter-animal'], cases: [] };
const relative = file => path.relative(workspace, file).replaceAll('\\', '/');
const lines = ['# 生图分类测试图片索引', '', '每类原图均可点击。通过仅指该案例，不代表整类或全部功能完善；旧批次不覆盖删除。待测项目明确保留，最终验收另做版本核对。', '',
  '当前范围：7 种 Q 版画风、5 种换装、纯风景和静物，共 14 个分类基线。动物按用户要求排除，历史动物记录不计入本索引统计。', '',
  '| 案例 | 原图直达 | 人工结论 | 参数/真实质检与批次 |', '| --- | --- | --- | --- |'];
for (const [id, item] of Object.entries(imageCoverageCases)) {
  const entry = { id, title: item.title, request: item.request, coverage: item.coverage, runs: [] };
  for (const directory of batches) {
    const batchFile = path.join(directory, 'coverage.json');
    const batch = JSON.parse(fs.readFileSync(batchFile));
    const reviewFile = path.join(directory, 'manual-review.json');
    const reviews = fs.existsSync(reviewFile) ? JSON.parse(fs.readFileSync(reviewFile)) : {};
    for (const result of batch.results.filter(result => result.id === id)) {
      entry.runs.push({ batchFile, createdAt: batch.createdAt, sourceHashes: batch.sourceHashes,
        images: result.images, imageHashes: result.imageHashes, report: result.report,
        automaticApproval: result.automaticApproval, manualReview: reviews[id] ?? null });
      const pictures = result.images?.map(file => `[打开原图](${relative(file)})`).join('、') || '无图片';
      const evidence = result.report ? `[参数与质检](${relative(result.report)}) / ` : '';
      lines.push(`| ${id}：${item.title} | ${pictures} | ${reviews[id]?.conclusion ?? '待人工检查'} | ${evidence}[批次](${relative(path.join(directory, '图片测试索引.md'))}) |`);
    }
  }
  entry.state = entry.runs.length ? 'tested-or-in-progress' : 'pending';
  if (!entry.runs.length) lines.push(`| ${id}：${item.title} | 待测，无图片 | 待测 | 固定案例，尚未生成 |`);
  summary.cases.push(entry);
}
summary.counts = {
  planned: summary.cases.length,
  generatedCases: summary.cases.filter(item => item.runs.some(run => run.images?.length)).length,
  pending: summary.cases.filter(item => !item.runs.length).length,
  manuallyAcceptedRuns: summary.cases.flatMap(item => item.runs).filter(run => run.manualReview?.accepted === true).length,
  manuallyRejectedRuns: summary.cases.flatMap(item => item.runs).filter(run => run.manualReview?.accepted === false).length,
};
lines.push('', '汇总数字：`' + JSON.stringify(summary.counts) + '`。按案例和运行分别计数，不估算模型总体成功率。', '', '完整机器记录：[image-coverage-summary.json](companion/app/work/image-coverage-summary.json)。');
fs.writeFileSync(path.join(root, 'image-coverage-summary.json'), JSON.stringify(summary, null, 2));
fs.writeFileSync(path.join(workspace, '生图分类测试索引.md'), lines.join('\n') + '\n');
console.log(JSON.stringify(summary.counts));
