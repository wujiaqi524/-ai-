import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveImageIntent } from '../image-intent.mjs';
import { reviewReply, finalizeReply } from '../reply-review.mjs';

globalThis.fetch = () => { throw Error('No live network'); };
const now = Date.now();
const photoHistory = [
  { role: 'user', content: '发照片看看', ts: now - 3000 },
  { role: 'assistant', content: '要看看图库里另一种背景吗？', ts: now - 2000 },
];

test('questions about the existing picture bypass action classification and never send another image', async () => {
  const history = [...photoHistory, { role: 'assistant', content: '是我是我，蓝头发那条鲸鱼呀，坐那儿发呆呢', ts: now - 100 }];
  for (const text of ['这是？', '这张是什么', '你看不到吗', '你自己要发的你不知道是什么吗', '你刚发的图片是什么']) {
    const result = await resolveImageIntent(text, history, { now, active: true, model: () => { throw Error('Description questions must bypass semantic actions'); } });
    assert.equal(result.photo, false, text); assert.equal(result.observation, true, text);
    assert.equal(result.keepActive, true);
  }
  const next = await resolveImageIntent('再来一个', history, { now, model: () => { throw Error('Known followup'); } });
  assert.equal(next.photo, true);
});

test('a description question with an explicit resend instruction still dispatches the requested image', async () => {
  const result = await resolveImageIntent('刚才的图是什么？再发一张照片', photoHistory, { now });
  assert.equal(result.photo, true); assert.equal(result.observation, undefined);
});

test('real omitted requests and explicit gallery requests select existing images without generation', async () => {
  for (const text of ['还有没有', '发我', '发我呀', '我看看', '让我看看', '换个别的', '发图库里面的', '不用生成图片，发图库里面的']) {
    const result = await resolveImageIntent(text, photoHistory, { now, model: () => { throw Error('No model required'); } });
    assert.equal(result.photo, true, text); assert.equal(result.generate, false); assert.equal(result.qzone, false);
  }
});

test('unrelated acknowledgments and omitted requests without an image topic never start an action', async () => {
  for (const text of ['嗯嗯', '谢谢', '换个别的', '还有没有', '发我', '我看看']) {
    const result = await resolveImageIntent(text, [], { now, model: () => { throw Error('No model required'); } });
    assert.equal(result.photo, false, text);
  }
  assert.equal((await resolveImageIntent('不要发图片', photoHistory, { now })).photo, false);
  assert.equal((await resolveImageIntent('不用生成图片', photoHistory, { now })).photo, false);
});

test('semantic decision uses scoped history and confirms an assistant offer with actual dispatch intent', async () => {
  const result = await resolveImageIntent('可以', photoHistory, { now, model: async (messages, options) => {
    assert.equal(options.json, true); assert.ok(options.signal);
    const input = JSON.parse(messages[1].content);
    assert.equal(input.currentUser, '可以'); assert.equal(input.recent.length, 2);
    return '{"action":"gallery","evidence":"可以"}';
  } });
  assert.equal(result.photo, true); assert.equal(result.generate, false);
});

test('semantic understanding handles a new expression rather than a fixed send keyword', async () => {
  const result = await resolveImageIntent('想欣赏另一种感觉的', photoHistory, { now,
    model: async () => '{"action":"gallery","evidence":"另一种感觉"}',
  });
  assert.equal(result.photo, true);
  const active = await resolveImageIntent('想欣赏另一种感觉的', photoHistory, { now, active: true,
    model: async () => '{"action":"keep","evidence":"另一种感觉"}',
  });
  assert.equal(active.photo, false); assert.equal(active.keepActive, true);
});

test('ambiguous followups during an active task keep it instead of duplicating it', async () => {
  for (const text of ['发我', '我看看', '还有没有']) {
    const result = await resolveImageIntent(text, photoHistory, { now, active: true });
    assert.equal(result.photo, false); assert.equal(result.keepActive, true);
  }
});

test('invalid, unsupported or ungrounded model decisions cannot generate or publish', async () => {
  for (const reply of ['not json', '{"action":"generate","evidence":"可以"}', '{"action":"qzone","evidence":"可以"}', '{"action":"gallery","evidence":"不在当前消息里"}']) {
    const result = await resolveImageIntent('想欣赏另一种感觉的', photoHistory, { now, model: async () => reply });
    assert.equal(result.photo, false); assert.equal(result.generate, false); assert.equal(result.qzone, false);
  }
});

test('a hung semantic model releases promptly without inventing a task', { timeout: 1500 }, async () => {
  let signal;
  const result = await resolveImageIntent('想欣赏另一种感觉的', photoHistory, { now, timeout: 20, model: (_, options) => {
    signal = options.signal; return new Promise(() => {});
  } });
  assert.equal(result.photo, false); assert.equal(result.uncertain, true); assert.equal(signal.aborted, true);
});

test('expired topics do not authorize omitted actions', async () => {
  const result = await resolveImageIntent('还有没有', photoHistory.map(m => ({ ...m, ts: now - 10 * 60000 })), { now,
    model: () => { throw Error('No classifier for expired topic'); },
  });
  assert.equal(result.photo, false);
});

test('unrelated conversation or cancellation closes the image topic for omitted requests', async () => {
  for (const content of ['今晚吃面条吧', '取消', '聊点别的']) {
    for (const text of ['还有没有', '再来一张', '换个别的']) {
      const result = await resolveImageIntent(text, [...photoHistory, { role: 'user', content, ts: now - 100 }],
        { now, model: () => { throw Error('Closed topics must not reach the model'); } });
      assert.equal(result.photo, false, `${content}: ${text}`); assert.equal(result.uncertain, false);
    }
  }
});

test('fabricated gallery progress and descriptions without a task or receipt are rejected and repaired', async () => {
  const context = { user: '发图库里面的', history: photoHistory,
    imageState: { state: 'none', taskActive: false, latestReceipt: null },
  };
  for (const text of ['嗯，你等我翻一下', '行，那我挑个暖一点的晚霞', '嗯，等我把它摆好', '找到了，这张是我抱着空碗坐桌边的样子，你看看', '好，那不画了，从图库里拿一张给你']) {
    assert.equal(reviewReply(text, context).ok, false, text);
    const result = await finalizeReply(text, context, async () => { throw Error('offline'); });
    assert.equal(reviewReply(result.text, context).ok, true);
    assert.doesNotMatch(result.text, /找到了|等我翻|空碗/);
  }
});
