import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createPersonalVoices, personalVoiceKey, personalVoiceContext } from '../../companion/app/personal-voice.mjs';
import { createQqCommands, parseQqCommand } from '../../companion/app/qq-commands.mjs';
import { deliverManualVoiceReply } from '../../companion/app/reply-voice.mjs';
import { createVoiceReplyModes } from '../../companion/app/voice-reply-mode.mjs';
import { createVoiceClient } from '../../companion/app/voice-client.mjs';
const sha = value => createHash('sha256').update(value).digest('hex');
const a = { accountId: 'bot-a', histKey: 'qq:111111' }, b = { accountId: 'bot-a', histKey: 'qq:222222' };
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'personal-voice-'));
  t.after(() => { assert.ok(path.basename(root).startsWith('personal-voice-')); fs.rmSync(root, { recursive: true, force: true }); });
  const ids = ['library-shaonv-20261130','spoken-sweet-v2-20261130','spoken-casual-v2-20261130','library-yujie-20261130','library-shaoyu-20261130'];
  const labels = ['少女·元气','软甜贴耳','清糯日常','御姐·温润','少御·清柔'];
  const profile = { schemaVersion: 2, mode: 'selectable', switchingEnabled: true, revision: 14,
    activeAuthorization: { type: 'user-requested-style' }, voices: ids.map((id,i) => ({ id, label: labels[i], sha256: sha(id), enabled: true, technicalVerified: true,
      deliveryInstructions: { chat: 'fixture-' + i } })), voice: { id: ids[0], sha256: sha(ids[0]), label: labels[0] } };
  const file = path.join(root, 'personal-voices.json');
  const create = io => createPersonalVoices({ file, getProfile: () => structuredClone(profile), io });
  const personal = create();
  const library = { list: () => ({ currentId: ids[0], revision: 14, voices: profile.voices.map(v => ({ ...v, available: true, previewAvailable: true })) }),
    sample: id => Buffer.from('RIFFxxxxWAVE' + id), select: () => { throw Error('Global selection must never change'); } };
  const modes = createVoiceReplyModes({ file: path.join(root,'modes.json') });
  const commands = createQqCommands({ library, personalVoices: personal, modes,
    runtimeStatus: () => ({ enabled: true, speech: { identityVerified: true, engineFiles: { ready: true } }, queue: { active: false, waiting: 0 } }) });
  const args = scope => ({ owner: false, allowed: () => true, canVoice: () => true, canUse: () => true, scope });
  return { root, file, personal, create, profile, library, modes, commands, args };
}

test('explicitly selecting the current default pins the choice across later default changes', t => {
  const f = fixture(t), chosen = f.personal.profile(a);
  const saved = f.personal.select(a, chosen.voice.id, { expectedRevision: chosen.revision });
  assert.equal(saved.personalRevision, 1);
  const originalFile = fs.readFileSync(f.file, 'utf8');
  assert.equal(f.personal.select(a, chosen.voice.id, { expectedRevision: saved.revision }).revision, saved.revision);
  assert.equal(fs.readFileSync(f.file, 'utf8'), originalFile);
  f.profile.voice = { ...f.profile.voices[3] }; f.profile.revision++;
  assert.equal(f.personal.profile(a).voice.id, chosen.voice.id);
  assert.equal(f.personal.profile(b).voice.id, f.profile.voices[3].id);
});
test('current personal voice context reflects persisted selection rather than a global default or old command result', t => {
  const f = fixture(t);
  f.personal.select(a, f.profile.voices[3].id, { expectedRevision: f.personal.profile(a).revision });
  const note = personalVoiceContext(a, f.personal.profile);
  assert.match(note, /御姐·温润/u); assert.match(note, /"personallySelected":true/);
  assert.doesNotMatch(note, /少女·元气/u);
  assert.match(personalVoiceContext(a, () => { throw Error(); }), /不能断言切换成功或失败/u);
  assert.equal(personalVoiceContext(null), '');
});
test('two friends and a second bot persist independent choices without modifying the default', t => {
  const f = fixture(t), original = structuredClone(f.profile);
  f.personal.select(a,f.profile.voices[3].id,{expectedRevision:f.personal.profile(a).revision});
  f.personal.select(b,f.profile.voices[1].id,{expectedRevision:f.personal.profile(b).revision});
  assert.equal(f.create().profile(a).voice.label,'御姐·温润'); assert.equal(f.create().profile(b).voice.label,'软甜贴耳');
  assert.equal(f.create().profile({...a,accountId:'bot-b'}).voice.label,'少女·元气');
  assert.deepEqual(f.profile,original); assert.ok(!fs.readFileSync(f.file,'utf8').includes('111111'));
});

