import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { imageAcceptanceCases } from './image-acceptance-cases.mjs';

const work = import.meta.dirname;
const root = path.resolve(work, '../../..');
const destination = path.join(root, '生图测试/20261101');
const notesFile = path.join(destination, '人工检查.json');
const feedbackFile = path.join(destination, '用户验收.json');
const feedback = fs.existsSync(feedbackFile) ? JSON.parse(fs.readFileSync(feedbackFile, 'utf8')) : {};
const observations = fs.existsSync(notesFile) ? JSON.parse(fs.readFileSync(notesFile, 'utf8')) : {
  forest: '人物、女仆装和森林溪流可见，手掌抬起；嘴巴张开，未满足闭嘴微笑。',
  seaside: '海边、女仆装和闭嘴微笑可见；双手向外摊开，没有完全满足双手自然垂在身侧的要求。',
  reading: '捧书双手之外又出现一只挥手，合计三只手；视线未朝向书本，未满足要求。',
};
const oldSeeds = { forest: 20261101, seaside: 20261102, reading: 20261103 };
const reports = fs.readdirSync(work).filter(n => n.startsWith('reference-preview-')).flatMap(n => {
  try { const file = path.join(work, n, 'preview-report.json'); return [{ file, report: JSON.parse(fs.readFileSync(file, 'utf8')) }]; }
  catch { return []; }
});
fs.mkdirSync(destination, { recursive: true });
fs.writeFileSync(notesFile, JSON.stringify(observations, null, 2));
const results = [];
for (const [name, test] of Object.entries(imageAcceptanceCases)) {
  const seed = test.seed ?? oldSeeds[name];
  const matches = reports.filter(({ report }) => report.caseName === name && report.seed === seed && (!test.seed || report.liveModel) && !report.posePrimary && !report.compactPose && !report.structureConfig);
  const { file, report } = matches.at(-1) ?? {};
  const source = report?.images?.[0];
  const image = source ? `${name}.png` : null;
  let verification;
  if (source) {
    const output = path.join(destination, image);
    if (fs.existsSync(output) && !fs.readFileSync(output).equals(fs.readFileSync(source))) throw Error(`Refusing to overwrite a different image: ${output}`);
    fs.copyFileSync(source, output);
    if (fs.existsSync(source + '.verification.json')) {
      fs.copyFileSync(source + '.verification.json', path.join(destination, `${name}-verification.json`));
      verification = JSON.parse(fs.readFileSync(source + '.verification.json', 'utf8'));
    }
  }
  if (file) fs.copyFileSync(file, path.join(destination, `${name}-report.json`));
  results.push({ name, title: test.title, request: test.request, sceneInput: test.scene, seed: test.character === false ? null : seed,
    requestedSeed: seed, seedNote: test.character === false ? 'Non-character route used random seed -1; the preview seed override only applied to the FLUX2 route.' : 'Fixed seed applied to the character FLUX2 route.',
    coverage: test.coverage ?? ['Q版', '经典画风', name === 'reading' ? '读书' : name === 'forest' ? '挥手' : '自然站姿'],
    state: source ? 'rendered' : report ? 'no-image' : 'pending', image, source: source ?? null,
    elapsedSeconds: report ? Number((report.elapsedMs / 1000).toFixed(1)) : null,
    liveModel: report?.liveModel ?? false, automaticApproval: report?.automaticApproval ?? false,
    failedChecks: verification?.failedChecks ?? [], verificationFile: verification ? `${name}-verification.json` : null,
    actualScene: verification?.scene ?? null, error: report?.pipelineError ?? report?.rendererError ?? null,
    sha256: source ? crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex') : null,
    observation: observations[name] ?? (source ? '待人工看图；模型判定不代替你的验收。' : report ? '未生成图片，见失败原因。' : '等待运行。'),
    userFeedback: feedback[name]?.issue ?? null,
    userApproval: feedback[name]?.state ?? 'pending' });
}
const count = results.filter(r => r.image).length;
const liveCount = results.filter(r => r.image && r.liveModel).length;
fs.writeFileSync(path.join(destination, 'manifest.json'), JSON.stringify({
  generatedBy: 'project local renderer: FLUX2 for characters, DreamShaper LCM for non-character images',
  size: '512x512', qqSent: false, productionGalleryChanged: false,
  note: 'First three images use offline model substitutes; new cases use actual model prompt rewriting and visual verification. Failed-quality raw images remain visible. Model approval and manual/user approval are separate.', results,
}, null, 2));
const esc = s => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const status = r => r.userApproval === 'rejected' ? '**用户已判不合格**' : r.state === 'pending' ? '等待运行' : r.state === 'no-image' ? '未出图' : !r.liveModel ? '原图／离线核验替身' : r.automaticApproval ? '模型核验通过／待你验收' : '原图／模型未通过';
const prefix = '生图测试/20261101/';
let md = `# 生图试看合集\n\n更新：2026-11-01。当前有 **${count} 张实际生成的原图**，其中 ${liveCount} 张使用真实提示词整理和视觉核验；测试项目共 ${results.length} 项。\n\n点击“打开原图”可跳转到对应 PNG。新图均在隔离目录生成，未发送 QQ、未加入正式图库。前三张使用离线提示词和核验替身，后续新增案例使用项目现有模型真实整理提示词和核验。画错的原图也保留；模型通过不等于人工验收通过。\n\n## 覆盖范围\n\n| 功能 | 本轮安排 |\n| --- | --- |\n| 生成路线 | 角色 FLUX2 多参考图；非角色 DreamShaper LCM 的纯风景、静物 |\n| 角色比例与构图 | Q版、少女版、全身、半身、背面；缺素材的组合单列 |\n| 画风 | 经典、柔和手绘、清透动漫、赛璐璐、线稿、复古印刷、电影光影 |\n| 动作 | 挥手、自然站姿、读书、撑伞、合十、奔跑、跳跃、坐姿、比心、点赞、捧杯、叉腰、跳舞 |\n| 表情 | 微笑、开心、生气、惊讶、眨眼、害羞、疑惑、困倦、感动哭、得意、吃醋、认真、害怕、无奈、期待 |\n| 服装与配饰 | 女仆、汉服、校服、职业装、运动服、蕾丝裙、长裙；休闲装和樱花装缺口；眼镜围巾、蝴蝶结、图案；帽子项链背包缺口 |\n| 失败拦截 | 缺少专用素材时不出图；真实画面核验不通过时保留待审原图 |\n| 自动局部修嘴 | 另附历史修复前后对照，本轮批量原图未自动修嘴 |\n| 图库选图、QQ发送、取消和去重 | 属于流程功能，本轮未发 QQ；已有离线验证见检查方案 |\n\n这些案例覆盖功能类别，不代表每张素材和所有组合都已通过。被拦截或未运行的项目不计作成功出图。\n\n## 快速跳转\n\n| 编号 | 测试 | 图片 | 核验状态 | 耗时 |\n| --- | --- | --- | --- | --- |\n`;
results.forEach((r,i) => { md += `| ${i+1} | ${r.title} | ${r.image ? `[打开原图](${prefix}${r.image})` : '无图片'} | ${status(r)} | ${r.elapsedSeconds ?? '—'} 秒 |\n`; });
md += '\n## 逐图查看\n\n';
results.forEach((r,i) => {
  md += `### ${i+1}. ${r.title}\n\n- 要求：${r.request}\n- 覆盖：${r.coverage.join('、')}\n- 状态：${status(r)}\n- 初看记录：${r.observation}\n`;
  if (r.userFeedback) md += `- **用户指出、助手复查记录的问题：${r.userFeedback}**\n`;
  if (r.image) md += `- [打开原图](${prefix}${r.image}) · [渲染记录](${prefix}${r.name}-report.json)${r.verificationFile ? ` · [真实模型核验](${prefix}${r.verificationFile})` : ''}\n`;
  if (r.failedChecks.length) md += `- 模型未通过项：${r.failedChecks.join('、')}\n`;
  if (!r.image && r.error) md += `- 原因：${r.error.replaceAll('\n',' ').slice(0,900)}\n`;
  if (r.image) md += `\n[![${r.title}](${prefix}${r.image})](${prefix}${r.image})\n`;
  md += '\n';
});
md += `## 局部修嘴历史对照（非本轮新图）\n\n[修复前](companion/app/work/reference-preview-11f7106b/output/3a177270-c46b-4a99-ac4a-6a9eac17b4ed.png) · [修复后](companion/app/work/mouth-repairs/repair-XgmgGT/localized-output.png)\n\n历史记录：经复核区域修嘴并通过真实模型复检；不代表自动定位可靠。本轮所有新图保留原始生成结果，未套用旧坐标修嘴。\n`;
md = md.replace('# 生图试看合集\n', '# 生图试看合集\n\n**最新要求：[3、10、22、28、29颜色不对；17恢复袜子鞋款；少女形象移除](生图测试/20261101/形象偏好.md)。历史少女图仅留作测试记录。**\n');
if (fs.existsSync(path.join(destination, '配色服饰改进/配色服饰改进.md'))) md = md.replace('# 生图试看合集\n', '# 生图试看合集\n\n**[最新4张：配色与袜子鞋款对照，仍有未解决问题](生图测试/20261101/配色服饰改进/配色服饰改进.md)**\n');
fs.writeFileSync(path.join(root, '生图试看合集.md'), md);
if (fs.existsSync(path.join(destination, '七图结构改进/七图结构改进.md'))) {
  const file = path.join(root, '生图试看合集.md');
  const current = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, current.replace('# 生图试看合集\n', '# 生图试看合集\n\n**[最新：你指出的七张问题图，新旧对照](生图测试/20261101/七图结构改进/七图结构改进.md)**\n'));
}
if (fs.existsSync(path.join(destination, '肢体复查/肢体复查.md'))) {
  const file = path.join(root, '生图试看合集.md');
  const banner = '\n> **质量说明：本合集是待审测试图，不是合格成品库。已发现腿尾混淆、多余腿脚、缺手和手形异常；“模型核验通过”只表示当时模型的结果，不代表肢体合格。**\n\n[打开肢体专项复查](生图测试/20261101/肢体复查/肢体复查.md)\n';
  const current = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, current.replace('# 生图试看合集\n', '# 生图试看合集\n' + banner));
}
if (fs.existsSync(path.join(destination, '改进对照/改进对照.md'))) fs.appendFileSync(path.join(root, '生图试看合集.md'), '\n## 最新改进对照\n\n[打开读书与坐姿的原图对照，以及换装问题排查](生图测试/20261101/改进对照/改进对照.md)\n');
fs.writeFileSync(path.join(destination, '查看说明.md'), `# 生图试看合集\n\n[打开完整 Markdown 合集](../../生图试看合集.md)\n\n${results.filter(r=>r.image).map((r,i)=>`${i+1}. [${r.title}](${r.image}) — ${status(r)}`).join('\n\n')}\n`);
fs.writeFileSync(path.join(destination, 'index.html'), `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>生图测试</title><style>body{font-family:system-ui;background:#eff4fa;color:#182838;max-width:1500px;margin:32px auto;padding:0 20px}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:20px}article{background:white;border-radius:16px;padding:18px}img{width:100%;height:auto}p{line-height:1.6}</style><h1>生图试看合集 · ${count} 张</h1><p>主文档：<a href="../../生图试看合集.md">Markdown 合集</a>。前三张使用离线模型替身；新增案例真实调用提示词整理和视觉核验。原图未经局部修复，未发送 QQ。</p><main>${results.map((r,i)=>`<article><h2>${i+1}. ${esc(r.title)}</h2>${r.image?`<a href="${r.image}"><img src="${r.image}" alt="${esc(r.title)}"></a>`:'<p>尚无图片</p>'}<p>${esc(r.request)}</p><p>${esc(status(r))} · ${r.elapsedSeconds??'—'} 秒</p><p>${esc(r.observation)}</p>${!r.image&&r.error?`<p>${esc(r.error.slice(0,900))}</p>`:''}</article>`).join('')}</main></html>`);
console.log(JSON.stringify({ markdown: path.join(root,'生图试看合集.md'), images: count, liveImages: liveCount, cases: results.length, pending: results.filter(r=>r.state==='pending').length }));
