// Enforce the deadline even when an operation ignores its cancellation signal.
export async function withDeadline(run, { timeout, signal, message = 'Operation timed out' }) {
  signal?.throwIfAborted();
  const controller = new AbortController();
  let timer, cancel;
  const stopped = new Promise((_, reject) => {
    cancel = () => {
      const reason = signal.reason ?? new DOMException('Operation cancelled', 'AbortError');
      reject(reason);
      controller.abort(reason);
    };
    signal?.addEventListener('abort', cancel, { once: true });
    timer = setTimeout(() => {
      const error = new DOMException(message, 'TimeoutError');
      reject(error);
      controller.abort(error);
    }, timeout);
  });
  try {
    return await Promise.race([
      Promise.resolve().then(() => {
        controller.signal.throwIfAborted();
        return run(controller.signal);
      }),
      stopped,
    ]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}
