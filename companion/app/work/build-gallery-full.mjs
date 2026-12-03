import fs from 'node:fs';
import path from 'node:path';
import { runGalleryPilot } from '../gallery-index.mjs';
const app = 'E:/NimuQDock-dsh/companion/app';
const seed = JSON.parse(fs.readFileSync(path.join(app, 'work/gallery-pilot/reviewed-descriptions.json'), 'utf8'));
const result = await runGalleryPilot({ all: true, seed, output: path.join(app, 'work/gallery-full') });
console.log(JSON.stringify(result.summary));
if (result.summary.completed !== result.summary.selected) process.exitCode = 1;
