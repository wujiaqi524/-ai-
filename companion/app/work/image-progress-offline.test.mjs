import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { createSelfieHandler } from '../selfie.mjs';
import { requestImage } from '../image-client.mjs';

test('wrong bot account cannot cancel an active task belonging to the same recipient', async () => {
  let started, release;
  const entered = new Promise(resolve => { started = resolve; });
  const harness = createHarness({
    generateImage: async () => {
      started(); await new Promise(resolve => { release = resolve; });
      return { file: 'fixture.png', bytes: Buffer.from('mock png') };
    },
  });
  const id = randomUUID();
  const pending = harness.call('GET', `/selfie?to=111111&account=fixture-account&job=${id}&prompt=offline`);
  await entered;
  try {
    const wrong = await harness.call('POST', `/cancel?to=111111&account=other-account&job=${id}`);
    assert.equal(wrong.status, 404);
    const unchanged = await harness.call('GET', `/progress?to=111111&account=fixture-account&id=${id}`);
    assert.equal(unchanged.body.progress.state, 'generating');
    assert.equal((await harness.call('POST', `/cancel?to=111111&account=fixture-account&job=${id}`)).body.state, 'cancelled');
  } finally { release(); await pending; }
  assert.equal(harness.deliveries.length, 0);
});

test('account-scoped image polling and lost-response recovery query the original job without resubmitting', async () => {
  const id = randomUUID(), calls = [];
  const result = await requestImage({ recipient: '111111', accountId: 'bot-a', request: 'offline', jobId: id, pollIntervalMs: 0 }, {
    fetchFn: async input => {
      const url = new URL(input); calls.push(url.pathname);
      assert.equal(url.searchParams.get('account'), 'bot-a');
      assert.equal(url.searchParams.get('to'), '111111');
      assert.equal(url.searchParams.get(url.pathname === '/progress' ? 'id' : 'job'), id);
      if (url.pathname === '/selfie') throw Error('mock lost response');
      assert.equal(url.pathname, '/progress');
      return { ok: true, json: async () => ({ progress: { jobId: id, state: 'sent', receipt: { messageId: 123 } } }) };
    },
  });
  assert.equal(result.state, 'sent');
  assert.equal(calls.filter(value => value === '/selfie').length, 1);
  assert.ok(calls.filter(value => value === '/progress').length >= 2);
});

test('aborted image request carries the original bot account to cancellation and final status', async () => {
  const id = randomUUID(), controller = new AbortController(), calls = [];
  const result = await requestImage({ recipient: '111111', accountId: 'bot-a', prompt: 'offline', jobId: id,
    signal: controller.signal, pollIntervalMs: 0 }, {
    fetchFn: async input => {
      const url = new URL(input); calls.push(url.pathname);
      assert.equal(url.searchParams.get('account'), 'bot-a');
      if (url.pathname === '/selfie') { controller.abort(); throw Error('cancelled'); }
      if (url.pathname === '/cancel') return { ok: true, status: 200, json: async () => ({ state: 'cancelled' }) };
      return { ok: true, json: async () => ({ progress: { jobId: id, state: 'cancelled' } }) };
    },
  });
  assert.equal(result.state, 'cancelled');
  assert.equal(calls.filter(value => value === '/cancel').length, 1);
  assert.equal(calls.filter(value => value === '/selfie').length, 1);
});

const users = { owner: '111111', roles: { '222222': 'user' }, defaultRole: 'none' };

for (const code of ['reference_limit_exceeded', 'reference_role_conflict']) {
  test(`${code} gives a plain failure and never delivers an image`, async () => {
    const harness = createHarness({ generateImage: async () => { throw Object.assign(Error('internal E:/private/source.png sha256=fixture'), { code }); } });
    const result = await harness.call('GET', `/selfie?to=111111&account=fixture-account&job=${randomUUID()}&prompt=offline`);
    assert.equal(result.body.state, 'failed');
    assert.equal(result.body.error.code, code);
    assert.match(result.body.error.message, /减少/);
    assert.doesNotMatch(result.body.error.message, /E:|sha256|\.png|reference_/u);
    assert.equal(harness.deliveries.length, 0);
  });
}

