import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { QQ_COMMANDS_VERSION } from '../qq-commands.mjs';
import { PERSONAL_VOICE_VERSION } from '../personal-voice.mjs';
import { inspectChatPatch } from '../maintain-chat-patch.mjs';
const dir = 'docs/review-20261129/qq-commands';
const read = async file => JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/u, ''));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const log = async name => { const bytes = await fs.readFile(`${dir}/${name}`); return bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8'); };
const [runtime, guard, reload, launcher, shortcuts, synthesis, codec, full, specialty, profile, before] = await Promise.all([
  read(`${dir}/runtime-after.json`), read(`${dir}/reload-guard.json`), read(`${dir}/reload-process.json`), read(`${dir}/launcher-check.json`),
  read(`${dir}/desktop-shortcuts.json`), read(`${dir}/local-voice-verification.json`), read(`${dir}/preview-codec-verification.json`),
  log('full-checks.log'), log('command-checks.log'), fs.readFile('companion/app/voice-profile.json'),
  fs.readFile('companion/app/backup/qq-commands-20261130/companion/app/voice-profile.json')]);
assert.equal(hash(profile), hash(before)); assert.equal(JSON.parse(profile).voice.id, 'library-shaonv-20261130');
assert.ok(inspectChatPatch().current); assert.equal(runtime.details.turnPlan.qqCommandsVersion, QQ_COMMANDS_VERSION);
assert.equal(runtime.details.turnPlan.personalVoiceVersion, PERSONAL_VOICE_VERSION);
for (const name of ['scheduler','chat','storage','speech','recognition','image']) assert.equal(runtime.components[name].state, 'ready', name);
assert.ok(guard.storageSafe && guard.schedulerIdle && guard.voiceQueueIdle && guard.recognitionIdle);
assert.ok(reload.StoppedOnlyDsh && !reload.QqRestarted && !reload.ImageRestarted && reload.ImageJobsIdle);
assert.ok(launcher.LauncherExists && launcher.QqExists && launcher.DshOnly && launcher.ImagesOnly);
assert.ok(!launcher.StartsProactive && !launcher.StartsQzone && !launcher.SendsMessages);
assert.equal(shortcuts.length, 3); assert.ok(shortcuts.every(item=>item.TargetExists));
assert.ok(shortcuts.filter(item=>item.Name.endsWith('启动.lnk') || item.Name === 'QQ陪伴机器人.lnk').every(item=>item.Arguments.includes('start-qq-friendly.ps1')));
const script = await fs.readFile('companion/app/start-qq-friendly.ps1'); assert.equal(script.subarray(0,3).toString('hex'),'efbbbf');
assert.equal(synthesis.realLocalSynthesis,true); assert.equal(synthesis.personalSelections.length,2);
assert.ok(synthesis.personalSelections.every(item=>item.identityMatched));
assert.notEqual(synthesis.personalSelections[0].audioSha256,synthesis.personalSelections[1].audioSha256);
assert.equal(codec.samples.length,5); assert.ok(codec.samples.every(item=>item.durationMs>0&&item.bytes>100));
assert.equal(synthesis.qqSends,0); assert.equal(codec.qqSends,0);
const personal = await read('companion/app/personal-voices.json');
assert.equal(personal.schemaVersion,1);
for(const [key,value] of Object.entries(personal.voices)) {
  assert.match(key,/^[a-f0-9]{64}$/u);
  assert.ok(JSON.parse(profile).voices.some(item=>item.id===value.id),'Only registered personal voices may remain');
}
for(const text of [full,specialty]) assert.doesNotMatch(text,/ℹ fail [1-9]|✖/u);
assert.match(specialty,/ℹ tests 98/u);
assert.deepEqual([...full.matchAll(/ℹ tests (\d+)/gu)].map(m=>+m[1]),[279,4,37,215,146]);
assert.match(full,/all offline tests and 5 regression scripts/u); assert.match(full,/Offline image check passed: 9 checks/u);
for(const name of ['manual-browser-check.log','manual-mobile-check.log']) {
  const result = JSON.parse((await log(name)).match(/### Result\r?\n([^\n]+)/u)[1]);
  assert.equal(result.buttons,12); assert.equal(result.copied,true); assert.equal(result.horizontalOverflow,false);
  assert.equal(result.samples.length,5); assert.ok(result.samples.every(item=>item.ok));
}
let links=0;
for(const file of ['README.md','用户使用说明.md','docs/项目完善方案-20261129.md',`${dir}/QQ指令与桌面启动实施说明.md`]) {
  const text=await fs.readFile(file,'utf8'); assert.ok(!text.includes('\uFFFD'));
  for(const match of text.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/gu)) {
    const link=match[1].split('#')[0]; if(!link||/^(?:https?:|\/)/iu.test(link))continue;
    await fs.access(path.resolve(path.dirname(file),link));links++;
  }
}
const html=await fs.readFile('public/小鲸鱼使用说明.html','utf8');
for(const match of html.matchAll(/src="([^"\n]+)"/gu)){await fs.access(path.resolve('public',match[1]));links++;}
const sources=['qq-commands.mjs','personal-voice.mjs','voice-client.mjs','reply-voice.mjs','qq-message-history.mjs','conversation-input.mjs',
  'voice-engine/voice_policy.py','voice-engine/breeze_job.py','voice-engine/breeze_worker.py'];
const sourceHashes=Object.fromEntries(await Promise.all(sources.map(async file=>[file,hash(await fs.readFile('companion/app/'+file))])));
const summary={checkedAt:new Date().toISOString(),task:'QQ commands, independent personal voices, desktop startup and simple manual',
  commandsVersion:QQ_COMMANDS_VERSION,personalVoiceVersion:PERSONAL_VOICE_VERSION,loaded:true,qqOnline:runtime.components.transport.state==='ready',
  runtimeExitCode:runtime.exitCode,globalDefaultAndFiveVoicesUnchanged:true,personalChoicesIndependent:true,
  realLocalSynthesisVerified:true,registeredSamplesEncoded:5,realQQPlaybackVerified:false,qqTestMessagesSent:0,
  desktopShortcutsVerified:true,launcherSyntaxAndCheckOnlyVerified:true,fullInteractiveLauncherExecuted:false,
  desktopAndMobileManualChecked:true,onlyDshReloadedForCode:true,realHistoriesRewritten:false,
  tests:{newPersonalVoiceChecks:8,newActualHandlerChecks:5,specialty:98,fullGroups:[279,4,37,215,146],chatRegressionScripts:5,imageIntegration:9,countsMayOverlap:true},
  localLinksChecked:links,sourceHashes,next:runtime.components.transport.state==='ready'
    ? 'Normal QQ use validates playback and commands, then return to I-03 material review'
    : 'Restore expired QQ login; command and personal voice implementation is loaded. Then I-03 material review',
  evidence:['command-checks.log','full-checks.log','local-voice-verification.json','preview-codec-verification.json',
    'manual-browser-check.log','manual-mobile-check.log','desktop-shortcuts.json','launcher-check.json','runtime-after.json','reload-process.json']};
await fs.writeFile(`${dir}/completion-summary.json`,JSON.stringify(summary,null,2)+'\n');
const file='docs/review-20261129/plan-v4-validation.json',previous=await read(file);
await fs.writeFile(file,JSON.stringify({...previous,checkedAt:summary.checkedAt,latestImplementationEvidence:'qq-commands/completion-summary.json',
  nextTask:summary.next,scope:'User requested QQ commands, desktop startup and a simpler manual, then explicitly requested independent friend voices. Implemented and loaded scoped choice through Node/Python workers; two real local voices and five sample codecs verified. Global default retained. Desktop shortcuts and browser manual verified. QQ online state is recorded separately.',runtimeReloaded:true},null,2)+'\n');
console.log(JSON.stringify({loaded:true,qqOnline:summary.qqOnline,runtimeExitCode:summary.runtimeExitCode,personalVoicesIndependent:true,
  realLocalVoices:2,previewCodecs:5,shortcuts:3,linksChecked:links,next:summary.next},null,2));
