import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = path.resolve(import.meta.dirname, '../../..');
const refs = path.join(root, 'companion/app/image-engine/references');
const index = path.join(refs, '90_管理/community/community-assets.json');
const output = path.join(root, '生图测试/20261101');
const manifest = JSON.parse(fs.readFileSync(index, 'utf8'));
const girlAssets = manifest.assets.filter(a => a.form === 'girl');
const candidates = new Set(girlAssets.filter(a => !a.category.startsWith('identity/')).map(a => path.resolve(path.dirname(index), a.file)));
function visit(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) visit(file);
    else if (file.split(path.sep).includes('少女版')) candidates.add(file);
  }
}
visit(refs);
const removed = [...candidates].filter(file => fs.existsSync(file)).map(file => {
  const relative = path.relative(refs, file);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('Reference path escapes directory');
  return { file, relative, sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') };
});
manifest.disabledForms = [...new Set([...(manifest.disabledForms ?? []), 'girl'])];
delete manifest.identityAnchors.girl;
manifest.assets = manifest.assets.filter(a => a.form !== 'girl');
for (const style of manifest.renderStyles.options) if (style.files) delete style.files.girl;
// Keep a receipt before deleting the explicitly rejected reference files.
if (removed.length) fs.writeFileSync(path.join(output, '少女形象素材移除记录.json'), JSON.stringify({
  date: '2026-11-01', reason: '用户不喜欢这套少女形象，明确要求删除素材。',
  removed: removed.map(({ relative, sha256 }) => ({ file: relative, sha256 })),
  unregistered: girlAssets.map(a => a.file), preserved: '历史测试图、共用色卡与头发配色、Q版及非少女版服装参考'
}, null, 2));
fs.writeFileSync(index, JSON.stringify(manifest, null, 2));
for (const { file } of removed) fs.unlinkSync(file);
const feedbackFile = path.join(output, '用户验收.json');
const feedback = JSON.parse(fs.readFileSync(feedbackFile, 'utf8'));
for (const name of ['reading', 'run-happy', 'jump-happy', 'girl-longdress-frightened', 'girl-exasperated']) {
  feedback[name].colorApproval = 'rejected';
  feedback[name].issue = feedback[name].issue.replace(' 用户认可原图配色，修复时保留配色。', '').replace('仅颜色可参考。', '颜色也不合格，不作配色参考。');
  if (!feedback[name].issue.includes('用户明确指出颜色不对')) feedback[name].issue += ' 用户明确指出颜色不对，需要修正。';
}
if (!feedback['jealous-accessories'].issue.includes('袜子')) feedback['jealous-accessories'].issue += ' 用户补充：改进图袜子消失、鞋子改变；须恢复原袜子和鞋款。';
feedback['girl-exasperated'].appearanceApproval = 'rejected';
if (!feedback['girl-exasperated'].issue.includes('形象本身')) feedback['girl-exasperated'].issue += ' 用户不喜欢少女形象本身，已移除该套形象素材；颜色也不合格，不作配色参考。';
fs.writeFileSync(feedbackFile, JSON.stringify(feedback, null, 2));
console.log(JSON.stringify({deletedFiles: removed.length, unregisteredAssets: girlAssets.length, disabledForms: manifest.disabledForms}));
