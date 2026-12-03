export const imageAcceptanceCases = {
  'neutral-standing-dev': {
    title: '开发对照·自然垂臂站姿', character: true, developmentOnly: true,
    request: 'Q版鲸鱼娘，经典女仆装，在晴天海滩全身站姿，双臂自然垂下，闭嘴微笑。',
    scene: 'One chibi whale girl, about 2.5 heads tall, full body on a sunny beach. Classic navy and warm-white maid outfit, blue eyes, canonical blue hair gradient and one separate navy whale tail. Both upper arms rest close to her torso, elbows gently relaxed, hands down separately beside her hips. No wave, no spread arms, no held object. Closed-mouth gentle smile, open eyes. Exactly two arms and hands, two separate legs and shoes. Single 2D anime illustration.',
  },
  'neutral-soft-dev': {
    title: '开发交叉·垂臂与柔和手绘', character: true, developmentOnly: true,
    request: 'Q版鲸鱼娘，经典女仆装，晴天海滩全身站姿，双臂自然垂下，闭嘴微笑，柔和手绘画风。',
    scene: 'One chibi whale girl, about 2.5 heads tall, full body on a sunny beach. Classic navy and warm-white maid outfit. Both arms hang relaxed at her sides, hands separately near her hips, no wave, no held objects. Closed-mouth smile and open blue eyes. Exactly two arms, two hands, two separate legs and shoes, one separate navy whale tail. Soft painted anime illustration with visible soft brush shading and gentle diffuse shadows.',
  },
  'neutral-sport-dev': {
    title: '开发交叉·垂臂与运动服', character: true, developmentOnly: true,
    request: 'Q版鲸鱼娘，换成运动服，在晴天海滩全身站姿，双臂自然垂下，闭嘴微笑。',
    scene: 'One chibi whale girl, about 2.5 heads tall, full body on a sunny beach. Recognizable sportswear with an athletic top and sports skirt, replacing the entire maid uniform, apron and maid headband. Preserve canonical blue hair, blue eyes, side fin ears and one separate navy whale tail. Both arms hang relaxed at her sides, hands separately near her hips, no wave, no held objects. Closed-mouth smile, open eyes, two separate legs and shoes. Single 2D anime illustration.',
  },
  'neutral-sport-skirt-dev': {
    title: '独立开发样本·明确运动裙', character: true, developmentOnly: true,
    request: 'Q版鲸鱼娘，换成运动服：运动背心与运动裙，不穿短裤。晴天海滩全身站姿，双臂自然垂下，闭嘴微笑。',
    scene: 'One chibi whale girl, about 2.5 heads tall, full body on a sunny beach. An athletic top and a recognizable sports skirt with one continuous hem, not shorts or trousers. Replace the entire maid uniform, apron and headband. Preserve canonical blue hair, blue eyes, side fin ears and one separate navy whale tail. Both arms hang relaxed at her sides, hands separately near her hips. Closed-mouth smile, open eyes, two separate legs and shoes. Single 2D anime illustration.',
  },
  'neutral-sport-shorts-dev': {
    title: '形制匹配开发复测·运动短裤', character: true, developmentOnly: true,
    request: 'Q版鲸鱼娘，运动短裤配运动上衣，晴天海滩全身站姿，双臂自然垂下，闭嘴微笑。',
    scene: 'One chibi whale girl in sports shorts and an athletic top, full body on a sunny beach. Both arms relaxed down at her sides, closed-mouth smile, open blue eyes. Preserve canonical blue hair, side fin ears, two separate legs and shoes and one separate navy whale tail. No skirt, maid uniform, wave or held object. Single 2D anime illustration.',
  },
  forest: {
    title: '森林溪流边挥手',
    request: 'Q版鲸鱼娘，穿经典女仆装，站在阳光森林溪流边挥手，温柔微笑。',
    scene: 'One chibi whale girl, about 2.5 heads tall, in the classic navy and warm-white maid outfit, standing on a bank beside a forest stream. Tall evergreen trees and warm sunbeams fill the background. She gently smiles with a closed mouth, following the expression reference. One hand waves with an open palm following the pose reference; the other arm hangs relaxed. Exactly two hands, two separate legs and two shoes, and one separate navy whale tail behind her. Single standalone 2D anime illustration.',
  },
  seaside: {
    title: '海边自然站姿',
    request: 'Q版鲸鱼娘，穿经典女仆装，站在海边沙滩，双手自然放在身体两侧，温柔微笑。',
    scene: 'One chibi whale girl, about 2.5 heads tall, in the classic navy and warm-white maid outfit, standing naturally on a sunny sandy beach. Blue ocean, gentle waves and a clear sky fill the background. A gentle closed-mouth smile. Both arms hang relaxed at her sides, with two separate visible hands, no wave and no object held. Exactly two arms, two separate legs and two shoes, one separate navy whale tail behind her. Full-body single standalone 2D anime illustration.',
  },
  reading: {
    title: '室内双手捧书',
    request: 'Q版鲸鱼娘，穿经典女仆装，在书房里双手捧着书读书，温柔微笑。',
    scene: 'One chibi whale girl, about 2.5 heads tall, in the classic navy and warm-white maid outfit, reading an open book in a cozy room with a window and bookshelves. Both hands visibly hold the same open book, one hand on each side, connected continuously to her two arms. Her gaze is directed toward the book, with a gentle closed-mouth smile. No waving or extra hands. Exactly two arms, two hands total, two separate legs and two shoes, one separate navy whale tail behind her. Single standalone 2D anime illustration.',
  },
};

