import { validQqMessageId } from './qq-send.mjs';
import { recentMediaContext, mediaIntent, isExistingImageQuestion } from './media-intent.mjs';

const pendingStates = new Set(['accepted', 'generating', 'ready', 'delivering']);
function receiptOf(value) {
  const receipt = value?.receipt ?? value;
  if (!validQqMessageId(receipt?.messageId)) return null;
  return { messageId: receipt.messageId, description: String(receipt.description ?? '').slice(0, 800),
    ts: Number(receipt.confirmedAt ?? receipt.ts) || 0 };
}

// Task state and delivery proof come from storage, never from the assistant's words.
export function resolveImageReplyState({ history = [], receipts = [], latestDelivery = null, activeJob = null } = {}) {
  const requests = history.filter(message => message.role === 'user' && message.imageRequest);
  const lastRequest = requests.at(-1);
  const candidates = [receiptOf(latestDelivery),
    ...receipts.filter(receipt => receipt.type === 'image').map(receiptOf),
    ...requests.filter(message => message.imageRequest.state === 'sent').map(message => receiptOf(message.imageRequest.receipt)),
    ...history.flatMap(message => (message.deliveryReceipts ?? []).filter(receipt => receipt.type === 'image').map(receiptOf)),
  ].filter(Boolean).sort((a, b) => a.ts - b.ts);
  let latestReceipt = candidates.at(-1) ?? null;
  if (activeJob) {
    const status = activeJob.status;
    const recorded = activeJob.inputRecord?.message?.imageRequest;
    const sent = (status?.state === 'sent' ? receiptOf(status) : null)
      ?? (recorded?.state === 'sent' && recorded.jobId === activeJob.jobId ? receiptOf(recorded.receipt) : null);
    if (sent) latestReceipt = sent;
    const state = sent ? 'sent' : status?.state === 'sent' ? 'unconfirmed' : status?.state ?? 'accepted';
    return { state, taskActive: pendingStates.has(state), latestReceipt };
  }
  if (lastRequest && (!latestReceipt || Number(lastRequest.ts) > latestReceipt.ts)) {
    const task = lastRequest.imageRequest;
    const ownReceipt = task.state === 'sent' ? receiptOf(task.receipt) : null;
    return { state: ownReceipt ? 'sent' : ['failed', 'cancelled', 'skipped'].includes(task.state) ? task.state : 'unconfirmed',
      taskActive: false, latestReceipt: ownReceipt ?? latestReceipt };
  }
  return { state: latestReceipt ? 'sent' : 'none', taskActive: false, latestReceipt };
}

export function imageReplyStateContext(state) {
  if (!state) return '';
  return '【图片任务的结构化实际状态】\n' + JSON.stringify(state)
    + '\nstate=sent 表示最近一张已有消息ID确认发出，不代表用户已读；不得再否认发出或说等这张图的回执。'
    + 'taskActive=false 表示当前没有图片任务在运行，不说正在挑图、画图或等回执，也不承诺稍后通知。'
    + '没有活动任务时，不用“等着给你来一张”“这就来”承诺稍后发图；已发出的那张按回执接话。'
    + '最近已发图片的description就是可用于接话的实际内容依据，不用再等文字记录。被问自己发的是什么时直接据此回答，不冒充实时观看，不用视觉机制解释代替回答。'
    + '存在旧图回执而新任务未成功时，区分旧图和新请求。普通问候、夸奖就正常接话，不主动汇报任务或回执。';
}

