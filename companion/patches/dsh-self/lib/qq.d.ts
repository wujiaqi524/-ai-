export interface QqCfg {
    enabled: boolean;
    /** OneBot HTTP API 地址（NapCat 默认 http://127.0.0.1:3000） */
    apiBase: string;
    /** OneBot access token（NapCat 侧配置了才填；API 与上报共用） */
    accessToken: string;
    /** 绑定的陪聊伙伴（chat_agents.id） */
    agentId: string;
    /** 群聊白名单（群号，逗号分隔；空=不处理群聊，仅私聊） */
    allowGroups: string;
}
export declare const QQ_DEFAULT_API_BASE = "http://127.0.0.1:3000";
export interface QqSendResult {
    ok: boolean;
    state: 'sent' | 'failed' | 'unconfirmed';
    messageId?: number | string;
    code?: string;
    retcode?: number;
    msg?: string;
}
/** 配置清洗：apiBase 补协议头去尾斜杠、白名单逐项 trim 去重 */
export declare function normalizeQqCfg(raw: unknown): QqCfg;
/** OneBot v11 HTTP POST 上报事件（仅需字段） */
export interface OnebotMessageEvent {
    postType: string;
    messageType: 'private' | 'group';
    userId: number;
    groupId: number;
    selfId: number;
    /** 纯文本（已剥离 CQ 码与 @ 前缀空白；空串=无可读文本） */
    text: string;
    /** 接收的语音文件引用；不采信消息携带的本机路径或 URL */
    records: { file: string; size?: number }[];
    overflow: boolean;
    /** 是否 @ 了机器人（群聊消息需要） */
    atSelf: boolean;
    /** 原始回显 id（message_id，用于去重） */
    messageId: number;
}
/** 解析上报事件：非消息事件 / 无法解析返回 null */
export declare function parseOnebotEvent(body: Record<string, unknown>): OnebotMessageEvent | null;
/** OneBot API 请求头（配置了 access token 才带鉴权） */
export declare function onebotHeaders(accessToken: string): Record<string, string>;
/** 发私聊文本（retcode!==0 视为失败回传不抛错） */
export declare function sendQqPrivate(fetchFn: typeof fetch, cfg: QqCfg, userId: number, text: string): Promise<QqSendResult>;
/** 发群聊文本 */
export declare function sendQqGroup(fetchFn: typeof fetch, cfg: QqCfg, groupId: number, text: string): Promise<QqSendResult>;
/**
 * 发私聊图片：NapCat 支持 base64:// 数据源（无需公网可访问的 URL），
 * message 用段数组形式明确指定 image 段。
 */
export declare function sendQqPrivateImage(fetchFn: typeof fetch, cfg: QqCfg, userId: number, imageBase64: string): Promise<QqSendResult>;
/** 发群聊图片（同上，段数组形式） */
export declare function sendQqGroupImage(fetchFn: typeof fetch, cfg: QqCfg, groupId: number, imageBase64: string): Promise<QqSendResult>;
/** 探测登录信息（NapCat 连通性 + 机器人昵称；失败返回 null） */
export declare function fetchQqLoginInfo(fetchFn: typeof fetch, cfg: QqCfg): Promise<{
    userId: number;
    nickname: string;
} | null>;
/** 群白名单判定（配置的群号集合） */
export declare function groupAllowed(cfg: QqCfg, groupId: number): boolean;
