// Mechanical extraction of an existing source frame. No repainting or generation.
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
const [source, target, rectJson, density] = process.argv.slice(2);
let frame = sharp(source, { page: 0, pages: 1, density: Number(density || 72) });
if (rectJson && rectJson !== 'null') frame = frame.extract(JSON.parse(rectJson));
await frame.png().toFile(target);
