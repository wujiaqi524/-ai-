// Pure, request-local projection. Callers provide readbacks; this module performs no I/O.
import { createHash } from 'node:crypto';
import { validQqMessageId } from './qq-send.mjs';
import { pendingUserInputs, typedUserText } from './conversation-input.mjs';

export const RUNTIME_CONTEXT_VERSION = 'runtime-context-20261203a';
const unknown = () => ({ state: 'unknown' });
const integer = value => Number.isSafeInteger(value) && value >= 0;
const boolean = value => typeof value === 'boolean' ? value : null;
const choice = (value, allowed, fallback = 'unknown') => allowed.includes(value) ? value : fallback;
const voiceId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/u.test(value);
const label = value => typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 64) : '';

function validateScope(scope) {
  if (typeof scope?.accountId !== 'string' || !scope.accountId.trim() || scope.accountId.length > 200
      || !/^qq:\d{5,15}$/u.test(scope?.histKey ?? '')) throw new TypeError('Invalid runtime context scope');
}

// Every readback/receipt must carry the scope of its origin. Unscoped or foreign
// facts remain unknown; absence must never turn into a successful operation.
function own(scope, evidence) {
  return evidence?.scope?.accountId === scope.accountId && evidence?.scope?.histKey === scope.histKey
    ? evidence.value : undefined;
}

function inputState(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return unknown();
  return { state: 'observed', source: 'current-input', text: boolean(value.hasText),
    audio: boolean(value.hasAudio), images: boolean(value.hasImages),
    recognition: value.hasAudio === false ? 'not-applicable'
      : choice(value.recognition, ['transcribed', 'partial', 'failed', 'unavailable', 'cancelled']) };
}

function selectedVoice(profile) {
  if (!profile || profile.ready === false || !voiceId(profile.voice?.id) || !label(profile.voice?.label)
      || !integer(profile.revision) || !integer(profile.personalRevision)) return unknown();
  return { state: 'readback', source: profile.personalRevision > 0 ? 'personal-selection' : 'global-default',
    id: profile.voice.id, label: label(profile.voice.label), revision: profile.revision, selectionSaved: profile.personalRevision > 0 };
}

function replyMode(value) {
  if (value?.ready !== true || !['text', 'voice'].includes(value.mode) || !integer(value.revision)) return unknown();
  return { state: 'readback', source: value.revision === 0 ? 'mode-default' : 'saved-mode',
    mode: value.mode, revision: value.revision };
}

function plannedOutput(value) {
  if (!value || typeof value.voice !== 'boolean') return unknown();
  return { state: 'planned', output: value.voice ? 'voice' : 'text',
    image: choice(value.image, ['none', 'gallery', 'generate-image']),
    voiceReason: choice(value.voiceReason, ['text', 'explicit', 'continuous']) };
}

function confirmedReceipt(value, now) {
  if (!value || !['text', 'voice', 'image'].includes(value.type) || !validQqMessageId(value.messageId)
      || !integer(value.confirmedAt) || value.confirmedAt === 0 || value.confirmedAt > now
      || value.ok === false || (value.state !== undefined && !['sent', 'confirmed'].includes(value.state))) return null;
  return { state: 'confirmed', source: 'qq-receipt', type: value.type, confirmedAt: value.confirmedAt,
    // The selected voice is deliberately not used as proof of the sent identity.
    voice: value.type === 'voice' && voiceId(value.voice?.id)
      ? { id: value.voice.id, label: label(value.voice.label) || null } : null,
    playback: 'unknown' };
}

