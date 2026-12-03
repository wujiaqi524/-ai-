// Geometry evaluation only: live localization, no diffusion, QQ or production gallery writes.
import fs from 'node:fs';
import path from 'node:path';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
import { locateMouthRegion } from '../mouth-repair.mjs';
import { requestModel } from '../model-request.mjs';

const source = path.join(import.meta.dirname, 'reference-preview-11f7106b/output/3a177270-c46b-4a99-ac4a-6a9eac17b4ed.png');
const directory = fs.mkdtempSync(path.join(import.meta.dirname, 'mouth-location-crops-'));
const strategy = process.argv.includes('--face-color') ? 'face-color' : 'face-crop';
const cases = [
  { id: 'full-body', width: 512, height: 512, expectedMouth: { left: 222, top: 228, width: 28, height: 17 } },
  { id: 'bust-crop', width: 640, height: 640, expectedMouth: { left: 252, top: 296, width: 56, height: 34 } },
  { id: 'offset-canvas', width: 768, height: 640, expectedMouth: { left: 382, top: 288, width: 28, height: 17 } },
];
await sharp(source).png().toFile(path.join(directory, 'full-body.png'));
await sharp(source).extract({ left: 96, top: 80, width: 320, height: 320 }).resize(640, 640).png().toFile(path.join(directory, 'bust-crop.png'));
await sharp({ create: { width: 768, height: 640, channels: 4, background: '#eeeeee' } }).composite([{ input: source, left: 160, top: 60 }]).png().toFile(path.join(directory, 'offset-canvas.png'));
if (strategy === 'face-color') {
  await sharp(path.join(import.meta.dirname, 'mouth-repairs/repair-XgmgGT/localized-output.png')).png().toFile(path.join(directory, 'closed-mouth.png'));
  cases.push({ id: 'closed-mouth', width: 512, height: 512, expectedRejected: true });
}
const report = { directory, source, strategy,
  scope: 'Three geometric variants of the same illustration, not three different poses or independently generated scenes.',
  targetNote: 'Blue rectangles are manual mouth landmarks transferred through the exact fixture transforms; visual review is still required.',
  realModelCalls: 0, qqSent: false, productionGalleryChanged: false, cases: [] };
for (const item of cases) {
  const file = path.join(directory, item.id + '.png');
  const result = { ...item, file };
  const started = Date.now();
  try {
    result.region = await locateMouthRegion(file, { strategy, model: (...args) => { report.realModelCalls++; return requestModel(...args); } });
    const rect = result.region.rect, target = item.expectedMouth;
    result.containsManualMouth = !!target && rect.left <= target.left && rect.top <= target.top &&
      rect.left + rect.width >= target.left + target.width && rect.top + rect.height >= target.top + target.height;
    const rectangle = (box, color) => `<rect x="${box.left}" y="${box.top}" width="${box.width}" height="${box.height}" fill="none" stroke="${color}" stroke-width="1.5"/>`;
    const overlay = Buffer.from(`<svg width="${item.width}" height="${item.height}">${target ? rectangle(target, '#00aaff') : ''}${rectangle(rect, '#ff3030')}<text x="8" y="20" fill="black" stroke="white" stroke-width="0.2" font-size="15">candidate: red / manual target: blue</text></svg>`);
    result.overlay = path.join(directory, item.id + '-overlay.png');
    await sharp(file).composite([{ input: overlay }]).png().toFile(result.overlay);
  } catch (error) { result.error = { code: error.code ?? null, message: error.message }; result.correctlyRejected = !!item.expectedRejected && error.code === 'mouth_region_uncertain'; }
  result.elapsedMs = Date.now() - started;
  report.cases.push(result);
  fs.writeFileSync(path.join(directory, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ directory, id: result.id, rect: result.region?.rect, containsManualMouth: result.containsManualMouth, error: result.error }));
}
console.log(JSON.stringify({ directory, realModelCalls: report.realModelCalls, coveredCases: report.cases.filter(item => item.containsManualMouth).length, totalCases: cases.length }));
