import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { selectCommunityReference, isCharacterArt, requiresBookGaze, requiresArmsDownPose, missingReferenceMaterials } from './character-art.mjs';

export const IMAGE_CAPABILITIES_VERSION = 'image-capabilities-20261130b';
const root = path.resolve(import.meta.dirname, 'image-engine');
const defaultIndex = path.join(root, 'references/90_管理/community/community-assets.json');
const defaultReviews = path.join(root, 'reference-reviews.json');
const digest = value => createHash('sha256').update(value).digest('hex');
const fileDigests = new Map();
const dimensions = ['identity', 'form', 'outfit', 'pose', 'expression', 'accessory', 'scene', 'style', 'composition', 'gaze'];
const labels = { identity: '角色形象', form: '角色形态', outfit: '服饰', pose: '动作', expression: '表情', accessory: '配饰', scene: '场景', style: '画风', composition: '构图', gaze: '视线' };
export const imageCapabilityCases = Object.freeze([
  { id: 'chibi-smile', label: 'Q版微笑', request: 'Q版鲸鱼娘微笑' },
  { id: 'wave', label: '挥手', request: 'Q版鲸鱼娘挥手微笑' },
  { id: 'arms-down', label: '双臂自然垂下', request: 'Q版鲸鱼娘双臂自然垂下' },
  { id: 'reading-gaze', label: '看书并看向书页', request: 'Q版鲸鱼娘读书，视线看向书页' },
  { id: 'umbrella', label: '撑伞', request: 'Q版鲸鱼娘撑伞' },
  { id: 'hanfu', label: '汉服', request: 'Q版鲸鱼娘穿汉服挥手' },
  { id: 'sports-skirt', label: '运动裙', request: 'Q版鲸鱼娘穿运动裙' },
  { id: 'beach', label: '晴天海滩', request: 'Q版鲸鱼娘在晴天海滩微笑' },
]);

