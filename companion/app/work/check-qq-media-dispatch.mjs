import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { mediaIntent, recentQzoneContext } from '../media-intent.mjs';
import { voiceIntent, voicePolicy } from '../voice-policy.mjs';
import { createQqTurns } from '../qq-turns.mjs';
import { qzoneRequestContext } from '../qzone-requests.mjs';
const source = fs.readFileSync('E:/NimuQDock-dsh/companion/dsh-home/profiles/web/node_modules/dsh-self/lib/index.js', 'utf8');
const start = source.indexOf('    function qqHandle(');
const end = source.indexOf('    function ensureQqProbe()', start);
assert.ok(start > 0 && end > start);
const functionText = source.slice(start, end);
for (const scenario of ['owner-photo', 'friend-photo', 'photo-failed', 'owner-qzone', 'friend-qzone', 'photo-denied', 'owner-image-only']) {
  const uid = scenario.startsWith('friend') ? '3334959535' : '905475544';
  const text = scenario === 'owner-image-only' ? '' : scenario.includes('qzone') ? '你发个QQ空间试试呢' : scenario === 'photo-denied' ? '不要发图片' : '那你再发一下图吧哈哈';
  const calls = [], turns = [], queued = [];
  const event = { userId: uid, messageType: 'private', text, messageId: scenario, nickname: 'isolated' };
  if (scenario === 'owner-image-only') event.images = [{ file: 'isolated.png' }];
  const context = vm.createContext({
    qqAccounts: [{ id: 'isolated', enabled: true, name: 'isolated', apiBase: 'http://isolated', agentId: 'isolated-agent' }],
    parseOnebotEvent: () => event, wxSeen: () => true, chatHists: new Map(), mediaIntent, recentQzoneContext, voiceIntent, voicePolicy,
    qqVisionPending: new Map(),
    qqTurns: createQqTurns(), conversationGuidance: () => '',
    describeQqImages: async () => '【本条收到图片的视觉描述】蓝色小猫',
    imageEngineStatus: () => ({ available: false }),
    lastImageDelivery: () => null,
    fs: { readFileSync: () => JSON.stringify({ owner: '905475544', roles: { '3334959535': 'user' }, defaultRole: 'none' }) },
    console: { log: () => {} },
    readQqVoiceCfg: () => ({ enabled: false, auto: false, voice: 'zf_001', textOnlyUsers: {} }),
    saveQqVoiceCfg: () => { throw new Error('Unexpected settings write'); },
    readQzoneRequest: () => null, qzoneRequestContext,
    enqueueQzoneRequest: (...args) => { queued.push(args); return { accepted: true }; },
    burstMerge: (key, input, callback) => callback(input),
    agentForQqUser: () => 'isolated-agent',
    platformReplyTurn: (...args) => turns.push(args),
    setInterval: () => ({ unref: () => {} }), clearInterval: () => {},
    AbortSignal,
    fetch: async (url) => {
      calls.push(url);
      const ok = scenario !== 'photo-failed';
      return { ok, json: async () => ({ ok, recipientRouting: true, description: '蓝发角色在微笑' }) };
    },
  });
  vm.runInContext(functionText + '\nqqHandle("isolated", {}, {headers:{}});', context);
  // Settle only mocked promises. No HTTP server or QQ account is contacted.
  for (let index = 0; index < 15; index++) await Promise.resolve();
  assert.equal(turns.length, 1, scenario);
  if (scenario === 'owner-image-only') {
    assert.ok(turns[0][2].includes('蓝色小猫'));
    assert.ok(turns[0][2].startsWith('[图片]'));
  } else assert.equal(turns[0][2], text, scenario);
  assert.equal(turns[0][9], uid, scenario); // AgentSoul receives the authenticated private-chat QQ id.
  const photos = calls.filter((url) => url.includes('/selfie?'));
  const photo = ['owner-photo', 'friend-photo', 'photo-failed'].includes(scenario);
  assert.equal(photos.length, photo ? 1 : 0, scenario);
  if (photo) assert.equal(new URL(photos[0]).searchParams.get('to'), uid, scenario);
  if (photo && scenario !== 'photo-failed') assert.ok(turns[0][8].includes('蓝发角色在微笑'));
  if (scenario === 'photo-failed') assert.ok(turns[0][8].includes('图片发送没有确认成功'));
  if (scenario === 'owner-photo' || scenario === 'friend-photo') assert.ok(turns[0][8].includes('接口已确认发送成功'));
  assert.equal(queued.length, scenario === 'owner-qzone' ? 1 : 0, scenario);
  if (scenario === 'owner-qzone') assert.ok(turns[0][8].includes('尚未发布'));
  if (scenario === 'friend-qzone') assert.ok(turns[0][8].includes('普通好友不能'));
}
console.log('PASS: actual QQ handler routes owner/friend photos, confirms failure, queues owner QZone invitation only, respects negation, and keeps transport state out of user history; mocked network only');
