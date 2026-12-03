import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const defaultRoot = fileURLToPath(new URL('../../', import.meta.url));
const hash = data => createHash('sha256').update(data).digest('hex');
const inside = (root, file) => {
  const relative = path.relative(root, file);
  return relative !== '' && !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative);
};
const escapedString = value => JSON.stringify(value).slice(1, -1).replaceAll("'", "\\'");

export function renderChatPatch(source, app) {
  const url = pathToFileURL(app + path.sep).href.replace(/\/$/, '').replaceAll("'", '%27');
  return source.replaceAll('__COMPANION_APP_URL__', url)
    .replaceAll('__COMPANION_APP_PATH__', escapedString(app.replaceAll('\\', '/')))
    .replaceAll('__COMPANION_APP_WINDOWS_PATH__', escapedString(app + path.sep));
}

export function inspectChatPatch({ root = defaultRoot } = {}) {
  root = path.resolve(root);
  const sourceDir = path.join(root, 'companion', 'patches', 'dsh-self');
  const app = path.join(root, 'companion', 'app');
  const target = path.join(root, 'companion', 'dsh-home', 'profiles', 'web', 'node_modules', 'dsh-self');
  const manifest = JSON.parse(fs.readFileSync(path.join(sourceDir, 'manifest.json'), 'utf8'));
  const pkg = JSON.parse(fs.readFileSync(path.join(target, 'package.json'), 'utf8'));
  if (pkg.name !== manifest.package || pkg.version !== manifest.version) throw Error(`Unsupported package: expected ${manifest.package}@${manifest.version}; found ${pkg.name}@${pkg.version}`);
  const realSource = fs.realpathSync(sourceDir), realTarget = fs.realpathSync(target);
  const realRoot = fs.realpathSync(root);
  if (!inside(realRoot, realSource) || !inside(realRoot, realTarget)) throw Error('Patch package points outside this project');
  const receiptPath = path.join(target, '.nimuq-chat-patch.json');
  let receipt = null;
  if (fs.existsSync(receiptPath)) receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  const seen = new Set();
  const files = manifest.files.map(item => {
    if (!/^lib\/[a-z][a-z-]*\.(?:js|d\.ts)$/u.test(item.path) || seen.has(item.path)) throw Error('Invalid or duplicate patch path');
    seen.add(item.path);
    const sourceFile = path.join(sourceDir, item.path), destination = path.join(target, item.path);
    if (!inside(realSource, fs.realpathSync(sourceFile)) || !inside(realTarget, fs.realpathSync(path.dirname(destination)))) throw Error('Patch path escapes its package');
    if (fs.existsSync(destination) && !inside(realTarget, fs.realpathSync(destination))) throw Error('Patch target escapes its package');
    const source = fs.readFileSync(sourceFile, 'utf8');
    for (const match of source.matchAll(/__COMPANION_APP_URL__\/([^'"\s]+)/gu)) {
      const dependency = path.resolve(app, match[1]);
      if (!inside(app, dependency) || !fs.statSync(dependency).isFile()) throw Error('Missing companion module: ' + match[1]);
    }
    const rendered = Buffer.from(renderChatPatch(source, app));
    if (/__COMPANION_APP_[A-Z_]+__/u.test(rendered.toString())) throw Error('Unresolved companion path token');
    const original = fs.existsSync(destination) ? fs.readFileSync(destination) : null;
    const actual = original === null ? null : hash(original), expected = hash(rendered);
    const known = actual === null || actual === item.baselineSha256 || actual === receipt?.files?.[item.path];
    return { path: item.path, destination, original, rendered, actual, expected, changed: actual !== expected, known };
  });
  if (!files.length) throw Error('Empty patch manifest');
  return { root, target, receiptPath, manifest, files, current: files.every(file => !file.changed) };
}

function atomicWrite(file, data) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  let handle, owned = false;
  try {
    handle = fs.openSync(temporary, 'wx'); owned = true;
    fs.writeFileSync(handle, data); fs.fsyncSync(handle); fs.closeSync(handle); handle = undefined;
    fs.renameSync(temporary, file);
  } finally {
    if (handle !== undefined) { try { fs.closeSync(handle); } catch {} }
    if (owned) { try { fs.unlinkSync(temporary); } catch {} }
  }
}

export function applyChatPatch({ root = defaultRoot, replace = false, writeFile = atomicWrite } = {}) {
  const plan = inspectChatPatch({ root });
  const changes = plan.files.filter(file => file.changed);
  const unknown = changes.filter(file => !file.known);
  if (unknown.length && !replace) throw Error('Unrecognized local changes; nothing written: ' + unknown.map(file => file.path).join(', ') + '. Review them before using apply --replace.');
  if (!changes.length) return { changed: [], backup: null, current: true };
  for (const file of changes.filter(item => item.path.endsWith('.js'))) {
    const check = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: file.rendered, timeout: 5000, encoding: 'utf8' });
    if (check.error || check.status !== 0) throw Error('Patch JavaScript syntax check failed before writing: ' + file.path);
  }
  // Preserve every original before replacing any file. No profiles, credentials or histories are copied.
  const backup = path.join(plan.root, 'companion', 'app', 'backup', 'chat-patch-' + new Date().toISOString().replace(/[:.]/gu, '-') + '-' + randomUUID());
  fs.mkdirSync(backup, { recursive: true });
  for (const file of changes) if (file.original !== null) {
    const saved = path.join(backup, file.path);
    fs.mkdirSync(path.dirname(saved), { recursive: true }); fs.writeFileSync(saved, file.original, { flag: 'wx' });
  }
  fs.writeFileSync(path.join(backup, 'manifest.json'), JSON.stringify({ package: plan.manifest.package,
    version: plan.manifest.version, files: changes.map(file => ({ path: file.path, before: file.actual, after: file.expected })) }, null, 2));
  const originals = [];
  try {
    for (const file of changes) {
      const actual = fs.existsSync(file.destination) ? hash(fs.readFileSync(file.destination)) : null;
      if (actual !== file.actual) throw Error('Target changed during patch preparation: ' + file.path);
      originals.push(file);
      writeFile(file.destination, file.rendered);
      if (hash(fs.readFileSync(file.destination)) !== file.expected) throw Error('Patch verification failed: ' + file.path);
    }
    atomicWrite(plan.receiptPath, JSON.stringify({ package: plan.manifest.package, version: plan.manifest.version,
      installedAt: new Date().toISOString(), files: Object.fromEntries(plan.files.map(file => [file.path, file.expected])) }, null, 2));
  } catch (error) {
    const failures = [];
    for (const file of originals.reverse()) {
      try {
        if (file.original === null) { if (fs.existsSync(file.destination)) fs.unlinkSync(file.destination); }
        else atomicWrite(file.destination, file.original);
      } catch { failures.push(file.path); }
    }
    throw Error(`Patch failed; ${failures.length ? 'rollback incomplete: ' + failures.join(', ') : 'original files restored'}. Backup: ${backup}. ${error.message}`);
  }
  return { changed: changes.map(file => file.path), backup, current: true };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [command = 'check', ...flags] = process.argv.slice(2);
    if (!['check', 'apply'].includes(command) || flags.some(flag => flag !== '--replace') || (command === 'check' && flags.length)) throw Error('Usage: node maintain-chat-patch.mjs [check|apply [--replace]]');
    if (command === 'apply') console.log(JSON.stringify(applyChatPatch({ replace: flags.includes('--replace') })));
    else {
      const plan = inspectChatPatch();
      console.log(JSON.stringify({ package: plan.manifest.package, version: plan.manifest.version, current: plan.current,
        changed: plan.files.filter(file => file.changed).map(file => file.path) }));
      if (!plan.current) process.exitCode = 1;
    }
  } catch (error) { console.error('[chat-patch] ' + error.message); process.exitCode = 1; }
}
