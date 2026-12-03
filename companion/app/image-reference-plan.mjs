import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import sharp from '../dsh-app/node_modules/sharp/dist/index.mjs';

export const REFERENCE_PLAN_VERSION = 'reference-roles-20261201a';
const referencesRoot = path.resolve(import.meta.dirname, 'image-engine/references');
const defaultCropFile = path.resolve(import.meta.dirname, 'image-engine/reference-crops.json');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = (code, message) => { throw Object.assign(Error(message), { code }); };
const roleText = {
  identity: 'face identity only; copy blue eyes, hair crown, side fins and curved ahoge; not expression, clothing, body proportion or pose',
  pose: 'arm, hand and body pose only; ignore this character face, hair color, clothing and background',
  expression: 'facial expression only; exactly match mouth openness, eyes and brows; ignore hair color, clothing and body pose',
  scene: 'environment and lighting only; fill the background; ignore any person, pose or outfit',
  outfit: 'requested garment design and colors only; replace the maid outfit; ignore face, hair, pose, labels and sheet layout',
  accessory: 'explicitly requested accessories only; ignore unrequested items, face, clothing and body pose',
  style: 'rendering style only; ignore subject, pose, clothing, colors and sheet layout',
};

export function createReferenceInputPlan(profile, { outfitRequested = false, maximum = 5,
  cropFile = defaultCropFile, root = referencesRoot } = {}) {
  if (!Number.isInteger(maximum) || maximum < 1 || maximum > 5) throw RangeError('Reference maximum must be between one and five');
  const registry = JSON.parse(fs.readFileSync(cropFile, 'utf8'));
  if (registry.schemaVersion !== 1 || !Array.isArray(registry.crops)) fail('reference_review_invalid', 'Invalid face crop registry');
  const entries = [], omitted = [];
  const hasPose = profile.variations.some(item => item.use === 'pose');
  const requestedCount = 1 + profile.variations.filter(item => ['pose', 'expression', 'outfit', 'scene', 'accessory'].includes(item.use)
    && (item.use !== 'outfit' || outfitRequested)).length + Number(!!profile.styleReference && profile.style.id !== 'classic-canon');
  if (requestedCount > maximum) fail('reference_limit_exceeded', 'Requested facets exceed the reference limit; no requested facet was discarded');
  const replacementOutfit = outfitRequested && profile.variations.some(item => item.use === 'outfit' && !item.tags.some(tag => /女仆|maid/iu.test(tag)));
  const add = (file, facet, tags = []) => {
    const relative = path.relative(root, file).replaceAll('\\', '/');
    const source = fs.readFileSync(file), sha256 = hash(source);
    const cropUse = replacementOutfit && ['identity', 'expression', 'pose'].includes(facet) ? facet + '-outfit' : facet;
    const spec = registry.crops.find(item => item.source === relative && item.use === cropUse);
    if (spec && (spec.sha256 !== sha256 || !spec.reviewedAt || !spec.evidence)) fail('reference_review_invalid', 'Face crop source changed or review missing');
    if ((facet === 'identity' && !spec) || (facet === 'expression' && (hasPose || replacementOutfit) && !spec) || (facet === 'pose' && replacementOutfit && !spec)) {
      fail('reference_role_conflict', 'A face-only reference is not reviewed for the requested pose combination');
    }
    const sceneCue = tags.includes('深海') ? '; deep-blue underwater environment, water-surface light rays and bubbles across the full background'
      : tags.includes('星空') ? '; dark starry sky filling the background'
      : tags.includes('雨天') ? '; wet street/window lighting and rain across the background'
      : tags.includes('办公场景') ? '; indoor desk and room lighting across the background' : '';
    const garmentCue = facet === 'outfit' && tags.some(tag => /汉服|古风/u.test(tag))
      ? '; pale warm-white crossed collar, wide sleeves, tied waist sash, long pleated ruqun and restrained blue-gray trim; ignore all people and all panels except garment construction' : '';
    entries.push({ sourceFile: path.resolve(file), sourceSha256: sha256, facet, role: roleText[facet] + (facet === 'scene' ? sceneCue : garmentCue), crop: spec?.crop ?? null,
      cropEvidence: spec?.evidence ?? null, cropUse: spec?.use ?? null,
      isolation: spec ? ['identity', 'expression'].includes(facet) ? 'reviewed-face-region' : 'reviewed-facet-region' : 'role-guidance-only' });
  };
  add(profile.identityAnchors[0], 'identity');
  for (const file of profile.identityAnchors.slice(1)) omitted.push({ file, sourceSha256: hash(fs.readFileSync(file)),
    reason: 'Palette sheets show swatches and labels rather than spatial hair-color coverage; retain for strict verification, use canonical appearance text and the identity portrait for generation' });
  const facetOrder = replacementOutfit ? ['outfit', 'pose', 'expression', 'scene', 'accessory'] : ['pose', 'expression', 'outfit', 'scene', 'accessory'];
  for (const facet of facetOrder) {
    for (const item of profile.variations.filter(item => item.use === facet)) {
      if (facet === 'outfit' && !outfitRequested) { omitted.push({ file: item.file, reason: 'No requested outfit change' }); continue; }
      add(item.file, facet, item.tags);
    }
  }
  if (profile.styleReference && profile.style.id !== 'classic-canon') add(profile.styleReference, 'style');
  if (entries.length > maximum) fail('reference_limit_exceeded', 'Requested facets exceed the reference limit; no requested facet was discarded');
  return { version: REFERENCE_PLAN_VERSION, maximum, form: profile.form, entries, omitted };
}

export function assertReferenceInputsCurrent(plan, prepared = []) {
  for (const entry of plan.entries) {
    if (hash(fs.readFileSync(entry.sourceFile)) !== entry.sourceSha256) fail('reference_review_invalid', 'Reference source changed after planning');
  }
  for (const entry of plan.omitted) if (entry.sourceSha256 && hash(fs.readFileSync(entry.file)) !== entry.sourceSha256) {
    fail('reference_review_invalid', 'Verification color source changed after planning');
  }
  for (const entry of prepared) {
    if (hash(fs.readFileSync(entry.file)) !== entry.sha256) fail('reference_review_invalid', 'Prepared reference changed before rendering');
  }
}

export async function prepareReferenceInputs(plan, { directory, signal } = {}) {
  if (!directory) throw Error('Prepared reference directory required');
  assertReferenceInputsCurrent(plan);
  const prepared = [];
  for (const entry of plan.entries) {
    signal?.throwIfAborted();
    if (!entry.crop) { prepared.push({ ...entry, file: entry.sourceFile, sha256: entry.sourceSha256 }); continue; }
    const bytes = fs.readFileSync(entry.sourceFile);
    if (hash(bytes) !== entry.sourceSha256) fail('reference_review_invalid', 'Reference bytes changed during crop preparation');
    const cropped = await sharp(bytes).extract(entry.crop).png().toBuffer();
    const sha256 = hash(cropped), file = path.join(directory, sha256 + '.png');
    fs.mkdirSync(directory, { recursive: true });
    try { fs.writeFileSync(file, cropped, { flag: 'wx' }); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (hash(fs.readFileSync(file)) !== sha256) fail('reference_review_invalid', 'Prepared reference cache does not match the source crop');
    }
    prepared.push({ ...entry, file, sha256 });
  }
  assertReferenceInputsCurrent(plan, prepared);
  return prepared;
}
