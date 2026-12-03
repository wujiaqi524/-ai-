// A real local renderer smoke test. No network, QQ, service restart, or production gallery writes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { imageAcceptanceCases as developmentCases } from './image-acceptance-cases.mjs';
import { imageValidationCases } from './image-validation-cases.mjs';
import { imageCoverageCases } from './image-coverage-cases.mjs';

const validationSet = process.argv.includes('--validation-set');
const coverageSet = process.argv.includes('--coverage-set');
assert.ok(!(validationSet && coverageSet), 'Choose one case set');
const imageAcceptanceCases = validationSet ? imageValidationCases : coverageSet ? imageCoverageCases : developmentCases;

const app = path.resolve(import.meta.dirname, '..');
const production = path.join(app, 'image-engine');
const sandbox = path.join(import.meta.dirname, 'reference-preview-' + crypto.randomUUID().slice(0, 8));
const replaceExpressionFocus = process.argv.includes('--expression-replace-focus');
const expressionFocus = process.argv.includes('--expression-focus') || replaceExpressionFocus;
const expressionIdentity = process.argv.includes('--expression-identity');
assert.ok(!(replaceExpressionFocus && expressionIdentity), 'Do not combine expression replacement and identity experiments');
assert.ok(!(replaceExpressionFocus && process.argv.includes('--expression-focus')), 'Choose either appended or replacement expression focus');
const gpuVae = process.argv.includes('--gpu-vae');
const cpuVae = process.argv.includes('--cpu-vae');
const liveModel = process.argv.includes('--live-model');
const posePrimary = process.argv.includes('--pose-primary');
const compactPose = process.argv.includes('--compact-pose');
const neutralPose = process.argv.includes('--neutral-pose');
assert.ok(!neutralPose || compactPose, '--neutral-pose requires --compact-pose');
const neutralFacets = process.argv.includes('--neutral-facets');
assert.ok(!neutralFacets || (neutralPose && process.argv.includes('--positive-palette')), '--neutral-facets requires the complete neutral pose and palette candidate');
const compactPalette = process.argv.includes('--compact-palette');
const paletteGuidance = process.argv.includes('--palette-guidance');
const paletteHead = process.argv.includes('--palette-head');
const positivePalette = process.argv.includes('--positive-palette');
const readingGaze = process.argv.includes('--reading-gaze');
const readingProfile = process.argv.includes('--reading-profile');
const poseFreeProfile = process.argv.includes('--pose-free-profile');
const profileHead = process.argv.includes('--profile-head');
assert.ok(!profileHead || poseFreeProfile, '--profile-head requires --pose-free-profile');
assert.ok(!poseFreeProfile || readingProfile, '--pose-free-profile requires --reading-profile');
assert.ok(!readingProfile || readingGaze, '--reading-profile requires --reading-gaze');
assert.ok(!readingGaze || positivePalette, '--reading-gaze requires --positive-palette');
assert.ok(!positivePalette || paletteHead, '--positive-palette requires --palette-head');
assert.ok(!paletteHead || (compactPalette && paletteGuidance), '--palette-head requires --compact-palette and --palette-guidance');
assert.ok(!paletteGuidance || compactPalette, '--palette-guidance requires --compact-palette');
assert.ok(!compactPalette || compactPose, '--compact-palette requires --compact-pose');
const headOnly = process.argv.includes('--head-only');
const structureIndex = process.argv.indexOf('--structure-config');
const structureConfig = structureIndex < 0 ? null : JSON.parse(fs.readFileSync(process.argv[structureIndex + 1], 'utf8'));
if (compactPalette) assert.ok(!posePrimary && !headOnly && !expressionFocus && !expressionIdentity && !structureConfig, 'Palette comparison cannot combine other reference overrides');
const frozenScene = process.argv.includes('--frozen-scene');
assert.ok(!(gpuVae && cpuVae), 'Choose either --gpu-vae or --cpu-vae');
let vaeBackend;
const seedOption = process.argv.indexOf('--seed');
const caseOption = process.argv.indexOf('--case');
const caseName = caseOption < 0 ? (validationSet ? 'holdout-wave' : 'forest') : process.argv[caseOption + 1];
assert.ok(Object.hasOwn(imageAcceptanceCases, caseName), 'Unknown acceptance case');
const seed = seedOption < 0 ? (validationSet ? imageAcceptanceCases[caseName].seed : -1) : Number(process.argv[seedOption + 1]);
assert.ok(Number.isSafeInteger(seed) && seed >= -1 && seed <= 2147483647, 'Invalid preview seed');
if (validationSet || coverageSet) {
  if (coverageSet && seedOption < 0) throw Error('Coverage cases require their explicit fixed seed');
  assert.equal(seed, imageAcceptanceCases[caseName].seed, 'Evaluation seed is frozen');
  assert.ok(!expressionFocus && !expressionIdentity && !posePrimary && !compactPose && !headOnly && !structureConfig && !cpuVae && !process.argv.includes('--scene-report'), 'Evaluation cannot use tuning overrides');
}
const focus = expressionFocus ? {
  source: path.join(production, 'references/03_表情/Q版/表情微笑__AATINF-C12.jpg'),
  sourceSha256: '9cdaf7d85ea946280546409d18a5a0f894deebf07d85f577a2b360f2bd5f9f61',
  rect: { left: 340, top: 330, width: 350, height: 240 },
  file: path.join(sandbox, 'expression-focus.png'),
} : null;
const busy = execFileSync('powershell.exe', ['-NoProfile', '-Command', "@(Get-Process -Name sd-cli -ErrorAction SilentlyContinue).Count"], { encoding: 'utf8', timeout: 5000 }).trim();
assert.equal(Number(busy), 0, 'Another local renderer is running; do not compete for GPU memory');
fs.mkdirSync(sandbox, { recursive: true });
let neutralPoseCrop = null;
if (neutralPose) {
  assert.ok(imageAcceptanceCases[caseName].developmentOnly && caseName.startsWith('neutral-') && !validationSet && !coverageSet, 'Neutral pose experiment is limited to neutral development cases');
  const source = path.join(production, 'references/01_形象/Q版/鲸鱼娘基础六视图__XW-base-six-views.png');
  const rect = { left: 545, top: 0, width: 465, height: 495 };
  const file = path.join(sandbox, 'neutral-standing-pose.png');
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex'), '451fccc6f5ce644d65ba4d63981a94745bc38dff8a51679e33528f853942f259', 'Reviewed neutral source changed');
  const { default: sharp } = await import(pathToFileURL(path.join(app, '../dsh-app/node_modules/sharp/dist/index.mjs')).href);
  await sharp(source).extract(rect).png().toFile(file);
  neutralPoseCrop = { source, rect, file, sourceSha256: crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex') };
}
let paletteHeadCrop = null;
if (paletteHead) {
  const source = path.join(production, profileHead ? 'references/01_形象/Q版/侧面全身__AATINF-C05.jpg' : 'references/03_表情/Q版/表情微笑__AATINF-C12.jpg');
  const rect = profileHead ? { left: 150, top: 0, width: 700, height: 540 } : { left: 95, top: 0, width: 770, height: 535 };
  const file = path.join(sandbox, 'palette-head.png');
  if (neutralFacets) assert.equal(crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex'), '9cdaf7d85ea946280546409d18a5a0f894deebf07d85f577a2b360f2bd5f9f61', 'Reviewed face source changed');
  const { default: sharp } = await import(pathToFileURL(path.join(app, '../dsh-app/node_modules/sharp/dist/index.mjs')).href);
  await sharp(source).extract(rect).png().toFile(file);
  paletteHeadCrop = { source, rect, file, sourceSha256: crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex') };
}
let headCrops = [];
if (headOnly) {
  assert.ok(!expressionFocus && !expressionIdentity && !posePrimary && !compactPose && !structureConfig, 'Head-only experiment cannot combine other reference overrides');
  const { default: sharp } = await import(pathToFileURL(path.join(app, '../dsh-app/node_modules/sharp/dist/index.mjs')).href);
  for (const [name, sourceName, rect] of [
    ['identity-head', '正面全身__AATINF-C04.jpg', { left: 95, top: 0, width: 770, height: 525 }],
    ['expression-head', '表情微笑__AATINF-C12.jpg', { left: 95, top: 0, width: 770, height: 535 }],
  ]) {
    const source = path.join(production, name === 'identity-head' ? 'references/01_形象/Q版' : 'references/03_表情/Q版', sourceName);
    const file = path.join(sandbox, name + '.png');
    await sharp(source).extract(rect).png().toFile(file);
    headCrops.push({ name, source, file, rect, sourceSha256: crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex') });
  }
}
if (focus) {
  const bytes = fs.readFileSync(focus.source);
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), focus.sourceSha256);
  const { default: sharp } = await import(pathToFileURL(path.join(app, '../dsh-app/node_modules/sharp/dist/index.mjs')).href);
  await sharp(bytes).extract(focus.rect).png().toFile(focus.file);
}
for (const name of ['output', 'tmp', 'cache', 'flux2-lab/work']) fs.mkdirSync(path.join(sandbox, name), { recursive: true });
for (const [source, target] of [['references', 'references'], ['bin', 'bin'], ['flux2-lab/models', 'flux2-lab/models']]) fs.symlinkSync(path.join(production, source), path.join(sandbox, target), 'junction');
for (const name of ['ready.json', 'character-reference.json', 'flux2-lab/work/models-verified.json']) fs.copyFileSync(path.join(production, name), path.join(sandbox, name));
const oldRoot = "const ROOT = 'E:/NimuQDock-dsh/companion/app/image-engine';";
const newRoot = `const ROOT = ${JSON.stringify(sandbox.replaceAll('\\', '/'))};`;
for (const name of ['image-engine.mjs', 'character-art.mjs']) {
  let source = fs.readFileSync(path.join(app, name), 'utf8');
  assert.ok(source.includes(oldRoot));
  source = source.replace(oldRoot, newRoot)
    .replace("const PORTRAIT_ROOT = 'E:/NimuQDock-dsh/companion/portrait';", `const PORTRAIT_ROOT = ${JSON.stringify(path.join(sandbox, 'portraits'))};`)
    .replace("'../dsh-app/node_modules/sharp/dist/index.mjs'", JSON.stringify(pathToFileURL(path.join(app, '../dsh-app/node_modules/sharp/dist/index.mjs')).href));
  if (name === 'image-engine.mjs') {
    if (headOnly) {
      const insertion = '      const refs = selectedReferences.map(item => item.file);';
      assert.ok(source.includes(insertion));
      source = source.replace(insertion, `      selectedReferences = selectedReferences.map(item => item.role === 'character identity and form'
        ? { ...item, file: ${JSON.stringify(headCrops[0].file)} }
        : item.role.startsWith('expression only') ? { ...item, file: ${JSON.stringify(headCrops[1].file)} } : item);
${insertion}`);
    }
    const backend = source.match(/diffusion=Vulkan1,te=CPU,vae=(CPU|Vulkan1)/u);
    assert.ok(backend, 'Preview backend override no longer matches production');
    vaeBackend = gpuVae ? 'Vulkan1' : cpuVae ? 'CPU' : backend[1];
    source = source.replace(backend[0], `diffusion=Vulkan1,te=CPU,vae=${vaeBackend}`);
    if (structureConfig) {
      const insertion = '      const refs = selectedReferences.map(item => item.file);';
      assert.ok(source.includes(insertion));
      source = source.replace(insertion, `      selectedReferences = [{ file: ${JSON.stringify(structureConfig.reference)}, role: 'single primary character body, anatomy and pose' }];\n${insertion}`);
      const promptLine = source.split('\n').find(line => line.includes('const guidedPrompt ='));
      assert.ok(promptLine);
      source = source.replace(promptLine, `      const guidedPrompt = ${JSON.stringify(structureConfig.renderPrompt)};`);
    }
    if (posePrimary || compactPose) {
      const insertion = '      const refs = selectedReferences.map(item => item.file);';
      assert.ok(source.includes(insertion));
      source = source.replace(insertion, `      const pose = artProfile.variations.find(item => item.use === 'pose');
      if (!pose) throw Error('Pose-primary experiment requires an explicit pose reference');
      selectedReferences = [
        { file: ${neutralPose ? JSON.stringify(neutralPoseCrop.file) : 'pose.file'}, role: 'primary character identity, full body anatomy, exact pose and costume; preserve its two hands and two feet; do not combine with a standing body' },
        ${compactPose ? '' : "{ file: JSON.parse(fs.readFileSync(path.join(ROOT, 'pose-primary.json'), 'utf8')).expression, role: 'cropped face expression only, no additional body or limbs' },"}
        ...selectedReferences.filter(item => item.role.startsWith('environment only')),
      ];
${insertion}`);
      source = source.replace('Identity and canonical colors always come from the first two images.', 'Character identity, body, pose and costume come from image 1; image 2 controls facial expression only.');
      if (compactPose) {
        const promptLine = source.split('\n').find(line => line.includes('const guidedPrompt ='));
        assert.ok(promptLine);
        source = source.replace(promptLine, '      const guidedPrompt = `Use image 1 as the single character and exact body pose. Keep its existing limb arrangement and costume. Use image 2 only for the environment. Create one standalone 2D anime illustration. ${scene}`;');
      }
    }
    if (compactPalette) {
      const insertion = '      const refs = selectedReferences.map(item => item.file);';
      assert.ok(source.includes(insertion));
      const palette = paletteHead ? paletteHeadCrop.file : path.join(production, 'references/01_形象/配色与身体特征/头发渐变与眼睛拆解__AATINF-C38.jpg');
      source = source.replace(insertion, `      selectedReferences.push({ file: ${JSON.stringify(palette)}, role: 'canonical color gradient and eye colors only; no body or pose' });\n${insertion}`);
      if (poseFreeProfile) {
        source = source.replace(insertion, `      selectedReferences[0] = { ...selectedReferences[0], file: ${JSON.stringify(paletteHeadCrop.file)} };\n${insertion}`);
      }
      if (paletteGuidance) {
        const promptLine = source.split('\n').find(line => line.includes('const guidedPrompt ='));
        assert.ok(promptLine);
        source = source.replace(promptLine, promptLine.replace('${scene}`;', '${scene} Image 3 is exclusively the canonical hair and eye color reference: deep indigo at the crown, clearly blue middle hair, soft pale blue only at the curled tips. Replace gray-purple hair with that blue gradient. Do not copy text or swatch layout. Keep exactly the two book-holding hands from image 1. Her eyes must be OPEN and looking downward at the book; do not copy the closed eyelids from image 1.`;'));
        if (positivePalette) {
          source = source.replace('deep indigo at the crown, clearly blue middle hair, soft pale blue only at the curled tips. Replace gray-purple hair with that blue gradient.', 'deep indigo crown and bangs, saturated medium blue covering the full middle lengths and side locks, with a small amount of muted pale blue restricted to the very ends of the curls. Both irises are clear cornflower blue with deep blue outer rings.');
        }
        if (readingGaze) {
          const previous = 'Her eyes must be OPEN and looking downward at the book; do not copy the closed eyelids from image 1.';
          assert.ok(source.includes(previous));
          source = source.replace(previous, 'READING GAZE: Tilt her entire head and chin downward toward the open pages. Show both blue irises visibly lowered within partially lowered eyelids, with the pupils directed at the center of the book below her face. Her eye line must intersect the pages. She is absorbed in reading, not posing for the viewer. Keep eyes partly OPEN, not closed. Preserve the two existing book-holding hands and the closed-mouth smile.');
          if (readingProfile) {
            source = source.replace('Use image 1 as the single character and exact body pose. Keep its existing limb arrangement and costume.', 'Use image 1 for the single character, costume and exactly two hands holding one book. Change the viewing angle to a clear three-quarter SIDE VIEW, with her nose pointing toward the left edge of the picture.');
            const gazeLine = source.split('\n').find(line => line.includes('const guidedPrompt ='));
            assert.ok(gazeLine);
            source = source.replace(gazeLine, gazeLine.replace('`;',' CAMERA AND BOOK GEOMETRY: The camera sees the side of her face and the open book in front of her nose. Lift the open book to just below eye level, with the pages facing her face, not the camera. Clearly show the visible blue iris turned toward the left and downward directly at the nearest page. Her nose, pupils and the book share the same leftward direction; she does not turn her face toward the viewer. Both connected hands grip this same book, no extra hands.`;'));
          }
        }
      }
    }
    if (neutralFacets) {
      const insertion = '      const refs = selectedReferences.map(item => item.file);';
      assert.ok(source.includes(insertion));
      source = source.replace(insertion, `      selectedReferences[0].role = 'body proportions, anatomy and relaxed arms-down pose ONLY; ignore its white base suit';
      artProfile.variations = artProfile.variations.map(item => item.use === 'pose' ? { ...item, file: ${JSON.stringify(neutralPoseCrop?.file)}, asset: ${JSON.stringify(neutralPoseCrop?.file)}, tags: ['reviewed neutral pose crop'], source: ${JSON.stringify(neutralPoseCrop)} } : item);
      for (const item of artProfile.variations.filter(item => item.use === 'outfit')) selectedReferences.push({ file: item.file, role: 'requested replacement garment construction and colors ONLY; ignore all bodies, poses and layouts' });
      if (artProfile.styleReference && artProfile.style.id !== 'classic-canon') selectedReferences.push({ file: artProfile.styleReference, role: 'rendering style only' });
${insertion}`);
      const promptLine = source.split('\n').find(line => line.includes('const guidedPrompt ='));
      assert.ok(promptLine);
      source = source.replace(promptLine, '      const guidedPrompt = `Create exactly one full-body chibi whale girl in a single 2D illustration. Reference roles: ${selectedReferences.map((item, index) => `image ${index + 1}: ${item.role}`).join("; ")}. Use image 1 ONLY for body proportions and the two relaxed arms close to her sides, hands separately near the hips. Replace its white base suit with the clothing explicitly requested in the scene. Image 2 controls the environment only. Image 3 controls face, closed-mouth smile and canonical hair/eye colors only: deep indigo crown, saturated blue middle lengths, pale blue restricted to curl tips, cornflower-blue irises. Follow any additional garment and rendering-style references only for their stated facets. Ignore all reference sheet layouts, text, duplicate people and unwanted gestures. Do not add objects. The scene determines the final outfit and visual style: ${scene}`;');
    }
    if (expressionIdentity) {
      const insertion = '      const refs = selectedReferences.map(item => item.file);';
      assert.ok(source.includes(insertion));
      source = source.replace(insertion, `      const expressionIdentity = artProfile.variations.find(item => item.use === 'expression');
      if (!expressionIdentity || !expressionIdentity.file.endsWith('__AATINF-C12.jpg')) throw Error('This isolated experiment requires the vetted AATINF-C12 reference');
      const canonicalIdentity = selectedReferences[0];
      selectedReferences[0] = { file: expressionIdentity.file, role: 'canonical character identity and form WITH the required closed-mouth expression; the closed mouth must be preserved' };
      selectedReferences.push({ ...canonicalIdentity, role: 'canonical costume and body silhouette only; ignore this image facial expression' });
${insertion}`);
    }
    if (focus) {
      const insertion = '      const refs = selectedReferences.map(item => item.file);';
      assert.ok(source.includes(insertion));
      const replacement = replaceExpressionFocus
        ? `      const expressionIndex = selectedReferences.findIndex(item => item.role.startsWith('expression only'));
      if (expressionIndex < 0 || !selectedReferences[expressionIndex].file.endsWith('__AATINF-C12.jpg')) throw Error('Replacement experiment requires the vetted C12 expression');
      selectedReferences[expressionIndex] = { ...selectedReferences[expressionIndex], file: ${JSON.stringify(focus.file)} };`
        : `      selectedReferences.push({ file: ${JSON.stringify(focus.file)}, role: 'exact facial expression detail cropped from the selected expression reference; copy the closed mouth, eyes and brows; this is not a separate character or an inset to draw' });`;
      source = source.replace(insertion, `${replacement}\n${insertion}`);
    }
  }
  fs.writeFileSync(path.join(sandbox, name), source);
}
if (liveModel) {
  for (const name of ['model-request.mjs', 'deadline.mjs']) fs.copyFileSync(path.join(app, name), path.join(sandbox, name));
} else fs.writeFileSync(path.join(sandbox, 'model-request.mjs'), "export function requestModel() { throw Error('Network model disabled in isolated preview'); }\n");
for (const name of ['image-renderer.mjs', 'image-timeouts.mjs']) fs.copyFileSync(path.join(app, name), path.join(sandbox, name));
if (!liveModel) globalThis.fetch = async () => { throw Error('Network disabled in isolated preview'); };
const { requestModel } = await import(pathToFileURL(path.join(sandbox, 'model-request.mjs')).href);
const { generateLocalImage, imageEngineStatus } = await import(pathToFileURL(path.join(sandbox, 'image-engine.mjs')).href);
assert.equal(imageEngineStatus().referenceGenerationAvailable, true);
const { request } = imageAcceptanceCases[caseName];
const sceneReportIndex = process.argv.indexOf('--scene-report');
const scene = sceneReportIndex < 0 ? imageAcceptanceCases[caseName].scene
  : JSON.parse(fs.readFileSync(process.argv[sceneReportIndex + 1], 'utf8')).scene;
assert.ok(typeof scene === 'string' && scene.trim(), 'Scene must be nonempty');
if (posePrimary) {
  const { default: sharp } = await import(pathToFileURL(path.join(app, '../dsh-app/node_modules/sharp/dist/index.mjs')).href);
  const { selectCommunityReference } = await import(pathToFileURL(path.join(sandbox, 'character-art.mjs')).href);
  const plan = selectCommunityReference(request);
  const expression = plan.variations.find(item => item.use === 'expression');
  assert.ok(expression, 'Experiment needs an expression reference');
  const metadata = await sharp(expression.file).metadata();
  assert.equal(plan.form, 'chibi');
  assert.equal(metadata.width, 1024);
  assert.equal(metadata.height, 1024);
  const rect = { left: 240, top: 255, width: 540, height: 280 };
  const cropped = path.join(sandbox, 'pose-expression-face.png');
  await sharp(expression.file).extract(rect).png().toFile(cropped);
  fs.writeFileSync(path.join(sandbox, 'pose-primary.json'), JSON.stringify({ expression: cropped, source: expression.file, rect }));
}
const started = Date.now();
const rendererLog = path.join(sandbox, 'renderer-output.jsonl');
let error = '';
let generated;
const stages = [];
try {
  generated = await generateLocalImage(request, {
    character: imageAcceptanceCases[caseName].character ?? true, previewOnly: true, seed, requestId: 'isolated-reference-combination', recipient: 'local-preview',
    model: liveModel ? async (messages, options) => frozenScene && !options.json ? scene : requestModel(messages, options) : async (_messages, options) => options.json ? JSON.stringify({ anime: false, noRealPeople: false, reason: 'Awaiting manual visual review; no automated approval is claimed in this isolated smoke test.' }) : scene,
    onProgress: status => { stages.push({ stage: status.stage, ms: Date.now() - started }); console.log(JSON.stringify(stages.at(-1))); },
    onRendererOutput: output => fs.appendFileSync(rendererLog, JSON.stringify({ ms: Date.now() - started, ...output }) + '\n'),
  });
} catch (err) { error = String(err.message); }
const images = ['output', 'previews'].flatMap(folder => {
  const directory = path.join(sandbox, folder);
  return fs.existsSync(directory) ? fs.readdirSync(directory).filter(name => name.endsWith('.png')).map(name => path.join(directory, name)) : [];
});
if (generated?.file && !images.includes(generated.file)) images.push(generated.file);
const report = { sandbox, caseName, request, scene, seed, gpuVae: vaeBackend === 'Vulkan1', vaeBackend, rendererLog, expressionIdentity, replaceExpressionFocus, expressionFocus: focus, elapsedMs: Date.now() - started, images, stages, rendererError: images.length ? null : error, pipelineError: error || null, liveModel, automaticApproval: liveModel && generated?.verification?.passed === true, manualReviewRequired: true, networkUsed: liveModel, qqSent: false, productionGalleryChanged: false };
report.validationSet = validationSet;
report.coverageSet = coverageSet;
report.automaticCheckMode = liveModel ? 'live-model' : 'disabled-with-rejecting-test-double';
const recordDirectory = path.join(sandbox, 'render-records');
report.renderRecords = fs.existsSync(recordDirectory) ? fs.readdirSync(recordDirectory).filter(name => name.endsWith('.json')).map(name => path.join(recordDirectory, name)) : [];
report.posePrimary = posePrimary;
report.structureConfig = structureConfig;
report.compactPose = compactPose;
report.neutralPoseCrop = neutralPoseCrop;
report.neutralFacets = neutralFacets;
report.compactPalette = compactPalette;
report.paletteGuidance = paletteGuidance;
report.paletteHeadCrop = paletteHeadCrop;
report.positivePalette = positivePalette;
report.readingGaze = readingGaze;
report.readingProfile = readingProfile;
report.poseFreeProfile = poseFreeProfile;
report.profileHead = profileHead;
report.headOnly = headOnly;
report.headCrops = headCrops;
report.frozenScene = frozenScene;
report.promptModelUsed = liveModel && !frozenScene;
fs.writeFileSync(path.join(sandbox, 'preview-report.json'), JSON.stringify(report, null, 2));
fs.writeFileSync(path.join(import.meta.dirname, 'latest-reference-preview.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ sandbox, images, elapsedMs: report.elapsedMs, rendererError: report.rendererError }));
if (!images.length) process.exitCode = 1;
