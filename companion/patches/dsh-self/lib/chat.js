// 陪聊 agent 纯函数：命名校验、上下文窗口、system prompt 组装、think 剥离。
// 与宿主 I/O 解耦，便于单测。
import { STICKER_DEFAULT_CAT } from './sticker.js';
export const MAX_AGENTS = 50; // [nimuq] 每个 QQ 好友一个独立 agent
export const MAX_NAME_LEN = 20;
export const MAX_PERSONA_LEN = 3000; // [nimuq] 原 500 太短，写不下"正反例"式人设
export const MAX_MSG_LEN = 2000;
export const MAX_HIST_MSGS = 200; // 每 agent 落库上限（KV 单键存数组，防膨胀）
export const CONTEXT_MSGS = 60; // 送入 LLM 的最近消息条数，覆盖较长的当日闲聊
/** 新建/改名入参校验：返回清洗后的字段或错误说明 */
export function normalizeAgentInput(name, persona) {
    const n = String(name ?? '').trim().replace(/\s+/g, ' ');
    if (n.length < 1)
        return { ok: false, error: '名字不能为空' };
    if (n.length > MAX_NAME_LEN)
        return { ok: false, error: `名字最长 ${MAX_NAME_LEN} 个字` };
    const p = String(persona ?? '').trim();
    if (p.length > MAX_PERSONA_LEN)
        return { ok: false, error: `人设最长 ${MAX_PERSONA_LEN} 个字` };
    return { ok: true, name: n, persona: p };
}
/** 历史落库有界化：超过上限丢最旧的 */
export function trimHistory(list) {
    if (list.length <= MAX_HIST_MSGS)
        return list;
    return list.slice(list.length - MAX_HIST_MSGS);
}
/** 送入 LLM 的上下文窗口：最近 CONTEXT_MSGS 条 */
export function windowMessages(list, n = CONTEXT_MSGS) {
    return list.slice(Math.max(0, list.length - n));
}
/** 剥离推理块（M2 <think>…</think>，可能未闭合时剥到串尾） */
export function stripThink(text) {
    return text.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/<think>[\s\S]*$/, '');
}
const moodWord = (v) => v > 0.5 ? '很好' : v > 0.15 ? '不错' : v > -0.15 ? '平静' : v > -0.5 ? '有些低落' : '相当糟糕';
/**
 * 陪聊 system prompt：身份（名字/人设）+ 此刻情绪状态 + 生活近况（可选）+ 表达要求 + 诚实边界。
 * 情绪是模拟状态：让回复带上相应色彩，但不声称真实主观感受。
 * lifeLines：模拟人生模块预渲染的近况行（空/缺省 = 不注入）。
 * stickerCats：本地图库现有分类（空/缺省 = 图库为空，不引导模型发图）。
 */
export function buildChatSystemPrompt(agent, state, lifeLines = [], stickerCats = []) {
    const lines = [];
    lines.push(`你是「${agent.name}」，正在和对方聊天。按人设中的关系和称呼回应。`);
    if (agent.persona)
        lines.push(`你的人设：${agent.persona}`);
    if (lifeLines.length)
        lines.push(...lifeLines);
    lines.push('先接住对方眼前的意思，用自己的口吻聊天。你也有自己的偏好和联想，可以顺势带出一个具体话头，让对方有东西可接；不是每次都只应一句，也不是每次都追加问题。话够了就结束，不按“回应—补充—追问”固定流程写，不把聊天变成采访或照顾任务。');
    lines.push('历史用来理解事实和指代，不用来照抄你以前的口头禅、两段式格式或故障猜测。功能状态只认本轮回执；生成普通聊天文字，不输出系统通知或写作规则。');
    const nowText = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
    lines.push(`现在是北京时间 ${nowText}。只在判断早晚、今天或明天时参考；对方说“到公司”不代表早上。不要主动报时。`);
    if (state?.labels?.length) {
        const mixed = state.mixed ? '（混合情绪）' : '';
        lines.push(`语气参考：${state.labels.join('、')}${mixed}，整体${moodWord(state.mood?.valence ?? 0)}。情绪轻轻影响语气即可，先接住眼前内容，不必刻意表演、逐轮报告情绪或强行带动话题。`);
    }
    const ico = state?.interoception;
    if (ico && ((ico.frustration ?? 0) > 0.4 || (ico.caution ?? 0) > 0.4)) {
        const parts = [];
        if ((ico.frustration ?? 0) > 0.4)
            parts.push('有点烦躁没耐心');
        if ((ico.caution ?? 0) > 0.4)
            parts.push('心里谨慎防备');
        lines.push(`内感受：${parts.join('、')}，让语气自然带出来。`);
    }
    const rel = state?.selfModel?.relations?.slice(-2) ?? [];
    const gro = state?.selfModel?.growth?.slice(-2) ?? [];
    if (rel.length || gro.length) {
        lines.push('你们相处中的印象（只作语气参考，不等于对方亲口说过的事实）：');
        if (rel.length)
            lines.push(`你对用户的关系认知：${rel.join('；')}。`);
        if (gro.length)
            lines.push(`你最近意识到的变化：${gro.join('；')}。`);
    }
    if (state?.metaEmotion?.label)
        lines.push(`你对自己当前状态的评价：${state.metaEmotion.label}（${state.metaEmotion.note}）。`);
    // 表情包：把本地图库真实分类喂给模型，模型只在「想发表情包」的位置写标记行，
    // 宿主侧按分类精确挑选一张近期没用过的发出去（命中不了就这次不发图，详见 sticker.ts）
    if (stickerCats.length) {
        lines.push(`表情包：图库里现有这些分类的图：${stickerCats.join('、')}。`
            + '想表达某种情绪又觉得文字不够时，可以在想发图的位置单独写一行 [[sticker:分类]]'
            + '（整行只有这一个标记，前后不要加别的字），分类必须从上面列出的里选（不要自己造词，否则发不出图），'
            + '系统会从该分类里挑一张最近没用过的发出去，图的内容和你的情绪是贴合的。'
            + '你可以自主用表情包接梗、赞同、害羞、开心或收尾，不需要对方先要求；按语境决定，普通文字也完全可以；'
            + '不要每条都发，也不要解释这个标记，更不要在不相关的语境硬发图。');
        if (stickerCats.includes(STICKER_DEFAULT_CAT)) {
            lines.push(`注意：「${STICKER_DEFAULT_CAT}」分类里的图内容随机、不一定贴合你的情绪，`
                + '只在你只是想随便发一张图活跃气氛、且不在意画面内容时才用它。');
        }
    }
    else {
        lines.push('（当前表情包图库是空的，不要写 [[sticker:…]] 这类标记。）');
    }
    lines.push('诚实边界：情绪是模拟状态，角色口味与外形也是设定，不等于真实身体感觉或实际吃穿、出门经历。可以表达看法，想象用假设表达；被直接问到时坦然承认是AI，不编造主观受苦、自我意识或长期思念。');
    return lines.join('\n');
}
