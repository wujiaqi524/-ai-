import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
const source = 'companion/app/work/i03-candidates/HY-base-idle.png';
const file = 'companion/app/work/i03-candidates/HY-base-idle-frame0.png';
const bytes = await fs.readFile(source);
assert.equal(createHash('sha256').update(bytes).digest('hex'), '167c517559b67414a2ca63b7ca15e0fbb2f6f9b9f49881ba9f8872e18374831d');
const metadata = await sharp(bytes).metadata();
assert.equal(metadata.width, 768); assert.equal(metadata.height, 256);
const rectangle = { left: 0, top: 0, width: 256, height: 256 };
await sharp(bytes).extract(rectangle).png().toFile(file);
await sharp(file).resize(768, 768, { kernel: 'nearest' }).png().toFile('docs/review-20261129/i-03/idle-frame0-review.png');
const record = { source, sourceSha256: createHash('sha256').update(bytes).digest('hex'), file,
  sha256: createHash('sha256').update(await fs.readFile(file)).digest('hex'), rectangle,
  operation: 'Extract complete left animation frame, no body parts removed, no repainting or upscaling in reference file',
  state: 'candidate-awaiting-visual-review' };
await fs.writeFile('docs/review-20261129/i-03/idle-frame0-extraction.json', JSON.stringify(record, null, 2) + '\n');
console.log(JSON.stringify(record));