function registry(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data.schemaVersion !== 1 || !Array.isArray(data.assets) || !Array.isArray(data.samples)) throw Error('Invalid reviews');
    return data;
  } catch (error) {
    if (error.code === 'ENOENT') return { schemaVersion: 1, assets: [], samples: [] };
    throw error;
  }
}
function fileRecord(file, referencesRoot, fresh = false) {
  const relative = path.relative(referencesRoot, file).replaceAll('\\', '/');
  const record = { assetId: digest(relative).slice(0, 24), file: relative, exists: false, sha256: null };
  if (relative.startsWith('../') || path.isAbsolute(relative)) return { ...record, reason: 'outside-reference-root' };
  try {
    const real = fs.realpathSync(file), realRoot = fs.realpathSync(referencesRoot);
    const contained = path.relative(realRoot, real);
    if (contained.startsWith('..' + path.sep) || path.isAbsolute(contained)) return { ...record, reason: 'outside-reference-root' };
    const stat = fs.statSync(real);
    if (!stat.isFile()) return { ...record, reason: 'not-file' };
    const stamp = JSON.stringify([stat.size, stat.mtimeMs, stat.ctimeMs, stat.ino]);
    const cached = fileDigests.get(real);
    const sha256 = !fresh && cached?.stamp === stamp ? cached.sha256 : digest(fs.readFileSync(real));
    if (fileDigests.size > 500) fileDigests.clear();
    fileDigests.set(real, { stamp, sha256 });
    return { ...record, exists: true, bytes: stat.size, sha256 };
  } catch { return { ...record, reason: 'file-unavailable' }; }
}
const caseMatches = (id, request) => ({
  'chibi-smile': /微笑/u.test(request), wave: /挥手|招手/u.test(request), 'arms-down': requiresArmsDownPose(request),
  'reading-gaze': requiresBookGaze(request), umbrella: /撑伞|打伞/u.test(request), hanfu: /汉服|古装/u.test(request),
  'sports-skirt': /运动裙|网球裙/u.test(request), beach: /海滩|海边/u.test(request),
})[id] === true;
function reviewFor(record, dimension, reviews, legacy, form, scope = {}) {
  const entry = reviews.assets.findLast(item => item.assetId === record.assetId && item.dimension === dimension
    && (!item.form || item.form === 'shared' || item.form === form)
    && (!item.caseIds || (Array.isArray(item.caseIds) && item.caseIds.some(id => id === scope.caseId || caseMatches(id, scope.request ?? ''))))
    && (dimension !== 'gaze' || (item.kind === 'reading-pages' && requiresBookGaze(scope.request ?? '')))
    && (dimension !== 'composition' || (item.kind === 'full-body' && /全身/u.test(scope.request ?? '')
      || item.kind === 'half-body' && /半身|胸像/u.test(scope.request ?? '') || item.kind === 'back-view' && /背面|背影/u.test(scope.request ?? ''))));
  const approved = entry ?? (dimension === 'outfit' ? legacy?.garmentReview : dimension === 'pose' ? legacy?.poseReview : null);
  if (!record.exists) return 'missing';
  if (!approved) return 'pending';
  if (!/^[a-f0-9]{64}$/u.test(approved.sha256 ?? '') || approved.sha256 !== record.sha256) return 'changed';
  if (!entry && dimension === 'outfit') return 'pending'; // Garment kind is narrower than a complete outfit review.
  if (!entry && dimension === 'pose' && (approved.kind !== 'arms-down' || !requiresArmsDownPose(scope.request ?? ''))) return 'pending';
  if (entry && entry.status !== 'approved') return entry.status === 'rejected' ? 'rejected' : 'pending';
  return approved.reviewedAt && (approved.evidence || approved.note) ? 'reviewed' : 'pending';
}
function load({ indexPath = defaultIndex, reviewsFile = defaultReviews, loadInventory = true, freshDigests = false } = {}) {
  const manifest = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  if (!Array.isArray(manifest.assets) || !manifest.identityAnchors) throw Error('Invalid manifest');
  const referencesRoot = path.resolve(path.dirname(indexPath), '../..');
  const reviews = registry(reviewsFile), byFile = new Map();
  const catalog = new Map(manifest.assets.map(asset => [path.resolve(path.dirname(indexPath), asset.file), asset]));
  let sources = [];
  try { sources = JSON.parse(fs.readFileSync(path.resolve(path.dirname(indexPath), '../asset-index.json'), 'utf8')); } catch {}
  const add = (file, asset = null) => {
    const resolved = path.resolve(file);
    asset ??= catalog.get(resolved);
    const provenance = Array.isArray(sources) ? sources.find(item => path.resolve(referencesRoot, item.file ?? '') === resolved) : null;
    if (!byFile.has(resolved)) byFile.set(resolved, { ...fileRecord(resolved, referencesRoot, freshDigests), title: asset?.title ?? '',
      source: asset?.source ?? '', sourceUrl: provenance?.sourceUrl ?? null, license: provenance?.license ?? null,
      category: asset?.category ?? '', form: asset?.form ?? 'shared', tags: asset?.tags ?? [], legacy: asset });
    return byFile.get(resolved);
  };
  if (loadInventory) for (const asset of manifest.assets) add(path.resolve(path.dirname(indexPath), asset.file), asset);
  return { manifest, reviews, byFile, add, indexPath, referencesRoot };
}
function inspect(request, engine, data, caseId) {
  const base = { request, caseId: caseId ?? null, engineReady: false, referencesPresent: false, materialsReviewed: false,
    sampleVerified: false, canAttempt: false, missing: [], pendingReview: [], references: [], dimensions: {} };
  if (/写实|真人|照片级|photoreal|realistic human|3d render/iu.test(request)) return { ...base, state: 'unsupported-style', missing: ['二维动漫以外的画风'] };
  const character = isCharacterArt(request);
  base.engineReady = (character ? engine.referenceGenerationAvailable : engine.landscapeGenerationAvailable) === true;
  base.route = character ? 'character' : 'landscape';
  if (!character) return { ...base, referencesPresent: true, materialsReviewed: true, canAttempt: base.engineReady,
    state: base.engineReady ? 'unverified' : 'engine-unavailable' };
  const form = /少女版|少女比例|正常比例|girl version|mature proportion/iu.test(request) ? 'girl' : 'chibi';
  if (data.manifest.disabledForms?.includes(form)) return { ...base, form, state: 'disabled-form', missing: ['已停用的角色形态'] };
  if (!Array.isArray(data.manifest.identityAnchors[form])) return { ...base, form, state: 'missing-references', missing: ['角色形态'] };
  let plan;
  try { plan = selectCommunityReference(request, { indexPath: data.indexPath }); }
  catch { return { ...base, form, state: 'missing-references', missing: ['角色或参考文件'] }; }
  const refs = [...plan.identityAnchors.map(file => ({ file, dimension: 'identity' })),
    ...(plan.styleReference ? [{ file: plan.styleReference, dimension: 'style' }] : []),
    ...plan.variations.filter(item => item.use !== 'default').map(item => ({ file: item.file, dimension: item.use }))];
  base.missing = missingReferenceMaterials(request, plan);
  for (const { file, dimension } of refs) {
    const item = data.add(file), review = reviewFor(item, dimension, data.reviews, item.legacy, form, { caseId, request });
    base.references.push({ assetId: item.assetId, dimension, sha256: item.sha256, review });
    if (!item.exists || ['changed', 'rejected'].includes(review)) base.missing.push(labels[dimension]);
    if (review === 'pending') base.pendingReview.push(labels[dimension]);
  }
  for (const dimension of dimensions) {
    const related = base.references.filter(item => item.dimension === dimension);
    const bad = related.find(item => ['missing', 'changed', 'rejected'].includes(item.review));
    base.dimensions[dimension] = { required: !!related.length || base.missing.includes(labels[dimension]),
      state: base.missing.includes(labels[dimension]) ? bad?.review ?? 'missing' : related.length ? related.every(item => item.review === 'reviewed') ? 'reviewed' : 'pending' : 'not-requested' };
  }
  const anchor = data.add(plan.identityAnchors[0]);
  const formReview = reviewFor(anchor, 'form', data.reviews, anchor.legacy, form, { caseId, request });
  base.dimensions.form = { required: true, compatible: plan.form === form, state: formReview };
  if (formReview === 'pending') base.pendingReview.push(labels.form);
  if (['changed', 'rejected'].includes(formReview)) base.missing.push(labels.form);
  base.dimensions.composition = { required: /全身|半身|胸像|背面/u.test(request), state: /全身|半身|胸像|背面/u.test(request) ? 'pending' : 'not-requested' };
  base.dimensions.gaze = { required: requiresBookGaze(request), state: requiresBookGaze(request) ? 'pending' : 'not-requested' };
  for (const dimension of ['composition', 'gaze']) if (base.dimensions[dimension].required) {
    const matching = base.references.filter(item => item.dimension === 'pose' || item.dimension === 'identity');
    const states = matching.map(ref => {
      const item = [...data.byFile.values()].find(value => value.assetId === ref.assetId);
      return reviewFor(item, dimension, data.reviews, item.legacy, form, { caseId, request });
    });
    const invalid = states.find(state => ['changed', 'rejected'].includes(state));
    if (invalid) {
      base.missing.push(labels[dimension]);
      base.dimensions[dimension].state = invalid;
    } else if (states.includes('reviewed')) base.dimensions[dimension].state = 'reviewed';
    else base.pendingReview.push(labels[dimension]);
  }
  base.missing = [...new Set(base.missing)]; base.pendingReview = [...new Set(base.pendingReview)];
  base.referencesPresent = base.missing.length === 0;
  base.materialsReviewed = base.referencesPresent && base.pendingReview.length === 0;
  const referenceDigest = digest(JSON.stringify(base.references.map(ref => [ref.assetId, ref.dimension, ref.sha256]).sort()));
  const sample = data.reviews.samples.findLast(item => item.caseId === caseId && item.requestSha256 === digest(request) && item.referencesSha256 === referenceDigest);
  if (caseId && sample?.passed === true && sample.reviewedAt && sample.evidence && typeof sample.file === 'string') {
    const sampleRoot = path.resolve(data.referencesRoot, '../../..');
    const output = fileRecord(path.resolve(sampleRoot, sample.file), sampleRoot);
    base.sampleVerified = base.materialsReviewed && output.exists && /^[a-f0-9]{64}$/u.test(sample.sha256 ?? '') && output.sha256 === sample.sha256;
  }
  base.canAttempt = base.engineReady && base.referencesPresent;
  return { ...base, form, referenceDigest, state: !base.engineReady ? 'engine-unavailable' : !base.referencesPresent ? 'missing-references'
    : !base.materialsReviewed ? 'needs-review' : !base.sampleVerified ? 'unverified' : 'verified-preset' };
}

