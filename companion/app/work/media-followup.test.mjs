import assert from 'node:assert/strict';
import test from 'node:test';
import { mediaIntent, recentMediaContext } from '../media-intent.mjs';

const now = Date.now();
const user = (content, offset = 1000) => ({ role: 'user', content, ts: now - offset });
const assistant = content => ({ role: 'assistant', content, ts: now - 500 });
const resolve = (text, history) => mediaIntent(text, recentMediaContext(history, { now }));

test('short photo requests use the recent photo topic and never silently start generation', () => {
  for (const text of ['发一张', '你发一张看看', '再来一个呗', '你随便挑', '那你随便选一张吧', '再换一张', '来张', '发呀']) {
    const intent = resolve(text, [user('我给你加了好多图片')]);
    assert.equal(intent.photo, true, text);
    assert.equal(intent.generate, false, text); assert.equal(intent.qzone, false, text);
    assert.equal(mediaIntent(text).photo, false, 'no topic: ' + text);
  }
});

test('an assistant photo offer, a confirmed image receipt, and brief acknowledgments supply context', () => {
  assert.equal(resolve('你随便挑', [assistant('要看图库里的照片吗？')]).photo, true);
  assert.equal(resolve('再来一个呗', [{ ...assistant('给你看看'), deliveryReceipts: [{ type: 'image', messageId: 123 }] }]).photo, true);
  assert.equal(resolve('发一张', [user('想看你的照片', 3000), assistant('好呀'), user('嗯嗯')]).photo, true);
  assert.equal(resolve('你发一张看看', [user('我给你加了好多图片'), assistant('那我看看')]).photo, true);
  assert.equal(resolve('你随便挑', [user('我给你加了好多图片'), assistant('我挑挑')]).photo, true);
});

test('unrelated conversation, an explicit cancellation and an expired topic block implicit sending', () => {
  for (const text of ['我今天要去公司开会', '换个话题', '先聊点别的', '不用了', '别发图片', '先不画了']) {
    assert.equal(resolve('你随便挑', [user('发张照片', 4000), user(text)]).photo, false, text);
  }
  assert.equal(resolve('再来一个呗', [user('发张照片', 301000)]).photo, false);
  assert.equal(resolve('发一张', [{ role: 'user', content: '照片' }]).photo, false);
  assert.equal(resolve('发一张', [user('今天的事\n【本条图片理解】图库照片')]).photo, false, 'internal notes must not invent the topic');
});

test('acknowledgments, status questions and denial never become new photo requests', () => {
  for (const text of ['嗯', '好呀', '谢谢', '哈哈', '继续', '发了吗', '没看到', '没发', '图片是什么格式',
    '不用了', '不要再来一个', '别发一张', '先不发了', '不是让你发图']) {
    const intent = resolve(text, [user('发张照片')]);
    assert.equal(intent.photo, false, text); assert.equal(intent.generate, false, text);
  }
});

test('nearest medium distinguishes photo, sticker and public-post discussions', () => {
  assert.equal(resolve('再来一个呗', [user('发张照片', 4000), user('刚才的空间动态挺好')]).photo, false);
  assert.equal(resolve('再来一个呗', [user('发张照片', 4000), user('刚才的空间动态挺好')]).qzone, true);
  assert.equal(resolve('发一张', [user('空间动态', 4000), user('我加了新的图片')]).photo, true);
  assert.equal(resolve('你随便挑', [user('发张照片', 4000), assistant('要用哪个表情包？')]).photo, false);
  assert.equal(resolve('你随便挑', [assistant('晚饭吃什么？')]).photo, false);
});

test('discussing an old photo or drawing is not a new request; explicit requests remain available', () => {
  for (const text of ['你刚才发的图片是什么', '这是我拍的海边照片', '你之前生成的图片很好看', '我刚发了一张照片',
    '我给你加了好多图片', '我给你发一张图片', '我来发图片', '我再发一张图片']) {
    assert.equal(resolve(text, [user('发张照片')]).photo, false, text);
  }
  for (const text of ['发张你的照片', '给我发一张图片', '帮我画一只小猫', '你刚才发的图片再发一张']) {
    assert.equal(mediaIntent(text).photo, true, text);
  }
});

test('known forms of address do not hide a photo request or turn a denial into a request', () => {
  for (const text of ['再发一张吧鲸宝', '鲸宝，再发一张吧', '你随便挑吧小鲸鱼', '再来一个呗，大肥鱼']) {
    assert.equal(resolve(text, [user('发张照片')]).photo, true, text);
    assert.equal(mediaIntent(text).photo, false, 'omitted medium still needs context: ' + text);
  }
  assert.equal(resolve('别发了鲸宝', [user('发张照片')]).photo, false);
});

test('confirmed photo context survives the real praise and received-photo acknowledgment sequence', () => {
  const history = [
    { ...user('发一张照片看看呢', 6000), imageRequest: { state: 'sent', receipt: { messageId: 123 } } },
    user('棒棒哒', 5000), assistant('谢谢捧场啊哈哈，不过图我这边还是没能真发出去，只能先欠着'),
    user('发出来了呀', 3000), assistant('欸真的到啦！就是托腮那张对吧，那我放心了嘿嘿'),
  ];
  assert.equal(resolve('再发一张吧鲸宝', history).photo, true);
});
