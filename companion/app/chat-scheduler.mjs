// FIFO per conversation; shared mutable agents and UI transports stay exclusive.
export function createChatScheduler({ concurrency = 3 } = {}) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new RangeError('Invalid chat concurrency');
  const pending = [], held = new Set(), idleWaiters = [];
  let active = 0;
  const status = () => ({ active, pending: pending.length, concurrency });
  const drain = () => {
    const blockedKeys = new Set();
    for (let i = 0; i < pending.length && active < concurrency;) {
      const job = pending[i];
      if (blockedKeys.has(job.key) || job.locks.some(lock => held.has(lock))) {
        blockedKeys.add(job.key); i++; continue;
      }
      pending.splice(i, 1); active++;
      for (const lock of job.locks) held.add(lock);
      Promise.resolve().then(job.task).then(job.resolve, job.reject).finally(() => {
        active--;
        for (const lock of job.locks) held.delete(lock);
        drain();
      });
    }
    if (!active && !pending.length) for (const resolve of idleWaiters.splice(0)) resolve();
  };
  return {
    status,
    idle: () => !active && !pending.length ? Promise.resolve() : new Promise(resolve => idleWaiters.push(resolve)),
    enqueue(key, task, { resources = [] } = {}) {
      const locks = [...new Set(['conversation:' + key, ...resources.map(resource => 'resource:' + resource)])];
      return new Promise((resolve, reject) => {
        pending.push({ key, locks, task, resolve, reject });
        drain();
      });
    },
  };
}
