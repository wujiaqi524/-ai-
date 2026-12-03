// Restore knowledge of actual confirmed old sends. No QQ or chat-history writes.
import fs from 'node:fs';
import path from 'node:path';
import { recordImageDelivery, lastImageDelivery } from '../image-catalog.mjs';
const root = 'E:/NimuQDock-dsh/companion/app';
const users = JSON.parse(fs.readFileSync(path.join(root, 'users.json'), 'utf8'));
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'image-catalog.json'), 'utf8'));
const store = path.join(root, 'image-deliveries.json');
if (fs.existsSync(store)) fs.copyFileSync(store, path.join(root, 'backup/image-choice-public-topics-20261027-1145/image-deliveries.before.json'));
let restored = 0;
for (const line of fs.readFileSync(path.join(root, 'logs/selfie.log'), 'utf8').split(/\r?\n/)) {
  const match = /^(\S+) sent to=(\d+) messageId=(\d+) bytes=\d+ portrait=(.+)$/u.exec(line);
  if (!match) continue;
  const [, at, uid, messageId, name] = match;
  if (uid !== String(users.owner) && !['admin', 'user'].includes(users.roles?.[uid])) continue;
  if (Number(lastImageDelivery(uid)?.ts || 0) >= Date.parse(at)) continue;
  const file = Object.keys(catalog).find(file => path.basename(file) === name);
  if (!file || !catalog[file]?.description) continue;
  recordImageDelivery(uid, { file, description: catalog[file].description, messageId, ts: Date.parse(at), generated: false });
  restored++;
}
console.log(JSON.stringify({ restored, qqSends: 0, chatHistoryWrites: 0 }));
