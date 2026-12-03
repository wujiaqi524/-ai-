import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inspectChatPatch } from '../maintain-chat-patch.mjs';
import { TURN_PLAN_VERSION } from '../turn-plan.mjs';

const dir = 'docs/review-20261129/i-01-dialogue';
const backup = 'companion/app/backup/i01-dialogue-20261130';
const read = async file => JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/u, ''));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const log = async name => {
  const bytes = await fs.readFile(`${dir}/${name}`);
  const text = bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8');
  assert.doesNotMatch(text, /ℹ fail [1-9]|✖/u, name);
  return text;
};
const [runtime, guard, reload, profile, profileBefore] = await Promise.all([
  read(`${dir}/runtime-after.json`), read(`${dir}/reload-guard.json`), read(`${dir}/reload-process.json`),
  fs.readFile('companion/app/voice-profile.json'), fs.readFile(`${backup}/companion/app/voice-profile.json`),
]);
assert.equal(runtime.exitCode, 0); assert.equal(runtime.components.transport.state, 'ready');
assert.equal(runtime.details.turnPlan.version, TURN_PLAN_VERSION);
assert.equal(TURN_PLAN_VERSION, 'turn-plan-20261130b'); assert.ok(inspectChatPatch().current);
assert.ok(guard.storageSafe && guard.schedulerIdle && guard.voiceQueueIdle && guard.recognitionIdle);
assert.ok(reload.StoppedOnlyDsh && !reload.OtherServicesRestarted && reload.QqTestSends === 0);
assert.equal(digest(profile), digest(profileBefore), 'All accepted voice settings must remain byte-identical');
const voice = JSON.parse(profile.toString('utf8'));
assert.equal(voice.voice.id, 'library-shaonv-20261130'); assert.equal(voice.voices.length, 5);
const checks = { dialogue: await log('dialogue-checks.log'), chat: await log('chat-checks.log'),
  image: await log('image-checks.log'), recoveryIsolation: await log('recovery-isolation-checks.log') };
assert.match(checks.dialogue, /ℹ tests 73/u); assert.match(checks.image, /ℹ tests 132/u);
assert.match(checks.image, /Offline image check passed: 9 checks/u);
assert.match(checks.chat, /all offline tests and 5 regression scripts/u);
assert.match(checks.recoveryIsolation, /ℹ tests 72/u);
let links = 0;
for (const file of ['README.md', '用户使用说明.md', 'docs/项目完善方案-20261129.md',
  'docs/review-20261129/i-01/图片闭环实施计划.md', `${dir}/图片接话实施说明.md`]) {
  const content = await fs.readFile(file, 'utf8'); assert.ok(!content.includes('\uFFFD'), file);
  for (const match of content.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/gu)) {
    const link = match[1].split('#')[0];
    if (!link || /^(?:https?:|\/)/iu.test(link)) continue;
    const target = path.resolve(path.dirname(file), link);
    if (target !== path.resolve(`${dir}/completion-summary.json`)) await fs.access(target);
    links++;
  }
}
const sources = ['companion/app/turn-plan.mjs', 'companion/app/image-intent.mjs', 'companion/app/media-intent.mjs',
  'companion/app/image-reply-state.mjs', 'companion/patches/dsh-self/lib/index.js'];
const sourceHashes = Object.fromEntries(await Promise.all(sources.map(async file => [file, digest(await fs.readFile(file))])));
const summary = { checkedAt: new Date().toISOString(), task: 'I-01 batch 2: image dialogue routing',
  planVersion: TURN_PLAN_VERSION, runtimeExitCode: runtime.exitCode, qqOnline: true,
  progressUsesOriginalAccountAndJob: true, casualAndQuotedTextDoNotQueryImages: true,
  closedTopicsCannotAuthorizeOmittedRequests: true, oldPictureContentUsesActualReceipt: true,
  explicitNewImageNotSwallowedByProgress: true, acknowledgementDoesNotQueryOrDuplicate: true,
  onlyDshReloaded: true, defaultVoiceUnchanged: true, wholeVoiceProfileUnchanged: true, voices: 5,
  qqTestMessagesSent: 0, realHistoriesRewritten: false, realMediaGenerated: false,
  newInboundAndSubjectiveNaturalnessVerified: false, i01EntireTaskComplete: false,
  tests: { dialogue: 73, image: 132, imageIntegration: 9, recoveryIsolationVoicePlan: 72,
    chatGroups: [...checks.chat.matchAll(/ℹ tests (\d+)/gu)].map(match => +match[1]), chatRegressionScripts: 5, countsMayOverlap: true },
  localLinksChecked: links, sourceHashes,
  next: 'I-01 batch 3: record replacement/cancellation relations; close safe preference supplementation and final status replies',
  evidence: ['dialogue-checks.log', 'chat-checks.log', 'image-checks.log', 'recovery-isolation-checks.log',
    'runtime-before.json', 'runtime-after.json', 'reload-guard.json', 'reload-process.json', '图片接话实施说明.md'] };
await fs.writeFile(`${dir}/completion-summary.json`, JSON.stringify(summary, null, 2) + '\n');
await fs.access(`${dir}/completion-summary.json`);
const validationFile = 'docs/review-20261129/plan-v4-validation.json';
const previous = await read(validationFile);
await fs.writeFile(validationFile, JSON.stringify({ ...previous, checkedAt: summary.checkedAt,
  latestImplementationEvidence: 'i-01-dialogue/completion-summary.json', nextTask: summary.next,
  scope: 'I-01 batches 1 and 2 loaded. Current-topic progress, old-image content, new requests, cancellation and casual chat routed separately. Only DSH reloaded; QQ remains online. Accepted girl and all five voice settings unchanged. No test sends. Replacement/supplement loop remains pending.',
  runtimeReloaded: true }, null, 2) + '\n');
console.log(JSON.stringify({ completedBatch: 2, runtimeExitCode: 0, qqOnline: true, defaultVoiceUnchanged: true,
  tests: summary.tests, linksChecked: links, next: summary.next }, null, 2));
