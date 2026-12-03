import fs from 'node:fs/promises';
import path from 'node:path';

const root = 'E:/NimuQDock-dsh/companion/portrait';
const source = 'https://raw.githubusercontent.com/EDMOK/blue-fish-archive/main/';
const mirrors = [
  'https://cdn.jsdelivr.net/gh/EDMOK/blue-fish-archive@main/',
  source,
];
const deletedByUser = new Set([
  'deepseek-chuanzhanjia.png',
  'deepseek-wanju-maid.png',
  'deepseek-bao-jing-shui-jiao.png',
  'deepseek-duzuo-fadai.png',
]);
const excludedAlt = /内衣|色情|裸露|电击|绑.{0,3}椅|性暗示|成人|血腥/u;
const extensionPattern = /\.(?:png|jpe?g|webp)$/iu;
const categories = [
  '01-头像表情与Q版', '02-日常互动', '03-居家与睡眠', '04-美食与饮品',
  '05-工作与学习', '06-户外旅行与海边', '07-服装与战斗设定', '08-节日与庆祝',
];

function categoryFor(item) {
  const text = `${item.filename} ${item.alt ?? ''}`;
  if (/烟花|礼花|庆祝|生日|圣诞|新年|春节|节日/u.test(text)) return categories[7];
  if (/女仆装|服装|衣服|裙|旗袍|和服|泳装|战甲|盔甲|机械|机甲|武器|刀|剑|枪|战斗|制服|发型|换装/u.test(text)) return categories[6];
  if (/白饭|米饭|吃|喝|饭|碗|西瓜|水果|鸡腿|蛋糕|奶茶|饮料|美食|厨房|电饭煲|零食|菜/u.test(text)) return categories[3];
  if (/睡|床|被窝|被子|枕头|补觉|睡衣|卧室|窗边|沙发|休息|赖床|抱枕/u.test(text)) return categories[2];
  if (/旅行|出游|背包|海边|沙滩|公园|草地|街头|户外|星空|宇宙|飞奔|出门|行李/u.test(text)) return categories[5];
  if (/电脑|笔记本|文件|程序|写代码|工作|工具|模型|测试|harness|浏览器|服务器|学习|黑板|知识库|token|CPU|算力/u.test(text)) return categories[4];
  if (/挥手|摸头|拥抱|比心|比耶|点赞|打招呼|互动|手机|聊天|坐|站|挥|抱|举手|鞠躬|敬礼/u.test(text)) return categories[1];
  return categories[0];
}

function looksLikeImage(bytes, ext) {
  if (bytes.length < 8000) return false;
  if (ext === '.png') return bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (ext === '.jpg' || ext === '.jpeg') return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9;
  if (ext === '.webp') return bytes.length > 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  return false;
}

async function getBuffer(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);
  try {
    const response = await fetch(url, { signal: controller.signal, redirect: 'follow' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  } finally {
    clearTimeout(timeout);
  }
}

const manifestResponse = await fetch(source + 'stickers/manifest.json', { signal: AbortSignal.timeout(30000) });
if (!manifestResponse.ok) throw new Error(`Manifest HTTP ${manifestResponse.status}`);
const manifest = await manifestResponse.json();
const existing = new Set();
async function scan(directory) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) await scan(file);
    else existing.add(entry.name);
  }
}
await scan(root);

const selected = manifest.filter((item) => {
  if (!/^deepseek-/iu.test(item.filename) || !extensionPattern.test(item.filename)) return false;
  if (existing.has(item.filename) || deletedByUser.has(item.filename) || excludedAlt.test(item.alt ?? '')) return false;
  return item.original === `media/${item.filename}` && path.basename(item.filename) === item.filename;
});
const counts = Object.fromEntries(categories.map((name) => [name, 0]));
const failed = [];
let completed = 0;
let cursor = 0;

async function download(item) {
  const filename = item.filename;
  const ext = path.extname(filename).toLowerCase();
  const destinationDirectory = path.join(root, categoryFor(item));
  const destination = path.join(destinationDirectory, filename);
  const temporary = `${destination}.download`;
  await fs.mkdir(destinationDirectory, { recursive: true });
  if (existing.has(filename)) return;
  let bytes = null;
  let lastError = 'download failed';
  for (let attempt = 0; attempt < 2 && !bytes; attempt++) {
    for (const base of mirrors) {
      try {
        const rel = item.original.split('/').map(encodeURIComponent).join('/');
        const result = await getBuffer(base + rel);
        if (!looksLikeImage(result, ext)) throw new Error('invalid image bytes or incomplete image');
        bytes = result;
        break;
      } catch (error) {
        lastError = String(error?.message ?? error).slice(0, 120);
      }
    }
  }
  if (!bytes) {
    failed.push({ filename, error: lastError });
    return;
  }
  try {
    await fs.writeFile(temporary, bytes, { flag: 'wx' });
    await fs.rename(temporary, destination);
    existing.add(filename);
    counts[path.basename(destinationDirectory)]++;
  } catch (error) {
    failed.push({ filename, error: String(error?.message ?? error).slice(0, 120) });
    await fs.rm(temporary, { force: true }).catch(() => {});
  }
}

async function worker() {
  while (true) {
    const index = cursor++;
    if (index >= selected.length) return;
    await download(selected[index]);
    completed++;
    if (completed % 20 === 0 || completed === selected.length) {
      console.log(`PROGRESS=${completed}/${selected.length} SAVED=${completed - failed.length} FAILED=${failed.length}`);
    }
  }
}

console.log(`SELECTED=${selected.length}`);
await Promise.all(Array.from({ length: 8 }, worker));
console.log(`DOWNLOADED=${selected.length - failed.length}`);
console.log(`FAILED=${JSON.stringify(failed)}`);
console.log(`BY_CATEGORY=${JSON.stringify(counts)}`);
