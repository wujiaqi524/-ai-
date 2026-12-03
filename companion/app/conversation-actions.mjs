import { conversationThread } from './conversation-thread.mjs';
const plain = value => String(value ?? '').split(/\n【本条/u)[0].trim();
const yes = /^(?:好(?:的|呀|啊)?|可以(?:呀|啊)?|行|就这样|就这个|那就这个|要|看看|来吧)[。！!？?～~\s]*$/u;
const stop = /算了|不用了|别发|不要发|取消|先不|换.{0,3}话题|聊点别的|先聊别的/u;

// Derived from this recipient's recorded messages; promises are not task proof.
export function conversationAction(text, history = [], { now = Date.now(), active = false, includesCurrent = false } = {}) {
  const user = plain(text);
  history = history.slice(conversationThread(history, { now }).start);
  const recent = history.filter(m => Number(m.ts) > 0 && now - Number(m.ts) <= 5 * 60000 && Number(m.ts) <= now + 5000).slice(-12);
  if (includesCurrent && recent.at(-1)?.role === 'user' && plain(recent.at(-1).content) === user) recent.pop();
  if (stop.test(user)) return { phase: 'cancelled', action: 'none' };
  const latestAssistant = [...recent].reverse().find(m => m.role === 'assistant');
  const photoTopic = recent.some(m => m.imageRequest || /图库|照片|图片|张图/u.test(plain(m.content)));
  const proposal = latestAssistant && plain(latestAssistant.content);
  const following = latestAssistant ? recent.slice(recent.indexOf(latestAssistant) + 1) : [];
  if (yes.test(user) && following.some(m => m.imageRequest)) return { phase: active ? 'executing' : 'settled', action: 'none', consumed: true };
  const pending = proposal && following.length === 0
    && /要不要|要看|想看|给你.{0,8}看看|换.{0,10}(?:好吗|好不好|行不行)|(?:好吗|好不好|行不行)[？?]?$/u.test(proposal)
    && /图库|照片|图片|张图|一张|背景/u.test(proposal)
    && !/生成|绘制|画一|画张|画个|空间|说说|语音/u.test(proposal)
    && (photoTopic || /图库|照片|图片|张图/u.test(proposal));
  if (pending && yes.test(user)) return { phase: active ? 'executing' : 'confirmed', action: 'gallery', proposal: proposal.slice(0, 350) };
  if (photoTopic && /(?:这|那)(?:个|张).{0,6}(?:发过|重复)|又是.{0,4}(?:这|那)张|不要重复|换(?:个|张|种)(?:别的|新的|感觉)?[吧呀啊呢嘛。！!？?～~\s]*$/u.test(user)) {
    return { phase: active ? 'executing' : 'confirmed', action: 'gallery', replacement: true };
  }
  if (pending) return { phase: 'awaiting-confirmation', action: 'gallery', proposal: proposal.slice(0, 350) };
  if (active) return { phase: 'executing', action: 'gallery' };
  return { phase: 'none', action: 'none' };
}

export function conversationActionNote(action) {
  if (action.phase === 'confirmed') return '对方已确认前面的具体动作，应由实际功能执行；文字只依据任务状态和回执，不重新询问同一个选择，也不凭口头答应声称做完。';
  if (action.phase === 'executing') return '当前图片任务仍在处理，确认或等待不重复开任务；补充偏好不等于处理完成。';
  if (action.phase === 'awaiting-confirmation') return '前面的发图建议还没有得到明确确认，不把建议说成已经执行。';
  return '';
}
