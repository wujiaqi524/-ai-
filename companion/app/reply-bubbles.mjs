// Short content stays together; longer thoughts use their natural paragraphs.
import { validQqMessageId } from './qq-send.mjs';
export function normalizeQqLineBreaks(reply, { preserveLineBreaks = false } = {}) {
  const text = String(reply ?? '').replace(/\r\n?/gu, '\n').trim();
  // Keep intentional paragraphs, lists, tables, quotes and code readable.
  if (preserveLineBreaks || /```|https?:\/\//u.test(text) || /^(?:\s*[-*+•▪●]\s|\s*\d+[.)、]\s*|\s*#{1,6}\s|\s*>|\s*\|)/mu.test(text)) return text;
  return text.split(/(\n[^\S\n]*\n(?:[^\S\n]*\n)*)/u).map((block, index) => index % 2 ? block
    : block.split('\n').map(line => line.trim()).reduce((before, after) => {
      if (!before || !after) return before || after;
      const left = [...before].at(-1), right = [...after][0];
      const chinese = /[\p{Script=Han}]/u.test(left + right);
      const separator = /[，,。.!！?？；;：:…～~]/u.test(left) || /^[，,。.!！?？；;：:]/u.test(right) ? (chinese ? '' : ' ')
        : chinese ? '，' : ' ';
      return before + separator + after;
    }, '')).join('');
}
export function naturalizeQqPunctuation(reply) {
  const text = String(reply ?? '').trim();
  // Keep technical text, multi-sentence explanations and expressive endings intact.
  if (/\n|https?:\/\/|```/u.test(text) || [...text].length > 24) return text;
  if (text.endsWith('。') && !/[。！？!?；;：:]/u.test(text.slice(0, -1))) return text.slice(0, -1);
  return text;
}
export function qqReplyBubbles(reply, maxChars = 180, options = {}) {
  reply = normalizeQqLineBreaks(reply, options);
  if (/```/u.test(String(reply))) return [String(reply).trim()].filter(Boolean);
  const paragraphs = String(reply ?? '').trim().split(/\n+/u).map(s => s.trim()).filter(Boolean);
  const full = paragraphs.join('\n');
  if ([...full].length <= maxChars) return full ? [full] : [];
  const out = [];
  const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'sentence' });
  let bubble = '';
  const flush = () => { if (bubble) out.push(bubble); bubble = ''; };
  for (const paragraph of paragraphs) {
    if ([...paragraph].length <= maxChars || /https?:\/\//u.test(paragraph)) {
      if (bubble && [...bubble + '\n' + paragraph].length > maxChars) flush();
      bubble = bubble ? bubble + '\n' + paragraph : paragraph;
      continue;
    }
    flush();
    const units = [];
    for (const { segment } of segmenter.segment(paragraph)) {
      const chars = [...segment];
      while (chars.length > maxChars) {
        let cut = 0;
        for (let i = maxChars - 1; i >= Math.floor(maxChars / 2); i--) {
          if (/[，,；;、]/u.test(chars[i])) { cut = i + 1; break; }
        }
        if (!cut && chars.length <= maxChars) break;
        if (!cut) cut = maxChars;
        units.push(chars.splice(0, cut).join('').trim());
      }
      if (chars.length) units.push(chars.join(''));
    }
    let segmentBubble = '';
    for (const unit of units) {
      if (segmentBubble && [...segmentBubble + unit].length > maxChars) {
        out.push(segmentBubble.trim()); segmentBubble = '';
      }
      segmentBubble += unit;
    }
    if (segmentBubble) out.push(segmentBubble.trim());
  }
  flush();
  const folded = [];
  for (const piece of out.filter(Boolean)) {
    if (folded.length && [...piece].length < 10 && [...folded.at(-1) + piece].length <= maxChars) folded[folded.length - 1] += ' ' + piece;
    else folded.push(piece);
  }
  return folded;
}

export function bubblePause(nextText, random = Math.random) {
  const length = [...String(nextText)].length;
  const speed = 7 + random() * 5;
  return Math.round(Math.max(850, Math.min(2800, length / speed * 1000) + 450 + random() * 550));
}

export async function deliverReplyBubbles(pieces, { send, isCurrent = () => true, pause = ms => new Promise(resolve => setTimeout(resolve, ms)), delay = bubblePause, onSent = () => {} } = {}) {
  const delivered = [], receipts = [];
  for (const [index, piece] of pieces.entries()) {
    if (!isCurrent()) return { delivered, receipts, superseded: true };
    if (index) {
      let remaining = delay(piece);
      while (remaining > 0) {
        if (!isCurrent()) return { delivered, receipts, superseded: true };
        const step = Math.min(150, remaining);
        await pause(step); remaining -= step;
      }
    }
    if (!isCurrent()) return { delivered, receipts, superseded: true };
    let result;
    try { result = await send(piece); } catch { return { delivered, receipts, failed: true, state: 'unconfirmed', error: 'transport-error' }; }
    if (!result?.ok || !validQqMessageId(result.messageId)) return { delivered, receipts, failed: true,
      state: result?.state === 'failed' ? 'failed' : 'unconfirmed', error: result?.code ?? result?.err ?? result?.msg ?? 'missing-message-id' };
    delivered.push(piece);
    receipts.push({ type: 'text', messageId: result.messageId, confirmedAt: Date.now() });
    onSent(index, piece);
  }
  return { delivered, receipts, superseded: !isCurrent() };
}

// First replies are ready as soon as processing finishes. Retain the export for old callers.
export function firstReplyPause(userText, replyText, elapsedMs, random = Math.random) {
  return 0;
}
