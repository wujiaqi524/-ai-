// Normal opportunities only: the model decides, without hour/count gates.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { readQzoneRequest, settleQzoneRequest, publicInvitation } from './qzone-requests.mjs';
import { choosePortrait, describeLocalImage } from './image-catalog.mjs';
import { generateLocalImage, imageEngineStatus } from './image-engine.mjs';
import { isCharacterArt } from './character-art.mjs';
import { imageSignature, repeatsPublicImage, publicImageMatches } from './public-image-quality.mjs';
import { QZONE_REVIEW_FILE } from './qzone-review.mjs';
import { QZONE_SHARE_POLICY } from './qzone-sharing.mjs';
const ROOT = 'E:\\NimuQDock-dsh\\companion\\app';
const STATE = path.join(ROOT, 'qzone-state.json');
const LOG = path.join(ROOT, 'logs', 'qzone.log');
const PORTRAITS = 'E:\\NimuQDock-dsh\\companion\\portrait';
export const QZONE_CONFIG = { tickMinutes: 5, ugcRight: 1 };
function log(message) { fs.appendFileSync(LOG, `${new Date().toISOString()} ${message}\n`, 'utf8'); }
function readState() { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; } }
function saveState(value) { fs.writeFileSync(STATE, JSON.stringify(value, null, 2), 'utf8'); }
async function pickImage(content, previous = []) {
  const files = fs.readdirSync(PORTRAITS, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(png|jpe?g|webp)$/i.test(entry.name))
    .map((entry) => path.join(PORTRAITS, entry.name))
    .filter((file) => fs.statSync(file).size > 15000);
  return files.length ? choosePortrait('为这条公开动态选择贴合内容的角色图片：' + content, files, { previous, allowReuse: false }) : null;
}
export function createQzoneTick(overrides = {}) {
  const deps = { fetch: globalThis.fetch, now: Date.now, random: Math.random, readState, saveState, log,
    readRequest: readQzoneRequest, settleRequest: settleQzoneRequest, pickImage,
    generateImage: generateLocalImage, describeImage: describeLocalImage, engineStatus: imageEngineStatus,
    readImage: (file) => fs.readFileSync(file), fingerprint: imageSignature, matchImage: publicImageMatches, ...overrides };
  let busy = false;
  async function draft(state, invitation, pendingShare = null) {
    const response = await deps.fetch('http://127.0.0.1:3081/self/api/qzone-draft', {
      method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({recent:state.recent??[],lastContent:state.lastContent,lastPostAt:state.lastPostAt,lastPublishedAt:state.lastPublishedAt,lastConsideredAt:state.lastConsideredAt,lastConsideredThemes:state.lastConsideredThemes??[],invitation:publicInvitation(invitation),pendingShare:pendingShare?{content:pendingShare.content,imageDescription:pendingShare.imageDescription,sourceThrough:pendingShare.sourceThrough}:null}),signal:AbortSignal.timeout(90000),
    });
    const result=await response.json();
    if(!response.ok || result.ok!==true) throw Error('public draft unavailable');
    return result.value;
  }
  async function announce(pending) {
    if(deps.announceThought) return deps.announceThought(pending);
    const response=await deps.fetch('http://127.0.0.1:3081/self/api/qzone-announce',{
      method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:pending.id,content:pending.content,imageDescription:pending.imageDescription,since:pending.sourceThrough}),signal:AbortSignal.timeout(90000),
    });
    const result=await response.json();
    if(!response.ok || result.ok!==true) throw Error('Share thought not confirmed; publish skipped');
    return result.value;
  }
  async function notifyDeclined(invitation) {
    const current=deps.readRequest();
    if(!current || current.id!==invitation.id || current.status!=='declined' || current.decisionNotice!=='pending') return;
    try {
      const response=await deps.fetch('http://127.0.0.1:3081/self/api/qzone-decision-note',{
        method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:invitation.id,since:invitation.createdAt}),signal:AbortSignal.timeout(15000),
      });
      const result=await response.json(),value=result.value??{};
      if(!response.ok || result.ok!==true) throw Error('decline note not confirmed');
      if(value.deferred) return;
      const decisionNotice=value.sent?'sent':value.suppressed?'suppressed':'unconfirmed';
      deps.settleRequest(current,'declined',{decisionNotice,...(value.messageId!=null?{decisionMessageId:value.messageId}:{})});
    } catch {
      deps.settleRequest(current,'declined',{decisionNotice:'unconfirmed'});
      deps.log('decline note delivery unconfirmed; no retry');
    }
  }
  async function settleDeclined(invitation, ownerDeclined=false) {
    if(!invitation) return;
    deps.settleRequest(invitation,'declined',{decisionNotice:ownerDeclined?'suppressed':'pending'});
    if(!ownerDeclined) await notifyDeclined(invitation);
  }
  async function checkedPicture(picture, content, state) {
    const file=picture?.file, imageDescription=picture?.description;
    if(!file || !imageDescription) throw Error('No understood matching picture; publish skipped');
    const usedFiles=[...new Set([...(state.publishedImages??[]),...(state.recentImages??[]),...(state.recent??[]).map(post=>post.imageFile).filter(Boolean),state.lastImageFile].filter(Boolean))];
    if(usedFiles.includes(file)) throw Error('Previously published picture; publish skipped');
    const bytes=picture.bytes??deps.readImage(file),signature=await deps.fingerprint(bytes);
    const previousSignatures=[...(state.publishedImageSignatures??[])];
    for(const oldFile of usedFiles) {
      try { const old=await deps.fingerprint(deps.readImage(oldFile));if(!previousSignatures.some(known=>known.sha256===old.sha256)) previousSignatures.push(old); } catch {}
    }
    if(repeatsPublicImage(signature,previousSignatures)) throw Error('Duplicate or nearly identical picture; publish skipped');
    if(!await deps.matchImage(content,imageDescription)) throw Error('Picture does not match public content; publish skipped');
    return {file,imageDescription,bytes,signature,usedFiles,previousSignatures};
  }
  return async function tick() {
    if (busy) return deps.log('skip: previous tick still running');
    busy = true;
    let invitation = null;
    try {
      const now = deps.now();
      const china = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false }).format(new Date(now));
      const today = china.slice(0, 10);
      let state = deps.readState();
      const queued = deps.readRequest();
      if(queued?.status==='declined' && queued.decisionNotice==='pending') {await notifyDeclined(queued);return;}
      if (queued?.status === 'pending') {
        if (now - Number(queued.createdAt) > 24 * 3600_000) deps.settleRequest(queued, 'expired');
        else invitation = queued;
      }
      deps.log(`trigger: natural${invitation ? ' owner-invitation=' + invitation.id : ''}`);
      let pending=state.pendingShare??null;
      if(pending && invitation && pending.invitationId!==invitation.id) {
        state={...state,pendingShare:null};deps.saveState(state);pending=null;
      }
      const considerThrough=value=>{
        const through=Number(value?.consideredThrough)||0;
        const themes=Array.isArray(value?.consideredThemes)?value.consideredThemes:state.lastConsideredThemes??[];
        if(through>Number(state.lastConsideredAt||0)||JSON.stringify(themes)!==JSON.stringify(state.lastConsideredThemes??[])) {state={...state,lastConsideredAt:Math.max(through,Number(state.lastConsideredAt)||0),lastConsideredThemes:themes};deps.saveState(state);}
        return through;
      };
      const noteThought=async()=>{
        const result=await announce(pending);
        if(result?.declined) {state={...state,pendingShare:null};deps.saveState(state);await settleDeclined(invitation,true);return;}
        if(result?.deferred) return deps.log('skip: normal conversation first; keep prepared share thought');
        if(!result?.announced || result.messageId==null) throw Error('Pre-share thought delivery unconfirmed');
        pending={...pending,announced:true,noticeMessageId:result.messageId,announcedAt:deps.now()};
        state={...state,pendingShare:pending};deps.saveState(state);
        deps.log('share thought confirmed; she will decide on a later normal opportunity');
      };
      if(pending && !pending.announced) {await noteThought();return;}
      const plan=await draft(state,invitation,pending);
      const through=considerThrough(plan);
      if(pending) {
        if(plan?.decision!=='publish') {state={...state,pendingShare:null};deps.saveState(state);await settleDeclined(invitation,plan?.ownerDeclined===true);return deps.log('skip: she chose not to publish the announced thought');}
        const checked=await checkedPicture({file:pending.file,description:pending.imageDescription},pending.content,state);
        if(checked.signature.sha256!==pending.signature.sha256) throw Error('Prepared image changed; publish skipped');
        const response=await deps.fetch('http://127.0.0.1:3000/send_qzone_msg',{
          method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({content:pending.content,images:['base64://'+checked.bytes.toString('base64')],ugc_right:QZONE_CONFIG.ugcRight}),signal:AbortSignal.timeout(60000),
        });
        const result=await response.json();
        if(!response.ok || result.retcode!==0 || !result.data?.tid) throw Error('Publish not confirmed; no automatic retry');
        const tid=String(result.data.tid),publishedAt=deps.now();
        deps.saveState({...state,pendingShare:null,lastPostDay:today,todayCount:(state.lastPostDay===today?Number(state.todayCount)||0:0)+1,lastTid:tid,lastContent:pending.content,lastImageDescription:pending.imageDescription,lastImageFile:pending.file,lastPublishedAt:publishedAt,publishedImages:[...checked.usedFiles,pending.file],publishedImageSignatures:[...checked.previousSignatures,checked.signature],recentImages:[...(state.recentImages??[]),pending.file].slice(-3),lastPostAt:publishedAt,recent:[...(state.recent??[]),{tid,content:pending.content,imageDescription:pending.imageDescription,imageFile:pending.file,at:publishedAt,invitationId:pending.invitationId??null}].slice(-5)});
        if(invitation) deps.settleRequest(invitation,'published',{tid});
        return deps.log(`已发布 tid=${tid}`);
      }
      const content=String(plan?.reply??'').trim();
      if(!content || /\[skip\]/i.test(content)) {
        await settleDeclined(invitation,plan?.ownerDeclined===true);
        return deps.log('skip: 她这次不想发');
      }
      if (content.length > 500 || /\[\[|\[pic\]|<think>/i.test(content)) throw new Error('invalid public draft');
      if (content === state.lastContent) return deps.log('skip: identical public draft');
      let picture = null;
      const usedFiles = [...new Set([...(state.publishedImages ?? []), ...(state.recentImages ?? []), ...(state.recent ?? []).map(post => post.imageFile).filter(Boolean), state.lastImageFile].filter(Boolean))];
      if (plan.imageMode === 'portrait') picture = await deps.pickImage(content, usedFiles);
      if (plan.imageMode === 'generate') {
        if (!deps.engineStatus().available) throw Error('Image generator not ready; publish skipped');
        const generated = await deps.generateImage(plan.imagePrompt, { character: isCharacterArt(plan.imagePrompt) });
        picture = { ...generated, description: await deps.describeImage(generated.file) };
      }
      const checked=await checkedPicture(picture,content,state);
      pending={id:crypto.randomUUID(),content,file:checked.file,imageDescription:checked.imageDescription,signature:checked.signature,announced:false,sourceThrough:through||now,createdAt:now,invitationId:invitation?.id??null};
      state={...state,pendingShare:pending};deps.saveState(state);
      await noteThought();
    } catch (error) {
      const current=deps.readState();
      if(current.pendingShare) deps.saveState({...current,pendingShare:null});
      if (invitation) deps.settleRequest(invitation, 'unconfirmed', { error: String(error.message).slice(0, 180) });
      deps.log(`未确认发布: ${error.message}`);
    } finally { busy = false; }
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.length > 2) throw new Error('Only normal scheduling is supported; no forced publishing');
  log('qzone started '+QZONE_SHARE_POLICY+' (thought first, later independent choice, each chat considered once, no cooldown/hour/daily cap)');
  const tick = createQzoneTick();
  fs.watchFile(QZONE_REVIEW_FILE, { interval: 1000 }, (current, previous) => {
    if (current.mtimeMs > previous.mtimeMs) tick().catch(error => log('review error: ' + error.message));
  });
  setInterval(() => { tick().catch((error) => log(`tick error: ${error.message}`)); }, QZONE_CONFIG.tickMinutes * 60_000);
}
