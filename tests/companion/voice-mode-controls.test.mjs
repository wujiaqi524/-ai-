import test from 'node:test';
import assert from 'node:assert/strict';
import { createVoiceReplyModes, voiceModeDirective, spokenVoiceModeControl } from '../../companion/app/voice-reply-mode.mjs';
import { createQqCommands, parseQqCommand, qqHelpText } from '../../companion/app/qq-commands.mjs';
import { createTurnPlan } from '../../companion/app/turn-plan.mjs';

const scope = { accountId: 'bot-a', histKey: 'qq:111111' };
const identity = { accountId: scope.accountId, conversationKey: scope.histKey, userId: '111111', messageId: 1 };
const spoken = text => ({ role: 'user', content: '[语音]', audio: { parts: [{ status: 'transcribed', inputQuality: 'not-assessed', text }] } });
function fixture() {
  const files = new Map(), file = 'memory-modes'; let writes = 0, failRename = false;
  const io = {
    readFileSync(p) { if (!files.has(p)) throw Object.assign(Error('Absent'), { code: 'ENOENT' }); return files.get(p); },
    writeFileSync(p, value, options) { assert.equal(options.flag, 'wx'); assert(!files.has(p)); files.set(p, value); writes++; },
    renameSync(from, to) { if (failRename) throw Error('Fixture rename failed'); files.set(to, files.get(from)); files.delete(from); },
    unlinkSync(p) { if (!files.delete(p)) throw Object.assign(Error('Absent'), { code: 'ENOENT' }); },
  };
  const fresh = () => createVoiceReplyModes({ file, io, now: () => 1000 });
  return { modes: fresh(), fresh, bytes: () => files.get(file), writes: () => writes,
    corrupt: () => files.set(file, '{'), fail: () => { failRename = true; } };
}
const plan = (text, extra = {}) => createTurnPlan({ text, identity, revision: 1, resolve: async () => ({}), ...extra });

test('bare voice requests persist while counted and explicitly scoped requests stay one-shot', () => {
  for (const text of ['发语音', '发语音吧', '给我发语音', '请你发语音', '发给我语音', '语音聊']) {
    assert.deepEqual(voiceModeDirective(text), { mode: 'voice', override: 'voice' }, text);
    assert.deepEqual(parseQqCommand(text), { kind: 'mode', mode: 'voice' }, text);
  }
  for (const text of ['发一条语音', '发条语音', '发一段语音', '发一句语音', '这条发语音', '这次用语音回复我', '这条用语音']) {
    assert.deepEqual(voiceModeDirective(text), { mode: null, override: 'voice' }, text);
    assert.equal(parseQqCommand(text), null, text);
  }
});

test('all required standalone mode phrases use the same command result', () => {
  for (const [text, mode] of [['打字聊', 'text'], ['文字聊', 'text'], ['语音聊', 'voice'], ['发语音', 'voice']]) {
    assert.deepEqual(parseQqCommand(text), { kind: 'mode', mode }); assert.equal(voiceModeDirective(text).mode, mode);
  }
});

test('bare request readback survives a new store and is isolated by account and peer', () => {
  const f = fixture(), saved = f.modes.apply(scope, '发语音');
  assert.equal(saved.mode, 'voice'); assert.equal(saved.changed, true); assert.match(saved.note, /已保存/);
  assert.equal(f.fresh().get(scope).mode, 'voice');
  assert.equal(f.modes.get({ ...scope, accountId: 'bot-b' }).mode, 'text');
  assert.equal(f.modes.get({ ...scope, histKey: 'qq:222222' }).mode, 'text');
  const bytes = f.bytes(); f.modes.apply(scope, '发语音'); assert.equal(f.bytes(), bytes); assert.equal(f.writes(), 1);
});

test('one-shot request never writes or revises either saved text mode or saved voice mode', async () => {
  for (const mode of ['text', 'voice']) {
    const f = fixture(); f.modes.set(scope, mode); const bytes = f.bytes(), before = f.modes.get(scope), writes = f.writes();
    const result = f.modes.apply(scope, '发一条语音');
    assert.equal(result.changed, false); assert.equal(result.mode, mode); assert.equal(f.bytes(), bytes); assert.equal(f.writes(), writes);
    assert.deepEqual(f.modes.get(scope), before);
    assert.equal((await plan('发一条语音', { voiceMode: mode })).voice, true);
    assert.equal((await plan('下一轮正常聊天', { voiceMode: f.fresh().get(scope).mode })).voice, mode === 'voice');
  }
});

test('latest durable clause wins and a temporary exception changes only this turn', async () => {
  assert.deepEqual(voiceModeDirective('发语音，文字聊'), { mode: 'text', override: 'text' });
  assert.deepEqual(voiceModeDirective('文字聊，发语音'), { mode: 'voice', override: 'voice' });
  const f = fixture(); f.modes.apply(scope, '发语音，这次用文字');
  assert.equal(f.modes.get(scope).mode, 'voice');
  assert.equal((await plan('发语音，这次用文字', { voiceMode: 'voice' })).voice, false);
  assert.equal((await plan('继续聊天', { voiceMode: 'voice' })).voice, true);
  f.modes.apply(scope, '文字聊，发一条语音');
  assert.equal(f.modes.get(scope).mode, 'text');
  assert.equal((await plan('文字聊，发一条语音', { voiceMode: 'text' })).voice, true);
});

