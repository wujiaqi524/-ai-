import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createQzoneTick } from '../qzone.mjs';
import { qzoneDeclined, publicShareCandidate, generateQzoneHeadsUp, decideQzoneShare, shouldRequestQzonePlan } from '../qzone-sharing.mjs';
globalThis.fetch=()=>{throw Error('No real transport permitted');};
const candidate={content:'我喜欢大海的蓝色',imageDescription:'蓝发鲸鱼女孩在海边'};
assert.equal(shouldRequestQzonePlan([],[]),false,'empty themes need no model call');
assert.equal(shouldRequestQzonePlan(['自然与想象中的风景'],['自然与想象中的风景']),false,'same topic is considered once');
assert.equal(shouldRequestQzonePlan(['猫咪与可爱的小动物'],['自然与想象中的风景']),true,'a new topic gets a fresh decision');
assert.equal(shouldRequestQzonePlan(['自然与想象中的风景'],['自然与想象中的风景'],{invitation:true}),true,'explicit invitations bypass topic de-duplication');
assert.equal(shouldRequestQzonePlan([],[],{pendingShare:true}),true,'pending share decisions bypass topic de-duplication');
const stream=value=>async function*(options){assert.ok(!options.system.includes('PRIVATE_FIXTURE'));yield {type:'text-delta',text:JSON.stringify(value)};};
assert.equal(await generateQzoneHeadsUp(stream({reply:'这张海边的图真好看，我有点想留在空间里'}),{},'',candidate),'这张海边的图真好看，我有点想留在空间里');
await assert.rejects(()=>generateQzoneHeadsUp(stream({reply:'我已经发好了，你快看'}),{},'',candidate));
await assert.rejects(()=>generateQzoneHeadsUp(stream({reply:'可以让我发吗？'}),{},'',candidate));
assert.deepEqual(await decideQzoneShare(stream({decision:'publish'}),{},'',{candidate}),{decision:'publish'});
assert.deepEqual(await decideQzoneShare(()=>{throw Error('No model call after refusal');},{},'',{candidate,declined:true}),{decision:'skip'});
assert.ok(qzoneDeclined([{role:'user',content:'先别发',ts:110}],100));
assert.ok(!qzoneDeclined([{role:'user',content:'先别发',ts:90}],100));
assert.ok(!qzoneDeclined([{role:'user',content:'先别发',ts:110},{role:'user',content:'去发吧',ts:120}],100));
assert.ok(!qzoneDeclined([{role:'user',content:'先别发是什么意思',ts:110}],100));

for(const scenario of ['publish','skip','deferred','notice-unconfirmed','post-unconfirmed','image-changed','mismatch']) {
  let state={},drafts=0,notices=0,publishes=0,phase=0;
  const bodies=[];
  const baseBytes=Buffer.from('SYNTHETIC_IMAGE_BYTES');
  const tick=createQzoneTick({now:()=>200,readState:()=>structuredClone(state),saveState:value=>{state=structuredClone(value);},readRequest:()=>null,log(){},
    engineStatus:()=>({available:true}),generateImage:async()=>({file:'E:/fixture.png',bytes:baseBytes}),describeImage:async()=>candidate.imageDescription,
    readImage:()=>baseBytes,fingerprint:async()=>({sha256:scenario==='image-changed'&&phase===2?'changed':'fixture'}),matchImage:async()=>scenario!=='mismatch',
    announceThought:async()=>{notices++;return scenario==='deferred'&&notices===1?{deferred:true}:scenario==='notice-unconfirmed'?{announced:false}:{announced:true,messageId:123};},
    fetch:async(url,options)=>{
      if(url.endsWith('/qzone-draft')) {
        drafts++;const body=JSON.parse(options.body);bodies.push(body);
        const value=body.pendingShare?{decision:scenario==='skip'?'skip':'publish',consideredThrough:100}:body.lastConsideredAt>=100?{reply:'[skip]',consideredThrough:100}:{reply:candidate.content,imageMode:'generate',imagePrompt:'fixture scene',consideredThrough:100};
        return {ok:true,json:async()=>({ok:true,value})};
      }
      assert.ok(url.endsWith('/send_qzone_msg'));publishes++;
      assert.equal(JSON.parse(options.body).content,candidate.content);
      return {ok:true,json:async()=>({retcode:0,data:scenario==='post-unconfirmed'?{}:{tid:'CONFIRMED_FIXTURE'}})};
    },
  });
  phase=1;await tick();
  assert.equal(publishes,0,'first opportunity must never publish '+scenario);
  assert.equal(state.lastConsideredAt,100,'consume the considered chat even without a post');
  if(scenario==='notice-unconfirmed'||scenario==='mismatch') {assert.ok(!state.pendingShare);continue;}
  if(scenario==='deferred') {assert.equal(state.pendingShare.announced,false);await tick();assert.equal(drafts,1);assert.equal(publishes,0);}
  assert.equal(state.pendingShare.announced,true);
  phase=2;await tick();
  assert.equal(publishes,['publish','deferred','post-unconfirmed'].includes(scenario)?1:0,scenario);
  assert.equal(state.pendingShare,null,scenario);
  assert.equal(state.todayCount,['publish','deferred'].includes(scenario)?1:undefined,scenario);
  await tick();assert.equal(publishes,['publish','deferred','post-unconfirmed'].includes(scenario)?1:0,'same chat is not retried '+scenario);
}

