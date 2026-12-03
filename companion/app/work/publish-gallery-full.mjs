import fs from 'node:fs';
import path from 'node:path';
import { scanGallery, resolveGalleryDescriptions, publishGalleryDescriptions, applyGalleryReview } from '../gallery-index.mjs';
const app = 'E:/NimuQDock-dsh/companion/app';
const output = path.join(app, 'work/gallery-full');
const read = name => JSON.parse(fs.readFileSync(path.join(output, name), 'utf8'));
const review = read('visual-review.json');
const results = applyGalleryReview(read('descriptions.json'), review);
// Fresh inventory prevents publishing stale descriptions after files are edited or added.
const inventory = await scanGallery();
const records = resolveGalleryDescriptions(inventory, results);
publishGalleryDescriptions(records);
fs.writeFileSync(path.join(output, 'reviewed-descriptions.json'), JSON.stringify(results, null, 2), 'utf8');
fs.writeFileSync(path.join(output, 'publication.json'), JSON.stringify({ publishedAt: new Date().toISOString(), files: records.length, inventory: inventory.counts, review }, null, 2), 'utf8');
console.log(JSON.stringify({ published: records.length, unique: inventory.counts.ready, duplicates: inventory.counts.duplicate, unsupported: inventory.counts.unsupported }));
