import test from 'node:test';
import assert from 'node:assert/strict';
import { voiceModeDirective, createVoiceReplyModes } from '../../companion/app/voice-reply-mode.mjs';
import { createTurnPlan } from '../../companion/app/turn-plan.mjs';
import { reviewReply, finalizeReply } from '../../companion/app/reply-review.mjs';
import { voiceCapabilityContext } from '../../companion/app/reply-voice.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readVoiceEngineFiles } from '../../companion/app/voice-engine-status.mjs';

test('natural invitation to chat by voice enables continuous mode and does not require magic wording', async () => {
  for (const text of ['我们语音聊呗', '我们语音聊🈶', '咱们用语音聊吧', '语音聊呀']) {
    assert.deepEqual(voiceModeDirective(text), { mode: 'voice', override: 'voice' });
    const plan = await createTurnPlan({ text, identity: { accountId: 'fixture', conversationKey: 'qq:111111', userId: '111111', messageId: 1 }, revision: 1, resolve: async () => ({}) });
    assert.equal(plan.voice, true);
  }
  for (const text of ['他说“我们语音聊呗”', '我们语音聊是什么意思', '如果我们语音聊呗']) assert.equal(voiceModeDirective(text).mode, null);
  assert.equal(voiceModeDirective('别用语音聊').mode, 'text');
});

test('QQ record replies never require the user to start a real-time call', async () => {
  const user = '你发一句语音听听';
  for (const draft of ['我这边得你打开语音通话才行，你点一下通话按钮。', '得你先发起通话，我才能开口说呀。']) {
    assert.ok(reviewReply(draft, { user }).reasons.includes('invented-voice-call-requirement'));
    let calls = 0;
    const result = await finalizeReply(draft, { user }, async request => {
      assert.match(request, /不是实时通话/u); calls++; return '嗯，我在呢，直接在这里聊就好。';
    });
    assert.equal(calls, 1); assert.doesNotMatch(result.text, /先发起通话|打开语音通话/u);
  }
  const voice = { id: 'fixture', sha256: 'fixture' }, profile = { schemaVersion: 1, mode: 'single', switchingEnabled: false,
    voice, reviews: { speech: { status: 'approved' } } };
  assert.match(voiceCapabilityContext('qq:111111', user, { profile, settings: { enabled: true, maxChars: 120 }, engineReady: true, identityVerified: true }), /不需要用户拨打电话/u);
});

test('a coherent slightly longer answer is not replaced with a failure sentence or rewritten only for length', async () => {
  const draft = '这种小吃通常是把调好的汁直接浇上去，外皮能挂住味道，里面还是软的。不同店的汁可能偏辣、偏鲜，也可能带一点甜味，具体还得看当地做法。';
  const result = await finalizeReply(draft, { user: '这个怎么跟你说呢，反正很好吃' }, () => { throw Error('Do not call a model for a length-only preference'); });
  assert.equal(result.text, draft); assert.equal(result.revised, false); assert.ok(result.reasons.includes('length-only-kept'));
  const flawed = reviewReply(draft + '先去吃口饭，吃完再来。', { user: '想聊聊天' });
  assert.ok(flawed.reasons.includes('unsolicited-care'));
});

test('runtime file readiness detects a quarantined CLI and does not require the download cache', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nimu-live-runtime-'));
  t.after(() => { assert.equal(path.dirname(root), os.tmpdir()); assert.ok(path.basename(root).startsWith('nimu-live-runtime-')); fs.rmSync(root, { recursive: true }); });
  const runtime = path.join(root, 'runtime', 'fixture'); fs.mkdirSync(runtime, { recursive: true }); fs.mkdirSync(path.join(root, 'models'));
  fs.writeFileSync(path.join(root, 'sources.json'), JSON.stringify({ runtime: { version: 'fixture', sha256: 'a'.repeat(64) }, model: { file: 'model.bin', size: 7 } }));
  fs.writeFileSync(path.join(runtime, 'install-manifest.json'), JSON.stringify({ archiveSha256: 'a'.repeat(64), cli: 'cli.exe', files: { 'cli.exe': 'b'.repeat(64) } }));
  fs.writeFileSync(path.join(runtime, 'cli.exe'), 'fake'); fs.writeFileSync(path.join(root, 'models', 'model.bin'), 'fixture');
  assert.equal(readVoiceEngineFiles(root).ready, true);
  fs.renameSync(path.join(runtime, 'cli.exe'), path.join(runtime, 'quarantined.fixture'));
  assert.equal(readVoiceEngineFiles(root).ready, false);
});
