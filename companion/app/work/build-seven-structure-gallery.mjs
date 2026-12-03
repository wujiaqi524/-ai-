import fs from 'node:fs';
import path from 'node:path';
const directory=path.resolve(import.meta.dirname,'../../../生图测试/20261101/七图结构改进');
const results=JSON.parse(fs.readFileSync(path.join(directory,'results.json'),'utf8'));
const notesFile=path.join(directory,'人工观察.json');
const notes=fs.existsSync(notesFile)?JSON.parse(fs.readFileSync(notesFile,'utf8')):{};
const md=`# 七张问题图：结构改进对照\n\n[返回原合集](../../../生图试看合集.md)\n\n针对你指出的 **3、10、12、17、22、28、29** 号重新生成，原图与原编号保留。每张固定原种子、相同本地模型、512×512和4步；改为单张身体参考及更短的具体渲染提示，因此属于组合策略实验，不是单变量对照。场景整理使用固定离线文本，画面核验真实调用项目现有模型。\n\n目标是先减少多肢体、缺手、腿尾混淆；同时检查服装、表情和配色有没有退步。**模型放行不代表你已验收，也不保证肢体正确。** 本轮未发送QQ、未写正式图库、未启用自动修复。\n\n| 原编号 | 新图 | 人工观察 |\n| --- | --- | --- |\n${results.map(r=>`| ${r.number} · ${r.title} | ${r.image?`[打开新图](${r.image})`:'未出图'} | ${notes[r.name]??'等待逐张查看'} |`).join('\n')}\n\n${results.map(r=>`## ${r.number}. ${r.title}\n\n| 原问题图 | 本轮新图 |\n| --- | --- |\n| [![原图](${r.original})](${r.original}) | ${r.image?`[![新图](${r.image})](${r.image})`:'未出图'} |\n\n- 人工观察：${notes[r.name]??'等待逐张查看，暂不宣称修复成功。'}\n- 模型核验：${r.automaticApproval?'本次放行，仍待人工和用户验收':'未放行或未完成'}；耗时：${r.elapsedSeconds}秒。\n- [本轮渲染报告](${r.name}-report.json) · [实际参考与渲染提示](${r.name}-config.json)${fs.existsSync(path.join(directory,r.name+'-verification.json'))?` · [模型核验记录](${r.name}-verification.json)`:''}\n`).join('\n')}\n完整结论以逐图人工观察为准。未解决的图片不计入合格成品。\n`;
fs.writeFileSync(path.join(directory,'七图结构改进.md'),md.replace('# 七张问题图：结构改进对照\n', '# 七张问题图：结构改进对照\n\n**后续以[用户最新偏好](../形象偏好.md)为准：3、10、22、28、29的颜色不对，需要修正；17恢复袜子和鞋款。这套少女形象已移除，以下少女图仅作历史问题记录。**\n'));
console.log(JSON.stringify({images:results.filter(r=>r.image).length,reviewed:results.filter(r=>notes[r.name]).length,markdown:path.join(directory,'七图结构改进.md')}));