test('invalid, denied, stale and failed writes preserve the last confirmed personal selection', t => {
  const f = fixture(t), revision=f.personal.profile(a).revision;
  assert.throws(()=>f.personal.select(a,'unknown',{expectedRevision:revision}));
  assert.throws(()=>f.personal.select(a,f.profile.voices[1].id,{expectedRevision:revision,allowed:()=>false}));
  f.personal.select(a,f.profile.voices[1].id,{expectedRevision:revision});
  assert.throws(()=>f.personal.select(a,f.profile.voices[2].id,{expectedRevision:revision}));
  const io={...fs,renameSync(){throw Error('Synthetic rename failure');}};
  assert.throws(()=>f.create(io).select(a,f.profile.voices[2].id,{expectedRevision:f.personal.profile(a).revision}),/Synthetic/);
  assert.equal(f.personal.profile(a).voice.id,f.profile.voices[1].id);
  fs.writeFileSync(f.file,'broken'); assert.throws(()=>f.personal.profile(a));
});

test('QQ number and name choices work for friends; preview and menus leave every selection untouched', async t => {
  const f=fixture(t);
  assert.match((await f.commands.run(parseQqCommand('/音色 4'),f.args(a))).text,/御姐/);
  assert.match((await f.commands.run(parseQqCommand('切换音色 少御'),f.args(b))).text,/少御/);
  const before=fs.readFileSync(f.file,'utf8');
  const result=await f.commands.run(parseQqCommand('/试听 1'),f.args(a)); assert.ok(Buffer.isBuffer(result.sample));
  assert.match((await f.commands.run(parseQqCommand('音色'),f.args(a))).text,/当前：御姐/);
  assert.equal(fs.readFileSync(f.file,'utf8'),before);
  await f.commands.run(parseQqCommand('/语音'),f.args(a));
  assert.equal(f.modes.get(a).mode,'voice'); assert.equal(f.modes.get(b).mode,'text');
  assert.match((await f.commands.run(parseQqCommand('帮助'),f.args(b))).text,/朋友各选各的/);
});

test('direct command parser excludes quotations and keeps explicit image requests on their existing path', () => {
  for(const text of ['他说“/音色 4”','`/音色 4`','/音色 4\n其他内容','如何切换音色']) assert.equal(parseQqCommand(text),null);
  assert.equal(parseQqCommand('/画图 蓝发角色').kind,'rewrite');
  assert.equal(parseQqCommand('/画图教程').kind,'notice');
  assert.equal(parseQqCommand('/回复 简短').text,'以后回复简短一点');
});

test('natural mode requests save scoped settings and current voice queries read the saved selection', async t => {
  const f = fixture(t);
  for (const text of ['语音聊', '换语音聊吧', '我们语音聊天']) {
    const command = parseQqCommand(text);
    assert.deepEqual(command, { kind: 'mode', mode: 'voice' });
    await f.commands.run(command, f.args(a)); assert.equal(f.modes.get(a).mode, 'voice');
  }
  for (const text of ['打字聊', '我们打字聊吧', '改用打字聊', '文字聊天', '打字']) {
    const command = parseQqCommand(text);
    assert.deepEqual(command, { kind: 'mode', mode: 'text' });
    await f.commands.run(command, f.args(a)); assert.equal(f.modes.get(a).mode, 'text');
  }
  for (const text of ['他说打字聊', '如果打字聊', '如何打字聊', '打字聊，顺便介绍电影', '这次用文字']) assert.equal(parseQqCommand(text), null);
  await f.commands.run(parseQqCommand('/音色 4'), f.args(a));
  for (const text of ['现在是什么音色？', '音色切换成功了吗？']) {
    assert.equal(parseQqCommand(text)?.kind, 'voice-status');
    assert.match((await f.commands.run(parseQqCommand(text), f.args(a))).text, /已保存的音色是「御姐/u);
  }
  assert.equal(f.modes.get(b).mode, 'text');
});

test('delivery sends the chosen personal identity and another friend changing voice cannot invalidate it', async t => {
  const f=fixture(t); f.personal.select(a,f.profile.voices[3].id,{expectedRevision:f.personal.profile(a).revision});
  let sent=0;
  const result=await deliverManualVoiceReply({histKey:a.histKey,userText:'发句语音',replyText:'嗯，我在呢。',requested:true,
    verifySpeech: async () => ({ state: 'matched' }),
    getSettings:()=>({enabled:true,delivery:'chat',maxChars:120,timeoutMs:1000}),getProfile:()=>f.personal.profile(a),
    synthesize:async (_text,options)=>{
      assert.equal(options.voiceProfile.voice.id,f.profile.voices[3].id);
      f.personal.select(b,f.profile.voices[1].id,{expectedRevision:f.personal.profile(b).revision});
      return {savedVoice:options.voiceProfile.voice,selectionRevision:options.voiceProfile.revision,audio:'fixture.wav',jobId:'fixture'};
    },encode:async()=>({silk:Buffer.from('fixture'),durationMs:1000}),sendVoice:async()=>{sent++;return{ok:true,messageId:1};}});
  assert.equal(result.state,'sent'); assert.equal(sent,1);
});

