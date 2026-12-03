import { createHash } from 'node:crypto';
import { resolveImageIntent } from './image-intent.mjs';
import { mediaIntent, recentMediaContext, isPhotoFollowup } from './media-intent.mjs';
import { conversationThread } from './conversation-thread.mjs';
import { explicitlyRequestsVoice } from './reply-voice.mjs';
import { voiceModeDirective } from './voice-reply-mode.mjs';
import { resolveImageAdjustment, imageAdjustmentContext } from './image-adjustment.mjs';
import { isImageCapabilityQuestion } from './image-capabilities.mjs';

export const TURN_PLAN_VERSION = 'turn-plan-20261130d';
const none = () => ({ photo: false, generate: false, qzone: false, denied: false, keepActive: false, uncertain: false });
const actionKinds = new Set(['none', 'gallery', 'generate-image', 'voice-reply', 'cancel-task', 'query-task']);
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32);

// Quoted material is conversation evidence, never a direct media instruction.
export function currentActionInput(value) {
  const original = String(value ?? '').split(/\n【本条/u)[0];
  let text = original.replace(/```[\s\S]*?(?:```|$)|“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|"[^"\n]*"|\[CQ:[^\]]*\]/gu, '');
  text = text.split(/[\n，,。；;]/u).filter(line => !/^\s*>/u.test(line)
    && !/^(?:他|她|别人|朋友)(?:刚才|之前|昨天)?说|^引用|^原话/u.test(line.trim())).join('\n').trim();
  // A later explicit correction replaces earlier media instructions in this burst.
  // Keep separate voice and image decisions, so "don't draw; send a photo" works.
  const clauses = text.split(/[\n，,。；;！!]/u).map(c => c.trim()).filter(Boolean);
  let imageStart = 0;
  for (let i = 0; i < clauses.length; i++) {
    if (/^(?:不对|改成|改为|还是|算了|先别|别|不用|不要|取消|停止|只要|只发|仅发|改聊|先聊|聊点别的)/u.test(clauses[i])
      && /图|画|生成|绘制|照片|图库|壁纸|头像|算了|取消|停止|聊/u.test(clauses[i])) imageStart = i;
  }
  const imageText = clauses.slice(imageStart).join('，');
  const technical = /(?:怎么|如何|教程|接口|代码|功能|设置).{0,12}(?:发|画|生成|图片|照片|语音)|(?:图片|语音).{0,8}(?:功能|接口|设置|代码)/u.test(text)
    && !/(?:现在|这次|帮我|给我|请你|你来).{0,8}(?:发|画|生成)/u.test(text);
  const cancel = /^(?:算了|不用了|取消|停止|停下|先不发了|别发了|别画了)[吧呀啊了。！!\s]*$/u.test(text)
    || /(?:取消|停止|别再|不要|不用|先别).{0,6}(?:生成|绘图|画图|画了|发图|发照片|发图片|图片任务)/u.test(imageText);
  return { text, imageText, technical, cancel };
}

// Short progress questions inherit only the current, recent picture topic.
// Explicit picture questions can still refer to an older original task.
function imageProgressInput(input, history, { active, now }) {
  const topic = active || recentMediaContext(history.slice(conversationThread(history, { now }).start), { now }).recentPhoto;
  const clauses = input.imageText.split(/[\n，,。；;！!？?]/u).map(s => s.trim()).filter(Boolean);
  const isQuery = text => !/意思|含义|怎么理解/u.test(text) && (/(?:画|生成)(?:好|完)(?:了)?(?:吗|没有|没)|(?:图|图片|照片|这张|那张).{0,12}(?:进度|怎么样了|好了|好没|出来了|发出来|发了没|完成|到哪一步)|还在画吗|到底有没有开始画|你(?:检查|看一下|确认)(?:下|一下)?(?:是不是真|有没有|是否).{0,6}(?:画|生成)|你(?:不是|刚才不是).{0,10}(?:在画|说要画|答应画)|你.{0,6}(?:已经|正在|还在).{0,4}(?:画|生成).{0,4}(?:吗|没有|没)/u.test(text)
    || (topic && /^(?:(?:那|现在|刚才|这次|目前|已经|到底|你)\s*)*(?:进度(?:怎么样(?:了)?|如何|到哪(?:一步|了))?|怎么样了|到哪一步了?|做到哪了|(?:画|生成|做|弄)?好了?(?:吗|没有|没)|完成了?(?:吗|没有|没)|发出来了?(?:吗|没有|没)|还在(?:画|处理|生成)(?:吗|没)?|能(?:看到|查到)进度吗)[吧呀啊呢嘛\s]*$/u.test(text)));
  return { query: clauses.some(isQuery), actionText: clauses.filter(text => !isQuery(text)).join('，'), topic };
}

