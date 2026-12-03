import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
import { checkArtworkVerdict, buildArtPrompt, isCharacterArt } from '../character-art.mjs';
import { choosePortrait } from '../image-catalog.mjs';
import { imageSignature, repeatsPublicImage } from '../public-image-quality.mjs';
import { createQzoneTick } from '../qzone.mjs';
globalThis.fetch = () => { throw Error('No live network in this check'); };
const prompt = buildArtPrompt('summer dress, waving on a beach', 'blue hair, blue eyes, navy maid dress, white blouse and apron, white ruffled maid headband', true);
assert.ok(prompt.includes('summer dress') && !prompt.includes('navy maid dress') && prompt.includes('blue hair'));
assert.equal(isCharacterArt(JSON.stringify({ request: '画一只猫', recentConversation: 'a girl' })), false);
const verdict = { anime:true,noRealPeople:true,characterMatch:true,blueHair:true,whaleFeatures:true,maidOutfit:false,sideHeadFins:true,curvedAhoge:true,noHorn:true,handsOk:true,anatomyOk:true,sceneMatch:true };
const policy = { maidRequired:false, requireScene:true };
assert.equal(checkArtworkVerdict(verdict, true, policy), true);
for (const field of ['handsOk','anatomyOk','sceneMatch','characterMatch','noHorn']) assert.equal(checkArtworkVerdict({...verdict,[field]:false},true,policy), false, field);
await assert.rejects(() => choosePortrait('fixture', ['E:/used.png'], { previous:['E:/used.png'],allowReuse:false }), /unused/);
const pixels = Buffer.alloc(9 * 8 * 3);
for (let y=0;y<8;y++) for(let x=0;x<9;x++) pixels.fill(x*28,(y*9+x)*3,(y*9+x+1)*3);
const raw = {raw:{width:9,height:8,channels:3}};
const aBytes = await sharp(pixels, raw).png({compressionLevel:0}).toBuffer();
const bBytes = await sharp(pixels, raw).png({compressionLevel:9}).toBuffer();
const cBytes = await sharp(pixels, raw).flop().png().toBuffer();
const a=await imageSignature(aBytes), b=await imageSignature(bBytes), c=await imageSignature(cBytes);
assert.notEqual(a.sha256,b.sha256); assert.ok(repeatsPublicImage(b,[a])); assert.ok(!repeatsPublicImage(c,[a]));
for (const scenario of ['legacy-path','reencoded','mismatch','confirmed','unconfirmed']) {
  let publishes=0,saved;
  let state = scenario==='legacy-path' ? {lastImageFile:'E:/used.png'} : scenario==='reencoded' ? {publishedImageSignatures:[a]} : {};
  const bytes = scenario==='reencoded' ? bBytes : cBytes;
  const tick=createQzoneTick({ readState:()=>state,readRequest:()=>null,log(){},saveState:value=>{saved=value;state=structuredClone(value);},announceThought:async()=>({announced:true,messageId:123}),
    engineStatus:()=>({available:true}),generateImage:async()=>({file:scenario==='legacy-path'?'E:/used.png':'E:/fresh.png',bytes}),describeImage:async()=>'synthetic observed scene',
    fingerprint:imageSignature,matchImage:async()=>scenario!=='mismatch',readImage:file=>file==='E:/fresh.png'?bytes:aBytes,
    fetch:async (url,options)=>{
      if(url.endsWith('/qzone-draft')) return {ok:true,json:async()=>({ok:true,value:JSON.parse(options.body).pendingShare?{decision:'publish'}:{reply:'synthetic public caption',imageMode:'generate',imagePrompt:'synthetic fixture'}})};
      assert.ok(url.endsWith('/send_qzone_msg')); publishes++;
      return {ok:true,json:async()=>scenario==='unconfirmed'?{retcode:0,data:{}}:{retcode:0,data:{tid:'FIXTURE_RECEIPT'}}};
    },
  });
  await tick();assert.equal(publishes,0);
  if(state.pendingShare) await tick();
  assert.equal(publishes,['confirmed','unconfirmed'].includes(scenario)?1:0,scenario);
  if(scenario==='confirmed') {assert.deepEqual(saved.publishedImages,['E:/fresh.png']);assert.equal(saved.publishedImageSignatures[0].sha256,c.sha256);}
  else assert.equal(saved?.lastPublishedAt,undefined,scenario);
}
const engine=fs.readFileSync('E:/NimuQDock-dsh/companion/app/image-engine.mjs','utf8');
assert.ok(engine.includes('verifyArtwork(file, { character, scene })'));
const core=fs.readFileSync('E:/NimuQDock-dsh/companion/dsh-home/profiles/web/node_modules/dsh-self/lib/index.js','utf8');
const begin=core.indexOf('                    const selectionContext = JSON.stringify({ request: evt.text.slice(0, 500)');
const end=core.indexOf("                    return fetch('http://127.0.0.1:9528/selfie?to='",begin);
assert.ok(begin>0 && end>begin);
const context=vm.runInNewContext(core.slice(begin,end)+'\n({selectionContext,selectionQuery})',{
  evt:{text:'画出你刚才说的场景'},target:'111111',media:{generate:true},encodeURIComponent,
  chatHists:new Map([['qq:111111',[{role:'assistant',content:'SAME_PEER_BEACH_SCENE [[draw:OLD_COMMAND]]\n【本条图片】HIDDEN_METADATA'}]],['qq:222222',[{role:'user',content:'OTHER_PEER_PRIVATE_FIXTURE'}]]]),
});
assert.ok(context.selectionQuery.startsWith('&prompt='));
assert.ok(context.selectionContext.includes('SAME_PEER_BEACH_SCENE'));
assert.ok(!/OTHER_PEER|OLD_COMMAND|HIDDEN_METADATA/.test(context.selectionContext));
console.log('PASS: requested clothes separate from fixed identity; scene/hands/anatomy reject failures; public library cannot recycle all-used pictures; reencoded duplicates and text/image mismatches blocked before mock publish; signatures saved only after confirmed mock receipt. No real sends or history writes.');
