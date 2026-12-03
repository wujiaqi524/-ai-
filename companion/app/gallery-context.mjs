import { withDeadline } from './deadline.mjs';

const plain = text => String(text ?? '').split(/\n【本条/u)[0].trim();
export function isGalleryInventoryQuery(text, history = []) {
  const value = plain(text);
  if (/你猜|猜我|我有|我拍了|我收藏/u.test(value) && !/你的图库|你图库/u.test(value)) return false;
  const topic = /图库|图包|照片库|图片库|照片|图片/u.test(value)
    || history.slice(-8).some(m => Date.now() - Number(m.ts) < 5 * 60000 && /图库|图片|照片/u.test(plain(m.content)));
  // A count question can contain a separate request to select an actual image.
  // Anchor each clause so quoted examples and negated requests stay count-only.
  const selection = value.split(/[，,。；;！？?\n]/u).some(clause =>
    /^(?:(?:你|请|麻烦|帮我|顺便|再|也|那|就|先|随便|给我|能不能|可以|能)\s*)*(?:挑|选|找|拿).{0,8}(?:张|照片|图片|图)/u.test(clause.trim()));
  return topic && /多少|几张|数量|总共|一共|有很多|这么多|不止|就这几张|这么少|只有几张/u.test(value)
    && !selection && !/发我|给我发|发(?:一|几)?张|来一张|换一张|再发/u.test(value);
}

export function createGalleryFactsReader({ fetchFn = globalThis.fetch, now = Date.now, ttlMs = 5000, timeout = 1500 } = {}) {
  let cache = null, pending = null;
  return async () => {
    if (cache && now() - cache.checkedAt < ttlMs) return { ...cache };
    if (pending) return { ...await pending };
    pending = (async () => {
      try {
        const body = await withDeadline(async signal => {
          const response = await fetchFn('http://127.0.0.1:9528/health', { signal });
          if (!response.ok) throw Error('Gallery health unavailable');
          return response.json();
        }, { timeout, message: 'Gallery health timed out' });
        const total = body.portraits, understood = body.imageUnderstanding?.understood;
        if (body.ok !== true || !Number.isSafeInteger(total) || total < 0
          || !Number.isSafeInteger(understood) || understood < 0 || understood > total
          || body.imageUnderstanding.total !== total) throw Error('Invalid gallery totals');
        cache = { state: 'available', total, understood, checkedAt: now() };
      } catch { cache = { state: 'unavailable', total: null, understood: null, checkedAt: now() }; }
      return cache;
    })();
    try { return { ...await pending }; }
    finally { pending = null; }
  };
}
export const readGalleryFacts = createGalleryFactsReader();

export function galleryFactsContext(facts) {
  if (!facts) return '';
  if (facts.state !== 'available') return '【图库实际状态】当前无法读取图库数量。不要猜数量，不把暂时读不到说成图库为空或只有几张。';
  return '【图库实际统计，仅供事实判断】' + JSON.stringify(facts)
    + '\n数字是图片服务按当前可用图片文件统计的总数，understood 是带有效图片描述的文件数。最近几次发图记录不是整个图库；检索时提供的少量候选也不是图库总量。不要凭最近发过几张就说只有几张、没别的了或必须生成新图。'
    + '统计只证明数量，不证明某个场景一定存在，也不代表图片已发送或用户已看过。问数量时直接简短回答，普通闲聊不主动报统计。';
}

export function reviewGalleryReply(text, facts, user = '') {
  if (!facts) return [];
  const value = plain(text), related = /图库|图包|照片库|图片库/u.test(value) || isGalleryInventoryQuery(user);
  if (!related) return [];
  const counts = [...value.matchAll(/(?:总共|一共|共有|只有|还剩|剩下|有)(?:大约|大概|约)?\s*(\d+)\s*张/gu)];
  if (counts.some(match => facts.state !== 'available' || Number(match[1]) !== facts.total)) return ['unsupported-gallery-count'];
  if (facts.state === 'available' && facts.total > 10
    && /(?:图库.{0,30}(?:就这几张|只有几张|只剩几张|没多少|很少|不多|空了|没有(?:图片|照片)))|(?:能发|可发).{0,12}(?:就这几张|只有几张|就几张)/u.test(value)) return ['invented-gallery-shortage'];
  return [];
}

export function galleryCountReply(facts) {
  return facts?.state === 'available' ? `图库目前有${facts.total}张可用图片。`
    : '现在暂时读不到图库数量，我不乱报数字。';
}
