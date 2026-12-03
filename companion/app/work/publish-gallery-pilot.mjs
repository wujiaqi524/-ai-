import fs from 'node:fs';
import path from 'node:path';
import { publishGalleryDescriptions } from '../gallery-index.mjs';
const output = path.resolve('E:/NimuQDock-dsh/companion/app/work/gallery-pilot');
const manifest = JSON.parse(fs.readFileSync(path.join(output, 'sample.json'), 'utf8'));
const raw = JSON.parse(fs.readFileSync(path.join(output, 'descriptions.json'), 'utf8'));
const review = JSON.parse(fs.readFileSync(path.join(output, 'visual-review.json'), 'utf8'));
const reviewed = {};
for (const [index, sample] of manifest.samples.entries()) {
  if (!raw[sample.sha256]) throw Error('Pilot is incomplete; nothing published');
  reviewed[sample.sha256] = { ...raw[sample.sha256], ...review.overrides[String(index + 1)], reviewedAt: review.reviewedAt };
}
publishGalleryDescriptions(Object.values(reviewed));
fs.writeFileSync(path.join(output, 'reviewed-descriptions.json'), JSON.stringify(reviewed, null, 2), 'utf8');
console.log('Published reviewed descriptions for ' + Object.keys(reviewed).length + ' images. No model calls or QQ sends.');
