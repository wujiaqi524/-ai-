// Local retrieval only: no image uploads, model calls or message delivery.
export const GALLERY_SELECTION_VERSION = 'gallery-shortlist-20261101a';
const themes = [
  [/晚安|睡|困|休息/u, ['晚安', '睡觉', '闭眼', '被窝', '枕头', '犯困', '趴睡']],
  [/吃|饭|饿|馋|美食/u, ['吃饭', '米饭', '饭碗', '美食', '饥饿', '嘴馋', '吃东西']],
  [/安慰|难过|伤心|抱抱|心情不好/u, ['安慰', '抱抱', '拥抱', '陪伴', '爱心', '关心']],
  [/夸|棒|厉害|表扬/u, ['夸奖', '称赞', '夸赞', '加油', '庆祝', '认可']],
  [/游戏|手柄|联机|开黑/u, ['游戏', '手柄', '联机', '打游戏']],
  [/海边|海滩|度假|旅行/u, ['海边', '沙滩', '海滩', '度假', '旅行', '泳装']],
  [/庆祝|生日|节日|烟花/u, ['庆祝', '生日', '节日', '烟花', '欢呼']],
  [/早安|你好|打招呼|问好/u, ['早安', '问候', '打招呼', '挥手', '欢迎']],
];
const fields = ['expression', 'actions', 'scene', 'clothing', 'chatUses'];
const text = value => typeof value === 'string' ? value.normalize('NFKC').toLowerCase() : '';
const tags = entry => fields.flatMap(field => Array.isArray(entry[field]) ? entry[field].filter(tag => typeof tag === 'string') : []);
// Retrieval themes include related ideas (e.g. beach, travel and swimwear).
// Exclusions need narrower groups so rejecting a beach does not reject travel.
const exclusionGroups = [
  ['游戏', '手柄', '联机', '开黑', '打游戏'],
  ['晚安', '睡觉', '睡眠', '被窝', '趴睡'],
  ['海边', '沙滩', '海滩'],
  ['旅行', '旅游', '度假'],
  ['吃饭', '美食', '食物', '吃东西'],
  ['安慰', '抱抱', '拥抱'],
  ['夸奖', '称赞', '表扬'],
  ['早安', '问候', '打招呼', '问好'],
  ['庆祝', '欢呼'],
  ['生日'], ['节日'], ['烟花'],
];
function queryIntent(primary) {
  const excluded = [];
  // Limit local exclusions to known themes. The final chooser still receives
  // the original request and handles finer constraints such as clothing colors.
  const positive = text(primary).replace(
    /(?:不要|别再?发|别选|别来|不想看|不想要|排除|避开)(.+?)(?=[，,。；;！!？?\n]|而是|但是|但|只要|想要|给我|换成|改成|来(?:一)?张|发(?:一)?张|要|$)/gu,
    (_match, clause) => {
      excluded.push(...exclusionGroups.filter(words => words.some(word => clause.includes(word))).flat());
      return ' ';
    },
  );
  return { positive, excluded: [...new Set(excluded)] };
}
function tokens(value) {
  const cleaned = text(value).replace(/图片|照片|发一张|来一张|给我|看看|表情包/gu, ' ');
  const terms = new Set(cleaned.match(/[a-z0-9]{2,}/gu) ?? []);
  for (const part of cleaned.match(/[\p{Script=Han}]+/gu) ?? []) {
    if (part.length === 1) continue;
    for (let i = 0; i < part.length - 1; i++) terms.add(part.slice(i, i + 2));
  }
  return [...terms];
}
export function galleryQuery(request) {
  const raw = typeof request === 'string' ? request : JSON.stringify(request ?? '');
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed?.request === 'string') return {
      primary: parsed.request.slice(0, 500),
      context: JSON.stringify({ referenced: parsed.currentReferencedContent, recent: parsed.recentConversation }).slice(0, 1200),
    };
  } catch { /* Plain text is the usual standalone request. */ }
  return { primary: raw.slice(0, 1500), context: '' };
}
function diverse(records, limit) {
  const groups = new Map();
  for (const record of records) {
    const key = record.entry.scene?.[0] ?? record.entry.chatUses?.[0] ?? 'other';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }
  const chosen = [];
  for (let i = 0; chosen.length < limit; i++) {
    let added = false;
    for (const group of groups.values()) if (group[i] && chosen.length < limit) { chosen.push(group[i]); added = true; }
    if (!added) break;
  }
  return chosen;
}
export function shortlistPortraits(request, files, catalog, { limit = 24 } = {}) {
  limit = Math.max(1, Math.min(24, Math.floor(Number(limit) || 24)));
  const { primary, context } = galleryQuery(request);
  const { positive, excluded } = queryIntent(primary);
  const seen = new Set();
  const records = [];
  for (const file of files) {
    const entry = catalog[file];
    if (!entry || typeof entry.description !== 'string' || !entry.description.trim()) continue;
    const key = entry.sha256 || file;
    if (seen.has(key)) continue;
    seen.add(key);
    const tagText = text(tags(entry).join(' ')), body = text(entry.description);
    if (excluded.some(term => tagText.includes(term) || body.includes(term))) continue;
    records.push({ file, entry, tagText, body });
  }
  const terms = tokens(positive), contextTerms = tokens(context);
  const active = themes.filter(([pattern]) => pattern.test(positive)).flatMap(([, words]) => words);
  const frequency = new Map([...new Set([...terms, ...contextTerms])].map(term => [term,
    records.filter(record => record.body.includes(term) || record.tagText.includes(term)).length]));
  for (const record of records) {
    const relevance = list => list.reduce((score, term) => score +
      (record.tagText.includes(term) ? 2 : record.body.includes(term) ? 1 : 0) * Math.log(1 + records.length / (1 + frequency.get(term))), 0);
    record.score = relevance(terms) * 4 + relevance(contextTerms) * (terms.length ? 0.15 : 0.5)
      + active.reduce((score, term) => score + (record.tagText.includes(term) ? 3 : record.body.includes(term) ? 1 : 0), 0);
  }
  records.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
  if (!records[0]?.score) return diverse(records, limit).map(record => record.file);
  // Keep a few varied alternatives so an imperfect local match is not the only option.
  const ranked = records.filter(record => record.score > 0).slice(0, Math.max(1, limit - 4));
  const selected = new Set(ranked.map(record => record.file));
  return [...ranked, ...diverse(records.filter(record => !selected.has(record.file)), limit - ranked.length)].map(record => record.file);
}
export function portraitChoice(entry, id) {
  return { id, description: entry.description.slice(0, 240),
    tags: [...new Set(tags(entry))].slice(0, 12).map(tag => tag.slice(0, 40)),
    uncertainties: (Array.isArray(entry.uncertainties) ? entry.uncertainties : []).filter(value => typeof value === 'string').slice(0, 2).map(value => value.slice(0, 80)) };
}
