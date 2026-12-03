import { validQqMessageId } from './qq-send.mjs';

// Informational messages never confirm an image delivery and are never retried.
export function createImageFeedback({ send, allowed = () => true, record = () => {}, slowMs = 20000,
  schedule = setTimeout, unschedule = clearTimeout } = {}) {
  let started = false, finished = false, timer, chain = Promise.resolve();
  const publish = (text, live = false) => {
    chain = chain.then(async () => {
      if (!allowed() || live && finished) return;
      try {
        const receipt = await send(text);
        if (receipt?.ok && validQqMessageId(receipt.messageId)) await record(text, receipt);
      } catch {} // A failed notice must not resubmit or abort the image job.
    });
    return chain;
  };
  return {
    start() {
      if (started || finished) return; started = true;
      publish('收到这张图的要求了，先检查能不能生成。', true);
      timer = schedule(() => { if (!finished) publish('这张还没有结果。你可以继续聊，或发 /取消 停下。', true); }, slowMs);
      timer?.unref?.();
    },
    finish(result) {
      if (finished) return chain; finished = true; unschedule(timer);
      if (!started) return chain;
      if (result?.state === 'failed' || result?.state === 'skipped') return publish('这次没能生成出来，已经停止了。');
      if (result?.state === 'unconfirmed') return publish('这次还没确认结果，先不重复提交。发 /进度 可以查原任务。');
      if (result?.state === 'cancelled') return publish('这次图片任务已停止，没有确认发出图片。');
      return chain;
    },
  };
}
