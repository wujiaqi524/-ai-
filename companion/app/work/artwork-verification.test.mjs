import test from 'node:test';
import assert from 'node:assert/strict';
import { selectCommunityReference, verifyArtwork, verifyGarment, requiresBookGaze, artworkValidationFailures, artworkGarmentRequirement, artworkMouthRequirement, verifyClosedMouth, buildArtPrompt } from '../character-art.mjs';

globalThis.fetch = () => { throw Error('No network in artwork verification tests'); };
const plan = selectCommunityReference('Q版鲸鱼娘，穿经典女仆装，站在阳光森林溪流边挥手，温柔微笑。');
const actualFixture = plan.identityAnchors[0];
const passing = {
  anime: true, noRealPeople: true, singleCharacter: true, characterMatch: true,
  blueHair: true, whaleFeatures: true, paletteMatch: true, formMatch: true, styleMatch: true,
  maidOutfit: true, sideHeadFins: true, curvedAhoge: true, noHorn: true, legsOk: true, tailSeparate: true,
  sceneMatch: true, poseMatch: true, handsOk: true, anatomyOk: true, limbCountOk: true,
  expressionMouthMatch: true, expressionEyesMatch: true, expressionBrowsMatch: true,
  ...Object.fromEntries(plan.variations.map(item => [`${item.use}ReferenceMatch`, true])),
};

test('only an explicitly requested wave gets positive waving-hand construction text', () => {
  const plain = buildArtPrompt('Both arms hang down.', '', true, { request: 'Q版双臂自然垂下，闭嘴微笑' });
  assert.doesNotMatch(plain, /waving hand faces outward/u);
  assert.match(plain, /one tiny closed curved lip line/u);
  const waved = buildArtPrompt('One hand waves.', '', true, { request: 'Q版挥手微笑' });
  assert.match(waved, /explicitly requested waving hand faces outward/u);
  assert.match(plain, /MANDATORY CLOSED MOUTH/u);
  assert.match(plain, /dark mouth cavity/u);
});

test('closed-mouth intent comes from the current request, without borrowing old conversation requirements', () => {
  assert.equal(artworkMouthRequirement('闭嘴微笑'), 'closed');
  assert.equal(artworkMouthRequirement('不要张嘴'), 'closed');
  assert.equal(artworkMouthRequirement('不要闭嘴，张嘴笑'), null);
  assert.equal(artworkMouthRequirement(JSON.stringify({ request: '挥手', recentConversation: '闭嘴微笑' })), null);
});

test('independent mouth observations reject open, uncertain and incomplete results', async () => {
  for (const response of [{ mouthState: 'open', mouthEvidence: 'visible mouth interior' },
    { mouthState: 'uncertain', mouthEvidence: 'not clear' }, { mouthState: 'closed', mouthEvidence: '' }, { passed: true }]) {
    const audit = await verifyClosedMouth(actualFixture, { model: async messages => JSON.stringify(messages[0].content[0].text.includes('【嘴部面部定位】')
      ? { singleCharacter: true, faceVisible: true, confidence: 0.96, face: { left: 0.3, top: 0.3, width: 0.4, height: 0.25 } } : response) });
    assert.equal(audit.match, false);
  }
});

test('a broad visual pass cannot override the separate mouth observation or another failed check', async () => {
  for (const [mouthState, paletteMatch] of [['open', true], ['closed', false]]) {
    let calls = 0;
    const result = await verifyArtwork(actualFixture, { referencePlan: plan, scene: 'One chibi whale girl waving.', mouthRequirement: 'closed',
      model: async messages => {
        calls++;
        if (messages[0].content[0].text.includes('【嘴部面部定位】')) return JSON.stringify({ singleCharacter: true, faceVisible: true, confidence: 0.96, face: { left: 0.3, top: 0.3, width: 0.4, height: 0.25 } });
        return JSON.stringify(calls === 1 ? { ...passing, paletteMatch } : { mouthState, mouthEvidence: 'Synthetic visible evidence' });
      } });
    assert.equal(calls, 3); assert.equal(result.passed, false);
    assert.ok(result.failedChecks.includes(mouthState === 'open' ? 'expressionMouthMatch' : 'paletteMatch'));
  }
});