function createHarness(overrides = {}) {
  const logs = [];
  const deliveries = [];
  const handler = createSelfieHandler({
    log: line => logs.push(line),
    listImages: () => ['offline-image.png'],
    engineStatus: () => ({ available: true }),
    generationProgress: () => null,
    chooseImage: async () => ({ file: 'offline-image.png', description: '模拟图库图片' }),
    describeImage: async () => 'Q版小鲸鱼在海边',
    recordDelivery: (_recipient, record) => deliveries.push(record),
    lastDelivery: () => null,
    recentDeliveries: () => [],
    deliveryForJob: () => null,
    understandingStatus: () => ({}),
    loadUsers: () => users,
    readImage: () => Buffer.from('mock image bytes'),
    createTransportGate: () => ({ assertReady: async () => ({ id: 'fixture-account', apiBase: 'http://127.0.0.1:3000' }) }),
    fetch: async (url, options) => {
      assert.equal(url, 'http://127.0.0.1:3000/send_private_msg', 'only the injected fake sender may be called');
      assert.ok(JSON.parse(options.body).message, 'fake delivery must contain a mock payload');
      return { ok: true, json: async () => ({ retcode: 0, data: { message_id: 778899 } }) };
    },
    ...overrides,
  });
  const call = (method, url) => new Promise(resolve => {
    const response = {
      writeHead(status) { this.status = status; },
      end(body) { resolve({ status: this.status, body: JSON.parse(body) }); },
    };
    handler({ method, url }, response);
  });
  return { call, logs, deliveries };
}

test('the real gallery handler passes the current recipients recent files to the chooser', async () => {
  let options;
  const harness = createHarness({ listImages: () => ['old.png', 'older.png', 'fresh.png'],
    lastDelivery: uid => { assert.equal(uid, '111111'); return { file: 'old.png' }; },
    recentDeliveries: uid => { assert.equal(uid, '111111'); return [{ file: 'older.png' }, { file: 'old.png' }]; },
    chooseImage: async (_, pool, supplied) => {
      options = supplied;
      assert.deepEqual(pool, ['old.png', 'older.png', 'fresh.png']);
      return { file: 'fresh.png', description: 'new picture' };
    },
  });
  const response = await harness.call('GET', '/selfie?to=111111&request=another&job=' + randomUUID());
  assert.equal(response.body.state, 'sent');
  assert.deepEqual(options.previous, ['old.png', 'older.png']);
  assert.equal(options.allowReuse, false);
  assert.equal(harness.deliveries.length, 1);
});

test('missing, empty and malformed recipients cannot start work or cancel a task', async () => {
  const unexpected = () => { assert.fail('invalid recipient must be rejected before work'); };
  const harness = createHarness({ loadUsers: unexpected, listImages: unexpected, generateImage: unexpected, chooseImage: unexpected, fetch: unexpected });
  for (const route of ['/selfie', '/preview', '/cancel']) {
    for (const query of ['', '&to=', '&to=abc', '&to=1234', '&to=1111111111111111']) {
      const result = await harness.call(route === '/cancel' ? 'POST' : 'GET', `${route}?prompt=offline${query}`);
      assert.equal(result.status, 400, `${route}${query}`);
      assert.equal(result.body.ok, false);
    }
  }
  assert.equal(harness.deliveries.length, 0);
});

test('well-formed recipients without permission remain forbidden', async () => {
  const harness = createHarness({ listImages: () => assert.fail('forbidden recipient cannot start work') });
  assert.equal((await harness.call('GET', '/selfie?to=333333')).status, 403);
});

test('missing reference materials return a usable reason without describing, sending or creating a receipt', async () => {
  const unexpected = () => assert.fail('missing material must stop the delivery pipeline');
  const harness = createHarness({
    generateImage: async () => { throw Object.assign(Error('internal diagnostic E:/private/material.png'), {
      code: 'missing_reference_materials', missingMaterials: ['动作', '动作', 'E:/private/material.png'],
    }); },
    describeImage: unexpected, readImage: unexpected, fetch: unexpected,
  });
  const id = randomUUID();
  const result = await harness.call('GET', `/selfie?to=111111&prompt=offline&job=${id}`);
  assert.equal(result.body.state, 'failed');
  assert.equal(result.body.error.code, 'missing_reference_materials');
  assert.equal(result.body.error.message, '缺少匹配的动作参考素材，这次没有生成或发送图片。');
  assert.equal(result.body.receipt, undefined);
  assert.equal(harness.deliveries.length, 0);
  const status = await harness.call('GET', `/progress?to=111111&id=${id}`);
  assert.equal(status.body.progress.error.code, 'missing_reference_materials');
});

