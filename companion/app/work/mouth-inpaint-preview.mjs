// Isolated experiment: no HTTP, QQ, automatic approval or production image writes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
import { runImageRenderer } from '../image-renderer.mjs';
import { localEditMask, blendLocalEdit, localEditDifference } from './local-edit-pixels.mjs';

const app = path.resolve(import.meta.dirname, '..'), engine = path.join(app, 'image-engine');
const source = path.join(import.meta.dirname, 'reference-preview-11f7106b/output/3a177270-c46b-4a99-ac4a-6a9eac17b4ed.png');
const sourceHash = '88a8c1225981d59af34b2e0d5bd37d5684a29ecae40a079989489b5ade531022';
const sourceBytes = fs.readFileSync(source);
assert.equal(crypto.createHash('sha256').update(sourceBytes).digest('hex'), sourceHash, 'Manual mouth coordinates require the reviewed source bytes');
const busy = execFileSync('powershell.exe', ['-NoProfile', '-Command', '@(Get-Process -Name sd-cli -ErrorAction SilentlyContinue).Count'], { encoding: 'utf8', timeout: 5000 }).trim();
assert.equal(Number(busy), 0, 'Another renderer is running');
const sandbox = path.join(import.meta.dirname, 'mouth-preview-' + crypto.randomUUID().slice(0, 8));
fs.mkdirSync(path.join(sandbox, 'cache'), { recursive: true });
const { data: original, info } = await sharp(sourceBytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
assert.equal(info.width, 512); assert.equal(info.height, 512);
const rect = { left: 216, top: 220, width: 48, height: 36 };
const geometry = { width: info.width, height: info.height, channels: info.channels, rect };
const mask = path.join(sandbox, 'mouth-mask.png');
await sharp(localEditMask(info.width, info.height, rect), { raw: { width: info.width, height: info.height, channels: 1 } }).png().toFile(mask);
const expression = path.join(sandbox, 'expression-focus.png');
const expressionSource = path.join(engine, 'references/03_表情/Q版/表情微笑__AATINF-C12.jpg');
const expressionBytes = fs.readFileSync(expressionSource);
assert.equal(crypto.createHash('sha256').update(expressionBytes).digest('hex'), '9cdaf7d85ea946280546409d18a5a0f894deebf07d85f577a2b360f2bd5f9f61');
await sharp(expressionBytes).extract({ left: 340, top: 330, width: 350, height: 240 }).png().toFile(expression);
const modelNames = ['klein-4b-Q4_0.gguf', 'qwen3-4b-Q4_K_M.gguf', 'flux2-vae.safetensors'];
const manifest = JSON.parse(fs.readFileSync(path.join(engine, 'flux2-lab/work/models-verified.json'), 'utf8'));
const models = modelNames.map(name => {
  const file = path.join(engine, 'flux2-lab/models', name);
  assert.equal(fs.statSync(file).size, manifest.files.find(item => item.name === name)?.size, 'Verified model size mismatch');
  return file;
});
const output = path.join(sandbox, 'raw-output.png'), localized = path.join(sandbox, 'localized-output.png');
const rendererLog = path.join(sandbox, 'renderer-output.jsonl');
const prompt = 'Edit only the mouth of the single chibi blue-haired whale girl in image 1. Replace the open mouth with a small CLOSED-LIP gentle smile matching image 2: a thin curved mouth line, lips together, no visible teeth, no tongue, no pink or dark mouth interior. Preserve her eyes, face, hair, maid outfit, raised waving hand, other arm, two legs, whale tail, forest stream background and composition exactly. This is one standalone 2D anime illustration.';
const args = ['--diffusion-model', models[0], '--llm', models[1], '--vae', models[2],
  '-i', source, '--mask', mask, '--strength', '1', '-r', source, '-r', expression,
  '--ref-image-args', 'preset=flux2,vae_input_max_pixels=262144', '-p', prompt, '-o', output,
  '--cfg-scale', '1', '--steps', '4', '--sampling-method', 'euler', '-W', '512', '-H', '512', '--seed', '12787',
  '--backend', 'diffusion=Vulkan1,te=CPU,vae=Vulkan1', '--max-vram', 'Vulkan1=6', '--auto-fit', 'on', '--flash-attn', 'auto', '--vae-tiling', '-t', '6'];
globalThis.fetch = () => { throw Error('No network in mouth preview'); };
const started = Date.now();
const report = { sandbox, source, sourceHash, rect, seed: 12787, strength: 1, steps: 4, prompt, args, rendererLog,
  automaticApproval: false, manualReviewRequired: true, networkUsed: false, qqSent: false, productionGalleryChanged: false };
try {
  console.log(JSON.stringify({ sandbox, stage: 'rendering' }));
  await runImageRenderer({ exe: path.join(engine, 'bin/sd-cli.exe'), args, cwd: sandbox, file: output,
    env: { ...process.env, TEMP: sandbox, TMP: sandbox, LOCALAPPDATA: path.join(sandbox, 'cache') },
    onOutput: item => fs.appendFileSync(rendererLog, JSON.stringify({ ms: Date.now() - started, ...item }) + '\n'),
  });
  const { data: edited, info: editedInfo } = await sharp(output).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(editedInfo.width, info.width); assert.equal(editedInfo.height, info.height);
  report.rawDifference = localEditDifference(original, edited, geometry);
  const result = blendLocalEdit(original, edited, { ...geometry, feather: 3 });
  await sharp(result, { raw: { width: info.width, height: info.height, channels: info.channels } }).png().toFile(localized);
  const decoded = await sharp(localized).ensureAlpha().raw().toBuffer();
  report.localizedDifference = localEditDifference(original, decoded, geometry);
  assert.equal(report.localizedDifference.outsideChangedPixels, 0);
  report.rawOutput = output; report.localizedOutput = localized;
} catch (error) {
  report.error = { code: error.code ?? null, message: String(error.message) };
  process.exitCode = 1;
} finally {
  report.elapsedMs = Date.now() - started;
  fs.writeFileSync(path.join(sandbox, 'preview-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ sandbox, elapsedMs: report.elapsedMs, rawOutput: report.rawOutput,
    localizedOutput: report.localizedOutput, rawDifference: report.rawDifference,
    localizedDifference: report.localizedDifference, error: report.error }));
}
