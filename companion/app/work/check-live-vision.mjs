// Synthetic local fixture only. No QQ calls or chat-history writes.
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
import { describeQqImages } from '../qq-vision.mjs';
const svg = Buffer.from('<svg width="600" height="240" xmlns="http://www.w3.org/2000/svg"><rect width="600" height="240" fill="white"/><circle cx="90" cy="100" r="60" fill="blue"/><text x="190" y="130" font-size="60" fill="black">TEST 482</text></svg>');
const bytes = await sharp(svg).png().toBuffer();
console.log(await describeQqImages([{ file: 'base64://' + bytes.toString('base64') }], {}, ''));
