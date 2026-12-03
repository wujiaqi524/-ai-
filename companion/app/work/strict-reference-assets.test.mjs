import assert from 'node:assert/strict';
import { selectCommunityReference, verifyArtwork, checkArtworkVerdict, artworkValidationFailures, summarizeArtworkFailures } from '../character-art.mjs';
import { generateLocalImage, imageGenerationProgress } from '../image-engine.mjs';

globalThis.fetch = () => { throw Error('Offline checks must not contact any service'); };
const full = selectCommunityReference('Q版，汉服，深海里挥手，害羞，蝴蝶结头饰');
assert.deepEqual(new Set(full.variations.map(v => v.use)), new Set(['scene', 'outfit', 'pose', 'expression', 'accessory']));
assert.deepEqual(full.missingFacets, []);
const mixed = selectCommunityReference('戴贝雷帽配饰，蝴蝶结');
assert.ok(mixed.missingFacets.includes('accessory'), 'a bow must not conceal a missing hat');
assert.throws(() => selectCommunityReference('少女版点赞'), /已按用户要求移除/, 'removed forms must not borrow chibi references');
assert.ok(!selectCommunityReference('不要戴蝴蝶结，不要挥手，微笑').variations.some(v => ['accessory', 'pose'].includes(v.use)));
for (const form of ['chibi']) {
  assert.ok(selectCommunityReference('晴天海滩', { form }).variations.find(v => v.use === 'scene')?.asset.includes('OGA-beach'));
  assert.ok(selectCommunityReference('月夜海滩', { form }).variations.find(v => v.use === 'scene')?.asset.includes('BP-moonlit-beach'));
  assert.ok(selectCommunityReference('森林', { form }).variations.find(v => v.use === 'scene')?.asset.includes('BP-forest-stream'));
  assert.deepEqual(selectCommunityReference('森林', { form }).missingFacets, []);
}
assert.ok(selectCommunityReference('海滩').variations.find(v => v.use === 'scene')?.asset.includes('OGA-beach'), 'generic beach must use beach scenery rather than a cruise deck');
assert.throws(() => selectCommunityReference('少女版读书'), /已按用户要求移除/);
assert.ok(selectCommunityReference('Q版读书').variations.find(v => v.use === 'pose')?.asset.includes('HY-reading'));
assert.ok(selectCommunityReference('Q版撑伞').variations.find(v => v.use === 'pose')?.asset.includes('RZ-umbrella'));
assert.throws(() => selectCommunityReference('少女版撑伞'), /已按用户要求移除/);
assert.ok(selectCommunityReference('Q版喝茶').variations.find(v => v.use === 'pose')?.asset.includes('HY-tea'));
for (const form of ['chibi']) {
  const props = selectCommunityReference('戴眼镜，围围巾', { form });
  assert.deepEqual(props.missingFacets, []);
  assert.equal(props.variations.filter(v => v.use === 'accessory').length, 2, 'both explicitly requested accessories must be retained');
}
assert.ok(selectCommunityReference('邮轮甲板').variations.find(v => v.use === 'scene')?.asset.includes('TG-issue-68'));
assert.ok(selectCommunityReference('蕾丝裙').variations.find(v => v.use === 'outfit')?.asset.includes('TG-issue-66-03'));
for (const request of ['Q版认真', 'Q版害羞', 'Q版微笑']) {
  const plan = selectCommunityReference(request);
  assert.deepEqual(plan.missingFacets, [], request);
  assert.ok(plan.variations.some(v => v.use === 'expression'), request);
  assert.equal(plan.form, 'chibi');
}
for (const request of ['Q版害怕', 'Q版无奈', 'Q版期待']) {
  const plan = selectCommunityReference(request);
  assert.ok(plan.missingFacets.includes('expression'), request);
  assert.ok(!plan.variations.some(v => v.use === 'expression'), 'missing expressions must not borrow girl references or a default smile');
}
assert.deepEqual(selectCommunityReference('海边书房').missingFacets, []);
assert.ok(selectCommunityReference('海边书房').variations.find(v => v.use === 'scene')?.asset.includes('seaside-study'));
assert.ok(selectCommunityReference('月夜书房').variations.find(v => v.use === 'scene')?.asset.includes('moonlit-reading-study'));
assert.ok(selectCommunityReference('教室').variations.find(v => v.use === 'scene')?.asset.includes('SE-classroom'));
assert.ok(!selectCommunityReference('Q版星星眼').variations.some(v => v.use === 'scene'), 'starry eyes must not request a starry-sky background');
const readingInClassroom = selectCommunityReference('Q版在教室读书');
assert.ok(readingInClassroom.variations.some(v => v.use === 'scene'));
assert.ok(readingInClassroom.variations.find(v => v.use === 'pose')?.asset.includes('HY-reading'), 'reading needs its own pose reference alongside the classroom scene');
assert.ok(!readingInClassroom.variations.filter(v => v.use === 'pose').some(v => /classroom|study/.test(v.asset)), 'classroom or reading study must not substitute for a reading action');

