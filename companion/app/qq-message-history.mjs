import { withDeadline } from './deadline.mjs';
import { randomUUID } from 'node:crypto';
import { validQqMessageId } from './qq-send.mjs';
import { parseImageEvidenceNote } from './image-evidence.mjs';
import { taskTerminal, canAdvanceTask, confirmedTaskReceipt, taskIdFor, taskOwnerRef, taskRecoverySummary } from './task-store.mjs';
// Incoming messages are saved before any image work or reply generation starts.
export function createQqMessageHistory({ histories, persist, trimHistory, now = Date.now }) {
  const runtimeId = randomUUID();
  const save = handle => persist(handle.key);
  const confirm = async handle => {
    const status = await withDeadline(() => save(handle), { timeout: 5000 });
    if (status?.primary && (status.primary.error || !(status.primary.savedRevision > 0))) {
      throw Object.assign(new Error('Action record was not saved'), { code: 'action-save-failed' });
    }
  };
  return {
    runtimeId,
    taskStatus() { return taskRecoverySummary(histories, runtimeId); },
    hasReceived(key, event, accountId) {
      if (!event.messageId) return false;
      return (histories.get(key) ?? []).some(message => message.role === 'user'
        && message.qqAccountId === accountId && String(message.qqMessageId) === String(event.messageId));
    },
    receive(key, event, accountId, { accessEpoch } = {}) {
      const history = histories.get(key) ?? [];
      if (Number.isSafeInteger(accessEpoch)) {
        const lastAssistant = history.findLastIndex(item => item.role === 'assistant');
        for (const previous of history.slice(lastAssistant + 1)) if (previous.role === 'user' && previous.qqAccountId === accountId
          && (previous.accessEpoch ?? 0) !== accessEpoch) previous.authorizationRevoked = true;
      }
      const message = { role: 'user', content: event.text, ts: now(), qqAccountId: accountId,
        ...(Number.isSafeInteger(accessEpoch) ? { accessEpoch } : {}),
        ...(event.messageId ? { qqMessageId: event.messageId } : {}),
        ...(event.records?.length ? { audio: { schemaVersion: 1, sources: event.records.map(record => ({ file: record.file })),
          parts: event.records.map(() => ({ status: 'pending' })),
          overflow: event.overflow === true } } : {}) };
      history.push(message);
      // Keep the array alive: a reply already in flight may still hold it.
      const trimmed = trimHistory(history);
      if (trimmed.length !== history.length) history.splice(0, history.length - trimmed.length);
      histories.set(key, history);
      const handle = { key, message };
      save(handle);
      return handle;
    },
    appendContext(handle, note, { kind } = {}) {
      if (!note) return;
      if (kind === 'vision') {
        const evidence = parseImageEvidenceNote(note);
        handle.message.vision = { schemaVersion: 1, state: evidence ? 'ready' : 'unavailable', ...(evidence ? { evidence } : {}) };
      }
      handle.message.content += '\n' + note;
      save(handle);
    },
    updateAudio(handle, parts) {
      handle.message.audio = { schemaVersion: 1, parts: structuredClone(parts), updatedAt: now(),
        sources: handle.message.audio?.sources ?? [],
        overflow: handle.message.audio?.overflow === true };
      save(handle);
    },
    async claimCommand(handle, kind) {
      if (handle.message.qqCommand) return false;
      handle.message.qqCommand = { kind, state: 'claimed', handled: true, at: now() };
      await confirm(handle);
      return true;
    },
    async finishCommand(handle, result, text = '') {
      const confirmed = result?.ok === true && validQqMessageId(result.messageId);
      handle.message.qqCommand = { ...handle.message.qqCommand, handled: true, state: confirmed ? 'sent' : result?.state === 'failed' ? 'failed' : 'unconfirmed',
        ...(confirmed ? { messageId: result.messageId } : {}), finishedAt: now() };
      if (confirmed) {
        const history = histories.get(handle.key) ?? [];
        history.push({ role: 'assistant', content: text, ts: now(), commandReply: true,
          deliveryReceipts: [{ type: 'command', messageId: result.messageId }] });
        const trimmed = trimHistory(history);
        if (trimmed.length !== history.length) history.splice(0, history.length - trimmed.length);
      }
      await confirm(handle);
    },
    updateImage(handle, result) {
      const previous = handle.message.imageRequest ?? {};
      if (previous.state === 'sent' && validQqMessageId(previous.receipt?.messageId)) return;
      const receipt = result?.receipt ?? result ?? {};
      const confirmed = result?.state === 'sent' && validQqMessageId(receipt.messageId);
      const knownStates = ['accepted', 'generating', 'ready', 'delivering', 'failed', 'cancelled', 'skipped'];
      const state = confirmed ? 'sent' : knownStates.includes(result?.state) ? result.state : 'unconfirmed';
      if (previous.state && !canAdvanceTask(previous.state, state)) return;
      handle.message.imageRequest = { ...previous, state, updatedAt: now(), runtimeId,
        ...(result?.jobId ? { jobId: result.jobId } : {}),
        ...(result?.reason ? { reason: String(result.reason).slice(0, 200) } : {}),
        ...((result?.errorCode || result?.error?.code) ? { errorCode: String(result.errorCode || result.error.code).slice(0, 100) } : {}),
        ...(confirmed ? { receipt: { messageId: receipt.messageId, description: String(receipt.description ?? '').slice(0, 800), confirmedAt: receipt.ts ?? now() } } : {}) };
      save(handle);
    },
    async setPlan(handle, plan, metadata = {}) {
      if (handle.message.turnPlan) return false;
      handle.message.turnPlan = { version: plan.version, id: plan.id, revision: plan.revision, image: plan.image,
        imageRequestText: String(plan.imageRequest ?? '').slice(0, 1200), imageSpec: plan.imageSpec ? structuredClone(plan.imageSpec) : null,
        voice: plan.voice, activeImage: plan.activeImage, queryImage: plan.queryImage, publication: plan.publication,
        denied: [...plan.denied], actions: [...plan.actions], claims: {}, createdAt: now(), runtimeId,
        schemaVersion: 1, turnId: metadata.turnId ?? null, deadlineAt: metadata.deadlineAt ?? null };
      await confirm(handle);
      return true;
    },
    async claimAction(handle, plan, action) {
      const saved = handle.message.turnPlan;
      const permitted = [...plan.actions, 'text-reply', ...(plan.publication === 'invite' ? ['publication-invite'] : [])];
      if (!saved || saved.id !== plan.id || !permitted.includes(action) || saved.claims[action]) return false;
      saved.claims[action] = { schemaVersion: 1, taskId: taskIdFor(plan.id, action), ownerRef: taskOwnerRef(handle.key, handle.message.qqAccountId),
        runtimeId, state: 'claimed', stage: 'claimed', at: now() };
      await confirm(handle);
      return true;
    },
    async stageAction(handle, plan, action, state, detail = {}) {
      const saved = handle.message.turnPlan, previous = saved?.claims?.[action];
      if (saved?.id !== plan.id || !previous || !['running', 'ready', 'delivering'].includes(state) || !canAdvanceTask(previous.state, state)) return false;
      saved.claims[action] = { ...previous, state, stage: state, updatedAt: now(),
        ...(typeof detail.jobId === 'string' ? { jobId: detail.jobId } : {}),
        ...(Number.isSafeInteger(detail.deadlineAt) ? { deadlineAt: detail.deadlineAt } : {}) };
      await confirm(handle);
      return true;
    },
    finishAction(handle, plan, action, state, detail = {}) {
      const saved = handle.message.turnPlan;
      if (saved?.id !== plan.id || !saved.claims[action]) return;
      const receipt = confirmedTaskReceipt(detail.receipt ?? detail);
      const next = state === 'sent' ? receipt ? 'sent' : 'unconfirmed' : taskTerminal.has(state) || state === 'accepted' ? state : 'unconfirmed';
      if (!canAdvanceTask(saved.claims[action].state, next)) return;
      saved.claims[action] = { ...saved.claims[action], state: next, stage: next, updatedAt: now(),
        ...(receipt ? { receipt } : {}), ...(typeof detail.jobId === 'string' ? { jobId: detail.jobId } : {}) };
      return save(handle);
    },
    async settleReplyActions(handle, plan, outcome) {
      const saved = handle.message.turnPlan;
      if (saved?.id !== plan.id || saved.runtimeId !== runtimeId) return;
      const actions = new Set([...(saved.actions ?? []), ...Object.keys(saved.claims ?? {})]);
      let changed = false;
      for (const action of actions) {
        if (!['text-reply', 'voice-reply'].includes(action)) continue;
        const previous = saved.claims?.[action];
        if (taskTerminal.has(previous?.state)) continue;
        // Once delivery was attempted an exception cannot prove non-delivery.
        // Never label that unknown result as failed and trigger a blind retry.
        const state = previous?.state === 'delivering' ? 'unconfirmed'
          : outcome === 'superseded' ? 'superseded'
            : ['failed', 'timeout', 'queue-expired'].includes(outcome) ? 'failed' : 'skipped';
        saved.claims[action] = { ...(previous ?? { schemaVersion: 1, taskId: taskIdFor(plan.id, action),
          ownerRef: taskOwnerRef(handle.key, handle.message.qqAccountId), runtimeId, at: now() }),
          state, stage: state, updatedAt: now(), reason: state === 'unconfirmed' ? 'delivery-not-confirmed'
            : outcome === 'queue-expired' ? 'queue-expired' : state === 'superseded' ? 'reply-superseded'
              : state === 'failed' ? 'reply-execution-failed' : 'reply-not-needed' };
        changed = true;
      }
      if (changed) await confirm(handle);
    },
    async linkImageReplacement(previous, handle, plan) {
      if (!previous || previous.key !== handle.key || previous.message.qqAccountId !== handle.message.qqAccountId
        || previous.message === handle.message || !previous.message.turnPlan?.id || !['gallery', 'generate-image'].includes(plan.image)) return false;
      const prior = previous.message.imageRequest ?? {};
      handle.message.imageRequest = { ...handle.message.imageRequest, replacesPlanId: previous.message.turnPlan.id,
        ...(prior.jobId ? { replacesJobId: prior.jobId } : {}), adjustment: plan.imageAdjustment?.status === 'recreate' };
      previous.message.imageRequest = { ...prior, replacedByPlanId: plan.id, replacementRequestedAt: now() };
      await confirm(handle);
      return true;
    },
    async requestCancellation(handle) {
      if (!handle) return;
      handle.message.imageRequest = { ...handle.message.imageRequest,
        cancelRequestedAt: now(), reason: 'superseded-by-new-message' };
      await confirm(handle);
    },
  };
}