// Combine independent features so the gallery covers every generation category
// without attempting every possible combination of assets.
const extraCases = [
  ['school-wink', '少女版·校服·眨眼·赛璐璐', '少女版鲸鱼娘，穿学生制服，在教室里半身构图，眨眼，清爽赛璐璐画风。', 'One normal-proportion whale girl in a recognizable school uniform, waist-up in a classroom. Wink one eye, keep the other open. Clean cel shading.', ['少女版', '半身', '校服', '眨眼', '教室', 'clean-cel']],
  ['hanfu-shy', '少女版·汉服·害羞·柔和手绘', '少女版鲸鱼娘，穿汉服，在宫殿里害羞脸红，柔和手绘画风。', 'One normal-proportion whale girl wearing a pale warm-white crossed-collar hanfu ruqun, wide sleeves, tied sash and blue-gray trim, in a palace. Shy expression with blush. Soft painted illustration. No maid apron or maid headdress.', ['少女版', '汉服', '害羞', '宫殿', 'soft-painted']],
  ['office-angry', '少女版·职业装·生气·清透动漫', '少女版鲸鱼娘，换成职业套装，在办公室电脑桌旁双手叉腰，生气，清透动漫画风。', 'One normal-proportion whale girl wearing a business jacket, blouse and matching skirt beside an office computer desk. Both hands on hips, visibly annoyed with lowered brows. Glossy anime finish. No maid outfit.', ['少女版', '职业装', '叉腰', '生气', '办公', 'glossy-anime']],
  ['umbrella-surprise', 'Q版·撑伞·惊讶·电影光影', 'Q版鲸鱼娘，经典女仆装，在雨天撑伞，惊讶表情，电影感光影。', 'One chibi whale girl in her classic maid outfit, outdoors in rain. One hand grips an umbrella shaft beneath the canopy and the other arm rests down; exactly two hands, no wave. Surprised wide eyes and small open mouth. Cinematic environmental lighting.', ['Q版', '撑伞', '惊讶', '雨天', 'cinematic-light']],
  ['prayer-tears', 'Q版·合十·感动哭·线稿', 'Q版鲸鱼娘，经典女仆装，在星空下双手合十，感动哭，细线稿画风。', 'One chibi whale girl under a starry sky, classic maid outfit. Both hands together in prayer at chest height; exactly two hands. Moved to tears with visible tear drops, gentle brows. Fine ink linework with light canonical color fills.', ['Q版', '合十', '感动哭', '星空', 'ink-sketch']],
  ['dance-proud', '少女版·休闲装·跳舞·复古印刷', '少女版鲸鱼娘，穿休闲装，在邮轮甲板上跳舞，得意自豪表情，复古印刷画风。', 'One normal-proportion whale girl in casual cardigan and skirt, dancing on a cruise deck at sunset. Proud self-confident expression. Two arms and two legs only; one whale tail behind her. Retro printed illustration texture without text or poster panels.', ['少女版', '休闲装', '跳舞', '得意', '邮轮', 'retro-print']],
  ['run-happy', 'Q版·运动服·奔跑·开心', 'Q版鲸鱼娘，穿运动服，在晴天海滩奔跑，开心大笑。', 'One chibi whale girl in recognizable sportswear, running along a sunny sandy beach. Open-mouth happy laugh, bright eyes. Two natural running arms and two legs, separate whale tail. Single full-body anime illustration.', ['Q版', '运动服', '奔跑', '开心', '经典画风']],
  ['jump-starry', 'Q版·樱花装·跳跃·星星眼', 'Q版鲸鱼娘，穿樱花主题服饰，在森林里跳跃，星星眼期待表情。', 'One chibi whale girl in a pink sakura-themed outfit, jumping in a forest. Eager starry eyes, both feet visibly lifted from the ground, two arms only. Preserve canonical blue hair and navy whale tail.', ['Q版', '樱花装', '跳跃', '期待']],
  ['sit-sleepy', 'Q版·坐姿·困倦·书房', 'Q版鲸鱼娘，经典女仆装，在书房里坐着抱膝，困倦表情。', 'One chibi whale girl in classic maid outfit seated in a cozy study, knees drawn close and both arms naturally around her knees. Sleepy half-closed eyes. Show two separate feet and a separate whale tail; no book and no wave.', ['Q版', '坐姿', '困倦', '书房']],
  ['heart-confused', 'Q版·比心·疑惑', 'Q版鲸鱼娘，经典女仆装，在教室里双手比心，疑惑歪头。', 'One chibi whale girl in classic maid outfit in a classroom. Both hands form one heart gesture in front of her chest, exactly two hands. Puzzled eyebrows and slight head tilt, no extra wave.', ['Q版', '比心', '疑惑']],
  ['thumb-determined', 'Q版·点赞·认真', 'Q版鲸鱼娘，经典女仆装，在海边竖大拇指点赞，认真坚定表情。', 'One chibi whale girl in classic maid outfit at the seaside. One hand makes a clearly recognizable thumbs-up, other arm rests down. Focused determined brows and closed mouth. Two hands only.', ['Q版', '点赞', '认真']],
  ['tea-exasperated', 'Q版·蕾丝裙·捧杯·无奈', 'Q版鲸鱼娘，换成蕾丝裙，在海边书房双手捧杯喝茶，无奈表情。', 'One chibi whale girl wearing a lace dress in a seaside study. Both hands hold the same tea cup, with a visible grip. Exasperated brows and small resigned mouth. Two hands only, no book, no wave.', ['Q版', '蕾丝裙', '喝茶', '无奈', '海景室内']],
  ['longdress-frightened', 'Q版·长裙·害怕·深海', 'Q版鲸鱼娘，换成长裙，在深海气泡场景中害怕受惊。', 'One chibi whale girl in a long flowing dress in an illustrated deep-sea environment with bubbles. Frightened wide eyes and trembling mouth, hands close to her body. Preserve whale ears and separate tail. No maid apron.', ['Q版', '长裙', '害怕', '深海']],
  ['jealous-accessories', 'Q版·吃醋·眼镜与围巾', 'Q版鲸鱼娘，经典女仆装，在月夜海滩戴眼镜和围巾，吃醋表情。', 'One chibi whale girl on a moonlit beach, classic maid outfit with visible glasses and scarf. Jealous expression with pout and narrowed brows. Arms resting, exactly two hands. Preserve blue eyes behind the lenses.', ['Q版', '吃醋', '眼镜', '围巾', '月夜海滩']],
  ['accessory-bust', 'Q版·帽子项链背包发饰·半身', 'Q版鲸鱼娘，经典女仆装，半身构图，戴贝雷帽、项链、蝴蝶结发饰，背着背包，温柔微笑。', 'One chibi whale girl, waist-up framing, classic navy and white outfit, wearing a beret, a visible necklace, one ribbon hair accessory and a backpack with visible straps. Gentle closed-mouth smile. Keep both fin ears visible; no duplicate accessories.', ['Q版', '半身', '帽子', '项链', '背包', '发饰']],
  ['back-view', 'Q版·背面全身', 'Q版鲸鱼娘，经典女仆装，在海边背对镜头，背面全身。', 'One chibi whale girl in classic maid outfit, full-body back view looking toward the ocean. Show back hair, rear outfit bow, exactly one whale tail attached behind the pelvis, two separate legs and feet. Do not add a front-view inset.', ['Q版', '背面']],
  ['landscape', '纯风景·森林湖泊', '画一张森林湖泊风景背景图，没有人物。', 'A peaceful forest lake with tall evergreen trees, distant hills, rocks and warm sunbeams reflected in the water. Wide environmental composition, anime background illustration. No people, no girl, no character, no animals.', ['非角色路线', '纯风景']],
  ['still-life', '静物·水果与花瓶', '画一张静物：木桌上的苹果、梨和装有花朵的花瓶，没有人物。', 'An anime still-life illustration of one red apple, one yellow pear and a ceramic vase with flowers on a wooden table beside a softly lit window. Clear object shapes and shadows. No people, no girl, no character.', ['非角色路线', '静物']],
];
for (const [i, [name, title, request, scene, coverage]] of extraCases.entries()) {
  imageAcceptanceCases[name] = { title, request, scene, coverage, seed: 20261104 + i,
    character: !['landscape', 'still-life'].includes(name) };
}
imageAcceptanceCases['office-angry'].request = imageAcceptanceCases['office-angry'].request.replace('职业套装', '职业装');
for (const name of ['landscape', 'still-life']) imageAcceptanceCases[name].request = imageAcceptanceCases[name].request.replace('，没有人物。', '。');

