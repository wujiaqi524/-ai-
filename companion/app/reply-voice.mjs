// Manual private-chat voice replies. Sending is injected and never retried here.
import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { voiceClient } from './voice-client.mjs';
import { sendOnebotMessage, validQqMessageId } from './qq-send.mjs';
import { withDeadline } from './deadline.mjs';
import { readVoiceProfile, currentVoiceRevision, matchesReviewedVoice, matchesGeneratedVoice } from './voice-profile.mjs';
import { readVoiceChatSettings } from './voice-chat-settings.mjs';
import { MEDIA_TRANSPORT_VERSION } from './media-transport.mjs';
import { recognitionInputStatus } from './qq-audio.mjs';
import { prepareVoiceText, requestsExactVoice, voiceTextFallbackNotice, VOICE_TEXT_VERSION, VOICE_SPOKEN_POLICY, voiceTextNormalizationEnabled } from './voice-text.mjs';
import { voiceReplyModes } from './voice-reply-mode.mjs';
import { readVoiceEngineFiles } from './voice-engine-status.mjs';
import { VOICE_LIBRARY_VERSION } from './voice-library.mjs';
import { diagnoseFailure } from './failure-diagnostics.mjs';
import { verifyGeneratedSpeech, VOICE_CONTENT_VERSION } from './voice-content-check.mjs';
export { readVoiceChatSettings } from './voice-chat-settings.mjs';

const loadedAt = new Date().toISOString();
const codecRequire = createRequire(new URL('../dsh-home/profiles/web/node_modules/dsh-self/package.json', import.meta.url));
export const VOICE_EXPRESSION_POLICY = '语音像平时随口聊天，情绪跟着这轮内容变化：可以亲近、开心、惊讶、疑惑、思考、安慰或轻松打趣，也允许平静陈述。语气词不限词表，例如呀、啊、耶、哦、嗯、欸、咦、哇、唔只是例子；按语境自然选用，也可以不用。丰富表达靠措辞、句式和自然停顿，不是每句硬加语气词。不固定口头禅，不连续堆词，不刻意夹嗓、撒娇或拖长尾音，不把括号里的情绪说明写进要读的正文。用户需要认真回答时优先清楚准确，不为活泼而打断意思。';

export function voiceRuntimeStatus({ profile = readVoiceProfile(), settings = readVoiceChatSettings(),
  recognition = recognitionInputStatus(), engineFiles = readVoiceEngineFiles(),
  readVoiceBytes = id => readFileSync(new URL(`./voice-engine/breeze/voices/${id}.breeze`, import.meta.url)) } = {}) {
  let identityVerified = false;
  try {
    const id = profile?.voice?.id;
    const expected = profile?.voice?.sha256;
    if (/^[A-Za-z0-9_-]{1,64}$/u.test(id)) {
      const bytes = readVoiceBytes(id);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      identityVerified = bytes.subarray(0, 4).toString() === 'BRZV' && expected === sha256
        && matchesReviewedVoice({ id, sha256 }, 'speech', profile);
    }
  } catch {}
  return { loadedAt, enabled: settings.enabled, engine: 'breeze-local', mediaTransportVersion: MEDIA_TRANSPORT_VERSION, replyMode: 'explicit-or-personal-continuous',
    continuous: voiceReplyModes.status(),
    settings, queue: voiceClient.status(), recognitionAvailable: recognition.available, recognition, mode: profile?.mode ?? 'unconfigured',
    voiceId: profile?.voice?.id ?? null, switchingEnabled: profile?.switchingEnabled === true,
    voiceLabel: profile?.voice?.label ?? null, voiceLibraryVersion: VOICE_LIBRARY_VERSION,
    speech: { reviewed: profile?.schemaVersion === 2
      ? profile.voices?.find(voice => voice.id === profile.voice.id)?.listeningReview === 'approved'
      : profile?.reviews?.speech?.status === 'approved',
      authorized: matchesReviewedVoice(profile?.voice, 'speech', profile), identityVerified,
      engineFiles,
      canAttempt: settings.enabled === true && engineFiles.ready === true && identityVerified,
      runtimeCheckVersion: 'voice-live-fix-20261130a',
      latencyVersion: 'voice-resident-20261130a',
      textPolicyVersion: VOICE_TEXT_VERSION, spokenTextSeparate: true, normalizationEnabled: voiceTextNormalizationEnabled(),
      pauseControl: 'punctuation-only', listeningReviewPending: true,
      contentCheck: { version: VOICE_CONTENT_VERSION, enabled: true, localOnly: true, timeoutMs: 15000, listeningQualityVerified: false } },
    singing: { reviewed: profile?.reviews?.singing?.status === 'approved', available: false } };
}