test('invalid ids and unconfirmed OneBot responses never create successful image receipts', async () => {
  const responses = [
    ...[undefined, null, 0, '', '0', '-0', true, {}, [], 1.5, Number.MAX_SAFE_INTEGER + 1].map(message_id => ({ retcode: 0, data: { message_id } })),
    { retcode: 0, status: 'async', data: { message_id: 123 } },
    { retcode: 0, status: 'failed', data: { message_id: 123 } },
    { retcode: 1, data: { message_id: 123 } },
    null,
  ];
  for (const body of responses) {
    let sends = 0;
    const harness = createHarness({ fetch: async () => { sends++; return { ok: true, json: async () => body }; } });
    const id = randomUUID();
    const result = await harness.call('GET', `/selfie?to=111111&job=${id}`);
    assert.equal(result.status, 502);
    const expectedState = body?.retcode === 1 && body?.status !== 'async' ? 'failed' : 'unconfirmed';
    assert.equal(result.body.state, expectedState);
    assert.equal(result.body.error.code, expectedState === 'failed' ? 'delivery_rejected' : 'delivery_unconfirmed');
    assert.equal(result.body.failureStage, 'delivering');
    assert.equal(result.body.receipt, undefined);
    assert.equal(harness.deliveries.length, 0);
    assert.equal((await harness.call('GET', `/progress?to=111111&id=${id}`)).body.progress.state, expectedState);
    assert.equal((await harness.call('GET', `/selfie?to=111111&job=${id}`)).status, 409);
    assert.equal(sends, 1, 'uncertain delivery must never be automatically retried');
  }
});

test('valid numeric and string message ids are recorded for the explicit recipient', async () => {
  for (const messageId of [123, -123, '123', '-123']) {
    const harness = createHarness({ fetch: async (_url, options) => {
      assert.equal(JSON.parse(options.body).user_id, 222222);
      return { ok: true, json: async () => ({ retcode: 0, status: 'ok', data: { message_id: messageId } }) };
    } });
    const result = await harness.call('GET', `/selfie?to=222222&job=${randomUUID()}`);
    assert.equal(result.body.state, 'sent');
    assert.equal(result.body.recipient, '222222');
    assert.equal(result.body.messageId, messageId);
    assert.equal(harness.deliveries[0].messageId, messageId);
  }
});

test('invalid persisted receipts neither confirm success nor cause a resend', async () => {
  const harness = createHarness({
    deliveryForJob: () => ({ messageId: 0, ts: 1, description: 'invalid old receipt' }),
    chooseImage: () => assert.fail('uncertain old delivery cannot be resent'),
    fetch: () => assert.fail('uncertain old delivery cannot be resent'),
  });
  const result = await harness.call('GET', `/selfie?to=111111&job=${randomUUID()}`);
  assert.equal(result.status, 502);
  assert.equal(result.body.error.code, 'delivery_unconfirmed');
  assert.equal(harness.deliveries.length, 0);
});

test('successful job exposes timed stages, receipt, and recipient isolation', async () => {
  const jobId = '11111111-1111-4111-8111-111111111111';
  let releaseGeneration;
  let reachedChecking;
  const checking = new Promise(resolve => { reachedChecking = resolve; });
  const harness = createHarness({
    generateImage: async (_prompt, { onProgress }) => {
      for (const stage of ['renderer_acquisition', 'understanding', 'preparing', 'rendering', 'checking']) {
        onProgress({ stage, missingMaterials: [] });
        if (stage === 'checking') reachedChecking();
      }
      await new Promise(resolve => { releaseGeneration = resolve; });
      return { file: 'offline-output.png', bytes: Buffer.from('mock png bytes') };
    },
  });

  const request = harness.call('GET', `/selfie?to=111111&job=${jobId}&prompt=offline-test`);
  await checking;
  const progress = await harness.call('GET', `/progress?id=${jobId}&to=111111`);
  assert.equal(progress.body.progress.stage, 'checking');
  assert.ok(progress.body.progress.stageTimes.checking.startedAt);
  assert.equal(typeof progress.body.progress.stageElapsedMs, 'number');
  assert.equal(typeof progress.body.progress.totalDurationMs, 'number');
  assert.equal((await harness.call('GET', `/progress?id=${jobId}&to=222222`)).status, 404);

  releaseGeneration();
  const result = await request;
  assert.equal(result.body.state, 'sent');
  assert.equal(result.body.messageId, 778899);
  assert.ok(result.body.sentAt);
  for (const stage of ['accepted', 'understanding', 'preparing', 'rendering', 'checking', 'describing', 'ready', 'delivering', 'sent']) {
    assert.ok(result.body.stageTimes[stage], `missing stage ${stage}`);
  }
  assert.equal(harness.deliveries.length, 1);
  assert.ok(harness.logs.every(line => line.includes(jobId)));
  assert.ok(harness.logs.some(line => line.includes('previousStageDurationMs=')));
});

