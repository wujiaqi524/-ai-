import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeQqLineBreaks, qqReplyBubbles, deliverReplyBubbles } from '../reply-bubbles.mjs';

globalThis.fetch = () => { throw Error('Live network forbidden'); };

test('casual prose joins soft line breaks with punctuation instead of an arbitrary paragraph', () => {
  assert.equal(normalizeQqLineBreaks('这段话可以接着说\n不需要在这里换行'), '这段话可以接着说，不需要在这里换行');
  assert.equal(normalizeQqLineBreaks('第一句。\n第二句。\n第三句。'), '第一句。第二句。第三句。');
  assert.equal(normalizeQqLineBreaks('第一句，\r\n  接着说\n最后一句'), '第一句，接着说，最后一句');
  assert.equal(normalizeQqLineBreaks('This is one\nsentence.\nNext sentence.'), 'This is one sentence. Next sentence.');
});

test('intentional paragraphs and structured text retain their layout', () => {
  for (const text of ['第一段。\n\n第二段。', '步骤：\n1. 第一步\n2. 第二步', '- 苹果\n- 香蕉', '> 引用\n> 下一行', '| 名称 | 数量 |\n| 苹果 | 2 |', '```js\nconst n = 1;\n```', '链接：\nhttps://example.com/path']) {
    assert.equal(normalizeQqLineBreaks(text), text);
  }
  assert.deepEqual(qqReplyBubbles('第一行诗句\n第二行诗句', 180, { preserveLineBreaks: true }), ['第一行诗句\n第二行诗句']);
  assert.equal(normalizeQqLineBreaks('• 苹果\n• 香蕉'), '• 苹果\n• 香蕉');
});

test('normal QQ delivery uses the joined text while code and long paragraphs still split safely', async () => {
  const sent = [];
  const pieces = qqReplyBubbles('这是一段普通聊天\n应该连起来说完');
  const result = await deliverReplyBubbles(pieces, { send: async text => { sent.push(text); return { ok: true, messageId: sent.length }; } });
  assert.deepEqual(sent, ['这是一段普通聊天，应该连起来说完']);
  assert.deepEqual(result.delivered, sent);
  const long = qqReplyBubbles('长'.repeat(200));
  assert.equal(long.join(''), '长'.repeat(200));
  assert.ok(long.every(piece => [...piece].length <= 180));
  assert.deepEqual(qqReplyBubbles('```text\na\nb\n```'), ['```text\na\nb\n```']);
});

test('long English prose keeps spaces between sentences when packed into bubbles', () => {
  const sentence = 'This complete sentence has enough detail to make a long reply.';
  const text = Array(5).fill(sentence).join(' ');
  const pieces = qqReplyBubbles(text);
  assert.equal(pieces.join(' '), text);
  assert.ok(pieces.every(piece => [...piece].length <= 180));
});
