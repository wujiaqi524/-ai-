// QQ 接入纯函数库（OneBot v11 协议，对接本地 NapCat / Lagrange 等实现）：
// 上报事件解析（私聊/群聊@机器人）/ 文本提取（CQ 码剥离）/ 发私聊群聊 /
// 登录信息探测 / 配置清洗。全部网络 I/O 通过注入 fetch，便于单测。
import { qqImages } from '__COMPANION_APP_URL__/qq-vision.mjs';
import { qqReplyId } from '__COMPANION_APP_URL__/qq-quotes.mjs';
import { qqRecords } from '__COMPANION_APP_URL__/qq-audio.mjs';
import { sendOnebotMessage } from '__COMPANION_APP_URL__/qq-send.mjs';
export const QQ_DEFAULT_API_BASE = 'http://127.0.0.1:3000';
/** 配置清洗：apiBase 补协议头去尾斜杠、白名单逐项 trim 去重 */
export function normalizeQqCfg(raw) {
    const r = (raw ?? {});
    const str = (v, max) => String(v ?? '').trim().slice(0, max);
    let apiBase = str(r.apiBase, 200) || QQ_DEFAULT_API_BASE;
    if (!/^https?:\/\//.test(apiBase))
        apiBase = `http://${apiBase}`;
    apiBase = apiBase.replace(/\/+$/, '');
    return {
        enabled: r.enabled === true,
        apiBase,
        accessToken: str(r.accessToken, 128),
        agentId: str(r.agentId, 64),
        allowGroups: Array.from(new Set(str(r.allowGroups, 400).split(/[,，]/).map((s) => s.trim()).filter(Boolean))).join(',').slice(0, 200),
    };
}
/** CQ 码剥离 */
function stripCq(raw) {
    return raw.replace(/\[CQ:[^\]]*\]/g, '').trim();
}
/** message 段数组转纯文本并检测 @ 机器人 */
function segmentsToText(message, selfId) {
    if (!Array.isArray(message)) {
        const raw = typeof message === 'string' ? message : '';
        const m = /\[CQ:at,[^\]]*qq=(\d+)[^\]]*\]/.exec(raw);
        return { text: stripCq(raw), atSelf: m ? m[1] === String(selfId) : false };
    }
    let text = '';
    let atSelf = false;
    for (const seg of message) {
        const s = seg;
        if (s?.type === 'text' && typeof s.data?.text === 'string')
            text += s.data.text;
        if (s?.type === 'at') {
            const qq = String(s.data?.qq ?? '');
            if (qq === String(selfId))
                atSelf = true;
        }
    }
    return { text: text.trim(), atSelf };
}
/** 解析上报事件：非消息事件 / 无法解析返回 null */
export function parseOnebotEvent(body) {
    if (String(body.post_type ?? '') !== 'message')
        return null;
    const messageType = body.message_type === 'group' ? 'group' : body.message_type === 'private' ? 'private' : null;
    if (!messageType)
        return null;
    const userId = Number(body.user_id);
    const selfId = Number(body.self_id);
    const messageId = Number(body.message_id);
    if (!Number.isFinite(userId) || userId <= 0 || !Number.isFinite(selfId))
        return null;
    const { text, atSelf } = segmentsToText(body.message, selfId);
    // [nimuq] 带上发送者昵称，用于告诉她"现在在跟谁说话"
    const sender = body.sender ?? {};
    const nickname = String(sender.card || sender.nickname || '').trim().slice(0, 24);
    return {
        postType: 'message',
        messageType,
        userId,
        groupId: Number(body.group_id) || 0,
        selfId,
        text,
        images: qqImages(body.message),
        ...qqRecords(body.message),
        replyMessageId: qqReplyId(body.message),
        atSelf,
        nickname,
        messageId: Number.isFinite(messageId) ? messageId : 0,
    };
}
/** OneBot API 请求头（配置了 access token 才带鉴权） */
export function onebotHeaders(accessToken) {
    const h = { 'content-type': 'application/json' };
    if (accessToken)
        h.authorization = `Bearer ${accessToken}`;
    return h;
}
/** 发私聊文本（retcode!==0 视为失败回传不抛错） */
export async function sendQqPrivate(fetchFn, cfg, userId, text) {
    return onebotSend(fetchFn, cfg, '/send_private_msg', { user_id: userId, message: text });
}
/** 发群聊文本 */
export async function sendQqGroup(fetchFn, cfg, groupId, text) {
    return onebotSend(fetchFn, cfg, '/send_group_msg', { group_id: groupId, message: text });
}
/**
 * 发私聊图片：NapCat 支持 base64:// 数据源（无需公网可访问的 URL），
 * message 用段数组形式明确指定 image 段。
 */
export async function sendQqPrivateImage(fetchFn, cfg, userId, imageBase64) {
    return onebotSend(fetchFn, cfg, '/send_private_msg', {
        user_id: userId, message: [{ type: 'image', data: { file: `base64://${imageBase64}` } }],
    });
}
/** 发群聊图片（同上，段数组形式） */
export async function sendQqGroupImage(fetchFn, cfg, groupId, imageBase64) {
    return onebotSend(fetchFn, cfg, '/send_group_msg', {
        group_id: groupId, message: [{ type: 'image', data: { file: `base64://${imageBase64}` } }],
    });
}
async function onebotSend(fetchFn, cfg, endpoint, payload) {
    return sendOnebotMessage(fetchFn, cfg, endpoint, payload);
}
/** 探测登录信息（NapCat 连通性 + 机器人昵称；失败返回 null） */
export async function fetchQqLoginInfo(fetchFn, cfg) {
    try {
        const resp = await fetchFn(`${cfg.apiBase}/get_login_info`, {
            method: 'POST', headers: onebotHeaders(cfg.accessToken), body: '{}',
        });
        const data = await resp.json();
        if ((data.retcode ?? -1) !== 0 || !data.data?.user_id)
            return null;
        return { userId: data.data.user_id, nickname: String(data.data.nickname ?? '') };
    }
    catch {
        return null;
    }
}
/** 群白名单判定（配置的群号集合） */
export function groupAllowed(cfg, groupId) {
    if (!groupId)
        return false;
    return cfg.allowGroups.split(',').map((s) => s.trim()).includes(String(groupId));
}
