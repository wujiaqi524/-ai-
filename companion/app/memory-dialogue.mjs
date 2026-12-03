// Merge only this owner's page and QQ histories; skip both halves of system tasks.
import { filterMemoryDraft, memoryBoundaryContext } from './preference-scope.mjs';
import { typedUserText } from './conversation-input.mjs';
export function mergeOwnerDialogue(histories, limit = 120) {
  const records = [];
  for (const history of histories) {
    let systemTask = false;
    for (const message of history) {
      const content = message.role === 'user' ? typedUserText(message) : String(message.content ?? '').trim();
      if (message.role === 'user') systemTask = /^(?:（系统|\(系统|\/[a-z]+|测试|换到|现在所有文件)/i.test(content);
      if (systemTask || !content || !['user', 'assistant'].includes(message.role)) continue;
      records.push({ role: message.role, content, ts: Number(message.ts) || 0 });
    }
  }
  const seen = new Set();
  return records.sort((a, b) => a.ts - b.ts).filter((message) => {
    const key = `${message.ts}\0${message.role}\0${message.content}`;
    if (seen.has(key)) return false;
    seen.add(key); return true;
  }).slice(-limit);
}
export async function generateMemoryDraft(stream, model, dialog, previous = []) {
  const system = [
    '你在整理主人鱼片的私有长期记忆，不是聊天；严格按两个标题输出，没有事实就留空，不要编造。',
    '[鱼片]：最多8条长期事实，每条以-开头不超过30字。[相处]：最多5条稳定称呼、语气要求、雷点或约定，同样格式。',
    '事实必须来自用户亲口说的话；助手说过的内容不能当作用户事实。不要把一次吃饭、今天的情绪或临时行程写成长期事实。',
    '已有稳定事实若未被用户纠正可以保留；用户明确纠正的用新说法。不要记录系统提示、测试内容、发图故障或你自己编造的生活。',
    memoryBoundaryContext(),
    '相处方式只保留用户明确长期适用的要求；“今天／这次／先这样／暂时”的临时要求不能改写成“以后”。用户后来撤回或改正时用最新要求替换旧要求。',
    previous.length ? '已有长期事实：' + previous.slice(0, 8).map((item) => String(item).slice(0, 60)).join('；') : '',
  ].filter(Boolean).join('\n');
  let reply = '';
  for await (const chunk of stream({ ...model, system, messages: [{ role: 'user', content: [{ type: 'text', text: String(dialog).slice(-8000) }] }], maxTokens: 2048 })) {
    if (chunk?.type === 'text-delta' && chunk.text) reply += chunk.text;
  }
  return filterMemoryDraft(reply.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/<think>[\s\S]*$/, '').trim(), dialog);
}