export function inspectImageCapability(request, { engine = {}, ...options } = {}) {
  try { return inspect(String(request), engine, load({ ...options, loadInventory: false })); }
  catch { return { state: 'unavailable', canAttempt: false, referencesPresent: false, materialsReviewed: false, sampleVerified: false, missing: ['参考状态暂时读不到'] }; }
}
export function checkReferenceApprovals(plan, options = {}) {
  try {
    const data = load({ ...options, loadInventory: false, freshDigests: true });
    const selected = [...plan.identityAnchors.map(file => ({ file, dimension: 'identity' })),
      ...(plan.styleReference ? [{ file: plan.styleReference, dimension: 'style' }] : []),
      ...plan.variations.filter(item => item.use !== 'default').map(item => ({ file: item.file, dimension: item.use }))];
    const invalid = selected.filter(({ file, dimension }) => {
      const record = data.add(file);
      return !record.exists || ['changed', 'rejected'].includes(reviewFor(record, dimension, data.reviews, record.legacy, plan.form, { request: plan.materialRequestText }));
    }).map(item => labels[item.dimension]);
    for (const dimension of ['form', 'composition', 'gaze']) {
      if (dimension === 'composition' && !/全身|半身|胸像|背面/u.test(plan.materialRequestText)) continue;
      if (dimension === 'gaze' && !requiresBookGaze(plan.materialRequestText)) continue;
      for (const { file } of selected.filter(item => item.dimension === 'identity' || item.dimension === 'pose')) {
        const record = data.add(file);
        if (['changed', 'rejected'].includes(reviewFor(record, dimension, data.reviews, record.legacy, plan.form, { request: plan.materialRequestText }))) invalid.push(labels[dimension]);
      }
    }
    return { state: 'available', invalid: [...new Set(invalid)] };
  } catch { return { state: 'unavailable', invalid: ['参考审阅记录'] }; }
}
export function buildImageCapabilities({ engine = {}, now = Date.now(), ...options } = {}) {
  try {
    const data = load(options);
    const cases = imageCapabilityCases.map(item => ({ id: item.id, label: item.label, ...inspect(item.request, engine, data, item.id) }));
    const inventory = [...data.byFile.values()].map(({ legacy, ...item }) => ({ ...item,
      legacyGarmentReview: legacy?.garmentReview ? { kind: legacy.garmentReview.kind,
        state: legacy.garmentReview.sha256 === item.sha256 ? 'matched-kind-only' : 'changed' } : null,
      reviews: Object.fromEntries(dimensions.map(dimension => [dimension, reviewFor(item, dimension, data.reviews, legacy, item.form)])) }));
    const catalog = Object.fromEntries(['outfit', 'pose', 'expression', 'scene', 'accessory'].map(dimension => {
      const prefix = { outfit: 'outfits', pose: 'poses', expression: 'expressions', scene: 'scenes', accessory: 'accessories' }[dimension];
      return [dimension, [...new Set(inventory.filter(item => item.exists && item.category.startsWith(prefix)
        && !(data.manifest.disabledForms ?? []).includes(item.form)).map(item => item.title).filter(Boolean))]];
    }));
    return { version: IMAGE_CAPABILITIES_VERSION, state: 'available', checkedAt: now,
      engine: { character: engine.referenceGenerationAvailable === true, landscape: engine.landscapeGenerationAvailable === true },
      disabledForms: data.manifest.disabledForms ?? [], inventory, catalog,
      styles: (data.manifest.renderStyles?.options ?? []).map(({ id, label }) => ({ id, label })), cases, sampleScope: 'exact-preset-only' };
  } catch { return { version: IMAGE_CAPABILITIES_VERSION, state: 'unavailable', checkedAt: now, inventory: [], cases: [] }; }
}
export function createImageCapabilitiesReader({ build = buildImageCapabilities, now = Date.now, ttlMs = 5000 } = {}) {
  let cached, key;
  const stamp = file => { try { const stat = fs.statSync(file); return [stat.size, stat.mtimeMs, stat.ctimeMs]; } catch { return null; } };
  return ({ engine = {} } = {}) => {
    const nextKey = JSON.stringify([engine.referenceGenerationAvailable === true, engine.landscapeGenerationAvailable === true,
      stamp(defaultIndex), stamp(defaultReviews)]);
    if (!cached || nextKey !== key || now() - cached.checkedAt >= ttlMs) {
      cached = build({ engine, now: now() }); key = nextKey;
    }
    return structuredClone(cached);
  };
}
export const readImageCapabilities = createImageCapabilitiesReader();