test('uncertain, out-of-bounds and oversized face locations cannot authorize a mouth pass', async () => {
  const valid = { singleCharacter: true, faceVisible: true, confidence: 0.96, face: { left: 0.3, top: 0.3, width: 0.4, height: 0.25 } };
  for (const location of [{ ...valid, confidence: 0.7 }, { ...valid, singleCharacter: false },
    { ...valid, face: { left: 0.9, top: 0.3, width: 0.4, height: 0.25 } },
    { ...valid, face: { left: 0, top: 0, width: 1, height: 1 } }, {}]) {
    let calls = 0;
    const audit = await verifyClosedMouth(actualFixture, { model: async () => { calls++; return JSON.stringify(location); } });
    assert.equal(calls, 1); assert.equal(audit.match, false); assert.equal(audit.mouthState, 'uncertain');
  }
});

test('mouth closeup uses different pixels from the full scene and shares the timeout and cancellation signal', async () => {
  let calls = 0, originalInput;
  const controller = new AbortController(), timeouts = [];
  const audit = await verifyClosedMouth(actualFixture, { signal: controller.signal, timeout: 5000, model: async (messages, options) => {
    assert.equal(options.signal, controller.signal); timeouts.push(options.timeout);
    const image = messages[0].content.find(item => item.type === 'image_url').image_url.url;
    if (++calls === 1) {
      originalInput = image;
      return JSON.stringify({ singleCharacter: true, faceVisible: true, confidence: 0.97, face: { left: 0.3, top: 0.3, width: 0.4, height: 0.25 } });
    }
    assert.notEqual(image, originalInput);
    return JSON.stringify({ mouthState: 'closed', mouthEvidence: 'One thin closed lip line' });
  } });
  assert.equal(calls, 2); assert.equal(audit.match, true); assert.equal(audit.method, 'located-face-closeup');
  assert.ok(audit.sourceSha256 && audit.closeupSha256 && audit.crop);
  assert.ok(timeouts[1] <= timeouts[0] && timeouts[0] <= 5000);
  controller.abort();
  await assert.rejects(verifyClosedMouth(actualFixture, { signal: controller.signal, model: async () => { throw Error('must not call'); } }), { name: 'AbortError' });
});

test('specific garment constraints preserve explicit original requirements and avoid generic outfit assumptions', () => {
  assert.deepEqual(artworkGarmentRequirement('Athletic top and sports skirt.', '换成运动服'), { kind: 'skirt', length: null });
  assert.deepEqual(artworkGarmentRequirement('Athletic top and sports skirt.', '运动短裤'), { kind: 'shorts', length: null });
  assert.deepEqual(artworkGarmentRequirement('A long flowing dress reaching the ankles.', '换成长裙'), { kind: 'dress', length: 'ankle' });
  for (const [scene, request] of [['Sportswear.', '运动服'], ['Long dress.', '长裙'], ['No sports skirt, wearing sportswear.', '运动服'], ['Classic maid outfit.', ''], ['Background lake.', '']]) {
    assert.equal(artworkGarmentRequirement(scene, request), null);
  }
});

test('garment gate rejects missing, uncertain or contradictory observations despite overall outfit approval', () => {
  const garmentRequirement = { kind: 'skirt', length: null };
  const good = { ...passing, outfitMatch: true, garmentMatch: true, garmentKind: 'skirt', garmentLength: 'above_knee', garmentEvidence: 'One continuous hem, no divided trouser legs.' };
  assert.deepEqual(artworkValidationFailures(good, true, { garmentRequirement }), []);
  for (const patch of [{ garmentMatch: undefined }, { garmentMatch: null }, { garmentMatch: 'true' }, { garmentKind: 'shorts' }, { garmentKind: 'uncertain' }, { garmentEvidence: '' }, { garmentEvidence: null }]) {
    assert.deepEqual(artworkValidationFailures({ ...good, ...patch }, true, { garmentRequirement }), ['garmentMatch']);
  }
  assert.deepEqual(artworkValidationFailures({ ...good, garmentKind: 'dress' }, true, { garmentRequirement: { kind: 'dress', length: 'ankle' } }), ['garmentMatch']);
  assert.deepEqual(artworkValidationFailures({ ...good, garmentKind: 'dress', garmentLength: 'ankle' }, true, { garmentRequirement: { kind: 'dress', length: 'ankle' } }), []);
  assert.deepEqual(artworkValidationFailures(passing, true), []);
});

