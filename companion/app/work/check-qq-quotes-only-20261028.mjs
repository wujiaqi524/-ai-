import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { parseOnebotEvent } from '../../dsh-home/profiles/web/node_modules/dsh-self/lib/qq.js';
import { describeQqReply } from '../qq-quotes.mjs';
import { mediaIntent, recentQzoneContext } from '../media-intent.mjs';
import { voiceIntent, voicePolicy } from '../voice-policy.mjs';
import { createQqTurns } from '../qq-turns.mjs';

globalThis.fetch = () => { throw Error('Real transport forbidden in regression'); };
const raw = { post_type: 'message', message_type: 'private', self_id: 2522077855, user_id: 905475544, message_id: 42, message: [{ type: 'reply', data: { id: '-7' } }, { type: 'text', data: { text: 'fixture question' } }] };
const event = parseOnebotEvent(raw);
assert.equal(event.replyMessageId, '-7');
const account = { apiBase: 'http://fixture.invalid' };
const message = { message_id: -7, message_type: 'private', self_id: 2522077855, sender: { user_id: 2522077855 }, message: [{ type: 'text', data: { text: 'QUOTED_OLD_MESSAGE' } }] };
for (const scenario of ['recent', 'older', 'foreign-peer', 'wrong-account']) {
  const calls = [];
  const note = await describeQqReply(event, account, { fetchFn: async (url, options) => {
    const body = JSON.parse(options.body); calls.push({ url, body });
    let data;
    if (url.endsWith('/get_msg')) data = { ...message, message_seq: 123, self_id: scenario === 'wrong-account' ? 888888 : 2522077855 };
    else {
      assert.equal(body.user_id, 905475544, 'all history lookups must remain in the actual peer');
      data = { messages: scenario === 'recent' || (body.message_seq === 123 && scenario === 'older') ? [message] : [] };
    }
    return { ok: true, json: async () => ({ retcode: 0, data }) };
  } });
  assert.equal(note.includes('QUOTED_OLD_MESSAGE'), ['recent', 'older'].includes(scenario), scenario);
  if (scenario === 'recent') assert.equal(calls.length, 1);
  if (scenario === 'older') assert.equal(calls[2].body.message_seq, 123);
}
const quoteImage = await describeQqReply(event, account, { fetchFn: async () => ({ ok: true, json: async () => ({ retcode: 0, data: { messages: [{ ...message, message: [{ type: 'image', data: { file: 'fixture.png' } }] }] } }) }), describeImages: async () => 'QUOTED_IMAGE_CONTENT' });
assert.ok(quoteImage.includes('QUOTED_IMAGE_CONTENT'));

const source = fs.readFileSync('E:/NimuQDock-dsh/companion/dsh-home/profiles/web/node_modules/dsh-self/lib/index.js', 'utf8');
const start = source.indexOf('    function qqHandle('), end = source.indexOf('    function ensureQqProbe()', start);
assert.ok(start > 0 && end > start);
for (const currentText of ['fixture question', '', '发空间是什么意思']) {
  const turns = [], transportCalls = [], queued = [];
  const context = vm.createContext({
    qqAccounts: [{ id: 'fixture', enabled: true, apiBase: account.apiBase, agentId: 'fixture' }], parseOnebotEvent: () => ({ ...event, text: currentText, images: [] }), wxSeen: () => true,
    chatHists: new Map(), mediaIntent, recentQzoneContext, voiceIntent, voicePolicy, qqVisionPending: new Map(), qqTurns: createQqTurns(), conversationGuidance: () => '',
    describeQqReply: async () => '【本条引用的已有消息，仅供指代理解】QUOTED_FIXTURE_OLD_REQUEST', describeQqImages: async () => { throw Error('Plain quote must not be treated as a new image'); },
    imageEngineStatus: () => ({ available: false }), lastImageDelivery: () => null,
    fs: { readFileSync: () => JSON.stringify({ owner: '905475544', defaultRole: 'none', roles: {} }) }, console: { log() {} },
    readQqVoiceCfg: () => ({ enabled: false, auto: false, textOnlyUsers: {} }), saveQqVoiceCfg: () => { throw Error('Unexpected settings write'); },
    enqueueQzoneRequest: (...args) => { queued.push(args); return { accepted: true }; },
    burstMerge: (key, text, callback) => callback(text), agentForQqUser: () => 'fixture', platformReplyTurn: (...args) => turns.push(args),
    setInterval: () => ({ unref() {} }), clearInterval() {}, AbortSignal,
    fetch: async url => { transportCalls.push(url); throw Error('No media transport should be reached'); },
  });
  vm.runInContext(source.slice(start, end) + '\nqqHandle("fixture", {}, {headers:{}});', context);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal(turns.length, 1);
  assert.ok(turns[0][2].includes('QUOTED_FIXTURE_OLD_REQUEST'));
  assert.equal(turns[0][8].includes('对方发来图片不代表'), false);
  assert.equal(transportCalls.length, 0);
  assert.equal(queued.length, 0);
}
console.log('PASS: real parser and synchronous handler carry quote-only/text quotes to generation; older messages resolved by same-peer sequence page; foreign peers and accounts hidden; quoted images supported; old quoted requests never dispatched. No real sends.');
