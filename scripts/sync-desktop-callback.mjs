// Sync persisted desktop config only. Does not restart QQ or claim in-memory reload.
import fs from 'node:fs';
import { planDesktopCallback } from '../companion/app/desktop-callback.mjs';
import { atomicRegistryWrite } from '../companion/app/user-registry.mjs';
const file = 'C:/ProgramData/NapCatQQ Desktop/config/bot.json';
const original = fs.readFileSync(file, 'utf8');
const bindings = JSON.parse(fs.readFileSync(new URL('../companion/app/onebot-ingress.json', import.meta.url), 'utf8'));
const plan = planDesktopCallback(JSON.parse(original), bindings);
const apply = process.argv.includes('--apply');
let backupCreated = false;
if (apply && plan.edits.length) {
  if (fs.readFileSync(file, 'utf8') !== original) throw Error('Desktop config changed during planning');
  fs.copyFileSync(file, file + '.backup-callback-' + Date.now(), fs.constants.COPYFILE_EXCL);
  backupCreated = true;
  atomicRegistryWrite(file, JSON.stringify(plan.config, null, 2) + '\n');
  if (planDesktopCallback(JSON.parse(fs.readFileSync(file, 'utf8')), bindings).edits.length) throw Error('Desktop config readback failed');
}
console.log(JSON.stringify({ mode: apply ? 'apply' : 'preview', changedFields: plan.edits.length,
  backupCreated, persistedOnly: true, desktopMemoryReloaded: false, sendsMessages: false }));
