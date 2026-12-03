import fs from 'node:fs';
import path from 'node:path';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
const full = process.argv.includes('--full');
const output = path.resolve('E:/NimuQDock-dsh/companion/app/work/' + (full ? 'gallery-full' : 'gallery-pilot'));
const read = name => JSON.parse(fs.readFileSync(path.join(output, name), 'utf8'));
const summary = read('summary.json'), manifest = read('sample.json');
const descriptions = read(fs.existsSync(path.join(output, 'reviewed-descriptions.json')) ? 'reviewed-descriptions.json' : 'descriptions.json');
const escape = text => String(text).replace(/[&<>"']/gu, value => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[value]));
const tiles = [], cards = [];
for (const [index, sample] of manifest.samples.entries()) {
  const record = descriptions[sample.sha256];
  if (!record) continue;
  const thumbnail = await sharp(sample.file, { page: 0, pages: 1 }).rotate().flatten({ background: '#ffffff' })
    .resize(250, 220, { fit: 'contain', background: '#ffffff' }).png().toBuffer();
  const label = Buffer.from(`<svg width="250" height="30"><rect width="250" height="30" fill="#edf1f5"/><text x="12" y="21" font-size="18" fill="#111">${index + 1}</text></svg>`);
  const tile = await sharp({ create: { width: 250, height: 250, channels: 3, background: '#ffffff' } }).composite([{ input: thumbnail, top: 30, left: 0 }, { input: label, top: 0, left: 0 }]).png().toBuffer();
  tiles.push({ input: tile, left: (index % 4) * 250, top: Math.floor((index % 20) / 4) * 250 });
  const image = path.relative(output, sample.file).split(path.sep).map(encodeURIComponent).join('/');
  cards.push(`<article><h2>${index + 1}. ${escape(sample.category)}</h2><img src="${image}" loading="lazy"><p>${escape(record.description)}</p><dl>${[['表情',record.expression],['动作',record.actions],['场景',record.scene],['服装',record.clothing],['适用聊天情境（推断）',record.chatUses],['不确定之处',record.uncertainties]].map(([label,tags])=>`<dt>${label}</dt><dd>${escape(tags.join('、') || '未标注')}</dd>`).join('')}</dl><small>${escape(sample.relativePath)}</small></article>`);
}
for (let start = 0; start < tiles.length; start += 20) {
  const page = tiles.slice(start, start + 20);
  await sharp({ create: { width: 1000, height: Math.ceil(page.length / 4) * 250, channels: 3, background: '#ffffff' } }).composite(page).png().toFile(path.join(output, full ? `contact-sheet-${1 + start / 20}.png` : 'contact-sheet.png'));
}
fs.writeFileSync(path.join(output, 'review.html'), `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>图库识别报告</title><style>body{font:16px/1.6 system-ui,sans-serif;background:#f5f7fa;color:#18212b;margin:24px}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:18px}article{background:white;padding:18px;border-radius:12px}h2{font-size:17px}img{width:100%;height:260px;object-fit:contain}dl{display:grid;grid-template-columns:100px 1fr;font-size:14px}dt{color:#657080}dd{margin:0}small{overflow-wrap:anywhere;color:#657080}header{max-width:1000px}</style><header><h1>图库识别报告</h1><p>覆盖 ${summary.categories.length} 类，共 ${summary.completed} 张。原文件未修改，未向 QQ 发送。适用聊天情境是模型建议，画面描述仍需人工核对。</p><p>实际接口用量：输入 ${summary.promptTokens}，输出 ${summary.completionTokens}，合计 ${summary.totalTokens} token；${summary.apiCalls} 次调用，失败 ${summary.failures}。</p></header><main>${cards.join('')}</main></html>`, 'utf8');
console.log(JSON.stringify({ report: path.join(output, 'review.html'), contactSheet: path.join(output, 'contact-sheet.png') }));
if (!full) for (const [index, sample] of manifest.samples.entries()) console.log(JSON.stringify({ sample: index + 1, category: sample.category, description: descriptions[sample.sha256]?.description, chatUses: descriptions[sample.sha256]?.chatUses }));
