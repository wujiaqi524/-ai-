// Read local reference data and write review evidence only. Never render or send.
import fs from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { buildImageCapabilities } from '../image-capabilities.mjs';
import { imageEngineStatus } from '../image-engine.mjs';
const directory = 'docs/review-20261129/i-02';
const began = performance.now();
const facts = buildImageCapabilities({ engine: imageEngineStatus() });
if (facts.state !== 'available' || facts.cases.length !== 8) throw Error('Reference audit unavailable');
const firstMs = Math.round(performance.now() - began);
const warmed = performance.now(); buildImageCapabilities({ engine: imageEngineStatus() });
const warmedMs = Math.round(performance.now() - warmed);
const digest = async file => createHash('sha256').update(await fs.readFile(file)).digest('hex');
const summary = { checkedAt: new Date().toISOString(), version: facts.version,
  activeAssets: facts.inventory.length, missingFiles: facts.inventory.filter(item => !item.exists).length,
  candidates: facts.cases.filter(item => item.canAttempt).length,
  reviewedPresets: facts.cases.filter(item => item.materialsReviewed).length,
  verifiedSamples: facts.cases.filter(item => item.sampleVerified).length,
  gaps: facts.cases.filter(item => !item.referencesPresent).map(({ id, label, missing }) => ({ id, label, missing })),
  legacyGarmentKindReviews: facts.inventory.filter(item => item.legacyGarmentReview?.state === 'matched-kind-only').length,
  firstAuditMs: firstMs, warmedAuditMs: warmedMs, newApprovalsWritten: 0, newImagesGenerated: 0, qqSends: 0,
  referenceCatalogSha256: await digest('companion/app/image-engine/references/90_管理/community/community-assets.json'),
  reviewRegistrySha256: await digest('companion/app/image-engine/reference-reviews.json') };
await fs.mkdir(directory, { recursive: true });
await fs.writeFile(`${directory}/capability-snapshot.json`, JSON.stringify(facts, null, 2) + '\n');
await fs.writeFile(`${directory}/reference-inventory.json`, JSON.stringify({ version: facts.version,
  checkedAt: summary.checkedAt, inventory: facts.inventory }, null, 2) + '\n');
await fs.writeFile(`${directory}/audit-summary.json`, JSON.stringify(summary, null, 2) + '\n');
const rows = facts.cases.map(item => `| ${item.label} | ${item.engineReady ? '就绪' : '未就绪'} | ${item.referencesPresent ? '有候选' : '缺：' + item.missing.join('、')} | ${item.materialsReviewed ? '已审阅' : '未完成'} | ${item.sampleVerified ? '固定组合通过' : '未验证'} | ${item.pendingReview.join('、') || '—'} |`);
const matrix = `# 图片素材覆盖矩阵\n\n核查日期：2026-11-30，北京时间。模型就绪、候选存在、完整审阅、样图验证分别记录，不互相替代。\n\n`
  + '| 常用请求 | 引擎 | 实际参考 | 完整审阅 | 样图 | 待审维度 |\n| --- | --- | --- | --- | --- | --- |\n' + rows.join('\n')
  + `\n\n当前正式登记${summary.activeAssets}项，文件缺失${summary.missingFiles}项。${summary.candidates}类有可尝试的候选组合，完整审阅和固定样图通过均为${summary.reviewedPresets}/${summary.verifiedSamples}；“有候选”不能写成“保证画好”。已有${summary.legacyGarmentKindReviews}项运动短裤形制摘要审阅，只证明服装种类，不扩展为整张服装或姿势通过。\n\n`
  + '少女绘图形态保持停用；风景和静物使用独立模型通道。八类之外的构图、衣服或动作组合不因相近标签自动获得保证。\n\n'
  + '[逐项素材与摘要](reference-inventory.json)保留相对文件、来源、用途和各维度审阅状态；[完整快照](capability-snapshot.json)保留选择关系；[核查统计](audit-summary.json)记录清单摘要及只读核查耗时。本次没有新审图、生成样图或QQ发送。\n';
await fs.writeFile(`${directory}/素材覆盖矩阵.md`, matrix);
console.log(JSON.stringify(summary, null, 2));
