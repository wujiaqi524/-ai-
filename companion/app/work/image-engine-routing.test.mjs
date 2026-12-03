import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

const app = path.resolve(import.meta.dirname, '..');
const checks = Object.fromEntries([
  'anime', 'illustrationStyle', 'noRealPeople', 'singleCharacter', 'characterMatch',
  'blueHair', 'whaleFeatures', 'paletteMatch', 'formMatch', 'styleMatch', 'maidOutfit',
  'sideHeadFins', 'curvedAhoge', 'noHorn', 'legsOk', 'tailSeparate', 'sceneMatch',
  'poseMatch', 'handsOk', 'anatomyOk', 'limbCountOk', 'expressionReferenceMatch',
  'sceneReferenceMatch', 'poseReferenceMatch',
  'expressionMouthMatch', 'expressionEyesMatch', 'expressionBrowsMatch',
].map(key => [key, true]));

async function fixture(t, { landscape = true, flux = true, renderer = true, readyFile = true, rendererMode = 'success' } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'image-routing-test-'));
  t.after(() => {
    assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const root = path.join(directory, 'engine');
  const gallery = path.join(directory, 'gallery');
  for (const sub of ['bin', 'models', 'flux2-lab/models', 'flux2-lab/work']) fs.mkdirSync(path.join(root, sub), { recursive: true });
  fs.mkdirSync(gallery);
  fs.writeFileSync(path.join(gallery, 'existing.txt'), 'keep');
  if (renderer) fs.writeFileSync(path.join(root, 'bin/sd-cli.exe'), 'fake exe; never executed');
  if (landscape) fs.writeFileSync(path.join(root, 'models/landscape'), 'fake model');
  if (readyFile) fs.writeFileSync(path.join(root, 'ready.json'), JSON.stringify({
    ok: true, available: true, exe: path.join(root, 'bin/sd-cli.exe'), model: path.join(root, 'models/landscape'),
  }));
  const names = ['klein-4b-Q4_0.gguf', 'qwen3-4b-Q4_K_M.gguf', 'flux2-vae.safetensors'];
  if (flux) for (const name of names) fs.writeFileSync(path.join(root, 'flux2-lab/models', name), 'x');
  fs.writeFileSync(path.join(root, 'flux2-lab/work/models-verified.json'), JSON.stringify({
    verifiedAt: 'offline fixture', files: names.map(name => ({ name, size: 1, sha256: '0'.repeat(64) })),
  }));
  fs.copyFileSync(path.join(app, 'image-engine/character-reference.json'), path.join(root, 'character-reference.json'));
  let source = fs.readFileSync(path.join(app, 'image-engine.mjs'), 'utf8');
  assert.ok(source.includes("const ROOT = 'E:/NimuQDock-dsh/companion/app/image-engine';"));
  source = source.replace("const ROOT = 'E:/NimuQDock-dsh/companion/app/image-engine';", `const ROOT = ${JSON.stringify(root)};`)
    .replace("const PORTRAIT_ROOT = 'E:/NimuQDock-dsh/companion/portrait';", `const PORTRAIT_ROOT = ${JSON.stringify(gallery)};`)
    .replaceAll("'./image-renderer.mjs'", "'./fake-renderer.mjs'");
  for (const name of ['image-timeouts.mjs', 'model-request.mjs', 'character-art.mjs', 'image-capabilities.mjs', 'image-reference-plan.mjs']) {
    source = source.replaceAll(`'./${name}'`, JSON.stringify(pathToFileURL(path.join(app, name)).href));
  }
  fs.writeFileSync(path.join(directory, 'image-engine.mjs'), source);
  const callsFile = path.join(directory, 'render-calls.jsonl');
  const sharpUrl = pathToFileURL(path.resolve(app, '../dsh-app/node_modules/sharp/dist/index.mjs')).href;
  fs.writeFileSync(path.join(directory, 'fake-renderer.mjs'), `
    import fs from 'node:fs';
    import path from 'node:path';
    import assert from 'node:assert/strict';
    import sharp from ${JSON.stringify(sharpUrl)};
    export async function runImageRenderer({args, file, onOutput}) {
      const records = fs.readdirSync(${JSON.stringify(path.join(root, 'render-records'))}).filter(name => name.endsWith('.json'));
      const record = records.map(name => JSON.parse(fs.readFileSync(path.join(${JSON.stringify(path.join(root, 'render-records'))}, name))))
        .find(item => item.outputFile === file);
      assert.ok(record, 'record must exist before renderer starts');
      assert.deepEqual(record.args, args);
      assert.equal(record.state, 'rendering');
      fs.appendFileSync(${JSON.stringify(callsFile)}, JSON.stringify(args) + '\\n');
      onOutput?.({stream: 'stderr', text: 'offline renderer diagnostic'});
      if (${JSON.stringify(rendererMode)} !== 'success') {
        throw Object.assign(Error('offline renderer stopped'), ${JSON.stringify(rendererMode)} === 'cancel'
          ? { name: 'AbortError' } : { code: 'image_render_timeout' });
      }
      await sharp({create: {width: 64, height: 64, channels: 4, background: '#304060'}}).png({compressionLevel: 0}).toFile(file);
    }
  `);
  const engine = await import(pathToFileURL(path.join(directory, 'image-engine.mjs')).href);
  let modelCalls = 0;
  const options = { model: async (messages, args) => {
    modelCalls++;
    if (args.json && Array.isArray(messages[0]?.content) && messages[0].content.some(item => item.text?.includes('【嘴部面部定位】'))) {
      return JSON.stringify({ singleCharacter: true, faceVisible: true, confidence: 0.96, face: { left: 0.3, top: 0.3, width: 0.4, height: 0.25 } });
    }
    if (args.json && Array.isArray(messages[0]?.content) && messages[0].content.some(item => item.text?.includes('【独立嘴部核验】'))) {
      return JSON.stringify({ mouthState: 'closed', mouthEvidence: 'Synthetic closed line in offline fixture' });
    }
    return args.json ? JSON.stringify(checks) : 'A single Q-version whale girl with a gentle smile.';
  } };
  return { ...engine, options, root, gallery, callsFile, modelCalls: () => modelCalls };
}

test('unsupported sports skirts and excluded shorts stop before any model or renderer call', async t => {
  const f = await fixture(t);
  for (const request of ['Q版鲸鱼娘穿运动裙', 'Q版鲸鱼娘穿运动服，不穿短裤']) {
    await assert.rejects(f.generateLocalImage(request, { ...f.options, character: true, previewOnly: true }), /Missing matching reference materials/);
  }
  assert.equal(f.modelCalls(), 0);
  assert.equal(fs.existsSync(f.callsFile), false);
  assert.deepEqual(fs.readdirSync(f.gallery), ['existing.txt']);
});

test('invalid or unreadable reference approval stops the actual generator before prompt, renderer and output writes', async t => {
  const f = await fixture(t);
  for (const approval of [{ state: 'available', invalid: ['动作'] }, { state: 'unavailable', invalid: ['参考审阅记录'] }]) {
    await assert.rejects(f.generateLocalImage('Q版鲸鱼娘挥手微笑', { ...f.options, character: true, previewOnly: true,
      reviewCheck: () => approval }), { code: 'reference_review_invalid' });
  }
  assert.equal(f.modelCalls(), 0); assert.equal(fs.existsSync(f.callsFile), false);
  assert.equal(fs.existsSync(path.join(f.root, 'render-records')), false);
});

test('approval is checked again after prompt generation before any render starts', async t => {
  const f = await fixture(t); let checks = 0;
  await assert.rejects(f.generateLocalImage('Q版鲸鱼娘挥手微笑', { ...f.options, character: true, previewOnly: true,
    reviewCheck: () => ++checks === 1 ? { state: 'available', invalid: [] } : { state: 'available', invalid: ['动作'] } }),
  { code: 'reference_review_invalid' });
  assert.equal(checks, 2); assert.equal(f.modelCalls(), 1); assert.equal(fs.existsSync(f.callsFile), false);
  assert.equal(fs.existsSync(path.join(f.root, 'render-records')), false);
});

test('the reviewed production arms-down pose reaches prompt preparation with its own reference hint', async t => {
  const f = await fixture(t); let inspected = false;
  await assert.rejects(f.generateLocalImage('Q版鲸鱼娘全身站姿，双臂自然垂下', {
    ...f.options, character: true, previewOnly: true,
    model: async messages => {
      const input = JSON.parse(messages[1].content);
      const pose = input.referenceHints.find(hint => hint.use === 'pose');
      assert.ok(pose.cues.includes('双臂自然垂下'));
      assert.ok(!pose.cues.includes('挥手'));
      inspected = true;
      throw Error('Reviewed pose inspected; no offline render needed');
    },
  }), /Reviewed pose inspected/);
  assert.equal(inspected, true);
  assert.equal(fs.existsSync(f.callsFile), false);
  assert.equal(fs.existsSync(path.join(f.root, 'render-records')), false);
  assert.deepEqual(fs.readdirSync(f.gallery), ['existing.txt']);
});

test('explicit sports shorts reach prompt preparation with the verified garment kind', async t => {
  const f = await fixture(t);
  let inspected = false;
  await assert.rejects(f.generateLocalImage('Q版鲸鱼娘穿运动短裤', { ...f.options, character: true, previewOnly: true,
    model: async messages => {
      const input = JSON.parse(messages[1].content);
      const outfit = input.referenceHints.find(hint => hint.use === 'outfit');
      assert.equal(outfit.garmentKind, 'shorts');
      assert.ok(outfit.cues.includes('运动短裤'));
      inspected = true;
      throw Error('Prompt hints inspected; do not render this offline case');
    },
  }), /Prompt hints inspected/);
  assert.equal(inspected, true);
  assert.equal(fs.existsSync(f.callsFile), false);
});

test('character preview uses FLUX2 with no legacy ready file or landscape model, without changing gallery', async t => {
  const f = await fixture(t, { landscape: false, readyFile: false });
  const status = f.imageEngineStatus();
  assert.equal(status.available, true);
  assert.equal(status.landscapeGenerationAvailable, false);
  assert.equal(status.referenceGenerationAvailable, true);
  const result = await f.generateLocalImage('Q版鲸鱼娘微笑', { ...f.options, character: true, previewOnly: true });
  assert.equal(path.dirname(result.file), path.join(f.root, 'previews'));
  assert.equal(result.verification.passed, true);
  assert.equal(result.previewOnly, true);
  assert.equal(result.verification.portraitCategory, undefined);
  assert.equal(JSON.parse(fs.readFileSync(result.file + '.verification.json')).previewOnly, true);
  assert.deepEqual(fs.readdirSync(f.gallery), ['existing.txt']);
  assert.equal(fs.readFileSync(path.join(f.gallery, 'existing.txt'), 'utf8'), 'keep');
  const args = JSON.parse(fs.readFileSync(f.callsFile, 'utf8').trim());
  assert.ok(args.includes('--diffusion-model'));
  assert.ok(!args.includes('-m'));
});

test('production character generation still archives verified image and sidecar when legacy model is absent', async t => {
  const f = await fixture(t, { landscape: false });
  const result = await f.generateLocalImage('Q版鲸鱼娘微笑', { ...f.options, character: true });
  assert.ok(result.file.startsWith(f.gallery + path.sep));
  assert.ok(fs.existsSync(result.file));
  assert.ok(fs.existsSync(result.file + '.verification.json'));
  assert.equal(result.previewOnly, false);
  assert.equal(result.verification.portraitForm, 'Q版');
  assert.equal(JSON.parse(fs.readFileSync(result.file + '.verification.json')).previewOnly, false);
});

test('landscape cannot use overall availability to bypass its missing model', async t => {
  const f = await fixture(t, { landscape: false });
  assert.equal(f.imageEngineStatus().available, true);
  await assert.rejects(f.generateLocalImage('森林风景', { ...f.options, character: false }), /landscape.*not ready/);
  assert.equal(f.modelCalls(), 0);
  assert.equal(fs.existsSync(f.callsFile), false);
});

test('character cannot borrow the landscape route when FLUX2 is missing', async t => {
  const f = await fixture(t, { flux: false });
  assert.equal(f.imageEngineStatus().landscapeGenerationAvailable, true);
  assert.equal(f.imageEngineStatus().referenceGenerationAvailable, false);
  await assert.rejects(f.generateLocalImage('Q版鲸鱼娘微笑', { ...f.options, character: true, previewOnly: true }), /FLUX2.*not ready/);
  assert.equal(f.modelCalls(), 0);
  assert.equal(fs.existsSync(f.callsFile), false);
});

test('landscape generation works with its own model while FLUX2 is absent', async t => {
  const f = await fixture(t, { flux: false });
  const result = await f.generateLocalImage('森林风景', { ...f.options, character: false, previewOnly: true });
  assert.equal(path.dirname(result.file), path.join(f.root, 'previews'));
  const args = JSON.parse(fs.readFileSync(f.callsFile, 'utf8').trim());
  assert.ok(args.includes('-m'));
  assert.ok(!args.includes('--diffusion-model'));
  assert.deepEqual(fs.readdirSync(f.gallery), ['existing.txt']);
});

test('missing renderer disables both routes despite stale availability metadata', async t => {
  const f = await fixture(t, { renderer: false });
  const status = f.imageEngineStatus();
  assert.equal(status.available, false);
  assert.equal(status.landscapeGenerationAvailable, false);
  assert.equal(status.referenceGenerationAvailable, false);
  for (const character of [true, false]) {
    await assert.rejects(f.generateLocalImage('test', { ...f.options, character }), /not ready/);
  }
  assert.equal(f.modelCalls(), 0);
});

test('quality rejection never archives preview or production images', async t => {
  const f = await fixture(t);
  for (const previewOnly of [true, false]) {
    await assert.rejects(f.generateLocalImage('Q版鲸鱼娘微笑', { character: true, previewOnly,
      model: async (_messages, args) => args.json ? JSON.stringify({ ...checks, expressionMouthMatch: false }) : 'A whale girl smiling.',
    }), { code: 'artwork_validation_failed' });
    assert.deepEqual(fs.readdirSync(f.gallery), ['existing.txt']);
  }
  const records = fs.readdirSync(path.join(f.root, 'render-records')).map(name => JSON.parse(fs.readFileSync(path.join(f.root, 'render-records', name))));
  assert.equal(records.length, 2);
  for (const record of records) {
    assert.equal(record.state, 'failed');
    assert.equal(record.failureStage, 'checking');
    assert.equal(record.error.code, 'artwork_validation_failed');
    assert.deepEqual(record.verification.failedChecks, ['expressionMouthMatch']);
  }
});

test('original reading request requires gaze even when prompt rewriting drops reading', async t => {
  const f = await fixture(t);
  // Isolate post-render gaze validation from the production closed-eye reference rejection.
  await assert.rejects(f.generateLocalImage('Q版鲸鱼娘读书，微笑', { ...f.options, character: true, previewOnly: true,
    reviewCheck: () => ({ state: 'available', invalid: [] }) }),
    error => error.code === 'artwork_validation_failed' && error.failedChecks.includes('gazeMatch'));
  assert.deepEqual(fs.readdirSync(f.gallery), ['existing.txt']);
});

test('the real closed-eye reading review stops generation before any model, renderer or output write', async t => {
  const f = await fixture(t);
  for (const request of ['Q版鲸鱼娘读书，微笑', 'Q版鲸鱼娘看书，视线看向书页']) {
    await assert.rejects(f.generateLocalImage(request, { ...f.options, character: true, previewOnly: true }), error => {
      assert.equal(error.code, 'reference_review_invalid');
      assert.ok(error.missingMaterials.includes('视线'));
      return true;
    });
  }
  assert.equal(f.modelCalls(), 0);
  assert.equal(fs.existsSync(f.callsFile), false);
  for (const name of ['render-records', 'previews', 'output']) assert.equal(fs.existsSync(path.join(f.root, name)), false);
  assert.deepEqual(fs.readdirSync(f.gallery), ['existing.txt']);
});

test('fixed seed and complete render inputs match the actual command and reference bytes', async t => {
  const f = await fixture(t);
  const result = await f.generateLocalImage('Q版鲸鱼娘微笑', { ...f.options, character: true, previewOnly: true, seed: 12787 });
  const record = JSON.parse(fs.readFileSync(result.renderRecordFile));
  const args = JSON.parse(fs.readFileSync(f.callsFile, 'utf8').trim());
  assert.deepEqual(record.args, args);
  assert.equal(record.seed, 12787);
  assert.equal(args[args.indexOf('--seed') + 1], '12787');
  assert.equal(record.width, 512);
  assert.equal(record.height, 512);
  assert.equal(record.steps, 4);
  assert.equal(record.backend, 'diffusion=Vulkan1,te=CPU,vae=Vulkan1');
  assert.equal(record.models.length, 3);
  assert.ok(record.models.every(item => item.declaredSha256 === '0'.repeat(64)));
  assert.ok(record.references.length > 0);
  for (const reference of record.references) {
    assert.equal(reference.sha256, crypto.createHash('sha256').update(fs.readFileSync(reference.file)).digest('hex'));
  }
  assert.equal(record.outputFile, result.file);
  assert.equal(record.referenceAudit.version, 'reference-roles-20261201a');
  assert.equal(record.referenceAudit.originalRequest, 'Q版鲸鱼娘微笑');
  assert.ok(record.references.length <= 5);
  assert.equal(record.outputSha256, crypto.createHash('sha256').update(result.bytes).digest('hex'));
  assert.equal(record.state, 'ready');
  assert.match(record.rendererOutputTail, /offline renderer diagnostic/);
  assert.ok(record.renderDurationMs >= 0 && record.checkDurationMs >= 0 && record.totalDurationMs >= record.renderDurationMs);
  const sidecar = JSON.parse(fs.readFileSync(result.file + '.verification.json'));
  assert.equal(sidecar.seed, 12787);
  assert.equal(sidecar.renderRecordId, record.id);
  assert.equal(sidecar.renderRecordFile, result.renderRecordFile);
});

test('the real renderer gets four inputs with cropped identity/expression and a complete independent pose', async t => {
  const f = await fixture(t);
  const request = 'Q版鲸鱼娘在晴天海滩，双臂自然垂下，闭嘴微笑';
  const result = await f.generateLocalImage(request, { ...f.options, character: true, previewOnly: true, seed: 42021 });
  const record = JSON.parse(fs.readFileSync(result.renderRecordFile));
  assert.deepEqual(record.references.map(item => item.facet), ['identity', 'pose', 'expression', 'scene']);
  for (const item of record.references.filter(item => ['identity', 'expression'].includes(item.facet))) {
    assert.ok(item.crop); assert.notEqual(item.file, item.sourceFile);
    assert.ok(item.sourceSha256); assert.ok(item.sha256);
  }
  assert.equal(record.references.find(item => item.facet === 'pose').crop, null);
  assert.ok(record.references.find(item => item.facet === 'pose').file.endsWith('HY-idle-frame0.png'));
  assert.ok(!record.references.some(item => item.file.endsWith('AATINF-C37.jpg')));
  assert.equal(record.referenceAudit.originalRequest, request);
});

test('a closed-mouth request keeps its expression reference and the independent mouth audit', async t => {
  const f = await fixture(t);
  const result = await f.generateLocalImage('Q版鲸鱼娘在晴天海滩，双臂自然垂下，闭嘴微笑', { ...f.options, character: true, previewOnly: true, seed: 42021 });
  const record = JSON.parse(fs.readFileSync(result.renderRecordFile));
  assert.deepEqual(record.references.map(item => item.facet), ['identity', 'pose', 'expression', 'scene']);
  assert.equal(record.referenceAudit.version, 'reference-roles-20261201a');
  const sidecar = JSON.parse(fs.readFileSync(result.file + '.verification.json'));
  assert.equal(sidecar.mouthRequirement, 'closed');
});

test('too many requested facets stop the actual generator before prompt calls or output writes', async t => {
  const f = await fixture(t);
  await assert.rejects(f.generateLocalImage('Q版，汉服，深海里挥手，害羞，蝴蝶结头饰', {
    ...f.options, character: true, previewOnly: true,
  }), { code: 'reference_limit_exceeded' });
  assert.equal(f.modelCalls(), 0); assert.equal(fs.existsSync(f.callsFile), false);
  assert.equal(fs.existsSync(path.join(f.root, 'render-records')), false);
});

test('the original closed-mouth request still needs its separate audit when prompt rewriting drops that constraint', async t => {
  const f = await fixture(t); let mouthChecks = 0;
  await assert.rejects(f.generateLocalImage('Q版鲸鱼娘挥手，闭嘴微笑', { ...f.options, character: true, previewOnly: true,
    model: async (messages, options) => {
      if (!options.json) return 'One chibi whale girl waving.';
      if (messages[0].content.some(item => item.text?.includes('【嘴部面部定位】'))) return JSON.stringify({ singleCharacter: true, faceVisible: true, confidence: 0.96, face: { left: 0.3, top: 0.3, width: 0.4, height: 0.25 } });
      if (messages[0].content.some(item => item.text?.includes('【独立嘴部核验】'))) {
        mouthChecks++;
        return JSON.stringify({ mouthState: 'open', mouthEvidence: 'Synthetic visible dark mouth interior' });
      }
      return JSON.stringify(checks);
    },
  }), error => error.code === 'artwork_validation_failed' && error.failedChecks.includes('expressionMouthMatch'));
  assert.equal(mouthChecks, 1);
  assert.deepEqual(fs.readdirSync(f.gallery), ['existing.txt']);
  const records = fs.readdirSync(path.join(f.root, 'render-records'));
  const record = JSON.parse(fs.readFileSync(path.join(f.root, 'render-records', records[0])));
  assert.equal(record.state, 'failed');
});

test('random seeds are resolved before dispatch and landscape records follow archived output', async t => {
  const f = await fixture(t, { flux: false });
  const result = await f.generateLocalImage('森林风景', { ...f.options, character: false });
  const record = JSON.parse(fs.readFileSync(result.renderRecordFile));
  assert.ok(Number.isInteger(record.seed) && record.seed >= 0 && record.seed <= 2147483647);
  assert.equal(record.args[record.args.indexOf('--seed') + 1], String(record.seed));
  assert.equal(record.steps, 6);
  assert.equal(record.sampler, 'lcm');
  assert.equal(record.models.length, 1);
  assert.equal(record.outputFile, result.file);
  assert.ok(record.outputFile.startsWith(f.gallery + path.sep));
  assert.equal(record.state, 'ready');
});

test('invalid seeds fail before model, renderer or record writes', async t => {
  const f = await fixture(t);
  for (const seed of [-2, 2147483648, 1.5, NaN, Infinity, '12787', null]) {
    await assert.rejects(f.generateLocalImage('Q版鲸鱼娘微笑', { ...f.options, seed }), RangeError);
  }
  assert.equal(f.modelCalls(), 0);
  assert.equal(fs.existsSync(f.callsFile), false);
  assert.equal(fs.existsSync(path.join(f.root, 'render-records')), false);
});

for (const rendererMode of ['timeout', 'cancel']) {
  test(`${rendererMode} leaves diagnostics and parameters without an output PNG`, async t => {
    const f = await fixture(t, { rendererMode });
    await assert.rejects(f.generateLocalImage('Q版鲸鱼娘微笑', { ...f.options, character: true, previewOnly: true, seed: 0 }),
      error => rendererMode === 'cancel' ? error.name === 'AbortError' : error.code === 'image_render_timeout');
    const directory = path.join(f.root, 'render-records');
    const files = fs.readdirSync(directory);
    assert.equal(files.length, 1);
    const record = JSON.parse(fs.readFileSync(path.join(directory, files[0])));
    assert.equal(record.seed, 0);
    assert.equal(record.state, rendererMode === 'cancel' ? 'cancelled' : 'failed');
    assert.equal(record.failureStage, 'rendering');
    assert.match(record.rendererOutputTail, /offline renderer diagnostic/);
    assert.ok(record.renderDurationMs >= 0);
    assert.equal(fs.existsSync(record.outputFile), false);
    assert.deepEqual(fs.readdirSync(f.gallery), ['existing.txt']);
  });
}