export function explicitlyRequestsVoice(input) {
  const text = String(input ?? '').split(/\n【本条/u)[0]
    .replace(/```[\s\S]*?(?:```|$)|“[^”]*”|「[^」]*」|『[^』]*』|"[^"\n]*"/gu, '');
  if (/(?:不要|不用|别|不想|不许|取消|停止|先不)[^，。！？；\n]{0,8}(?:语音|听你的声音)|还是(?:用|发|回)?文字|只(?:用|发|回)?文字|(?:^|\n)(?:算了|不用了|取消)[。！!\s]*$/u.test(text)) return false;
  if (/怎么|如何|教程|接口|代码|(?:语音|声音).{0,8}(?:功能|设置)|(?:之前|刚才|昨天|已经).{0,8}(?:发|听).{0,8}语音/u.test(text)) return false;
  return /(?:发|来|回)(?:给我)?(?:一(?:条|段|句)|条|段|个|一下)?语音|用语音(?:跟我|给我|和我)?(?:说|回|聊)|语音(?:回复|回我|跟我说|说句话)|想听(?:听)?你的声音|让我听(?:听)?你的声音/u.test(text);
}

export function voiceCapabilityContext(histKey, userText, { profile = readVoiceProfile(), settings = readVoiceChatSettings(), requested,
  engineReady = readVoiceEngineFiles().ready,
  identityVerified = voiceRuntimeStatus({ profile, settings }).speech.identityVerified,
  recognitionAvailable = recognitionInputStatus().available } = {}) {
  const available = /^qq:\d+$/u.test(histKey) && settings.enabled && engineReady && identityVerified === true
    && matchesReviewedVoice(profile?.voice, 'speech', profile);
  const input = recognitionAvailable
    ? '当前已接入QQ语音转写；本轮是否听清以实际语音附件为准，未转写成功时不猜内容。'
    : '当前QQ语音识别不可用，不假装听懂语音。';
  if (!available) return '\n' + input + '当前不能发送QQ语音。这里的语音能力是聊天里的录音条，不是实时通话；不要要求用户发起通话或点击通话按钮。对方要求语音时简短说明现在只能用文字，不承诺稍后补发。';
  return '\n' + input + '这里支持QQ语音消息（聊天里的录音条），不支持实时语音通话；不需要用户拨打电话、点通话按钮或先发起通话，不能声称只有通话才能出声。本条明确请求或本人已保存的连续语音模式生效时，系统会尝试将简短回复转成语音；本轮是否采用语音以动作计划为准。长解释、代码和不适合朗读的内容保留完整文字。不擅自开启连续模式。不要声称已经发送，发送成功只由实际回执确认。'
    + '\n唱歌仍需单独制作样音并审核，目前不能把普通朗读或读歌词说成已经唱歌、发送演唱。'
    + ((requested === undefined ? explicitlyRequestsVoice(userText) : requested === true)
      ? `\n这轮准备自然的短回复，最多${settings.maxChars ?? 120}字；不要先回答“不能发语音”，也不要把生成过程说给对方。\n` + VOICE_EXPRESSION_POLICY + '\n' + VOICE_SPOKEN_POLICY : '');
}

export async function encodeVoiceForQq(record) {
  const wav = await readFile(record.audio);
  const encoded = await encodeVoiceSample(wav);
  const file = record.audio.replace(/\.wav$/iu, '.silk');
  if (file === record.audio) throw new Error('Expected a WAV voice result');
  await writeFile(file, encoded.silk);
  return { ...encoded, file };
}
export async function encodeVoiceSample(wav) {
  const codec = codecRequire('silk-wasm');
  const info = codec.getWavFileInfo(wav);
  const sourceMs = info.chunkInfo.filter(chunk => chunk.chunkId === 'data').reduce((sum, chunk) => sum + chunk.dataLength, 0) / info.fmt.bytesPerSec * 1000;
  if (!Number.isFinite(sourceMs) || sourceMs <= 0) throw new Error('Invalid source voice duration');
  const result = await codec.encode(wav, 0); // The installed codec accepts WAV directly.
  let silk = Buffer.from(result.data);
  if (silk.subarray(0, 9).toString('ascii') === '#!SILK_V3') silk = Buffer.concat([Buffer.from([2]), silk]);
  if (silk[0] !== 2 || silk.subarray(1, 10).toString('ascii') !== '#!SILK_V3' || !Number.isFinite(result.duration) || result.duration <= 0) throw new Error('Invalid encoded voice');
  const frameDurationMs = codec.getDuration(silk);
  // SILK uses 20ms frames. Permit frame rounding, reject lost tails or extra runs.
  requireVoiceDurationMatch(sourceMs, frameDurationMs, result.duration);
  return { silk, durationMs: frameDurationMs, sourceDurationMs: sourceMs };
}

