import fs from 'node:fs';
import path from 'node:path';
const directory = path.resolve(import.meta.dirname, '../../../生图测试/20261101/配色服饰改进');
const results = JSON.parse(fs.readFileSync(path.join(directory, 'results.json'), 'utf8'));
const observations = {
  reading: '主体发色比上一轮更接近深蓝，仍需用户确认发梢颜色。双手捧书可辨，未见第三只手，双脚与尾巴分开；视线仍偏向镜头，不能据模型放行断言阅读视线已正确。',
  'run-happy': '用户明确指出衣服和腿都不对，本图不合格。参考为黄色上衣、白色短裤，测试提示却误写成藏蓝配色，导致换装错误；后腿从短裤到膝盖、脚踝的连接不清，不能因两只鞋可见就判断腿部正确。发色及手形仍有问题。',
  'jealous-accessories': '白色蕾丝短袜、藏蓝搭带鞋和外侧金色蝴蝶结已画回，眼镜及颈部围巾可见。但发中段仍偏浅青，两侧手指呈尖片且连接不自然，尚不合格。',
  'jump-happy': '用户明确指出衣服和腿都不对，本图不合格。参考为黄色上衣、白色短裤，测试提示误写成藏蓝配色；抬腿的髋、膝、踝连接和比例需重做。头顶缺少弯曲呆毛，发色及手形也未解决。',
};
fs.writeFileSync(path.join(directory, '人工观察.json'), JSON.stringify(observations, null, 2));
let md = '# 配色与袜子鞋款：本轮对照\n\n[返回原合集](../../../生图试看合集.md) · [用户要求](../形象偏好.md)\n\n本轮实际生成4张Q版图，使用项目本地FLUX2渲染及真实模型核验。单张Q版正面参考，增加明确发色分布、袜子及鞋款提示；这是重新生成实验，不是局部修图。原图保留，未发送QQ、未加入正式图库。28、29属于已弃用的少女形象，仅保留问题记录，不再重新生成。\n\n**3、10、22、28、29的颜色是用户指出的问题，不是已认可的颜色。以下新图均待用户验收；本轮尚未全部修好。**\n\n';
for (const r of results) {
  const verification = JSON.parse(fs.readFileSync(path.join(directory, r.name + '-verification.json'), 'utf8'));
  md += `## 原编号 ${r.number}\n\n| 原问题图 | 本轮新图 |\n| --- | --- |\n| [![原图](../${r.name}.png)](../${r.name}.png) | [![新图](${r.image})](${r.image}) |\n\n- 人工检查：${observations[r.name]}\n- 模型核验：${r.automaticApproval ? '放行，仍待用户确认；人工观察存在上述限制' : '未放行'}。${verification.failedChecks?.length ? '未通过项：' + verification.failedChecks.join('、') + '。' : ''}\n- [打开新图](${r.image}) · [渲染报告](${r.name}-report.json) · [模型核验](${r.name}-verification.json) · [实际参考及提示](${r.name}-config.json)\n\n`;
}
fs.writeFileSync(path.join(directory, '配色服饰改进.md'), md);
console.log(JSON.stringify({ images: results.length, modelPassed: results.filter(r => r.automaticApproval).length, userAccepted: 0 }));