let invite={id:'fixture-invite-0001',createdAt:100,status:'pending',invitation:'fixture invitation'},noteCalls=0,qzoneCalls=0;
const declineTick=createQzoneTick({now:()=>200,readState:()=>({}),saveState(){},readRequest:()=>invite,settleRequest:(request,status,details={})=>{invite={...request,...details,status};},log(){},
  fetch:async(url,options)=>{
    if(url.endsWith('/qzone-draft')) return {ok:true,json:async()=>({ok:true,value:{reply:'[skip]',consideredThrough:101,consideredThemes:['电影与故事']}})};
    if(url.endsWith('/qzone-decision-note')) {noteCalls++;const body=JSON.parse(options.body);assert.equal(body.id,invite.id);return {ok:true,json:async()=>({ok:true,value:{sent:true,messageId:456}})};}
    qzoneCalls++;throw Error('No Qzone publication is expected for a declined invitation');
  },
});
await declineTick();
assert.equal(invite.status,'declined');assert.equal(invite.decisionNotice,'sent');assert.equal(invite.decisionMessageId,456);assert.equal(noteCalls,1);assert.equal(qzoneCalls,0,'a declined invitation never reaches Qzone publish');

const source=fs.readFileSync('E:/NimuQDock-dsh/companion/dsh-home/profiles/web/node_modules/dsh-self/lib/index.js','utf8');
const first=source.indexOf("                                    case 'qzone-announce': {");
const last=source.indexOf("                                    case 'qzone-decision-note': {",first);
const block=source.slice(first,last).replace(/^\s*case 'qzone-announce': \{/u,'').replace(/\}\s*$/u,'');
for(const scenario of ['confirmed','pending-chat','new-input','unconfirmed','already-confirmed']) {
  let sends=0,records=0,output,generated=0;
  const rows=[{role:'user',content:'old fixture',ts:100},{role:'assistant',content:'old answer',ts:101}];
  if(scenario==='pending-chat') rows.push({role:'user',content:'pending fixture',ts:102});
  if(scenario==='already-confirmed') rows.push({role:'assistant',qzoneNoticeId:'fixture-notice-0001',messageId:123});
  const hist=new Map([['qq:111111',rows],['qq:222222',[{role:'user',content:'PRIVATE_FIXTURE'}]]]);
  const context={readBody:async()=>({...candidate,id:'fixture-notice-0001',since:100,to:'222222'}),req:{},res:{},
    fs:{readFileSync:path=>path.endsWith('users.json')?JSON.stringify({owner:'111111'}):'persona fixture'},chatHists:hist,chatAgents:[{id:'fixture-agent'}],chatBusy:new Set(),
    qzoneDeclined,publicShareCandidate,generateQzoneHeadsUp:async()=>{generated++;if(scenario==='new-input') rows.push({role:'user',content:'new fixture',ts:103});return '我有点想把这张海边的图留在空间里';},
    boundedStream(){},ctx:{llm:{stream(){}}},resolveModel:()=>({}),qqAccounts:[{enabled:true,apiBase:'http://fixture.invalid',accessToken:'FIXTURE_ONLY'}],
    fetch:async(url,options)=>{sends++;assert.equal(JSON.parse(options.body).user_id,111111);assert.ok(url.startsWith('http://fixture.invalid'));return {ok:true,json:async()=>({retcode:0,data:scenario==='unconfirmed'?{}:{message_id:123}})};},
    json:(res,status,value)=>{output=value;},trimHistory:r=>r,persistChatHist(){records++;},qqSoul:{recordReply(){}},REPLY_POLICY:'fixture',AbortSignal,Date,
  };
  if(scenario==='unconfirmed') await assert.rejects(()=>vm.runInNewContext('(async()=>{'+block+'})()',context),/unconfirmed/);
  else await vm.runInNewContext('(async()=>{'+block+'})()',context);
  assert.equal(sends,['confirmed','unconfirmed'].includes(scenario)?1:0,scenario);
  assert.equal(records,scenario==='confirmed'?1:0,scenario);
  if(scenario==='confirmed') {assert.equal(output.value.announced,true);assert.equal(hist.get('qq:111111').at(-1).messageId,123);}
  if(scenario==='new-input'||scenario==='pending-chat') assert.equal(output.value.deferred,true);
  if(scenario==='already-confirmed') {assert.equal(output.value.alreadyConfirmed,true);assert.equal(generated,0);}
}
const decisionStart=source.indexOf("                                    case 'qzone-decision-note': {");
const decisionEnd=source.indexOf("                                    case 'qzone-draft': {",decisionStart);
const decisionBlock=source.slice(decisionStart,decisionEnd).replace(/^\s*case 'qzone-decision-note': \{/u,'').replace(/\}\s*$/u,'');
for(const scenario of ['confirmed','pending-chat','already-confirmed','already-explained','owner-declined','unconfirmed']) {
  let sends=0,records=0,output;
  const rows=[{role:'assistant',content:'original fixture answer',ts:101}];
  if(scenario==='pending-chat') rows.push({role:'user',content:'another fixture message',ts:102});
  if(scenario==='already-confirmed') rows.push({role:'assistant',content:'这次我决定先不发空间啦。',ts:102,qzoneDecisionId:'fixture-note-0001',messageId:123});
  if(scenario==='already-explained') rows.push({role:'assistant',content:'这次我决定先不发空间啦。',ts:102});
  if(scenario==='owner-declined') rows.push({role:'user',content:'先别发空间',ts:102});
  const hist=new Map([['qq:111111',rows],['qq:222222',[{role:'user',content:'PRIVATE_FIXTURE'}]]]);
  const context={readBody:async()=>({id:'fixture-note-0001',since:100}),req:{},res:{},
    fs:{readFileSync:path=>path.endsWith('users.json')?JSON.stringify({owner:'111111',agents:{'111111':'fixture-agent'}}):'fixture'},
    chatHists:hist,chatAgents:[{id:'fixture-agent'}],chatBusy:new Set(),qqDeclined:qzoneDeclined,qzoneDeclined,
    readQzoneRequest:()=>({id:'fixture-note-0001',createdAt:100,status:'declined',decisionNotice:'pending'}),
    qqAccounts:[{enabled:true,apiBase:'http://fixture.invalid'}],AbortSignal,Date,REPLY_POLICY:'fixture',
    fetch:async(url,options)=>{sends++;assert.ok(url.endsWith('/send_private_msg'));assert.equal(JSON.parse(options.body).user_id,111111);return {ok:true,json:async()=>scenario==='unconfirmed'?{retcode:1}:{retcode:0,data:{message_id:456}}};},
    json:(res,status,value)=>{output=value;},trimHistory:r=>r,persistChatHist(){records++;},qqSoul:{recordReply(){}},console:{log(){}},
  };
  await vm.runInNewContext('(async()=>{'+decisionBlock+'})()',context);
  assert.equal(sends,['confirmed','unconfirmed'].includes(scenario)?1:0,scenario);
  assert.equal(records,scenario==='confirmed'?1:0,scenario);
  if(scenario==='confirmed') {assert.equal(output.value.sent,true);assert.equal(hist.get('qq:111111').at(-1).qzoneDecisionId,'fixture-note-0001');}
  if(scenario==='pending-chat') assert.equal(output.value.deferred,true);
  if(['already-confirmed','already-explained','owner-declined'].includes(scenario)) assert.equal(output.value.suppressed||output.value.alreadyConfirmed,true,scenario);
  if(scenario==='unconfirmed') assert.equal(output.value.unconfirmed,true);
}
const sinceStart=source.indexOf('                                        const since = Math.max(Number(body.lastPostAt)');
const sinceEnd=source.indexOf('                                        if (body.pendingShare)',sinceStart);
const delta=vm.runInNewContext(source.slice(sinceStart,sinceEnd)+'\n({freshHistory,consideredThrough,themes})',{
  body:{lastPostAt:50,lastPublishedAt:120,lastConsideredAt:150},users:{owner:'111111'},
  chatHists:new Map([['qq:111111',[{role:'user',content:'already considered',ts:140},{role:'user',content:'new public-safe theme',ts:160}]],['qq:222222',[{role:'user',content:'PRIVATE_FIXTURE',ts:170}]]]),
  publicThemes:rows=>rows.map(row=>row.content),
});
assert.equal(delta.consideredThrough,160);assert.equal(delta.freshHistory.length,1);assert.equal(delta.themes[0],'new public-safe theme');
console.log('PASS: thought precedes any post; later independent publish/skip needs no approval; ordinary chat defers notice; same chat considered once; no retry after uncertain deliveries; pending picture immutable; notice owner-only/deduplicated/confirmed before history, stale notice cancelled for new input; private records stay isolated. All transports mocked.');
