export function createQqTurns() {
  const scopes = new Map();
  const scope = key => { if (!scopes.has(key)) scopes.set(key, { version: 0, queued: false, jobs: [], active: null, preparations: new Set(), timings: [] }); return scopes.get(key); };
  return {
    receive(key, timing = null) {
      const s = scope(key); s.version++;
      if (timing) s.timings.push({ version: s.version, timing });
      if (s.active?.phase === 'generating') s.active.controller.abort();
      return s.version;
    },
    isCurrent(key, version) { return scope(key).version === version; },
    enqueue(key, job) {
      const s = scope(key); s.jobs.push(job);
      if (s.queued) return false;
      s.queued = true; return true;
    },
    prepare(key, promise) {
      const s = scope(key); s.preparations.add(promise);
      promise.finally(() => s.preparations.delete(promise)).catch(() => {});
    },
    async ready(key) {
      const s = scope(key);
      while (s.preparations.size) await Promise.allSettled([...s.preparations]);
      const valid = job => { try { return !job.plannedTurn?.allowed || job.plannedTurn.allowed() === true; } catch { return false; } };
      // Keep an all-denied queue for the dispatcher to finalize normally. When
      // new admitted work exists, never merge a revoked job back into its text.
      if (s.jobs.some(valid)) {
        const revoked = s.jobs.filter(job => !valid(job));
        const revokedSet = new Set(revoked);
        s.jobs = s.jobs.filter(job => !revokedSet.has(job));
        const revisions = new Set(revoked.map(job => job.incomingRevision));
        s.timings = s.timings.filter(row => !revisions.has(row.version));
        await Promise.allSettled(revoked.map(job => job.plannedTurn?.settle?.('superseded')));
      }
      await Promise.resolve();
    },
    take(key) {
      const s = scope(key), jobs = s.jobs.splice(0).sort((a, b) => (a.incomingRevision ?? 0) - (b.incomingRevision ?? 0)); s.queued = false;
      const timing = jobs.at(-1)?.timing;
      const revision = jobs.at(-1)?.incomingRevision ?? s.version;
      const mergedTimings = new Set([...jobs.map(job => job.timing), ...s.timings.filter(row => row.version <= revision).map(row => row.timing)]);
      s.timings = s.timings.filter(row => row.version > revision);
      for (const earlier of mergedTimings) if (earlier && earlier !== timing) timing?.absorb(earlier);
      const latest = jobs.at(-1);
      const accountOf = job => job?.mediaAccount?.id ?? job?.plannedTurn?.voiceScope?.accountId;
      const account = accountOf(latest);
      // Text may be a burst of supplements. Operational notes belong only to
      // its latest plan, and receipts from another bot cannot be relabelled.
      return { ...latest, timing, text: jobs.map(j => j.text).join('\n'), replyContext: latest?.replyContext ?? '',
        turnReceipts: jobs.filter(job => account === undefined ? job === latest : accountOf(job) === account)
          .flatMap(job => Array.isArray(job.turnReceipts) ? job.turnReceipts : []) };
    },
    start(key, version = null, { allowed = () => true, pollMs = 250 } = {}) {
      const s = scope(key), controller = new AbortController();
      const authorized = () => { try { return allowed() === true; } catch { return false; } };
      const token = { controller, phase: 'generating', version: version ?? s.version, signal: controller.signal,
        isCurrent: () => token.version === s.version && !controller.signal.aborted && authorized() };
      const check = () => { if (!authorized()) controller.abort(new DOMException('Request authorization changed', 'AbortError')); };
      const timer = setInterval(check, pollMs); timer.unref?.();
      token.dispose = () => clearInterval(timer);
      controller.signal.addEventListener('abort', token.dispose, { once: true });
      check();
      s.active?.dispose?.();
      s.active = token;
      if (token.version !== s.version) controller.abort();
      return token;
    },
    sending(key, token) { if (scope(key).active === token) token.phase = 'sending'; },
    finish(key, token) { token?.dispose?.(); const s = scope(key); if (s.active === token) s.active = null; },
  };
}
