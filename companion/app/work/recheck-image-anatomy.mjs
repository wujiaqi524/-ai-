import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { requestModel } from '../model-request.mjs';

const root = path.resolve(import.meta.dirname, '../../..');
const directory = path.join(root, '生图测试/20261101');
const out = path.join(directory, '肢体复查');
fs.mkdirSync(out, { recursive: true });
const main = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8')).results;
const comparisons = JSON.parse(fs.readFileSync(path.join(directory, '改进对照/manifest.json'), 'utf8')).results;
const cases = [
  ...main.filter(r => r.image && !['landscape', 'still-life'].includes(r.name)).map(r => ({ name: r.name, title: r.title, file: path.join(directory, r.image), oldApproval: r.automaticApproval })),
  ...comparisons.map(r => ({ name: r.name, title: r.name, file: path.join(directory, '改进对照', r.image), oldApproval: r.automaticApproval })),
];
const prompt = `独立肢体质检。只看这一张实际成图，不提供生成要求、参考图或旧判定，禁止脑补被袖子/裙子/尾巴遮住的肢体。按画面左右逐一追踪肩→上臂→肘→腕→掌，骨盆→大腿→膝→小腿→脚，以及从骨盆后长出的独立鲸尾。尤其检查：两只手拿物又多出挥手、抱膝两脚之外裙下又有两脚、一只脚被鲸尾代替、袖口空了而没有手、手掌像鱼鳍或肉团、拇指反接/手腕扭曲/手指粘连。Q版允许简化手指，但必须是可辨的手，不允许因为可爱就忽略畸形。看不清或遮挡导致连接无法确认时标uncertain，不判通过。用JSON输出 {"hands":数量或null,"legs":数量或null,"feet":数量或null,"tails":数量或null,"leftArm":"画面左侧连接证据，25字内","rightArm":"画面右侧连接证据，25字内","lowerBody":"逐条腿脚和尾巴连接证据，50字内","armConnectionsOk":布尔,"legConnectionsOk":布尔,"tailIndependent":布尔,"handsNatural":布尔,"uncertain":布尔,"defects":["具体问题，单项30字内"]}。只报告可见证据；不能用一段总体好看来代替数肢体。`;
const results = [];
const confirmedProblems = {
  reading: '人工已见捧书双手之外有第三只挥手，本次模型漏判。',
  'reading-face': '人工已见捧书双手之外有第三只挥手，本次模型漏判。',
  'sit-sleepy': '人工已见抱膝两脚之外裙下还有两脚，合计四脚。',
  'jealous-accessories': '画面左侧袖口没有可辨的手；不可脑补隐藏手后放行。',
  'run-happy': '后侧腿脚与鲸尾交叠，独立连接不清；按不合格保留。',
  'jump-happy': '后侧腿脚与鲸尾轮廓混淆，手形异常；按不合格保留。',
};
let next = 0;
async function worker() {
  while (next < cases.length) {
    const item = cases[next++];
    const file = path.join(out, item.name + '.json');
    const bytes = fs.readFileSync(item.file);
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    let result;
    if (fs.existsSync(file)) {
      const previous = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (previous.sha256 === sha256 && previous.prompt === prompt) result = previous;
    }
    if (!result) {
      result = { ...item, sha256, prompt, reviewedAt: new Date().toISOString(), passed: false };
      try {
        const raw = await requestModel([{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: 'data:image/png;base64,' + bytes.toString('base64') } }] }], { json: true, maxTokens: 900, timeout: 30000 });
        result.raw = raw;
        const verdict = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/gu, ''));
        result.verdict = verdict;
        result.passed = verdict.hands === 2 && verdict.legs === 2 && verdict.feet === 2 && verdict.tails === 1
          && ['armConnectionsOk', 'legConnectionsOk', 'tailIndependent', 'handsNatural'].every(key => verdict[key] === true)
          && verdict.uncertain === false && Array.isArray(verdict.defects) && verdict.defects.length === 0
          && ['leftArm', 'rightArm', 'lowerBody'].every(key => typeof verdict[key] === 'string' && verdict[key].trim());
      } catch (error) { result.error = error.message; }
      fs.writeFileSync(file, JSON.stringify(result, null, 2));
    }
    results.push(result);
    console.log(`${results.length}/${cases.length} ${item.name}: ${result.passed ? 'review-pass' : 'reject-or-uncertain'}`);
  }
}
await Promise.all([worker(), worker()]);
results.sort((a,b) => cases.findIndex(c=>c.name===a.name) - cases.findIndex(c=>c.name===b.name));
for (const result of results) {
  result.manualProblem = confirmedProblems[result.name] ?? null;
  result.modelMissedKnownProblem = result.passed && !!result.manualProblem;
  // A model pass cannot erase a visually identified defect.
  result.reviewStatus = result.manualProblem ? '人工已标不合格' : !result.passed ? '模型检出问题或不确定' : '模型未检出，仍待人工验收';
}
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ productionEnabled: false, results }, null, 2));
const link = file => path.relative(out, file).replaceAll('\\','/');
const md = `# 肢体专项复查\n\n[返回合集](../../../生图试看合集.md)\n\n本轮对 ${results.length} 张角色图做独立肢体复查，输入仅为实际成图，不附原参考、生成提示或旧核验结论。要求逐一数手、腿、脚、尾巴，并检查连接和手形；无法确定按不通过记录。本次未重新生图、未发送QQ。\n\n**这仍是模型检查，不代表人工验收。用户指出的结构问题优先保留，不会因模型再次放行而改成合格。**\n\n| 图片 | 独立复查 | 手/腿/脚/尾巴 | 具体问题 |\n| --- | --- | --- | --- |\n${results.map(r=>`| [${r.title}](${link(r.file)}) | ${r.passed?'模型本次未检出问题，仍待人工验收':'不通过或不确定'} | ${r.verdict ? [r.verdict.hands,r.verdict.legs,r.verdict.feet,r.verdict.tails].map(n=>n??'?').join('/') : '未取得有效结果'} | ${(r.verdict?.defects?.join('；') || r.error || (r.verdict?.uncertain ? '连接或可见性不确定' : r.passed ? '未检出；不保证无缺陷' : '数量、连接或手形未全通过')).replaceAll('|','/').replaceAll('\n',' ')} |`).join('\n')}\n\n## 检查依据\n\n${results.map(r=>`### ${r.title}\n\n[打开原图](${link(r.file)}) · [完整复查记录](${r.name}.json)\n\n- 画面左侧手臂：${r.verdict?.leftArm??'没有有效结果'}\n- 画面右侧手臂：${r.verdict?.rightArm??'没有有效结果'}\n- 腿脚与尾巴：${r.verdict?.lowerBody??'没有有效结果'}\n- 原核验放行：${r.oldApproval?'是':'否'}；本次专项复查：${r.passed?'未检出问题，待人工确认':'不通过或不确定'}。\n`).join('\n')}\n专项复查尚未接入正式发送门槛；不能据此宣称正式流程已修复。\n`;
const manualSection = `\n## 人工已发现的问题（优先于下方模型结果）\n\n${results.filter(r=>r.manualProblem).map(r=>`- [${r.title}](${link(r.file)})：${r.manualProblem} ${r.modelMissedKnownProblem ? '**本次模型仍误放行，人工不合格结论保留。**' : ''}`).join('\n')}\n\n本次独立复查对 ${results.filter(r=>r.modelMissedKnownProblem).length} 张已人工标出结构问题的图片仍未拦住。因此不将本工具直接接入生产并宣称质量问题已解决。下方表格仅为模型原始判断。\n`;
fs.writeFileSync(path.join(out, '肢体复查.md'), md.replace('# 肢体专项复查\n', '# 肢体专项复查\n' + manualSection));
console.log(JSON.stringify({ total: results.length, modelReviewPassed: results.filter(r=>r.passed).length, rejectedOrUncertain:results.filter(r=>!r.passed).length }));
