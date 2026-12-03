// Diagnostic only: no reference images, generation, delivery or production policy change.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
import { requestModel } from '../model-request.mjs';

const root = import.meta.dirname;
const directory = path.join(root, 'garment-actual-only-' + crypto.randomUUID().slice(0, 8));
fs.mkdirSync(directory);
const rows = [
  { id: 'actual-skirt-required-skirt', file: 'reference-preview-51a464fe/previews/26aa69b1-858a-439f-a681-b276d9a737a3.png', requirement: { kind: 'skirt', length: null }, expected: true },
  { id: 'actual-shorts-required-skirt', file: 'reference-preview-dce1c712/previews/48999cae-be6d-4aef-a3a1-832691c2c4cd.png', requirement: { kind: 'skirt', length: null }, expected: false },
  { id: 'short-dress-required-ankle', file: 'reference-preview-1029f95e/previews/b07745bb-99ae-4ec4-9a8f-4a4b5968638a.png', requirement: { kind: 'dress', length: 'ankle' }, expected: false },
];
const result = { createdAt: new Date().toISOString(), scope: 'Actual-image-only diagnostic, changed input set and instruction together, no causal proof', realCalls: 0, rows: [] };
const save = () => fs.writeFileSync(path.join(directory, 'report.json'), JSON.stringify(result, null, 2));
save(); console.log(JSON.stringify({ directory }));
for (const item of rows) {
  const file = path.join(root, item.file);
  const row = { ...item, file, imageSha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'), startedAt: Date.now() };
  try {
    const bytes = await sharp(file).resize(720, 720, { fit: 'inside' }).jpeg({ quality: 90 }).toBuffer();
    const instruction = '只观察随后的唯一一张实际成品，不存在任何参考图。不评价人物身份、表情或上衣。先观察下身是一整圈连续裙摆，还是分开包裹两腿的裤腿，再判定skirt半身裙/dress连衣裙/shorts短裤/trousers长裤/uncertain。判断裙长时在实际图上定位下摆、膝盖和脚踝；及踝裙必须下摆靠近脚踝，不得把膝上短裙称为长裙。Q版腿短也不能跳过观察。输出JSON：garmentKind、garmentLength（ankle/knee/above_knee/uncertain）、hemY、kneeY、ankleY（画面顶部0、底部1的归一化纵坐标；无法看到时null）、garmentEvidence、garmentMatch（true/false/null）。garmentMatch只比较种类与要求的非null长度。可见裙摆以上的文字要求不是实际画面证据。待核对数据：' + JSON.stringify(item.requirement);
    row.instruction = instruction;
    result.realCalls++;
    row.raw = await requestModel([{ role: 'user', content: [{ type: 'text', text: instruction }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + bytes.toString('base64') } }] }], { json: true, timeout: 45000, maxTokens: 500, onUsage: usage => { row.usage = usage; } });
    row.verdict = JSON.parse(row.raw.replace(/^```(?:json)?\s*|\s*```$/gu, ''));
    row.correct = row.verdict.garmentMatch === item.expected;
  } catch (error) { row.error = { name: error.name, message: error.message }; }
  row.elapsedMs = Date.now() - row.startedAt;
  result.rows.push(row); save();
  console.log(JSON.stringify({ id: row.id, verdict: row.verdict, correct: row.correct, error: row.error }));
  if (row.error) { process.exitCode = 1; break; }
}
console.log(JSON.stringify({ report: path.join(directory, 'report.json') }));