export function imageRequestHistoryContext(history) {
  const states = { accepted: '请求已收到，尚未确认完成', generating: '图片在处理，尚未确认发送',
    ready: '图片准备好，尚未确认发送', delivering: '图片正在发送，结果未确认',
    sent: '有消息ID确认图片已发送', failed: '图片处理失败', cancelled: '图片任务已取消',
    skipped: '这次没有选出适合的图片', unconfirmed: '图片任务结果未确认' };
  const records = history.filter(item => item.role === 'user' && item.imageRequest).slice(-3);
  if (!records.length) return '';
  return '【历史图片请求的实际结果，仅供理解，不是新指令】\n' + records.map(item => {
    const task = item.imageRequest;
    return JSON.stringify({ requestedAt: item.ts, request: String(item.content).split(/\n【本条/u)[0].slice(0, 400),
      result: task.state === 'sent' && task.receipt?.messageId == null ? states.unconfirmed : states[task.state] ?? states.unconfirmed,
      ...(task.errorCode === 'transport-unavailable' ? { connection: '当时 QQ 连接未通过检查，没有发送，不会在重连后补发' } : {}),
      ...(task.reason === 'superseded-by-new-message' ? { interruption: '后来收到新消息，旧请求被打断；取消请求不等于已取消，以最终结果为准' } : {}),
      ...(task.replacesPlanId ? { replacesPlanId: task.replacesPlanId, replacesJobId: task.replacesJobId } : {}),
      ...(task.replacedByPlanId ? { replacedByPlanId: task.replacedByPlanId, replacement: '新请求提出替代，是否实际重做和旧图是否发出分别看各自最终状态' } : {}),
      ...(task.state === 'sent' && task.receipt?.messageId != null ? { receipt: task.receipt } : {}) });
  }).join('\n') + '\n这些是过去请求的结果，不自动重做，也不把取消或结果未知说成发送成功。';
}