test('own voice changing during synthesis prevents stale audio from being sent', async t => {
  const f=fixture(t); let sent=0;
  const result=await deliverManualVoiceReply({histKey:a.histKey,userText:'语音回复',replyText:'嗯，我在呢。',requested:true,
    verifySpeech: async () => ({ state: 'matched' }),
    getSettings:()=>({enabled:true,delivery:'chat',maxChars:120,timeoutMs:1000}),getProfile:()=>f.personal.profile(a),
    synthesize:async(_text,options)=>{const p=options.voiceProfile; f.personal.select(a,f.profile.voices[3].id,{expectedRevision:p.revision});
      return{savedVoice:p.voice,selectionRevision:p.revision,audio:'fixture.wav'};},
    encode:async()=>({}),sendVoice:async()=>{sent++;return{ok:true,messageId:1};}});
  assert.equal(result.state,'text'); assert.equal(sent,0);
});

test('actual Python policy agrees with JavaScript scopes, revisions and individual delivery instructions', t => {
  const f=fixture(t); f.personal.select(a,f.profile.voices[3].id,{expectedRevision:f.personal.profile(a).revision});
  const selected=f.personal.profile(a);
  fs.writeFileSync(path.join(f.root,'voice-profile.json'),JSON.stringify(f.profile));
  const request={id:selected.voice.id,sha256:selected.voice.sha256,revision:selected.revision,scope:personalVoiceKey(a)};
  const code=`import json,sys\nfrom pathlib import Path\nsys.path.insert(0,sys.argv[1])\nfrom voice_policy import require_reviewed_voice,require_selected_request,voice_delivery_instruction\nr=json.load(sys.stdin)\np=Path(sys.argv[2])\nv={k:r[k] for k in ('id','sha256')}\nrequire_reviewed_voice(v,profile_file=p,expected=r)\nassert require_selected_request(v,r,p)==r['revision']\nassert voice_delivery_instruction(v,'chat','wrong',p,expected=r)=='fixture-3'\nr['scope']='f'*64\ntry:\n require_reviewed_voice(v,profile_file=p,expected=r)\nexcept ValueError:\n pass\nelse:\n raise AssertionError('foreign scope accepted')\nprint('Python personal voice policy passed')`;
  const result=spawnSync(path.resolve('companion/app/voice-engine/env/python.exe'),['-B','-c',code,path.resolve('companion/app/voice-engine'),path.join(f.root,'voice-profile.json')],
    {input:JSON.stringify(request),encoding:'utf8',windowsHide:true});
  assert.equal(result.status,0,result.stderr); assert.match(result.stdout,/policy passed/);
});

test('single-job and resident clients forward two queued personal identities to their actual child processes', async t => {
  const f=fixture(t), worker=path.join(f.root,'worker.py');
  fs.writeFileSync(worker,`import json,sys\nfrom pathlib import Path\ndef run(r):\n e=r['expectedVoice']\n root=Path.cwd()/'breeze'\n out=root/'output'/('app-job-'+r['jobId'])\n out.mkdir(parents=True)\n audio=out/'sample.wav'\n audio.write_bytes(b'fixture')\n record={'text':r['text'],'audio':str(audio),'voiceMode':'saved-reference','savedVoice':{k:e[k] for k in ('id','sha256')},'selectionRevision':e['revision']}\n result={'ok':True,'jobId':r['jobId'],'record':record}\n (root/'jobs'/r['jobId']/'result.json').write_text(json.dumps(result),encoding='utf-8')\n print(json.dumps(result),flush=True)\nif sys.argv[1:] and sys.argv[1]=='single':\n run(json.load(sys.stdin))\nelse:\n for line in sys.stdin:\n  run(json.loads(line))\n`);
  f.personal.select(a,f.profile.voices[3].id,{expectedRevision:f.personal.profile(a).revision});
  f.personal.select(b,f.profile.voices[1].id,{expectedRevision:f.personal.profile(b).revision});
  const python=path.resolve('companion/app/voice-engine/env/python.exe');
  const single=path.join(f.root,'single.py');
  fs.writeFileSync(single,fs.readFileSync(worker,'utf8').replace("if sys.argv[1:] and sys.argv[1]=='single':","if True:"));
  for(const resident of [false,true]) {
    const client=createVoiceClient({engineDir:f.root,python,worker:single,residentWorker:worker,resident,idleTimeoutMs:5000});
    const [first,second]=await Promise.all([client.synthesize('first',{voiceProfile:f.personal.profile(a)}),client.synthesize('second',{voiceProfile:f.personal.profile(b)})]);
    assert.equal(first.savedVoice.id,f.profile.voices[3].id);assert.equal(second.savedVoice.id,f.profile.voices[1].id);
    await new Promise(resolve=>setImmediate(resolve)); await client.close();
  }
});
