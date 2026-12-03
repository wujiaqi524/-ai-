import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
import { selectCommunityReference } from '../character-art.mjs';

const root = path.resolve(import.meta.dirname, '../image-engine/references');
const management = path.join(root, '90_管理');
const index = JSON.parse(fs.readFileSync(path.join(management, 'asset-index.json'), 'utf8'));
const categories = { '01_形象': '形象', '02_动作': '动作', '03_表情': '表情', '04_服装': '服装', '05_配饰': '配饰', '06_场景': '场景', '07_画风': '画风', '08_双人互动': '双人互动' };
const escape = value => String(value).replace(/[&<>"']/gu, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const results = [];
for (const asset of index) {
  const bytes = fs.readFileSync(path.join(root, asset.file));
  const { width, height } = await sharp(bytes).metadata();
  await sharp(bytes).raw().toBuffer(); // Decode every pixel, rather than only checking the header.
  if (bytes.length !== asset.bytes) throw Error('Size mismatch: ' + asset.file);
  results.push({ file: asset.file, width, height, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
}
const samples = ['挥手', '比心', '点赞', '奔跑', '跳跃', '托腮', '害羞', '认真', '微笑', '困倦', '害怕', '无奈', '期待', '汉服', '蕾丝裙', '长裙', '蝴蝶结头饰', '金色纹样', '深海', '星空', '雨天窗边', '邮轮甲板', '海边书房', '月夜书房', '读书', '撑伞', '眼镜', '围巾', '海滩', '晴天海滩', '月夜海滩', '森林', '教室'];
const coverage = ['chibi', 'girl'].flatMap(form => samples.map(request => {
  const plan = selectCommunityReference(request, { form });
  const matches = plan.variations.filter(item => item.use !== 'default').map(item => ({ use: item.use, file: item.asset }));
  return { form, request, matches, missing: plan.missingFacets, covered: !!matches.length && !plan.missingFacets.length };
}));
const checkedAt = new Date();
const checkedDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(checkedAt);
fs.writeFileSync(path.join(management, 'asset-audit.json'), JSON.stringify({ checkedDate, checkedAt: checkedAt.toISOString(), count: results.length, decoded: results, coverage }, null, 2));
let html = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>鲸鱼娘参考素材分类</title><style>body{font:16px system-ui;background:#eff5fc;color:#193453;margin:30px}nav{position:sticky;top:0;background:#fff;padding:12px}a{color:#2365a4;margin-right:15px}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:16px}figure{background:#fff;padding:12px;margin:0;border-radius:12px}img{width:100%;height:230px;object-fit:contain}small{display:block;overflow-wrap:anywhere}figcaption{margin-top:8px}</style><h1>鲸鱼娘参考素材分类</h1><p>原始参考素材；不是已生成成品。Q版和少女比例分开标注。每张图保留来源与许可。</p><nav>';
for (const [key, label] of Object.entries(categories)) html += `<a href="#${key}">${label}</a>`;
html += '</nav>';
for (const [key, label] of Object.entries(categories)) {
  const assets = index.filter(a => a.file.split('/')[0] === key);
  html += `<h2 id="${key}">${label}（${assets.length} 张）</h2>`;
  const groups = [...new Set(assets.map(a => a.file.split('/').slice(1, -1).join('/') || '双人互动'))];
  for (const group of groups) {
    html += `<h3>${escape(group)}</h3><div class="grid">`;
    for (const a of assets.filter(a => (a.file.split('/').slice(1, -1).join('/') || '双人互动') === group)) html += `<figure><a href="${escape(a.file)}"><img loading="lazy" src="${escape(a.file)}" alt="${escape(a.title)}"></a><figcaption>${escape(a.title.replace(/成熟/gu, '少女版'))}<small>${escape(a.file.split('/').slice(0, -1).join(' / '))}</small><details><summary>来源与授权</summary><small><a href="${escape(a.licenseUrl)}">原始来源</a> ${escape(a.license)}</small></details></figcaption></figure>`;
    html += '</div>';
  }
}
const reviewReports = fs.readdirSync(management).filter(name => /^出图验收-\d{8}\.md$/u.test(name)).sort().reverse();
if (reviewReports.length) {
  html += '<h2>出图验收</h2><p>测试图单独保存在 work 目录，不计入原始素材，也未进入正式成品库。</p><ul>';
  if (fs.existsSync(path.join(management, '出图对照-20261031.html'))) html += '<li><a href="90_管理/出图对照-20261031.html">最新实验：直接查看三张图的对照与结论</a></li>';
  for (const name of reviewReports) html += `<li><a href="90_管理/${escape(name)}">${escape(name.replace('.md', ''))}</a></li>`;
  for (const name of fs.readdirSync(management).filter(name => /^渲染控制核查-\d{8}\.md$/u.test(name)).sort().reverse()) html += `<li><a href="90_管理/${escape(name)}">${escape(name.replace('.md', ''))}</a></li>`;
  html += '</ul>';
}
html += '<h2>待补齐的参考（按当前选择器检查）</h2><ul>';
for (const item of coverage.filter(item => !item.covered)) html += `<li>${item.form === 'chibi' ? 'Q版' : '少女版'}：${escape(item.request)}</li>`;
html += '</ul></html>';
fs.writeFileSync(path.join(root, '素材分类浏览.html'), html);
const supplements = JSON.parse(fs.readFileSync(path.join(management, 'sources/supplement-assets.json'), 'utf8'));
const layout = JSON.parse(fs.readFileSync(path.join(management, '路径映射.json'), 'utf8'));
const thumbs = await Promise.all(supplements.map(async (item, i) => ({ input: await sharp(path.join(root, layout[item.file])).resize(280, 240, { fit: 'contain', background: '#ffffff' }).png().toBuffer(), left: i % 4 * 280, top: Math.floor(i / 4) * 240 })));
await sharp({ create: { width: 1120, height: Math.ceil(thumbs.length / 4) * 240, channels: 3, background: '#dbe8f5' } }).composite(thumbs).png().toFile(path.join(import.meta.dirname, 'reference-supplements-preview.png'));
console.log(JSON.stringify({ decoded: results.length, supplements: supplements.length, missing: coverage.filter(item => !item.covered).map(({ form, request }) => ({ form, request })) }));
