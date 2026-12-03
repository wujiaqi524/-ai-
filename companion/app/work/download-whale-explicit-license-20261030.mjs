import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const root = 'E:/NimuQDock-dsh/companion/portrait';
const api = 'https://xn--pssy23gqgbz2d718b.com/open-api/v1/works.json';
const categories = [
  '01-头像表情与Q版', '02-日常互动', '03-居家与睡眠', '04-美食与饮品',
  '05-工作与学习', '06-户外旅行与海边', '07-服装与战斗设定', '08-节日与庆祝',
];
const cache = 'E:/NimuQDock-dsh/companion/app/work/works-source-cache-20261030.json';
const data = JSON.parse(await fs.readFile(cache, 'utf8'));
const allRecords = data.items.filter(x => x.characterIds?.includes('deepseek') &&
  ['cc0', 'cc-by-nc', 'submitter-permission', 'author-permission'].includes(x.license?.type) &&
  x.image?.originalUrl);
const registerPath = path.join(root, 'EXPLICIT-LICENSE-REGISTER.json');
const old = await fs.readFile(registerPath, 'utf8').then(JSON.parse).catch(() => ({ source: 'https://xn--pssy23gqgbz2d718b.com/about.html', items: [] }));
const registeredIds = new Set(old.items.map(x => x.id));
const records = allRecords.filter(x => !registeredIds.has(x.id));
const known = new Set(['deepseek-chuanzhanjia.png', 'deepseek-wanju-maid.png', 'deepseek-bao-jing-shui-jiao.png', 'deepseek-duzuo-fadai.png']);
const existingNames = new Set();
for (const cat of categories) {
  const dir = path.join(root, cat);
  for (const name of await fs.readdir(dir).catch(() => [])) {
    existingNames.add(name.toLowerCase());
  }
}
const licenseUrl = t => `https://xn--pssy23gqgbz2d718b.com/about.html#license-${t}`;
const classify = x => {
  const s = `${x.name || ''} ${x.description || ''} ${x.commentary || ''} ${(x.tags || []).join(' ')} ${(x.categoryIds || []).join(' ')}`.toLowerCase();
  if (/睡|床|枕|休息|睡眠|居家|寝|bath|sleep|bed/.test(s)) return categories[2];
  if (/吃|食|饮|喝|咖啡|奶茶|饭|料理|food|drink|tea|coffee/.test(s)) return categories[3];
  if (/工作|电脑|办公|学习|读书|写作|键盘|work|study|code|computer/.test(s)) return categories[4];
  if (/海|水|游泳|旅行|户外|旅行|露营|海滩|beach|travel|outdoor/.test(s)) return categories[5];
  if (/战斗|武器|剑|机甲|盔甲|制服|服装|衣|装扮|battle|sword|armor|outfit/.test(s)) return categories[6];
  if (/节日|圣诞|新年|生日|烟花|庆祝|春节|festival|christmas|celebrat/.test(s)) return categories[7];
  if (/自拍|聊天|摸头|拥抱|互动|日常|问候|hug|chat|daily|interaction/.test(s)) return categories[1];
  if (/表情|头像|贴纸|q版|可爱|脸|emoji|sticker|chibi|reaction/.test(s)) return categories[0];
  return categories[1];
};
const extOf = (url, mime) => {
  const ext = path.extname(new URL(url).pathname).toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) return ext;
  return ({ 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' })[mime] || '.png';
};
const validImage = (b, mime) => (mime === 'image/png' && b[0] === 137 && b[1] === 80) ||
  (mime === 'image/jpeg' && b[0] === 255 && b[1] === 216) ||
  (mime === 'image/webp' && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') ||
  (mime === 'image/gif' && b.toString('ascii', 0, 3) === 'GIF');
const downloaded = [];
const failed = [];
let cursor = 0;
const worker = async () => {
  while (cursor < records.length) {
    const x = records[cursor++];
    try {
      const raw = x.image.originalUrl;
      const jsdelivr = raw.replace('https://raw.githubusercontent.com/', 'https://cdn.jsdelivr.net/gh/');
      let res, lastError;
      for (const url of [jsdelivr, raw]) {
        try {
          const candidate = await fetch(url, { signal: AbortSignal.timeout(12000) });
          if (!candidate.ok) throw new Error(`HTTP ${candidate.status}`);
          res = candidate;
          break;
        } catch (e) { lastError = e; }
      }
      if (!res) throw lastError || new Error('fetch failed');
      const mime = (res.headers.get('content-type') || '').split(';')[0].toLowerCase();
      if (!mime.startsWith('image/')) throw new Error(`not image: ${mime}`);
      const b = Buffer.from(await res.arrayBuffer());
      if (b.length < 5000 || !validImage(b, mime)) throw new Error('invalid or too small image');
      const hash = crypto.createHash('sha256').update(b).digest('hex');
      const ext = extOf(x.image.originalUrl, mime);
      const base = `deepseek-archive-${String(x.slug || x.id).replace(/[^\w-]/g, '-')}`;
      let name = `${base}${ext}`;
      if (known.has(name.toLowerCase()) || existingNames.has(name.toLowerCase())) name = `${base}-${x.id.slice(-6)}${ext}`;
      const dir = path.join(root, classify(x));
      const dest = path.join(dir, name);
      await fs.mkdir(dir, { recursive: true });
      const temp = `${dest}.download`;
      await fs.writeFile(temp, b, { flag: 'wx' }).catch(async e => { if (e.code === 'EEXIST') await fs.rm(temp); else throw e; });
      await fs.rename(temp, dest);
      existingNames.add(name.toLowerCase());
      downloaded.push({
        file: path.relative(root, dest).replaceAll('\\', '/'),
        id: x.id, title: x.name, creator: x.author?.name || x.attribution?.name || null,
        attribution: x.attribution?.name || null, source: x.source?.url || x.url || null,
        originalUrl: x.image.originalUrl, license: x.license.type,
        licenseUrl: x.license.url || licenseUrl(x.license.type), licenseNote: x.license.note || '', sha256: hash,
      });
      if (downloaded.length % 10 === 0) console.log(`SAVED=${downloaded.length}`);
    } catch (e) { failed.push({ id: x.id, url: x.image.originalUrl, error: String(e.message || e) }); console.log(`SKIP=${x.id} ${String(e.message || e)}`); }
  }
};
await Promise.all(Array.from({ length: 8 }, worker));
const oldFiles = new Set(old.items.map(x => x.file));
old.items.push(...downloaded.filter(x => !oldFiles.has(x.file)));
old.updatedAt = new Date().toISOString();
await fs.writeFile(registerPath, JSON.stringify(old, null, 2) + '\n');
console.log(JSON.stringify({ sourceRecords: records.length, downloaded: downloaded.length, failed: failed.length,
  licenses: records.reduce((o, x) => (o[x.license.type] = (o[x.license.type] || 0) + 1, o), {}),
  byCategory: downloaded.reduce((o, x) => { const c = x.file.split('/')[0]; o[c] = (o[c] || 0) + 1; return o; }, {}), failedSamples: failed.slice(0, 12) }, null, 2));