test('full artwork verification requires garment evidence while retaining existing checks', async () => {
  let calls = 0;
  const result = await verifyArtwork(actualFixture, {
    scene: 'One whale girl wearing an athletic top and sports skirt.', referencePlan: plan, requestedOutfit: '运动服', maidRequired: false,
    model: async (messages, options) => {
      calls++;
      assert.ok(options.timeout > 0 && options.timeout <= 45000);
      if (calls === 1) return JSON.stringify({ ...passing, outfitMatch: true });
      assert.ok(messages[0].content.includes('garmentEvidence'));
      assert.equal(messages[1].content.filter(item => item.type === 'image_url').length, 1);
      return JSON.stringify({ ...passing, outfitMatch: true, garmentMatch: true, garmentKind: 'shorts', garmentLength: 'above_knee', hemY: 0.7, kneeY: 0.8, ankleY: 0.9, garmentEvidence: 'Two short trouser legs are visible.' });
    },
  });
  assert.equal(result.passed, false);
  assert.deepEqual(result.failedChecks, ['garmentMatch']);
  assert.equal(result.failureSummary, '服装形制与长度');
  assert.equal(calls, 2);
});

test('independent garment approval cannot overwrite failed identity/action checks', async () => {
  let calls = 0;
  const result = await verifyArtwork(actualFixture, {
    scene: 'One whale girl in a sports skirt.', referencePlan: plan, requestedOutfit: '运动裙', maidRequired: false,
    model: async () => JSON.stringify(++calls === 1
      ? { ...passing, outfitMatch: true, poseMatch: false }
      : { garmentMatch: true, garmentKind: 'skirt', garmentLength: 'above_knee', hemY: 0.7, kneeY: 0.8, ankleY: 0.9, garmentEvidence: 'Visible continuous skirt hem.', poseMatch: true, paletteMatch: true, passed: true }),
  });
  assert.deepEqual(result.failedChecks, ['poseMatch']);
  assert.equal(result.garmentAudit.garmentMatch, true);
});