export function reviewImageReply(text, state, { user = '', history = [] } = {}) {
  if (!state) return [];
  const reasons = [];
  const photoTurn = mediaIntent(user).photo || recentMediaContext(history).recentPhoto
    || history.slice(-8).some(m => Date.now() - Number(m.ts) < 5 * 60000 && /图库|图片|照片|张图/u.test(String(m.content).split(/\n【本条/u)[0]));
  if (state.state === 'sent' && (/(?:没|没有|未|尚未).{0,6}回执|回执.{0,6}(?:还没|尚未|未到)|等.{0,4}回执|没能.{0,3}(?:真)?发出去|发不出去|(?:图|照片|图片|这张|那张).{0,12}(?:没发|没能|还没|尚未)|(?:还|仍然|还是)没.{0,4}发出去|不能发(?:图|照片)/u.test(text)
    || (photoTurn && !/唱|语音|声音/u.test(user) && /(?:现在|暂时|目前).{0,6}只能(?:打字|用?文字)/u.test(text)))) reasons.push('ignoring-confirmed-image');
  if (!state.taskActive && /我(?:再|这就|马上|现在|先)?(?:挑|选|画|生成).{0,8}(?:张|图)|(?:我|图|图片|照片).{0,8}(?:正在|还在)(?:挑|选|画|生成|发|处理)|等.{0,4}回执|有.{0,4}回执就(?:喊|叫|告诉|通知)/u.test(text)) reasons.push('image-task-not-running');
  if (!state.taskActive && (((photoTurn || /图片|照片|张图/u.test(text)) && /(?:等着|等我|这就|马上).{0,12}(?:来|发|给).{0,6}(?:一张|照片|图片)|(?:给你|我给你).{0,4}(?:发|来)一张/u.test(text))
    || (photoTurn && /^(?:(?:嗯|好|好嘞|好呀|好哒|可以|成|行)[，,！!。\s]*)?(?:这就来|马上来|来|等着|等我|这就发|马上发)[。！!～~\s]*$/u.test(text)))) reasons.push('image-task-not-running');
  if (!state.taskActive && photoTurn && /(?:等我|我(?:再|先|现在|这就)?).{0,6}(?:翻|挑|选|找|摆好)|从图库.{0,8}(?:拿|挑|找|选).{0,6}(?:一张|给你)|(?:我|给你).{0,6}(?:这就|马上)(?:开工|动笔)/u.test(text)) reasons.push('image-task-not-running');
  if (!state.taskActive && photoTurn && /(?:再)?给你(?:再)?(?:找|挑|选)(?:一)?张.{0,8}(?:没发过|没见过|新的|别的)|(?:再)?给你(?:再)?(?:找|挑|选)(?:一)?张[吧呀啊。！!～~\s]*$/u.test(text)) reasons.push('image-task-not-running');
  if (state.latestReceipt?.description && isExistingImageQuestion(user, { recentPhoto: true })
    && /不知道.{0,10}(?:哪张|是什么|内容)|(?:哪张|什么图).{0,10}(?:得等|还不知道)|(?:等|等到).{0,8}(?:记录|回执).{0,8}(?:出来|知道)|说不出.{0,6}(?:图|内容)/u.test(text)) reasons.push('ignoring-confirmed-image');
  if (photoTurn && !state.taskActive && /找到了|这张是|这张.{0,8}(?:抱着|坐在|站在|穿着|背景)/u.test(text)
    && (!state.latestReceipt || (state.state !== 'sent' && !isExistingImageQuestion(user, { recentPhoto: true })))) reasons.push('image-task-not-running');
  return reasons;
}

export function imageReplyFallback(user, state) {
  if (!state) return null;
  if (state.latestReceipt?.description && isExistingImageQuestion(user, { recentPhoto: true })) {
    const description = [...state.latestReceipt.description].slice(0, 32).join('');
    return `上一张已发的图是：${description}${[...state.latestReceipt.description].length > 32 ? '…' : ''}`;
  }
  if (state.state === 'sent' && /棒棒|真棒|厉害|好看|可爱|喜欢|谢谢/u.test(user)) return '嘿嘿，喜欢就好～';
  if (state.state === 'sent' && /^(?:鲸宝|小鲸鱼|大肥鱼|在吗)[。！!？?～~\s]*$/u.test(user)) return '在呀～';
  if (state.state === 'sent') return '最近那张已经发出去了，现在没在处理新的图片。';
  if (state.taskActive) return '图片还在处理，尚未确认发出。';
  return '现在没在处理新的图片。';
}