const supplementary = [
  ['jump-happy', 'Q版·运动服·跳跃（可用素材组合）', 'Q版鲸鱼娘，穿运动服，在森林里跳跃，开心大笑。', 'One chibi whale girl in sportswear jumping in a forest, both feet clearly lifted off the ground, open-mouth joyful laugh. Two arms, two legs, one separate whale tail. No maid apron.', ['Q版', '运动服', '跳跃', '开心']],
  ['girl-starry', '少女版·星星眼期待（可用素材组合）', '少女版鲸鱼娘，经典女仆装，在森林里站着，星星眼期待表情。', 'One normal-proportion whale girl in classic maid outfit standing in a forest. Eager expression with clear star-shaped eye highlights. Both arms resting, two legs and a separate whale tail.', ['少女版', '期待', '经典画风']],
  ['school-full', '少女版·校服·眨眼·赛璐璐（全身）', '少女版鲸鱼娘，穿学生制服，在教室里全身站姿，眨眼，清爽赛璐璐画风。', 'One normal-proportion whale girl in school uniform standing in a classroom, full body. One eye winks and one eye is open. Both arms resting, two separate legs and feet. Crisp clean cel shading.', ['少女版', '校服', '眨眼', 'clean-cel']],
  ['retro-proud', '少女版·得意·邮轮·复古印刷', '少女版鲸鱼娘，经典女仆装，在邮轮甲板站着，得意自豪表情，复古印刷画风。', 'One normal-proportion whale girl in classic maid outfit, standing on a cruise deck at sunset. Proud confident expression, arms resting. Retro print grain, no lettering or poster panels.', ['少女版', '得意', '邮轮', 'retro-print']],
  ['girl-jump-starry', '少女版·运动服·跳跃·星星眼', '少女版鲸鱼娘，穿运动服，在森林里跳跃，星星眼期待表情。', 'One normal-proportion whale girl in sportswear, jumping in a forest. Both feet lifted, two arms only, eager starry eyes, one separate navy whale tail.', ['少女版', '运动服', '跳跃', '期待']],
  ['tea-lace', 'Q版·蕾丝裙·双手捧杯', 'Q版鲸鱼娘，换成蕾丝裙，在海边书房双手捧杯喝茶，温柔微笑。', 'One chibi whale girl wearing a lace dress in a seaside study, both hands holding the same tea cup. Gentle closed-mouth smile. Exactly two arms and hands, visible cup grip. No maid apron, no waving.', ['Q版', '蕾丝裙', '喝茶', '海景室内']],
  ['girl-longdress-frightened', '少女版·长裙·害怕·深海', '少女版鲸鱼娘，换成长裙，在深海气泡场景中害怕受惊。', 'One normal-proportion whale girl in a long flowing dress, illustrated deep-sea setting with bubbles. Frightened wide eyes and trembling mouth, arms held close. One whale tail, no maid apron.', ['少女版', '长裙', '害怕', '深海']],
  ['girl-exasperated', '少女版·无奈·办公室', '少女版鲸鱼娘，经典女仆装，在办公室电脑桌旁，无奈表情。', 'One normal-proportion whale girl in classic maid outfit beside an office computer desk. Exasperated resigned eyebrows, half-lidded eyes and a small resigned mouth. Both arms resting down, no book or cup.', ['少女版', '无奈', '办公']],
  ['bow-patterns', 'Q版·蝴蝶结·鲸鱼纹样与金色装饰', 'Q版鲸鱼娘，经典女仆装，全身站姿，戴蝴蝶结发饰，衣服有小蓝鲸图案和金色纹样，温柔微笑。', 'One chibi whale girl in classic maid outfit standing full body. A clearly visible ribbon hair accessory, a small blue whale motif on the apron and restrained gold decorative patterns. Gentle closed-mouth smile. Preserve identity and fin ears.', ['Q版', '发饰', '鲸鱼图案', '金色纹样']],
];
for (const [i, [name, title, request, scene, coverage]] of supplementary.entries()) imageAcceptanceCases[name] = {
  title, request, scene, coverage, seed: i < 2 ? 20261140 + i : 20261130 + i - 2, character: true,
};
