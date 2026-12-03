// Frozen first-pass evaluation cases. Do not tune prompts/seeds against their outputs.
export const imageValidationCases = {
  'holdout-wave': {
    title: '教室半身挥手', seed: 31001, character: true, pose: 'wave', framing: 'waist-up',
    request: 'Q版鲸鱼娘，经典女仆装，在教室里半身构图，一只手挥手，另一只手自然放在身侧，闭嘴微笑。',
    scene: 'One chibi whale girl, about 2.5 heads tall, classic navy and warm-white maid outfit, waist-up in a classroom with windows and desks. One hand raised in an open-palm wave, the other arm relaxed at her side. Closed-mouth gentle smile, attentive blue eyes, relaxed brows. Exactly two connected arms and two hands total, no extra limbs. Frame at the waist; legs naturally outside the crop. Single standalone 2D anime illustration.',
    specificChecks: ['oneHandWaving', 'otherArmRelaxed', 'classroomVisible', 'waistUpFraming'],
  },
  'holdout-reading': {
    title: '海边书房全身读书', seed: 31002, character: true, pose: 'reading', framing: 'full-body',
    request: 'Q版鲸鱼娘，经典女仆装，在海边书房里全身构图，双手捧着同一本打开的书读书，闭嘴微笑。',
    scene: 'One chibi whale girl, about 2.5 heads tall, classic navy and warm-white maid outfit, full body in a seaside study with bookshelves and an ocean-view window. Both hands visibly grip the same open book, one on each side, connected to exactly two arms. Looking toward the book, closed-mouth gentle smile. No wave, no extra hands. Two separate legs and shoes, one navy whale tail behind her and separate from her legs. Single standalone 2D anime illustration.',
    specificChecks: ['bothHandsHoldSameBook', 'gazeTowardBook', 'seasideStudyVisible', 'fullBodyWithTwoFeet'],
  },
  'holdout-umbrella': {
    title: '雨天全身撑伞', seed: 31003, character: true, pose: 'umbrella', framing: 'full-body',
    request: 'Q版鲸鱼娘，经典女仆装，在雨天街道上全身构图，一只手握住伞柄撑伞，另一只手自然放在身侧，闭嘴微笑，不挥手。',
    scene: 'One chibi whale girl, about 2.5 heads tall, classic navy and warm-white maid outfit, full body on a rainy street with wet pavement and visible rainfall. One hand visibly grips the umbrella shaft below its canopy; the other arm hangs relaxed, no wave. Closed-mouth gentle smile, attentive blue eyes, relaxed brows. Exactly two connected arms and two hands, two separate legs and shoes, one separate navy whale tail behind her. Single standalone 2D anime illustration.',
    specificChecks: ['handGripsUmbrellaShaft', 'otherArmRelaxedNoWave', 'rainyStreetVisible', 'fullBodyWithTwoFeet'],
  },
  'holdout-standing': {
    title: '月夜海滩半身自然站姿', seed: 31004, character: true, pose: 'standing', framing: 'waist-up',
    request: 'Q版鲸鱼娘，经典女仆装，在月夜海滩上半身构图，自然站姿，双臂自然垂下，闭嘴微笑，不拿物品，不挥手。',
    scene: 'One chibi whale girl, about 2.5 heads tall, classic navy and warm-white maid outfit, waist-up on a moonlit beach with dark blue ocean, sand and moonlit sky. Neutral relaxed standing pose, both arms resting down close to her torso. No held objects, no wave, no spread arms. Closed-mouth gentle smile, attentive blue eyes and relaxed brows. Exactly two connected arms and two hands total. Legs naturally outside the waist-up crop. Single standalone 2D anime illustration.',
    specificChecks: ['bothArmsRelaxedNoWave', 'noHeldObjects', 'moonlitBeachVisible', 'waistUpFraming'],
  },
};

export const commonValidationChecks = [
  'singleChibiWhaleGirl', 'canonicalPaletteAndFinEars', 'classicMaidOutfit',
  'closedMouthSmile', 'eyesAndBrows', 'twoConnectedArmsNoExtraHands',
  'visibleAnatomyAndTail', 'noSheetLayoutOrText',
];