export async function createTurnPlan({ text, history = [], identity, revision, privateChat = true, hasImages = false,
  quoteQuestion = false, progressQuestion, reference = false, activeImage = false, activeImageState, keepActiveHint = false,
  permissions = { gallery: true, generate: true, voice: true, publish: false }, resolve = resolveImageIntent, budget,
  voiceMode = 'text', voiceModeAvailable = true, voiceControlText, runtimeId, now = Date.now() } = {}) {
  if (!identity || !identity.accountId || !identity.conversationKey || !identity.userId
    || !Number.isSafeInteger(revision) || revision < 1) throw new TypeError('Invalid turn identity');
  const input = currentActionInput(text);
  const imageCapabilityQuery = privateChat && !quoteQuestion && isImageCapabilityQuestion(input.text);
  const dialogue = imageProgressInput(input, history, { active: activeImage, now });
  progressQuestion = privateChat && !input.technical && !input.cancel && !quoteQuestion && (progressQuestion ?? dialogue.query);
  const actionText = progressQuestion ? dialogue.actionText : input.imageText;
  const imageOnly = hasImages && (!input.imageText || input.imageText === '[图片]');
  const imageAdjustment = privateChat && !imageCapabilityQuery && !input.technical && !input.cancel && !quoteQuestion && !hasImages && !reference
    ? resolveImageAdjustment(actionText, history, { accountId: identity.accountId, active: activeImage, activeState: activeImageState,
      carry: keepActiveHint, runtimeId, now }) : null;
  let media = none();
  if (imageAdjustment) media = { ...none(), photo: !!imageAdjustment.kind, generate: imageAdjustment.kind === 'generate-image',
    keepActive: activeImage && !imageAdjustment.kind, selectionRequest: imageAdjustment.request };
  else if (privateChat && !imageCapabilityQuery && !input.technical && !imageOnly && !quoteQuestion && (!progressQuestion || actionText)) {
    if (reference || hasImages) media = { ...none(), ...mediaIntent(actionText) };
    else {
      const run = () => resolve(actionText, history, { active: activeImage, now });
      try { media = { ...none(), ...await (budget ? budget.run('intent', run, { capMs: 3000 }) : run()) }; }
      catch { media = { ...none(), uncertain: true }; }
    }
  }
  // A resolver result can only influence the allowlisted fields. Unknown flags
  // and model-provided execution identities never reach an executor.
  media = { photo: media.photo === true, generate: media.generate === true, qzone: media.qzone === true,
    denied: media.denied === true, keepActive: media.keepActive === true, uncertain: media.uncertain === true,
    ...(typeof media.selectionRequest === 'string' ? { selectionRequest: media.selectionRequest.slice(0, 1200) } : {}) };
  if (input.cancel && !media.photo) media = { ...none(), denied: true };
  const repeat = dialogue.topic && isPhotoFollowup(actionText) && /再(?:发|来|换)/u.test(actionText);
  const keep = activeImage && !media.denied && !media.generate && !(media.photo && (progressQuestion || repeat))
    && (imageCapabilityQuery || progressQuestion || quoteQuestion || keepActiveHint || media.keepActive);
  if (keep) media = { ...media, photo: false, generate: false, keepActive: true };
  const denied = [];
  if (media.photo && (!permissions.gallery || (media.generate && !permissions.generate))) {
    denied.push(media.generate ? 'generate-image' : 'gallery'); media = { ...media, photo: false, generate: false };
  }
  // Publishing remains an invitation to the existing owner-only scheduler.
  const publication = media.qzone ? permissions.publish ? 'invite' : 'denied' : 'none';
  const directive = voiceModeDirective(voiceControlText ?? input.text);
  const voice = privateChat && voiceModeAvailable && (directive.override === 'text' ? false
    : directive.override === 'voice' || (!input.technical && explicitlyRequestsVoice(input.text)) || voiceMode === 'voice');
  if (voice && !permissions.voice) denied.push('voice-reply');
  const image = media.photo ? media.generate ? 'generate-image' : 'gallery' : 'none';
  const active = activeImage ? keep || (imageAdjustment && denied.some(action => ['gallery', 'generate-image'].includes(action))) ? 'keep' : 'cancel' : 'none';
  const queryImage = progressQuestion && !media.denied && image === 'none';
  const actions = [...(image !== 'none' ? [image] : []), ...(voice && permissions.voice ? ['voice-reply'] : []),
    ...(active === 'cancel' ? ['cancel-task'] : []), ...(queryImage ? ['query-task'] : [])];
  if (actions.some(a => !actionKinds.has(a))) throw new TypeError('Invalid action');
  const id = hash([TURN_PLAN_VERSION, identity.accountId, identity.conversationKey, String(identity.userId),
    identity.messageId || identity.fallbackId || revision]);
  return Object.freeze({ version: TURN_PLAN_VERSION, id, revision, image,
    imageCapabilityQuery,
    imageAdjustment: imageAdjustment ? Object.freeze(imageAdjustment) : null,
    imageSpec: imageAdjustment?.spec ?? { base: (media.selectionRequest || actionText).slice(0, 600), changes: [] },
    imageRequest: (media.selectionRequest || actionText).slice(0, 1200), voice: voice && permissions.voice,
    voiceReason: voice ? directive.override === 'voice' || explicitlyRequestsVoice(input.text) ? 'explicit' : 'continuous' : 'text',
    activeImage: active, queryImage, publication,
    denied: Object.freeze(denied), actions: Object.freeze(actions), media: Object.freeze(media) });
}

export function turnPlanContext(plan, { includeVoice = true } = {}) {
  return '本轮动作计划已经确定。' + (plan.denied.length ? '当前权限不允许：' + plan.denied.join('、') + '；如实简短说明，不承诺执行。' : '')
    + (plan.image !== 'none' ? '图片只由本轮已登记的任务执行，成功与否依据回执。' : '本轮没有新图片动作，不因回复里的措辞或标记临时发图。')
    + (includeVoice ? (plan.voice ? (plan.voiceReason === 'continuous' ? '本人连续语音模式生效，本轮准备简短语音回复。' : '本轮同时请求简短语音回复，') + '回复文字是待朗读的草稿，不代表在QQ打字；不要声称一直在打字。图片与语音分别核对结果。' : '本轮采用文字回复。之前的发送方式另看实际回执。') : '')
    + (plan.activeImage === 'cancel' ? '旧图片任务已请求停止，取消是否完成依据最终状态。' : '')
    + imageAdjustmentContext(plan.imageAdjustment)
    + (plan.publication === 'denied' ? '普通好友不能安排公开发布。' : '');
}
