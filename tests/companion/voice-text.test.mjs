import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareVoiceText, requestsExactVoice, voiceTextFallbackNotice, VOICE_TEXT_VERSION, VOICE_SPOKEN_POLICY } from '../../companion/app/voice-text.mjs';
import { deliverManualVoiceReply, voiceCapabilityContext, requireVoiceDurationMatch, encodeVoiceSample } from '../../companion/app/reply-voice.mjs';

test('voice codec retains full PCM duration including a partial final frame', async () => {
  const rate = 24000, frames = 25081, bytes = frames * 2;
  const wav = Buffer.alloc(44 + bytes);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + bytes, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(bytes, 40);
  for (let i = 0; i < frames; i++) wav.writeInt16LE(Math.round(6000 * Math.sin(2 * Math.PI * 220 * i / rate)), 44 + i * 2);
  const encoded = await encodeVoiceSample(wav);
  assert.ok(Math.abs(encoded.durationMs - frames / rate * 1000) <= 60);
  assert.equal(encoded.sourceDurationMs, frames / rate * 1000);
});
test('duration guard rejects missing tails, repeated extra frames and invalid metadata', () => {
  requireVoiceDurationMatch(6720, 6720, 6720);
  requireVoiceDurationMatch(1045, 1060, 1045);
  for (const args of [[6720, 6400, 6400], [6720, 7100, 7100], [6720, 6720, 6000], [NaN, 1000, 1000], [1000, 0, 1000]])
    assert.throws(() => requireVoiceDurationMatch(...args), /duration differs/);
});

test('short greetings and nicknames receive sentence punctuation without added catchphrases', () => {
  assert.equal(prepareVoiceText('嗯，我在呢').spokenText, '嗯，我在呢。');
  assert.equal(prepareVoiceText('鱼片2号，今天怎么样？').spokenText, '鱼片2号，今天怎么样？');
  assert.equal(prepareVoiceText('别着急。不是你的错，你可以慢慢说。').sentences.length, 2);
});

test('spoken copy removes visual emphasis and explicit boundary stage directions only', () => {
  const result = prepareVoiceText('### **我在呢**\n你慢慢说。');
  assert.equal(result.spokenText, '我在呢，你慢慢说。');
  assert.equal(result.originalText, '### **我在呢**\n你慢慢说。');
  assert.equal(prepareVoiceText('（轻声）我在呢。（轻笑）').spokenText, '我在呢。');
  assert.equal(prepareVoiceText('（轻声）').eligible, false);
});

test('substantive parenthetical conditions and negations never disappear', () => {
  const original = '明天下午（不是今天）再去，不要提前。';
  assert.equal(prepareVoiceText(original).spokenText, original);
  assert.equal(prepareVoiceText('（轻声）这个词表示什么？').reason, 'ambiguous-stage');
  assert.equal(prepareVoiceText('我在（小声）说话').reason, 'unresolved-stage');
});

test('clear dates and 24-hour time retain calendar meaning without inventing morning or afternoon', () => {
  assert.equal(prepareVoiceText('约在2026-11-30 15:05。').spokenText, '约在二零二六年十一月三十日 十五点零五分。');
  assert.equal(prepareVoiceText('2024年2月29日09:00见。').spokenText, '二零二四年二月二十九日九点整见。');
  assert.equal(prepareVoiceText('10:30:05结束。').spokenText, '十点三十分零五秒结束。');
  assert.equal(prepareVoiceText('10:00:00结束。').spokenText, '十点零分零秒结束。');
});

test('invalid dates, times and ambiguous numeric ranges remain text', () => {
  for (const original of ['2026-02-29见。', '2026-13-01见。', '25:00见。', '12:60见。', '2026/11/30见。', '3-5分钟后见。', '-3--1℃。']) {
    const result = prepareVoiceText(original);
    assert.equal(result.eligible, false, original); assert.equal(result.originalText, original);
  }
});

