import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
import { selectCommunityReference } from '../character-art.mjs';
const dir = 'docs/review-20261129/i-04';
await fs.mkdir(dir, { recursive: true });
const words = ['大笑', '微笑', '生气', '惊讶', '眨眼', '害羞', '疑惑', '困倦', '感动哭', '得意', '吃醋', '认真'];
const identity = selectCommunityReference('Q版微笑').identityAnchors[0];
const files = [...new Set([identity, ...words.map(word => selectCommunityReference('Q版' + word).variations.find(item => item.use === 'expression')?.file).filter(Boolean)])];
const root = path.resolve('companion/app/image-engine/references');
const rows = [];
for (const [index, file] of files.entries()) {
  const bytes = await fs.readFile(file), meta = await sharp(bytes).metadata();
  const crop = { left: 0, top: 0, width: meta.width, height: Math.round(meta.height * 0.55) };
  if (/AATINF-C10|AATINF-C15/u.test(file)) crop.height = Math.round(meta.height * 0.70);
  if (/AATINF-C80|AATINF-C82/u.test(file)) crop.height = Math.round(meta.height * 0.80);
  if (/AATINF-C84/u.test(file)) crop.height = Math.round(meta.height * 0.76);
  if (/MAID-determined/u.test(file)) crop.height = meta.height;
  if (/AATINF-P2/u.test(file)) crop.height = Math.round(meta.height * 0.73);
  const rendered = `${dir}/face-candidate-${index}.png`;
  await sharp(bytes).extract(crop).png().toFile(rendered);
  rows.push({ source: path.relative(root, file).replaceAll('\\', '/'), sha256: createHash('sha256').update(bytes).digest('hex'),
    dimensions: { width: meta.width, height: meta.height }, crop, preview: rendered, label: index === 0 ? 'identity C04' : path.basename(file).match(/(?:AATINF|MAID)-[^.]+/u)?.[0] ?? 'face' });
}
const layers = [], originals = [];
for (const [index, row] of rows.entries()) {
  const left = index % 3 * 340, top = Math.floor(index / 3) * 280;
  layers.push({ input: await sharp(row.preview).resize(320, 235, { fit: 'contain', background: '#ffffff' }).png().toBuffer(), left: left + 10, top: top + 5 });
  layers.push({ input: Buffer.from(`<svg width="340" height="35"><text x="10" y="24" font-family="Arial" font-size="16">${index}: ${row.label}</text></svg>`), left, top: top + 240 });
  const originalTop = Math.floor(index / 3) * 380;
  originals.push({ input: await sharp(path.join(root, row.source)).resize(320, 330, { fit: 'contain', background: '#ffffff' }).png().toBuffer(), left: left + 10, top: originalTop + 5 });
  originals.push({ input: Buffer.from(`<svg width="340" height="35"><text x="10" y="24" font-family="Arial" font-size="16">${index}: ${row.label}</text></svg>`), left, top: originalTop + 335 });
}
await sharp({ create: { width: 1020, height: Math.ceil(rows.length / 3) * 280, channels: 4, background: '#edf2f8' } }).composite(layers).png().toFile(`${dir}/face-crops-contact.png`);
await sharp({ create: { width: 1020, height: Math.ceil(rows.length / 3) * 380, channels: 4, background: '#edf2f8' } }).composite(originals).png().toFile(`${dir}/face-originals-contact.png`);
await fs.writeFile(`${dir}/face-crop-candidates.json`, JSON.stringify(rows, null, 2) + '\n');
console.log(JSON.stringify({ candidates: rows.length, reviewed: false }));