test('quality rejection reports specific checked facets without sending or exposing unknown labels', async () => {
  let sends = 0;
  const harness = createHarness({
    generateImage: async (_prompt, { onProgress }) => {
      onProgress({ stage: 'checking' });
      const error = Error('Generated artwork failed character/style validation: E:\\offline\\bad.png');
      error.code = 'artwork_validation_failed';
      error.failedChecks = ['expressionMouthMatch', 'poseReferenceMatch', 'expressionMouthMatch', 'E:\\private\\secret.png', '__proto__'];
      throw error;
    },
    fetch: async () => { sends++; throw Error('Quality-rejected images must never reach sender'); },
  });
  const result = await harness.call('GET', '/selfie?to=111111&job=55555555-5555-4555-8555-555555555555&prompt=offline-test');
  assert.equal(result.body.state, 'failed');
  assert.equal(result.body.failureStage, 'checking');
  assert.equal(result.body.error.code, 'quality_rejected');
  assert.equal(result.body.error.message, '嘴型、动作参考未通过检查，这次没有发送。');
  assert.equal(sends, 0);
  assert.equal(harness.deliveries.length, 0);
  const progress = await harness.call('GET', '/progress?id=55555555-5555-4555-8555-555555555555&to=111111');
  assert.equal(progress.body.progress.error.message, result.body.error.message);
});

test('quality rejection reports the stage and never records a receipt', async () => {
  const harness = createHarness({
    generateImage: async (_prompt, { onProgress }) => {
      for (const stage of ['renderer_acquisition', 'understanding', 'preparing', 'rendering', 'checking']) onProgress({ stage });
      throw Error('Generated artwork failed character/style validation: E:\\offline\\bad.png');
    },
  });
  const result = await harness.call('GET', '/selfie?to=111111&job=22222222-2222-4222-8222-222222222222&prompt=offline-test');
  assert.equal(result.body.state, 'failed');
  assert.equal(result.body.failureStage, 'checking');
  assert.equal(result.body.error.code, 'quality_rejected');
  assert.match(result.body.failureDetail, /图片核验未通过/u);
  assert.doesNotMatch(result.body.failureDetail, /offline|bad\.png|E:/u);
  assert.equal(result.body.diagnosis.code, 'image-quality-failed');
  assert.equal(harness.deliveries.length, 0);
});

test('image failure releases its controller and the next new job can finish without replaying the failed job', async () => {
  let calls = 0;
  const harness = createHarness({ generateImage: async () => {
    calls++;
    if (calls === 1) throw Object.assign(Error('PRIVATE_IMAGE_PATH PRIVATE_SECRET'), { code: 'artwork_validation_failed' });
    return { file: 'fixture.png', bytes: Buffer.from('mock image bytes') };
  } });
  const firstId = randomUUID(), nextId = randomUUID();
  const first = await harness.call('GET', `/selfie?to=111111&job=${firstId}&prompt=offline`);
  assert.equal(first.body.state, 'failed'); assert.equal(first.body.diagnosis.code, 'image-quality-failed');
  const health = await harness.call('GET', '/health');
  assert.equal(health.body.taskRecovery.activeJobs, 0);
  assert.equal(health.body.lastFailure.code, 'image-quality-failed');
  assert(!JSON.stringify(first.body).includes('PRIVATE')); assert(!JSON.stringify(health.body).includes('PRIVATE'));
  const next = await harness.call('GET', `/selfie?to=111111&job=${nextId}&prompt=offline`);
  assert.equal(next.body.state, 'sent'); assert.equal(calls, 2); assert.equal(harness.deliveries.length, 1);
  const previous = await harness.call('GET', `/progress?to=111111&id=${firstId}`);
  assert.equal(previous.body.progress.state, 'failed'); assert.equal(calls, 2);
});

