import { createHash } from 'node:crypto';
import { validQqMessageId } from './qq-send.mjs';

export const TASK_RECOVERY_VERSION = 'task-recovery-20261202b';
export const taskTerminal = new Set(['sent', 'failed', 'unconfirmed', 'cancelled', 'skipped', 'text', 'superseded', 'not-sent']);
export const taskIdFor = (planId, action) => createHash('sha256').update(JSON.stringify([planId, action])).digest('hex').slice(0, 32);
export const taskOwnerRef = (key, accountId) => createHash('sha256').update(JSON.stringify([key, accountId])).digest('hex').slice(0, 24);
export function confirmedTaskReceipt(receipt) {
  return validQqMessageId(receipt?.messageId) ? { type: receipt.type, messageId: receipt.messageId,
    ...(typeof receipt.jobId === 'string' ? { jobId: receipt.jobId } : {}),
    confirmedAt: Number(receipt.confirmedAt ?? receipt.ts) || 0 } : null;
}
export function canAdvanceTask(previous, next) {
  if (previous === 'sent') return next === 'sent';
  if (taskTerminal.has(previous)) return next === 'sent'; // A late real receipt is stronger evidence.
  const order = { claimed: 0, running: 1, accepted: 1, generating: 1, ready: 2, delivering: 3 };
  return taskTerminal.has(next) || (order[next] != null && order[next] >= (order[previous] ?? -1));
}
export function tasksForHistory(history, key, { runtimeId, accountId } = {}) {
  const tasks = [];
  for (const message of history) {
    if (message.role !== 'user' || !message.turnPlan || (accountId != null && message.qqAccountId !== accountId)) continue;
    const plan = message.turnPlan;
    const actions = [...new Set([...(plan.actions ?? []), ...(plan.publication === 'invite' ? ['publication-invite'] : []), ...Object.keys(plan.claims ?? {})])];
    for (const action of actions) {
      if (!['gallery', 'generate-image', 'voice-reply', 'text-reply', 'publication-invite'].includes(action)) continue;
      const claim = plan.claims?.[action];
      const image = ['gallery', 'generate-image'].includes(action) ? message.imageRequest : null;
      const receipt = confirmedTaskReceipt(claim?.receipt) ?? (image?.state === 'sent' ? confirmedTaskReceipt(image.receipt) : null);
      const sameRuntime = !!runtimeId && (image?.runtimeId ?? claim?.runtimeId ?? plan.runtimeId) === runtimeId;
      const savedState = image?.state === 'sent' && receipt ? 'sent'
        : taskTerminal.has(claim?.state) && !taskTerminal.has(image?.state) ? claim.state : image?.state ?? claim?.state ?? 'queued';
      let state = receipt && (claim?.state === 'sent' || image?.state === 'sent') ? 'sent' : savedState === 'sent' ? 'unconfirmed' : taskTerminal.has(savedState) ? savedState
        : sameRuntime ? savedState : !claim && !image ? 'interrupted' : 'unconfirmed';
      if (action === 'publication-invite' && savedState === 'accepted') state = 'accepted';
      tasks.push({ schemaVersion: 1, taskId: claim?.taskId ?? taskIdFor(plan.id, action),
        ownerRef: taskOwnerRef(key, message.qqAccountId), turnId: plan.turnId ?? null, kind: action,
        state, stage: claim?.stage ?? savedState, originalState: savedState,
        runtimeCurrent: sameRuntime, jobId: image?.jobId ?? claim?.jobId ?? receipt?.jobId ?? null,
        ...(image?.replacesPlanId ? { replacesPlanId: image.replacesPlanId, replacesJobId: image.replacesJobId ?? null } : {}),
        ...(image?.replacedByPlanId ? { replacedByPlanId: image.replacedByPlanId } : {}),
        createdAt: plan.createdAt ?? message.ts, updatedAt: claim?.updatedAt ?? image?.updatedAt ?? claim?.at ?? plan.createdAt,
        deadlineAt: claim?.deadlineAt ?? plan.deadlineAt ?? null, receipt, partialDelivery: !!receipt && state !== 'sent',
        reason: !sameRuntime && ['unconfirmed', 'interrupted'].includes(state) ? 'previous-runtime-no-replay'
          : ['delivery-not-confirmed', 'queue-expired', 'reply-superseded', 'reply-execution-failed', 'reply-not-needed'].includes(claim?.reason) ? claim.reason : null });
    }
  }
  return tasks;
}
export function taskRecoveryContext(history, key, options = {}) {
  if (!/(?:语音|图片|照片|任务|上次|刚才|之前).{0,12}(?:进度|发了|发出|成功|好了|完成|怎么样|还在|状态|结果)|(?:发出来了吗|做好了吗|弄好了吗)/u.test(String(options.query ?? ''))) return '';
  const tasks = tasksForHistory(history, key, options).slice(-5);
  if (!tasks.length) return '';
  return '【本人已保存的任务状态，只用于本次查询，不执行旧任务】\n' + JSON.stringify(tasks)
    + '\nsent 必须有实际消息ID；accepted 的发布邀请只代表交给调度，不代表已发布。interrupted 表示旧执行中断，不自动补做；unconfirmed 表示结果不确定，不能当作失败后重发。旧图片进程是否还在运行只依原jobId查到的实际结果，不凭旧running说正在处理。正常聊天不主动播报任务。';
}
export function taskRecoverySummary(histories, runtimeId) {
  const counts = {};
  for (const [key, history] of histories) {
    if (!key.startsWith('qq:') || !Array.isArray(history)) continue;
    for (const task of tasksForHistory(history, key, { runtimeId })) counts[task.state] = (counts[task.state] ?? 0) + 1;
  }
  return { version: TASK_RECOVERY_VERSION, store: 'existing-chat-history', autoReplay: false,
    queuedAfterRestart: 'interrupted', uncertainAfterRestart: 'unconfirmed', counts,
    realCrashDeliveryVerified: false };
}