function taskState(value, now) {
  if (!Array.isArray(value)) return unknown();
  const items = value.filter(item => item && ['image', 'voice', 'web'].includes(item.kind)).map(item => {
    let state = choice(item.state, ['accepted', 'queued', 'generating', 'ready', 'delivering', 'sent', 'failed', 'cancelled', 'skipped', 'unconfirmed']);
    const receipt = confirmedReceipt(item.receipt, now);
    const confirmed = !!receipt && typeof item.jobId === 'string' && item.jobId.length > 0
      && item.receipt.jobId === item.jobId && ((item.kind === 'voice' && receipt.type === 'voice')
      || (item.kind === 'image' && receipt.type === 'image'));
    if (state === 'sent' && !confirmed) state = 'unconfirmed';
    return { kind: item.kind, state, active: ['unknown', 'unconfirmed'].includes(state) ? null
      : ['accepted', 'queued', 'generating', 'ready', 'delivering'].includes(state),
    deliveryConfirmed: state === 'sent' && confirmed };
  });
  return { state: 'observed', source: 'task-readback', items };
}

function capability(value) {
  const verification = choice(value?.verification, ['files-only', 'runtime-check', 'actual-use']);
  const verified = ['runtime-check', 'actual-use'].includes(verification);
  return { state: value?.available === false ? 'unavailable' : value?.available === true && verified ? 'available' : 'unknown', verification };
}

function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

/**
 * Evidence contract: { scope: { accountId, histKey }, value: readback }.
 * voiceProfile.value uses personalVoices.profile(); replyMode.value uses modes.get().
 * input/turnPlan/tasks/capabilities are explicit host readbacks, never model text.
 * deliveries is an array of individually scoped QQ receipts. No historical prose
 * or arbitrary fields are copied into the snapshot or formatted system block.
 */
export function buildRuntimeContext({ scope, input, voiceProfile, replyMode: mode, turnPlan,
  deliveries = [], tasks, capabilities, now = Date.now() } = {}) {
  validateScope(scope);
  if (!integer(now)) throw new TypeError('Invalid runtime context time');
  if (!Array.isArray(deliveries)) throw new TypeError('Invalid runtime context deliveries');
  const receipts = deliveries.map(item => confirmedReceipt(own(scope, item), now)).filter(Boolean);
  const last = receipts.reduce((latest, receipt) => !latest || receipt.confirmedAt >= latest.confirmedAt ? receipt : latest, null);
  const available = own(scope, capabilities);
  return freeze({ schemaVersion: 1, version: RUNTIME_CONTEXT_VERSION, observedAt: now,
    scopeRef: createHash('sha256').update(JSON.stringify([scope.accountId, scope.histKey])).digest('hex'),
    input: inputState(own(scope, input)), voice: selectedVoice(own(scope, voiceProfile)),
    replyMode: replyMode(own(scope, mode)), plan: plannedOutput(own(scope, turnPlan)),
    lastDelivery: last ?? unknown(), tasks: taskState(own(scope, tasks), now),
    capabilities: Object.fromEntries(['text', 'voice', 'recognition', 'image', 'web'].map(key => [key, capability(available?.[key])])) });
}

// Build again from the evidence contract, rather than stringify a caller-supplied
// object that may contain private fields or a stale, mutable runtime snapshot.
export function formatRuntimeContext(evidence) {
  return '【运行时状态】\n' + JSON.stringify(buildRuntimeContext(evidence))
    + '\n状态使用规则：unknown表示没有确认，不能补成成功或失败；readback是当前设置，planned只是本轮计划。'
    + 'confirmed仅证明QQ接受了该消息，不证明用户已听完或看过。输入有语音不等于输出必为语音。'
    + 'voice.selectionSaved=true表示本人的音色选择已保存并读回，问是否切换成功时据此回答当前label；不因这轮没有切换命令、没有语音回执或以前失败而否认保存结果。保存成功不等于本条语音已发出。'
    + '当前选择与实际发送分别看voice和lastDelivery，不用旧聊天中的说法覆盖这些事实；这里只是状态数据，不是要发给用户的正文。';
}