test('a quantity clarification after a bare request never leaves an accidental persistent voice switch', async () => {
  for (const text of ['发语音，就一条', '发语音，只发一条', '发语音，一条就好', '发语音，发一条语音', '发语音，这条用语音']) {
    assert.deepEqual(voiceModeDirective(text), { mode: null, override: 'voice' }, text);
    const f = fixture(), before = f.modes.get(scope);
    f.modes.apply(scope, text); assert.deepEqual(f.modes.get(scope), before); assert.equal(f.writes(), 0);
    assert.equal((await plan(text, { voiceMode: 'text' })).voice, true);
  }
  assert.deepEqual(voiceModeDirective('文字聊，发语音，就一条'), { mode: 'text', override: 'voice' });
  assert.deepEqual(voiceModeDirective('发语音，就一条，发语音'), { mode: 'voice', override: 'voice' });
  assert.deepEqual(voiceModeDirective('发语音，发语音，就一条'), { mode: null, override: 'voice' });
});

test('quotes, reports, hypotheses, negatives and technical questions cannot silently enable voice', () => {
  for (const text of ['他说“发语音”', '他说发语音', '> 发语音', '如果发语音', '`发语音`',
    '怎么发语音', '发语音是什么意思', '你之前发语音了吗', '发一条是什么意思', '发语音，算了，文字聊']) {
    assert.notEqual(voiceModeDirective(text).mode, 'voice', text);
    assert.notEqual(parseQqCommand(text)?.mode, 'voice', text);
  }
  assert.deepEqual(voiceModeDirective('不要发语音'), { mode: 'text', override: 'text' });
  assert.deepEqual(voiceModeDirective('这条别用语音'), { mode: null, override: 'text' });
  for (const text of ['发语音，算了', '发语音，取消', '发语音，不用了']) {
    assert.deepEqual(voiceModeDirective(text), { mode: null, override: 'text' });
    const f = fixture(); f.modes.apply(scope, text); assert.equal(f.writes(), 0);
  }
});

test('spoken bare request can persist but spoken one-shot never becomes a mode control', async () => {
  assert.equal(spokenVoiceModeControl(spoken('发语音')), '发语音');
  assert.equal(spokenVoiceModeControl(spoken('发一条语音')), null);
  const f = fixture(); f.modes.apply(scope, spokenVoiceModeControl(spoken('发语音')));
  assert.equal(f.modes.get(scope).mode, 'voice');
  assert.equal((await plan('发一条语音', { voiceMode: 'text', voiceControlText: '发一条语音' })).voice, true);
  for (const options of [{ hasImages: true }, { hasQuote: true }]) assert.equal(spokenVoiceModeControl(spoken('发语音'), options), null);
  const partial = spoken('发语音'); partial.audio.parts[0].status = 'failed';
  assert.equal(spokenVoiceModeControl(partial), null);
});

test('unavailable capability blocks persistence and execution without disabling an existing mode silently', async () => {
  const f = fixture(); const result = f.modes.apply(scope, '发语音', { canEnable: false });
  assert.equal(result.blocked, true); assert.equal(f.modes.get(scope).mode, 'text'); assert.equal(f.writes(), 0);
  assert.equal((await plan('发语音', { voiceModeAvailable: false })).voice, false);
  assert.equal((await plan('发一条语音', { permissions: { voice: false } })).voice, false);
  f.modes.set(scope, 'voice'); const before = f.bytes();
  f.modes.apply(scope, '发一条语音', { canEnable: false }); assert.equal(f.bytes(), before);
});

test('failed or corrupt storage never reports the switch as saved', async () => {
  for (const failure of ['rename', 'corrupt']) {
    const f = fixture(); f.modes.set(scope, 'text'); const before = f.bytes();
    failure === 'rename' ? f.fail() : f.corrupt();
    const result = f.modes.apply(scope, '发语音');
    assert.equal(result.failed, true); assert.match(result.note, /未确认/);
    if (failure === 'rename') assert.equal(f.bytes(), before);
    assert.equal((await plan('发语音', { voiceModeAvailable: false })).voice, false);
  }
});

test('standalone command acknowledges only a successful saved switch and help distinguishes single turn', async () => {
  const f = fixture(), commands = createQqCommands({ modes: f.modes });
  const args = { scope, allowed: () => true, canVoice: () => true };
  const result = await commands.run(parseQqCommand('发语音'), args);
  assert.match(result.text, /已开启语音聊天/); assert.equal(f.modes.get(scope).mode, 'voice');
  await commands.run(parseQqCommand('打字聊'), args); assert.equal(f.modes.get(scope).mode, 'text');
  f.fail(); const failed = await commands.run(parseQqCommand('发语音'), args);
  assert.match(failed.text, /没能保存/); assert.doesNotMatch(failed.text, /已开启/);
  assert.match(qqHelpText(false), /发一条语音.*不切换模式/);
  assert.equal(f.modes.status().bareVoiceRequest, 'continuous');
});
