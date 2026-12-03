import { mediaIntent, recentMediaContext } from './media-intent.mjs';
import { conversationThread } from './conversation-thread.mjs';

export const IMAGE_ADJUSTMENT_VERSION = 'image-adjustment-20261130a';
const features = /衣服|服装|裙子|外套|短袖|头发|发色|背景|场景|颜色|动作|姿势|配饰|帽子|蓝色|红色|白色|黑色|粉色|海边|森林/u;
const adjustment = text => /^(?:重新|重)画(?:一张|一下|张)?[吧呀啊\s]*$/u.test(text)
  || (features.test(text) && /^(?:(?:不对|还是|那就|那|嗯)[，,\s]*)?(?:(?:把|将).{0,12})?(?:改成|改为|换成|换|改|加上|加个|加一|去掉|不要|衣服|服装|裙子|外套|头发|发色|背景|场景|颜色|动作|姿势|配饰|帽子)/u.test(text)
    && /改|换|加|去掉|不要|(?:衣服|服装|裙子|外套|头发|发色|背景|场景|颜色|动作|姿势|配饰|帽子)(?:要|用)/u.test(text)
    && !/我(?:要|去|先|准备)|出门|上班|吃饭|工作|语音|音色|怎么|如何|意思|含义|好看吗|好不好看|合适吗|会不会|你觉得/u.test(text));
const pending = new Set(['accepted', 'generating', 'ready', 'delivering']);
const specFor = (base, changes) => ({ base: String(base).slice(0, 600), changes: changes.slice(-4).map(change => String(change).slice(0, 100)) });
export function imageSpecRequest(spec) {
  return spec.changes.length ? `原始图片要求：${spec.base}；最新调整（冲突时以较后调整为准，其余要求保留）：${spec.changes.join('；')}` : spec.base;
}

// Only an actual recorded request may authorize an omitted image adjustment.
export function resolveImageAdjustment(text, history = [], { accountId, active = false, activeState, carry = false, runtimeId, now = Date.now() } = {}) {
  const clauses = String(text).split(/[\n，,。；;！!？?]/u).map(s => s.trim()).filter(Boolean);
  const changes = clauses.filter(adjustment);
  const waiting = history.findLast(message => message.role === 'user' && message.qqAccountId === accountId
    && ['gallery', 'generate-image'].includes(message.turnPlan?.image));
  if (!changes.length && carry && active && runtimeId && waiting?.turnPlan.runtimeId === runtimeId
    && waiting.imageRequest?.replacesPlanId && !waiting.imageRequest.state && !waiting.imageRequest.jobId && waiting.turnPlan.imageSpec) {
    const spec = waiting.turnPlan.imageSpec;
    return { status: 'recreate', kind: waiting.turnPlan.image, spec, request: imageSpecRequest(spec), sourcePlanId: waiting.turnPlan.id };
  }
  if (!changes.length || changes.length !== clauses.length && !mediaIntent(clauses.filter(s => !adjustment(s)).join('，')).photo) return null;
  const baseInput = clauses.filter(s => !adjustment(s)).join('，');
  if (baseInput && mediaIntent(baseInput).photo) {
    if (baseInput.length > 600 || changes.length > 4 || changes.some(s => s.length > 100)) return { status: 'request-limit' };
    const spec = specFor(baseInput, changes);
    return { status: 'merged', kind: mediaIntent(baseInput).generate ? 'generate-image' : 'gallery', spec, request: imageSpecRequest(spec) };
  }
  history = history.slice(conversationThread(history, { now }).start);
  if (!active && !recentMediaContext(history, { now }).recentPhoto) return null;
  const source = history.findLast(message => message.role === 'user' && message.qqAccountId === accountId
    && ['gallery', 'generate-image'].includes(message.turnPlan?.image));
  if (!source || (!active && (!(Number(source.ts) > 0) || now - Number(source.ts) > 5 * 60000 || Number(source.ts) > now + 5000))) return null;
  const base = source.turnPlan.imageSpec?.base || source.turnPlan.imageRequestText;
  const relation = { sourcePlanId: source.turnPlan.id, sourceJobId: source.imageRequest?.jobId ?? null };
  if (!base) return { ...relation, status: 'missing-request' };
  const previousChanges = source.turnPlan.imageSpec?.changes ?? [];
  if (base.length > 600 || (!previousChanges.length && String(source.turnPlan.imageRequestText).length > 600)
    || previousChanges.length + changes.length > 4 || changes.some(s => s.length > 100)) return { ...relation, status: 'request-limit' };
  const state = activeState ?? source.imageRequest?.state;
  if (state === 'delivering' || state === 'unconfirmed' || (!active && pending.has(state))) {
    return { ...relation, status: 'awaiting-original' };
  }
  const spec = specFor(base, [...previousChanges, ...changes]);
  return { ...relation, status: 'recreate', kind: source.turnPlan.image, spec, request: imageSpecRequest(spec) };
}

