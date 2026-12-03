import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const work = import.meta.dirname;
const out = path.resolve(work, '../../../生图测试/20261101/改进对照');
fs.mkdirSync(out, { recursive: true });
const entries = [
  ['reading-face', 'reference-preview-e4ecfce0', '读书：动作主参考加局部表情，仍有三只手，失败。'],
  ['reading-compact', 'reference-preview-d5dc7544', '读书：精简为动作图与场景图，第三只手消失；但发色偏灰、眼睛变成眨眼，整体未通过。'],
  ['sitting-exploratory', 'reference-preview-90b8a64c', '坐姿探索：只有两只脚，模型核验通过；种子为20261110，与旧图不同，不能当成单变量对照。'],
  ['sitting-matched', 'reference-preview-109c7984', '坐姿复测：与旧图相同种子20261112，多余腿脚消失；眼睛完全闭合，眼眉表情不符，整体未通过。'],
];
const results = [];
for (const [name, directory, observation] of entries) {
  const report = JSON.parse(fs.readFileSync(path.join(work, directory, 'preview-report.json'), 'utf8'));
  const source = report.images[0];
  const image = `${name}.png`;
  const bytes = fs.readFileSync(source);
  const destination = path.join(out, image);
  if (fs.existsSync(destination) && !fs.readFileSync(destination).equals(bytes)) throw Error('Existing comparison differs');
  fs.writeFileSync(destination, bytes);
  const verification = JSON.parse(fs.readFileSync(source + '.verification.json', 'utf8'));
  fs.copyFileSync(source + '.verification.json', path.join(out, `${name}-verification.json`));
  fs.copyFileSync(path.join(work, directory, 'preview-report.json'), path.join(out, `${name}-report.json`));
  results.push({ name, image, source, seed: report.seed, elapsedSeconds: +(report.elapsedMs / 1000).toFixed(1),
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'), automaticApproval: report.automaticApproval,
    failedChecks: verification.failedChecks, observation });
}
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ results, productionEnabled: false, qqSent: false }, null, 2));
fs.writeFileSync(path.join(out, '改进对照.md'), `# 多手多脚与换装：本轮改进对照\n\n[返回完整合集](../../../生图试看合集.md)\n\n本轮新增 **4 张隔离实验图**，逐张看过。两张精简参考图改善了多手、多脚，但不能说整体质量已通过。本轮未重启服务、未发送 QQ、未把实验策略接入正式生图。\n\n## 读书前后对照\n\n| 旧图：三只手 | 新图：双手捧书 |\n| --- | --- |\n| [![旧图](../reading.png)](../reading.png) | [![新图](reading-compact.png)](reading-compact.png) |\n\n同样请求、种子20261103、512×512、4步、相同英文场景和本地模型。实验减少参考图并缩短渲染提示，因此是组合策略对照，不是单一参数实验。旧图使用离线核验替身，新图真实核验；不能直接比较两次模型通过率。\n\n结果：第三只手消失，仍然没有朝书本看，发色偏灰、单眼眨眼，模型未放行。\n\n[中间失败方案：加表情脸部裁切仍有三只手](reading-face.png)。\n\n## 坐姿前后对照\n\n| 旧图：多出一组腿脚 | 相同种子新图：两只脚 |\n| --- | --- |\n| [![旧图](../sit-sleepy.png)](../sit-sleepy.png) | [![新图](sitting-matched.png)](sitting-matched.png) |\n\n种子20261112，相同原始请求、冻结的旧英文场景、512×512、4步和本地模型；修改参考组合与渲染提示。新图身体结构和肢体数量检查通过，但眼眉表情检查失败，仍不是合格成品。\n\n[另一个种子的探索图：模型核验通过](sitting-exploratory.png)。它的种子为20261110，不能作为旧图的相同种子对照；也不能靠一张通过图宣称方案稳定。\n\n## 换装问题：已修复的代码与仍缺的素材\n\n- **已修复校服参考误选**：校服规则原来带“只取服饰参考”这类通用标签，误把长裙图当校服。移除通用标签后，没有校服专用素材会明确拦截，不再拿长裙冒充。樱花装的同类规则一并收紧。\n- **蕾丝裙参考本身含女仆装**：实际查看原素材，是带围裙的女仆蕾丝裙三视图。当前库缺少可支持“非女仆蕾丝裙”的明确素材，不能靠修改一句提示词宣称已解决。\n- 当前没有新增或替换原始素材。已生成的校服失败图保留供对照。\n\n## 实验明细\n\n${results.map(r=>`### ${r.name}\n\n${r.observation}\n\n- [打开原图](${r.image}) · [渲染报告](${r.name}-report.json) · [真实模型核验](${r.name}-verification.json)\n- 耗时：${r.elapsedSeconds} 秒；种子：${r.seed}；模型放行：${r.automaticApproval ? '是' : '否'}。\n- 未通过项：${r.failedChecks.join('、') || '无'}。\n`).join('\n')}\n## 验证与下一步\n\n本轮素材匹配与画面核验相关回归测试8项全部通过。回归测试验证误选修复，不证明生成画面合格。动作优先策略只留在隔离预览入口；后续需要在保留身份配色和准确表情的同时验证多种子与不同场景，再决定是否用于正式流程。\n`);
console.log(JSON.stringify({ out, images: results.length }));