test('cancellation after general inspection prevents the independent garment request', async () => {
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(verifyArtwork(actualFixture, {
    scene: 'Sports skirt.', referencePlan: plan, requestedOutfit: '运动裙', signal: controller.signal,
    model: async () => { calls++; controller.abort(); return JSON.stringify({ ...passing, outfitMatch: true }); },
  }), { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('garment image preparation cannot extend an exhausted shared verification budget', async () => {
  let calls = 0;
  await assert.rejects(verifyGarment(actualFixture, {
    requirement: { kind: 'skirt', length: null }, deadline: Date.now() - 1,
    model: async () => { calls++; return '{}'; },
  }), /time budget exhausted/u);
  assert.equal(calls, 0);
});

test('garment inspection rejects metadata-only and malformed responses without inventing observations or retrying', async () => {
  const complete = { garmentKind: 'skirt', garmentLength: 'above_knee', hemY: 0.7, kneeY: 0.8, ankleY: 0.9, garmentEvidence: 'A continuous hem above the knee.', garmentMatch: true };
  for (const payload of [{ type: 'json_object' }, null, [], { ...complete, ankleY: undefined }, { ...complete, hemY: '0.7' }, { ...complete, hemY: 2 }, { ...complete, garmentKind: 'SKIRT' }, { ...complete, garmentMatch: 'true' }]) {
    let calls = 0;
    const result = await verifyGarment(actualFixture, { requirement: { kind: 'skirt', length: null }, model: async () => { calls++; return JSON.stringify(payload); } });
    assert.equal(calls, 1);
    assert.equal(result.responseValid, false);
    assert.equal(result.garmentMatch, false);
    assert.ok(result.responseIssues.length > 0);
  }
});

test('a complete uncertain observation remains uncertain rather than being repaired into approval', async () => {
  const result = await verifyGarment(actualFixture, { requirement: { kind: 'skirt', length: null }, model: async () => JSON.stringify({
    garmentKind: 'uncertain', garmentLength: 'uncertain', hemY: null, kneeY: null, ankleY: null, garmentEvidence: 'The lower body is outside the image.', garmentMatch: null,
  }) });
  assert.equal(result.responseValid, true);
  assert.equal(result.garmentMatch, null);
  assert.deepEqual(artworkValidationFailures({ ...passing, ...result }, true, { garmentRequirement: { kind: 'skirt', length: null } }), ['garmentMatch']);
});

test('complete visible garment observations retain their values and expose validation status', async () => {
  const payload = { garmentKind: 'skirt', garmentLength: 'above_knee', hemY: 0.7, kneeY: 0.8, ankleY: 0.9, garmentEvidence: 'A continuous skirt hem above the knee.', garmentMatch: true };
  const result = await verifyGarment(actualFixture, { requirement: { kind: 'skirt', length: null }, model: async () => JSON.stringify(payload) });
  assert.equal(result.responseValid, true);
  assert.equal(result.reportedMatch, true);
  assert.equal(result.garmentMatch, true);
  assert.deepEqual(result.responseIssues, []);
  for (const key of Object.keys(payload)) assert.equal(result[key], payload[key]);
});

test('character scene verification keeps character and action requirements without scenery-only instructions', async () => {
  let inspected = false;
  const result = await verifyArtwork(actualFixture, {
    scene: 'One chibi whale girl waving beside a forest stream.', referencePlan: plan, maidRequired: true,
    model: async messages => {
      const instruction = messages[0].content[0].text;
      assert.ok(instruction.includes('singleCharacter'));
      assert.ok(instruction.includes('poseMatch'));
      assert.ok(instruction.includes('expressionMouthMatch'));
      assert.ok(instruction.includes('One chibi whale girl waving beside a forest stream.'));
      assert.ok(!instruction.includes('不要求画出角色'));
      assert.ok(!instruction.includes('只判断实际风景/物体'));
      inspected = true;
      return JSON.stringify(passing);
    },
  });
  assert.equal(inspected, true);
  assert.equal(result.passed, true);
});

test('correct identity and background cannot override a failed requested action', async () => {
  const result = await verifyArtwork(actualFixture, {
    scene: 'One hand waves while the other arm hangs relaxed.', referencePlan: plan, maidRequired: true,
    model: async () => JSON.stringify({ ...passing, poseMatch: false, poseReferenceMatch: false, passed: true, reason: 'Both hands remain at waist level.' }),
  });
  assert.equal(result.passed, false);
  assert.deepEqual(result.failedChecks, ['poseMatch', 'poseReferenceMatch']);
  assert.equal(result.failureSummary, '指定动作、动作参考');
});

test('scenery verification still requires the requested environment without requiring a character', async () => {
  const result = await verifyArtwork(actualFixture, {
    character: false, scene: 'Forest stream in sunlight.',
    referencePlan: { identityAnchors: [], variations: [], styleReference: null },
    model: async messages => {
      const instruction = messages[0].content[0].text;
      assert.ok(instruction.includes('不要求画出角色'));
      assert.ok(instruction.includes('Forest stream in sunlight.'));
      assert.equal(messages[0].content.filter(item => item.type === 'image_url').length, 1);
      return JSON.stringify({ illustrationStyle: true, noRealPeople: true, sceneMatch: false });
    },
  });
  assert.equal(result.passed, false);
  assert.deepEqual(result.failedChecks, ['sceneMatch']);
});

test('local repairs require mouth correctness and natural boundaries in addition to every existing artwork check', async () => {
  for (const details of [{}, { localEditMatch: true, localEditBoundaryOk: false }, { localEditMatch: true, localEditBoundaryOk: true }]) {
    const result = await verifyArtwork(actualFixture, {
      scene: 'Whale girl waving beside a stream.', referencePlan: plan, maidRequired: true,
      localEdit: { sourceFile: actualFixture, rect: { left: 216, top: 220, width: 48, height: 36 } },
      model: async messages => {
        assert.ok(messages[0].content[0].text.includes('localEditBoundaryOk'));
        assert.ok(messages[0].content.some(item => item.text?.includes('修复前原图')));
        return JSON.stringify({ ...passing, ...details, passed: true });
      },
    });
    assert.equal(result.passed, details.localEditMatch === true && details.localEditBoundaryOk === true);
  }
});

test('page fixation activates for reading or explicit page gaze, not book props, rooms or excluded reading', () => {
  for (const text of ['双手捧书读书', '看书，闭嘴微笑', '目光朝向书页', '看向书本', 'reading an open book', 'gaze is directed toward the book', '不要闭眼，读书', '不要看镜头，认真读书']) {
    assert.equal(requiresBookGaze(text), true, text);
  }
  for (const text of ['拿着一本书看镜头', '阅读环境里的站姿', '看书房背景', 'reading room', 'holding a book', '不要看书，举着书看镜头', 'not reading a book', '闭眼读书', 'reading a book with eyes closed', '读书时抬头看镜头']) {
    assert.equal(requiresBookGaze(text), false, text);
  }
});

test('gaze cannot pass on missing, uncertain, malformed or contradictory fields', () => {
  const good = { ...passing, gazeMatch: true, gazeTarget: 'pages', gazeEyes: 'open', gazeEvidence: 'Visible irises point down to the page center.' };
  assert.deepEqual(artworkValidationFailures(good, true, { gazeRequired: true }), []);
  for (const patch of [
    { gazeMatch: undefined }, { gazeMatch: false }, { gazeMatch: null }, { gazeMatch: 'true' },
    { gazeTarget: undefined }, { gazeTarget: 'viewer' }, { gazeTarget: 'uncertain' },
    { gazeEyes: 'closed' }, { gazeEyes: undefined }, { gazeEvidence: '' }, { gazeEvidence: null },
  ]) assert.deepEqual(artworkValidationFailures({ ...good, ...patch, passed: true }, true, { gazeRequired: true }), ['gazeMatch']);
  assert.ok(artworkValidationFailures({ ...good, handsOk: false }, true, { requireScene: true, gazeRequired: true }).includes('handsOk'));
  assert.ok(!artworkValidationFailures(passing, true).includes('gazeMatch'));
  assert.ok(!artworkValidationFailures({ illustrationStyle: true, noRealPeople: true }, false, { gazeRequired: true }).includes('gazeMatch'));
});

test('full verification requests page evidence and rejects uncertain gaze despite otherwise passing picture', async () => {
  for (const gazeMatch of [undefined, false, null, true]) {
    const result = await verifyArtwork(actualFixture, {
      scene: 'One whale girl reading an open book.', referencePlan: plan, maidRequired: true,
      model: async messages => {
        assert.match(messages[0].content[0].text, /gazeTarget/);
        assert.match(messages[0].content[0].text, /半眯眼本身不代表/);
        return JSON.stringify({ ...passing, gazeMatch, gazeTarget: gazeMatch === true ? 'pages' : 'uncertain', gazeEyes: 'half_closed', gazeEvidence: 'Observed iris direction relative to pages.', passed: true, failedChecks: [] });
      },
    });
    assert.equal(result.passed, gazeMatch === true);
    assert.equal(result.gazeRequired, true);
    assert.deepEqual(result.failedChecks, gazeMatch === true ? [] : ['gazeMatch']);
    if (gazeMatch !== true) assert.equal(result.failureSummary, '看书视线');
  }
});

test('explicit original-request requirement survives scene rewrite, while non-reading scenes stay unaffected', async () => {
  const result = await verifyArtwork(actualFixture, {
    scene: 'Whale girl holding a book.', gazeRequired: true, referencePlan: plan,
    model: async () => JSON.stringify(passing),
  });
  assert.deepEqual(result.failedChecks, ['gazeMatch']);
  const unrelated = await verifyArtwork(actualFixture, { scene: 'Whale girl holding a book.', referencePlan: plan,
    model: async messages => {
      assert.ok(!messages[0].content[0].text.includes('额外检查看书视线'));
      return JSON.stringify(passing);
    },
  });
  assert.equal(unrelated.gazeRequired, false);
  assert.equal(unrelated.passed, true);
});
