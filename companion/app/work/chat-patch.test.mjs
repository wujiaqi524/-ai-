import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inspectChatPatch, applyChatPatch, renderChatPatch } from '../maintain-chat-patch.mjs';

globalThis.fetch = () => { throw Error('Live network forbidden'); };
const actualSource = fileURLToPath(new URL('../../patches/dsh-self/', import.meta.url));
// All reinstalls below are local fixtures, with no dependency downloads or service starts.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "chat-patch-空格 #'"));
  const resolved = fs.realpathSync(root), temporaryRoot = fs.realpathSync(os.tmpdir());
  t.after(() => {
    const relative = path.relative(temporaryRoot, fs.realpathSync(root));
    assert.equal(fs.realpathSync(root), resolved);
    assert.ok(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
    assert.ok(path.basename(root).startsWith('chat-patch-'));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const app = path.join(root, 'companion/app');
  const sources = path.join(root, 'companion/patches/dsh-self');
  const target = path.join(root, 'companion/dsh-home/profiles/web/node_modules/dsh-self');
  fs.mkdirSync(path.join(target, 'lib'), { recursive: true });
  fs.mkdirSync(sources, { recursive: true }); fs.mkdirSync(app, { recursive: true });
  fs.copyFileSync(path.join(actualSource, 'manifest.json'), path.join(sources, 'manifest.json'));
  const manifest = JSON.parse(fs.readFileSync(path.join(sources, 'manifest.json')));
  fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify({ name: manifest.package, version: manifest.version, type: 'module' }));
  for (const file of manifest.files) {
    fs.mkdirSync(path.dirname(path.join(sources, file.path)), { recursive: true });
    const content = fs.readFileSync(path.join(actualSource, file.path), 'utf8');
    fs.writeFileSync(path.join(sources, file.path), content);
    fs.writeFileSync(path.join(target, file.path), renderChatPatch(content, app));
    for (const match of content.matchAll(/__COMPANION_APP_URL__\/([^'"\s]+)/gu)) {
      const dependency = path.join(app, match[1]);
      fs.mkdirSync(path.dirname(dependency), { recursive: true }); fs.writeFileSync(dependency, '// offline fixture\n');
    }
  }
  return { root, app, sources, target, manifest, backupDir: path.join(app, 'backup') };
}
function reinstall(f) {
  for (const item of f.manifest.files) fs.writeFileSync(path.join(f.target, item.path), '// pristine reinstalled fixture: ' + item.path + '\n');
}

test('current deployment equals its maintenance source; check and no-op apply do not write', () => {
  const plan = inspectChatPatch();
  assert.equal(plan.current, true);
  const before = plan.files.map(file => fs.statSync(file.destination).mtimeMs);
  assert.deepEqual(applyChatPatch().changed, []);
  assert.deepEqual(plan.files.map(file => fs.statSync(file.destination).mtimeMs), before);
});

test('relocated paths with spaces, quotes and Chinese render into valid JavaScript', t => {
  const f = fixture(t), plan = inspectChatPatch({ root: f.root });
  assert.equal(plan.current, true);
  for (const file of plan.files.filter(file => file.path.endsWith('.js'))) {
    assert.doesNotMatch(file.rendered.toString(), /__COMPANION_APP_|E:\/NimuQDock|E:\\\\NimuQDock/);
    const child = spawnSync(process.execPath, ['--check', file.destination], { encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr);
  }
  const index = plan.files.find(file => file.path === 'lib/index.js').rendered.toString();
  assert.match(index, /%27/);
});

test('unknown reinstalled files stop before any mutation unless replacement was explicitly selected', t => {
  const f = fixture(t); reinstall(f);
  assert.equal(inspectChatPatch({ root: f.root }).current, false);
  assert.throws(() => applyChatPatch({ root: f.root }), /Unrecognized local changes/);
  assert.equal(fs.existsSync(f.backupDir), false);
  assert.match(fs.readFileSync(path.join(f.target, 'lib/index.js'), 'utf8'), /pristine reinstalled/);
});

test('reinstall recovery backs up every original, verifies all files and repeats without changes', t => {
  const f = fixture(t); reinstall(f);
  const result = applyChatPatch({ root: f.root, replace: true });
  assert.equal(result.changed.length, 5);
  for (const file of f.manifest.files) assert.match(fs.readFileSync(path.join(result.backup, file.path), 'utf8'), /pristine reinstalled/);
  assert.equal(inspectChatPatch({ root: f.root }).current, true);
  assert.deepEqual(applyChatPatch({ root: f.root }).changed, []);
  assert.equal(fs.readdirSync(f.backupDir).length, 1);
});

test('editing the maintenance source can update a known deployment without forcing replacement', t => {
  const f = fixture(t); reinstall(f); applyChatPatch({ root: f.root, replace: true });
  fs.appendFileSync(path.join(f.sources, 'lib/chat.js'), '\n// reviewed maintenance change\n');
  assert.equal(inspectChatPatch({ root: f.root }).current, false);
  assert.deepEqual(applyChatPatch({ root: f.root }).changed, ['lib/chat.js']);
  assert.match(fs.readFileSync(path.join(f.target, 'lib/chat.js'), 'utf8'), /reviewed maintenance change/);
});

test('unexpected runtime edits remain protected even when an installation receipt exists', t => {
  const f = fixture(t); reinstall(f); applyChatPatch({ root: f.root, replace: true });
  fs.appendFileSync(path.join(f.target, 'lib/index.js'), '\n// unsynchronized runtime edit\n');
  assert.throws(() => applyChatPatch({ root: f.root }), /Unrecognized local changes/);
  assert.match(fs.readFileSync(path.join(f.target, 'lib/index.js'), 'utf8'), /unsynchronized runtime edit/);
});

test('unsupported package upgrades stop without backups or changes, including forced mode', t => {
  const f = fixture(t); reinstall(f);
  fs.writeFileSync(path.join(f.target, 'package.json'), JSON.stringify({ name: 'dsh-self', version: '9.0.0' }));
  assert.throws(() => applyChatPatch({ root: f.root, replace: true }), /Unsupported package/);
  assert.equal(fs.existsSync(f.backupDir), false);
});

test('a missing companion module or unsafe manifest stops before changing package files', t => {
  const f = fixture(t); reinstall(f);
  fs.unlinkSync(path.join(f.app, 'reply-bubbles.mjs'));
  assert.throws(() => applyChatPatch({ root: f.root, replace: true }));
  assert.equal(fs.existsSync(f.backupDir), false);
  f.manifest.files[0].path = '../outside.js';
  fs.writeFileSync(path.join(f.sources, 'manifest.json'), JSON.stringify(f.manifest));
  assert.throws(() => applyChatPatch({ root: f.root, replace: true }), /Invalid or duplicate patch path/);
});

test('a missing tracked file can be restored without touching other package files', t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.target, 'lib/chat.js'));
  const untouched = path.join(f.target, 'lib/untouched.txt'); fs.writeFileSync(untouched, 'leave intact');
  assert.deepEqual(applyChatPatch({ root: f.root }).changed, ['lib/chat.js']);
  assert.equal(fs.readFileSync(untouched, 'utf8'), 'leave intact');
});

test('invalid maintenance JavaScript is rejected before backups or runtime changes', t => {
  const f = fixture(t); reinstall(f);
  fs.appendFileSync(path.join(f.sources, 'lib/index.js'), '\nconst = ;\n');
  assert.throws(() => applyChatPatch({ root: f.root, replace: true }), /syntax check failed before writing/);
  assert.equal(fs.existsSync(f.backupDir), false);
  assert.match(fs.readFileSync(path.join(f.target, 'lib/index.js'), 'utf8'), /pristine reinstalled/);
});

test('a write failure after one replacement rolls every changed file back', t => {
  const f = fixture(t); reinstall(f);
  const before = f.manifest.files.map(file => fs.readFileSync(path.join(f.target, file.path)));
  let calls = 0;
  assert.throws(() => applyChatPatch({ root: f.root, replace: true, writeFile: (file, data) => {
    if (++calls === 2) throw Error('simulated disk failure');
    fs.writeFileSync(file, data);
  } }), /original files restored/);
  for (let index = 0; index < before.length; index++) assert.deepEqual(fs.readFileSync(path.join(f.target, f.manifest.files[index].path)), before[index]);
  assert.equal(fs.existsSync(path.join(f.target, '.nimuq-chat-patch.json')), false);
});

test('concurrent runtime changes detected before replacement are preserved', t => {
  const f = fixture(t); reinstall(f);
  const first = fs.readFileSync(path.join(f.target, 'lib/index.js'));
  const second = path.join(f.target, 'lib/client.js');
  assert.throws(() => applyChatPatch({ root: f.root, replace: true, writeFile: (file, data) => {
    fs.writeFileSync(file, data); fs.writeFileSync(second, 'concurrent runtime change');
  } }), /Target changed during patch preparation/);
  assert.deepEqual(fs.readFileSync(path.join(f.target, 'lib/index.js')), first);
  assert.equal(fs.readFileSync(second, 'utf8'), 'concurrent runtime change');
});

test('reload preflight runs before stopping services and startup entrypoints also check', () => {
  const app = new URL('../', import.meta.url);
  const reload = fs.readFileSync(new URL('reload-companion.bat', app), 'utf8');
  const preflight = reload.slice(reload.indexOf(':preflight\n') > 0 ? reload.indexOf(':preflight\n') : reload.indexOf(':preflight\r\n'));
  assert.ok(preflight.indexOf('maintain-chat-patch.mjs') < preflight.indexOf('stop-companion-services.ps1'));
  assert.match(preflight, /if errorlevel 1 goto failed/);
  for (const name of ['start-companion.ps1', 'start-updated-services.ps1']) assert.match(fs.readFileSync(new URL(name, app), 'utf8'), /maintain-chat-patch\.mjs.*check/);
});