const base = { noRealPeople: true, anime: true, singleCharacter: true, characterMatch: true, blueHair: true, whaleFeatures: true, paletteMatch: true, formMatch: true, styleMatch: true, maidOutfit: true, sideHeadFins: true, curvedAhoge: true, noHorn: true, legsOk: true, tailSeparate: true };
const expressionDetails = { expressionMouthMatch: true, expressionEyesMatch: true, expressionBrowsMatch: true };
assert.deepEqual(artworkValidationFailures(base, true), []);
for (const field of Object.keys(base)) {
  assert.deepEqual(artworkValidationFailures({ ...base, [field]: false }, true), [field], `${field}: preserve every existing character gate`);
}
assert.deepEqual(artworkValidationFailures({ ...base, maidOutfit: false }, true, { maidRequired: false }), []);
assert.deepEqual(artworkValidationFailures(base, true, { outfitRequired: true }), ['outfitMatch']);
assert.deepEqual(artworkValidationFailures({ noRealPeople: true, illustrationStyle: true }, false), []);
assert.deepEqual(artworkValidationFailures({ noRealPeople: true, anime: true }, false), []);
assert.deepEqual(artworkValidationFailures({ noRealPeople: true }, false), ['illustrationStyle']);
const scenePass = { ...base, sceneMatch: true, poseMatch: true, handsOk: true, anatomyOk: true, limbCountOk: true };
for (const field of ['sceneMatch', 'poseMatch', 'handsOk', 'anatomyOk', 'limbCountOk']) {
  assert.deepEqual(artworkValidationFailures({ ...scenePass, [field]: false }, true, { requireScene: true }), [field]);
}
assert.equal(summarizeArtworkFailures(['expressionMouthMatch', 'poseReferenceMatch', 'expressionMouthMatch', 'E:/private/file.png', '__proto__']), '嘴型、动作参考');
for (const facet of ['scene', 'outfit', 'pose', 'expression', 'accessory']) {
  assert.equal(checkArtworkVerdict(base, true, { referenceFacets: [facet] }), false);
  assert.equal(checkArtworkVerdict({ ...base, ...expressionDetails, [`${facet}ReferenceMatch`]: true }, true, { referenceFacets: [facet] }), true);
}
assert.equal(checkArtworkVerdict({ ...base, expressionReferenceMatch: true }, true, { referenceFacets: ['expression'] }), false, 'broad expression similarity without detail checks cannot pass');
for (const field of Object.keys(expressionDetails)) {
  assert.equal(checkArtworkVerdict({ ...base, ...expressionDetails, expressionReferenceMatch: true, [field]: false }, true, { referenceFacets: ['expression'] }), false, `${field} mismatch must block approval`);
  assert.equal(checkArtworkVerdict({ ...base, ...expressionDetails, expressionReferenceMatch: true, [field]: undefined }, true, { referenceFacets: ['expression'] }), false, `${field} omission must block approval`);
}
let images = 0;
const verdict = await verifyArtwork(full.identityAnchors[0], { referencePlan: full, requestedOutfit: '汉服', model: async messages => {
  const content = messages[0].content;
  images = content.filter(c => c.type === 'image_url').length;
  assert.ok(content.some(c => c.type === 'text' && c.text.includes('分类参考用途 accessory')));
  assert.ok(content.some(c => c.type === 'text' && c.text.includes('expressionMouthMatch')));
  return JSON.stringify({ ...base, ...expressionDetails, outfitMatch: true, ...Object.fromEntries(full.variations.map(v => [`${v.use}ReferenceMatch`, true])) });
} });
assert.equal(images, full.identityAnchors.length + full.variations.length + 1, 'every selected material must reach visual verification');
assert.equal(verdict.passed, true);
assert.deepEqual(verdict.failedChecks, []);
const mismatchVerdict = await verifyArtwork(full.identityAnchors[0], { referencePlan: full, requestedOutfit: '汉服', model: async () => JSON.stringify({ ...base, ...expressionDetails, outfitMatch: true, ...Object.fromEntries(full.variations.map(v => [`${v.use}ReferenceMatch`, true])), expressionMouthMatch: false, passed: true, failedChecks: [], failureSummary: 'untrusted model summary' }) });
assert.equal(mismatchVerdict.passed, false);
assert.deepEqual(mismatchVerdict.failedChecks, ['expressionMouthMatch']);
assert.equal(mismatchVerdict.failureSummary, '嘴型');
let modelCalls = 0;
await assert.rejects(() => generateLocalImage('Q版戴贝雷帽配饰，蝴蝶结', { character: true, requestId: 'offline-missing-reference', recipient: 'offline-test', model: async () => { modelCalls++; throw Error('Must stop before prompt/rendering'); } }), /Missing matching reference materials/);
assert.equal(modelCalls, 0);
assert.equal(imageGenerationProgress('offline-missing-reference', 'offline-test').stage, 'failed');
assert.ok(imageGenerationProgress('offline-missing-reference', 'offline-test').missingMaterials.includes('配饰'));
for (const request of ['Q版认真', 'Q版害羞', 'Q版鲸鱼娘']) {
  let promptReached = false;
  await assert.rejects(() => generateLocalImage(request, { character: true, requestId: `expression-hints-${request}`, recipient: 'offline-test', model: async messages => {
    const input = JSON.parse(messages[1].content);
    const expressions = input.referenceHints.filter(item => item.use === 'expression');
    assert.equal(expressions.length, 1, `${request}: never add default smile beside a selected expression`);
    if (request !== 'Q版鲸鱼娘') assert.ok(expressions[0].cues.includes(request.slice(2)), request);
    else assert.ok(expressions[0].cues.includes('微笑'), 'an unspecified expression still gets the default smile');
    promptReached = true;
    throw Error('stop-after-reference-hints');
  } }), /stop-after-reference-hints/);
  assert.ok(promptReached);
}
console.log('PASS: five reference facets, missing-material isolation, form separation, exclusions, and visual verification gates (offline).');