test('percentage signs and negative values keep their sign and decimal precision', () => {
  assert.equal(prepareVoiceText('不是涨3.50%，是下降-2.05%。').spokenText, '不是涨百分之三点五零，是下降负百分之二点零五。');
  assert.equal(prepareVoiceText('数值是-0.50。').spokenText, '数值是负零点五零。');
});

test('explicit yuan amounts keep zeros and units; foreign or ambiguous currency never becomes yuan', () => {
  assert.equal(prepareVoiceText('这次￥12.50，不是125元。').spokenText, '这次十二点五零元，不是一百二十五元。');
  assert.equal(prepareVoiceText('退款-￥12.50元。').spokenText, '退款负十二点五零元。');
  assert.equal(prepareVoiceText('金额1.25万元。').spokenText, '金额一点二五万元。');
  for (const text of ['¥100。', '100日元，￥100。', 'JPY ¥100。']) assert.equal(prepareVoiceText(text).reason, 'ambiguous-currency');
});

test('only explicit whitelisted units expand; common English words and ambiguous abbreviations stay literal', () => {
  assert.equal(prepareVoiceText('重2.5kg，长12cm，水温37.5℃。').spokenText, '重二点五千克，长十二厘米，水温摄氏三十七点五度。');
  assert.equal(prepareVoiceText('给Alice发QQ，AI的话题晚点聊。').spokenText, '给Alice发QQ，AI的话题晚点聊。');
  assert.equal(prepareVoiceText('DNA这个缩写先保留。').spokenText, 'DNA这个缩写先保留。');
});

test('repeated expressive punctuation is bounded while questions and hesitation remain', () => {
  assert.equal(prepareVoiceText('真的吗？？！！').spokenText, '真的吗？');
  assert.equal(prepareVoiceText('嗯......我想想！！').spokenText, '嗯……我想想！');
});

test('code, links, tables, lists, identifiers, formulas and emoji are returned as complete text', () => {
  for (const original of ['看https://example.test。', '[官网](https://example.test)', '执行 `rm -rf`。', '```js\nfoo()\n```',
    '| 名字 | 值 |', '1. 第一步\n2. 第二步', '- 5元', '验证码123456。', '号码13812345678。', '误差1e-6。', 'x=1', '我❤️你']) {
    const result = prepareVoiceText(original); assert.equal(result.eligible, false, original); assert.equal(result.originalText, original);
  }
});

test('long answers, excessive sentences and expanded text are not truncated to fit', () => {
  for (const original of ['长'.repeat(121), '很长的完整说明'.repeat(10), '第一句。第二句。第三句。第四句。']) {
    const result = prepareVoiceText(original); assert.equal(result.eligible, false); assert.equal(result.originalText, original); assert.equal(result.spokenText, '');
  }
  assert.equal(prepareVoiceText('2026-11-30见。', { maxChars: 12 }).reason, 'spoken-too-long');
});

test('exact reading requests prefer the original text instead of pretending phonetic precision', () => {
  assert.equal(requestsExactVoice('按原文逐字读给我听'), true);
  assert.equal(requestsExactVoice('用语音回我，不要改变音色'), false);
  assert.equal(requestsExactVoice('用语音说说“逐字读”是什么意思'), false);
  assert.equal(prepareVoiceText('2026年11月30日', { exact: true }).reason, 'exact-reading');
  assert.equal(prepareVoiceText('你好', { exact: true }).originalText, '你好');
});

test('normalization can be disabled while unsuitable markup still falls back to text', () => {
  assert.equal(prepareVoiceText('嗯，我在呢', { normalize: false }).spokenText, '嗯，我在呢');
  assert.equal(prepareVoiceText('**我在呢**', { normalize: false }).eligible, false);
  assert.equal(prepareVoiceText('15:05见', { normalize: false }).eligible, false);
});

