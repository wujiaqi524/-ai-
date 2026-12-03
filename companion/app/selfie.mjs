// Portrait service. Health and preview routes never send messages.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { generateLocalImage, imageEngineStatus, imageGenerationProgress } from './image-engine.mjs';
import { choosePortrait, describeLocalImage, recordImageDelivery, lastImageDelivery, recentImageDeliveries, imageDeliveryForJob, catalogStatus, NoSuitableImageError } from './image-catalog.mjs';
import crypto from 'node:crypto';
import { GALLERY_SELECTION_VERSION } from './gallery-search.mjs';
import { summarizeArtworkFailures } from './character-art.mjs';
import { IMAGE_STAGE_TIMEOUT_MS } from './image-timeouts.mjs';
import { sendOnebotMessage, validQqMessageId } from './qq-send.mjs';
import { createMediaTransportGate, MEDIA_TRANSPORT_VERSION } from './media-transport.mjs';
import { IMAGE_REQUEST_TIMEOUT_MS } from './image-timeouts.mjs';
import { userRegistry } from './user-registry.mjs';
import { resolvePrincipal, permits, createAccessLease, ACCESS_POLICY_VERSION } from './access-policy.mjs';
import { TASK_RECOVERY_VERSION } from './task-store.mjs';
import { readImageCapabilities } from './image-capabilities.mjs';
import { diagnoseFailure, FAILURE_DIAGNOSTICS_VERSION } from './failure-diagnostics.mjs';
const ROOT = 'E:\\NimuQDock-dsh\\companion\\app';
const PORTRAITS = 'E:\\NimuQDock-dsh\\companion\\portrait';
function log(message) { fs.appendFileSync(path.join(ROOT, 'logs', 'selfie.log'), `${new Date().toISOString()} ${message}\n`, 'utf8'); }
function listImages(directory = PORTRAITS) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return listImages(file);
    return entry.isFile() && /\.(png|jpe?g|webp)$/i.test(entry.name) && fs.statSync(file).size > 8000 ? [file] : [];
  });
}
function publicFailure(error) {
  const message = String(error?.message ?? '');
  if (error?.code === 'reference_limit_exceeded') return { state: 'failed', error: { code: 'reference_limit_exceeded', message: '这次动作、换装、配饰和画风组合太多，暂时无法一起处理。请减少一两项要求；这次没有生成或发送图片。' } };
  if (error?.code === 'reference_role_conflict') return { state: 'failed', error: { code: 'reference_role_conflict', message: '这组表情和动作参考还会互相影响，暂时不能一起画。可以先减少一个要求；这次没有生成或发送图片。' } };
  if (error?.code === 'reference_review_invalid') return { state: 'failed', error: { code: 'reference_review_invalid', message: '参考文件或审阅记录需要重新核对，这次没有开始画图。' } };
  if (error?.code === 'authorization-revoked') return { state: 'cancelled', error: { code: 'authorization-revoked', message: '发送前授权已撤销，这次没有发送图片。' } };
  if (error?.name === 'AbortError') return { state: 'cancelled', error: { code: 'cancelled', message: '图片任务已取消。' } };
  if (error?.code === 'transport-unavailable') return { state: 'failed', error: { code: 'transport-unavailable', message: '当前 QQ 连接无法确认可用，这次没有发送图片；恢复后不会自动补发。' } };
  if (error?.code === 'delivery_unconfirmed') return { state: 'unconfirmed', error: { code: 'delivery_unconfirmed', message: '图片是否送达尚未确认，不会自动重发。' } };
  if (error?.code === 'delivery_rejected') return { state: 'failed', error: { code: 'delivery_rejected', message: 'QQ 明确拒绝了图片发送，这次没有成功发送。' } };
  if (error?.code === 'missing_reference_materials') {
    const labels = [...new Set((Array.isArray(error.missingMaterials) ? error.missingMaterials : [])
      .filter(label => ['场景', '服饰', '动作', '配饰', '表情'].includes(label)))];
    return { state: 'failed', error: { code: 'missing_reference_materials', message: labels.length
      ? `缺少匹配的${labels.join('、')}参考素材，这次没有生成或发送图片。`
      : '缺少匹配的参考素材，这次没有生成或发送图片。' } };
  }
  if (error?.code === 'image_render_timeout') return { state: 'failed', error: { code: 'image_render_timeout', message: '图片生成超时，这次没有发送。' } };
  if (error instanceof NoSuitableImageError) return { state: 'skipped', error: { code: 'no_suitable_image', message: '这次没有找到适合当前话题的图片。' } };
  if (/generator is busy|image generator is busy/iu.test(message)) return { state: 'failed', error: { code: 'image_busy', message: '图片生成器正忙，这次没有完成。' } };
  if (error?.code === 'artwork_validation_failed' || /failed character\/style validation|artwork failed|visual validation/iu.test(message)) {
    const details = summarizeArtworkFailures(error?.failedChecks);
    return { state: 'failed', error: { code: 'quality_rejected', message: details ? `${details}未通过检查，这次没有发送。` : '生成的图片没有通过角色和画面检查，这次没有发送。' } };
  }
  if (/delivery unconfirmed|send_private_msg|retcode/iu.test(message)) return { state: 'failed', error: { code: 'delivery_unconfirmed', message: '没有收到图片发送成功的确认，这次不能算已发送。' } };
  return { state: 'failed', error: { code: 'image_processing_failed', message: '图片处理没有成功，这次没有确认发送。' } };
}
export function createSelfieHandler(overrides = {}) {
  const deps = { fetch: globalThis.fetch, log, listImages, generateImage: generateLocalImage, engineStatus: imageEngineStatus, generationProgress: imageGenerationProgress,
    capabilities: readImageCapabilities,
    chooseImage: choosePortrait, describeImage: describeLocalImage, recordDelivery: recordImageDelivery,
    lastDelivery: lastImageDelivery, recentDeliveries: recentImageDeliveries, deliveryForJob: imageDeliveryForJob,
    understandingStatus: catalogStatus,
    createTransportGate: options => createMediaTransportGate({ ...options, fetchFn: deps.fetch }),
    loadUsers: () => userRegistry.readForAccess(),
    readImage: (file) => fs.readFileSync(file), ...overrides };
  const last = new Map();
  const jobs = new Map();
  let lastFailure = null;
  const controllers = new Map();
  const stageForState = { accepted: 'accepted', generating: 'preparing', ready: 'ready', delivering: 'delivering', sent: 'sent', failed: 'failed', unconfirmed: 'unconfirmed', cancelled: 'cancelled', skipped: 'skipped' };
  const terminalStates = new Set(['sent', 'failed', 'unconfirmed', 'cancelled', 'skipped']);
  const snapshotJob = (job) => {
    const now = Date.now();
    const stageTimes = Object.fromEntries(Object.entries(job.stageTimes ?? {}).map(([stage, timing]) => [stage, {
      ...timing,
      durationMs: timing.endedAt == null ? Math.max(0, now - timing.startedAt) : timing.durationMs,
    }]));
    return {
      ...job,
      stageTimes,
      stageElapsedMs: Math.max(0, now - (job.stageStartedAt ?? job.createdAt)),
      totalElapsedMs: Math.max(0, now - job.createdAt),
      totalDurationMs: job.finishedAt ? job.totalDurationMs : Math.max(0, now - job.createdAt),
    };
  };
  const pruneJobs = () => {
    const cutoff = Date.now() - 20 * 60_000;
    for (const [id, job] of jobs) if (terminalStates.has(job.state) && !controllers.has(id) && job.updatedAt < cutoff) { jobs.delete(id); }
  };
  const makeJobRoom = () => {
    if (jobs.size < 200) return true;
    const oldestTerminal = [...jobs].find(([, job]) => terminalStates.has(job.state) && !controllers.has(job.id))?.[0];
    if (!oldestTerminal) return false;
    jobs.delete(oldestTerminal);
    return true;
  };
  const updateJob = (id, recipient, state, detail = {}) => {
    pruneJobs();
    const now = Date.now();
    const prior = jobs.get(id) ?? { id, jobId: id, recipient, createdAt: now, startedAt: now, stage: null, stageTimes: {} };
    const stage = detail.stage ?? stageForState[state] ?? prior.stage ?? 'accepted';
    const stageTimes = { ...(prior.stageTimes ?? {}) };
    let stageStartedAt = prior.stageStartedAt ?? now;
    if (prior.stage !== stage) {
      const previousTiming = prior.stageTimes?.[prior.stage];
      if (previousTiming && previousTiming.endedAt == null) stageTimes[prior.stage] = { ...previousTiming, endedAt: now, durationMs: Math.max(0, now - previousTiming.startedAt) };
      stageStartedAt = now;
      stageTimes[stage] = { startedAt: now, endedAt: null, durationMs: null };
      const previousStageDurationMs = prior.stage ? Math.max(0, now - (prior.stageStartedAt ?? prior.createdAt)) : 0;
      deps.log(`[image job=${id}] recipient=${recipient} previousStage=${prior.stage ?? 'none'} previousStageDurationMs=${previousStageDurationMs} stage=${stage}${detail.failureStage ? ` failureStage=${detail.failureStage}` : ''}`);
    }
    if (terminalStates.has(state)) {
      const timing = stageTimes[stage];
      if (timing && timing.endedAt == null) stageTimes[stage] = { ...timing, endedAt: now, durationMs: Math.max(0, now - timing.startedAt) };
    }
    const failureStage = detail.failureStage ?? (state === 'failed' || state === 'cancelled' ? (prior.failureStage ?? prior.stage ?? 'accepted') : prior.failureStage);
    const finishedAt = terminalStates.has(state) ? (prior.finishedAt ?? now) : prior.finishedAt;
    jobs.set(id, { ...prior, ...detail, id, jobId: id, recipient, state, stage, stageStartedAt, stageTimes,
      ...(failureStage ? { failureStage } : {}), ...(finishedAt ? { finishedAt, totalDurationMs: Math.max(0, finishedAt - prior.createdAt) } : {}), updatedAt: now });
  };
  return async (req, res) => {
    const reply = (status, body) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); };
    let activeJobId = '';
    let stopAuthorization = () => {};
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (!['GET', 'POST'].includes(req.method)) return reply(405, { ok: false, error: 'method not allowed' });
      if (url.pathname === '/capabilities') return reply(200, { ok: true, capabilities: deps.capabilities({ engine: deps.engineStatus() }) });
      if (url.pathname === '/health') return reply(200, { ok: true, accessPolicyVersion: ACCESS_POLICY_VERSION, mediaTransportVersion: MEDIA_TRANSPORT_VERSION,
        diagnosticsVersion: FAILURE_DIAGNOSTICS_VERSION, lastFailure,
        imageCapabilities: (() => { const value = deps.capabilities({ engine: deps.engineStatus() }); return { version: value.version, state: value.state,
          candidates: value.cases.filter(item => item.canAttempt).length, reviewed: value.cases.filter(item => item.materialsReviewed).length,
          verifiedPresets: value.cases.filter(item => item.sampleVerified).length }; })(),
        taskRecovery: { version: TASK_RECOVERY_VERSION, activeJobs: controllers.size, readOnlyReceiptRecovery: true },
        recipientRouting: true, portraitOnly: false, imageGeneration: deps.engineStatus(), portraits: deps.listImages().length, imageUnderstanding: deps.understandingStatus(deps.listImages()), gallerySelection: { version: GALLERY_SELECTION_VERSION, maxCandidates: 24 } });
      if (url.pathname === '/progress') {
        const id = String(url.searchParams.get('id') ?? '');
        if (!/^[a-f0-9-]{36}$/iu.test(id)) return reply(400, { ok: false });
        const uid = String(url.searchParams.get('to') ?? '');
        if (!/^\d{5,15}$/.test(uid)) return reply(400, { ok: false });
        pruneJobs();
        const job = jobs.get(id);
        const users = deps.loadUsers();
        const person = resolvePrincipal(users, uid, { accountId: url.searchParams.get('account') ?? '' });
        if (!permits(users, person, 'tasks')) return reply(403, { ok: false });
        if (job && uid !== job.recipient) return reply(404, { ok: false });
        const requestedAccount = url.searchParams.get('account');
        if (job && requestedAccount != null && job.accountId !== requestedAccount) return reply(404, { ok: false });
        if (!job) {
          const stored = deps.deliveryForJob(uid, id);
          if (!stored || !validQqMessageId(stored.messageId) || (requestedAccount != null && stored.accountId !== requestedAccount)) return reply(200, { ok: true, progress: null });
          return reply(200, { ok: true, progress: { id, jobId: id, recipient: uid, accountId: stored.accountId,
            state: 'sent', restoredReceipt: true, receipt: { messageId: stored.messageId, description: stored.description,
              jobId: id, ts: stored.ts, confirmedAt: stored.ts } } });
        }
        const engine = deps.generationProgress(id, uid);
        return reply(200, { ok: true, progress: { ...snapshotJob(job), ...(engine ? { generation: engine, missingMaterials: engine.missingMaterials } : {}) } });
      }
      if (!['/selfie', '/preview', '/cancel'].includes(url.pathname)) return reply(404, { ok: false });
      const uid = String(url.searchParams.get('to') ?? '');
      if (!/^\d{5,15}$/.test(uid)) return reply(400, { ok: false, error: 'valid recipient required' });
      const users = deps.loadUsers();
      const person = resolvePrincipal(users, uid, { accountId: url.searchParams.get('account') ?? '' });
      if (!permits(users, person, 'gallery')) return reply(403, { ok: false, error: 'recipient not allowed' });
      if (url.pathname === '/cancel') {
        const id = String(url.searchParams.get('job') ?? '');
        const job = jobs.get(id);
        if (!job || job.recipient !== uid) return reply(404, { ok: false });
        const requestedAccount = url.searchParams.get('account');
        if (requestedAccount != null && job.accountId !== requestedAccount) return reply(404, { ok: false });
        if (!['accepted', 'generating', 'ready'].includes(job.state)) return reply(409, { ok: false, state: job.state, error: 'job can no longer be cancelled' });
        const controller = controllers.get(id);
        if (controller) controller.abort();
        updateJob(id, uid, 'cancelled', { reason: 'cancelled by request', error: { code: 'cancelled', message: '图片任务已取消。' } });
        return reply(200, { ok: true, jobId: id, ...snapshotJob(jobs.get(id)) });
      }
      const images = deps.listImages();
      if (url.pathname === '/preview') return reply(200, { ok: true, recipient: uid, portraits: images.length, willSend: false });
      const prompt = String(url.searchParams.get('prompt') ?? '').trim().slice(0, 4000);
      if (prompt && !permits(users, person, 'generate')) return reply(403, { ok: false, error: 'generation not granted' });
      const admittedAccess = createAccessLease({ initialUsers: users, getUsers: deps.loadUsers, userId: uid,
        accountId: person.accountId, capability: prompt ? 'generate' : 'gallery' });
      const previous = last.get(uid) ?? deps.lastDelivery(uid)?.file;
      const excluded = [...new Set([previous, ...deps.recentDeliveries(uid).map(record => record.file)].filter(Boolean))];
      const pool = images;
      const requestedId = String(url.searchParams.get('job') ?? '');
      const requestId = /^[a-f0-9-]{36}$/iu.test(requestedId) ? requestedId : crypto.randomUUID();
      const accountId = url.searchParams.get('account') ?? undefined;
      pruneJobs();
      const priorReceipt = deps.deliveryForJob(uid, requestId);
      if (priorReceipt) {
        if (accountId != null && priorReceipt.accountId !== accountId) return reply(409, { ok: false, jobId: requestId,
          state: 'unconfirmed', error: { code: 'receipt-account-unconfirmed', message: '旧回执的机器人账号未匹配，这次不会重发。' } });
        // An invalid stored receipt must neither confirm delivery nor trigger a resend.
        if (!validQqMessageId(priorReceipt.messageId)) return reply(502, { ok: false, jobId: requestId, state: 'unconfirmed', error: { code: 'delivery_unconfirmed', message: '没有收到图片发送成功的确认，这次不能算已发送。' } });
        const receipt = { recipient: uid, messageId: priorReceipt.messageId, ts: priorReceipt.ts, sentAt: priorReceipt.sentAt ?? priorReceipt.ts, description: priorReceipt.description, generated: !!priorReceipt.generated };
        if (jobs.has(requestId) || makeJobRoom()) {
          updateJob(requestId, uid, 'sent', { receipt, mode: priorReceipt.generated ? 'generate' : 'select' });
          return reply(200, { ok: true, ...snapshotJob(jobs.get(requestId)), ...receipt, duplicate: true });
        }
        return reply(200, { ok: true, jobId: requestId, state: 'sent', ...receipt, duplicate: true });
      }
      if (jobs.has(requestId)) return reply(409, { ok: false, error: 'job id already in use; choose a new id' });
      if (!makeJobRoom()) return reply(503, { ok: false, error: 'image job history is full; retry after active jobs finish' });
      activeJobId = requestId;
      const controller = new AbortController();
      controllers.set(requestId, controller);
      const checkAuthorization = () => { if (!admittedAccess()) controller.abort(Object.assign(new Error('Image authorization revoked'), { name: 'AbortError', code: 'authorization-revoked' })); };
      const authorizationTimer = setInterval(checkAuthorization, 250); authorizationTimer.unref?.();
      stopAuthorization = () => clearInterval(authorizationTimer);
      controller.signal.addEventListener('abort', stopAuthorization, { once: true });
      checkAuthorization();
      updateJob(requestId, uid, 'accepted', { mode: prompt ? 'generate' : 'select' });
      if (!prompt && !images.length) {
        updateJob(requestId, uid, 'skipped', { reason: 'portrait library empty' });
        controllers.delete(requestId);
        return reply(200, { ok: true, ...snapshotJob(jobs.get(requestId)), reason: 'no suitable gallery image' });
      }
      const requestedAge = Number(url.searchParams.get('maxAgeMs') ?? IMAGE_REQUEST_TIMEOUT_MS);
      if (!Number.isSafeInteger(requestedAge) || requestedAge < 1) throw Object.assign(Error('Invalid task deadline'), { code: 'transport-unavailable' });
      const gate = deps.createTransportGate({ accountId, maxAgeMs: Math.min(requestedAge, IMAGE_REQUEST_TIMEOUT_MS) });
      const initialAccount = await gate.assertReady({ signal: controller.signal, stage: 'before-start' });
      checkAuthorization(); controller.signal.throwIfAborted();
      const initialUsers = deps.loadUsers();
      if (!permits(initialUsers, resolvePrincipal(initialUsers, uid, { accountId: initialAccount.id }), prompt ? 'generate' : 'gallery')) {
        throw Object.assign(Error('Authorization revoked'), { code: 'authorization-revoked' });
      }
      updateJob(requestId, uid, 'accepted', { accountId: initialAccount.id });
      updateJob(requestId, uid, 'generating', { stage: prompt ? 'renderer_acquisition' : 'preparing' });
      const reportProgress = (progress) => {
        if (!progress?.stage) return;
        if (progress.stage === 'failed' || progress.stage === 'cancelled') {
          const current = jobs.get(requestId);
          updateJob(requestId, uid, current?.state ?? 'generating', {
            stage: current?.stage ?? progress.failureStage ?? 'renderer_acquisition',
            generation: progress,
            ...(progress.failureStage ? { failureStage: progress.failureStage } : {}),
          });
          return;
        }
        updateJob(requestId, uid, 'generating', { stage: progress.stage, missingMaterials: progress.missingMaterials ?? [], generation: progress });
      };
      const generated = prompt ? await deps.generateImage(prompt, { requestId, recipient: uid, signal: controller.signal, onProgress: reportProgress }) : null;
      checkAuthorization(); controller.signal.throwIfAborted();
      updateJob(requestId, uid, 'generating', { stage: 'describing' });
      const chosen = generated ? { file: generated.file, description: await deps.describeImage(generated.file, undefined, { signal: controller.signal }) }
        : await deps.chooseImage(url.searchParams.get('request') || '挑一张你现在想分享的角色图片', pool, { signal: controller.signal, previous: excluded, allowReuse: false });
      const { file, description } = chosen;
      if (!description) throw Error('Image contents unknown; not sent');
      updateJob(requestId, uid, 'ready', { description: description.slice(0, 800), generated: !!generated });
      checkAuthorization(); controller.signal.throwIfAborted();
      const image = generated?.bytes ?? deps.readImage(file);
      const account = await gate.assertReady({ signal: controller.signal, stage: 'before-send' });
      checkAuthorization();
      controller.signal.throwIfAborted();
      const currentUsers = deps.loadUsers();
      const currentPerson = resolvePrincipal(currentUsers, uid, { accountId: account.id });
      if (!permits(currentUsers, currentPerson, generated ? 'generate' : 'gallery')) throw Object.assign(Error('Authorization revoked'), { code: 'authorization-revoked' });
      updateJob(requestId, uid, 'delivering');
      const result = await sendOnebotMessage(deps.fetch, account, '/send_private_msg', {
        user_id: Number(uid), message: [{ type: 'image', data: { file: 'base64://' + image.toString('base64') } }],
      }, { timeoutMs: IMAGE_STAGE_TIMEOUT_MS.delivering });
      if (!result.ok) throw Object.assign(Error('Image delivery not confirmed'), { code: result.state === 'failed' ? 'delivery_rejected' : 'delivery_unconfirmed' });
      last.set(uid, file);
      try { deps.recordDelivery(uid, { file, description, messageId: result.messageId, ts: Date.now(), generated: !!generated, jobId: requestId, accountId: account.id }); }
      catch (error) { deps.log(`[image job=${requestId}] recipient=${uid} WARN image receipt persistence failed: ${error.message}`); }
      const sentAt = Date.now();
      const receipt = { recipient: uid, accountId: account.id, messageId: result.messageId, ts: sentAt, sentAt, description: description.slice(0, 800), generated: !!generated };
      updateJob(requestId, uid, 'sent', { receipt });
      controllers.delete(requestId);
      deps.log(`[image job=${requestId}] recipient=${uid} state=sent messageId=${result.messageId} bytes=${image.length} portrait=${path.basename(file)}`);
      return reply(200, { ok: true, ...snapshotJob(jobs.get(requestId)), ...receipt, bytes: image.length });
    } catch (error) {
      const existing = jobs.get(activeJobId);
      const failure = publicFailure(error);
      const diagnosis = diagnoseFailure('image', { code: failure.error.code, reason: error?.reason });
      if (!['cancelled', 'skipped'].includes(failure.state)) lastFailure = { ...diagnosis, at: new Date().toISOString() };
      failure.diagnosis = diagnosis;
      if (existing) {
        const failureStage = ['failed', 'unconfirmed'].includes(failure.state) ? (existing.failureStage ?? existing.stage) : undefined;
        updateJob(activeJobId, existing.recipient, failure.state, {
          error: failure.error,
          ...(failureStage ? { failureStage } : {}),
          ...(failure.state === 'cancelled' ? { reason: failure.error.code } : {}),
          ...(['failed', 'unconfirmed'].includes(failure.state) ? { failureDetail: diagnosis.label + '。' + diagnosis.action } : {}),
        });
      }
      controllers.delete(activeJobId);
      if (error instanceof NoSuitableImageError) {
        deps.log(`[image job=${activeJobId || 'unassigned'}] recipient=${existing?.recipient ?? ''} state=skipped: no suitable gallery image`);
        return reply(200, { ok: true, ...(existing ? snapshotJob(jobs.get(activeJobId)) : {}), jobId: activeJobId || undefined, ...failure });
      }
      deps.log(`[image job=${activeJobId || 'unassigned'}] state=${failure.state} stage=${existing?.stage ?? 'request'} failureStage=${existing?.failureStage ?? ''} ERR ${diagnosis.code}`);
      if (failure.state === 'cancelled') return reply(200, { ok: false, ...(existing ? snapshotJob(jobs.get(activeJobId)) : {}), jobId: activeJobId || undefined, ...failure });
      return reply(502, { ok: false, ...(existing ? snapshotJob(jobs.get(activeJobId)) : {}), jobId: activeJobId || undefined, ...failure });
    } finally {
      stopAuthorization();
    }
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.length > 2) throw new Error('Use the service; no command-line test sends');
  http.createServer(createSelfieHandler()).listen(9528, '127.0.0.1', () => log('selfie service on 9528 (portraitOnly, recipientRouting, safe preview)'));
}
