// Preview is read-only. Apply bootstraps the owner anchor from the reviewed local legacy registry once.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrationPreview, atomicRegistryWrite, createUserRegistry } from '../companion/app/user-registry.mjs';
const app = fileURLToPath(new URL('../companion/app/', import.meta.url));
const file = path.join(app, 'users.json'), ownerFile = path.join(app, 'users-owner.json');
const apply = process.argv.includes('--apply');
const raw = fs.readFileSync(file, 'utf8'), legacy = JSON.parse(raw);
if (legacy.schemaVersion === 1) {
  const users = createUserRegistry().read();
  console.log(JSON.stringify({ migrated: true, revision: users.revision, ownerAnchorVerified: true }));
} else {
  const response = await fetch('http://127.0.0.1:3081/self/api/qq-get', { method: 'POST', body: '{}', signal: AbortSignal.timeout(4000), redirect: 'error' });
  const accounts = (await response.json())?.value?.accounts;
  if (!response.ok || !Array.isArray(accounts)) throw Error('Account configuration unavailable; no migration performed');
  const accountIds = accounts.filter(a => a.enabled).map(a => a.id);
  if (!accountIds.length) throw Error('No enabled accounts; no migration performed');
  const preview = migrationPreview(legacy, { accountIds });
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'preview', ...preview.summary }, null, 2));
  if (apply) {
    let fd;
    try {
      fd = fs.openSync(file + '.lock', 'wx', 0o600);
      if (fs.readFileSync(file, 'utf8') !== raw) throw Error('Registry changed since preview');
      const backup = path.join(app, 'backup', 'user-registry-migration-' + new Date().toISOString().replace(/[:.]/gu, '-'));
      fs.mkdirSync(backup, { recursive: true }); fs.writeFileSync(path.join(backup, 'users.json'), raw, { flag: 'wx', mode: 0o600 });
      if (fs.existsSync(ownerFile)) {
        if (JSON.parse(fs.readFileSync(ownerFile, 'utf8')).owner !== String(legacy.owner)) throw Error('Existing owner anchor differs');
      } else fs.writeFileSync(ownerFile, JSON.stringify({ schemaVersion: 1, owner: String(legacy.owner) }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      atomicRegistryWrite(file, JSON.stringify(preview.users, null, 2) + '\n');
      const result = createUserRegistry().read();
      if (JSON.stringify(result) !== JSON.stringify(preview.users)) throw Error('Migration readback unconfirmed');
      console.log(JSON.stringify({ applied: true, revision: result.revision, backupCreated: true, ownerAnchorVerified: true }));
    } finally {
      if (fd !== undefined) { fs.closeSync(fd); fs.unlinkSync(file + '.lock'); }
    }
  }
}
