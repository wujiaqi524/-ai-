import fs from 'node:fs';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { ART_NEGATIVE, buildArtPrompt, characterIdentityImage, characterInitImage, verifyArtwork } from '../character-art.mjs';
const root = 'E:/NimuQDock-dsh/companion/app/image-engine/';
const ready = JSON.parse(fs.readFileSync(root + 'ready.json', 'utf8'));
const adapter = JSON.parse(fs.readFileSync(root + 'character-adapter.json', 'utf8'));
const reference = JSON.parse(fs.readFileSync(root + 'character-reference.json', 'utf8'));
const scene = 'Wide full-body scene: the same chibi blue-haired whale girl wearing a light blue summer dress, standing on a sandy beach beside the blue sea. Three-quarter pose, one arm raised waving with an open small cartoon hand and visible thumb, other complete hand resting at her waist. Blue eyes, real side whale head fins, one curved ahoge, visible whale tail. Happy expression. Complete body, both arms and hands inside the frame.';
const profiles = [{ name: 'face-low-reference', weight: 0.35, cfg: 3.5, full: false }, { name: 'full-reference-text-priority', weight: 0.55, cfg: 5, full: true }];
const results = [];
for (const profile of profiles) {
  const file = root + 'output/' + crypto.randomUUID() + '.png';
  const input = profile.full ? await characterInitImage() : await characterIdentityImage();
  const args = ['-m', ready.model, '-p', buildArtPrompt(scene, reference.appearance, true), '-n', ART_NEGATIVE + ', close-up, headshot, cropped body, plain background, maid uniform, maid apron', '--clip_vision', adapter.vision, '--ip-adapter', adapter.adapter, '--ip-adapter-image', input, '--ip-adapter-strength', String(profile.weight), '--backend', adapter.backend, '-o', file, '--steps', '10', '--cfg-scale', String(profile.cfg), '--sampling-method', 'lcm', '-W', '512', '-H', '512', '--seed', '-1', '--vae-tiling'];
  try {
    await new Promise((resolve, reject) => {
      const log = fs.createWriteStream(file + '.render.log');
      const child = spawn(ready.exe, args, { cwd: root, windowsHide: true, env: { ...process.env, TEMP: root + 'tmp', TMP: root + 'tmp', LOCALAPPDATA: root + 'cache' }, stdio: ['ignore', 'pipe', 'pipe'] });
      child.stdout.on('data', chunk => log.write(chunk)); child.stderr.on('data', chunk => log.write(chunk));
      const timer = setTimeout(() => { child.kill(); reject(Error('Local candidate timed out')); }, 300000);
      child.once('error', error => { clearTimeout(timer); log.end(); reject(error); });
      child.once('exit', code => { clearTimeout(timer); log.end(); code === 0 && fs.existsSync(file) ? resolve() : reject(Error('Local candidate renderer exit ' + code)); });
    });
    const verdict = await verifyArtwork(file, { character: true, scene });
    fs.writeFileSync(file + '.verification.json', JSON.stringify({ previewOnly: true, conditioningMode: 'ip-adapter-plus', profile, scene, ...verdict }, null, 2));
    results.push({ file, profile, ...verdict });
  } catch (error) { results.push({ file, profile, passed: false, error: String(error.message) }); }
  fs.writeFileSync('E:/NimuQDock-dsh/companion/app/work/adapter-tuning-results-20261028.json', JSON.stringify({ productionActivated: false, results }, null, 2));
  console.log(JSON.stringify({ name: profile.name, file, passed: results.at(-1).passed }));
}
console.log('Local tuning finished. No production change or QQ/Qzone send.');
