import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { requestModel } from '../model-request.mjs';
import { createTurnCollector } from '../turn-taking.mjs';
import { createQqTurns } from '../qq-turns.mjs';
import { describeQqImages } from '../qq-vision.mjs';
import { describeQqReply } from '../qq-quotes.mjs';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';

globalThis.fetch = () => { throw Error('Live network forbidden'); };
process.env.DEEPSEEK_API_KEY = 'offline-fixture';
// Collector timers are intentionally unref'ed in production.
let keepAlive;
test.before(() => { keepAlive = setInterval(() => {}, 1000); });
test.after(() => clearInterval(keepAlive));
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

for (const stage of ['request', 'body']) {
  test(`model deadline releases a hung ${stage} that ignores abort`, { timeout: 1500 }, async () => {
    let calls = 0, requestSignal;
    const late = deferred(), usage = [];
    const pending = requestModel([], { timeout: 25, onUsage: value => usage.push(value), fetchFn: async (_, options) => {
      calls++; requestSignal = options.signal;
      if (stage === 'request') await late.promise;
      return { ok: true, json: async () => {
        if (stage === 'body') await late.promise;
        return { choices: [{ message: { content: 'late result' } }], usage: { total_tokens: 1 } };
      } };
    } });
    await assert.rejects(pending, { name: 'TimeoutError' });
    assert.equal(calls, 1);
    assert.equal(requestSignal.aborted, true);
    late.resolve(); await sleep(10);
    assert.deepEqual(usage, [], 'late responses must not call the usage callback');
  });
}

test('model external cancellation releases a hung body and preserves its reason', { timeout: 1500 }, async () => {
  const entered = deferred(), controller = new AbortController();
  let requestSignal;
  const pending = requestModel([], { timeout: 1000, signal: controller.signal, fetchFn: async (_, options) => {
    requestSignal = options.signal;
    return { ok: true, json: () => { entered.resolve(); return new Promise(() => {}); } };
  } });
  await entered.promise;
  const reason = new Error('new user message');
  controller.abort(reason);
  await assert.rejects(pending, error => error === reason);
  assert.equal(requestSignal.aborted, true);
});

test('already cancelled model request never calls transport', async () => {
  let calls = 0;
  const controller = new AbortController(); controller.abort();
  await assert.rejects(requestModel([], { signal: controller.signal, fetchFn: () => { calls++; } }), { name: 'AbortError' });
  assert.equal(calls, 0);
});

test('successful and failed model requests retain their result contracts', async () => {
  const usage = [];
  const result = await requestModel([], { timeout: 100, onUsage: value => usage.push(value), fetchFn: async () => ({
    ok: true, json: async () => ({ model: 'fixture', choices: [{ message: { content: ' answer ' } }], usage: { total_tokens: 8 } }),
  }) });
  assert.equal(result, 'answer'); assert.equal(usage[0].usage.total_tokens, 8);
  await assert.rejects(requestModel([], { fetchFn: async () => ({ ok: false, status: 503 }) }), /Model HTTP 503/);
  await assert.rejects(requestModel([], { fetchFn: async () => ({ ok: true, json: async () => { throw Error('invalid JSON'); } }) }), /invalid JSON/);
});

test('assessment timeout continues the turn once and discards its late result', { timeout: 1500 }, async () => {
  const late = deferred(), flushed = deferred(), errors = [], outputs = [];
  let assessmentSignal;
  const collect = createTurnCollector({ quietMs: 1, maxMs: 500, assessmentMs: 20,
    assess: (_, key, { signal }) => { assessmentSignal = signal; return late.promise; },
    onError: error => errors.push(error),
  });
  collect('a', '我跟你说', text => { outputs.push(text); flushed.resolve(); });
  await flushed.promise;
  assert.equal(assessmentSignal.aborted, true);
  assert.equal(errors[0].name, 'TimeoutError');
  late.resolve(6000); await sleep(25);
  assert.deepEqual(outputs, ['我跟你说']);
});

test('total turn deadline covers a hung assessment and leaves other recipients free', { timeout: 1500 }, async () => {
  const a = deferred(), b = deferred(), outputs = [];
  let assessmentSignal;
  const collect = createTurnCollector({ quietMs: 1, maxMs: 30, assessmentMs: 1000,
    assess: (_, key, { signal }) => { assessmentSignal = signal; return new Promise(() => {}); },
  });
  collect('a', '我跟你说', text => { outputs.push(text); a.resolve(); });
  collect('b', '你好。', () => b.resolve());
  await Promise.all([a.promise, b.promise]);
  assert.equal(assessmentSignal.aborted, true);
  await sleep(20);
  assert.deepEqual(outputs, ['我跟你说']);
});

test('new input aborts stale assessment, merges messages and cannot replay an old turn', { timeout: 1500 }, async () => {
  const entered = deferred(), late = deferred(), flushed = deferred(), outputs = [], errors = [];
  let assessmentSignal;
  const collect = createTurnCollector({ quietMs: 1, maxMs: 500, assessmentMs: 1000,
    assess: (_, key, { signal }) => { assessmentSignal = signal; entered.resolve(); return late.promise; },
    onError: error => errors.push(error),
  });
  collect('a', '我跟你说', text => outputs.push(text));
  await entered.promise;
  collect('a', '事情说完了。', text => { outputs.push(text); flushed.resolve(); });
  assert.equal(assessmentSignal.aborted, true);
  await flushed.promise;
  late.resolve(6000); await sleep(25);
  assert.deepEqual(outputs, ['我跟你说\n事情说完了。']);
  assert.deepEqual(errors, []);
  const next = deferred();
  collect('a', '下一轮。', text => { outputs.push(text); next.resolve(); });
  await next.promise;
  assert.equal(outputs.at(-1), '下一轮。');
});

