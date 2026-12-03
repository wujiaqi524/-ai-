import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
import { selectCommunityReference } from '../character-art.mjs';
const root = path.resolve('companion/app/image-engine/references');
const directory = 'docs/review-20261129/i-04-wave-hanfu';
const plan = selectCommunityReference('Q版鲸鱼娘，换成汉服，双臂自然垂下，微笑');
const expressions = plan.variations.find(item => item.use === 'expression');
const sources = [
  { file: plan.identityAnchors[0], use: 'identity-outfit', crop: { left: 0, top: 290, width: 1024, height: 273 } },
  { file: expressions.file, use: 'expression-outfit', crop: { left: 0, top: 290, width: 1024, height: 273 } },
  { file: plan.variations.find(item => item.use === 'pose').file, use: 'pose-outfit', crop: { left: 0, top: 132, width: 256, height: 124 } },
  { file: plan.variations.find(item => item.use === 'outfit').file, use: 'outfit', crop: { left: 170, top: 250, width: 240, height: 240 } },
];
const rows = [], layers = [];
for (const [index, source] of sources.entries()) {
  const bytes = await fs.readFile(source.file);
  const file = `${directory}/${source.use}-region.png`;
  await sharp(bytes).extract(source.crop).png().toFile(file);
  rows.push({ source: path.relative(root, source.file).replaceAll('\\', '/'), sha256: createHash('sha256').update(bytes).digest('hex'), use: source.use, crop: source.crop, preview: file });
  layers.push({ input: await sharp(file).resize(360, 330, { fit: 'contain', background: '#ffffff' }).png().toBuffer(), left: index % 2 * 380 + 10, top: Math.floor(index / 2) * 380 + 5 });
  layers.push({ input: Buffer.from(`<svg width="380" height="35"><text x="10" y="24" font-family="Arial" font-size="17">${source.use}</text></svg>`), left: index % 2 * 380, top: Math.floor(index / 2) * 380 + 338 });
}
await sharp({ create: { width: 760, height: 760, channels: 4, background: '#edf2f8' } }).composite(layers).png().toFile(`${directory}/outfit-regions-contact.png`);
await fs.writeFile(`${directory}/outfit-region-candidates.json`, JSON.stringify(rows, null, 2) + '\n');