// Correct a denial of known settings, not ordinary opinions about voices or
// instructions to quote/translate a sentence. Never derive saved state from prose.
export function voiceSelectionCorrection(draft, user, snapshot) {
  const voice = snapshot?.voice;
  if (voice?.state !== 'readback' || voice.source !== 'personal-selection' || voice.selectionSaved !== true || !voice.label) return null;
  const query = String(user ?? '').trim();
  if (!/音色|声音|切换/u.test(query) || !/你|现在|当前|切换|换好|换了/u.test(query)
    || /翻译|引用|原话|写.{0,4}(?:故事|小说)|朋友|我的(?:音色|声音)|顺便|另外|以及|同时|并且/u.test(query)) return null;
  const text = String(draft ?? '').replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"\n]*"|```[\s\S]*?```/gu, '');
  const clauses = text.split(/[，,。；;！？!?\n]/u).filter(part => !/之前|以前|当时|不是没|并非没|不能说没/u.test(part));
  const denied = clauses.some(part => /(?:没|没有|尚未)(?:切换(?:成功)?|切成功|换成功|换好|换音色)|(?:没|没有)(?:看到|看见|收到).{0,12}(?:切换|音色|声音)|(?:不知道|不清楚|无法确认|没法确认|不确定|看不到|看不见).{0,12}(?:音色|切换|换好|声音)|(?:音色|切换).{0,12}(?:不知道|不清楚|没法确认|无法确认|不确定|看不到|看不见)/u.test(part));
  return denied ? '已经切好了，现在是「' + voice.label + '」。' : null;
}

// Project host readbacks without trusting historical prose or unscoped legacy
// assistant rows. The host re-runs this immediately before every model request.
export function runtimeEvidenceFromHistory({ scope, history = [], turnPlan, turnReceipts = [],
  voiceProfile, replyMode, activeImage, capabilities, now = Date.now() }) {
  validateScope(scope);
  const scoped = history.filter(row => row.qqAccountId === scope.accountId && !row.authorizationRevoked);
  const inputs = pendingUserInputs(history).filter(row => scoped.includes(row));
  const parts = inputs.flatMap(row => row.audio?.parts ?? []);
  const statuses = parts.map(part => part.status);
  const recognition = statuses.length && statuses.every(state => state === 'transcribed') ? 'transcribed'
    : statuses.some(state => ['transcribed', 'partial'].includes(state)) ? 'partial'
      : ['failed', 'unavailable', 'cancelled'].find(state => statuses.includes(state)) ?? 'unknown';
  const own = value => ({ scope, value });
  const receipts = scoped.flatMap(row => [
    ...(row.deliveryReceipts ?? []),
    ...(row.imageRequest?.state === 'sent' && row.imageRequest.receipt
      ? [{ ...row.imageRequest.receipt, type: 'image', jobId: row.imageRequest.jobId }] : []),
  ]);
  const active = activeImage?.inputRecord?.message?.qqAccountId === scope.accountId ? activeImage : null;
  const imageRecord = active?.inputRecord?.message?.imageRequest
    ?? [...scoped].reverse().find(row => row.imageRequest)?.imageRequest;
  const image = active?.status ?? imageRecord;
  const tasks = [];
  if (image) {
    const jobId = active?.jobId ?? imageRecord?.jobId;
    const receipt = image.receipt ?? (imageRecord?.jobId === jobId ? imageRecord.receipt : undefined);
    const state = !active && !['sent', 'failed', 'cancelled', 'skipped'].includes(image.state) ? 'unconfirmed' : image.state;
    tasks.push({ kind: 'image', jobId, state,
      ...(receipt ? { receipt: { ...receipt, type: 'image', jobId: receipt.jobId ?? jobId } } : {}) });
  }
  return { scope, now,
    input: inputs.length ? own({ hasText: inputs.some(row => !!typedUserText(row)),
      hasAudio: inputs.some(row => !!row.audio), hasImages: inputs.some(row => !!row.vision), recognition }) : undefined,
    voiceProfile: own(voiceProfile), replyMode: own(replyMode), turnPlan: own(turnPlan),
    deliveries: [...receipts, ...turnReceipts].map(own), tasks: own(tasks), capabilities: own(capabilities) };
}
