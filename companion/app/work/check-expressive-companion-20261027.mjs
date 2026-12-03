import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
import { describeQqImages } from '../qq-vision.mjs';
import { reviewReply, finalizeReply } from '../reply-review.mjs';
import { voicePolicy, voicePrompt, parseVoiceReply } from '../voice-policy.mjs';
import { generateQzonePlan } from '../qzone-draft.mjs';
import { validatePublicContent, publicThemes } from '../public-topics.mjs';
import { createQqTurns } from '../qq-turns.mjs';

globalThis.fetch = () => { throw Error('Offline checks: no real sends or model calls'); };
const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: 'blue' } }).png().toBuffer();
const imageNote = await describeQqImages([{ file: 'base64://' + png.toString('base64') }], {}, '[图片]', {
  model: async () => JSON.stringify({ images: [{ index: 1, visibleFacts: ['示意图中的角色在笑'], legibleText: [], uncertain: [] }] }),
});
assert.ok(imageNote.includes('仅供内部接话'));
assert.ok(imageNote.includes('不转述'));
assert.ok(imageNote.includes('不强制笑'));
const imageUser = '[图片]\n' + imageNote;
assert.ok(reviewReply('这个表情包表示开心', { user: imageUser }).reasons.includes('explaining-reaction-image'));
assert.equal(reviewReply('哈哈哈，被你逗笑了', { user: imageUser }).ok, true);
assert.equal(reviewReply('这个表情包表示开心', { user: '这个表情包是什么意思\n' + imageNote }).ok, true);
assert.equal((await finalizeReply('这个表情包表示开心', { user: imageUser }, async request => {
  assert.ok(request.includes('表达你自己的反应'));
  return '诶嘿';
})).text, '诶嘿');

const cfg = { enabled: true, auto: true, autoCount: 999, lastAutoDay: '2026-10-27', lastAutoAt: Date.now() };
assert.equal(voicePolicy('一条很长的分享'.repeat(30), cfg, { autoAllowed: true }).allowed, true);
assert.equal(voicePolicy('别发语音', cfg, { autoAllowed: true }).allowed, false);
assert.equal(voicePolicy('你好', cfg, { autoAllowed: true, textOnly: true }).allowed, false);
assert.equal(voicePolicy('你好', { ...cfg, enabled: false }, { autoAllowed: true }).allowed, false);
assert.equal(voicePolicy('你好', { ...cfg, auto: false }, { autoAllowed: true }).allowed, false);
assert.equal(voicePolicy('想听你的声音', { ...cfg, auto: false }, { autoAllowed: true }).allowed, true);
assert.ok(voicePrompt({}).includes('zf_008'));
for (let i = 1; i <= 8; i++) {
  const voice = `zf_00${i}`;
  assert.deepEqual(parseVoiceReply(`欸，你来啦\n[[voice:${voice}]]`), { text: '欸，你来啦', chosen: true, voice });
}
assert.deepEqual(parseVoiceReply('哈哈哈'), { text: '哈哈哈', chosen: false });
assert.equal(parseVoiceReply('嘿\n[[voice:unknown]]').chosen, false);
assert.equal(parseVoiceReply('嘿\n[[voice:unknown]]').text, '嘿');
assert.equal(parseVoiceReply('[[voice:zf_001]]\n后面还有字').chosen, false);

const themes = publicThemes([{ role: 'user', content: 'PRIVATE_DATA 我喜欢猫咪，私人住址不能公开' }]);
let modelCalls = 0;
const plan = await generateQzonePlan(async function* ({ system }) {
  modelCalls++;
  assert.ok(system.includes('主人已允许'));
  assert.ok(!system.includes('PRIVATE_DATA'));
  yield { type: 'text-delta', text: JSON.stringify({ reply: '鱼片，猫咪一歪头我就没辙了，你是不是也这样', imageMode: 'generate', imagePrompt: 'blue-haired whale girl smiling with a cat, anime illustration' }) };
}, {}, '公开人格\n【关于鱼片】PRIVATE_MEMORY', { themes, imageReady: true });
assert.equal(modelCalls, 1);
assert.ok(plan.reply.includes('鱼片'));
assert.equal(validatePublicContent('鱼片，猫咪好可爱'), false);
assert.equal(validatePublicContent('鱼片，猫咪好可爱', { allowOwnerMention: true }), true);
assert.equal(validatePublicContent('鱼片的QQ是905475544', { allowOwnerMention: true }), false);
assert.equal(validatePublicContent('主人今天很难过', { allowOwnerMention: true }), false);
await assert.rejects(() => generateQzonePlan(async function* () {
  yield { type: 'text-delta', text: JSON.stringify({ reply: '鱼片，猫咪好可爱', imageMode: 'generate', imagePrompt: 'a cat' }) };
}, {}, '', { themes, imageReady: false }), /unavailable/);
assert.equal((await generateQzonePlan(() => { throw Error('No theme: skip'); }, {}, '', {})).reply, '[skip]');

// Exercise the actual delivery coordinator with fake in-memory transports.
const source = fs.readFileSync('E:/NimuQDock-dsh/companion/dsh-home/profiles/web/node_modules/dsh-self/lib/index.js', 'utf8');
const start = source.indexOf('    function platformReplyTurn(');
const end = source.indexOf('    async function feishuHandle', start);
let selectedVoice;
const context = vm.createContext({
  chatAgents: [{ id: 'fixture' }], chatBusy: new Set(), wxTail: Promise.resolve(), qqTurns: createQqTurns(),
  setTimeout: fn => fn(), Math, Promise, console: { log() {} },
  runChatTurn: async () => ({ reply: '诶，你来啦', voiceChosen: true, voiceChoice: 'zf_005', stickers: [] }),
  canSpeak: () => true, qqReplyBubbles: s => [s], naturalizeQqPunctuation: s => s, bubblePause: () => 0, firstReplyPause: () => 0,
  voiceSender: async (_text, _guard, voice) => { selectedVoice = voice; return { ok: true }; },
  textSender: () => { throw Error('Voice selected: no duplicate text'); },
});
vm.runInContext(source.slice(start, end) + '\nplatformReplyTurn("qq", "fixture", "fixture", "qq:fixture", textSender, null, voiceSender, {allowed:true});', context);
await vm.runInContext('wxTail', context);
assert.equal(selectedVoice, 'zf_005');
console.log('PASS: image reactions vs requested explanations, natural short replies, voice permission without time/count caps, eight validated voice choices, disabled/text-only preferences, actual voice choice forwarding without duplicate text, public owner mention with theme-only context and required image. No real sends, model calls or history writes.');