test('remove then re-add while rendering never sends the admitted old image; a fresh job remains allowed', async () => {
  let cfg = structuredClone(users), sends = 0, renderCalls = 0;
  const harness = createHarness({ loadUsers: () => cfg, generateImage: async () => {
    renderCalls++;
    if (renderCalls === 1) cfg = { ...cfg, accessEpochs: { '111111': 2 } };
    return { file: 'fixture.png', bytes: Buffer.from('mock image') };
  }, fetch: async () => { sends++; return { ok: true, json: async () => ({ retcode: 0, data: { message_id: sends } }) }; } });
  const previous = await harness.call('GET', `/selfie?to=111111&job=${randomUUID()}&prompt=offline`);
  assert.equal(previous.body.state, 'cancelled'); assert.equal(sends, 0);
  assert.equal((await harness.call('GET', '/health')).body.taskRecovery.activeJobs, 0);
  const next = await harness.call('GET', `/selfie?to=111111&job=${randomUUID()}&prompt=offline`);
  assert.equal(next.body.state, 'sent'); assert.equal(sends, 1); assert.equal(renderCalls, 2);
});

test('authorization polling aborts a still-running renderer before any description or send', { timeout: 2000 }, async () => {
  let cfg = structuredClone(users), started;
  const entered = new Promise(resolve => { started = resolve; });
  const harness = createHarness({ loadUsers: () => cfg, generateImage: (_prompt, { signal }) => new Promise((resolve, reject) => {
    started(); signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }), describeImage: () => { assert.fail('revoked renderer must not be described'); } });
  const keepAlive = setInterval(() => {}, 1000);
  try {
    const pending = harness.call('GET', `/selfie?to=111111&job=${randomUUID()}&prompt=offline`);
    await entered; cfg = { ...cfg, accessEpochs: { '111111': 2 } };
    const result = await pending;
    assert.equal(result.body.state, 'cancelled'); assert.equal(harness.deliveries.length, 0);
  } finally { clearInterval(keepAlive); }
});

test('render timeout is reported as a failure in the rendering stage without delivery', async () => {
  const harness = createHarness({
    generateImage: async (_prompt, { onProgress }) => {
      onProgress({ stage: 'rendering' });
      throw Object.assign(Error('Image rendering timed out'), { code: 'image_render_timeout' });
    },
    fetch: async () => { throw Error('timed-out render must never send an image'); },
  });
  const result = await harness.call('GET', `/selfie?to=111111&job=${randomUUID()}&prompt=offline`);
  assert.equal(result.body.state, 'failed');
  assert.equal(result.body.failureStage, 'rendering');
  assert.equal(result.body.error.code, 'image_render_timeout');
  assert.equal(result.body.error.message, '图片生成超时，这次没有发送。');
  assert.equal(harness.deliveries.length, 0);
});

test('cancellation is terminal and records the interrupted stage', async () => {
  let started = false;
  const harness = createHarness({
    generateImage: (_prompt, { signal }) => new Promise((_resolve, reject) => {
      started = true;
      signal.addEventListener('abort', () => {
        const error = Error('cancelled by offline test');
        error.name = 'AbortError';
        reject(error);
      }, { once: true });
    }),
    fetch: async () => { throw Error('cancelled task must not reach delivery'); },
  });
  const jobId = '33333333-3333-4333-8333-333333333333';
  const request = harness.call('GET', `/selfie?to=111111&job=${jobId}&prompt=offline-test`);
  for (let i = 0; !started && i < 50; i++) await new Promise(resolve => setTimeout(resolve, 2));
  assert.ok(started, 'mock generation should start');
  await harness.call('POST', `/cancel?to=111111&job=${jobId}`);
  const result = await request;
  assert.equal(result.body.state, 'cancelled');
  assert.equal(result.body.failureStage, 'renderer_acquisition');
  assert.equal(harness.deliveries.length, 0);
});