export function requireVoiceDurationMatch(sourceMs, frameMs, reportedMs) {
  if (![sourceMs, frameMs, reportedMs].every(value => Number.isFinite(value) && value > 0)
      || Math.abs(frameMs - sourceMs) > 60 || Math.abs(reportedMs - frameMs) > 60) throw new Error('Encoded voice duration differs from source');
}

export async function sendPrivateVoice(fetchFn, cfg, userId, encoded) {
  if (!/^\d+$/u.test(String(userId)) || !Buffer.isBuffer(encoded?.silk) || encoded.silk[0] !== 2
      || encoded.silk.subarray(1, 10).toString('ascii') !== '#!SILK_V3') throw new Error('Invalid private voice message');
  return sendOnebotMessage(fetchFn, cfg, '/send_private_msg', {
    user_id: userId, message: [{ type: 'record', data: { file: 'base64://' + encoded.silk.toString('base64') } }],
  });
}

export async function deliverManualVoiceReply({ userText, replyText, histKey, turnGuard, sendVoice, requested, turnId, onSending = () => {},
  isModeCurrent = () => true,
  checkTransport = async () => {},
  getSettings = readVoiceChatSettings, getProfile = readVoiceProfile, synthesize = voiceClient.synthesize.bind(voiceClient),
  verifySpeech = verifyGeneratedSpeech, encode = encodeVoiceForQq } = {}) {
  const current = () => isModeCurrent() && (!turnGuard || (turnGuard.isCurrent() && !turnGuard.signal?.aborted));
  if (!current()) return { state: 'superseded' };
  const settings = getSettings();
  if (!settings.enabled || !/^qq:\d+$/u.test(histKey) || typeof sendVoice !== 'function'
    || !(requested === undefined ? explicitlyRequestsVoice(userText) : requested === true)) return { state: 'text' };
  let profile;
  try { profile = structuredClone(getProfile()); }
  catch { return { state: 'text', reason: 'voice-profile-unavailable' }; }
  if (!matchesReviewedVoice(profile?.voice, 'speech', profile)) return { state: 'text', reason: 'voice-awaiting-review' };
  let prepared;
  try { prepared = prepareVoiceText(replyText, { maxChars: settings.maxChars, exact: requestsExactVoice(userText), normalize: voiceTextNormalizationEnabled() }); }
  catch { return { state: 'text', reason: 'unsuitable-text', textReason: 'preparation-failed' }; }
  if (!prepared.eligible) return { state: 'text', reason: 'unsuitable-text', textReason: prepared.reason, notice: voiceTextFallbackNotice(prepared.reason) };
  let voice, encoded, synthesisMs, verificationMs, encodingMs, encoding = false;
  const matchesCurrentVoice = () => {
    try { return matchesGeneratedVoice(voice, 'speech', profile) && matchesGeneratedVoice(voice, 'speech', getProfile()); }
    catch { return false; }
  };
  try {
    await checkTransport({ signal: turnGuard?.signal, stage: 'before-enqueue' });
    if (!current()) return { state: 'superseded' };
    await withDeadline(async signal => {
      const synthesisStarted = Date.now();
      voice = await synthesize(prepared.spokenText, { delivery: settings.delivery, signal, timeoutMs: settings.timeoutMs,
        ...(profile.personalScope ? { voiceProfile: profile } : {}),
        beforeStart: queueSignal => {
          if (!current() || !getSettings().enabled) throw Error('Voice reply no longer enabled');
          const selected = getProfile();
          if (!selected || selected.revision !== profile.revision || selected.voice?.id !== profile.voice.id
            || selected.voice?.sha256 !== profile.voice.sha256) throw Error('Voice choice changed while queued');
          return checkTransport({ signal: queueSignal, stage: 'before-start' });
        } });
      synthesisMs = Date.now() - synthesisStarted;
      signal.throwIfAborted();
      if (!current() || !getSettings().enabled) throw Error('Voice reply no longer enabled');
      if (!matchesCurrentVoice()) throw new Error('生成声音与当前选择不同');
      const verificationStarted = Date.now();
      const check = await verifySpeech(voice, prepared.spokenText, { signal, timeoutMs: 15000 });
      verificationMs = Date.now() - verificationStarted;
      signal.throwIfAborted();
      if (!current() || !getSettings().enabled) throw Error('Voice reply no longer enabled');
      if (!matchesCurrentVoice()) throw Error('Voice choice changed during content check');
      if (check?.state !== 'matched') throw Object.assign(Error('Voice content unconfirmed'), {
        diagnosticCode: 'voice-content-unconfirmed', contentCheck: {
          state: check?.state === 'rejected' ? 'rejected' : 'unconfirmed',
          reason: ['invalid-expected-text', 'recognition-unconfirmed', 'text-differs', 'suspected-extra-repetition',
            'suspected-tail-loss', 'check-timeout', 'recognition-unavailable'].includes(check?.reason) ? check.reason : 'unknown',
        },
      });
      const encodingStarted = Date.now();
      encoding = true;
      encoded = await encode(voice);
      encoding = false;
      encodingMs = Date.now() - encodingStarted;
      signal.throwIfAborted();
    }, { timeout: settings.timeoutMs, signal: turnGuard?.signal, message: 'Voice reply timed out' });
  } catch (error) {
    const failure = diagnoseFailure('voice', encoding && error?.name !== 'TimeoutError'
      ? { code: 'voice-encoding-failed' } : error);
    if (error?.code === 'transport-unavailable') return current()
      ? { state: 'not-sent', reason: 'transport-unavailable', stage: error.stage, failure } : { state: 'superseded' };
    return current() ? { state: 'text', reason: 'generation-failed', error: failure.code, failure,
      ...(error.contentCheck ? { contentCheck: error.contentCheck } : {}) } : { state: 'superseded' };
  }
  if (!current()) return { state: 'superseded' };
  if (!getSettings().enabled) return { state: 'text', reason: 'disabled' };
  if (!matchesCurrentVoice()) return { state: 'text', reason: 'voice-awaiting-review' };
  const generatedIdentity = Object.freeze({ id: voice.savedVoice.id, sha256: voice.savedVoice.sha256,
    label: profile.voice.label ?? null, revision: currentVoiceRevision(profile) });
  let result, sendStarted = false;
  try {
    const checkedAccount = await checkTransport({ signal: turnGuard?.signal, stage: 'before-send' });
    if (!current()) return { state: 'superseded' };
    if (!getSettings().enabled) return { state: 'text', reason: 'disabled' };
    if (!matchesCurrentVoice()) return { state: 'text', reason: 'voice-awaiting-review' };
    await onSending();
    if (!current()) return { state: 'superseded' };
    if (!getSettings().enabled) return { state: 'text', reason: 'disabled' };
    if (!matchesCurrentVoice()) return { state: 'text', reason: 'voice-awaiting-review' };
    sendStarted = true;
    result = await sendVoice(encoded, checkedAccount);
  } catch (error) {
    if (!sendStarted && !current()) return { state: 'superseded' };
    if (!sendStarted && error?.code === 'action-save-failed') return { state: 'not-sent', reason: 'action-save-failed', failure: diagnoseFailure('storage', error) };
    if (!sendStarted && error?.code === 'transport-unavailable') return { state: 'not-sent', reason: 'transport-unavailable', stage: error.stage, failure: diagnoseFailure('voice', error) };
    return { state: 'unconfirmed', reason: 'transport-error', failure: diagnoseFailure('delivery', error) };
  }
  if (result?.ok && validQqMessageId(result.messageId)) return { state: 'sent', receipt: {
    type: 'voice', messageId: result.messageId, jobId: voice.jobId, file: encoded.file, voice: generatedIdentity,
    durationMs: encoded.durationMs, confirmedAt: Date.now(),
    spokenText: prepared.spokenText, spokenTextChanged: prepared.changed, speechTextVersion: prepared.version,
    contentCheck: { version: VOICE_CONTENT_VERSION, state: 'matched', source: 'local-asr-consistency', listeningQualityVerified: false },
    latency: { synthesisMs, verificationMs, encodingMs, modelReused: voice.modelReused === true,
      ...(Number.isFinite(voice.queueWaitMs) ? { queueWaitMs: voice.queueWaitMs } : {}) },
    ...(typeof turnId === 'string' && /^[a-f0-9-]{36}$/iu.test(turnId) ? { turnId } : {}),
  } };
  if (result?.state === 'failed') return current() ? { state: 'text', reason: 'voice-rejected', failure: diagnoseFailure('delivery', { code: 'api-rejected' }) } : { state: 'superseded' };
  // Unconfirmed may already be delivered. No text duplicate or resend.
  return { state: 'unconfirmed', reason: result?.code ?? 'missing-message-id', failure: diagnoseFailure('delivery', result) };
}