export function imageAdjustmentContext(value) {
  if (!value) return '';
  if (value.status === 'request-limit') return '本次补充无法完整保留所有画面要求，因此调整尚未应用，没有另开图片任务。简短请对方把想要的最终画面合并说明，不悄悄丢弃早先要求，不说已经改好。';
  if (value.status === 'missing-request') return '原图片的完整要求没有保存，本次调整尚未应用。简短请对方补充想改的图片要求，不编造原参数，也不说已经改好。';
  if (value.status === 'awaiting-original') return '原图片正在发送、结果未知或旧任务是否仍运行尚未核实，本次调整尚未应用，没有因此提交第二张。不说已经改好或已经取消；先说明还不能确认原图状态，状态明确后可重新提出调整，不承诺自动重做。';
  return value.status === 'merged' ? '本轮图片补充已合并到同一次请求，结果仍依据回执。'
    : '本次调整用原始要求加最新修改重新绘图或重新选图库，不是修改已发送文件。旧图是否停止、是否发出分别看原任务最终回执，不把重新提交说成已经改好。';
}

export function imageAdjustmentFallback({ replyContext = '', imageState, history = [] } = {}) {
  if (/调整尚未应用|本次没有提交新图/u.test(replyContext)) {
    if (/完整要求没有保存/u.test(replyContext)) return '原图的完整要求没留全，告诉我想要的最终画面吧，这次还没改。';
    if (/无法完整保留/u.test(replyContext)) return '把想要的最终画面合在一起告诉我吧，这次调整还没应用。';
    if (imageState?.state === 'sent') return '上一张已发出，这次调整还没应用，也没另发一张。';
    return '原图的状态还没确认，这次调整先没应用，也没另发一张。';
  }
  if (/本次调整用原始要求|本轮图片补充已合并/u.test(replyContext) && imageState?.state !== 'sent') {
    return imageState?.taskActive ? '调整后的图片还在处理，没确认发出。'
      : imageState?.state === 'failed' ? '这次调整没做成功。' : '这次调整的结果还没确认，不能算已经改好了。';
  }
  const cancelled = history.findLast(message => message.imageRequest?.cancelRequestedAt)?.imageRequest;
  if (/旧图片任务已请求停止/u.test(replyContext) && cancelled && cancelled.state !== 'cancelled') {
    return cancelled.state === 'sent' ? '那张图已经发出了，不能靠取消撤回。'
      : cancelled.state === 'failed' || cancelled.state === 'skipped' ? '旧任务已经结束了，这次没有确认发出图片。' : '已请求停止，还没确认是否停下来了。';
  }
  return null;
}

export function reviewImageAdjustmentReply(text, context) {
  if (!imageAdjustmentFallback(context)) return [];
  const success = /(?:已经|已)(?:给你|帮你)?(?:改好|换好|改成|换成|重画好)|(?:改好|换好|重新画好)了|新图(?:已经|已)(?:发出|发送)/u.test(text);
  const cancelled = /(?:已经|已)(?:成功)?取消|已经(?:停了|停止|不画了)/u.test(text);
  const prior = context.history?.findLast(message => message.imageRequest?.cancelRequestedAt)?.imageRequest;
  return success || (cancelled && prior && prior.state !== 'cancelled') ? ['image-adjustment-unconfirmed'] : [];
}
