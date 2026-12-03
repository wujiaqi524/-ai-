import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { setTimeout as pause } from 'node:timers/promises';
import { createVoiceClient } from '../companion/app/voice-client.mjs';
import { readVoiceProfile, matchesGeneratedVoice } from '../companion/app/voice-profile.mjs';
import { encodeVoiceForQq } from '../companion/app/reply-voice.mjs';
import { prepareVoiceText } from '../companion/app/voice-text.mjs';
import { diagnoseFailure } from '../companion/app/failure-diagnostics.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const directory = path.join(root, 'docs/review-20261202/b07-performance');
const reportFile = path.join(directory, 'application-benchmark.json');
const profileFile = path.join(root, 'companion/app/voice-profile.json');
const text = '好呀，你慢慢说，我听着呢。';
const args = process.argv.slice(2);
if (!args.length) {
  console.log(JSON.stringify({ preview: true, applicationSamples: 7, warmSamples: 5, idleReleaseMs: 90000,
    sameText: text, changesVoiceSettings: false, qqMessagesSent: 0, run: '--run' }));
} else {
  if (args.length !== 1 || args[0] !== '--run') throw Error('Usage: benchmark-continuous-voice.mjs [--run]');
  if (fs.existsSync(reportFile)) throw Error('A benchmark report already exists; inspect it before regenerating');
  fs.mkdirSync(directory, { recursive: true });
  const original = fs.readFileSync(profileFile), profile = readVoiceProfile();
  const client = createVoiceClient(), report = { date: new Date().toISOString(),
    scope: 'real-local-application-client-synthesis-and-encoding', sameText: text, idleTimeoutMs: 90000,
    voice: profile.voice, samples: [], qqMessagesSent: 0, modelCalls: 0,
    includesChatGeneration: false, includesQqDelivery: false, listeningAccepted: false, complete: false };
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + '\n');
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  function gpu() {
    try {
      const line = execFileSync('nvidia-smi', ['--query-gpu=memory.used,memory.total,utilization.gpu', '--format=csv,noheader,nounits'],
        { windowsHide: true, encoding: 'utf8', timeout: 5000 }).trim().split('\n')[0];
      const [usedMiB, totalMiB, utilizationPercent] = line.split(',').map(Number);
      return [usedMiB, totalMiB, utilizationPercent].every(Number.isFinite) ? { usedMiB, totalMiB, utilizationPercent, scope: 'whole-gpu-not-owned-worker-only' } : null;
    } catch { return null; }
  }
  async function ensureIdle() {
    if (digest(fs.readFileSync(profileFile)) !== digest(original)) throw Error('Saved voice changed during benchmark');
    const request = async url => {
      const response = await fetch(url, { ...(url.endsWith('voice-status') ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' } : {}), signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw Error('Live service status unavailable'); return response.json();
    };
    const [voice, image] = await Promise.all([request('http://127.0.0.1:3081/self/api/voice-status'), request('http://127.0.0.1:9528/health')]);
    if (!voice.ok || voice.value.queue?.active !== false || voice.value.queue?.waiting !== 0
      || !image.ok || image.imageGeneration?.busy !== false || image.taskRecovery?.activeJobs !== 0) throw Error('Production media is busy; benchmark stopped');
  }
  async function sample(label) {
    await ensureIdle();
    const before = client.status().worker;
    const started = Date.now();
    const record = await client.synthesize(prepareVoiceText(text).spokenText, { timeoutMs: 120000, beforeStart: ensureIdle });
    const synthesisMs = Date.now() - started;
    if (!matchesGeneratedVoice(record, 'speech', profile)) throw Error('Saved voice identity mismatch');
    const encodingStarted = Date.now(), encoded = await encodeVoiceForQq(record);
    const row = { label, synthesisMs, encodingMs: Date.now() - encodingStarted, totalWithCodecMs: Date.now() - started,
      queueWaitMs: record.queueWaitMs, workerElapsedMs: record.workerElapsedMs,
      preparationMs: record.preparationMs, generationMs: record.generationMs,
      engineFirstAudioMs: record.engineFirstAudioMs, modelReused: record.modelReused,
      durationMs: encoded.durationMs, seed: record.seed, instruction: record.instruction,
      workerStartsBefore: before.starts, workerStartsAfter: client.status().worker.starts, gpu: gpu(),
      audioSha256: digest(fs.readFileSync(record.audio)), qqSilkEncoded: true };
    report.samples.push(row); save(); console.log(JSON.stringify({ label, synthesisMs, encodingMs: row.encodingMs,
      preparationMs: row.preparationMs, modelReused: row.modelReused }));
    for (let i = 0; client.status().active && i < 100; i++) await pause(20);
  }
  try {
    report.gpuBefore = gpu();
    await sample('cold');
    for (let i = 1; i <= 5; i++) await sample('warm-' + i);
    const last = client.status(), idleStarted = Date.now();
    report.beforeIdle = last; save(); console.log('Waiting for the unchanged 90-second idle release; no new job submitted.');
    while (client.status().worker.running) {
      if (Date.now() - idleStarted > 110000) throw Error('Idle release did not finish within its measured allowance');
      await pause(1000);
    }
    report.idleRelease = { observed: true, observedWaitMs: Date.now() - idleStarted, after: client.status(), gpuAfterRelease: gpu() };
    save(); console.log(JSON.stringify({ idleReleased: true, observedWaitMs: report.idleRelease.observedWaitMs }));
    await sample('after-idle');
    const warm = report.samples.filter(row => row.label.startsWith('warm-'));
    report.checks = { fiveWarmReuse: warm.length === 5 && warm.every(row => row.modelReused === true),
      sameEngineProcessForWarm: report.beforeIdle.worker.starts === 1,
      idleReleased: report.idleRelease.observed,
      freshStartupAfterIdle: report.samples.at(-1).modelReused === false && report.samples.at(-1).workerStartsAfter === 2,
      fixedSeed: report.samples.every(row => row.seed === report.samples[0].seed),
      fixedInstruction: report.samples.every(row => row.instruction === report.samples[0].instruction),
      profileUnchanged: digest(fs.readFileSync(profileFile)) === digest(original) };
    report.complete = Object.values(report.checks).every(value => value === true); save();
    if (!report.complete) process.exitCode = 1;
  } catch (error) {
    report.failure = diagnoseFailure('voice', error); save(); console.error(report.failure.code); process.exitCode = 1;
  } finally {
    for (let i = 0; client.status().active && i < 200; i++) await pause(25);
    await client.close(); report.finalWorker = client.status().worker; save();
  }
}
