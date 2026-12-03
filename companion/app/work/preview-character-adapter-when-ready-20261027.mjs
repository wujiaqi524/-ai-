import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
const root = 'E:/NimuQDock-dsh/companion/app/';
const statusFile = root + 'work/character-adapter-preview-status.json';
const weights = [
  { file: 'ip-adapter-plus_sd15.safetensors', size: 98183288, hash: 'a1c250be40455cc61a43da1201ec3f1edaea71214865fb47f57927e06cbe4996' },
  { file: 'clip-vision-h.safetensors', size: 2528373448, hash: '6ca9667da1ca9e0b0f75e46bb030f7e011f44f86cbfb8d5a36590fcd7507b030' },
];
const update = value => fs.writeFileSync(statusFile, JSON.stringify({ updatedAt: new Date().toISOString(), productionActivated: false, ...value }, null, 2));
const samples = [
  { name: 'seaside-summer-dress-wave', request: 'Same blue-haired chibi whale girl in a light blue summer dress, three-quarter full-body view standing on a sandy beach beside the sea, happy smile, one arm raised waving with a clearly visible small open hand and the other complete hand resting at her waist. Blue eyes, real side head fins, curved ahoge and curled whale tail. Clearly drawn small cartoon hands, varied composition, hand-drawn anime.' },
  { name: 'indoor-red-cardigan-reading', request: 'Same blue-haired chibi whale girl wearing a red cardigan and cream skirt, sitting at a small desk indoors by a window, holding an open book with both clearly visible small hands, relaxed happy expression, side head fins, curved ahoge and whale tail visible. Three-quarter body composition, cozy blue-toned 2D anime illustration. Outfit is not a maid uniform.' },
];
update({ stage: 'waiting-for-verified-components', samples: [] });
console.log('Waiting for component downloads. Local previews only; no QQ or Qzone calls.');
const deadline = Date.now() + 2 * 60 * 60 * 1000;
while (!weights.every(weight => fs.existsSync(root + 'image-engine/models/' + weight.file) && fs.statSync(root + 'image-engine/models/' + weight.file).size === weight.size)) {
  if (Date.now() > deadline) { update({ stage: 'download-not-ready', samples: [] }); process.exit(1); }
  await new Promise(resolve => setTimeout(resolve, 15000));
}
for (const weight of weights) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(root + 'image-engine/models/' + weight.file)) hash.update(chunk);
  if (hash.digest('hex') !== weight.hash) { update({ stage: 'component-hash-mismatch', samples: [] }); process.exit(1); }
}
const results = [];
const { generateLocalImage } = await import('../image-engine.mjs');
for (const sample of samples) {
  try {
    const idleDeadline = Date.now() + 10 * 60 * 1000;
    while (Number(execFileSync('powershell.exe', ['-NoProfile', '-Command', '@(Get-Process -Name sd-cli -ErrorAction SilentlyContinue).Count'], { windowsHide: true, encoding: 'utf8', env: { ...process.env, TEMP: root + 'work', TMP: root + 'work' } }).trim()) > 0) {
      update({ stage: 'waiting-for-current-render', currentSample: sample.name, samples: results });
      if (Date.now() > idleDeadline) throw Error('Existing render remained busy; local preview skipped without stopping it');
      await new Promise(resolve => setTimeout(resolve, 15000));
    }
    update({ stage: 'rendering-local-preview', currentSample: sample.name, samples: results });
    const result = await generateLocalImage(sample.request, { character: true, previewOnly: true, adapterPreview: true });
    results.push({ name: sample.name, file: result.file, passed: result.verification.passed, verdict: result.verification });
  } catch (error) {
    const file = /no send: (.+)$/u.exec(String(error.message))?.[1] ?? null;
    let verdict = null;
    try { if (file) verdict = JSON.parse(fs.readFileSync(file + '.verification.json', 'utf8')); } catch {}
    results.push({ name: sample.name, file, passed: false, error: String(error.message).slice(0, 400), verdict });
  }
}
update({ stage: results.every(result => result.passed) ? 'awaiting-human-visual-review' : 'preview-rejected', samples: results });
console.log('Local previews finished; status saved. Production remains unchanged pending human visual review.');