test('scores, ratios, identifiers and numeric ranges never become times or a changed numeric assertion', () => {
  for (const original of ['比分10:20，不是20:10。', '比例为10:20。', 'QQ号123456。', '邮编510000。', '端口3081。',
    '温度-5~-2℃，不是正数。', '退款10到20元。', '比例10：20。', '10:20的比分，先别着急。', '2026-12-02退款10到20元。']) {
    const result = prepareVoiceText(original);
    assert.equal(result.eligible, false, original); assert.equal(result.originalText, original);
    assert.equal(result.spokenText, ''); assert.match(voiceTextFallbackNotice(result.reason), /完整文字/u);
  }
  assert.equal(prepareVoiceText('明天10:20见，不是今天。').spokenText, '明天十点二十分见，不是今天。');
  assert.equal(prepareVoiceText('约在2026-12-02，不是前一天。').spokenText, '约在二零二六年十二月二日，不是前一天。');
  assert.equal(prepareVoiceText('鱼片2号，先别着急。').spokenText, '鱼片2号，先别着急。');
});

test('voice preparation preserves negation and conditions instead of summarizing them away', () => {
  const original = '**不是今天**，是明天15:05。先不要付款，等确认后再付￥12.50。';
  const prepared = prepareVoiceText(original);
  assert.equal(prepared.eligible, true);
  assert.equal(prepared.spokenText, '不是今天，是明天十五点零五分。先不要付款，等确认后再付十二点五零元。');
});

const identity = { id: 'fixture', sha256: 'reviewed' };
const profile = { schemaVersion: 1, mode: 'single', switchingEnabled: false, voice: identity,
  reviews: { speech: { status: 'approved' } } };
const settings = { enabled: true, delivery: 'chat', maxChars: 120, timeoutMs: 1000 };
const options = extra => ({ userText: '发条语音', replyText: '**明天**15:05见。', histKey: 'qq:111111',
  verifySpeech: async () => ({ state: 'matched' }),
  getSettings: () => settings, getProfile: () => profile,
  synthesize: async () => ({ audio: 'fixture.wav', jobId: 'fixture', savedVoice: identity }),
  encode: async () => ({ file: 'fixture.silk', durationMs: 1000 }), sendVoice: async () => ({ ok: true, messageId: 123 }), ...extra });

test('the real delivery adapter synthesizes the prepared copy and receipts retain actual words and turn ID', async () => {
  const turnId = '11111111-1111-4111-8111-111111111111'; let spoken;
  const result = await deliverManualVoiceReply(options({ turnId, synthesize: async text => {
    spoken = text; return { audio: 'fixture.wav', jobId: 'fixture', savedVoice: identity };
  } }));
  assert.equal(spoken, '明天十五点零五分见。');
  assert.equal(result.receipt.spokenText, spoken); assert.equal(result.receipt.speechTextVersion, VOICE_TEXT_VERSION);
  assert.equal(result.receipt.turnId, turnId); assert.equal(result.receipt.spokenTextChanged, true);
});

test('unsuitable or exact content never enters transport, model or encoding', async () => {
  for (const extra of [{ replyText: '看https://example.test' }, { replyText: '整'.repeat(121) }, { userText: '发条语音，原样读', replyText: '原样保留。' }]) {
    const result = await deliverManualVoiceReply(options({ ...extra, checkTransport() { throw Error('must not probe'); },
      synthesize() { throw Error('must not synthesize'); }, encode() { throw Error('must not encode'); } }));
    assert.equal(result.state, 'text'); assert.equal(result.reason, 'unsuitable-text');
    assert.ok(result.notice); assert.doesNotMatch(result.notice, /SSML|编码|API|token/iu);
  }
});

test('oral prompt follows the saved plan and avoids shortening a precision task into invented speech', () => {
  const spoken = voiceCapabilityContext('qq:111111', '普通文字', { profile, settings, requested: true, engineReady: true });
  assert(spoken.includes(VOICE_SPOKEN_POLICY));
  const plain = voiceCapabilityContext('qq:111111', '发条语音', { profile, settings, requested: false });
  assert(!plain.includes(VOICE_SPOKEN_POLICY));
});
