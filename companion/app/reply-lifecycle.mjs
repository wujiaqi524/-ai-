// Deadline is enforced outside the provider, even if it ignores AbortSignal.
export async function* boundedStream(factory, ms = 45000, externalSignal = null) {
  const controller = new AbortController();
  let timer, iterator, cancel;
  const cancelled = new Promise((_, reject) => {
    cancel = () => { reject(new Error('Reply superseded by newer input')); controller.abort(); };
    externalSignal?.addEventListener('abort', cancel, { once: true });
    if (externalSignal?.aborted) cancel();
  });
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new DOMException('Reply generation timed out', 'TimeoutError'));
      controller.abort();
    }, ms);
  });
  try {
    iterator = factory(controller.signal)[Symbol.asyncIterator]();
    while (true) {
      const next = await Promise.race([iterator.next(), deadline, cancelled]);
      if (next.done) break;
      yield next.value;
    }
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', cancel);
    controller.abort();
    // Never wait for a hung provider to acknowledge cancellation.
    try { Promise.resolve(iterator?.return?.()).catch(() => {}); } catch {}
  }
}

export function startTyping(ping, { every = 4000, maxMs = 20000 } = {}) {
  let stopped = false, pending = Promise.resolve();
  const send = (type) => { pending = pending.then(() => ping(type)).catch(() => {}); };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(interval);
    clearTimeout(limit);
    send(2);
  };
  const interval = setInterval(() => { if (!stopped) send(1); }, every);
  const limit = setTimeout(stop, maxMs);
  interval.unref?.(); limit.unref?.();
  send(1);
  return stop;
}