test('explicit wait requests still respect the total deadline', { timeout: 1500 }, async () => {
  const flushed = deferred(), outputs = [];
  const collect = createTurnCollector({ quietMs: 1, maxMs: 25 });
  collect('a', '先别回', text => { outputs.push(text); flushed.resolve(); });
  await flushed.promise; await sleep(15);
  assert.deepEqual(outputs, ['先别回']);
});

for (const stage of ['request', 'body']) {
  test(`image preparation releases the QQ queue when ${stage} hangs; late results cannot append context`, { timeout: 1500 }, async () => {
    const late = deferred(), notes = [], errors = [], turns = createQqTurns();
    let fetchSignal, modelCalls = 0;
    const preparation = describeQqImages([{ url: 'https://qpic.cn/offline.png' }], {}, 'fixture', {
      timeout: 30, model: async () => { modelCalls++; return 'late description'; },
      onError: (...error) => errors.push(error),
      fetchFn: async (_, options) => {
        fetchSignal = options.signal;
        if (stage === 'request') await late.promise;
        return { ok: true, headers: { get: () => null }, body: (async function* () {
          if (stage === 'body') await late.promise;
          yield Buffer.from('invalid image');
        })() };
      },
    }).then(note => { notes.push(note); return note; });
    turns.prepare('a', preparation);
    await turns.ready('a');
    assert.equal(fetchSignal.aborted, true);
    assert.match(notes[0], /图片识别暂时失败/);
    assert.equal(errors[0][0], 'vision-preparation');
    late.resolve(); await sleep(25);
    assert.equal(notes.length, 1);
    assert.equal(errors.length, 1);
    assert.equal(modelCalls, 0, 'expired image loading cannot start another model request');
  });
}

test('image preparation also bounds a model that ignores cancellation', { timeout: 1500 }, async () => {
  const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'blue' } }).png().toBuffer();
  const late = deferred(), entered = deferred();
  let modelSignal;
  const pending = describeQqImages([{ file: 'base64://' + bytes.toString('base64') }], {}, 'fixture', {
    timeout: 150, model: (_, { signal }) => { modelSignal = signal; entered.resolve(); return late.promise; },
  });
  await entered.promise;
  assert.match(await pending, /图片识别暂时失败/);
  assert.equal(modelSignal.aborted, true);
  late.resolve('late description');
});

test('successful image preparation retains its description and unsupported sources stay unread', { timeout: 1500 }, async () => {
  const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'blue' } }).png().toBuffer();
  let calls = 0;
  const options = { model: async messages => {
    calls++;
    assert.match(messages[0].content.find(part => part.type === 'image_url').image_url.url, /^data:image\/jpeg;base64,/);
    return JSON.stringify({ images: [{ index: 1, visibleFacts: ['蓝色方块'], legibleText: [], uncertain: [] }] });
  } };
  const result = await describeQqImages([{ file: 'base64://' + bytes.toString('base64') }], {}, '', options);
  assert.match(result, /蓝色方块/);
  assert.match(await describeQqImages([{ url: 'http://127.0.0.1/private' }], {}, '', options), /图片未能读取/);
  assert.equal(calls, 1);
});

test('quote success keeps peer boundaries and does not query for an absent quote', async () => {
  const event = { replyMessageId: '10', messageType: 'private', userId: '1', selfId: '2' };
  const account = { apiBase: 'http://offline.invalid' };
  const fetchFn = async () => ({ ok: true, json: async () => ({ retcode: 0, data: { messages: [{
    message_id: '10', message_type: 'private', self_id: '2', sender: { user_id: '1' },
    message: [{ type: 'text', data: { text: 'quote fixture' } }],
  }] } }) });
  assert.match(await describeQqReply(event, account, { fetchFn }), /quote fixture/);
  assert.match(await describeQqReply({ ...event, selfId: '3' }, account, { fetchFn }), /引用消息未能安全读取/);
  assert.equal(await describeQqReply({}, account), '');
});

for (const stage of ['request', 'body', 'quoted-image']) {
  test(`quote preparation bounds hung ${stage} and returns an honest fallback`, { timeout: 1500 }, async () => {
    const late = deferred();
    let fetchSignal, imageSignal;
    const result = await describeQqReply({ replyMessageId: '10', messageType: 'private', userId: '1', selfId: '2' }, { apiBase: 'http://offline.invalid' }, {
      timeout: 25,
      fetchFn: async (_, options) => {
        fetchSignal = options.signal;
        if (stage === 'request') await late.promise;
        return { ok: true, json: async () => {
          if (stage === 'body') await late.promise;
          return { retcode: 0, data: { messages: [{ message_id: '10', message_type: 'private', self_id: '2', sender: { user_id: '1' },
            message: [{ type: 'image', data: { file: 'fixture' } }],
          }] } };
        } };
      },
      describeImages: (_, acc, text, { signal }) => { imageSignal = signal; return late.promise; },
    });
    assert.match(result, /引用消息未能安全读取/);
    assert.equal(fetchSignal.aborted, true);
    if (stage === 'quoted-image') assert.equal(imageSignal.aborted, true);
    late.resolve('late image'); await sleep(10);
  });
}