export function isImageCapabilityQuestion(value) {
  const text = String(value ?? '');
  if (/给我|帮我|请你|现在.{0,6}(?:画|生成)|画(?:一|个|张|幅)|发(?:一|张)|来一张|再画/u.test(text)) return false;
  return /能画什么|会画什么|支持哪些(?:动作|服装|服饰|场景|图片|图|画风|风格|形态|表情|配饰|构图|视线)|能画哪些|有哪些(?:动作|服装|服饰|场景|参考|画风|表情|配饰)|素材(?:够|齐|覆盖)|参考(?:齐|够)|(?:能|会|支持|可以).{0,20}(?:画|绘|生图|生成).{0,25}(?:吗|么|不|？|\?)|(?:看书|撑伞|挥手|运动裙|双臂垂下).{0,8}(?:能画|支持)(?:吗|？|\?)/u.test(text);
}
export function imageCapabilitiesContext(facts) {
  if (!facts) return '';
  return '【当前图片能力事实】' + JSON.stringify({ state: facts.state, engine: facts.engine, disabledForms: facts.disabledForms,
    candidateCatalog: facts.catalog, styleOptions: facts.styles,
    cases: facts.cases?.map(({ id, label, state, canAttempt, materialsReviewed, sampleVerified, missing }) => ({ id, label, state, canAttempt, materialsReviewed, sampleVerified, missing })) })
    + '\n引擎可运行、候选存在、参考已审阅、固定样图通过是不同事实。未审阅不能说素材已齐备，未验证不能说任意画面都能做好；样图仅适用于该固定组合。普通能力查询不发图、不取消任务，不说马上补齐。图库中已有图片与新绘图能力不同。';
}
export function imageCapabilityReply(facts, text = '') {
  if (facts?.state !== 'available') return '现在暂时查不到绘图能力，我先不乱答应。图库图片还可以另说。';
  if (/少女版|少女比例|正常比例/u.test(text)) return '绘图角色现在只保留Q版，少女版形象已停用。绘图形象和少女音色是两回事。';
  if (/写实|真人|照片级|3D/iu.test(text)) return '现在走二维动漫插画，写实真人或3D效果暂时不支持。';
  if (/风景|海景|背景图|静物/u.test(text) && !/Q版|鲸鱼娘|小鲸鱼|人物|角色/u.test(text)) return facts.engine.landscape
    ? '二维风景和静物这条通道可以尝试，具体成图仍要通过检查，不能保证任意画面都画好。' : '风景和静物的新图通道暂时没就绪；已有图库是另一回事。';
  const patterns = [['arms-down', /垂下|下垂|自然站姿/u], ['reading-gaze', /读书|看书|书页/u], ['umbrella', /撑伞|打伞/u],
    ['sports-skirt', /运动裙|网球裙/u], ['hanfu', /汉服|古装/u], ['beach', /海滩|海边/u], ['wave', /挥手|招手/u], ['chibi-smile', /微笑/u]];
  const selected = patterns.filter(([, pattern]) => pattern.test(text)).map(([id]) => facts.cases.find(item => item.id === id)).filter(Boolean);
  if (selected.length) return selected.slice(0, 3).map(item => !item.engineReady ? `${item.label}这条绘图通道暂时没就绪。`
    : !item.referencesPresent ? `${item.label}还缺合格的${item.missing.join('、')}参考，暂时不能答应画好。`
      : !item.materialsReviewed ? `${item.label}有候选参考，但还没完成审阅，效果暂时不能保证。`
        : !item.sampleVerified ? `${item.label}的参考已审阅，成图效果还没验证。` : `${item.label}的固定组合有通过的样图，换动作或衣服还要重新核对。`).join('');
  if (/画风|风格/u.test(text) && facts.styles?.length) return `目前登记了${facts.styles.slice(0, 7).map(item => item.label).join('、')}等画风选项，具体效果还没全部验证。`;
  const dimension = /服装|服饰/u.test(text) ? 'outfit' : /配饰/u.test(text) ? 'accessory' : /表情/u.test(text) ? 'expression'
    : /场景/u.test(text) ? 'scene' : /动作/u.test(text) ? 'pose' : null;
  if (dimension && facts.catalog?.[dimension]?.length) return `现有候选包括${facts.catalog[dimension].slice(0, 5).join('、')}。这些还没完成全部审阅和成图验证，不能保证任意组合。`;
  if (!facts.engine.character && !facts.engine.landscape) return '新图引擎暂时没就绪，图库选图和新绘图是分开的。';
  const candidates = facts.cases.filter(item => item.canAttempt).slice(0, 4).map(item => item.label);
  const gaps = facts.cases.filter(item => !item.referencesPresent).slice(0, 3).map(item => item.label);
  return candidates.length ? `目前有${candidates.join('、')}等候选参考。${gaps.length ? gaps.join('、') + '还有参考缺口。' : ''}这些还没全部验证过，不保证任意画面都能画好。`
    : '目前这些常用画面还没有能确认齐备的参考组合，先不随便答应；已有图库可以另选。';
}
