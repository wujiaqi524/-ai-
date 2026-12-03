import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { publicThemes } from '../public-topics.mjs';
import { generateQzonePlan } from '../qzone-draft.mjs';
import { createSelfieHandler } from '../selfie.mjs';
import { createQzoneTick } from '../qzone.mjs';
import { recordImageDelivery, lastImageDelivery } from '../image-catalog.mjs';
globalThis.fetch = () => { throw Error('No live network in isolated checks'); };
const history = [{ role: 'user', content: 'PRIVATE_NAME 905475544 工作行程和健康 PRIVATE_FACT，喜欢猫咪和刷抖音' }, { role: 'assistant', content: '私人经历 PRIVATE_ASSISTANT' }];
const themes = publicThemes(history);
assert.ok(themes.includes('猫咪与可爱的小动物')); assert.ok(themes.includes('短视频与有趣的内容'));
assert.ok(!/PRIVATE|905475544|工作|健康/u.test(JSON.stringify(themes)));
let called = 0;
const plan = await generateQzonePlan(async function* (options) {
  called++; assert.ok(!options.system.includes('PRIVATE_FACT')); assert.ok(options.system.includes('猫咪与可爱的小动物'));
  yield { type: 'text-delta', text: JSON.stringify({ reply: '猫咪一歪头，什么严肃的事都得先停一停', imageMode: 'generate', imagePrompt: 'cute blue-haired whale girl holding a small cat, illustration' }) };
}, {}, '角色公开人设\n【关于鱼片】PRIVATE_PERSONA', { themes, imageReady: true });
assert.equal(plan.imageMode, 'generate'); assert.equal(called, 1);
assert.equal((await generateQzonePlan(() => { throw Error('No topic should not call model'); }, {}, '', {})).reply, '[skip]');
await assert.rejects(() => generateQzonePlan(async function* () { yield { type: 'text-delta', text: JSON.stringify({ reply: '主人鱼片今天很难过', imageMode: 'none' }) }; }, {}, '', { themes }), /private/u);
const records = [], sent = [], choices = [];
const users = { owner: '905475544', roles: { '3334959535': 'user' } };
const handler = createSelfieHandler({ loadUsers: () => users, listImages: () => ['E:/known-a.png', 'E:/known-b.png'],
  readImage: () => Buffer.from('mock image'), log() {},
  chooseImage: async (request, files) => { choices.push({ request, files }); return { file: files.at(-1), description: '蓝发角色拿着饭碗微笑' }; },
  recordDelivery: (uid, record) => records.push({ uid, record }),
  fetch: async (url, options) => { sent.push(JSON.parse(options.body)); return { ok: true, json: async () => ({ retcode: 0, data: { message_id: 1 } }) }; },
});
let response;
await handler({ method: 'GET', url: '/selfie?to=3334959535&request=想看开心的你' }, { writeHead() {}, end: text => { response = JSON.parse(text); } });
assert.equal(response.description, '蓝发角色拿着饭碗微笑'); assert.equal(choices[0].request, '想看开心的你');
assert.equal(sent[0].user_id, 3334959535); assert.equal(records[0].uid, '3334959535');
assert.equal(records[0].record.file, 'E:/known-b.png');
const qzoneCalls = [], qzoneSaves = [];
const tick = createQzoneTick({ readState: () => ({}), readRequest: () => null, log() {}, saveState: s => qzoneSaves.push(s),
  fingerprint: async () => ({ sha256: 'fixture-public-image' }), matchImage: async () => true,
  engineStatus: () => ({ available: true }),
  generateImage: async prompt => { assert.equal(prompt, plan.imagePrompt); return { file: 'E:/public-new.png', bytes: Buffer.from('new public image') }; },
  describeImage: async () => '蓝发女孩和小猫在一起',
  fetch: async (url, options) => {
    qzoneCalls.push(JSON.parse(options.body));
    return url.endsWith('/qzone-draft') ? { ok: true, json: async () => ({ ok: true, value: plan }) } : { ok: true, json: async () => ({ retcode: 0, data: { tid: 'mock-tid' } }) };
  },
});
await tick();
assert.equal(qzoneCalls.length, 2); assert.equal(qzoneCalls[1].images.length, 1);
assert.equal(qzoneSaves[0].lastImageDescription, '蓝发女孩和小猫在一起');
const temp = fs.mkdtempSync('E:/NimuQDock-dsh/companion/app/work/image-receipt-');
try {
  const store = path.join(temp, 'deliveries.json');
  recordImageDelivery('owner', { description: 'PRIVATE_OWNER_IMAGE' }, store);
  recordImageDelivery('friend', { description: 'FRIEND_IMAGE' }, store);
  assert.equal(lastImageDelivery('friend', store).description, 'FRIEND_IMAGE');
  assert.equal(lastImageDelivery('other', store), null);
} finally {
  assert.ok(path.resolve(temp).toLowerCase().startsWith('e:\\nimuqdock-dsh\\companion\\app\\work\\'));
  fs.rmSync(temp, { recursive: true });
}
console.log('PASS: private chat -> fixed public themes only, structured text/image choice, no private publish, model-selected portrait with actual description and recipient receipt, generated public image description, per-recipient isolation; zero real QQ/QZone sends');
