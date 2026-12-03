// Local visual QA only; imports no QQ transport and never posts anything.
import { generateLocalImage } from '../image-engine.mjs';
const result = await generateLocalImage('小鲸鱼，蓝发鲸鱼娘，开心地微笑，简单浅色背景', {
  previewOnly: true, character: true,
  model: async () => 'single character smiling warmly, relaxed pose, simple pale background',
});
console.log(JSON.stringify({ file: result.file, previewOnly: result.previewOnly, verification: result.verification }));
