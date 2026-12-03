import { pendingUserInputs, originalUserText } from './conversation-input.mjs';
export const IMAGE_EVIDENCE_VERSION = 'image-evidence-20261203a';
const marker = '【本条图片证据JSON】';
export function validateImageEvidence(value, expectedIndices) {
  if (!value || value.schemaVersion !== 1 || !Array.isArray(value.images) || !value.images.length || value.images.length > 4) throw Error('Invalid image evidence');
  const indices = new Set();
  const images = value.images.map(row => {
    if (!Number.isInteger(row?.index) || row.index < 1 || row.index > 4 || indices.has(row.index)) throw Error('Invalid image index');
    indices.add(row.index);
    const clean = (name, max) => {
      if (!Array.isArray(row[name]) || row[name].length > max || row[name].some(s => typeof s !== 'string' || !s.trim() || s.length > 160)) throw Error('Invalid image fact');
      return row[name].map(s => s.trim());
    };
    return { index: row.index, visibleFacts: clean('visibleFacts', 6), legibleText: clean('legibleText', 8), uncertain: clean('uncertain', 4) };
  });
  if (expectedIndices && (indices.size !== expectedIndices.length || expectedIndices.some(i => !indices.has(i)))) throw Error('Image evidence attribution differs');
  const unavailableIndices = value.unavailableIndices ?? [];
  if (!Array.isArray(unavailableIndices) || unavailableIndices.length + images.length > 4 || new Set(unavailableIndices).size !== unavailableIndices.length
      || unavailableIndices.some(i => !Number.isInteger(i) || i < 1 || i > 4 || indices.has(i))) throw Error('Invalid unavailable image indices');
  return { schemaVersion: 1, images, unavailableIndices: [...unavailableIndices] };
}
export function formatImageEvidence(value) {
  return marker + JSON.stringify(validateImageEvidence(value));
}
// Only call at the internal vision append boundary, never on typed message text.
export function parseImageEvidenceNote(note) {
  const line = String(note).split('\n').find(line => line.startsWith(marker));
  if (!line) return null;
  try { return validateImageEvidence(JSON.parse(line.slice(marker.length))); } catch { return null; }
}
export function currentImageEvidence(history = []) {
  const pending = pendingUserInputs(history);
  const account = pending.at(-1)?.qqAccountId;
  return pending.filter(row => row.qqAccountId === account && row.vision?.state === 'ready').flatMap(row => {
    try { return [validateImageEvidence(row.vision.evidence)]; } catch { return []; }
  }).slice(-4);
}
export function directImageAnswer(user, history) {
  const query = originalUserText(user).replace(/^\[图片\]\s*/u, '').trim();
  const description = /^(?:请|帮我|请你)?(?:描述(?:一下)?(?:这(?:张|些)图(?:片)?|画面|图片)(?:的内容)?)[。！？!?\s]*$/u.test(query);
  const reading = /^(?:请|帮我|请你)?(?:(?:图(?:片)?里|上面|这张图)(?:写(?:了|的)?(?:什么|啥)|有(?:什么|啥)字)|(?:把)?(?:图(?:片)?里|上面)(?:的)?字读出来|读出来上面的字)[。！？!?\s]*$/u.test(query);
  if (!description && !reading) return null;
  const evidence = currentImageEvidence(history);
  if (!evidence.length) return null;
  const images = evidence.flatMap(item => item.images);
  const unavailable = evidence.flatMap(item => item.unavailableIndices);
  const answer = images.map((image, index) => {
    const prefix = images.length + unavailable.length > 1 || image.index !== 1 ? `第${evidence.length === 1 ? image.index : index + 1}张：` : '';
    const facts = image.visibleFacts.map(f => f.replace(/[，,。；;]+$/u, '')).join('，');
    const text = image.legibleText.length ? '能读清的文字：' + image.legibleText.map(s => '「' + s + '」').join('、') + '。' : '';
    const uncertain = image.uncertain.length ? '不确定的部分：' + image.uncertain.join('；') + '。' : '';
    return prefix + (description ? (facts ? facts + '。' : '这张图没有识别出明确的画面细节。') + text : text || '没识别到能读清的文字。') + uncertain;
  }).join('\n');
  return answer + (unavailable.length ? `\n另有${unavailable.length}张图片未能读取，不能描述其中内容。` : '');
}
