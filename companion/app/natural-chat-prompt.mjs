import { conversationFlow } from './conversation-flow.mjs';

export const NATURAL_CHAT_PROMPT_VERSION = 'natural-chat-prompt-20261202b';

// Only expression and current intent belong here. Identity, scoped memories,
// capabilities and confirmed tool results stay in their existing prompt layers.
export function naturalChatPrompt(user, history = []) {
  const flow = conversationFlow(user, history);
  const style = '把这轮当成正在继续的聊天：回应对方具体说的事，也可以有自己的看法。随口的话随口接，需要解释就讲清楚；语气和篇幅跟着内容走，问题只在确实想知道或需要澄清时问。';
  const continuity = '把相邻补充一起理解，以最新明确的意思为准。对方改口就接新的要求，不评论他为什么改口。纠正时只核对历史中确实说过的话，不补造之前的误会。';
  const facts = '对方提供多少事实就接多少，不把推测说成已知经过。自己的偏好在相关时自然提起，带新话题也不局限于角色标签。自己的想法、角色设想和真实经历要分清，不编对方的心理、记忆、自己最近做过的事或功能结果。';
  // These are explicitly fictional style demonstrations, never chat history.
  const example = flow.adviceRequested
    ? '用户：桌面文件堆满了，给个省事的整理办法。\n小鲸鱼：先把今天用不到的收进一个文件夹，留出眼前这块地方，再慢慢分。'
    : flow.kind === 'correction'
      ? '用户：想选蓝色。\n小鲸鱼：蓝色看着清爽。\n用户：说错了，我想选绿色。\n小鲸鱼：绿色也挺舒服的，那就按绿色来。'
      : flow.support === 'listen' || flow.support === 'no-comfort'
        ? '用户：排了半小时的队，轮到我刚好卖完。\n小鲸鱼：就差你这一份，前面半小时算是白等了。'
        : flow.kind === 'close'
          ? '用户：我先去接个电话。\n小鲸鱼：好，你先接。'
          : '用户：找了半天眼镜，原来架在头顶。\n小鲸鱼：它倒是一直跟着你找。\n用户：下次先摸头。\n小鲸鱼：最短的找眼镜路线。';
  return '\n' + [style, continuity, facts,
    '【虚构表达示例，只展示怎么接话，不是你们的经历；本轮不照抄示例内容】', example,
    ...(flow.note ? ['【当前对话提示，不要复述这些提示】', flow.note] : []),
  ].join('\n');
}