test('image client forwards timed stage snapshots from mocked polling', async () => {
  const jobId = '44444444-4444-4444-8444-444444444444';
  const snapshot = {
    jobId,
    recipient: '111111',
    state: 'sent',
    stage: 'sent',
    stageTimes: { rendering: { startedAt: 10, endedAt: 20, durationMs: 10 } },
    totalElapsedMs: 30,
    totalDurationMs: 30,
    receipt: { messageId: 7788, recipient: '111111', ts: 30, description: '模拟图片' },
  };
  const notifications = [];
  const fetchFn = async input => {
    const url = new URL(input);
    if (url.pathname === '/progress') return { ok: true, status: 200, json: async () => ({ ok: true, progress: snapshot }) };
    assert.equal(url.pathname, '/selfie');
    return { ok: true, status: 200, json: async () => ({ ok: true, ...snapshot, ...snapshot.receipt }) };
  };
  const result = await requestImage({ recipient: '111111', prompt: 'offline-test', jobId, onProgress: status => notifications.push(status) }, { fetchFn });
  assert.equal(result.state, 'sent');
  assert.equal(result.messageId, 7788);
  assert.ok(notifications.some(status => status.stageTimes?.rendering?.durationMs === 10));
});

test('completed history makes room for new jobs without evicting active jobs', async () => {
  let release;
  const harness = createHarness({
    generateImage: async () => {
      await new Promise(resolve => { release = resolve; });
      return { file: 'offline-output.png', bytes: Buffer.from('mock png') };
    },
    listImages: () => [],
  });
  const activeId = randomUUID();
  const active = harness.call('GET', `/selfie?to=111111&job=${activeId}&prompt=offline`);
  const oldestId = randomUUID();
  await harness.call('GET', `/selfie?to=111111&job=${oldestId}`);
  for (let i = 0; i < 205; i++) {
    const result = await harness.call('GET', `/selfie?to=111111&job=${randomUUID()}`);
    assert.equal(result.status, 200);
    assert.equal(result.body.state, 'skipped');
  }
  assert.equal((await harness.call('GET', `/progress?id=${oldestId}&to=111111`)).body.progress, null);
  assert.equal((await harness.call('GET', `/progress?id=${activeId}&to=111111`)).body.progress.state, 'generating');
  assert.equal((await harness.call('POST', `/cancel?job=${activeId}&to=111111`)).body.state, 'cancelled');
  release();
  assert.equal((await active).body.state, 'cancelled');
  assert.equal(harness.deliveries.length, 0);
});

test('a full table of running jobs rejects new work and still recovers persisted receipts', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const recoveredId = randomUUID();
  const harness = createHarness({
    generateImage: async () => {
      await gate;
      throw Error('offline generation failure');
    },
    deliveryForJob: (_uid, id) => id === recoveredId ? { messageId: 123, description: '已确认图片', ts: 1 } : null,
  });
  const ids = Array.from({ length: 200 }, () => randomUUID());
  const pending = ids.map(id => harness.call('GET', `/selfie?to=111111&job=${id}&prompt=offline`));
  try {
    assert.equal((await harness.call('GET', `/selfie?to=111111&job=${randomUUID()}&prompt=offline`)).status, 503);
    const recovered = await harness.call('GET', `/selfie?to=111111&job=${recoveredId}`);
    assert.equal(recovered.body.state, 'sent');
    assert.equal(recovered.body.messageId, 123);
    assert.equal(recovered.body.duplicate, true);
    assert.equal((await harness.call('GET', `/progress?id=${ids[0]}&to=111111`)).body.progress.state, 'generating');
  } finally {
    release();
    await Promise.all(pending);
  }
  assert.equal((await harness.call('GET', `/selfie?to=111111&job=${randomUUID()}`)).status, 200);
});

test('history expiry removes finished jobs while keeping long-running jobs queryable and cancellable', async t => {
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let release;
  const harness = createHarness({
    listImages: () => [],
    generateImage: async () => {
      await new Promise(resolve => { release = resolve; });
      return { file: 'offline-output.png', bytes: Buffer.from('mock png') };
    },
  });
  const completedId = randomUUID(), activeId = randomUUID();
  await harness.call('GET', `/selfie?to=111111&job=${completedId}`);
  const active = harness.call('GET', `/selfie?to=111111&job=${activeId}&prompt=offline`);
  try {
    Date.now.mock.mockImplementation(() => now + 21 * 60_000);
    assert.equal((await harness.call('GET', `/progress?id=${completedId}&to=111111`)).body.progress, null);
    assert.equal((await harness.call('GET', `/progress?id=${activeId}&to=111111`)).body.progress.state, 'generating');
    assert.equal((await harness.call('POST', `/cancel?job=${activeId}&to=111111`)).body.state, 'cancelled');
  } finally {
    release();
    await active;
  }
  assert.equal(harness.deliveries.length, 0);
});
