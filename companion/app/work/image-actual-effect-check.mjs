// Isolated real-render preview: real local diffusion model, but no live LLM,
// image service, NapCat, QQ, or persistent receipt/history writes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { createSelfieHandler } from '../selfie.mjs';

const APP = 'E:/NimuQDock-dsh/companion/app';
const PROD_ROOT = path.join(APP, 'image-engine');
const WORK = path.join(APP, 'work');
const SANDBOX = path.join(WORK, `image-actual-sandbox-${crypto.randomUUID()}`);
const MOCK_UID = '123456789';
const JOB_ID = crypto.randomUUID();
const runAbort = new AbortController();
const records = [];
const onebotCalls = [];
const logs = [];
const stages = [];
let server;
let outputFile = '';
let rendererUsed = '';
let mockModelCalls = 0;
let networkBlocked = false;

function rendererCount() {
  const script = "@(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'sd-cli.exe' -and $_.ExecutablePath -like 'E:\\NimuQDock-dsh\\companion\\app\\image-engine\\*' }).Count";
  const value = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8', timeout: 4000 }).trim();
  return Number(value || 0);
}

function installSandboxRuntime() {
  fs.mkdirSync(SANDBOX, { recursive: true });
  for (const dir of ['output', 'tmp', 'cache']) fs.mkdirSync(path.join(SANDBOX, dir), { recursive: true });
  fs.cpSync(path.join(PROD_ROOT, 'references'), path.join(SANDBOX, 'references'), { recursive: true });
  for (const name of ['ready.json', 'character-reference.json', 'work/models-verified.json']) {
    const source = path.join(PROD_ROOT, name);
    if (fs.existsSync(source)) {
      const target = path.join(SANDBOX, name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(source, target);
    }
  }

  const engineSource = fs.readFileSync(path.join(APP, 'image-engine.mjs'), 'utf8');
  const artSource = fs.readFileSync(path.join(APP, 'character-art.mjs'), 'utf8');
  const oldRoot = "const ROOT = 'E:/NimuQDock-dsh/companion/app/image-engine';";
  const newRoot = `const ROOT = ${JSON.stringify(SANDBOX.replaceAll('\\', '/'))};`;
  assert.ok(engineSource.includes(oldRoot) && artSource.includes(oldRoot), 'production module layout changed; refusing to build sandbox');
  const sharpUrl = pathToFileURL(path.join(APP, '..', 'dsh-app', 'node_modules', 'sharp', 'dist', 'index.mjs')).href;
  const isolatedEngine = engineSource.replace(oldRoot, newRoot);
  const isolatedArt = artSource.replace(oldRoot, newRoot)
    .replace("'../dsh-app/node_modules/sharp/dist/index.mjs'", `'${sharpUrl}'`);
  fs.writeFileSync(path.join(SANDBOX, 'image-engine.mjs'), isolatedEngine, 'utf8');
  fs.writeFileSync(path.join(SANDBOX, 'character-art.mjs'), isolatedArt, 'utf8');
  fs.writeFileSync(path.join(SANDBOX, 'model-request.mjs'), "export async function requestModel() { throw new Error('blocked: offline visual check'); }\n", 'utf8');
}

function localGet(port, requestPath) {
  return new Promise((resolve, reject) => {
    const req = http.get({ hostname: '127.0.0.1', port, path: requestPath, timeout: 450000 }, res => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
        catch (error) { reject(error); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('isolated preview request timed out')));
    req.on('error', reject);
  });
}

const realFetch = globalThis.fetch;
globalThis.fetch = async () => { networkBlocked = true; throw new Error('blocked: no external fetch in actual-effect check'); };
let monitor;
try {
  assert.equal(rendererCount(), 0, 'production renderer is busy; actual-effect check must wait');
  installSandboxRuntime();
  const engine = await import(pathToFileURL(path.join(SANDBOX, 'image-engine.mjs')).href);
  assert.equal(engine.imageEngineStatus().available, true, 'verified local renderer/model is unavailable');

  const mockModel = async () => {
    mockModelCalls++;
    if (mockModelCalls === 1) return 'A single chibi 2D anime illustration of the blue-haired whale girl with blue eyes, small side fins, one curved ahoge and a whale tail, wearing her classic navy and warm-white maid outfit. Clean simple pale-blue backdrop.';
    return JSON.stringify({ anime: true, noRealPeople: true, singleCharacter: true, characterMatch: true,
      blueHair: true, whaleFeatures: true, paletteMatch: true, formMatch: true, styleMatch: true,
      maidOutfit: true, sideHeadFins: true, curvedAhoge: true, noHorn: true,
      sceneMatch: true, handsOk: true, anatomyOk: true, reason: 'mocked offline verifier; visual inspection required' });
  };

  const generateImage = async (prompt, options) => {
    const result = await engine.generateLocalImage(prompt, {
      model: mockModel, character: true, previewOnly: true, requestId: options.requestId,
      recipient: options.recipient, signal: AbortSignal.any([options.signal, runAbort.signal]),
      onProgress: status => { stages.push(status?.stage); options.onProgress(status); },
    });
    rendererUsed = JSON.parse(fs.readFileSync(result.file + '.verification.json', 'utf8')).generationEngine ?? 'unknown';
    const stamp = new Date().toISOString().replace(/[:.]/gu, '-');
    outputFile = path.join(WORK, `image-actual-effect-${stamp}.png`);
    fs.copyFileSync(result.file, outputFile);
    return { ...result, file: outputFile };
  };

  const handler = createSelfieHandler({
    createTransportGate: () => ({ assertReady: async () => ({ id: 'preview-fixture', apiBase: 'http://127.0.0.1:3000' }) }),
    fetch: async (url, options) => {
      onebotCalls.push({ url, body: JSON.parse(options.body) });
      return { ok: true, json: async () => ({ retcode: 0, data: { message_id: 700001 } }) };
    },
    log: message => logs.push(message),
    listImages: () => [],
    generateImage,
    engineStatus: engine.imageEngineStatus,
    generationProgress: engine.imageGenerationProgress,
    describeImage: async () => 'isolated preview; description intentionally mocked',
    chooseImage: async () => { throw new Error('gallery path was not requested'); },
    recordDelivery: (uid, record) => records.push({ uid, record }),
    lastDelivery: () => null,
    deliveryForJob: () => null,
    loadUsers: () => ({ owner: MOCK_UID, defaultRole: 'none', roles: {} }),
    readImage: file => fs.readFileSync(file),
    understandingStatus: () => ({ available: false }),
  });
  server = http.createServer(handler);
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', error => error ? reject(error) : resolve()));

  monitor = setInterval(() => {
    try {
      if (rendererCount() > 1) runAbort.abort(new Error('another renderer started; aborting preview to protect production work'));
    } catch { runAbort.abort(new Error('could not verify renderer exclusivity; aborting preview')); }
  }, 1000);

  const url = new URL(`http://127.0.0.1:${server.address().port}/selfie`);
  url.searchParams.set('to', MOCK_UID);
  url.searchParams.set('job', JOB_ID);
  url.searchParams.set('prompt', '小鲸鱼娘');
  const result = await localGet(server.address().port, url.pathname + url.search);
  assert.equal(result.status, 200);
  assert.equal(result.body.state, 'sent');
  assert.equal(result.body.generated, true);
  assert.equal(result.body.messageId, 700001);
  assert.ok(result.body.bytes >= 8000);
  assert.equal(onebotCalls.length, 1);
  assert.equal(onebotCalls[0].body.user_id, Number(MOCK_UID));
  assert.equal(onebotCalls[0].body.message[0].type, 'image');
  assert.equal(records.length, 1);
  assert.equal(records[0].uid, MOCK_UID);
  assert.equal(records[0].record.messageId, 700001);
  assert.ok(stages.includes('rendering') && stages.includes('generated'));

  const progressUrl = new URL(`http://127.0.0.1:${server.address().port}/progress`);
  progressUrl.searchParams.set('id', JOB_ID);
  progressUrl.searchParams.set('to', MOCK_UID);
  const progress = await localGet(server.address().port, progressUrl.pathname + progressUrl.search);
  assert.equal(progress.body.progress.state, 'sent');
  assert.equal(progress.body.progress.generation.stage, 'generated');

  const artifact = fs.readFileSync(outputFile);
  assert.equal(artifact.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  fs.writeFileSync(outputFile + '.report.json', JSON.stringify({
    result: 'actual local image rendered', generatedBytes: artifact.length,
    renderer: rendererUsed, mockScenePrompt: true, mockVisualVerifier: true,
    mockImageDescription: true, mockOneBotReceipt: true, mockModelCalls: mockModelCalls,
    realNetworkCalls: networkBlocked, qqHistoryWrites: false,
  }, null, 2), 'utf8');

  console.log(JSON.stringify({ ok: true, imagePath: outputFile, imageBytes: artifact.length,
    state: result.body.state, generated: result.body.generated, renderer: rendererUsed, stages: [...new Set(stages)],
    mockOneBotReceipt: true, mockedModelCalls: mockModelCalls, realNetworkCalls: networkBlocked,
    qqHistoryWrites: false }, null, 2));
} finally {
  clearInterval(monitor);
  globalThis.fetch = realFetch;
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  const base = path.resolve(WORK) + path.sep;
  const target = path.resolve(SANDBOX);
  if (target.startsWith(base) && path.basename(target).startsWith('image-actual-sandbox-')) fs.rmSync(target, { recursive: true, force: true });
}

