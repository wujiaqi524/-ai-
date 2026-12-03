// Re-read one authentic received image, without QQ send or chat-history writes.
import fs from 'node:fs';
import { describeQqImages } from '../qq-vision.mjs';
const image = JSON.parse(fs.readFileSync(new URL('./last-real-image.json', import.meta.url), 'utf8').replace(/^\uFEFF/u, ''));
console.log(await describeQqImages([image], { apiBase: 'http://127.0.0.1:3000' }, '', { onError: (stage, reason) => console.log(JSON.stringify({ stage, reason })) }));
