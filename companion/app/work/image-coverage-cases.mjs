// Coverage baseline: new cases, no reference/prompt experiments or seed retries.
export const imageCoverageCases = {};
const styles = [
  ['classic-canon', '经典官设', 'Classic canonical anime rendering.'],
  ['soft-painted', '柔和手绘', 'Soft painted anime illustration with visible soft brush shading.'],
  ['glossy-anime', '清透动漫', 'Glossy anime rendering with delicate gradients and luminous highlights.'],
  ['clean-cel', '清爽赛璐璐', 'Clean crisp linework and clearly separated flat cel-shaded colors.'],
  ['ink-sketch', '精细线稿', 'Fine ink sketch lines and restrained light canonical color fills.'],
  ['retro-print', '复古印刷', 'Retro printed texture with visible fine grain, without typography or panels.'],
  ['cinematic-light', '电影感光影', 'Cinematic environmental light, soft rim light and layered atmosphere.'],
];
for (const [i, [id, label, styleScene]] of styles.entries()) {
  imageCoverageCases['style-' + id] = { title: 'Q版·' + label, seed: 41001 + i, character: true,
    coverage: ['style', id, 'chibi', 'full-body', 'beach'],
    request: `Q版鲸鱼娘，经典女仆装，晴天海滩，全身站姿，双臂自然垂下，闭嘴微笑，${label}画风。`,
    scene: `One chibi whale girl, about 2.5 heads tall, full body on a sunny sandy beach with ocean and sky filling the background. Classic navy and warm-white maid outfit. Both arms hang relaxed at her sides, no wave, no objects. Closed-mouth gentle smile, open blue eyes. Exactly two connected arms and two hands, two separate legs and shoes, one navy whale tail behind her and separate from her legs. Single illustration. ${styleScene}`,
  };
}
const outfits = [
  ['hanfu', '汉服', 'a pale warm-white crossed-collar hanfu ruqun with flowing sleeves and a tied sash'],
  ['office', '职业装', 'a recognizable business jacket, blouse and matching skirt'],
  ['sport', '运动服', 'recognizable sportswear with an athletic top and sports skirt'],
  ['lace', '蕾丝裙', 'a lace dress with recognizable lace trim'],
  ['long-dress', '长裙', 'a long flowing dress reaching the ankles'],
];
for (const [i, [id, label, description]] of outfits.entries()) {
  imageCoverageCases['outfit-' + id] = { title: 'Q版换装·' + label, seed: 41101 + i, character: true,
    coverage: ['outfit', id, 'chibi', 'full-body'],
    request: `Q版鲸鱼娘，换成${label}，在晴天海滩全身站姿，双臂自然垂下，闭嘴微笑。`,
    scene: `One chibi whale girl, about 2.5 heads tall, full body on a sunny beach. She wears ${description}, replacing the entire maid uniform, apron and maid headband. Preserve blue hair, blue eyes, side fin ears and a separate navy whale tail. Both arms rest down, two hands, two separate legs and shoes. Closed-mouth gentle smile, no wave. Single 2D anime illustration.`,
  };
}
for (const [id, title, seed, request, scene] of [
  ['landscape', '纯风景·森林湖泊', 41201, '画一张森林湖泊风景背景图，二维动漫插画。', 'A peaceful forest lake, evergreen trees, distant hills and warm sunlight reflected on the water. 2D anime background painting. No people, characters or animals.'],
  ['still-life', '静物·水果与花瓶', 41202, '画一张静物：苹果、梨和花瓶，二维动漫插画。', 'A 2D anime still-life illustration of one red apple, one yellow pear and a ceramic vase with flowers on a wooden table. Clear object shapes, warm window light. No people or characters.'],
]) imageCoverageCases['noncharacter-' + id] = { title, seed, request, scene, character: false, coverage: ['non-character', id] };
