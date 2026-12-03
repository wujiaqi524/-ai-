// Media completion is independent of the text turn and isolated per recipient.
export function createBackgroundMedia() {
  const running = new Map();
  return {
    pending(key) { return running.has(key); },
    start(key, work, onError = () => {}) {
      if (running.has(key)) return false;
      const promise = Promise.resolve().then(work).catch(error => {
        try { onError(error); } catch {}
      }).finally(() => {
        if (running.get(key) === promise) running.delete(key);
      });
      running.set(key, promise);
      return true;
    },
  };
}
