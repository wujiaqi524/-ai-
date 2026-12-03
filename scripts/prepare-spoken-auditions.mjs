import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { prepareVoiceText, VOICE_TEXT_VERSION } from '../companion/app/voice-text.mjs';
import { readVoiceProfile, matchesGeneratedVoice } from '../companion/app/voice-profile.mjs';
import { createVoiceClient } from '../companion/app/voice-client.mjs';
import { encodeVoiceForQq } from '../companion/app/reply-voice.mjs';
import { diagnoseFailure } from '../companion/app/failure-diagnostics.mjs';

const cases = [
  { id: 'greeting', title: '问候', original: '我在呢。你想聊点什么呀？', spoken: '在呢，接着聊。' },
  { id: 'comfort', title: '接住烦心事', original: '你今天忙了一天。事情还没有做完，确实很烦。', spoken: '忙了一天还没收尾，确实烦。' },
  { id: 'banter', title: '轻松接话', original: '这下被你猜中了。没有藏住。', spoken: '被你猜中了，没藏住。' },
  { id: 'explanation', title: '简短解释', original: '不是今天，是明天十五点零五分。先确认时间，再做安排。', spoken: '不是今天，是明天十五点零五分，先把时间确认好。' },
];
const root = fileURLToPath(new URL('../', import.meta.url));
const destination = path.join(root, 'docs', 'review-20261202', 'b06-auditions');
const profileFile = new URL('../companion/app/voice-profile.json', import.meta.url);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const args = process.argv.slice(2);
if (!args.length) {
  console.log(JSON.stringify({ preview: true, pairs: cases.length, localSamples: cases.length * 2,
    currentDefaultVoice: readVoiceProfile()?.voice?.label, changesVoiceSettings: false, sendsQqMessages: false,
    execute: 'node scripts/prepare-spoken-auditions.mjs --run' }));
} else {
  if (args.length !== 1 || args[0] !== '--run') throw Error('Usage: prepare-spoken-auditions.mjs [--run]');
  const initialBytes = fs.readFileSync(profileFile), profile = readVoiceProfile(), client = createVoiceClient();
  const reportFile = path.join(destination, 'report.json');
  if (fs.existsSync(reportFile)) throw Error('Audition report already exists; retain and inspect it before regenerating');
  fs.mkdirSync(destination, { recursive: true });
  const report = { version: VOICE_TEXT_VERSION, syntheticAuthoredSamples: true, qqMessagesSent: 0, modelCalls: 0,
    voice: { id: profile?.voice?.id, label: profile?.voice?.label, sha256: profile?.voice?.sha256, revision: profile?.revision },
    changesVoiceSettings: false, listeningAcceptance: 'pending', generatedSamples: [], failed: false };
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + '\n');
  async function assertIdle() {
    if (hash(fs.readFileSync(profileFile)) !== hash(initialBytes)) throw Error('Voice settings changed; sample set stopped');
    const response = await fetch('http://127.0.0.1:3081/self/api/voice-status', { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(5000) });
    const data = await response.json();
    if (!response.ok || !data.ok || data.value.queue?.active !== false || data.value.queue?.waiting !== 0) throw Error('Live speech service is busy or unverified');
    const image = await (await fetch('http://127.0.0.1:9528/health', { signal: AbortSignal.timeout(5000) })).json();
    if (!image.ok || image.imageGeneration?.busy !== false || image.taskRecovery?.activeJobs !== 0) throw Error('Live image service is busy or unverified');
  }
  try {
    await assertIdle();
    for (const sample of cases) for (const variant of ['original', 'spoken']) {
      const text = sample[variant], prepared = prepareVoiceText(text);
      if (!prepared.eligible) throw Error('Audition text is not eligible: ' + prepared.reason);
      const started = Date.now();
      const record = await client.synthesize(prepared.spokenText, { timeoutMs: 120000, delivery: 'chat', beforeStart: assertIdle });
      if (!matchesGeneratedVoice(record, 'speech', profile)) throw Error('Generated voice differs from the frozen default');
      const encoded = await encodeVoiceForQq(record), bytes = fs.readFileSync(record.audio);
      if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE'
        || !(encoded.durationMs > 0)) throw Error('Audio container or duration invalid');
      const name = sample.id + '-' + variant + '.wav';
      fs.copyFileSync(record.audio, path.join(destination, name));
      report.generatedSamples.push({ id: sample.id, title: sample.title, variant, authoredText: text,
        actualSpokenText: prepared.spokenText, file: name, durationMs: encoded.durationMs,
        elapsedMs: Date.now() - started, modelReused: record.modelReused === true,
        sha256: hash(bytes), waveValidated: true, qqSilkEncoded: true, listeningAcceptance: 'pending' });
      save(); console.log(JSON.stringify({ completed: report.generatedSamples.length, id: sample.id, variant,
        durationMs: encoded.durationMs, modelReused: record.modelReused === true }));
    }
    const page = ['# B06 本地口语试听对照', '', '固定当前少女默认音色及参数。文本为手写合成样例，未发送QQ；技术验证通过不代表主观听感已通过。', '',
      '| 场景 | 原句试听 | 口语句试听 |', '| --- | --- | --- |'];
    for (const sample of cases) page.push(`| ${sample.title} | [原句](${sample.id}-original.wav) | [口语句](${sample.id}-spoken.wav) |`);
    page.push('', '每组关注是否更随口、停顿是否自然、是否出现多余语气；保留认可的音色，候选文本未覆盖生产话术。', '', '详细文字、实际朗读内容、时长、模型复用及哈希见 [report.json](report.json)。');
    fs.writeFileSync(path.join(destination, '试听对照.md'), page.join('\n') + '\n');
    report.profileUnchanged = hash(fs.readFileSync(profileFile)) === hash(initialBytes);
    report.complete = report.generatedSamples.length === cases.length * 2 && report.profileUnchanged;
    save();
  } catch (error) {
    report.failed = true; report.complete = false; report.failure = diagnoseFailure('voice', error); save();
    console.error(report.failure.code); process.exitCode = 1;
  } finally {
    for (let count = 0; count < 20 && client.status().active; count++) await pause(50);
    await client.close();
  }
}
