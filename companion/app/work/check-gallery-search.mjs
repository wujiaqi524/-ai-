import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { scanGallery } from '../gallery-index.mjs';
import { shortlistPortraits, portraitChoice } from '../gallery-search.mjs';
globalThis.fetch = () => { throw Error('Live network forbidden'); };
const app = 'E:/NimuQDock-dsh/companion/app';
const catalog = JSON.parse(fs.readFileSync(path.join(app, 'image-catalog.json'), 'utf8'));
const inventory = await scanGallery();
const files = inventory.records.filter(record => ['ready', 'duplicate'].includes(record.status) && catalog[record.file]?.stamp === record.stamp).map(record => record.file);
const cases = [
  ['晚安', '我要睡了，发张晚安图', /睡|被窝|枕|闭眼/u],
  ['吃饭', '我饿了，来张吃饭的图', /饭|吃|碗/u],
  ['安慰', '我心情不好，发张图抱抱安慰我', /抱|爱心|陪伴|关心|安慰/u],
  ['夸奖', '你真棒，来张回应夸奖的图', /笑|开心|欢呼|庆祝|爱心|夸/u],
  ['游戏', '想开黑，发张你打游戏的图', /游戏|手柄/u],
  ['海边', '来张你在海边度假的图', /海|泳|沙滩/u],
  ['具体服装', '来张穿水手服的图', /水手服/u],
];
const baselineChars = JSON.stringify(files.map((file, i) => ({ id: 'p' + i, description: catalog[file].description }))).length;
const results = [];
for (const [name, request, expected] of cases) {
  const selected = shortlistPortraits(request, files, catalog);
  const choices = selected.map((file, i) => portraitChoice(catalog[file], 'p' + i));
  const payloadChars = JSON.stringify(choices).length;
  const relevantTop5 = choices.slice(0, 5).filter(choice => expected.test(choice.description + choice.tags.join(' '))).length;
  assert.ok(relevantTop5 > 0, name + ': no relevant image in top five');
  assert.ok(selected.length <= 24); assert.ok(payloadChars < baselineChars * 0.4, name + ': payload not reduced enough');
  results.push({ name, request, candidates: choices.length, relevantTop5, payloadChars, reductionPercent: Math.round((1 - payloadChars / baselineChars) * 100),
    top5: selected.slice(0, 5).map(file => ({ file: path.relative(inventory.root, file), description: catalog[file].description, chatUses: catalog[file].chatUses })) });
}
const report = { createdAt: new Date().toISOString(), mode: 'offline retrieval evaluation; no model or message calls', understoodFiles: files.length,
  baselineChars, results, note: '字符数对比不是实测token；这里只验证候选召回，模型最终选图仍需上线后观察。' };
fs.writeFileSync(path.join(app, 'work/gallery-search-report.json'), JSON.stringify(report, null, 2), 'utf8');
console.log(JSON.stringify({ understoodFiles: files.length, baselineChars, cases: results.map(({ name, candidates, relevantTop5, payloadChars, reductionPercent }) => ({ name, candidates, relevantTop5, payloadChars, reductionPercent })) }));
