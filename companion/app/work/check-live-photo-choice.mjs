// Read-only model choice among public assets. No QQ/QZone sends or history writes.
import fs from 'node:fs';
import path from 'node:path';
import { choosePortrait } from '../image-catalog.mjs';
const root = 'E:/NimuQDock-dsh/companion/portrait';
const files = fs.readdirSync(root).filter(name => /\.(png|jpe?g|webp)$/i.test(name)).map(name => path.join(root, name));
console.log(JSON.stringify(await choosePortrait('挑一张开心、在微笑的你', files)));
