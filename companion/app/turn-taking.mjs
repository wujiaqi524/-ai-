import { withDeadline } from './deadline.mjs';

export function continuationDelay(text) {
  const value = String(text).trim();
  if (/(?:等我|等下|等一下|先别回|我还没说完|我接着说|我分几条发|我还要说)[。！!\s]*$/u.test(value)) return 12000;
  if (/(?:因为|但是|然后|还有|比如|就是|我觉得|我想说|如果|所以|不过|其实|关于|首先|一是|以及|和|跟|：|:|，|,)$/u.test(value)) return 6000;
  return 0;
}
export function shouldAssessContinuation(text) {
  const value = String(text).trim();
  if (/[。！？!?]$/u.test(value) || value.length > 80) return false;
  return /^(?:我想说|我跟你说|我有个|有件事|是这样的|说起来|关于|首先|比如|然后|其实)/u.test(value);
}
export function shortSocialTurn(text) {
  return /^(?:你在吗|在吗|在不在|你好|早(?:上好|呀|啊)?|晚安|看到了|知道了|明白了|好(?:的|呀|啊|吧)?|嗯+|哦+|哈+|嘿嘿|谢谢(?:你)?|不客气|回复(?:这么|太)慢)[。！？!?～~\s]*$/u.test(String(text).trim());
}
export function createTurnCollector({ assess, onError = () => {}, quietMs = 900, maxMs = 18000, assessmentMs = 2500, now = Date.now }) {
  const queues = new Map();
  return function collect(key, text, flush, { allowed = () => true } = {}) {
    let q = queues.get(key);
    if (!q) { q = { texts: [], first: now(), version: 0 }; queues.set(key, q); }
    clearTimeout(q.timer);
    clearTimeout(q.deadline);
    q.assessment?.abort();
    q.texts.push({ text, allowed }); q.version++;
    const currentTexts = () => q.texts.filter(row => { try { return row.allowed() === true; } catch { return false; } }).map(row => row.text);
    const version = q.version;
    const finish = () => {
      if (queues.get(key) !== q || version !== q.version) return;
      queues.delete(key); clearTimeout(q.timer); clearTimeout(q.deadline);
      q.assessment?.abort();
      const texts = currentTexts();
      if (texts.length) Promise.resolve().then(() => flush(texts.join('\n'))).catch(onError);
    };
    // This timer covers quiet time, assessment and any requested extra pause.
    q.deadline = setTimeout(finish, Math.max(0, maxMs - (now() - q.first)));
    q.deadline.unref?.();
    q.timer = setTimeout(async () => {
      const texts = currentTexts();
      let extra = continuationDelay(texts.at(-1) ?? '');
      if (!extra && assess && shouldAssessContinuation(texts.join('\n'))) {
        const controller = new AbortController();
        q.assessment = controller;
        try {
          const result = await withDeadline(signal => assess(texts.join('\n'), key, { signal }), {
            timeout: Math.min(assessmentMs, Math.max(0, maxMs - (now() - q.first))),
            signal: controller.signal, message: 'Continuation assessment timed out',
          });
          extra = Math.max(0, Math.min(6000, Number(result) || 0));
        }
        catch (error) { if (!controller.signal.aborted) onError(error); }
        finally { if (q.assessment === controller) q.assessment = null; }
      }
      if (queues.get(key) !== q || version !== q.version) return;
      extra = Math.min(extra, Math.max(0, maxMs - (now() - q.first)));
      if (!extra) return finish();
      q.timer = setTimeout(finish, extra); q.timer.unref?.();
    }, Math.min(quietMs, Math.max(0, maxMs - (now() - q.first))));
    q.timer.unref?.();
  };
}
