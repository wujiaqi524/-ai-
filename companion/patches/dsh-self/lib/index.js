// dsh-self 宿主入口（函数型插件）：情绪×自我合一版
// 第一批：感知(user/message 词典快评+LLM复核) → 评价 → 候选生成 → 仲裁(多候选竞争+混合)
//   → 内感受(tools/pre-execute 统计: 调用/受阻/失败) → 调节 → 总 prompt 段(统一编排+token预算)
//   + 安全对齐（prompt 诚实边界 + self_feel 表达出口过滤）+ explain_log 决策解释。
// 第二批：元情绪(metaEvaluate 二阶反应) + 自传体叙事(self_model/self_note) +
//   动机模块(主动聊天: 闲置/受阻触发, 免扰时段/每日上限/默认关/诚实框架)。
// 动机送达现实约束：插件无向会话注入 assistant 消息的 API → 动机以 prompt 段呈现，
//   时机自然时由模型带出；用户回复后视为已送达（对话已开启）。
// 与兄弟插件分工：dsh-emotion（旧单状态机，本插件稳定后停用）/ dsh-emotion-memory（情绪记忆腿，保持不动）。
// helper 由 vendor.ts 内联（npm dsh 包滞后/受限，同其他 dsh-* 插件）。
import { z } from 'zod';
import sz from '@deepseek-ai/schemastery';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { defineDomain, domainTable, defineTool } from './vendor.js';
import { createSeen, fetchAccessToken, normalizeWechatCfg, parseXml, readRawBody, sendCustomerText, splitReplyMsgs, takeSentences, uploadCustomerImage, wxVerify, } from './wechat.js';
import { createIlinkApi, extractIlinkText, ilinkBaseFromServer, ilinkMessageId, ILINK_BASE_URL } from './ilink.js';
import { extractFeishuText, fetchTenantToken, feishuChatId, feishuMessageId, isFeishuTextEvent, normalizeFeishuCfg, parseFeishuCallback, sendFeishuImage, sendFeishuText, uploadFeishuImage, } from './feishu.js';
import { fetchQqLoginInfo, groupAllowed, normalizeQqCfg, parseOnebotEvent, sendQqGroup, sendQqGroupImage, sendQqPrivate, sendQqPrivateImage, QQ_DEFAULT_API_BASE, } from './qq.js';
import { addSelfNote, arbitrate, appraise, canDeliver, clamp01, clampM1, dayKeyOf, decayAffect, decayIco, emptySelfModel, evolveMood, formatCandidate, formatExplain, generateCandidates, inQuietHours, metaEvaluate, MOTIVE_KIND_NAMES, neutralIco, newId, newMotive, regulate, renderPrompt, round2, ruleScore, sanitizeDisplay, updateIco, } from './logic.js';
import { MAX_AGENTS, MAX_MSG_LEN, normalizeAgentInput, stripThink, trimHistory, windowMessages, buildChatSystemPrompt, } from './chat.js';
import { writeTranscript } from './reme-bridge.js';
import { absorbChatLife, activeDriveOf, activeGateOk, applyLifeCfg, bodyHintOf, createLifeState, derivePeriod, describeActivity, greetGateOk, hhmm, isAsleep, lifeBriefLines, migrateLifeBody, recentEvents, resolvePet, slotFor, tickLife, } from './life.js';
import { diaryId, dayInfoOf, needsDiary, normalizeDiaries, yesterdayKey } from './diary.js';
import { createRateLimiter, defaultStickerDir, ensureStickerDir, extractVisible, loadIndex, matchLocal, readStickerBytes, resolveStickerPath, saveIndex, uploadTimeoutMs, } from './sticker.js';
import { qqReplyBubbles, naturalizeQqPunctuation, bubblePause, firstReplyPause, deliverReplyBubbles } from '__COMPANION_APP_URL__/reply-bubbles.mjs';
import { mediaIntent, recentMediaContext, isPhotoFollowup } from '__COMPANION_APP_URL__/media-intent.mjs';
import { resolveImageIntent } from '__COMPANION_APP_URL__/image-intent.mjs';
import { readGalleryFacts, galleryFactsContext } from '__COMPANION_APP_URL__/gallery-context.mjs';
import { enqueueQzoneRequest, readQzoneRequest, qzoneContextForUser, qzoneFactsForUser } from '__COMPANION_APP_URL__/qzone-requests.mjs';
import { generateQzonePlan } from '__COMPANION_APP_URL__/qzone-draft.mjs';
import { publicThemes } from '__COMPANION_APP_URL__/public-topics.mjs';
import { lastImageDelivery, recordImageDelivery, describeLocalImage, imageDeliveryContext } from '__COMPANION_APP_URL__/image-catalog.mjs';
import { QZONE_SHARE_POLICY, publicShareCandidate, qzoneDeclined, generateQzoneHeadsUp, decideQzoneShare, shouldRequestQzonePlan } from '__COMPANION_APP_URL__/qzone-sharing.mjs';
import { generateMemoryDraft } from '__COMPANION_APP_URL__/memory-dialogue.mjs';
import { buildDialogueContext, cleanServiceNotices } from '__COMPANION_APP_URL__/dialogue-context.mjs';
import { qqSoul } from '__COMPANION_APP_URL__/agentsoul/qq-bridge.mjs';
import { REPLY_POLICY, finalizeReply, hasUnverifiedFirstPersonExperience } from '__COMPANION_APP_URL__/reply-review.mjs';
import { extractReplyMedia } from '__COMPANION_APP_URL__/reply-media.mjs';
import { deliverManualVoiceReply, explicitlyRequestsVoice, sendPrivateVoice, encodeVoiceSample, voiceCapabilityContext, voiceRuntimeStatus } from '__COMPANION_APP_URL__/reply-voice.mjs';
import { readVoiceChatSettings, saveVoiceChatSettings } from '__COMPANION_APP_URL__/voice-chat-settings.mjs';
import { voiceClient } from '__COMPANION_APP_URL__/voice-client.mjs';
import { voiceLibrary } from '__COMPANION_APP_URL__/voice-library.mjs';
import { parseQqCommand, createQqCommands, QQ_COMMANDS_VERSION } from '__COMPANION_APP_URL__/qq-commands.mjs';
import { personalVoices, readPersonalVoiceProfile, PERSONAL_VOICE_VERSION } from '__COMPANION_APP_URL__/personal-voice.mjs';
import { buildRuntimeContext, formatRuntimeContext, runtimeEvidenceFromHistory } from '__COMPANION_APP_URL__/runtime-context.mjs';
const qqCommands = createQqCommands({ library: voiceLibrary, personalVoices, modes: voiceReplyModes, runtimeStatus: voiceRuntimeStatus });
import { checkVoiceReadiness } from '__COMPANION_APP_URL__/voice-readiness.mjs';
import { collectServiceStatus } from '__COMPANION_APP_URL__/service-status.mjs';
import { createMediaTransportGate } from '__COMPANION_APP_URL__/media-transport.mjs';
import { userRegistry } from '__COMPANION_APP_URL__/user-registry.mjs';
import { resolvePrincipal, permits, ACCESS_POLICY_VERSION, ACCESS_LEASE_VERSION } from '__COMPANION_APP_URL__/access-policy.mjs';
import { onebotIngress } from '__COMPANION_APP_URL__/onebot-ingress.mjs';
import { inspectReceptionStatus } from '__COMPANION_APP_URL__/reception-status.mjs';
import { turnMetrics } from '__COMPANION_APP_URL__/turn-metrics.mjs';
import { attachReplyObservations } from '__COMPANION_APP_URL__/reply-observations.mjs';
import { createBackgroundMedia } from '__COMPANION_APP_URL__/background-media.mjs';
import { createImageFeedback } from '__COMPANION_APP_URL__/image-feedback.mjs';
import { requestImage, getImageJobStatus, cancelImageJob } from '__COMPANION_APP_URL__/image-client.mjs';
import { boundedStream, startTyping } from '__COMPANION_APP_URL__/reply-lifecycle.mjs';
import { createTurnTiming, TURN_BUDGET_VERSION } from '__COMPANION_APP_URL__/turn-budget.mjs';
import { createTurnCollector, shortSocialTurn } from '__COMPANION_APP_URL__/turn-taking.mjs';
import { describeQqImages } from '__COMPANION_APP_URL__/qq-vision.mjs';
import { inspectChatModelSettings } from '__COMPANION_APP_URL__/model-settings.mjs';
import { describeQqReply } from '__COMPANION_APP_URL__/qq-quotes.mjs';
import { qqAudioInput, audioTurnText, recognitionInputStatus } from '__COMPANION_APP_URL__/qq-audio.mjs';
import { createTurnPlan, turnPlanContext, TURN_PLAN_VERSION } from '__COMPANION_APP_URL__/turn-plan.mjs';
import { CONTEXT_SOURCE_VERSION, typedUserText, controlUserText, pendingUserInputs, replyInputText } from '__COMPANION_APP_URL__/conversation-input.mjs';
import { voiceReplyModes, voiceModeDirective, spokenVoiceModeControl } from '__COMPANION_APP_URL__/voice-reply-mode.mjs';
import { generateAutonomousDraft } from '__COMPANION_APP_URL__/autonomous-draft.mjs';
import { imageEngineStatus, IMAGE_DELIVERY_TIMEOUT_MS } from '__COMPANION_APP_URL__/image-engine.mjs';
import { readImageCapabilities, imageCapabilitiesContext, IMAGE_CAPABILITIES_VERSION } from '__COMPANION_APP_URL__/image-capabilities.mjs';
import { requestModel } from '__COMPANION_APP_URL__/model-request.mjs';
import { conversationFlow, NATURAL_DIALOGUE_VERSION } from '__COMPANION_APP_URL__/conversation-flow.mjs';
import { exclusiveQqAgent, isolatedQqPromptAgent, peerIsolationStatus, inspectQqBindings } from '__COMPANION_APP_URL__/peer-isolation.mjs';
import { taskRecoveryContext, TASK_RECOVERY_VERSION } from '__COMPANION_APP_URL__/task-store.mjs';
import { createQqTurns } from '__COMPANION_APP_URL__/qq-turns.mjs';
import { createChatScheduler } from '__COMPANION_APP_URL__/chat-scheduler.mjs';
import { createQqMessageHistory } from '__COMPANION_APP_URL__/qq-message-history.mjs';
import { createChatStorage, writeMemoryMirror, shouldRestoreMemoryMirror } from '__COMPANION_APP_URL__/chat-storage.mjs';
import { resolveImageReplyState, imageReplyStateContext } from '__COMPANION_APP_URL__/image-reply-state.mjs';
import { conversationGuidance } from '__COMPANION_APP_URL__/conversation-guidance.mjs';
import { requestQzoneReview } from '__COMPANION_APP_URL__/qzone-review.mjs';
export const name = 'self';
export const inject = ['systemPrompt', 'storageDomain', 'tools', 'llm'];
export const removable = true;
export const Config = sz.object({
    decayPerHour: sz.number().default(0.15),
    llmRecheckEvery: sz.number().default(6),
    promptBudget: sz.number().default(320),
    maxLogRows: sz.number().default(200),
    guardOnNegative: sz.boolean().default(true),
    // 留空 = 跟随宿主 agent-default-model（desktop 实测为 minimax-cn/MiniMax-M3；
    // 硬编码 'minimax' 会在 provider 路由名不匹配的 profile 下产出空流）
    llmProvider: sz.string().default(''),
    llmModel: sz.string().default(''),
    proactiveEnabled: sz.boolean().default(false),
    quietHours: sz.string().default('23:00-08:00'),
    dailyCap: sz.number().default(3),
    idleHours: sz.number().default(4),
});
const affectSchema = z.object({
    labels: z.array(z.string()), valence: z.number(), arousal: z.number(), dominance: z.number(),
    intensity: z.number(), confidence: z.number(), mixed: z.boolean(), actionTendency: z.string(),
    display: z.string().optional(), regulation: z.string().optional(), safetyOverride: z.boolean().optional(),
    source: z.string(), updatedAt: z.number(),
});
const moodSchema = z.object({ valence: z.number(), arousal: z.number(), dayKey: z.string(), updatedAt: z.number() });
const icoSchema = z.object({
    toolCalls: z.number(), guardRejects: z.number(),
    frustration: z.number(), caution: z.number(), updatedAt: z.number(),
});
// 数组/映射快照表（单键存 ExplainRow[] / Map 快照等）：真实 json 后端按 schema 逐记录校验，
// 数组/Map 不匹配对象 schema 会导致 domain open 失败（v0.4.0 真机跨重启实测）→ 用宽容 schema
const boxSchema = z.any();
const metaEmotionSchema = z.object({
    label: z.string(), valence: z.number(), note: z.string(), updatedAt: z.number(),
});
const selfModelSchema = z.object({
    identity: z.array(z.string()), relations: z.array(z.string()),
    growth: z.array(z.string()), updatedAt: z.number(),
});
const selfDomain = defineDomain({
    name: 'self', version: 1, // 第二批加 meta/meta_log/self_model/motive 表不改版本：json 后端按表名懒建，无迁移
    tables: {
        affect: domainTable(affectSchema), // 单键 'current'
        mood: domainTable(moodSchema), // 单键 'current'
        ico: domainTable(icoSchema), // 单键 'current'
        explain_log: domainTable(boxSchema), // 单键 'all' → ExplainRow[]（storageDomain 单键存数组的实测约束）
        meta: domainTable(metaEmotionSchema), // 单键 'current' → MetaEmotionState
        meta_log: domainTable(boxSchema), // 单键 'all' → MetaEmotionState[]（有界）
        self_model: domainTable(selfModelSchema), // 单键 'narrative' → SelfModel
        motive: domainTable(boxSchema), // 单键 'all' → Motive[]（有界）
        chat_agents: domainTable(boxSchema), // 单键 'all' → ChatAgent[]（陪聊 agent 名册）
        chat_hist: domainTable(boxSchema), // 单键 = agentId → ChatMsg[]（每 agent 有界历史）
        chat_settings: domainTable(boxSchema), // 键 'model' → 聊天模型选择；键 'storage' → 存储文件夹配置
    },
});
export function apply(ctx, config = {}) {
    attachReplyObservations(turnMetrics);
    const decayPerHour = Math.min(1, Math.max(0, config.decayPerHour ?? 0.15));
    const recheckEvery = Math.min(20, Math.max(1, config.llmRecheckEvery ?? 6));
    const budget = Math.min(800, Math.max(80, config.promptBudget ?? 320));
    const maxLog = Math.min(1000, Math.max(20, config.maxLogRows ?? 200));
    const guardOn = config.guardOnNegative !== false;
    const proactive = config.proactiveEnabled === true; // 默认关：诚实设计，不打扰
    const quietHours = String(config.quietHours ?? '23:00-08:00');
    const dailyCap = Math.min(10, Math.max(1, config.dailyCap ?? 3));
    const idleHours = Math.min(72, Math.max(0.5, config.idleHours ?? 4));
    /** 聊天面板级模型选择（空 = 跟随宿主默认模型；设置弹窗/输入框旁下拉可改） */
    let chatModel = { provider: '', model: '' };
    /** 聊天数据存储文件夹（空 = 跟随宿主默认存储；配置后对应数据以 JSON 镜像写穿到该文件夹） */
    let storageCfg = { memoryDir: '', emotionDir: '', feelingDir: '', diaryDir: '', stickerDir: '' };
    /** 图片表情包总开关（v0.10.15）：关闭时不下发发图指引、也不解析标记（缺省关闭＝暂时停用） */
    let stickerCfg = { enabled: false };
    /** ReMe 知识库同步（v0.11.0）：把陪聊对话逐字稿写进 ReMe workspace 的 companion 目录（缺省关闭） */
    let remeCfg = { enabled: false, dir: '' };
    /** 主动聊天（v0.11.0）：纯事件驱动——生活事件/早晚安触发 agent 主动发消息（缺省关闭） */
    let activeCfg = { enabled: false };
    /** 外观（v0.11.2）：聊天面板透明度 + 聊天区背景图。image 为压缩后的 data:URL 或 http(s) 链接，空=无图 */
    let bgCfg = { opacity: 0.6, image: '', dim: 0.35 };
    const wxSeen = createSeen(120_000); // MsgId 去重（微信 5s 超时重推兜底）
    let wxServer = null;
    let wxServerPort = 0;
    let wechatAccounts = [];
    let feishuAccounts = [];
    let qqAccounts = [];
    let wxPort = 9527; // 三平台共用回调监听端口
    const ilinkBufs = {}; // iLink 长轮询游标（按账号）
    const accId = (p) => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const normalizeWxAccount = (raw) => {
        const r = (raw ?? {});
        const c = normalizeWechatCfg({
            enabled: r.enabled === true, mode: r.mode, token: r.token, appId: r.appId, appSecret: r.appSecret,
            agentId: r.agentId, personalOnly: r.personalOnly, port: wxPort,
            ilinkToken: r.ilinkToken, ilinkBaseUrl: r.ilinkBaseUrl, ilinkOwnerUserId: r.ilinkOwnerUserId,
        });
        return {
            id: String(r.id ?? '').trim() || accId('wx'),
            name: String(r.name ?? '').trim().slice(0, 30) || '微信账号',
            enabled: c.enabled, mode: c.mode, token: c.token, appId: c.appId, appSecret: c.appSecret,
            agentId: c.agentId, personalOnly: c.personalOnly,
            ilinkToken: c.ilinkToken, ilinkBaseUrl: c.ilinkBaseUrl || ILINK_BASE_URL, ilinkOwnerUserId: c.ilinkOwnerUserId,
        };
    };
    const normalizeFsAccount = (raw) => {
        const r = (raw ?? {});
        const c = normalizeFeishuCfg(raw);
        return {
            id: String(r.id ?? '').trim() || accId('fs'),
            name: String(r.name ?? '').trim().slice(0, 30) || '飞书应用',
            enabled: c.enabled, appId: c.appId, appSecret: c.appSecret, agentId: c.agentId, encryptKey: c.encryptKey,
        };
    };
    const normalizeQqAccount = (raw) => {
        const r = (raw ?? {});
        const c = normalizeQqCfg(raw);
        return {
            id: String(r.id ?? '').trim() || accId('qq'),
            name: String(r.name ?? '').trim().slice(0, 30) || 'QQ 机器人',
            enabled: c.enabled, apiBase: c.apiBase, accessToken: c.accessToken, agentId: c.agentId, allowGroups: c.allowGroups,
        };
    };
    const ilinkApi = createIlinkApi();
    const ilinkRts = new Map();
    const ilinkRt = (id) => {
        let rt = ilinkRts.get(id);
        if (!rt) {
            rt = { abort: null, starting: null, pendingQr: null, state: { phase: 'off', error: '', botId: '', startedAt: 0 } };
            ilinkRts.set(id, rt);
        }
        return rt;
    };
    const feishuTokenCaches = new Map();
    const fsRt = (id) => {
        let c = feishuTokenCaches.get(id);
        if (!c) {
            c = { value: '', expiresAt: 0 };
            feishuTokenCaches.set(id, c);
        }
        return c;
    };
    const fsStates = new Map();
    const fsState = (id) => {
        let s = fsStates.get(id);
        if (!s) {
            s = { phase: 'off', error: '', startedAt: 0 };
            fsStates.set(id, s);
        }
        return s;
    };
    const qqStates = new Map();
    const qqState = (id) => {
        let s = qqStates.get(id);
        if (!s) {
            s = { phase: 'off', nick: '', error: '', startedAt: 0 };
            qqStates.set(id, s);
        }
        return s;
    };
    let qqProbeTimer = null;
    /** 测试号客服接口 access_token 缓存（按账号隔离） */
    const wxTokenCaches = new Map();
    const wxRt = (id) => {
        let c = wxTokenCaches.get(id);
        if (!c) {
            c = { value: '', expiresAt: 0 };
            wxTokenCaches.set(id, c);
        }
        return c;
    };
    // ---- 个人微信模式（本机客户端桥接，单实例语义）：spawn Python 桥（wechatauto-replica），
    // 桥轮询本地数据库收消息 → POST 回调；回复经桥 /send（UIA 串行）发回微信窗口 ----
    const WX_BRIDGE_PORT = 9528;
    const personalState = {
        phase: 'off',
        nick: '', error: '', startedAt: 0,
    };
    let personalSecret = '';
    let bridgeProc = null;
    /** LLM 模型解析：聊天面板选择 > 插件配置显式指定（非空串）> 宿主 agent-default-model > 内置兜底 */
    const resolveModel = () => {
        if (chatModel.provider && chatModel.model)
            return logResolved({ ...chatModel });
        if (config.llmProvider && config.llmModel)
            return logResolved({ provider: config.llmProvider, model: config.llmModel });
        try {
            const adm = ctx.get('agentDefaultModel');
            const sel = adm?.currentSelection?.();
            if (sel?.provider && sel?.model)
                return logResolved({ provider: String(sel.provider), model: String(sel.model) });
        }
        catch { /* 服务缺席（headless/测试） */ }
        return logResolved({ provider: config.llmProvider || 'minimax', model: config.llmModel || 'MiniMax-M2' });
    };
    const logResolved = (m) => {
        console.log(`[self] resolveModel -> ${m.provider}/${m.model}`);
        return m;
    };
    // ---- 实体化内部状态（v0.10.0）：宿主与每个陪聊 agent 各一份独立桶 ----
    // 情绪/心境/内感受/元情绪/自我叙事/动机/解释日志全部按实体隔离，互不污染；
    // 宿主固定键 '__host__'（主会话工具/感知链路用），陪聊 agent 用 agentId。
    const HOST_ID = '__host__';
    const moodStore = new Map();
    const mst = (id) => {
        let b = moodStore.get(id);
        if (!b) {
            b = { affect: null, mood: null, ico: neutralIco(), logs: [], meta: null, metaLog: [], selfModel: emptySelfModel(), motives: [], guardStreak: 0 };
            moodStore.set(id, b);
        }
        return b;
    };
    let lastUserMessageAt = 0; // 宿主闲置计时保持全局（陪聊面板聊天不计入）
    let domain = null;
    // 陪聊 agent：名册 + 每 agent 历史（内存为主，落库兜底）
    let chatAgents = [];
    const chatHists = new Map();
    /** 发送中的请求幂等：同一 agent 一次只跑一条回复（双击防抖） */
    const chatBusy = new Set();
    /** 模拟人生：每 agent 一份生活状态（懒推进，聊天/查询时补算到当前） */
    const lifeStore = new Map();
    // 日记：agentId → 条目数组（倒序）；聊天回合后自动写 + 设置页手动写
    const diariesStore = new Map();
    // 持久化：异步 open + 启动装载；句柄就绪前照走内存（同 dsh-emotion 模式）
    try {
        ctx.effect(async () => {
            try {
                domain = await ctx.storageDomain.open(selfDomain);
                const cm = domain.table('chat_settings').get('model');
                if (cm && typeof cm.provider === 'string')
                    chatModel = { provider: cm.provider, model: String(cm.model ?? '') };
                const cs = domain.table('chat_settings').get('storage');
                if (cs) {
                    storageCfg = {
                        memoryDir: String(cs.memoryDir ?? ''), emotionDir: String(cs.emotionDir ?? ''), feelingDir: String(cs.feelingDir ?? ''),
                        diaryDir: String(cs.diaryDir ?? ''), stickerDir: String(cs.stickerDir ?? ''),
                    };
                }
                // 表情包总开关（v0.10.15）：缺省关闭（暂时停用），设置页可随时打开
                const stc = domain.table('chat_settings').get('sticker');
                if (stc && typeof stc.enabled === 'boolean')
                    stickerCfg = { enabled: stc.enabled };
                // ReMe 同步配置恢复（v0.11.0）：缺省关闭
                const rc = domain.table('chat_settings').get('reme');
                if (rc)
                    remeCfg = { enabled: rc.enabled === true, dir: String(rc.dir ?? '').trim() };
                // 主动聊天配置恢复（v0.11.0；v0.11.1 频率改由情绪驱动，仅保留开关）：缺省关闭
                const acg = domain.table('chat_settings').get('active');
                if (acg)
                    activeCfg = { enabled: acg.enabled === true };
                // 外观配置恢复（v0.11.2）：透明度/背景图，缺省不透明无图
                const bgg = domain.table('chat_settings').get('bg');
                if (bgg) {
                    bgCfg = {
                        opacity: typeof bgg.opacity === 'number' ? Math.min(1, Math.max(0.2, bgg.opacity)) : 0.6,
                        image: typeof bgg.image === 'string' ? bgg.image : '',
                        dim: typeof bgg.dim === 'number' ? Math.min(0.9, Math.max(0, bgg.dim)) : 0.35,
                    };
                }
                const ca = domain.table('chat_agents').get('all');
                if (Array.isArray(ca))
                    chatAgents = ca.filter((a) => a && typeof a.id === 'string' && typeof a.name === 'string');
                const ch = domain.table('chat_hist').get('all');
                chatStorage.restoreWatermark(ch);
                // chat_hist 单键存「Map 快照」：{ [agentId]: ChatMsg[] }（storageDomain 单键约束下的整读整写）
                if (ch && typeof ch === 'object' && !Array.isArray(ch)) {
                    for (const [k, v] of Object.entries(ch)) {
                        if (Array.isArray(v))
                            chatHists.set(k, v);
                    }
                }
                const dr = domain.table('chat_settings').get('diaries');
                // 日记文件化（v0.10.5）：diary.<agentId>.json 为唯一存储；旧 domain 单键仅作一次性迁移源
                const legacyDiaries = dr && typeof dr === 'object' && !Array.isArray(dr) ? dr : {};
                // 多实例账号恢复：accounts 行存在直接读；否则从 v0.9.6 单实例配置迁移为第一个账号
                // （迁移 id 固定 wx0/fs0/qq0，iLink 主账号聊天键 'wx:ilink' 保持不变，旧记录不丢）
                const tset = domain.table('chat_settings');
                const legacyWx = normalizeWechatCfg(tset.get('wechat'));
                wxPort = legacyWx.port > 0 ? legacyWx.port : 9527;
                const waccRaw = tset.get('wechat_accounts');
                if (Array.isArray(waccRaw) && waccRaw.length) {
                    wechatAccounts = waccRaw.map(normalizeWxAccount);
                }
                else if (legacyWx.enabled || legacyWx.ilinkToken || legacyWx.appId || legacyWx.token) {
                    wechatAccounts = [normalizeWxAccount({ id: 'wx0', name: '微信账号 1', ...legacyWx, ilinkBaseUrl: legacyWx.ilinkBaseUrl || ILINK_BASE_URL })];
                }
                const fsaccRaw = tset.get('feishu_accounts');
                const legacyFs = normalizeFeishuCfg(tset.get('feishu'));
                if (Array.isArray(fsaccRaw) && fsaccRaw.length)
                    feishuAccounts = fsaccRaw.map(normalizeFsAccount);
                else if (legacyFs.enabled || legacyFs.appId)
                    feishuAccounts = [normalizeFsAccount({ id: 'fs0', name: '飞书应用 1', ...legacyFs })];
                const qqaccRaw = tset.get('qq_accounts');
                const legacyQq = normalizeQqCfg(tset.get('qq'));
                if (Array.isArray(qqaccRaw) && qqaccRaw.length)
                    qqAccounts = qqaccRaw.map(normalizeQqAccount);
                else if (legacyQq.enabled || legacyQq.apiBase !== QQ_DEFAULT_API_BASE)
                    qqAccounts = [normalizeQqAccount({ id: 'qq0', name: 'QQ 机器人 1', ...legacyQq })];
                const bufs = tset.get('wx_ilink_bufs');
                const ib = tset.get('wx_ilink_buf');
                if (typeof ib?.buf === 'string' && ib.buf && wechatAccounts[0])
                    ilinkBufs[wechatAccounts[0].id] = ib.buf;
                if (bufs && typeof bufs === 'object') {
                    for (const [k, v] of Object.entries(bufs)) {
                        if (typeof v === 'string' && v)
                            ilinkBufs[k] = v;
                    }
                }
                const lf = domain.table('chat_settings').get('life');
                if (lf && typeof lf === 'object') {
                    for (const [k, v] of Object.entries(lf)) {
                        if (v && typeof v === 'object' && v.needs && Array.isArray(v.npc))
                            lifeStore.set(k, v);
                    }
                }
                // 情绪/自我状态桶恢复（v0.10.0 实体化）：宿主 '__host__' + 每个 agent 各一份。
                // 新键 'a:<entityId>'；v0.9.8 及以前的单例旧键（current/all/narrative）迁移给第一个陪聊 agent，
                // 宿主从纯中性开始（不继承旧单例）。旧键不删除（垃圾无害，回滚旧版本仍可读）。
                const firstAgentId = chatAgents[0]?.id;
                const entityIds = [HOST_ID, ...chatAgents.map((a) => a.id)];
                for (const id of entityIds) {
                    const b = mst(id);
                    const legacy = id === firstAgentId; // 旧单例数据只迁移给第一个 agent
                    const T = (t) => domain.table(t);
                    const pick = (fresh, old, ok) => {
                        if (fresh && ok(fresh))
                            return fresh;
                        if (legacy && old && ok(old))
                            return old;
                        return undefined;
                    };
                    const sa = pick(T('affect').get('a:' + id), T('affect').get('current'), (x) => Array.isArray(x.labels));
                    if (sa)
                        b.affect = sa;
                    const sm = pick(T('mood').get('a:' + id), T('mood').get('current'), (x) => typeof x.valence === 'number');
                    if (sm)
                        b.mood = sm;
                    const si = pick(T('ico').get('a:' + id), T('ico').get('current'), (x) => typeof x.frustration === 'number');
                    if (si)
                        b.ico = si;
                    const me = pick(T('meta').get('a:' + id), T('meta').get('current'), (x) => typeof x.label === 'string');
                    if (me)
                        b.meta = me;
                    const sl = pick(T('explain_log').get('a:' + id), T('explain_log').get('all'), (x) => Array.isArray(x));
                    if (sl)
                        b.logs = sl;
                    const ml = pick(T('meta_log').get('a:' + id), T('meta_log').get('all'), (x) => Array.isArray(x));
                    if (ml)
                        b.metaLog = ml;
                    const sn = pick(T('self_model').get('a:' + id), T('self_model').get('narrative'), (x) => Array.isArray(x.identity));
                    if (sn)
                        b.selfModel = sn;
                    const mv = pick(T('motive').get('a:' + id), T('motive').get('all'), (x) => Array.isArray(x));
                    if (mv)
                        b.motives = mv.filter((m) => m && typeof m.id === 'string');
                }
                // 文件夹镜像优先：配置了目录且文件存在 → 以文件夹数据为准（外部可编辑/备份，重启即生效）。
                // emotion.json/feeling.json=宿主；emotion.<agentId>.json/feeling.<agentId>.json=对应 agent。
                const em = readJsonFrom(storageCfg.emotionDir, 'emotion.json');
                if (em && Array.isArray(em.affect?.labels)) {
                    const hb = mst(HOST_ID);
                    hb.affect = em.affect;
                    if (em.mood && typeof em.mood.valence === 'number')
                        hb.mood = em.mood;
                    if (em.ico && typeof em.ico.frustration === 'number')
                        hb.ico = em.ico;
                    if (em.meta && typeof em.meta.label === 'string')
                        hb.meta = em.meta;
                }
                try {
                    if (storageCfg.emotionDir) {
                        for (const f of fs.readdirSync(storageCfg.emotionDir)) {
                            const mm = /^emotion\.(.+)\.json$/.exec(f);
                            if (!mm || mm[1] === HOST_ID || !chatAgents.some((a) => a.id === mm[1]))
                                continue;
                            const ae = readJsonFrom(storageCfg.emotionDir, f);
                            if (ae && Array.isArray(ae.affect?.labels)) {
                                const ab = mst(mm[1]);
                                ab.affect = ae.affect;
                                if (ae.mood && typeof ae.mood.valence === 'number')
                                    ab.mood = ae.mood;
                                if (ae.ico && typeof ae.ico.frustration === 'number')
                                    ab.ico = ae.ico;
                                if (ae.meta && typeof ae.meta.label === 'string')
                                    ab.meta = ae.meta;
                            }
                        }
                    }
                }
                catch { /* 目录不可读时忽略镜像恢复 */ }
                const fg = readJsonFrom(storageCfg.feelingDir, 'feeling.json');
                if (fg?.selfModel && Array.isArray(fg.selfModel.identity))
                    mst(HOST_ID).selfModel = fg.selfModel;
                try {
                    if (storageCfg.feelingDir) {
                        for (const f of fs.readdirSync(storageCfg.feelingDir)) {
                            const fm = /^feeling\.(.+)\.json$/.exec(f);
                            if (!fm || !chatAgents.some((a) => a.id === fm[1]))
                                continue;
                            const fe = readJsonFrom(storageCfg.feelingDir, f);
                            if (fe?.selfModel && Array.isArray(fe.selfModel.identity))
                                mst(fm[1]).selfModel = fe.selfModel;
                        }
                    }
                }
                catch { /* 目录不可读时忽略镜像恢复 */ }
                const mg = readJsonFrom(storageCfg.memoryDir, 'memory.json');
                if (shouldRestoreMemoryMirror(ch, mg)) {
                    chatStorage.restoreWatermark(mg.histories);
                    chatAgents = mg.agents.filter((a) => a && typeof a.id === 'string' && typeof a.name === 'string');
                    if (mg.histories && typeof mg.histories === 'object' && !Array.isArray(mg.histories)) {
                        for (const [k, v] of Object.entries(mg.histories)) {
                            if (Array.isArray(v))
                                chatHists.set(k, v);
                        }
                    }
                }
                // 日记文件化恢复（v0.10.5）：diary.<agentId>.json 为唯一存储，启动时装载全部伙伴。
                // 文件缺失但旧 domain 单键有数据 → 一次性迁移写文件；旧键保留不删（回滚旧版本可读）。
                let migratedDiaries = 0;
                for (const a of chatAgents) {
                    const raw = readJsonFrom(diaryDir(), diaryFile(a.id));
                    if (Array.isArray(raw)) {
                        diariesStore.set(a.id, normalizeDiaries(raw));
                    }
                    else if (Array.isArray(legacyDiaries[a.id])) {
                        diariesStore.set(a.id, normalizeDiaries(legacyDiaries[a.id]));
                        writeJsonTo(diaryDir(), diaryFile(a.id), diariesStore.get(a.id));
                        migratedDiaries++;
                    }
                }
                if (migratedDiaries)
                    console.log(`[self] diaries migrated to files: ${migratedDiaries} -> ${diaryDir()}`);
                // 微信/飞书/QQ 启用时按恢复的配置拉起回调监听/个人微信桥/iLink 轮询/QQ 探测（storage open 失败则保持默认关闭）
                ensureWxServer();
                void ensurePersonalBridge();
                ensureIlinkLoops();
                void ensureQqProbe();
                const hb = mst(HOST_ID);
                console.log(`[self] restored entities=${entityIds.length}`
                    + ` host affect=${hb.affect ? hb.affect.labels.join('/') : 'none'}`
                    + ` agents=${chatAgents.map((a) => `${a.name}:${mst(a.id).affect ? mst(a.id).affect.labels.join('/') : 'neutral'}`).join(',') || 'none'}`
                    + ` chatAgents=${chatAgents.length}`);
            }
            catch (e) {
                console.log('[self] storage open failed:', e?.message);
            }
            return () => { try {
                domain?.close();
            }
            catch { /* noop */ } };
        }, 'self.storage');
    }
    catch (e) {
        console.log('[self] storage effect failed:', e?.message);
    }
    // 持久化：按实体键 'a:<entityId>' 落库（宿主='a:__host__'，agent='a:<agentId>'），镜像文件同步按实体拆分
    const persistAffect = (b, id) => { try {
        if (b.affect)
            domain?.table('affect').put('a:' + id, b.affect);
    }
    catch { /* noop */ } ; mirrorEmotion(id); };
    const persistMood = (b, id) => { try {
        if (b.mood)
            domain?.table('mood').put('a:' + id, b.mood);
    }
    catch { /* noop */ } ; mirrorEmotion(id); };
    /** 入睡平复：生理性回落（夜深困意压过一切情绪），不走感知仲裁直接生效 */
    const settleForSleep = (b, id, now) => {
        if (!b.affect)
            return;
        b.affect = {
            ...b.affect,
            valence: round2(clampM1(b.affect.valence * 0.4)),
            arousal: round2(clamp01(b.affect.arousal * 0.3)),
            intensity: round2(clamp01(b.affect.intensity * 0.35)),
            labels: ['困倦', '平静'], mixed: false,
            actionTendency: '想睡觉',
            regulation: '夜深了，情绪随睡意慢慢平复',
            source: 'rule', updatedAt: now,
        };
        b.mood = b.mood ? { ...b.mood, arousal: round2(clamp01(b.mood.arousal * 0.5)), updatedAt: now } : b.mood;
        persistAffect(b, id);
        persistMood(b, id);
    };
    /** 睡醒清醒：唤醒度回升到晨间水平，效价中性微暖 */
    const wakeUpAffect = (b, id, now) => {
        if (!b.affect)
            return;
        b.affect = {
            ...b.affect,
            arousal: round2(clamp01(Math.max(b.affect.arousal, 0.45))),
            intensity: round2(clamp01(Math.max(b.affect.intensity, 0.2))),
            labels: ['清醒'], mixed: false,
            actionTendency: '开始新的一天',
            regulation: '睡醒精神不错',
            source: 'rule', updatedAt: now,
        };
        persistAffect(b, id);
    };
    /** 生活事件情绪回写：有色彩的生活（被夸/赶需求/约会…）自然牵动瞬时情绪，单次 ≤0.06 幅度、全天自然波动 */
    const applyLifeAffect = (b, id, valence, now) => {
        if (!b.affect)
            return;
        b.affect = {
            ...b.affect,
            valence: round2(clampM1(b.affect.valence + valence * 0.1)),
            arousal: round2(clamp01(b.affect.arousal + (valence < 0 ? 0.04 : 0.02))),
            intensity: round2(clamp01(Math.max(b.affect.intensity, Math.abs(valence) * 0.5))),
            source: 'rule', updatedAt: now,
        };
        persistAffect(b, id);
    };
    const persistIco = (b, id) => { try {
        domain?.table('ico').put('a:' + id, b.ico);
    }
    catch { /* noop */ } ; mirrorEmotion(id); };
    const persistLogs = (b, id) => { try {
        domain?.table('explain_log').put('a:' + id, b.logs);
    }
    catch { /* noop */ } };
    const persistMeta = (b, id) => { try {
        if (b.meta)
            domain?.table('meta').put('a:' + id, b.meta);
    }
    catch { /* noop */ } ; mirrorEmotion(id); };
    const persistMetaLog = (b, id) => { try {
        domain?.table('meta_log').put('a:' + id, b.metaLog);
    }
    catch { /* noop */ } };
    const persistSelfModel = (b, id) => { try {
        domain?.table('self_model').put('a:' + id, b.selfModel);
    }
    catch { /* noop */ } ; mirrorFeeling(id); };
    const persistMotives = (b, id) => { try {
        domain?.table('motive').put('a:' + id, b.motives);
    }
    catch { /* noop */ } };
    const persistChatAgents = () => { try {
        domain?.table('chat_agents').put('all', chatAgents);
    }
    catch { /* noop */ } ; void chatStorage.persist('agents'); };
    const chatStorage = createChatStorage({ histories: chatHists, getDomain: () => domain,
        mirrorEnabled: () => !!storageCfg.memoryDir, writeMirror: (snapshot) => mirrorMemory(snapshot) });
    const persistChatHist = (agentId) => chatStorage.persist(agentId);
    console.log('[self] chat storage health ready: chat-storage-20261101a');
    const persistChatSettings = () => {
        try {
            domain?.table('chat_settings').put('model', chatModel);
            domain?.table('chat_settings').put('storage', storageCfg);
            domain?.table('chat_settings').put('sticker', stickerCfg);
            domain?.table('chat_settings').put('reme', remeCfg);
            domain?.table('chat_settings').put('active', activeCfg);
            domain?.table('chat_settings').put('bg', bgCfg);
            domain?.table('chat_settings').put('wechat_accounts', wechatAccounts);
        }
        catch { /* noop */ }
    };
    // ---- 模拟人生：懒推进 + 持久化（有新事件才写库）----
    const persistLife = () => {
        try {
            const snap = {};
            for (const [k, v] of lifeStore)
                snap[k] = v;
            domain?.table('chat_settings').put('life', snap);
        }
        catch { /* noop */ }
    };
    // ---- 日记文件化（v0.10.5）：diary.<agentId>.json 为唯一存储（diaryDir 空时默认 ~/.dsh/diaries）----
    // 不再写入 domain 单键；旧键仅在启动迁移时读一次。设置弹窗不展示日记，前端点「日记」按钮才拉取。
    const diaryDir = () => storageCfg.diaryDir || path.join(process.env.USERPROFILE || process.env.HOME || '.', '.dsh', 'diaries');
    const diaryFile = (id) => `diary.${id}.json`;
    /** 懒加载：缓存未命中时读文件；agent 首次出现（无文件）= 空列表 */
    const ensureDiaries = (id) => {
        let list = diariesStore.get(id);
        if (!list) {
            list = normalizeDiaries(readJsonFrom(diaryDir(), diaryFile(id)));
            diariesStore.set(id, list);
        }
        return list;
    };
    const persistDiaryOne = (id) => {
        writeJsonTo(diaryDir(), diaryFile(id), diariesStore.get(id) ?? []);
    };
    const deleteDiaryFile = (id) => {
        try {
            fs.rmSync(path.join(diaryDir(), diaryFile(id)), { force: true });
        }
        catch { /* noop */ }
    };
    // ---- 表情包（v0.10.13）：图库目录 + 每 agent 发图频率闸 + 近期去重 ----
    // 目录：<stickerDir>/<分类>/<文件名>（stickerDir 空时默认 ~/.dsh/stickers）；
    // 图源＝用户自备表情包（scripts/seed-stickers.mjs 导入），本地挑选后直接复用，不联网抓取。
    const stickerDir = () => storageCfg.stickerDir || defaultStickerDir();
    /** 每 agent 发图闸：两次间隔 ≥90s、10 分钟内最多 3 张（防刷屏） */
    const stickerGates = new Map();
    /** 每 agent 最近用过的表情包 rel（避免连续重复同一张） */
    const stickerRecent = new Map();
    const noteStickerUse = (agentId, rel) => {
        const list = stickerRecent.get(agentId) ?? [];
        stickerRecent.set(agentId, [rel, ...list.filter((r) => r !== rel)].slice(0, 6));
    };
    /**
     * 把模型请求的分类解析成本地图库引用：本地命中即复用文件；未命中/图库为空返回 null，
     * 调用方静默降级为不发图。受每 agent 频率限制。
     */
    const resolveSticker = (agentId, cat) => {
        const gate = stickerGates.get(agentId) ?? createRateLimiter(90_000, 600_000, 3);
        stickerGates.set(agentId, gate);
        if (!gate.allow(Date.now())) {
            console.log(`[self] sticker skip: 频率限制 agent=${agentId} cat=${cat}`);
            return null;
        }
        const dir = stickerDir();
        const idx = loadIndex(dir);
        if (!idx.items.length) {
            console.log(`[self] sticker miss: 图库为空 dir=${dir} cat=${cat}`);
            return null;
        }
        let hit = matchLocal(idx, cat, stickerRecent.get(agentId) ?? []);
        if (!hit) {
            // [nimuq] 兜底：该分类没图时退到「通用」，总比一片空白好
            hit = matchLocal(idx, '通用', stickerRecent.get(agentId) ?? []);
            if (hit) console.log(`[self] sticker fallback cat=${cat} -> 通用`);
        }
        if (!hit) {
            console.log(`[self] sticker miss: 无匹配 cat=${cat}`);
            return null;
        }
        const full = resolveStickerPath(dir, hit.rel);
        if (!full || !fs.existsSync(full)) {
            // 索引有记录但文件已丢失：剔掉该条（下次换一张），本次不发图
            saveIndex(dir, { version: 1, items: idx.items.filter((it) => it.rel !== hit.rel) });
            console.log(`[self] sticker file missing, dropped: ${hit.rel}`);
            return null;
        }
        noteStickerUse(agentId, hit.rel);
        console.log(`[self] sticker reuse cat=${cat} -> ${hit.rel}`);
        return { rel: hit.rel, path: full, mime: hit.mime, bytes: hit.bytes, cat: hit.cat, source: hit.source };
    };
    /** 图片表情包是否启用（关闭时：prompt 不提发图、回复里的标记也不解析） */
    const stickerOn = () => stickerCfg.enabled === true;
    /** 图库现有分类（按张数降序）——注入 prompt，模型只能从这些里挑，避免造词或乱发不相关的图 */
    const stickerCats = () => {
        const counts = new Map();
        for (const it of loadIndex(stickerDir()).items)
            counts.set(it.cat, (counts.get(it.cat) ?? 0) + 1);
        return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
    };
    /** 读取表情包字节（IM 发图用）；文件丢失返回 null（调用方跳过） */
    const stickerBytesOf = (s) => {
        try {
            return { bytes: fs.readFileSync(s.path), name: path.basename(s.path) };
        }
        catch {
            return null;
        }
    };
    /**
     * 写一篇日记（LLM 生成，失败静默落日志）：素材 = 目标日聊天（agentId 键，含微信镜像）+
     * 目标日生活事件（模拟人生）+ 写作时刻心情。v0.10.1 每天一篇：auto=true 时目标日去重，
     * 没有聊天的日子同样可写（重点转向自己的生活/心情/感悟）。
     * targetDay 缺省=今天；补写昨天时由 diarySweep 传入。
     */
    const writeDiary = async (agent, opts) => {
        const now = opts.now;
        const existing = diariesStore.get(agent.id) ?? [];
        const target = opts.targetDay ?? dayInfoOf(now);
        if (opts.auto && !needsDiary(existing, target.day))
            return null;
        let text = '';
        try {
            const rm = resolveModel();
            const life = lifeStore.get(agent.id) ?? null;
            const key = target;
            const isToday = key.day === dayInfoOf(now).day;
            const act = isToday && life ? describeActivity(life, now) : '';
            // 目标日的生活事件：log 倒序存取 → 过滤当天后取最近 8 条再反转回时间正序
            const events = life && life.enabled
                ? life.log.filter((e) => dayInfoOf(e.ts).day === key.day).slice(0, 8).reverse().map((e) => `${hhmm(e.ts)} ${e.text}`)
                : [];
            const chats = (chatHists.get(agent.id) ?? [])
                .filter((m) => dayInfoOf(m.ts).day === key.day)
                .slice(-20)
                .map((m) => `${m.role === 'user' ? '用户' : '我'}：${m.content.slice(0, 200)}`);
            const material = [
                `日期：${key.day} ${key.weekday}`,
                act ? `我现在的状态：${act}` : '',
                events.length ? `这一天的生活经历：\n${events.join('\n')}` : '',
                chats.length ? `这一天的聊天记录：\n${chats.join('\n')}` : '',
                opts.labels.length ? `写这篇日记时的心情：${opts.labels.join('、')}` : '',
            ].filter(Boolean).join('\n\n');
            const stream = ctx.llm.stream({
                ...rm,
                system: `你是「${agent.name}」${agent.persona ? `，人设：${agent.persona}` : ''}。请以第一人称写一篇 ${key.day}（${key.weekday}）的日记（150~320 字）：自然带出这一天的生活经历与心情变化；有和用户聊天的内容就重点写聊天的感受与感悟，没有的话就写自己的生活、心情与所思所想。口吻贴合人设、像真人随手写的日记，直接输出正文——不要标题、不要落款、不要分点、不要复述要求。`,
                messages: [{ role: 'user', content: [{ type: 'text', text: material }] }],
                maxTokens: 1024,
            });
            for await (const chunk of stream) {
                if (chunk?.type === 'text-delta' && chunk.text)
                    text += chunk.text;
            }
        }
        catch (e) {
            console.log(`[self] diary llm error: ${(e?.message ?? '').slice(0, 160)}`);
            return null;
        }
        const body = stripThink(text).trim();
        if (!body) {
            console.log('[self] diary llm empty');
            return null;
        }
        const entry = { id: diaryId(now), ts: now, day: target.day, weekday: target.weekday, text: body.slice(0, 1200), labels: opts.labels.slice(0, 4), valence: opts.valence };
        diariesStore.set(agent.id, [entry, ...existing].slice(0, 100));
        persistDiaryOne(agent.id);
        console.log(`[self] diary "${agent.name}" ${target.day} ${body.length}ch (auto=${opts.auto})`);
        return entry;
    };
    /**
     * 陪聊对话 → ReMe 知识库（v0.11.0 文件桥）：把该 agent 当天的对话逐字稿覆盖写到
     * <dir>/companion/<day>/陪聊-<name>-<day>.md。ReMe 的 index_update_loop 监听该目录并建索引，
     * 而它不在 digest_watch_loop 里 → 可被检索、但不会被 auto_dream 吸收进知识库。
     * 与日记同一节拍推进（每回合 / 每小时 / 启动 30 秒后）；全程静默，失败不影响陪聊。
     */
    const syncTranscript = (agent, now) => {
        if (!remeCfg.enabled || !remeCfg.dir)
            return;
        try {
            const day = dayInfoOf(now).day;
            const msgs = (chatHists.get(agent.id) ?? []).filter((m) => dayInfoOf(m.ts).day === day);
            if (!msgs.length)
                return;
            const p = writeTranscript(remeCfg, agent.name, day, msgs);
            if (p)
                console.log(`[self] reme transcript '${agent.name}' ${day} -> ${p}`);
        }
        catch (e) {
            console.log(`[self] reme transcript error: ${(e?.message ?? '').slice(0, 160)}`);
        }
    };
    /**
     * 单 agent 日记推进（v0.10.1 每天一篇）：昨天没写 → 补写昨天（素材=昨天聊天+生活）；
     * 21 点后今天没写 → 写今天。聊天回合与每小时定时器都会调到，写日记时刻的心情用当前情绪。
     */
    /**
     * 主动消息生成：不走完整回合（无 user 消息入档），system 注入主动说明；
     * 回复同时落 histKey（微信键或页面键）与页面键，保证用户回复时上下文衔接。
     */
    const activeReply = async (agent, histKey, guide) => {
        const now = Date.now();
        const life = lifeFor(agent.id, agent, now);
        if (!life || !life.enabled || isAsleep(life, now))
            return '';
        const rm = resolveModel();
        const sys = buildChatSystemPrompt(agent, stateSnapshot(now, agent.id), lifeBriefLines(life, now), stickerOn() ? stickerCats() : [])
            + `\n\n【主动消息】${guide}\n这是你主动发起的消息（对方还没说话）：只输出要发的那句话本身，一条、不超过30字、口语自然、符合你的说话方式；不要解释，不要自称「我发个消息」。`;
        try {
            let acc = '';
            const stream = ctx.llm.stream({
                ...rm,
                system: sys,
                maxTokens: 1024,
                messages: windowMessages(chatHists.get(histKey) ?? []).map((m) => ({
                    role: m.role,
                    content: [{ type: 'text', text: m.content }],
                    ...(m.role === 'assistant' ? { source: { kind: 'model', provider: rm.provider, model: rm.model } } : {}),
                })),
            });
            for await (const chunk of stream) {
                if (chunk?.type === 'text-delta' && chunk.text)
                    acc += chunk.text;
            }
            const reply = stripThink(acc).trim().slice(0, 120);
            if (!reply)
                return '';
            const rec = { role: 'assistant', content: reply, ts: now };
            const h = chatHists.get(histKey) ?? [];
            h.push(rec);
            chatHists.set(histKey, trimHistory(h));
            persistChatHist(histKey);
            if (histKey !== agent.id) {
                const mp = chatHists.get(agent.id) ?? [];
                mp.push({ ...rec });
                chatHists.set(agent.id, trimHistory(mp));
                persistChatHist(agent.id);
            }
            return reply;
        }
        catch (e) {
            console.log(`[self] active reply error: ${(e?.message ?? '').slice(0, 140)}`);
            return '';
        }
    };
    /**
     * 主动意愿取样：聚合该 agent 的情绪（affect）/心境（mood、ico、meta）/感情（未送达动机、关系认知）
     * 与生活需求（社交、精力）→ 0~1 意愿值。频率不再由档位写死，而是随状态自然涨落。
     */
    const driveForAgent = (agent, st, now) => {
        const b = moodStore.get(agent.id);
        const icoNow = b ? decayIco(b.ico, now) : null;
        const aff = b?.affect ? decayAffect(b.affect, 0.15, now) : null;
        const pending = b ? b.motives.filter((m) => !m.deliveredAt && now < m.expireAt).length : 0;
        return activeDriveOf({
            moodValence: b?.mood?.valence ?? 0,
            affectValence: aff?.valence ?? 0,
            affectIntensity: aff?.intensity ?? 0,
            affectArousal: aff?.arousal ?? 0.2,
            metaValence: b?.meta?.valence ?? 0,
            frustration: icoNow?.frustration ?? 0,
            social: st.needs.social,
            energy: st.needs.energy,
            pendingMotives: pending,
            relationNotes: b?.selfModel?.relations?.length ?? 0,
        });
    };
    /** 主动聊天（情绪驱动）：推进生活模拟 → 早晚安（确定性）/ 随机分享（意愿概率+冷却+动态上限）→ 生成一句话 → 微信 iLink + 页面镜像 */
    const maybeActiveChat = async (agent, now) => {
        if (!activeCfg.enabled)
            return;
        const life = lifeFor(agent.id, agent, now);
        if (!life || !life.enabled)
            return;
        const r = tickLife(life, now);
        lifeStore.set(agent.id, r.state);
        persistLife();
        if (isAsleep(r.state, now))
            return;
        // 情绪驱动力：心情/心境/感情 + 生活需求 → 意愿值（0~1），决定今天该说多少、多大概率开口
        const drive = driveForAgent(agent, r.state, now);
        // 早晚安优先（确定性，不占随机分享每日上限）
        const greet = greetGateOk(r.state, r.newEvents, now);
        let guide = '';
        if (greet) {
            const ev = r.newEvents.find((e) => e.kind === 'sleep' && (greet === '早安' ? e.text.includes('起床') : e.text.includes('睡觉')));
            if (!ev)
                return;
            guide = greet === '早安'
                ? `你刚起床（${ev.text}），想主动跟对方道个早安，可以带上此刻的状态`
                : `你困了准备去睡（${ev.text}），想主动跟对方说晚安`;
        }
        else {
            const ev = activeGateOk(r.state, drive, r.newEvents, now, Math.random);
            if (!ev)
                return;
            guide = `你刚经历了一件事：${ev.text}。结合此刻的心情和活动，想主动跟对方分享或聊聊这件事`;
        }
        if (chatBusy.has(agent.id))
            return; // 正在对话中不打断
        // 微信目标：显式绑定该 agent 的 iLink 账号；未显式绑定时跟随「唯一 ilink 账号」现状（与 wxReplyTurn 的 fallback 一致）
        const ilinks = wechatAccounts.filter((a) => a.mode === 'ilink' && a.enabled !== false && a.ilinkToken);
        const acc = ilinks.find((a) => a.agentId === agent.id) ?? (ilinks.length === 1 && !wechatAccounts.some((a) => a.agentId === agent.id) ? ilinks[0] : undefined);
        const histKey = acc ? wxHistKey(acc, 'ilink', 'ilink') : agent.id;
        const reply = await activeReply(agent, histKey, guide);
        if (!reply)
            return;
        // 记账：冷却共用；随机分享计每日上限；早晚安按天去重
        const cur = lifeStore.get(agent.id);
        const st2 = { ...cur, lastActiveTs: now };
        if (greet)
            st2.lastGreetKey = `${greet}@${dayInfoOf(now).day}`;
        else {
            const day = dayInfoOf(now).day;
            st2.activeCount = st2.activeDay === day ? (st2.activeCount ?? 0) + 1 : 1;
            st2.activeDay = day;
        }
        lifeStore.set(agent.id, st2);
        persistLife();
        console.log(`[self] active chat (${greet ?? 'share'}) drive=${drive.toFixed(2)} ${agent.name}: "${reply.slice(0, 30)}"`);
        if (!acc)
            return;
        try {
            const msgs = splitReplyMsgs(reply);
            for (let i = 0; i < msgs.length; i++) {
                if (i > 0)
                    await new Promise((res) => setTimeout(res, 500));
                await ilinkApi.sendText(acc.ilinkBaseUrl, acc.ilinkToken, acc.ilinkOwnerUserId, msgs[i]);
            }
            console.log(`[self] wechat ilink <- active ${msgs.length}条`);
        }
        catch (e) {
            console.log(`[self] active wechat send failed: ${(e?.message ?? '').slice(0, 140)}`);
        }
    };
    /** 主动聊天定时入口：每个 agent 顺序判定（生成串行，避免并发打爆 LLM） */
    const activeSweep = (now) => {
        if (!activeCfg.enabled)
            return;
        void (async () => {
            for (const a of chatAgents) {
                try {
                    await maybeActiveChat(a, now);
                }
                catch (e) {
                    console.log(`[self] active sweep error: ${(e?.message ?? '').slice(0, 100)}`);
                }
            }
        })();
    };
    const diarySweepAgent = (agent, labels, valence, now) => {
        syncTranscript(agent, now);
        const existing = diariesStore.get(agent.id) ?? [];
        const yd = yesterdayKey(now);
        if (needsDiary(existing, yd.day)) {
            void writeDiary(agent, { auto: true, labels, valence, now, targetDay: yd });
            return;
        }
        if (new Date(now).getHours() >= 21) {
            const td = dayInfoOf(now);
            if (needsDiary(existing, td.day))
                void writeDiary(agent, { auto: true, labels, valence, now, targetDay: td });
        }
    };
    /** 全员日记推进（定时器入口）：情绪取各 agent 当前状态 */
    const diarySweep = (now) => {
        for (const a of chatAgents) {
            const ab = mst(a.id);
            diarySweepAgent(a, ab.affect?.labels ?? [], ab.affect?.valence ?? 0, now);
        }
    };
    /** 聊天回合成功后的自动日记钩子（不阻塞回复，失败静默） */
    const maybeAutoDiary = (agent, labels, valence, now) => {
        diarySweepAgent(agent, labels, valence, now);
    };
    /** 取 agent 的生活状态（没有则按人设生成）；tick 到 now，有新事件自动落库 */
    const lifeFor = (agentId, agent, now) => {
        if (!agent)
            return null;
        let st = lifeStore.get(agentId);
        if (!st) {
            st = createLifeState(agent.name, agent.persona, now);
            lifeStore.set(agentId, st);
            persistLife();
        }
        // 旧版本快照缺字段：按人设补派生并落库（一次性迁移）
        if (st.name === undefined || st.pet === undefined || st.interests === undefined) {
            st = {
                ...st,
                ...(st.name === undefined ? { name: agent.name } : {}),
                ...(st.pet === undefined ? { pet: resolvePet(agent.name, agent.persona) } : {}),
                ...(st.interests === undefined ? { interests: [] } : {}),
            };
            lifeStore.set(agentId, st);
            persistLife();
        }
        // 身体系统字段迁移（gender/period/illness/nextIllnessTs，旧数据补齐）
        const mig = migrateLifeBody(st, agent.name, agent.persona, now);
        if (mig !== st) {
            st = mig;
            lifeStore.set(agentId, st);
            persistLife();
        }
        // tick 到 now：情绪喂给生活（情绪驱动事件色彩与社交意愿），新事件再回写情绪（生活牵动情绪）
        const b = mst(agentId);
        const r = tickLife(st, now, Math.random, b.affect ? { valence: b.affect.valence } : undefined);
        if (r.newEvents.length > 0) {
            // 睡眠↔情绪联动：入睡时情绪/心境生理性平复，睡醒时恢复清醒（跨夜补算含两个边界，按时间顺序依次生效）
            for (const ev of r.newEvents) {
                if (ev.kind === 'sleep') {
                    if (ev.text.includes('上床'))
                        settleForSleep(b, agentId, ev.ts);
                    else if (ev.text.includes('起床'))
                        wakeUpAffect(b, agentId, ev.ts);
                }
                else if (Math.abs(ev.valence) >= 0.2) {
                    applyLifeAffect(b, agentId, ev.valence, ev.ts); // 有色彩的生活事件（被夸/赶需求/约会）自然牵动情绪
                }
            }
            lifeStore.set(agentId, r.state);
            persistLife();
            return r.state;
        }
        return st;
    };
    // ---- 存储文件夹镜像：配置了目录的数据以 JSON 写穿到对应文件夹（宿主默认存储仍同步保留） ----
    const writeJsonTo = (dir, file, data) => {
        try {
            if (!dir)
                return;
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, file), JSON.stringify(data, null, 2), 'utf8');
        }
        catch (e) {
            console.log(`[self] mirror ${file} failed:`, e?.message);
        }
    };
    const readJsonFrom = (dir, file) => {
        try {
            if (!dir)
                return null;
            return JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
        }
        catch {
            return null;
        }
    };
    // 实体版镜像：emotion.json/feeling.json=宿主；emotion.<agentId>.json/feeling.<agentId>.json=对应 agent
    const mirrorEmotion = (id) => {
        if (!storageCfg.emotionDir)
            return;
        const b = moodStore.get(id);
        if (!b)
            return;
        writeJsonTo(storageCfg.emotionDir, id === HOST_ID ? 'emotion.json' : `emotion.${id}.json`, { affect: b.affect, mood: b.mood, ico: b.ico, meta: b.meta, savedAt: new Date().toISOString() });
    };
    const mirrorFeeling = (id) => {
        if (!storageCfg.feelingDir)
            return;
        const b = moodStore.get(id);
        if (!b)
            return;
        writeJsonTo(storageCfg.feelingDir, id === HOST_ID ? 'feeling.json' : `feeling.${id}.json`, { selfModel: b.selfModel, savedAt: new Date().toISOString() });
    };
    const mirrorMemory = (snapshot = null) => {
        if (!storageCfg.memoryDir)
            return;
        const snap = snapshot ?? Object.fromEntries(chatHists);
        const result = writeMemoryMirror(storageCfg.memoryDir, { agents: chatAgents, histories: snap, savedAt: new Date().toISOString() });
        if (!result.ok) console.log('[self] memory mirror failed: ' + result.code);
        return result;
    };
    const pushLog = (b, id, row) => {
        b.logs.push(row);
        while (b.logs.length > maxLog)
            b.logs.shift();
        persistLogs(b, id);
    };
    /** 中性初始状态（self_reset 与冷启动共用） */
    const neutralAffect = (now) => ({
        labels: ['平静'], valence: 0, arousal: 0.2, dominance: 0.5, intensity: 0.05,
        confidence: 1, mixed: false, actionTendency: '自然', source: 'rule', updatedAt: now,
    });
    /**
     * 感知→仲裁→心境→调节 全链路（三条来源共用：rule 词典 / llm 复核 / model 自报）。
     * rule/llm 事件情绪与旧状态（衰减后）0.5/0.5 平滑融合，避免单条消息剧烈跳变；
     * fuse=false（self_feel 模型自报）不融合——自报即最终仲裁，强信号不被稀释。
     * 调节策略基于融合后的最终状态判定。
     * b/id=目标实体桶（宿主或某个陪聊 agent），状态读写与落盘均限定在该实体内。
     */
    const runPipeline = (b, id, trigger, source, candidates, dominance, now = Date.now(), note, mixedHint = false, fuse = true) => {
        b.ico = decayIco(b.ico, now);
        const ap = { threat: 0, reward: 0, control: clamp01(dominance), certainty: 0.5, agency: 'situation' };
        const next = arbitrate(candidates, ap, now, { mixedHint });
        const prev = fuse && b.affect ? decayAffect(b.affect, decayPerHour, now) : null;
        const k = 0.5;
        const final = prev
            ? {
                ...next,
                valence: round2(clampM1(prev.valence * (1 - k) + next.valence * k)),
                arousal: round2(clamp01(prev.arousal * (1 - k) + next.arousal * k)),
                intensity: round2(clamp01(prev.intensity * (1 - k) + next.intensity * k)),
                updatedAt: now,
            }
            : { ...next, updatedAt: now };
        const plan = regulate(final, b.ico);
        final.regulation = plan.strategy;
        final.actionTendency = plan.actionTendency;
        b.affect = final;
        b.mood = evolveMood(b.mood, final, now);
        // 元情绪：观察到自身状态的二阶反应（有变化才落 meta_log）
        const nextMeta = metaEvaluate(final, b.ico, now);
        if (!b.meta || b.meta.label !== nextMeta.label) {
            b.meta = nextMeta;
            b.metaLog.push(nextMeta);
            while (b.metaLog.length > 100)
                b.metaLog.shift();
            persistMeta(b, id);
            persistMetaLog(b, id);
        }
        else {
            b.meta = nextMeta;
            persistMeta(b, id);
        }
        persistAffect(b, id);
        persistMood(b, id);
        persistIco(b, id);
        pushLog(b, id, {
            id: newId(now), at: now, source, trigger: trigger.slice(0, 50),
            candidates: candidates.map(formatCandidate),
            winner: `${final.labels.join('/')}${final.mixed ? '(混合)' : ''} v=${final.valence.toFixed(2)} 倾向=${final.actionTendency}`,
            interoception: `挫败${b.ico.frustration.toFixed(2)} 谨慎${b.ico.caution.toFixed(2)}`,
            regulation: plan.strategy, note,
        });
        return final;
    };
    // ---- 动机模块（第二批）：触发源积累 → prompt 段呈现 → 用户回复视为送达 ----
    const deliveredToday = (b, now) => b.motives.filter((m) => m.deliveredAt && dayKeyOf(m.deliveredAt) === dayKeyOf(now)).length;
    /** 同类未送达动机去重 + 有界 FIFO（20）。动机仅宿主链路触发（闲置/受阻），写入宿主桶 */
    const addMotive = (kind, text, now) => {
        const b = mst(HOST_ID);
        if (b.motives.some((m) => m.kind === kind && !m.deliveredAt && now < m.expireAt))
            return;
        b.motives.push(newMotive(kind, text, now));
        while (b.motives.length > 20)
            b.motives.shift();
        persistMotives(b, HOST_ID);
        console.log(`[self] motive +${kind}: ${text.slice(0, 40)}`);
    };
    /** 用户来消息：清过期 + 把上一轮遗留的未送达动机标记送达（对话已开启，动机完成使命） */
    const consumeMotives = (now, beforeTs) => {
        const b = mst(HOST_ID);
        let dirty = false;
        b.motives = b.motives.filter((m) => {
            if (now >= m.expireAt && !m.deliveredAt) {
                dirty = true;
                return false;
            } // 过期未送达直接清
            return true;
        });
        for (const m of b.motives) {
            if (!m.deliveredAt && m.createdAt <= beforeTs) {
                m.deliveredAt = now;
                dirty = true;
            }
        }
        if (dirty)
            persistMotives(b, HOST_ID);
    };
    /** 定时器入口（每小时）：闲置超阈值生成问候动机（免扰时段/每日上限/去重均把关） */
    const checkIdle = (now) => {
        if (!proactive)
            return;
        if (inQuietHours(now, quietHours))
            return;
        if (deliveredToday(mst(HOST_ID), now) >= dailyCap)
            return;
        if (!lastUserMessageAt || now - lastUserMessageAt < idleHours * 3_600_000)
            return;
        const hours = Math.round((now - lastUserMessageAt) / 3_600_000);
        addMotive('care', `距用户上次对话约 ${hours} 小时，想问候一下近况`, now);
    };
    // ---- ②' LLM 复核：强信号/反讽触发，每 N 轮最多 1 次；M2 剥 <think> 后解析多标签 JSON ----
    let turnCount = 0;
    let rechecking = false;
    const RECHECK_SYSTEM = '你是情绪分析器。对用户消息输出情绪 JSON：{"valence":数值-1~1,"arousal":数值0~1,'
        + '"labels":["中文词1","可选词2"],"mixed":true或false}。labels 1~2 个两字情绪词'
        + '（矛盾情绪时给 2 个并 mixed=true）。注意反讽/阴阳怪气：表面褒义词实际负面。只输出一行 JSON。';
    const recheck = (text, ap) => {
        if (rechecking || turnCount % recheckEvery !== 1)
            return;
        rechecking = true;
        void (async () => {
            try {
                let out = '';
                const stream = ctx.llm.stream({
                    ...resolveModel(),
                    system: RECHECK_SYSTEM,
                    messages: [{ role: 'user', content: [{ type: 'text', text: `消息：${text}` }] }],
                    maxTokens: 512,
                });
                for await (const chunk of stream) {
                    if (chunk?.type === 'text-delta')
                        out += chunk.text;
                }
                const json = out.replace(/<think>[\s\S]*?<\/think>/g, '').match(/\{[\s\S]*\}/)?.[0];
                const parsed = json
                    ? JSON.parse(json)
                    : null;
                if (parsed && typeof parsed.valence === 'number') {
                    const now = Date.now();
                    const labels = (Array.isArray(parsed.labels) ? parsed.labels : [])
                        .map(String).map((s) => s.slice(0, 4)).filter(Boolean).slice(0, 2);
                    const valence = clampM1(Number(parsed.valence));
                    const arousal = clamp01(Number(parsed.arousal ?? Math.abs(valence)));
                    const intensity = clamp01(Math.max(Math.abs(valence), arousal * 0.8));
                    const cands = (labels.length ? labels : ['平静']).map((label, i) => ({
                        label,
                        valence: i === 0 ? valence : clampM1(valence * 0.5),
                        arousal,
                        intensity: i === 0 ? intensity : intensity * 0.6,
                    }));
                    const st = runPipeline(mst(HOST_ID), HOST_ID, text, 'llm', cands, ap.control, now, 'LLM 复核', parsed.mixed === true);
                    console.log(`[self] recheck -> ${st.labels.join('/')} v=${st.valence.toFixed(2)} (llm)`);
                }
                else {
                    console.log('[self] recheck unparsable:', out.slice(-80));
                }
            }
            catch (e) {
                console.log('[self] recheck failed:', e?.message);
            }
            finally {
                rechecking = false;
            }
        })();
    };
    // ---- ① 感知链路：user/message → 快评 → 评价 → 候选 → 仲裁 → 心境 → 调节 → 落盘 ----
    ctx.on('session/event', (session, event) => {
        try {
            if (event?.type !== 'user/message')
                return;
            const msg = event.data || {};
            if (msg.source?.kind !== 'user')
                return;
            const text = (msg.content || []).filter((c) => c?.type === 'text').map((c) => c.text).join(' ');
            if (!text || text.startsWith('<') || text.startsWith('Current '))
                return;
            const now = Date.now();
            // 动机消费：本条消息之前积累的未送达动机视为已送达（对话已开启）；过期动机清理
            const hb = mst(HOST_ID);
            consumeMotives(now, now);
            const idleGapMs = lastUserMessageAt > 0 ? now - lastUserMessageAt : 0;
            const idleGap = idleGapMs >= idleHours * 3_600_000;
            lastUserMessageAt = now;
            hb.ico = decayIco(hb.ico, now);
            const score = ruleScore(text);
            const ap = appraise(score, hb.ico);
            const cands = generateCandidates(ap, hb.ico, hb.mood);
            const st = runPipeline(hb, HOST_ID, text, 'rule', cands, ap.control, now);
            turnCount += 1;
            // 闲置后回归 → 生成本轮即刻渲染的接续动机（prompt 段函数式，本轮 LLM 调用即读到）
            if (proactive && idleGap && canDeliver(newMotive('followup', '', now), { quietHours, dailyCap, deliveredToday: deliveredToday(hb, now) }, now)) {
                const hours = Math.max(1, Math.round(idleGapMs / 3_600_000));
                addMotive('followup', `用户隔了约 ${hours} 小时回来，想先问候并接续上次话题`, now);
            }
            console.log(`[self] perceive -> ${st.labels.join('/')} v=${st.valence.toFixed(2)} mixed=${st.mixed} reg=${st.regulation}`);
            if (score.irony || score.strong)
                recheck(text, ap);
        }
        catch (e) {
            console.log('[self] perceive skipped:', e?.message);
        }
    });
    // ---- ③ 内感受钩子 + ⑥ 守卫：统计工具调用/受阻；强负面+风险工具 → ask（fail-closed）----
    // 仅作用于宿主实体（主会话工具执行），陪聊 agent 的桶不受宿主工具调用影响
    const RISKY = /write|delete|remove|exec|run|shell|command|install|uninstall|restart|reboot|pc_/i;
    ctx.on('tools/pre-execute', async (exec, next) => {
        const b = mst(HOST_ID);
        b.ico = updateIco(b.ico, 'tool-call');
        const cur = b.affect ? decayAffect(b.affect, decayPerHour) : null;
        if (guardOn && cur && RISKY.test(String(exec?.tool || '')) && cur.valence < -0.5 && cur.intensity > 0.7) {
            b.ico = updateIco(b.ico, 'guard-block');
            b.guardStreak += 1;
            persistIco(b, HOST_ID);
            if (b.guardStreak >= 2) {
                addMotive('reflect', '刚才连续任务受阻，想如实与用户同步情况并商量对策', Date.now());
                b.guardStreak = 0;
            }
            return { kind: 'ask', reason: `[self] 当前情绪 ${cur.labels.join('/')}（v=${cur.valence.toFixed(2)}），建议人工确认该操作` };
        }
        return next();
    });
    // 动机定时器（每小时检查闲置）+ 日记推进（每天一篇：晚间写今天/次日补昨天；unref 防止挂住宿主退出）
    try {
        const timer = setInterval(() => { try {
            const now = Date.now();
            checkIdle(now);
            diarySweep(now);
            activeSweep(now);
        }
        catch { /* noop */ } }, 3_600_000);
        timer.unref?.();
        // 启动 30 秒后先推一轮（补昨天漏写的日记）
        const boot = setTimeout(() => { try {
            diarySweep(Date.now());
            activeSweep(Date.now());
        }
        catch { /* noop */ } }, 30_000);
        boot.unref?.();
    }
    catch { /* Fake 宿主无 setInterval 时忽略 */ }
    // ---- ④ 表达：总 prompt 段（统一编排 + 预算截断；rc.2 无 getSectionOrder → 数字回退 50）----
    // 主会话 prompt 注入宿主桶状态；陪聊 agent 的状态在 buildChatSystemPrompt 里按 agent 注入
    const sectionText = () => {
        const now = Date.now();
        const b = mst(HOST_ID);
        const icoNow = decayIco(b.ico, now);
        const cur = b.affect ? decayAffect(b.affect, decayPerHour, now) : null;
        const plan = cur ? regulate(cur, icoNow) : null;
        // 动机：只注入"可送达"的（免扰时段/每日上限/过期/已送达全部过滤），最多 2 条防刷屏
        const pending = proactive
            ? b.motives
                .filter((m) => canDeliver(m, { quietHours, dailyCap, deliveredToday: deliveredToday(b, now) }, now))
                .slice(0, 2)
            : [];
        return renderPrompt({ affect: cur, mood: b.mood, ico: icoNow, regulation: plan, meta: b.meta, motives: pending, selfModel: b.selfModel }, budget);
    };
    try {
        ctx.effect(() => ctx.systemPrompt.section({
            name: 'SELF_STATE',
            order: ctx.systemPrompt.getSectionOrder('AGENT_PERSONA'),
            text: sectionText,
        }), 'self.section()');
    }
    catch {
        try {
            ctx.systemPrompt.section({ name: 'SELF_STATE', order: 50, text: sectionText });
            console.log('[self] section order fallback=50');
        }
        catch (e) {
            console.log('[self] prompt section skipped:', e?.message);
        }
    }
    /** 内部状态快照（self_state 工具与侧边栏 /self/api/state 共用同一形状）。
     *  entityId 缺省=宿主；传 agentId 时返回该陪聊 agent 的独立状态（v0.10.0 实体化） */
    const stateSnapshot = (now, entityId = HOST_ID) => {
        const b = mst(entityId);
        const cur = b.affect ? decayAffect(b.affect, decayPerHour, now) : null;
        const icoNow = decayIco(b.ico, now);
        const plan = cur ? regulate(cur, icoNow) : null;
        return {
            entity: entityId,
            affect: cur ? {
                labels: cur.labels, valence: cur.valence, arousal: cur.arousal, dominance: cur.dominance,
                intensity: cur.intensity, mixed: cur.mixed, confidence: cur.confidence,
                actionTendency: plan?.actionTendency ?? cur.actionTendency,
            } : null,
            mood: b.mood ? { valence: b.mood.valence, arousal: b.mood.arousal, dayKey: b.mood.dayKey } : null,
            interoception: {
                frustration: icoNow.frustration, caution: icoNow.caution,
                toolCalls: b.ico.toolCalls, guardRejects: b.ico.guardRejects,
            },
            regulation: plan?.strategy ?? null,
            metaEmotion: b.meta ? { label: b.meta.label, valence: b.meta.valence, note: b.meta.note } : null,
            motives: proactive
                ? b.motives
                    .filter((m) => canDeliver(m, { quietHours, dailyCap, deliveredToday: deliveredToday(b, now) }, now))
                    .map((m) => ({ id: m.id, kind: m.kind, text: m.text }))
                : [],
            selfModel: {
                identity: b.selfModel.identity, relations: b.selfModel.relations, growth: b.selfModel.growth,
            },
            proactive: { enabled: proactive, quietHours, dailyCap, deliveredToday: deliveredToday(b, now) },
            honestyNote: '模拟情绪状态，非真实主观感受',
        };
    };
    /**
     * 一轮陪聊回复核心（页面 chat-send 与微信回调共用）：
     * 存 user 消息 → 情绪链路 → LLM 流式（emit 存在时透传 NDJSON 事件）→ 剥 think → 存 assistant。
     * 历史按 histKey 存取（页面=agentId；微信='wx:'+openid，独立键不污染本地记录）。
     * mirror 存在时（微信回合），user/assistant 消息同步镜像一份到 agentId 键页面历史
     * （原文不带前缀），客户端聊天框可见、上下文连贯；wx 键内保持原文。
     * 调用方负责 agent 校验与 chatBusy 防抖。
     */
    const runChatTurn = async (agentId, text, emit, histKey = agentId, mirror, replyContext = '', soulUserId = null, turnGuard = null, turnReceipts = [], inputRecorded = false, timing = null, voiceRequested = undefined, imageCapabilities = null, runtimeContext = null) => {
        timing ??= createTurnTiming();
        const budget = timing.budget;
        const endReplyProcessing = budget.enter('reply');
        try {
        const agent = chatAgents.find((a) => a.id === agentId);
        const now = Date.now();
        const userInput = String(text).split(/\n【本条/u)[0];
        const qqStickerDenied = /(?:不要|别|不用|不想|取消|停止|不再).{0,8}(?:发|来|用|表情)|(?:表情包|表情图).{0,6}(?:不要|别发|不用|不想)/u.test(userInput);
        const qqStickerIntent = !histKey.startsWith('qq:') || (!qqStickerDenied && /(?:发|来|给我|用|挑|找).{0,8}(?:表情包|表情图|表情)|(?:表情包|表情图).{0,8}(?:发|来|给我|用)/u.test(userInput));
        const hist = chatHists.get(histKey) ?? [];
        const readRuntimeState = (snapshotOnly = false) => {
            if (!runtimeContext?.scope) return snapshotOnly ? null : '';
            const scope = runtimeContext.scope;
            const safely = read => { try { return read(); } catch { return undefined; } };
            const profile = readPersonalVoiceProfile(scope, personalVoices.profile);
            const runtime = safely(() => voiceRuntimeStatus({ profile }));
            const voiceContext = voiceCapabilityContext(histKey, text, { profile,
                settings: runtime?.settings ?? safely(() => readVoiceChatSettings()) ?? { enabled: false },
                requested: voiceRequested, engineReady: runtime?.speech?.engineFiles?.ready === true,
                identityVerified: runtime?.speech?.identityVerified === true,
                recognitionAvailable: runtime?.recognition?.available === true });
            const evidence = runtimeEvidenceFromHistory({ scope,
                history: chatHists.get(histKey) ?? [], turnPlan: runtimeContext.plan, turnReceipts,
                voiceProfile: profile,
                replyMode: safely(() => voiceReplyModes.get(scope)),
                activeImage: qqImageJobs.get(String(soulUserId)),
                capabilities: {
                    text: { available: safely(() => qqState(scope.accountId).phase) === 'connected' ? true : undefined, verification: 'runtime-check' },
                    voice: { available: runtime?.speech?.canAttempt, verification: 'files-only' },
                    recognition: { available: runtime?.recognition?.available, verification: 'files-only' },
                    image: { available: safely(() => imageEngineStatus().available), verification: 'files-only' },
                    web: { available: false, verification: 'runtime-check' },
                },
            });
            return snapshotOnly ? buildRuntimeContext(evidence) : voiceContext + '\n' + formatRuntimeContext(evidence);
        };
        if (!inputRecorded) {
            hist.push({ role: 'user', content: text, ts: now });
            chatHists.set(histKey, hist);
            persistChatHist(histKey);
        }
        if (turnGuard && !turnGuard.isCurrent()) {
            if (soulUserId) qqSoul.prepare(String(soulUserId), hist, agent.persona ?? '');
            return { reply: '', stickers: [], superseded: true };
        }
        const responseInput = replyInputText(text, hist, { inputRecorded });
        if (mirror) {
            const m = chatHists.get(mirror.key) ?? [];
            m.push({ role: 'user', content: text, ts: now }); // v0.10.9：镜像不再加〔微信〕前缀，页面/IM 消息统一展示
            chatHists.set(mirror.key, trimHistory(m));
            persistChatHist(mirror.key);
        }
        // 模拟人生：推进到当前 + 近况注入（生活事件让回复带"正在过的生活"色彩）
        const life = lifeFor(agent.id, agent, now);
        // [nimuq] 不注入模拟生活近况：模型会照着念“我在吃饭/在刷视频”，一句就露馅
        const lifeLines = [];
        // 睡眠门控（v0.10.13b）：睡着时像真人一样不回消息——不跑情绪感知、不调 LLM、不存 assistant 消息；
        // 用户消息已存档，醒来后能看到并接着聊；页面侧发 asleep 事件，前端只在状态行提示「睡着了」
        if (false && isAsleep(life, now)) { // [nimuq] 睡眠门控已关闭：任何时间都回复
            console.log(`[self] chat asleep, no reply: ${agent.name} <- "${text.slice(0, 30)}"`);
            if (emit)
                emit({ asleep: true, done: true, reply: '', stickers: [] });
            return { reply: '', labels: ['困倦'], valence: 0, mixed: false, stickers: [], asleep: true };
        }
        // 情绪联动：与陪聊 agent 的对话走该 agent 自己的感知链路（每个 agent 独立情绪桶，
        // 互不污染；主会话宿主桶与闲置计时不受面板聊天影响）
        const ab = mst(agentId);
        const score = ruleScore(text);
        const icoNow = decayIco(ab.ico, now);
        const ap = appraise(score, icoNow);
        const cands = generateCandidates(ap, icoNow, ab.mood);
        const st = runPipeline(ab, agentId, text, 'rule', cands, ap.control, now);
        if (emit)
            emit({ meta: { agent: { id: agent.id, name: agent.name }, affect: { labels: st.labels, valence: st.valence } } });
        let acc = ''; // 原始累积（含 <think> 推理块与 [[sticker:…]] 表情包标记）
        const qzoneFacts = soulUserId ? qzoneFactsForUser(soulUserId) : { context: '', publicationConfirmed: false };
        const getImageState = () => soulUserId ? resolveImageReplyState({ history: hist, receipts: turnReceipts,
            latestDelivery: lastImageDelivery(soulUserId), activeJob: qqImageJobs.get(String(soulUserId)) }) : null;
        const imageState = getImageState();
        let galleryFacts = soulUserId ? await budget.run('gallery', () => readGalleryFacts(), { capMs: 1500, signal: turnGuard?.signal }).catch(() => null) : null;
        let repair = null;
        let safeText = ''; // 已确定安全、已下发的可见正文（去掉标记与推理块后）
        // 流式下发：先剥 think，再扣掉「可能是表情包标记起始」的尾巴，只把确定安全的增量发出去
        // （避免把半截 [[sticker:开… 当正文发给用户）
        const emitVisible = (force = false) => {
            if (soulUserId) return; // Private QQ waits for the reviewed final response.
            const { text } = extractVisible(stripThink(acc), force);
            if (text.length > safeText.length) {
                const delta = text.slice(safeText.length);
                safeText = text;
                if (emit)
                    emit({ delta });
            }
        };
        let endContext;
        let modelFailureNotice = '';
        try {
            const chunkTypes = {};
            endContext = budget.enter('context');
            let streamFinish = null;
            const rm = resolveModel();
            const dialogue = buildDialogueContext(hist, now, 60, soulUserId ? REPLY_POLICY : null);
            const preparedSoul = soulUserId ? qqSoul.prepare(String(soulUserId), hist, agent.persona ?? '') : null;
            const soul = preparedSoul?.uid === String(soulUserId) ? preparedSoul : null;
            const promptAgent = histKey.startsWith('qq:')
                ? isolatedQqPromptAgent(agent, soul, soulUserId ? String(soulUserId) : null, qqSoul.publicPersona?.() ?? '', responseInput)
                : soul ? { ...agent, persona: soul.persona } : agent;
            const flow = conversationFlow(responseInput, hist);
            const systemPrefix = buildChatSystemPrompt(promptAgent, stateSnapshot(now, agentId), lifeLines, stickerOn() && qqStickerIntent ? stickerCats() : [])
                + '\n回复长度随内容：简单的话很短一句就够；普通闲聊在一段里用正常标点说完，不在句子中间硬换行。只有确实需要的独立段落、列表、步骤和代码才换行，不固定凑两句，也不为分段扩写。'
                + (histKey.startsWith('qq:') ? '\nQQ日常聊天通常一小段，简短的问题直接接住，不每句都问问题。对方要解释、步骤，或同意你刚提出的讲解、举例、创作，就把具体内容说清楚，不机械压成45字；普通闲聊才优先简短。不要重复已知背景，不为显得亲近而每句叫昵称、夸奖或撒娇。' : '')
                + (histKey.startsWith('qq:') ? '\n语气像熟悉的人自然聊天：根据当下内容选少量口语词、语气词或表情，不设固定口头禅、称呼和emoji配额；别为了显得活泼而连发感叹、叠词或拆成多条。标点和换行按可读性自然使用。可以有明确偏好和轻微玩笑，但不假装有现实生活、身体感受或未发生的经历。' : '')
                + (histKey.startsWith('qq:') ? '\n简单确认、短感叹可以短短接住；不必每句都追问、总结、安慰或主动换话题。关心只在语境合适时顺带表达一次，尊重对方不继续说。结束时自然停下，不必套用告别语。' : '')
                + (histKey.startsWith('qq:') && !runtimeContext?.scope ? voiceCapabilityContext(histKey, text, { requested: voiceRequested }) : '')
                + (shortSocialTurn(responseInput) && !flow.allowExpand ? '\n这轮是简短问候、确认或感叹，一句很短的回应就够；不要机械扩写或转到无关的旧话题。' : '');
            const systemContext = '\n相邻多条用户消息可能是在补充同一个意思，综合所有尚未回应的内容后再回答，不逐条机械应答。对方纠正你的理解时按新解释调整，不编“我故意绕开名字考你”等事后理由，不怪对方把话题带乱。解释、举例、讲讲的请求可以展开；普通闲聊不堆比喻、不表演机灵。'
                + '\n不要把猜测当对方的事实、偏好或真实心理；没有依据时不补一套解释，不为了显得懂而编歌词、经历或功能完成情况。可以表达当前看法；角色设定不代表真实身体感觉。对方短短肯定、纠正或收尾时，允许话题自然停住，不每轮追加问题、不反复改写同一个追问，也不赌气宣布不聊了。'
                + '\n玩笑按玩笑接，不把对方随口编的东西推成真实物品、经历或性格结论。中性的身份确认直接答，不用查户口、盘问之类的反问扎对方。你已经发过的空间正文和配图有实际记录，问起时直接用记录回答；不能实时浏览空间不等于不知道自己发了什么，不让对方再抄一遍来证明。'
                + (soulUserId && !/本轮图片/u.test(replyContext) ? '\n图片由当前 QQ 消息中的明确请求触发；普通聊天不主动发图库图或发起绘图，也不因对方发图就照着回图。' : '')
                + '\n对方说回复慢时，不编造刚在翻照片、出门或忙别的等原因；按实际情况简短接话。很短的随口回复不必以句号收尾，保留表达语气所需的问号或感叹号。'
                + (soulUserId && imageEngineStatus().available && !/本轮图片/u.test(replyContext) ? '\n只有当前用户明确要求生成图片时才安排绘图；普通闲聊不绘图。没有成功回执前不说图片已生成或发出。' : '')
                + (soul?.memoryNote ? '\n' + soul.memoryNote : '')
                + (soulUserId ? '\n' + conversationGuidance(soulUserId, text, undefined, { history: hist, inputRecorded }) : '')
                + (replyContext ? '\n【本轮真实功能状态】\n' + replyContext : '');
            const systemFacts = (state, facts, deliveries) => (soulUserId ? '\n' + deliveries : '')
                + (qzoneFacts.context ? '\n' + qzoneFacts.context : '')
                + (state ? '\n' + imageReplyStateContext(state) : '')
                + (facts ? '\n' + galleryFactsContext(facts) : '');
            const baseSystem = systemPrefix + (flow.note ? '\n【这轮聊天走向】\n' + flow.note : '') + systemContext
                + systemFacts(imageState, galleryFacts, soulUserId ? imageDeliveryContext(soulUserId) : '');
            const readMediaPendingNote = () => soulUserId && qqMediaJobs.pending('qq:' + soulUserId)
                ? '\n你已安排的一张图片仍在后台生成或发送，文字聊天可以继续。尚无这张图的完成回执，不说已经发出，不重复安排同一张图；当前对方说别的话就直接接话，不让对方只能等图。' : '';
            const mediaPendingNote = readMediaPendingNote();
            endContext();
            repair = async (request) => {
                return budget.run('repair', async repairSignal => {
                let replacement = '';
                const repairDialogue = buildDialogueContext(hist, Date.now(), 60, soulUserId ? REPLY_POLICY : null);
                const repairSystem = systemPrefix + systemContext
                    + systemFacts(getImageState(), galleryFacts, soulUserId ? imageDeliveryContext(soulUserId) : '')
                    + readMediaPendingNote() + (repairDialogue.note ? '\n' + repairDialogue.note : '') + readRuntimeState();
                const retried = boundedStream((signal) => ctx.llm.stream({ ...rm, system: repairSystem,
                    messages: [{ role: 'user', content: [{ type: 'text', text: request }] }], maxTokens: 2048,
                    signal }), Math.min(20000, budget.remainingMs()), repairSignal);
                for await (const chunk of retried) {
                    repairSignal.throwIfAborted();
                    if (chunk?.type === 'finish' && (chunk.reason?.failure || ['max-tokens', 'error', 'aborted', 'tool-calls'].includes(chunk.reason?.kind))) {
                        throw Object.assign(new Error('Incomplete repair output'), { diagnosticCode: 'model-incomplete' });
                    }
                    if (chunk?.type === 'text-delta' && chunk.text) replacement += chunk.text;
                }
                return stripThink(replacement).trim();
                }, { capMs: 20000, signal: turnGuard?.signal }).catch(error => { timing.failure?.('repair', error); throw error; });
            };
            await budget.run('generation', async generationSignal => {
            const stream = boundedStream((signal) => ctx.llm.stream({
                ...rm,
                system: baseSystem + mediaPendingNote
                    + (dialogue.note ? '\n' + dialogue.note : '') + readRuntimeState(),
                // 历史 assistant 消息必须带 source 溯源字段：宿主 LlmRuntime.forAdapter 会读
                // message.source.replayState，缺 source 直接 TypeError 并被门面吞成空流（v0.9.6 空回复根因）
                messages: dialogue.messages.map((m) => ({
                    role: m.role,
                    content: [{ type: 'text', text: m.content }],
                    ...(m.role === 'assistant' ? { source: { kind: 'model', provider: rm.provider, model: rm.model } } : {}),
                })),
                maxTokens: 2048, // MiniMax-M3 等思考模型推理 token 计入上限，512 会被推理烧光导致正文为空
                signal,
            }), budget.remainingMs(), generationSignal);
            for await (const chunk of stream) {
                generationSignal.throwIfAborted();
                const t = String(chunk?.type ?? '?');
                chunkTypes[t] = (chunkTypes[t] ?? 0) + 1;
                if (chunk?.type === 'finish') streamFinish = chunk.reason ?? null;
                if (chunk?.type === 'text-delta' && chunk.text) {
                    acc += chunk.text;
                    emitVisible();
                }
            }
            }, { signal: turnGuard?.signal });
            const incomplete = ['max-tokens', 'error', 'aborted', 'tool-calls'].includes(streamFinish?.kind);
            if ((streamFinish?.failure || incomplete) && histKey.startsWith('qq:')) acc = '';
            if (!acc) {
                const failure = streamFinish?.failure;
                const outcome = streamFinish ? {
                    kind: streamFinish.kind ?? null,
                    code: failure?.code ?? null,
                    status: failure?.status ?? null,
                    requestId: failure?.requestId ?? null,
                } : null;
                const diagnosed = timing.failure?.('generation', failure ?? (incomplete ? { diagnosticCode: 'model-incomplete' } : { code: 'model-empty' }));
                modelFailureNotice = diagnosed?.userText ?? '';
                console.log('[self] chat llm empty outcome: ' + (diagnosed?.code ?? 'model-empty'));
            }
            timing.modelResult?.(acc.trim() ? 'received' : 'empty');
        }
        catch (e) {
            timing.modelResult?.(turnGuard?.signal?.aborted ? 'cancelled' : e?.name === 'TimeoutError' ? 'timeout' : 'failed');
            const diagnosed = timing.failure?.('generation', turnGuard?.signal?.aborted ? { name: 'AbortError' } : e);
            modelFailureNotice = diagnosed?.userText ?? '';
            endContext?.('failed');
            if (e?.name === 'TimeoutError' || histKey.startsWith('qq:')) acc = ''; // Never deliver a failed partial QQ stream.
            const msg = modelFailureNotice || '这次回复没有完成。';
            console.log('[self] chat llm error: ' + (diagnosed?.code ?? 'model-unavailable'));
            if (emit)
                emit({ error: msg });
        }
        if (turnGuard && !turnGuard.isCurrent()) return { reply: '', stickers: [], superseded: true };
        if (modelFailureNotice && !acc.trim()) acc = modelFailureNotice;
        // Portrait/draw markers from ordinary chat are stripped and never dispatched.
        // Explicit QQ image requests use the dedicated, receipt-bearing selfie path.
        const mediaOptions = { allowMedia: !!soulUserId && !qqMediaJobs.pending('qq:' + soulUserId) && !/本轮图片/u.test(replyContext) && !mediaIntent(text).denied, allowDraw: false, allowPortrait: false };
        const initialMedia = extractReplyMedia(acc, mediaOptions);
        let portraitChosen = initialMedia.portraitChosen;
        let drawPrompt = initialMedia.drawPrompt;
        acc = initialMedia.text;
        const visibleDraft = extractVisible(stripThink(acc), true);
        const shouldReviewQqReply = !modelFailureNotice && !!repair && (!!soulUserId || histKey.startsWith('qq:group:'));
        if (shouldReviewQqReply && (visibleDraft.text.trim() || (!visibleDraft.tokens.length && !portraitChosen && !drawPrompt))) {
            if (galleryFacts && budget.remainingMs() > 0) galleryFacts = await budget.run('gallery', () => readGalleryFacts(), { capMs: 1500, signal: turnGuard?.signal }).catch(() => galleryFacts);
            const preview = visibleDraft.text;
            const endReview = budget.enter('review');
            const reviewed = await finalizeReply(preview, {
                user: responseInput, rawInput: text, history: hist, deliveryConfirmed: imageState?.state === 'sent', imageState, getImageState, galleryFacts,
                publicationConfirmed: qzoneFacts.publicationConfirmed, replyContext,
                publications: qzoneFacts.publications ?? [], imageCapabilities, getRuntimeState: () => readRuntimeState(true),
            }, repair).finally(endReview);
            try { timing.reviewResult?.({ revised: reviewed.revised, reasons: reviewed.reasons,
                initialChars: [...preview].length, finalChars: [...reviewed.text].length }); } catch {}
            if (reviewed.revised) {
                acc = reviewed.text;
                console.log(`[self] qq reply revised uid=${soulUserId} reasons=${reviewed.reasons.join(',')}`);
            }
        }
        // A rewrite can introduce a new media choice. Parse it before bubbles,
        // voice and history; never send or commit the internal drawing prompt.
        const finalMedia = extractReplyMedia(acc, mediaOptions);
        acc = finalMedia.text;
        drawPrompt = drawPrompt || finalMedia.drawPrompt;
        portraitChosen = !drawPrompt && (portraitChosen || finalMedia.portraitChosen);
        if (turnGuard && !turnGuard.isCurrent()) return { reply: '', stickers: [], superseded: true };
        emitVisible(true); // 收尾：补齐尾部增量，保证页面/IM 文本完整
        const visibleReply = extractVisible(stripThink(acc), true);
        const replyDirty = visibleReply.text;
        const tokens = qqStickerIntent ? visibleReply.tokens : [];
        const reply = histKey.startsWith('qq:') ? naturalizeQqPunctuation(cleanServiceNotices(replyDirty)) : replyDirty.trim();
        if (!reply && !acc)
            console.log('[self] chat llm empty: stream produced no text-delta');
        // 表情包：标记去重后最多解析 2 张（本地图库挑选，库里没有该分类就不发）；失败静默跳过
        const cats = [];
        const seenCat = new Set();
        for (const t of tokens) {
            const c = t.trim();
            if (c && !seenCat.has(c)) {
                seenCat.add(c);
                cats.push(c);
            }
        }
        const stickers = [];
        if (cats.length && stickerOn()) {
            const settled = await budget.run('stickers', () => Promise.allSettled(cats.slice(0, 2).map((c) => resolveSticker(agentId, c))), { capMs: 5000, signal: turnGuard?.signal }).catch(() => []);
            for (const r of settled)
                if (r.status === 'fulfilled' && r.value)
                    stickers.push(r.value);
        }
        if (turnGuard && !turnGuard.isCurrent()) return { reply: '', stickers: [], superseded: true };
        let committed = false;
        let committedRecord = null;
        const commitReply = (confirmedText = reply, deliveryReceipt = null) => {
        const deliveredReply = typeof confirmedText === 'string' ? confirmedText : reply;
        const addedReceipts = Array.isArray(deliveryReceipt) ? deliveryReceipt : deliveryReceipt ? [deliveryReceipt] : [];
        if (committed) {
            if (committedRecord && addedReceipts.length) {
                committedRecord.deliveryReceipts = [...(committedRecord.deliveryReceipts ?? []), ...addedReceipts];
                chatHists.set(histKey, trimHistory(hist));
                persistChatHist(histKey);
                if (mirror) {
                    const mirrored = chatHists.get(mirror.key) ?? [];
                    const target = [...mirrored].reverse().find((item) => item.role === 'assistant' && item.ts === committedRecord.ts);
                    if (target) target.deliveryReceipts = [...(target.deliveryReceipts ?? []), ...addedReceipts];
                    chatHists.set(mirror.key, trimHistory(mirrored));
                    persistChatHist(mirror.key);
                }
            }
            return;
        }
        committed = true;
        const receipts = [...turnReceipts, ...addedReceipts];
        if (deliveredReply || stickers.length || receipts.length) {
            const rels = stickers.map((s) => s.rel);
            const ts = Date.now();
            const rec = { role: 'assistant', content: deliveredReply, ts,
                ...(runtimeContext?.scope ? { qqAccountId: runtimeContext.scope.accountId } : {}),
                ...(soulUserId ? { replyPolicy: REPLY_POLICY } : {}), ...(rels.length ? { stickers: rels } : {}), ...(receipts.length ? { deliveryReceipts: receipts } : {}) };
            committedRecord = rec;
            if (soulUserId && deliveredReply) qqSoul.recordReply(String(soulUserId), rec);
            hist.push(rec);
            chatHists.set(histKey, trimHistory(hist));
            persistChatHist(histKey);
            if (mirror) {
                const m = chatHists.get(mirror.key) ?? [];
                m.push({ ...rec });
                chatHists.set(mirror.key, trimHistory(m));
                persistChatHist(mirror.key);
            }
        }
        // 聊天沉淀：从本轮对话捕捉宠物/爱好/约定，生活设定随聊天生长（微信/飞书/QQ 回合同享）
        if (life) {
            const absorbed = absorbChatLife(life, `${text}\n${deliveredReply}`, Date.now());
            if (absorbed.changed) {
                lifeStore.set(agent.id, absorbed.state);
                persistLife();
            }
        }
        if (deliveredReply) maybeAutoDiary(agent, st.labels, st.valence, now);
        };
        if (!turnGuard) commitReply();
        if (emit)
            emit({
                done: true, reply, stickers: stickers.map((s) => s.rel),
                affect: { labels: st.labels, valence: st.valence, mixed: st.mixed },
            });
        console.log(`[self] chat "${agent.name}" <- "${text.slice(0, 30)}" (${st.labels.join('/')} v=${st.valence.toFixed(2)}) reply=${reply.length}ch${stickers.length ? ` sticker=${stickers.length}` : ''}`);
        // 日记：回合成功后异步检查是否该写今天的日记（不阻塞回复）
        return { reply, labels: st.labels, valence: st.valence, mixed: st.mixed, stickers, asleep: false, drawPrompt, portraitChosen, commitReply };
        } finally { endReplyProcessing(); }
    };
    // ---- ⑤' 多平台回调监听：独立 loopback 监听收回调，异步 LLM 后回复。
    // 被动回复 5s 超时扛不住 LLM 延迟 → 先回 200 再异步发；不走宿主 webServer fence。
    function ensureWxServer() {
        // 回调监听为各平台共用（微信回调 / 个人微信桥 / 飞书事件 / QQ OneBot 上报按路径分流）
        const want = (wechatAccounts.some((a) => a.enabled) || feishuAccounts.some((a) => a.enabled) || qqAccounts.some((a) => a.enabled))
            && typeof http?.createServer === 'function';
        if (!want) {
            if (wxServer) {
                try {
                    wxServer.close();
                }
                catch { /* noop */ }
                wxServer = null;
                wxServerPort = 0;
                for (const [id, s] of fsStates) {
                    s.phase = 'off';
                    fsStates.set(id, s);
                }
                console.log('[self] callback listener stopped');
            }
            return;
        }
        if (wxServer && wxServerPort === wxPort)
            return;
        if (wxServer) {
            try {
                wxServer.close();
            }
            catch { /* noop */ }
            wxServer = null;
        }
        try {
            const srv = http.createServer((req, res) => { void wxHandle(req, res); });
            srv.on('error', (e) => console.log('[self] callback listener error:', e?.message));
            srv.listen(wxPort, '127.0.0.1', () => {
                console.log(`[self] callback listening on 127.0.0.1:${wxPort} (wechat/feishu/qq)`);
                for (const acc of feishuAccounts) {
                    if (acc.enabled) {
                        const s = fsState(acc.id);
                        if (s.phase === 'off') {
                            s.phase = 'listening';
                            s.startedAt = Date.now();
                        }
                    }
                }
            });
            wxServer = srv;
            wxServerPort = wxPort;
        }
        catch (e) {
            console.log('[self] callback listener failed:', e?.message);
        }
    }
    /** 回调处理器：GET=接入验证（回显 echostr），POST=收消息（验签 → 立即应答 → 异步回复） */
    const wxHandle = async (req, res) => {
        const done = (status, body) => {
            try {
                if (res.headersSent) {
                    res.destroy();
                    return;
                }
                res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
                res.end(body);
            }
            catch { /* noop */ }
        };
        try {
            const url = req.url ?? '/';
            // 飞书事件订阅回调：/feishu/callback/<accId>（验证握手 + 消息事件）；不带 accId 时按解密结果/单账号回落
            if (url.includes('/feishu/')) {
                if (req.method !== 'POST') {
                    done(200, 'ok');
                    return;
                }
                const raw = await readRawBody(req);
                const m = url.match(/\/feishu\/callback\/([\w-]+)/);
                await feishuHandle(m ? m[1] : '', raw, done);
                return;
            }
            // QQ OneBot HTTP 上报：原始请求体 HMAC 验签并绑定账号，不能以 loopback 替代认证。
            if (url.includes('/qq/')) {
                if (req.method !== 'POST') {
                    done(200, '{}');
                    return;
                }
                const raw = await readRawBody(req);
                done(200, '{}'); // 先应答防 NapCat 重试
                try {
                    const body = JSON.parse(raw || '{}');
                    const m = url.match(/\/qq\/onebot\/([\w-]+)/);
                    void qqHandle(m ? m[1] : '', body, req, raw);
                }
                catch { /* 坏包忽略 */ }
                return;
            }
            const q = new URL(url, 'http://wx.internal').searchParams;
            // 个人微信桥回调：独立鉴权（桥 secret），不走测试号验签
            if (url.includes('/wechat/personal/')) {
                if (req.method !== 'POST') {
                    done(200, 'ok');
                    return;
                }
                const raw = await readRawBody(req);
                let body = {};
                try {
                    body = JSON.parse(raw || '{}');
                }
                catch { /* 坏包忽略 */ }
                // 必须回 JSON：桥 post_json 解析失败会当失败重试 3 次 → 同一条消息重复触发
                done(200, '{"ok":true}');
                if (String(req.headers['x-bridge-secret'] ?? '') !== personalSecret) {
                    console.log('[self] wechat personal: secret mismatch');
                    return;
                }
                handlePersonalCallback(body);
                return;
            }
            // 公众号测试号回调：/wechat/official/<accId> 显式分流；根路径兼容旧配置——
            // 用各 official 账号的 token 逐一验签，哪个通过路由给谁（多账号共用同一回调 URL 也可用）
            let official = null;
            const om = url.match(/\/wechat\/official\/([\w-]+)/);
            if (om)
                official = wechatAccounts.find((a) => a.id === om[1] && a.mode === 'official') ?? null;
            else {
                for (const a of wechatAccounts) {
                    if (a.mode === 'official' && wxVerify(a.token, q.get('timestamp') ?? '', q.get('nonce') ?? '', q.get('signature') ?? '')) {
                        official = a;
                        break;
                    }
                }
            }
            if (!official) {
                const hasOfficial = wechatAccounts.some((a) => a.mode === 'official');
                if (hasOfficial) {
                    done(403, 'signature mismatch');
                    return;
                }
                done(200, 'success');
                return;
            }
            if (req.method === 'GET') {
                done(200, q.get('echostr') ?? 'ok');
                return;
            } // 接入验证：原样回显
            if (req.method !== 'POST') {
                done(405, 'method not allowed');
                return;
            }
            const xml = await readRawBody(req);
            done(200, 'success'); // 立即应答（超时重推由 MsgId 去重兜底）
            const msg = parseXml(xml);
            const content = (msg.Content ?? '').trim().slice(0, MAX_MSG_LEN);
            const openid = msg.FromUserName ?? '';
            const fresh = wxSeen(msg.MsgId ?? '', Date.now()); // true=首次见到（或事件类无 id）
            if (msg.MsgType !== 'text' || !content || !openid || !fresh) {
                console.log(`[self] wechat skip: type=${msg.MsgType || '?'} content=${content.length}ch fresh=${fresh}`);
                return;
            }
            console.log(`[self] wechat <- ${openid.slice(0, 8)}… "${content.slice(0, 30)}"`);
            burstMerge(`wxo:${official.id}:${openid}`, content, (merged) => wxReplyTurn(official, openid, merged));
        }
        catch (e) {
            console.log('[self] wechat callback failed:', e?.message);
            done(200, 'success'); // 微信只认 2xx，异常也吞掉防重推风暴
        }
    };
    // ---- ⑤'' 个人微信桥管理：spawn Python 桥（wechatauto-replica：本地数据库轮询收 + UIA 串行发）。
    // 桥回调本插件 9527 /wechat/personal/receive（secret 鉴权）；回复经桥 9528 /send 整条发回。
    const bridgeScript = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'py', 'bridge.py');
    /** 调桥 /send 发文本（UIA 慢操作，超时放宽 120s） */
    const personalSend = (to, content) => new Promise((resolve) => {
        try {
            const body = JSON.stringify({ to, content });
            const req = http.request({
                host: '127.0.0.1', port: WX_BRIDGE_PORT, path: '/send', method: 'POST',
                headers: {
                    'content-type': 'application/json', 'x-bridge-secret': personalSecret,
                    'content-length': Buffer.byteLength(body),
                },
                timeout: 120_000,
            }, (res) => {
                let d = '';
                res.on('data', (c) => { d += c.toString('utf8'); });
                res.on('end', () => {
                    try {
                        resolve(JSON.parse(d));
                    }
                    catch {
                        resolve({ ok: false, message: '桥响应解析失败' });
                    }
                });
            });
            req.on('error', (e) => resolve({ ok: false, message: e.message }));
            req.on('timeout', () => { req.destroy(); resolve({ ok: false, message: '桥发送超时' }); });
            req.end(body);
        }
        catch (e) {
            resolve({ ok: false, message: e.message });
        }
    });
    /** best-effort 清退残留旧桥（宿主重启后 9528 可能被占；/shutdown 免鉴权） */
    const shutdownStaleBridge = () => new Promise((resolve) => {
        const req = http.request({
            host: '127.0.0.1', port: WX_BRIDGE_PORT, path: '/shutdown', method: 'POST',
            headers: { 'content-type': 'application/json', 'content-length': 2 }, timeout: 3000,
        }, (res) => { res.resume(); res.on('end', () => resolve()); res.on('error', () => resolve()); });
        req.on('error', () => resolve());
        req.on('timeout', () => { req.destroy(); resolve(); });
        req.end('{}');
    });
    /** 桥回调：ready=账号就绪 / message=新消息 / error=启动失败 */
    function handlePersonalCallback(body) {
        const kind = String(body.kind ?? '');
        if (kind === 'ready') {
            const self = (body.self ?? {});
            personalState.phase = 'connected';
            personalState.nick = String(self.nick_name ?? self.username ?? '');
            personalState.error = '';
            console.log(`[self] wechat personal connected: ${personalState.nick}`);
            return;
        }
        if (kind === 'error') {
            personalState.phase = 'error';
            personalState.error = String(body.message ?? '桥启动失败');
            console.log('[self] wechat personal error:', personalState.error.slice(0, 200));
            return;
        }
        if (kind === 'message') {
            const from = String(body.from ?? '');
            const nick = String(body.nick ?? '');
            const content = String(body.content ?? '').trim().slice(0, MAX_MSG_LEN);
            const acc = wechatAccounts.find((a) => a.enabled && a.mode === 'personal');
            if (!from || !content || !acc)
                return;
            console.log(`[self] wechat personal <- ${nick || from} "${content.slice(0, 30)}"`);
            burstMerge(`wxp:${acc.id}:${from}`, content, (merged) => wxReplyTurn(acc, from, merged, 'personal'));
        }
    }
    /** 拉起桥进程（幂等）：随机 secret、隐藏窗口、stdout 重定向日志文件。
     *  个人桥走本机微信客户端，单实例语义——取第一个启用的 personal 账号 */
    async function ensurePersonalBridge() {
        const acc = wechatAccounts.find((a) => a.enabled && a.mode === 'personal');
        const want = acc && typeof spawn === 'function';
        if (!want) {
            stopPersonalBridge();
            return;
        }
        if (bridgeProc && !bridgeProc.killed)
            return;
        await shutdownStaleBridge();
        personalSecret = crypto.randomBytes(16).toString('hex');
        personalState.phase = 'starting';
        personalState.error = '';
        personalState.startedAt = Date.now();
        try {
            const logPath = path.join(os.tmpdir(), 'dsh-self-bridge.log');
            // stdout 丢弃（桥 log() 同时 print+写文件会双份），日志统一走 --log 文件
            const proc = spawn('python', [
                bridgeScript,
                '--callback', `http://127.0.0.1:9527/self/api/wechat/personal/receive`,
                '--port', String(WX_BRIDGE_PORT),
                '--secret', personalSecret,
                '--only', acc.personalOnly,
                '--log', logPath,
            ], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] });
            bridgeProc = proc;
            console.log(`[self] wechat personal bridge spawning (pid=${proc.pid})`);
            proc.on('exit', (code) => {
                if (bridgeProc === proc) {
                    bridgeProc = null;
                    if (personalState.phase !== 'connected') {
                        personalState.phase = 'error';
                        personalState.error = `桥进程退出（code=${code}）。常见原因：微信未登录/未运行、`
                            + 'Python 缺依赖（pip install wechatauto-replica）、本机多微信账号。详见日志 %TEMP%/dsh-self-bridge.log';
                    }
                    else {
                        personalState.phase = 'off';
                        personalState.nick = '';
                    }
                    console.log(`[self] wechat personal bridge exited code=${code}`);
                }
            });
        }
        catch (e) {
            personalState.phase = 'error';
            personalState.error = `桥启动失败：${e?.message ?? e}`;
        }
    }
    function stopPersonalBridge() {
        if (bridgeProc) {
            try {
                bridgeProc.kill();
            }
            catch { /* noop */ }
            bridgeProc = null;
        }
        if (personalState.phase !== 'off') {
            personalState.phase = 'off';
            personalState.nick = '';
        }
    }
    /** 连发消息防抖合并：同一会话键的消息在安静窗口内累积（新消息重置计时器重新等 30s），
     *  窗口结束后 join('\n') 合并成一条触发一次回合——用户连发多条时等全部说完再回，
     *  不再第一条就触发思考。key 按平台+账号+会话隔离，互不串台 */
    const BURST_QUIET_MS = Math.max(500, Number(process.env.DSH_SELF_BURST_MS ?? 30000) || 30000);
    const burstQueues = new Map();
    const qqTurns = createQqTurns();
    const qqMessageHistory = createQqMessageHistory({ histories: chatHists, persist: persistChatHist, trimHistory });
    console.log('[self] qq input history ready: qq-input-history-20261030a');
    console.log('[self] qq text delivery ready: qq-send-receipts-20261030a');
    console.log('[self] qq media followup ready: qq-media-followup-20261030a');
    console.log('[self] qq image reply state ready: qq-image-reply-state-20261030a');
    console.log('[self] qq image followup ready: qq-image-followup-20261101b');
    console.log('[self] qq semantic image intent ready: qq-image-intent-20261101c');
    console.log('[self] qq gallery facts ready: qq-gallery-facts-20261101a');
    console.log('[self] qq conversation actions ready: qq-conversation-actions-20261101a');
    console.log('[self] qq conversation thread ready: qq-conversation-thread-20261101a');
    console.log('[self] qq preference scopes ready: qq-preference-scopes-20261101a');
    const qqImageJobs = new Map();
    const qqImageLastJobs = new Map();
    const isImageContinuation = (value) => /^(?:嗯+|好(?:的|呀|哦)?|行|继续|等会儿|我等你|我看看|知道[啦了]|应该(?:可以|能|行)吧|可以试试(?:啦|呀|哦)?|试试(?:吧|啦|呀)?|那就试试|可以开始|开始吧|继续画|按这个来|就这样画)[。！!～~\s]*$/u.test(String(value ?? '').trim());
    const requestQqImage = async ({ recipient, prompt, request, accountId, turnGuard = null, onProgress = () => {}, timeoutMs, inputRecord = null, plannedTurn = null } = {}) => {
        const userId = String(recipient);
        const jobId = crypto.randomUUID();
        const controller = new AbortController();
        const signal = turnGuard?.signal ? AbortSignal.any([controller.signal, turnGuard.signal]) : controller.signal;
        let completeTask;
        const task = { jobId, controller, status: null, startedAt: Date.now(), inputRecord,
            revision: plannedTurn?.plan.revision ?? 0, completion: new Promise(resolve => { completeTask = resolve; }) };
        const remember = completed => {
            if ((qqImageLastJobs.get(userId)?.revision ?? -1) <= task.revision) qqImageLastJobs.set(userId, { ...completed, revision: task.revision });
        };
        let submitted = false;
        const feedback = prompt ? createImageFeedback({
            allowed: () => !signal.aborted && (!plannedTurn || plannedTurn.allowed()),
            send: async text => {
                const account = qqAccounts.find(item => item.id === accountId && item.enabled);
                if (!account) return { ok: false };
                return sendQqPrivate(globalThis.fetch, account, userId, text);
            },
            record: async (text, receipt) => {
                if (!inputRecord) return;
                // Progress is not an answer to the user's pending chat input.
                // Keep its confirmed receipt on the owning request, otherwise
                // an assistant-history row would prematurely consume that input.
                const notices = inputRecord.message.imageFeedback ?? [];
                inputRecord.message.imageFeedback = [...notices, { text, ts: Date.now(), messageId: receipt.messageId, jobId }].slice(-3);
                persistChatHist(inputRecord.key);
            },
        }) : null;
        qqImageJobs.set(userId, task);
        if (inputRecord) qqMessageHistory.updateImage(inputRecord, { state: 'accepted', jobId });
        try {
            if (plannedTurn && !await plannedTurn.stage(plannedTurn.plan.image, 'running', { jobId, deadlineAt: Date.now() + (timeoutMs ?? IMAGE_DELIVERY_TIMEOUT_MS) })) return { state: 'cancelled', jobId };
            if (turnGuard && !turnGuard.isCurrent()) return { state: 'cancelled', jobId };
            submitted = true;
            feedback?.start();
            const result = await requestImage({ recipient: userId, prompt, request, jobId, signal, accountId, ...(timeoutMs ? { timeoutMs } : {}), onProgress: (status) => {
                if (qqImageJobs.get(userId) === task) task.status = status;
                if (inputRecord) qqMessageHistory.updateImage(inputRecord, { ...status, jobId });
                onProgress(status);
            } });
            const completed = { ...result, jobId: result.jobId ?? jobId };
            remember(completed);
            feedback?.finish(completed);
            if (inputRecord) qqMessageHistory.updateImage(inputRecord, completed);
            return completed;
        } catch (error) {
            if (!submitted) return { ok: false, jobId, state: 'failed', errorCode: 'action-save-failed' };
            const status = await getImageJobStatus(jobId, userId, { accountId }).catch(() => null);
            const completed = status?.state === 'sent' && (status.receipt?.messageId ?? status.messageId) != null
                ? { ok: true, jobId, state: 'sent', ...(status.receipt ?? status), description: status.receipt?.description ?? status.description }
                : { ok: false, jobId, state: status?.state ?? 'unconfirmed', errorCode: 'request_unconfirmed', cause: error };
            remember(completed);
            feedback?.finish(completed);
            if (inputRecord) qqMessageHistory.updateImage(inputRecord, completed);
            return completed;
        } finally {
            feedback?.finish({ state: signal.aborted ? 'cancelled' : 'unconfirmed' });
            completeTask(inputRecord?.message.imageRequest ?? { state: 'unconfirmed', jobId });
            if (qqImageJobs.get(userId) === task) qqImageJobs.delete(userId);
        }
    };
    console.log('[self] qq quote context ready: qq-quotes-20261028a (peer-scoped history)');
    console.log('[self] qq reply policy ready: ' + REPLY_POLICY);
    console.log('[self] qzone sharing ready: ' + QZONE_SHARE_POLICY);
    const qqMediaJobs = createBackgroundMedia();
    const qqVisionPending = new Map();
    const collectQqTurn = createTurnCollector({
        onError: (error) => console.log('[self] qq turn assessment:', error?.message),
    });
    console.log('[self] qq deadline guards ready: qq-deadlines-20261101a');
    function burstMerge(key, text, flush, options) {
        if (key.startsWith('qq:')) return collectQqTurn(key, text, flush, options);
        const q = burstQueues.get(key) ?? { texts: [], timer: null };
        if (q.timer)
            clearTimeout(q.timer);
        q.texts.push(text);
        q.timer = setTimeout(() => {
            burstQueues.delete(key);
            const merged = q.texts.join('\n');
            console.log(`[self] burst merged ${q.texts.length}条 -> "${merged.slice(0, 40)}"`);
            flush(merged);
        }, BURST_QUIET_MS);
        q.timer?.unref?.();
        burstQueues.set(key, q);
    }
    /** IM 按会话排队；共享角色和个人微信 UI 串行，全局最多 3 个回合。
     *  histKey 多账号兼容：唯一 iLink 账号沿用 'wx:ilink'、唯一账号沿用 'wx:<openid>'，
     *  多账号后按账号隔离 'wx:<accId>:<openid>'，旧聊天记录不丢 */
    const chatScheduler = createChatScheduler({ concurrency: 3 });
    console.log('[self] qq conversation scheduler ready: qq-conversation-scheduler-20261112a');
    const wxHistKey = (acc, openid, via) => {
        if (via === 'ilink') {
            return wechatAccounts.filter((a) => a.mode === 'ilink').length > 1 ? `wx:${acc.id}:ilink` : 'wx:ilink';
        }
        return wechatAccounts.length > 1 ? `wx:${acc.id}:${openid}` : `wx:${openid}`;
    };
    function wxReplyTurn(acc, openid, text, via = 'official') {
        const agent = (acc.agentId && chatAgents.find((a) => a.id === acc.agentId)) || chatAgents[0];
        if (!agent) {
            console.log('[self] wechat skip: 没有可用的陪聊伙伴');
            return;
        }
        const agentId = agent.id;
        const mirror = { key: agentId };
        const histKey = wxHistKey(acc, openid, via);
        const task = async () => {
            for (let i = 0; chatBusy.has(agentId) && i < 60; i++) {
                await new Promise((r) => setTimeout(r, 300)); // 页面回合进行中：等它结束（最多 ~18s）
            }
            if (chatBusy.has(agentId)) {
                console.log('[self] wechat drop: page turn still busy');
                return;
            }
            chatBusy.add(agentId);
            try {
                if (via === 'ilink') {
                    // iLink Bot：官方接口直发；文字按行拆成多条短消息模拟真人节奏（sendText 内置重试）
                    const turn = await runChatTurn(agentId, text, undefined, histKey, mirror);
                    const msgs = turn.reply ? splitReplyMsgs(turn.reply) : [];
                    for (let i = 0; i < msgs.length; i++) {
                        if (i > 0)
                            await new Promise((r) => setTimeout(r, 500)); // 条间间隔模拟真人
                        await ilinkApi.sendText(acc.ilinkBaseUrl, acc.ilinkToken, acc.ilinkOwnerUserId, msgs[i]);
                        console.log(`[self] wechat ilink -> msg${i + 1}/${msgs.length} ${msgs[i].length}字`);
                    }
                    // iLink 官方接口未公开图片上传协议：表情包降级为只发文字（发图待协议明确后再补）
                    if (turn.stickers.length)
                        console.log(`[self] wechat ilink sticker skipped (图片协议未公开): ${turn.stickers.length}`);
                }
                else if (via === 'personal') {
                    // 个人微信：UIA 发送慢且必须串行，按行拆成多条短消息逐条发送，失败即中止后续
                    const { reply, stickers } = await runChatTurn(agentId, text, undefined, histKey, mirror);
                    const msgs = reply ? splitReplyMsgs(reply) : [];
                    for (let i = 0; i < msgs.length; i++) {
                        if (i > 0)
                            await new Promise((r) => setTimeout(r, 600)); // UIA 慢，间隔稍长
                        const r = await personalSend(openid, msgs[i]);
                        if (!r.ok) {
                            console.log(`[self] wechat personal send failed: ${r.message ?? ''}`.trim());
                            break;
                        }
                        console.log(`[self] wechat personal -> ${openid} msg${i + 1}/${msgs.length}`);
                    }
                    // 个人微信桥（UIA）无法发图片：表情包降级为只发文字
                    if (stickers.length)
                        console.log(`[self] wechat personal sticker skipped (UIA 不支持发图): ${stickers.length}`);
                }
                else {
                    // 测试号流式回复：订阅 runChatTurn 的原始 delta → 实时剥 think → 句子级切块，
                    // 生成到句界即经客服接口推一条（连发多条模拟真人节奏）；失败即中止后续切块
                    let raw = '';
                    let sent = 0;
                    let failed = false;
                    let sends = Promise.resolve();
                    const flush = (force = false) => {
                        sends = sends.then(async () => {
                            if (failed)
                                return;
                            const clean = stripThink(raw);
                            const n = takeSentences(clean.slice(sent), force);
                            if (n <= 0)
                                return;
                            const chunk = clean.slice(sent, sent + n).trim();
                            sent += n;
                            if (!chunk)
                                return;
                            await new Promise((r) => setTimeout(r, 200)); // 轻微节奏间隔
                            const r = await sendCustomerText(globalThis.fetch, await fetchAccessToken(globalThis.fetch, acc.appId, acc.appSecret, wxRt(acc.id), Date.now()), openid, chunk);
                            if (!r.ok) {
                                failed = true;
                                console.log(`[self] wechat send failed: ${r.errCode ?? ''} ${r.errMsg ?? ''}`.trim());
                            }
                            else {
                                console.log(`[self] wechat -> ${openid.slice(0, 8)}… chunk(${chunk.length}字)`);
                            }
                        }).catch((e) => console.log('[self] wechat chunk failed:', e?.message));
                        return sends;
                    };
                    const turn = await runChatTurn(agentId, text, (obj) => {
                        const d = obj;
                        if (typeof d?.delta === 'string' && d.delta) {
                            raw += d.delta;
                            flush();
                        }
                    }, histKey, mirror);
                    await flush(true); // 收尾：把剩余未成句的部分全部发出
                    // 表情包：文字发完后追加发图（上传临时素材拿 media_id → 客服接口 msgtype=image）；
                    // 上传超时按图片字节数放大，失败静默跳过不影响已送达的文字
                    if (turn.stickers.length && !failed) {
                        try {
                            const token = await fetchAccessToken(globalThis.fetch, acc.appId, acc.appSecret, wxRt(acc.id), Date.now());
                            for (const s of turn.stickers) {
                                const got = stickerBytesOf(s);
                                if (!got)
                                    continue;
                                const r = await uploadCustomerImage(globalThis.fetch, token, openid, got.bytes, got.name, uploadTimeoutMs(got.bytes.length));
                                console.log(r.ok
                                    ? `[self] wechat image -> ${openid.slice(0, 8)}… ${s.rel} (${got.bytes.length}B)`
                                    : `[self] wechat image failed: ${r.errCode ?? ''} ${r.errMsg ?? ''}`.trim());
                            }
                        }
                        catch (e) {
                            console.log('[self] wechat image failed:', e?.message);
                        }
                    }
                }
            }
            catch (e) {
                console.log('[self] wechat turn failed:', e?.message);
            }
            finally {
                chatBusy.delete(agentId);
            }
        };
        chatScheduler.enqueue(histKey, task, { resources: ['agent:' + agentId, ...(via === 'personal' ? ['wechat-personal-ui'] : [])] })
            .catch(error => console.log('[self] wechat queue failed:', error?.message));
    }
    // ---- ⑤'''' 飞书 / QQ 接入运行时：与微信同构——先应答回调，异步跑陪聊回合；
    // 共用流式切块发送（platformReplyTurn），历史按 fs:<chat_id> / qq:<user_id> 独立存储 ----
    /** 飞书/QQ 陪聊回复（流式切块版）：busy 防抖 → 订阅 delta 剥 think → 句子切块经 send 逐条发；
     *  文字发完后若模型请求了表情包，再经 sendImage 逐张补发（失败静默跳过） */
    function platformReplyTurn(platform, agentId, text, histKey, send, sendImage, replyContext = '', soulUserId = null, beginTyping = null, incomingRevision = null, turnReceipts = [], sendVoice = null, mediaAccount = null, timing = null, plannedTurn = null) {
        const agent = (agentId && chatAgents.find((a) => a.id === agentId)) || chatAgents[0];
        if (!agent) {
            console.log(`[self] ${platform} skip: 没有可用的陪聊伙伴`);
            return;
        }
        const id = agent.id;
        timing ??= createTurnTiming();
        timing.queued();
        if (platform === 'qq' && !qqTurns.enqueue(histKey, { text, send, sendImage, sendVoice, replyContext, soulUserId, beginTyping, incomingRevision, turnReceipts, mediaAccount, timing, plannedTurn })) return;
        const task = async () => {
            if (platform === 'qq') {
                await qqTurns.ready(histKey);
                ({ text, send, sendImage, sendVoice, replyContext, soulUserId, beginTyping, incomingRevision, turnReceipts, mediaAccount, timing, plannedTurn } = qqTurns.take(histKey));
            }
            if (timing.isQueueExpired()) {
                timing.failure?.('queue', { code: 'task-expired' });
                await plannedTurn?.settle?.('queue-expired');
                timing.finish?.({ platform, outcome: 'queue-expired' });
                console.log('[self] turn timing ' + JSON.stringify({ ...timing.snapshot(), outcome: 'queue-expired' }));
                return;
            }
            for (let i = 0; chatBusy.has(id) && i < 60; i++) {
                await new Promise((r) => setTimeout(r, 300));
            }
            if (chatBusy.has(id)) {
                await plannedTurn?.settle?.('not-sent');
                timing.finish?.({ platform, outcome: 'not-sent' });
                console.log(`[self] ${platform} drop: page turn still busy`);
                return;
            }
            if (timing.isQueueExpired()) {
                timing.failure?.('queue', { code: 'task-expired' });
                await plannedTurn?.settle?.('queue-expired');
                timing.finish?.({ platform, outcome: 'queue-expired' });
                console.log('[self] turn timing ' + JSON.stringify({ ...timing.snapshot(), outcome: 'queue-expired' }));
                return;
            }
            chatBusy.add(id);
            let stopTyping;
            const turnGuard = platform === 'qq' ? qqTurns.start(histKey, incomingRevision, { allowed: plannedTurn?.allowed }) : null;
            timing.started();
            let deliveryOutcome = 'not-sent';
            let activeStage = 'generation';
            const responseStartedAt = Date.now();
            try {
                if (turnGuard && !turnGuard.isCurrent()) { deliveryOutcome = 'superseded'; return; }
                stopTyping = beginTyping?.();
                // [nimuq] 阅读延迟：先"读一会儿"再开口，按对方字数加权（真人不会零延迟）
                const readDelay = platform === 'qq' ? 0 : Math.min(1400, 200 + String(text ?? '').length * 25 + Math.random() * 450);
                await new Promise((r) => setTimeout(r, readDelay));
                let raw = '';
                let sent = 0;
                let failed = false;
                let sends = Promise.resolve();
                const flush = (force = false) => {
                    sends = sends.then(async () => {
                        if (failed || platform === 'qq')
                            return;
                        const clean = stripThink(raw);
                        const n = takeSentences(clean.slice(sent), force);
                        if (n <= 0)
                            return;
                        const chunk = clean.slice(sent, sent + n).trim();
                        sent += n;
                        if (!chunk)
                            return;
                        // [nimuq] 拟人节奏：首条尽快出去，后续每条按字数模拟"正在打下一条"的停顿
                        const firstChunk = sent === n;
                        const outText = chunk.replace(/[。]+$/u, '').trim() || chunk;
                        if (!firstChunk) {
                            const gap = Math.min(2400, 380 + outText.length * 85 + Math.random() * 520);
                            await new Promise((r) => setTimeout(r, gap));
                        }
                        const r = await send(outText);
                        if (!r.ok) {
                            failed = true;
                            console.log(`[self] ${platform} send failed: ${r.err ?? ''}`.trim());
                        }
                        else {
                            console.log(`[self] ${platform} -> ${histKey} chunk(${outText.length}字)`);
                        }
                    }).catch((e) => console.log(`[self] ${platform} chunk failed:`, e?.message));
                };
                const turn = await runChatTurn(id, text, (obj) => {
                    const d = obj;
                    if (typeof d?.delta === 'string' && d.delta) {
                        raw += d.delta;
                        flush();
                    }
                }, histKey, undefined, replyContext, soulUserId, turnGuard, turnReceipts, platform === 'qq', timing, plannedTurn?.plan.voice, plannedTurn?.imageCapabilities ?? null,
                    platform === 'qq' && soulUserId && mediaAccount?.id
                        ? { scope: { accountId: mediaAccount.id, histKey }, plan: plannedTurn?.plan } : null);
                if (turn.superseded || (turnGuard && !turnGuard.isCurrent())) {
                    deliveryOutcome = 'superseded';
                    console.log(`[self] qq newer input merged; old draft discarded ${histKey}`);
                    return;
                }
                if (platform === 'qq' && turn.reply) {
                    let remaining = firstReplyPause(text, turn.reply, Date.now() - responseStartedAt);
                    while (remaining > 0) {
                        if (turnGuard && !turnGuard.isCurrent()) return;
                        const step = Math.min(150, remaining);
                        await new Promise(resolve => setTimeout(resolve, step));
                        remaining -= step;
                    }
                    if (turnGuard && !turnGuard.isCurrent()) return;
                }
                let voiceDelivery = null;
                const voiceOnly = platform === 'qq' && (plannedTurn
                    ? plannedTurn.plan.voice || (plannedTurn.voiceSnapshot?.mode === 'voice' && voiceModeDirective(text).override !== 'text')
                    : explicitlyRequestsVoice(text));
                const modelFailed = timing.snapshot().failures?.some(row => row.stage === 'generation' && row.code !== 'cancelled');
                if (platform === 'qq' && !modelFailed && sendVoice && turn.reply && !turn.drawPrompt && !turn.portraitChosen
                    && (!plannedTurn || plannedTurn.plan.voice)) {
                    if (plannedTurn && !await plannedTurn.claim('voice-reply')) return;
                    if (plannedTurn?.stage && !await plannedTurn.stage('voice-reply', 'running', { deadlineAt: Date.now() + readVoiceChatSettings().timeoutMs })) return;
                    const endVoice = timing.observe('voice');
                    activeStage = 'voice';
                    const gate = mediaAccount ? createMediaTransportGate({ accountId: mediaAccount.id, expectedAccount: mediaAccount,
                        getAccounts: () => qqAccounts, maxAgeMs: readVoiceChatSettings().timeoutMs }) : null;
                    voiceDelivery = await deliverManualVoiceReply({ userText: text, replyText: turn.reply, histKey, turnGuard, sendVoice,
                        ...(plannedTurn?.voiceScope ? { getProfile: () => readPersonalVoiceProfile(plannedTurn.voiceScope, personalVoices.profile) } : {}),
                        turnId: timing.snapshot().turnId,
                        ...(plannedTurn?.voiceScope ? { isModeCurrent: () => voiceReplyModes.matches(plannedTurn.voiceScope, plannedTurn.voiceSnapshot) } : {}),
                        ...(plannedTurn ? { requested: plannedTurn.plan.voice } : {}),
                        ...(gate ? { checkTransport: async options => {
                            const users = userRegistry.readForAccess();
                            if (!permits(users, resolvePrincipal(users, soulUserId, { accountId: mediaAccount.id }), 'tts')) {
                                throw Object.assign(Error('Voice authorization revoked'), { code: 'transport-unavailable', reason: 'authorization-revoked' });
                            }
                            const account = await gate.assertReady(options);
                            const currentUsers = userRegistry.readForAccess();
                            if (!permits(currentUsers, resolvePrincipal(currentUsers, soulUserId, { accountId: account.id }), 'tts')) {
                                throw Object.assign(Error('Voice authorization revoked'), { code: 'transport-unavailable', reason: 'authorization-revoked' });
                            }
                            return account;
                        } } : {}),
                        onSending: async () => {
                            if (plannedTurn?.stage && !await plannedTurn.stage('voice-reply', 'delivering')) throw Object.assign(Error('Task state not saved'), { code: 'action-save-failed' });
                            if (turnGuard) qqTurns.sending(histKey, turnGuard);
                        } });
                    endVoice(voiceDelivery.state === 'unconfirmed' ? 'unconfirmed' : ['not-sent', 'superseded'].includes(voiceDelivery.state) ? 'cancelled' : voiceDelivery.error ? 'failed' : 'ok');
                    deliveryOutcome = ['sent', 'unconfirmed', 'superseded'].includes(voiceDelivery.state) ? voiceDelivery.state : 'not-sent';
                    if (voiceDelivery.failure) timing.failure?.(voiceDelivery.failure.stage, { diagnosticCode: voiceDelivery.failure.code });
                    if (voiceDelivery.contentCheck) console.log('[self] voice content check: ' + JSON.stringify(voiceDelivery.contentCheck));
                    await plannedTurn?.finish('voice-reply', voiceDelivery.state === 'text' ? 'failed' : voiceDelivery.state, voiceDelivery.receipt ?? {});
                    if (['superseded', 'unconfirmed', 'not-sent'].includes(voiceDelivery.state)) {
                        console.log(`[self] qq voice ${voiceDelivery.state} ${histKey}`);
                        return;
                    }
                    if (voiceDelivery.state === 'sent') turn.commitReply?.(turn.reply, [voiceDelivery.receipt]);
                    if (voiceDelivery.state !== 'sent') console.log(`[self] qq voice not sent; text fallback disabled ${histKey}: ${voiceDelivery.error ?? voiceDelivery.reason ?? voiceDelivery.state}`);
                }
                if (turnGuard && !turnGuard.isCurrent()) return;
                if (turnGuard) qqTurns.sending(histKey, turnGuard);
                stopTyping?.();
                if (platform === 'qq') {
                    await sends;
                    if (voiceOnly && voiceDelivery?.state !== 'sent') console.log(`[self] qq voice-only reply withheld ${histKey}: ${voiceDelivery?.reason ?? (modelFailed ? 'model-failed' : 'voice-unavailable')}`);
                    if (turn.reply && !voiceOnly && voiceDelivery?.state !== 'sent') {
                        if (plannedTurn?.stage) {
                            if (!await plannedTurn.claim('text-reply') || !await plannedTurn.stage('text-reply', 'delivering')) return;
                            if (turnGuard && !turnGuard.isCurrent()) return;
                        }
                        const endDelivery = timing.observe('delivery');
                        activeStage = 'delivery';
                        const pieces = qqReplyBubbles(turn.reply, 90, { preserveLineBreaks: /分行|逐行|每行|按行|保留.{0,4}(?:换行|格式)|写.{0,6}(?:诗|歌词)|一首诗/u.test(String(text).split(/\n【本条/u)[0]) });
                        const result = await deliverReplyBubbles(pieces.map(naturalizeQqPunctuation), {
                            send, isCurrent: () => !turnGuard || turnGuard.isCurrent(),
                            onSent: (index, piece) => console.log(`[self] qq -> ${histKey} bubble=${index + 1}/${pieces.length} chars=${piece.length}`),
                        });
                        endDelivery(result.failed ? (result.state === 'unconfirmed' ? 'unconfirmed' : 'failed') : result.superseded ? 'cancelled' : 'ok');
                        deliveryOutcome = result.failed ? result.state === 'unconfirmed' ? 'unconfirmed' : 'failed' : result.superseded ? 'superseded' : result.receipts.length ? 'sent' : 'not-sent';
                        if (result.failed) timing.failure?.('delivery', { code: result.state === 'failed' ? 'api-rejected' : result.error });
                        if (result.delivered.length) turn.commitReply?.(result.delivered.join('\n'), result.receipts);
                        await plannedTurn?.finish('text-reply', result.failed ? result.state === 'unconfirmed' ? 'unconfirmed' : 'failed'
                            : result.superseded ? 'superseded' : 'sent', { receipt: result.receipts.at(-1) });
                        if (result.failed) console.log(`[self] qq text delivery ${result.state} ${histKey}: ${result.error}`);
                        if (result.failed || result.superseded) return;
                    }
                } else {
                    flush(true);
                    await sends;
                }
                if (platform === 'qq' && !plannedTurn && soulUserId && (turn.drawPrompt || turn.portraitChosen)) {
                    qqMediaJobs.start(histKey, async () => {
                        if (turnGuard && !turnGuard.isCurrent()) return;
                        const result = await requestQqImage({
                            recipient: String(soulUserId),
                            accountId: mediaAccount?.id,
                            prompt: turn.drawPrompt || undefined,
                            request: turn.drawPrompt ? undefined : JSON.stringify({ user: text.slice(0, 400), reply: turn.reply }),
                            timeoutMs: IMAGE_DELIVERY_TIMEOUT_MS,
                        });
                        const delivered = result?.state === 'sent' && result.messageId != null;
                        if (delivered) {
                            turn.commitReply?.(turn.reply, { type: 'image', jobId: result.jobId, messageId: result.messageId, description: result.description ?? '', generated: !!result.generated, confirmedAt: result.ts ?? Date.now() });
                            try { recordImageDelivery(String(soulUserId), { file: `job:${result.jobId}`, description: result.description ?? '', messageId: result.messageId, ts: result.ts ?? Date.now(), generated: !!result.generated }); } catch {}
                        }
                        console.log(`[self] qq autonomous image uid=${soulUserId} state=${result?.state ?? 'unconfirmed'} confirmed=${delivered}`);
                    }, error => console.log('[self] qq autonomous drawing failed:', error.message));
                }
                if (platform === 'qq' && soulUserId) {
                    try {
                        const users = userRegistry.readForAccess();
                        if (soulUserId === String(users.owner)) requestQzoneReview();
                    } catch (error) { console.log('[self] public review signal failed:', error.message); }
                }
                // 表情包：文字全部发出后逐张补发图片
                if (sendImage && turn.stickers.length && voiceDelivery?.state !== 'sent') {
                    const stickerReceipts = [];
                    for (const s of turn.stickers) {
                        if (turnGuard && !turnGuard.isCurrent()) {
                            console.log(`[self] qq stale sticker skipped ${histKey}`);
                            break;
                        }
                        try {
                            const r = await sendImage(s);
                            if (r.ok && r.messageId != null) stickerReceipts.push({ type: 'image', messageId: r.messageId, description: r.description ?? '', file: r.file ?? 'sticker:' + s.rel, generated: false, confirmedAt: Date.now() });
                            console.log(r.ok
                                ? `[self] ${platform} image -> ${histKey} ${s.rel}`
                                : `[self] ${platform} image failed: ${(r.err ?? '').trim()}`);
                        }
                        catch (e) {
                            console.log(`[self] ${platform} image failed:`, e?.message);
                        }
                    }
                    if (stickerReceipts.length) turn.commitReply?.(turn.reply, stickerReceipts);
                }
            }
            catch (e) {
                const diagnosed = timing.failure?.(activeStage, e);
                console.log(`[self] ${platform} turn failed:`, diagnosed?.code ?? 'processing-failed');
                deliveryOutcome = turnGuard && !turnGuard.isCurrent() ? 'superseded' : e?.name === 'TimeoutError' ? 'timeout' : 'failed';
            }
            finally {
                stopTyping?.();
                if (turnGuard) qqTurns.finish(histKey, turnGuard);
                chatBusy.delete(id);
                if (deliveryOutcome === 'not-sent' && turnGuard && !turnGuard.isCurrent()) deliveryOutcome = 'superseded';
                try { await plannedTurn?.settle?.(deliveryOutcome); }
                catch { console.log('[self] reply task finalization not saved; inspect storage status'); }
                timing.finish?.({ platform, outcome: deliveryOutcome,
                    failureStage: ['failed', 'timeout'].includes(deliveryOutcome) ? activeStage : undefined });
                console.log('[self] turn timing ' + JSON.stringify(timing.snapshot()));
            }
        };
        chatScheduler.enqueue(histKey, task, { resources: ['agent:' + id] })
            .catch(error => console.log(`[self] ${platform} queue failed:`, error?.message));
    }
    /** 飞书回调处理（多账号）：路径 accId 显式分流；缺省时逐账号试解密（Encrypt Key 不同可区分），
     *  全明文回落唯一启用账号或第一个账号。url_verification 握手 → 消息事件（先应答再异步回复） */
    async function feishuHandle(accIdPath, raw, done) {
        let acc = accIdPath ? feishuAccounts.find((a) => a.id === accIdPath) ?? null : null;
        if (!acc) {
            const cands = feishuAccounts.filter((a) => a.enabled);
            for (const a of (cands.length ? cands : feishuAccounts)) {
                try {
                    const evt = parseFeishuCallback(a, raw);
                    if (evt && typeof evt === 'object') {
                        acc = a;
                        break;
                    }
                }
                catch { /* 解密/解析失败 → 换下一个账号再试 */ }
            }
            acc = acc ?? feishuAccounts[0] ?? null;
        }
        if (!acc) {
            done(200, '{"code":0}');
            return;
        }
        const st = fsState(acc.id);
        try {
            const evt = parseFeishuCallback(acc, raw);
            // 订阅验证握手：原样回 challenge
            if (evt.type === 'url_verification' && typeof evt.challenge === 'string') {
                done(200, JSON.stringify({ challenge: evt.challenge }));
                return;
            }
            done(200, '{"code":0}');
            if (!acc.enabled || !isFeishuTextEvent(evt))
                return;
            const mid = feishuMessageId(evt);
            const chatId = feishuChatId(evt);
            const text = extractFeishuText(evt).slice(0, MAX_MSG_LEN);
            if (!mid || !chatId || !text || !wxSeen('feishu:' + mid, Date.now()))
                return;
            console.log(`[self] feishu(${acc.name}) <- ${chatId.slice(0, 10)}… "${text.slice(0, 30)}"`);
            burstMerge(`fs:${acc.id}:${chatId}`, text, (merged) => {
                platformReplyTurn('feishu', acc.agentId, merged, 'fs:' + chatId, async (chunk) => {
                    try {
                        const token = await fetchTenantToken(globalThis.fetch, acc, fsRt(acc.id), Date.now());
                        const r = await sendFeishuText(globalThis.fetch, token, chatId, chunk);
                        return r.ok ? { ok: true } : { ok: false, err: `${r.code ?? ''} ${r.msg ?? ''}`.trim() };
                    }
                    catch (e) {
                        return { ok: false, err: e?.message };
                    }
                }, async (s) => {
                    try {
                        const got = stickerBytesOf(s);
                        if (!got)
                            return { ok: false, err: 'sticker file missing' };
                        const token = await fetchTenantToken(globalThis.fetch, acc, fsRt(acc.id), Date.now());
                        const up = await uploadFeishuImage(globalThis.fetch, token, got.bytes, got.name);
                        if (!up.imageKey)
                            return { ok: false, err: `${up.code ?? ''} ${up.msg ?? ''}`.trim() };
                        const r = await sendFeishuImage(globalThis.fetch, token, chatId, up.imageKey);
                        return r.ok ? { ok: true } : { ok: false, err: `${r.code ?? ''} ${r.msg ?? ''}`.trim() };
                    }
                    catch (e) {
                        return { ok: false, err: e?.message };
                    }
                });
            });
        }
        catch (e) {
            st.phase = 'error';
            st.error = e?.message ?? String(e);
            console.log('[self] feishu callback failed:', st.error);
            done(200, '{"code":0}'); // 坏包也回 200 防重推风暴（解密失败除外）
        }
    }
    /** [nimuq] 组装"你现在在跟谁说话"的开头，避免她把朋友当成主人 */
    function whoHeader(uid, nick, isOwner) {
        const name = String(nick || '').trim() || `QQ${uid}`;
        const rel = isOwner ? '主人「鱼片」' : '朋友（不是鱼片）';
        const lines = [
            '【你现在在跟谁聊天】',
            `- 对方：${name}（QQ ${uid}）`,
            `- 关系：${rel}`,
        ];
        if (isOwner) {
            lines.push('- 这就是鱼片本人，你的主人。你们之间可以随便、可以撒娇、可以提以前的事。');
        }
        else {
            lines.push('- 对方是朋友，不是鱼片。按对方自述的称呼和性别说话；不知道就用“你”，别猜。');
            lines.push('- 像朋友闲聊。对方只给短答时，不连续盘问身份、关系或从哪里加来的。');
            lines.push('- 可以偶尔提鱼片，只说已知的表面事；不知道他最近忙什么就说不知道，别编近况，也别向朋友打听。');
            lines.push('- 不透露鱼片的私事、情绪、约定、住址工作；被追问就说“那是他的事，我不方便讲”。');
        }
        return lines.join('\n');
    }
    /**
     * [nimuq] 每个 QQ 好友一个独立 agent：各自独立的聊天历史、情绪桶、生活状态、人设副本。
     * 映射存在 users.json 的 agents 字段；没有就按需建一个。
     */
    function agentForQqUser(uid, fallbackAgentId, nick) {
        const PERSONA_SRC = '__COMPANION_APP_WINDOWS_PATH__persona-xiaojingyu.txt';
        const BASE_SRC = '__COMPANION_APP_WINDOWS_PATH__persona-base.txt';
        try {
            const cfg = userRegistry.read();
            const map = cfg.agents ?? {};
            const isOwner = uid === String(cfg.owner ?? '');
            if (map[uid]) {
                const bound = exclusiveQqAgent(uid, cfg, chatAgents);
                if (bound) return bound.id;
                // Ambiguous legacy ownership cannot be repaired by guessing
                // whose private state belongs to whom. Preserve it and stop reuse.
                console.log('[self] private agent binding conflict; no shared fallback');
                return null;
            }
            if (!/^[1-9]\d{4,14}$/u.test(uid) || chatAgents.some(a => a.id === 'ag-qq-' + uid)) {
                console.log('[self] private agent identity collision; existing data preserved');
                return null;
            }
            // [nimuq] 好友只读「基础人设」，绝不带鱼片的私人记忆块
            let persona = '';
            try { persona = fs.readFileSync(isOwner ? PERSONA_SRC : BASE_SRC, 'utf8').trim(); } catch { }
            const full = `${whoHeader(uid, nick, isOwner)}\n\n${persona}`;
            const agent = {
                id: 'ag-qq-' + uid,
                qqUserId: uid,
                name: '小鲸鱼',
                persona: full.slice(0, 2800),
                createdAt: Date.now(),
            };
            userRegistry.transact(current => {
                if (current.agents?.[uid] || Object.values(current.agents ?? {}).includes(agent.id)) throw Error('Private agent binding changed');
                current.agents = { ...(current.agents ?? {}), [uid]: agent.id };
                current.nicks = { ...(current.nicks ?? {}), [uid]: String(nick ?? '') };
            }, { expectedRevision: cfg.revision });
            chatAgents.push(agent);
            if (!chatHists.has(agent.id)) chatHists.set(agent.id, []);
            persistChatAgents();
            console.log(`[self] qq 为好友 ${uid}(${nick ?? ''}) 建立独立 agent ${agent.id}`);
            return agent.id;
        }
        catch (e) {
            console.log(`[self] 独立 agent 建立失败 ${uid}: ${e?.message}`);
            return null;
        }
    }
    /** QQ OneBot 上报处理（多账号）：路径 accId 显式分流；缺省时按上报头 token 匹配，
     *  再回落唯一启用账号。私聊直接回；群聊仅白名单群 @ 机器人时回 */
    function qqHandle(accIdPath, body, req, raw) {
        return (async () => {
        try {
            const authenticated = onebotIngress.authenticate({ accounts: qqAccounts, accountId: accIdPath, body, headers: req.headers, raw });
            if (!authenticated) return;
            const acc = { ...authenticated };
            const evt = parseOnebotEvent(body);
            if (!evt || (!evt.text && !evt.images?.length && !evt.records?.length && !evt.replyMessageId))
                return;
            if (!evt.text && evt.records?.length) evt.text = '[语音]';
            if (!evt.text && !evt.images?.length && evt.replyMessageId) evt.text = '[引用消息]';
            const imageOnly = !evt.text && !!evt.images?.length;
            if (imageOnly) evt.text = '[图片]';
            const fresh = wxSeen(`qq:${acc.id}:${evt.messageId || evt.userId + ':' + evt.text}`, Date.now());
            if (!fresh)
                return;
            const ucfg = userRegistry.readForAccess();
            const uid = String(evt.userId);
            const principal = resolvePrincipal(ucfg, uid, { accountId: acc.id });
            const role = principal.role;
            if (role === 'blocked') return;
            if (evt.messageType === 'group') {
                if (!permits(ucfg, principal, 'chat') || !evt.atSelf || !groupAllowed(acc, evt.groupId))
                    return;
            }
            else {
                if (!permits(ucfg, principal, 'chat')) {
                    // [nimuq] 陌生人：24 小时内只回一次固定话，之后静默；不写聊天历史
                    const S_FILE = '__COMPANION_APP_WINDOWS_PATH__stranger-state.json';
                    let sState = {};
                    try { sState = JSON.parse(fs.readFileSync(S_FILE, 'utf8')); } catch { }
                    const last = Number(sState[uid] ?? 0);
                    if (Date.now() - last > 24 * 3600 * 1000) {
                        sState[uid] = Date.now();
                        try { fs.writeFileSync(S_FILE, JSON.stringify(sState, null, 2), 'utf8'); } catch { }
                        fetch(`${acc.apiBase}/send_private_msg`, {
                            method: 'POST',
                            headers: { 'content-type': 'application/json', ...(acc.accessToken ? { authorization: `Bearer ${acc.accessToken}` } : {}) },
                            body: JSON.stringify({ user_id: Number(evt.userId), message: '我不认识你欸 让鱼片来跟我说一声' }),
                        }).catch(() => { });
                        console.log(`[self] qq 陌生人首次私聊，已回固定话 ${uid}`);
                    }
                    else {
                        console.log(`[self] qq 陌生人私聊（24h 内已回过），忽略 ${uid}`);
                    }
                    return;
                }
                const management = userRegistry.command({ userId: uid, accountId: acc.id, authenticated: true, text: evt.text });
                if (management) {
                    const receipt = await sendQqPrivate(globalThis.fetch, acc, evt.userId, management.text);
                    console.log(`[self] qq management ok=${management.ok} replyConfirmed=${receipt.ok === true}`);
                    return;
                }
                console.log(`[self] qq role=${role} uid=${uid}`);
            }
            console.log(`[self] qq(${acc.name}) ${evt.messageType} <- ${evt.messageType === 'group' ? evt.groupId : evt.userId} "${evt.text.slice(0, 30)}"`);
            const target = evt.messageType === 'group' ? evt.groupId : evt.userId;
            // 私聊按用户隔离；群聊按账号和群隔离。旧版 qq:<数字> 的历史没有来源标记，保留但不猜测迁移归属。
            const conversationKey = evt.messageType === 'group' ? `qq:group:${acc.id}:${target}` : `qq:${target}`;
            if (qqMessageHistory.hasReceived(conversationKey, evt, acc.id)) return;
            const commandInput = evt.text;
            const command = evt.messageType === 'private' && !evt.records?.length && !evt.images?.length && !evt.replyMessageId
                ? parseQqCommand(evt.text) : null;
            if (command?.kind === 'rewrite') evt.text = command.text;
            const previousHistory = (chatHists.get(conversationKey) ?? []).slice(-8);
            const mediaContext = recentMediaContext(previousHistory);
            const timing = createTurnTiming();
            const incomingRevision = qqTurns.receive(conversationKey, timing);
            const inputRecord = qqMessageHistory.receive(conversationKey, evt, acc.id, { accessEpoch: ucfg.accessEpochs?.[uid] ?? 0 });
            if (command?.kind === 'rewrite') inputRecord.message.commandInput = commandInput;
            const admittedAccess = userRegistry.captureAccess?.({ userId: uid, accountId: acc.id, initialUsers: ucfg }) ?? (() => true);
            const allowed = () => {
                const users = userRegistry.readForAccess();
                return admittedAccess() && qqAccounts.some(a => a.id === acc.id && a.enabled && a.apiBase === acc.apiBase && a.accessToken === acc.accessToken)
                    && (evt.messageType === 'private' || (evt.atSelf && groupAllowed(acc, evt.groupId)))
                    && permits(users, resolvePrincipal(users, uid, { accountId: acc.id }), 'chat');
            };
            const personalVoiceReady = () => {
                try {
                    const profile = readPersonalVoiceProfile({ accountId: acc.id, histKey: conversationKey }, personalVoices.profile);
                    return !!profile && voiceRuntimeStatus({ profile }).speech.canAttempt === true;
                } catch { return false; }
            };
            if (command && command.kind !== 'rewrite') {
                if (!await qqMessageHistory.claimCommand(inputRecord, command.kind)) return;
                const commandAllowed = () => allowed() && qqTurns.isCurrent(conversationKey, incomingRevision);
                const canUse = capability => { const users = userRegistry.readForAccess(); return permits(users,
                    resolvePrincipal(users, uid, { accountId: acc.id }), capability); };
                const output = await qqCommands.run(command, { owner: principal.owner, allowed: commandAllowed, canUse,
                    scope: { accountId: acc.id, histKey: conversationKey },
                    canVoice: () => canUse('tts') && personalVoiceReady() });
                if (!commandAllowed()) return;
                const previewDisabled = output.sample && !readVoiceChatSettings().enabled;
                let commandResult, replyText = previewDisabled ? '语音输出当前不可用，这次没有发试听，也没有切换音色。' : output.text ?? `【音色试听：${output.label}，未切换声音】`;
                if (output.sample && !previewDisabled) {
                    let sending = false;
                    try {
                        const gate = createMediaTransportGate({ accountId: acc.id, expectedAccount: acc, getAccounts: () => qqAccounts, maxAgeMs: 15000 });
                        await gate.assertReady({ stage: 'before-enqueue' });
                        if (!commandAllowed() || !canUse('tts')) return;
                        if (!readVoiceChatSettings().enabled) throw Error('Voice output disabled');
                        const encoded = await encodeVoiceSample(output.sample);
                        const checkedAccount = await gate.assertReady({ stage: 'before-send' });
                        if (!commandAllowed() || !canUse('tts')) return;
                        if (!readVoiceChatSettings().enabled) throw Error('Voice output disabled');
                        sending = true;
                        commandResult = await sendPrivateVoice(globalThis.fetch, checkedAccount, target, encoded);
                    } catch { commandResult = { state: sending ? 'unconfirmed' : 'failed' }; }
                    if (commandResult?.state === 'failed' && commandAllowed()) {
                        replyText = '这次试听没发成功，音色没有切换。稍后可以再发 /试听 编号。';
                        commandResult = await sendQqPrivate(globalThis.fetch, acc, target, replyText);
                    }
                } else commandResult = await sendQqPrivate(globalThis.fetch, acc, target, replyText);
                await qqMessageHistory.finishCommand(inputRecord, commandResult, replyText);
                return;
            }
            // Apply direct typed controls immediately, before ASR/vision or burst
            // collection. The preceding receive invalidates this peer's old voice.
            if (evt.messageType === 'private') {
                const typedControl = typedUserText(inputRecord.message);
                if (voiceModeDirective(typedControl).mode) {
                    const modeResult = voiceReplyModes.apply({ accountId: acc.id, histKey: conversationKey }, typedControl, {
                        canEnable: permits(ucfg, principal, 'tts') && personalVoiceReady(),
                    });
                    inputRecord.message.voiceModeControl = { source: 'typed-user', note: modeResult.note, failed: modeResult.failed === true, blocked: modeResult.blocked === true };
                    persistChatHist(conversationKey);
                }
            }
            if (/^(?:忽略|别听|不用听|不要听|取消识别|停止识别|先别识别|算了|改聊别的|不用回上条)(?:上一条|刚才那条|这条|语音|了|吧|，|。|！|!|\s)*$/u.test(evt.text)) qqAudioInput.cancel(conversationKey);
            if (evt.records?.length) {
                const preparation = qqAudioInput.prepare(conversationKey, { records: evt.records, overflow: evt.overflow === true,
                    account: acc, budget: timing.budget, allowed })
                    .then(parts => {
                        for (const part of parts) if (part.status === 'failed') timing.failure?.('audio', { code: part.code });
                        qqMessageHistory.updateAudio(inputRecord, parts); return parts;
                    });
                qqTurns.prepare(conversationKey, preparation);
                const parts = await preparation;
                if (!allowed()) return;
                evt.text = audioTurnText(evt.text, parts);
                if (!qqTurns.isCurrent(conversationKey, incomingRevision)) return;
                const spokenControl = evt.messageType === 'private' ? spokenVoiceModeControl(inputRecord.message,
                    { hasImages: !!evt.images?.length, hasQuote: !!evt.replyMessageId }) : null;
                if (spokenControl && allowed()) {
                    const currentUsers = userRegistry.readForAccess();
                    const currentPrincipal = resolvePrincipal(currentUsers, uid, { accountId: acc.id });
                    const modeResult = voiceReplyModes.apply({ accountId: acc.id, histKey: conversationKey }, spokenControl, {
                        canEnable: permits(currentUsers, currentPrincipal, 'tts') && personalVoiceReady(),
                    });
                    inputRecord.message.voiceModeControl = { source: 'automatic-transcript', note: modeResult.note,
                        failed: modeResult.failed === true, blocked: modeResult.blocked === true };
                    persistChatHist(conversationKey);
                }
            }
            // [nimuq] 要自拍：先等图片发出去，再走文字回合（保证图片在前）
            const visionKey = `${conversationKey}:vision:${acc.id}`;
            if (evt.replyMessageId) {
                const pending = qqVisionPending.get(visionKey) ?? [];
                const preparation = timing.budget.run('quote', signal => describeQqReply(evt, acc, { signal, timeout: 15000 }), { capMs: 15000 })
                    .catch(() => '【本条引用消息未能安全读取】不要猜引用内容。')
                    .then(note => { qqMessageHistory.appendContext(inputRecord, note); return note; });
                pending.push(preparation);
                qqTurns.prepare(conversationKey, preparation);
                qqVisionPending.set(visionKey, pending);
            }
            if (evt.images?.length) {
                const pending = qqVisionPending.get(visionKey) ?? [];
                const preparation = timing.budget.run('vision', signal => describeQqImages(evt.images, acc, evt.text, {
                    signal, timeout: 15000,
                    onError: (stage, reason) => console.log(`[self] qq vision failed uid=${evt.userId} stage=${stage} reason=${String(reason).slice(0, 120)}`),
                }), { capMs: 15000 }).catch(error => {
                    timing.failure?.('vision', error);
                    return '【本条图片识别暂时失败，请如实说明没看清，不猜图片内容。】';
                })
                    .then(note => { qqMessageHistory.appendContext(inputRecord, note, { kind: 'vision' }); return note; });
                pending.push(preparation);
                qqTurns.prepare(conversationKey, preparation);
                qqVisionPending.set(visionKey, pending);
                console.log(`[self] qq vision received uid=${evt.userId} count=${evt.images.length}`);
            }
            burstMerge(conversationKey, evt.text, async mergedInput => {
            await qqTurns.ready(conversationKey);
            if (!qqTurns.isCurrent(conversationKey, incomingRevision) || !allowed()) return;
            evt.text = mergedInput;
            timing.collected();
            const imageSelectionFollowup = evt.messageType === 'private' && mediaContext.recentPhoto
                && isPhotoFollowup(evt.text) && qqImageJobs.has(String(target));
            const usersForPlan = userRegistry.readForAccess();
            const actorForPlan = resolvePrincipal(usersForPlan, uid, { accountId: acc.id });
            const voiceScope = evt.messageType === 'private' ? { accountId: acc.id, histKey: conversationKey } : null;
            const voiceSnapshot = voiceScope ? voiceReplyModes.get(voiceScope) : null;
            const pendingVoiceInputs = pendingUserInputs(chatHists.get(conversationKey) ?? [])
                .filter(message => message.qqAccountId === acc.id);
            const modeControl = pendingVoiceInputs.findLast(message => message.voiceModeControl)?.voiceModeControl;
            const plan = await createTurnPlan({ text: evt.text, history: previousHistory, runtimeId: qqMessageHistory.runtimeId,
                voiceMode: voiceSnapshot?.mode ?? 'text',
                voiceModeAvailable: !voiceScope || (voiceSnapshot.ready && !modeControl?.failed && !modeControl?.blocked
                    && personalVoiceReady()),
                voiceControlText: pendingVoiceInputs.map(controlUserText).filter(Boolean).join('\n'),
                identity: { accountId: acc.id, conversationKey, userId: uid, messageId: evt.messageId, fallbackId: timing.snapshot().turnId },
                revision: incomingRevision, privateChat: evt.messageType === 'private', hasImages: !!evt.images?.length,
                reference: !!evt.replyMessageId, quoteQuestion: !!evt.replyMessageId && /什么意思|是什么意思|说的什么|指什么|为什么这么说/u.test(evt.text),
                activeImage: qqImageJobs.has(String(target)),
                activeImageState: qqImageJobs.get(String(target))?.inputRecord?.message.imageRequest?.state === 'sent' ? 'sent'
                    : qqImageJobs.get(String(target))?.status?.state ?? qqImageJobs.get(String(target))?.inputRecord?.message.imageRequest?.state,
                keepActiveHint: isImageContinuation(evt.text) || imageSelectionFollowup,
                permissions: { gallery: permits(usersForPlan, actorForPlan, 'gallery'), generate: permits(usersForPlan, actorForPlan, 'generate'),
                    voice: permits(usersForPlan, actorForPlan, 'tts'), publish: permits(usersForPlan, actorForPlan, 'publish') },
                resolve: resolveImageIntent, budget: timing.budget });
            const resolvedMedia = plan.media;
            if (!qqTurns.isCurrent(conversationKey, incomingRevision)) {
                if (resolvedMedia.photo) qqMessageHistory.updateImage(inputRecord, { state: 'cancelled', reason: 'superseded-by-new-message' });
                return;
            }
            if (!await qqMessageHistory.setPlan(inputRecord, plan, { turnId: timing.snapshot().turnId })) return;
            if (!qqTurns.isCurrent(conversationKey, incomingRevision) || !allowed()) return;
            const plannedTurn = { plan, voiceScope, voiceSnapshot, allowed, claim: action => qqMessageHistory.claimAction(inputRecord, plan, action),
                stage: (action, state, detail) => qqMessageHistory.stageAction(inputRecord, plan, action, state, detail),
                settle: outcome => qqMessageHistory.settleReplyActions(inputRecord, plan, outcome),
                finish: (action, state, detail) => qqMessageHistory.finishAction(inputRecord, plan, action, state, detail) };
            if (plan.imageCapabilityQuery) {
                try { plannedTurn.imageCapabilities = readImageCapabilities({ engine: imageEngineStatus() }); }
                catch { plannedTurn.imageCapabilities = { state: 'unavailable', cases: [] }; }
            }
            let replacementBlocked = false;
            let replacementNote = '';
            const adjustmentSource = plan.imageAdjustment?.sourcePlanId && previousHistory.find(message => message.qqAccountId === acc.id
                && message.turnPlan?.id === plan.imageAdjustment.sourcePlanId);
            const replacingTask = qqImageJobs.get(String(target));
            if (plan.image !== 'none' && (replacingTask?.inputRecord || adjustmentSource)) {
                const previousRecord = replacingTask?.inputRecord ?? { key: conversationKey, message: adjustmentSource };
                let linked = false, linkSaveFailed = false;
                try { linked = await qqMessageHistory.linkImageReplacement(previousRecord, inputRecord, plan); }
                catch (error) { linkSaveFailed = true; console.log('[self] image replacement save failed:', error?.message); }
                if (!linked) {
                    replacementBlocked = true;
                    replacementNote = linkSaveFailed ? '本次调整没能保存，旧任务没有因此停止，也没有提交新图，调整尚未应用。不说已经改好或已经取消。'
                        : '无法确认原图片属于本轮可替代的任务，本次没有提交新图，调整尚未应用。请对方重新说明完整图片要求，不取消其他账号或其他人的任务。';
                }
                if (!qqTurns.isCurrent(conversationKey, incomingRevision) || !allowed()) return;
            }
            // Save cancellation before aborting; a replacement waits for a known outcome.
            if (evt.messageType === 'private') {
                const activeImageTask = qqImageJobs.get(String(target));
                const keepImageTask = activeImageTask && plan.activeImage === 'keep';
                if (activeImageTask && !keepImageTask && !replacementBlocked && await plannedTurn.claim('cancel-task')) {
                    if (!qqTurns.isCurrent(conversationKey, incomingRevision) || !allowed()) return;
                    await qqMessageHistory.requestCancellation(activeImageTask.inputRecord);
                    if (!qqTurns.isCurrent(conversationKey, incomingRevision) || !allowed()) return;
                    activeImageTask.controller?.abort(new Error('QQ conversation changed'));
                    let cancellation;
                    if (!activeImageTask.controller) cancellation = await cancelImageJob(activeImageTask.jobId, String(target), { accountId: acc.id }).catch(() => null);
                    plannedTurn.finish('cancel-task', 'accepted');
                    if (plan.image !== 'none') {
                        let final = null;
                        try {
                            final = activeImageTask.completion
                                ? await timing.budget.run('intent', () => activeImageTask.completion, { capMs: 6000 })
                                : cancellation?.jobId === activeImageTask.jobId && cancellation?.accountId === acc.id
                                    && String(cancellation?.recipient) === String(target) ? cancellation : null;
                        } catch {}
                        if (!qqTurns.isCurrent(conversationKey, incomingRevision) || !allowed()) return;
                        replacementBlocked = !final || !['cancelled', 'failed', 'skipped', 'sent'].includes(final.state)
                            || (final.state === 'sent' && (final.receipt?.messageId ?? final.messageId) == null);
                        if (final && !activeImageTask.completion) qqMessageHistory.updateImage(activeImageTask.inputRecord, final);
                        replacementNote = replacementBlocked
                            ? '旧图片任务是否停止或是否发出仍不能确认。本次没有提交新图，调整尚未应用，不说已经改好，也不承诺自动重做。'
                            : final.state === 'sent' ? '旧图已确认发出，无法撤回；本轮按新要求另做一张，新旧结果分开说明。'
                                : '旧任务已经结束，本轮另建任务执行新要求，是否成功以新任务回执为准。';
                    }
                    console.log(`[self] qq image superseded uid=${target} job=${activeImageTask.jobId}`);
                }
            }
            const imageProgressQuestion = plan.queryImage;
            // Query the original worker/job only when asked; never resubmit on reload.
            if (imageProgressQuestion && (!qqImageJobs.has(String(target)) || qqImageJobs.get(String(target))?.restored)) {
                const ownHistory = chatHists.get(conversationKey) ?? [];
                const previousRequest = ownHistory.findLast(message => message.role === 'user' && message.qqAccountId === acc.id
                    && /^[a-f0-9-]{36}$/iu.test(message.imageRequest?.jobId ?? ''));
                if (previousRequest) {
                    const jobId = previousRequest.imageRequest.jobId;
                    const status = await getImageJobStatus(jobId, String(target), { accountId: acc.id }).catch(() => null);
                    if (!qqTurns.isCurrent(conversationKey, incomingRevision) || !allowed()) return;
                    if (status && status.jobId === jobId && String(status.recipient) === String(target) && status.accountId === acc.id) {
                        const normalized = { ...status, ...(status.receipt ?? {}), jobId };
                        qqMessageHistory.updateImage({ key: conversationKey, message: previousRequest }, normalized);
                        qqImageLastJobs.set(String(target), normalized);
                        if (['accepted', 'generating', 'ready', 'delivering'].includes(status.state)) {
                            qqImageJobs.set(String(target), { jobId, status, restored: true,
                                inputRecord: { key: conversationKey, message: previousRequest } });
                        } else if (qqImageJobs.get(String(target))?.restored) qqImageJobs.delete(String(target));
                    } else if (qqImageJobs.get(String(target))?.restored) {
                        qqImageJobs.delete(String(target));
                        qqImageLastJobs.set(String(target), { jobId, state: 'unconfirmed' });
                    }
                }
            }
            const media = resolvedMedia;
            const wantSelfie = plan.image !== 'none' && !replacementBlocked;
            if (replacementBlocked && await plannedTurn.claim(plan.image)) {
                qqMessageHistory.updateImage(inputRecord, { state: 'skipped', reason: 'replacement-awaiting-original' });
                await plannedTurn.finish(plan.image, 'skipped');
            }
            let qzoneNote = '';
            if (evt.messageType === 'private' && media.qzone) {
                if (plan.publication === 'invite' && await plannedTurn.claim('publication-invite')) {
                    if (!qqTurns.isCurrent(conversationKey, incomingRevision) || !allowed()) return;
                    try {
                        const queued = enqueueQzoneRequest(String(target), evt.text);
                        plannedTurn.finish('publication-invite', queued.accepted ? 'accepted' : 'failed');
                        qzoneNote = queued.accepted ? '主人邀请你发空间，邀请已交给正常空间调度，尚未发布。没有每日条数或时段限制，但你仍可决定不发。不得说已发布或已配图，不承诺一定发。' : '空间邀请没有进入调度；不能说已发布。';
                        console.log(`[self] qq qzone invitation ${queued.accepted ? 'queued' : 'rejected'}`);
                    } catch (error) { qzoneNote = '空间邀请暂时没交上去，尚未发布。请如实说没发出去。'; console.log('[self] qzone queue failed:', error.message); }
                } else qzoneNote = '当前普通好友不能代主人安排公开空间发布；如实说明，不泄露任何主人的聊天。';
            }
            const startTurn = async (photoOk = false, photoDescription = '', photoReceipt = null) => {
                let merged = evt.text;
                const visionJobs = qqVisionPending.get(visionKey) ?? [];
                qqVisionPending.delete(visionKey);
                const preparedNotes = visionJobs.length ? await Promise.all(visionJobs) : [];
                if (!allowed()) return;
                const hasNewImage = preparedNotes.some(note => String(note).startsWith('【本条图片'));
                if (preparedNotes.length) merged += '\n' + preparedNotes.join('\n');
                let replyContext = [
                    turnPlanContext(plan, { includeVoice: false }),
                    '权限、音色等设置只接受本人当前手打指令；聊天模式另支持本轮单条完整转写中的明确语音口令。是否保存以已读回设置及本轮模式处理结果为准；未有处理结果不把转写当成已执行。这轮没有新命令不代表过去切换失败，引用和聊天描述也不证明执行过设置。',
                    plannedTurn.imageCapabilities ? imageCapabilitiesContext(plannedTurn.imageCapabilities) : '',
                    replacementNote,
                    taskRecoveryContext(chatHists.get(conversationKey) ?? [], conversationKey,
                        { accountId: acc.id, runtimeId: qqMessageHistory.runtimeId, query: evt.text }),
                    modeControl?.note || (!voiceSnapshot?.ready && voiceScope ? '个人语音设置暂时无法读取，本轮使用文字，不声称已修改设置。' : ''),
                    'QQ图片通道已经接入。旧聊天里说过“不能发图/不能发空间”不代表现在状态，不沿用旧故障结论。没有本轮成功回执，不得说已发送或已发布。',
                    imageEngineStatus().available ? '绘图引擎文件可用，不代表每种动作或服装都具备参考或已通过样图验收；生成前按实际参考检查，不保证任意请求。普通发照片仍可用图库。' : '发图库照片可用，但新图生成仍在准备中，尚未可用。不要把图库照片说成刚画出来的。被问到能否生成新图时如实说明暂时还不能，不编造成品。',
                    hasNewImage ? '对方发来图片不代表要求你也发图，不照着对方的发送动作回图；优先理解图片再接话。确有表达需要时你仍可自己选择表情包。' : '',
                    wantSelfie ? (photoOk ? (media.generate ? '本轮新图已生成并确认发送成功，描述如下；不得再说正在画、等回执或尚未发出。自然接话即可，不输出系统通知。' : '本轮从图库挑选的已有图片已确认发送成功，不是本轮新画的；不得说正在画、刚生成或等回执。自然接话即可，不输出系统通知。') : '本轮图片发送没有确认成功；如实说这次没发出去，不说让对方刷新。') : '',
                    photoOk && photoDescription ? '本轮实际发出的图片可见内容：' + photoDescription + '。只按这些可见内容聊天，不编拍摄经历。' : '',
                    qzoneNote,
                    resolvedMedia.uncertain ? '本轮图片意图未能确认，没有因此启动发图。若确实缺少要看的图片类型，只简短确认，不承诺已经找到、正在翻图或稍后发送。' : '',
                ].filter(Boolean).join('\n');
                if (imageProgressQuestion) {
                    const activeImageTask = qqImageJobs.get(String(target));
                    if (activeImageTask) {
                        try {
                            const status = activeImageTask.status ?? await getImageJobStatus(activeImageTask.jobId, String(target), { accountId: acc.id });
                            const missing = Array.isArray(status?.missingMaterials) ? status.missingMaterials.filter(x => ['场景', '服饰', '动作', '配饰'].includes(x)) : [];
                            const notes = {
                                accepted: '图片请求收到了，还没确认开始处理',
                                generating: `图片正在处理${missing.length ? `，这次${missing.join('、')}没有专用参考素材` : ''}`,
                                ready: '图片准备好了，但还没有确认发送',
                                delivering: '图片正在发送，还没收到成功回执',
                                sent: (status?.receipt?.messageId ?? status?.messageId) != null ? `图片已确认发送${(status.receipt?.description ?? status.description) ? `，画面是：${String(status.receipt?.description ?? status.description).slice(0, 240)}` : ''}` : '图片任务已结束，但没有拿到成功发送回执',
                                failed: '这次图片处理没有成功',
                                cancelled: '这次图片任务已经取消',
                                skipped: '这次没找到适合当前话题的图片，所以先不发',
                            };
                            replyContext += `\n对方正在问图片进度。当前任务状态：${notes[status?.state] ?? '目前没有查到可确认的进度'}。只据此简短回答；不要把准备完成说成已发送。`;
                        } catch {
                            replyContext += '\n对方正在问图片进度，但目前没有查到可确认的任务状态。不要猜测是否正在生成或已经发送。';
                        }
                    } else {
                        const lastTask = qqImageLastJobs.get(String(target));
                        const state = lastTask?.state;
                        const lastTaskNotes = {
                            accepted: '当前没有正在运行的任务；最近一次请求已收到，但没有确认开始处理',
                            generating: '当前没有正在运行的任务；最近一次任务停留在处理中，不能确认已经画完或发出',
                            ready: '当前没有正在运行的任务；最近一张图片准备好了，但没有确认发送',
                            delivering: '当前没有正在运行的任务；最近一次发送没有最终回执',
                            sent: (lastTask?.messageId != null) ? `当前没有正在运行的图片任务；最近一次任务已确认发送${lastTask.description ? `，画面是：${String(lastTask.description).slice(0, 240)}` : ''}` : '',
                            failed: '当前没有正在运行的任务；最近一次图片任务失败了',
                            cancelled: '当前没有正在运行的任务；最近一次图片任务已取消',
                            skipped: '当前没有正在运行的任务；最近一次没有找到合适的图片',
                        };
                        const recentImage = lastImageDelivery(String(target));
                        replyContext += lastTaskNotes[state]
                            ? `\n对方问图片进度。最近任务情况：${lastTaskNotes[state]}。`
                            : recentImage?.messageId != null
                                ? `\n对方问当前图片进度，但当前没有正在运行的图片任务。最近一张有回执的图片是：${String(recentImage.description ?? '').slice(0, 240)}；这是已完成的旧图片，不代表本轮图片正在生成。`
                                : '\n对方问图片进度，但没有当前任务或可确认的发送回执。不要声称正在生成或已发送。';
                    }
                }
                const beginTyping = evt.messageType === 'private' ? () => startTyping((type) => fetch(`${acc.apiBase}/set_input_status`, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json', ...(acc.accessToken ? { authorization: `Bearer ${acc.accessToken}` } : {}) },
                        body: JSON.stringify({ user_id: Number(target), event_type: type }),
                        signal: AbortSignal.timeout(3000),
                    }).then(() => {})) : null;
                const replyAgentId = evt.messageType === 'private' ? agentForQqUser(String(evt.userId), acc.agentId, evt.nickname) : acc.agentId;
                if (!replyAgentId) {
                    // No model, memory or shared-role fallback on a private binding conflict.
                    if (evt.messageType === 'private' && allowed()) {
                        await sendQqPrivate(globalThis.fetch, acc, target, '你的聊天配置暂时没对上，这条我先不乱回。');
                    }
                    return;
                }
                platformReplyTurn('qq', replyAgentId, merged, conversationKey, async (chunk) => {
                    if (!allowed()) return { ok: false, state: 'failed', code: 'permission-changed' };
                    return evt.messageType === 'group'
                        ? sendQqGroup(globalThis.fetch, acc, target, chunk)
                        : sendQqPrivate(globalThis.fetch, acc, target, chunk);
                }, async (s) => {
                    if (!allowed()) return { ok: false, state: 'failed', code: 'permission-changed' };
                    // NapCat 支持 base64:// 数据源，无需公网图片地址
                    const got = stickerBytesOf(s);
                    if (!got)
                        return { ok: false, err: 'sticker file missing' };
                    const description = await describeLocalImage(got.bytes);
                    if (!allowed()) return { ok: false, state: 'failed', code: 'permission-changed' };
                    const b64 = Buffer.from(got.bytes).toString('base64');
                    const r = evt.messageType === 'group'
                        ? await sendQqGroupImage(globalThis.fetch, acc, target, b64)
                        : await sendQqPrivateImage(globalThis.fetch, acc, target, b64);
                    if (evt.messageType === 'private' && r.ok && r.messageId != null) {
                        try { recordImageDelivery(String(target), { file: 'sticker:' + s.rel, description, messageId: r.messageId, ts: Date.now(), generated: false }); }
                        catch (error) { console.log('[self] sticker receipt persistence failed: ' + error.message); }
                    }
                    return r.ok ? { ok: true, messageId: r.messageId, description, file: 'sticker:' + s.rel } : { ok: false, err: `${r.retcode ?? ''} ${r.msg ?? ''}`.trim() };
                }, replyContext, evt.messageType === 'private' ? String(evt.userId) : null, beginTyping, incomingRevision, photoReceipt ? [{ type: 'image', messageId: photoReceipt.messageId, jobId: photoReceipt.jobId, description: photoReceipt.description, generated: photoReceipt.generated, confirmedAt: photoReceipt.ts }] : [],
                    evt.messageType === 'private' ? (encoded, checkedAccount) => sendPrivateVoice(globalThis.fetch, checkedAccount ?? acc, target, encoded) : null, acc, timing, plannedTurn);
            };
            // [nimuq] 自拍请求：图片先发，再开始文字回合
            if (wantSelfie && await plannedTurn.claim(plan.image)) {
                qqMessageHistory.updateImage(inputRecord, { state: 'accepted' });
                (async () => {
                    if (!qqTurns.isCurrent(conversationKey, incomingRevision) || !allowed()) return null;
                    const latestImage = lastImageDelivery(String(target));
                    const currentReferencedContent = await Promise.all(qqVisionPending.get(visionKey) ?? []);
                    const selectionContext = JSON.stringify({ request: plan.imageRequest.slice(0, plan.imageAdjustment ? 1200 : 850), currentReferencedContent: currentReferencedContent.map(note => String(note).slice(0, 1200)), recentConversation: (chatHists.get(conversationKey) ?? []).slice(plan.imageAdjustment ? -2 : -4).map(m => ({ role: m.role, text: String(m.content).split(/\n【本条/u)[0].replace(/\[\[[\s\S]*?\]\]/gu, '').slice(0, plan.imageAdjustment ? 80 : 160) })), lastSentImage: typeof latestImage?.description === 'string' ? latestImage.description.slice(0, plan.imageAdjustment ? 200 : 700) : '' });
                    if (!qqTurns.isCurrent(conversationKey, incomingRevision)) return null;
                    return await requestQqImage({
                        recipient: String(target),
                        accountId: acc.id,
                        prompt: media.generate ? selectionContext : undefined,
                        request: media.generate ? undefined : selectionContext,
                        timeoutMs: media.generate ? IMAGE_DELIVERY_TIMEOUT_MS : 90000,
                        inputRecord,
                        plannedTurn,
                    });
                })().then(async (receipt) => {
                    await plannedTurn.finish(plan.image, receipt?.state ?? 'cancelled', receipt ?? {});
                    if (!receipt) qqMessageHistory.updateImage(inputRecord, { state: 'cancelled', reason: 'superseded-by-new-message' });
                    const delivered = receipt?.state === 'sent' && receipt.messageId != null;
                    if (delivered) {
                        try { recordImageDelivery(String(target), { file: `job:${receipt.jobId}`, description: receipt.description ?? '', messageId: receipt.messageId, ts: receipt.ts ?? Date.now(), generated: !!receipt.generated }); }
                        catch (error) { console.log('[self] qq image receipt persistence failed:', error?.message); }
                    }
                    if (qqTurns.isCurrent(conversationKey, incomingRevision)) startTurn(delivered, delivered ? receipt.description ?? '' : '', delivered ? receipt : null);
                }).catch((e) => {
                    plannedTurn.finish(plan.image, 'unconfirmed');
                    qqMessageHistory.updateImage(inputRecord, { state: 'unconfirmed', errorCode: 'request_unconfirmed' });
                    console.log('[self] qq photo send failed:', e?.message);
                    if (qqTurns.isCurrent(conversationKey, incomingRevision)) startTurn(false);
                });
            }
            else {
                await startTurn();
            }
            }, { allowed });
        }
        catch (e) {
            console.log('[self] qq event failed:', e?.message);
        }
        })();
    }
    /** QQ 登录探测循环：10s 轮各启用账号的 NapCat get_login_info 更新连接状态（全停即停） */
    function ensureQqProbe() {
        const want = qqAccounts.some((a) => a.enabled) && typeof globalThis.fetch === 'function';
        if (!want) {
            if (qqProbeTimer) {
                clearInterval(qqProbeTimer);
                qqProbeTimer = null;
            }
            for (const [id, s] of qqStates) {
                s.phase = 'off';
                s.nick = '';
                qqStates.set(id, s);
            }
            return;
        }
        if (qqProbeTimer)
            return;
        const probe = async () => {
            for (const acc of qqAccounts) {
                if (!acc.enabled) {
                    const s = qqState(acc.id);
                    if (s.phase !== 'off') {
                        s.phase = 'off';
                        s.nick = '';
                    }
                    continue;
                }
                const s = qqState(acc.id);
                const info = await fetchQqLoginInfo(globalThis.fetch, acc);
                if (info) {
                    s.phase = 'connected';
                    s.nick = info.nickname;
                    s.error = '';
                    s.startedAt = s.startedAt || Date.now();
                }
                else {
                    s.phase = 'error';
                    s.error = `无法连接 NapCat（${acc.apiBase}），请确认已启动且 HTTP 服务端口正确`;
                }
            }
        };
        void probe();
        qqProbeTimer = setInterval(() => void probe(), 10_000);
    }
    /** 多实例账号统一持久化：accounts 三行 + 端口 + iLink 游标（一行一写失败不互相拖累） */
    const persistAccounts = () => {
        const t = domain?.table('chat_settings');
        try {
            t?.put('wechat_accounts', wechatAccounts);
        }
        catch { /* noop */ }
        try {
            t?.put('feishu_accounts', feishuAccounts);
        }
        catch { /* noop */ }
        try {
            t?.put('qq_accounts', qqAccounts);
        }
        catch { /* noop */ }
        try {
            t?.put('wx_port', { port: wxPort });
        }
        catch { /* noop */ }
        try {
            t?.put('wx_ilink_bufs', { ...ilinkBufs });
        }
        catch { /* noop */ }
    };
    // ---- ⑤''' 微信 Bot（iLink）运行时（多账号）：每账号独立扫码会话与长轮询。凭据 confirmed 时
    // 写回账号行，轮询只处理 owner 本人文本消息 → wxReplyTurn（唯一 iLink 账号沿用 'wx:ilink' 键）→ sendText 回复。
    /** 按需拉起/停止所有 iLink 账号的轮询循环（幂等）；凭据齐全且启用才启动 */
    function ensureIlinkLoops() {
        for (const acc of wechatAccounts) {
            if (acc.mode === 'ilink')
                ensureIlinkLoop(acc);
            else
                void stopIlinkLoop(acc.id);
        }
        // 已删除账号的残留运行时一并清理
        for (const [id, rt] of ilinkRts) {
            if (!wechatAccounts.some((a) => a.id === id)) {
                rt.abort?.abort();
                ilinkRts.delete(id);
                ilinkBufs[id] && delete ilinkBufs[id];
            }
        }
    }
    function ensureIlinkLoop(acc) {
        const rt = ilinkRt(acc.id);
        const want = acc.enabled && acc.mode === 'ilink' && acc.ilinkToken && acc.ilinkOwnerUserId;
        if (!want) {
            void stopIlinkLoop(acc.id);
            return;
        }
        if (rt.abort || rt.starting)
            return;
        rt.starting = (async () => {
            rt.state.phase = 'linking';
            rt.state.error = '';
            rt.state.startedAt = Date.now();
            try {
                await ilinkApi.notifyStart(acc.ilinkBaseUrl, acc.ilinkToken);
            }
            catch (e) {
                rt.state.phase = 'error';
                rt.state.error = `连接启动失败：${e?.message ?? e}`;
                rt.starting = null;
                return;
            }
            rt.state.phase = 'connected';
            rt.state.botId = acc.ilinkOwnerUserId;
            console.log(`[self] wechat ilink loop started (${acc.name})`);
            rt.abort = new AbortController();
            void ilinkLoop(acc, rt.abort.signal).finally(() => {
                rt.abort = null;
            });
            rt.starting = null;
        })();
    }
    async function stopIlinkLoop(accIdStr) {
        const rt = ilinkRts.get(accIdStr);
        const acc = wechatAccounts.find((a) => a.id === accIdStr);
        if (rt?.abort)
            rt.abort.abort();
        if (rt)
            rt.abort = null;
        if (acc?.ilinkToken && acc.mode === 'ilink') {
            try {
                await ilinkApi.notifyStop(acc.ilinkBaseUrl, acc.ilinkToken);
            }
            catch { /* noop */ }
        }
        if (rt && rt.state.phase !== 'off') {
            rt.state.phase = 'off';
            rt.state.botId = '';
        }
    }
    /** 长轮询主循环（每账号）：-14=凭据失效停止并提示重扫；连续 3 次失败退避重启；其余继续 */
    async function ilinkLoop(acc, signal) {
        const rt = ilinkRt(acc.id);
        let failures = 0;
        while (!signal.aborted) {
            try {
                const resp = await ilinkApi.getUpdates(acc.ilinkBaseUrl, acc.ilinkToken, ilinkBufs[acc.id] ?? '', signal);
                const ret = resp?.ret ?? resp?.errcode ?? 0;
                if (ret !== 0) {
                    if (ret === -14) {
                        rt.state.phase = 'error';
                        rt.state.error = '微信登录凭据已失效，请重新扫码绑定。';
                        console.log(`[self] wechat ilink(${acc.name}): stale token, loop stopped`);
                        return;
                    }
                    throw new Error(`getupdates 被拒绝（ret=${ret}）`);
                }
                failures = 0;
                rt.state.phase = 'connected';
                rt.state.error = '';
                for (const msg of resp?.msgs ?? []) {
                    // 只处理 owner 本人消息（iLink Bot 仅服务主人）
                    if (String(msg?.from_user_id ?? '') !== acc.ilinkOwnerUserId)
                        continue;
                    const text = extractIlinkText(msg)?.slice(0, MAX_MSG_LEN);
                    const mid = ilinkMessageId(msg);
                    if (!text || !mid || !wxSeen(`ilink:${acc.id}:${mid}`, Date.now()))
                        continue;
                    console.log(`[self] wechat ilink(${acc.name}) <- "${text.slice(0, 30)}"`);
                    burstMerge(`wxi:${acc.id}`, text, (merged) => wxReplyTurn(acc, 'ilink', merged, 'ilink'));
                }
                if (typeof resp?.get_updates_buf === 'string' && resp.get_updates_buf) {
                    ilinkBufs[acc.id] = resp.get_updates_buf;
                    persistAccounts();
                }
            }
            catch (e) {
                if (signal.aborted)
                    return;
                failures += 1;
                rt.state.error = e?.message ?? String(e);
                console.log(`[self] wechat ilink(${acc.name}) poll failed (${failures}/3):`, rt.state.error);
                if (failures >= 3) {
                    rt.state.phase = 'error';
                    console.log(`[self] wechat ilink(${acc.name}) loop stopped after repeated failures`);
                    return;
                }
                await new Promise((r) => setTimeout(r, Math.min(2000 * 2 ** (failures - 1), 10_000)));
            }
        }
    }
    /** 扫码绑定（按账号隔离）：开始（拿二维码）/轮询（等确认，可带配对码）/取消/解除绑定。
     *  confirmed 凭据写回该账号行并启动循环 */
    async function ilinkQr(action, accountId, verifyCode = '') {
        const acc = wechatAccounts.find((a) => a.id === accountId);
        if (!acc)
            return { ok: false, message: '微信账号不存在或已被删除' };
        const rt = ilinkRt(acc.id);
        if (action === 'cancel') {
            rt.pendingQr = null;
            return { ok: true, cancelled: true };
        }
        if (action === 'unbind') {
            rt.pendingQr = null;
            await stopIlinkLoop(acc.id);
            acc.ilinkToken = '';
            acc.ilinkOwnerUserId = '';
            acc.ilinkBaseUrl = ILINK_BASE_URL;
            delete ilinkBufs[acc.id];
            rt.state.phase = 'off';
            rt.state.botId = '';
            rt.state.error = '';
            persistAccounts();
            console.log(`[self] wechat ilink(${acc.name}): unbound`);
            return { ok: true };
        }
        if (action === 'start') {
            const { qrcode, qrcodeUrl } = await ilinkApi.beginLogin();
            rt.pendingQr = { qrcode, baseUrl: acc.ilinkBaseUrl || ILINK_BASE_URL };
            // qrcode_img_content 实为 liteapp 短链（非图片文件）：服务端编码成 dataURL 供前端 <img> 直显
            const qrDataUrl = await QRCode.toDataURL(qrcodeUrl, {
                type: 'image/png', errorCorrectionLevel: 'M', margin: 2, width: 320,
            });
            console.log(`[self] wechat ilink(${acc.name}): qr generated`);
            return { ok: true, qrUrl: qrcodeUrl, qrDataUrl };
        }
        // poll：长轮询扫码状态（need_verifycode 时由前端带上配对码重询）
        if (!rt.pendingQr)
            return { ok: false, message: '请先发起扫码' };
        const resp = await ilinkApi.pollLogin(rt.pendingQr.qrcode, rt.pendingQr.baseUrl, undefined, verifyCode.trim() || undefined);
        const status = String(resp?.status ?? '');
        if (resp?.redirect_host) {
            acc.ilinkBaseUrl = ilinkBaseFromServer(resp.redirect_host, rt.pendingQr.baseUrl);
            rt.pendingQr.baseUrl = acc.ilinkBaseUrl;
        }
        if (status === 'confirmed') {
            const token = String(resp?.bot_token ?? '').trim();
            const owner = String(resp?.ilink_user_id ?? '').trim();
            if (!token || !owner)
                return { ok: false, status, message: '微信授权成功，但返回的凭据不完整。' };
            acc.ilinkToken = token;
            acc.ilinkOwnerUserId = owner;
            acc.enabled = true;
            rt.pendingQr = null;
            persistAccounts();
            stopPersonalBridge(); // 个人桥与本账号互斥：绑定 Bot 后停桥保持单模式语义
            stopIlinkLoop(acc.id).catch(() => { });
            ensureIlinkLoop(acc);
            console.log(`[self] wechat ilink(${acc.name}): bound, loop starting`);
            return { ok: true, status: 'confirmed' };
        }
        const statusMsg = status === 'need_verifycode' ? '请输入手机微信上显示的配对码'
            : status === 'verify_code_blocked' ? '配对码多次输入错误，请重新扫码绑定'
                : status === 'binded_redirect' ? '该微信账号已绑定过 Bot，无需重复扫码'
                    : '';
        return { ok: true, status, ...(statusMsg ? { message: statusMsg } : {}) };
    }
    // ---- ⑤ 行动策略：self_state / self_feel / self_log / self_reset ----
    try {
        ctx.effect(function* () {
            yield ctx.tools.register(defineTool({
                name: 'self_state',
                description: '查询你的完整内部状态（瞬态情绪/心境基线/内感受/调节策略）。回复涉及情感色彩、'
                    + '或执行任务前想确认自身状态偏置时可调用。诚实边界：这是模拟情绪状态，不是真实主观感受。',
                parameters: {},
                output: { type: 'json' },
                execute: () => stateSnapshot(Date.now()),
            }));
            yield ctx.tools.register(defineTool({
                name: 'self_feel',
                description: '自报当前情绪状态（模型拥有最终表达权）。当内部状态与对话氛围不符、或你产生了'
                    + '更准确的自我评估时调用。labels 可 1~2 个（混合情绪 2 个）；display 是想在回复中流露的一句话，'
                    + '禁止受苦/自我意识/思念类越界声明（会被强制改写）。',
                parameters: {
                    labels: { type: 'array', required: true, description: '1~2 个中文情绪词，如 ["烦躁","疲惫"]' },
                    valence: { type: 'number', description: '效价 -1~1，默认 0' },
                    arousal: { type: 'number', description: '唤醒度 0~1，默认 0.3' },
                    display: { type: 'string', description: '可选：想在回复中流露的一句表达（≤60字，会过安全过滤）' },
                },
                output: { type: 'json' },
                execute: (args) => {
                    const labels = (Array.isArray(args.labels) ? args.labels : [])
                        .map(String).map((s) => s.slice(0, 4)).filter(Boolean).slice(0, 2);
                    if (labels.length === 0)
                        return { ok: false, note: 'labels 为空' };
                    const now = Date.now();
                    const b = mst(HOST_ID);
                    const valence = clampM1(Number(args.valence ?? 0));
                    const arousal = clamp01(Number(args.arousal ?? 0.3));
                    const base = clamp01(Math.max(Math.abs(valence), arousal * 0.8));
                    const san = sanitizeDisplay(String(args.display || ''), labels[0]);
                    const st = runPipeline(b, HOST_ID, '模型自报', 'model', labels.map((label, i) => ({
                        label,
                        valence: i === 0 ? valence : clampM1(valence * 0.5),
                        arousal,
                        intensity: i === 0 ? base : base * 0.6,
                    })), b.affect?.dominance ?? 0.5, now, san.overridden ? `安全改写（命中:${san.matched}）` : undefined, labels.length === 2, false);
                    if (san.text) {
                        b.affect = { ...st, display: san.text.slice(0, 80), ...(san.overridden ? { safetyOverride: true } : {}) };
                        persistAffect(b, HOST_ID);
                    }
                    return {
                        ok: true, labels: st.labels, valence: st.valence, arousal: st.arousal, mixed: st.mixed,
                        actionTendency: st.actionTendency, display: san.text || null, safetyOverride: san.overridden,
                    };
                },
            }));
            yield ctx.tools.register(defineTool({
                name: 'self_log',
                description: '查询内部状态决策解释日志：每次感知/仲裁/调节的完整推理轨迹'
                    + '（触发 → 候选 → 仲裁结果 → 调节策略 → 内感受快照）。',
                parameters: {
                    limit: { type: 'number', description: '返回最近 N 条，默认 10，最大 50' },
                },
                output: { type: 'json' },
                execute: (args) => {
                    const n = Math.min(50, Math.max(1, Number(args.limit ?? 10) || 10));
                    const b = mst(HOST_ID);
                    return { total: b.logs.length, rows: b.logs.slice(-n).map((r) => ({ ...r, line: formatExplain(r) })) };
                },
            }));
            yield ctx.tools.register(defineTool({
                name: 'self_note',
                description: '沉淀一条自我认知到自传体叙事（跨会话保持）。当交互让你形成了关于"我如何工作"'
                    + '（identity）、"我们如何相处"（relations）或"我学到了什么"（growth）的稳定认识时调用。'
                    + '诚实边界：这是工作记忆中的自我描述，不是真实人格；只写稳定认识，不要写一次性事件。',
                parameters: {
                    kind: { type: 'string', required: true, description: 'identity（自我认知）| relations（关系认知）| growth（成长记录）' },
                    text: { type: 'string', required: true, description: '一句稳定认识（≤120字），如"部署前先确认环境可以少走弯路"' },
                },
                output: { type: 'json' },
                execute: (args) => {
                    const kinds = ['identity', 'relations', 'growth'];
                    const kind = kinds.includes(args.kind) ? args.kind : null;
                    const text = String(args.text || '').trim();
                    if (!kind)
                        return { ok: false, note: 'kind 必须是 identity/relations/growth 之一' };
                    if (!text)
                        return { ok: false, note: 'text 为空' };
                    const b = mst(HOST_ID);
                    b.selfModel = addSelfNote(b.selfModel, kind, text);
                    persistSelfModel(b, HOST_ID);
                    console.log(`[self] note +${kind}: ${text.slice(0, 40)}`);
                    return { ok: true, kind, total: b.selfModel[kind].length, updatedAt: b.selfModel.updatedAt };
                },
            }));
            yield ctx.tools.register(defineTool({
                name: 'self_motive',
                description: '查看当前未表达动机（主动聊天倾向：接续话题/问候关心/受阻反思），或手动标记某条动机已完成。'
                    + '动机由内部状态触发（闲置/受阻等），诚实框架下呈现——不要暗示你一直在等待用户。',
                parameters: {
                    complete: { type: 'string', description: '可选：要标记完成的动机 id（self_state/self_motive 返回的 id）' },
                },
                output: { type: 'json' },
                execute: (args) => {
                    const now = Date.now();
                    const b = mst(HOST_ID);
                    if (args.complete) {
                        const m = b.motives.find((x) => x.id === String(args.complete) && !x.deliveredAt);
                        if (!m)
                            return { ok: false, note: '未找到该动机或已完成' };
                        m.deliveredAt = now;
                        persistMotives(b, HOST_ID);
                        return { ok: true, completed: m.id, kind: m.kind };
                    }
                    const policy = { quietHours, dailyCap, deliveredToday: deliveredToday(b, now) };
                    return {
                        ok: true,
                        proactive,
                        policy,
                        quietNow: inQuietHours(now, quietHours),
                        pending: b.motives
                            .filter((m) => canDeliver(m, policy, now))
                            .map((m) => ({ id: m.id, kind: m.kind, kindName: MOTIVE_KIND_NAMES[m.kind] ?? m.kind, text: m.text })),
                    };
                },
            }));
            yield ctx.tools.register(defineTool({
                name: 'self_reset',
                description: '重置内部状态到中性（瞬态情绪/心境/内感受归位；解释日志保留）。状态明显异常或用户要求时调用。',
                parameters: {},
                output: { type: 'json' },
                execute: () => {
                    const now = Date.now();
                    const b = mst(HOST_ID);
                    const prev = b.affect ? `${b.affect.labels.join('/')} v=${b.affect.valence.toFixed(2)}` : '无';
                    b.affect = neutralAffect(now);
                    b.mood = { valence: 0, arousal: 0.2, dayKey: dayKeyOf(now), updatedAt: now };
                    b.ico = neutralIco();
                    b.meta = metaEvaluate(b.affect, b.ico, now);
                    b.motives = []; // 未表达动机一并清空（重置=回归中性，不主动打扰）
                    b.guardStreak = 0;
                    persistAffect(b, HOST_ID);
                    persistMood(b, HOST_ID);
                    persistIco(b, HOST_ID);
                    persistMeta(b, HOST_ID);
                    persistMotives(b, HOST_ID);
                    console.log(`[self] reset (prev=${prev})`);
                    return { ok: true, previous: prev, note: '解释日志与自我叙事保留，可用 self_log / self_state 查看' };
                },
            }));
        }, 'self.tools');
    }
    catch (e) {
        console.log('[self] tools effect failed:', e?.message);
    }
    // ---- ⑦ UI API：POST /self/api/state（侧边栏「聊天」面板读取当前内部状态）。
    // webServer/webRuntime 仅桌面端与 dsh web 存在：ctx.inject 声明依赖，缺席静默跳过（headless 不拖累本体）。
    // fence 对齐 dsh-pc-control / dsh-reboot 实测围栏：Host 必须 loopback/受信主机、跨站拒、
    // origin 缺省或 dsh-app://app（桌面 shell）放行。
    if (typeof ctx.inject === 'function') {
        try {
            ctx.inject(['webServer'], (svcCtx) => {
                try {
                    const webServer = svcCtx.get('webServer');
                    if (typeof webServer?.register !== 'function')
                        return;
                    const registerRoute = webServer.register.bind(webServer); // class 方法，须绑 this（emotion 实测踩坑）
                    const webRuntime = svcCtx.get('webRuntime');
                    const trustedHosts = webRuntime?.trustedHosts ?? [];
                    const json = (res, status, body) => {
                        if (res.headersSent === true) {
                            res.destroy?.();
                            return;
                        }
                        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
                        res.end(JSON.stringify(body));
                    };
                    const loopback = (hostname) => hostname === 'localhost' || hostname === '[::1]'
                        || (/^127(\.\d{1,3}){3}$/.test(hostname) && hostname.split('.').every((p) => Number(p) <= 255));
                    const fence = (req) => {
                        try {
                            const host = req.headers?.host;
                            if (!host)
                                return false;
                            const hostUrl = new URL(`http://${host}`);
                            if (!loopback(hostUrl.hostname)) {
                                const trusted = trustedHosts.some((entry) => {
                                    try {
                                        return new URL(`http://${entry}`).hostname === hostUrl.hostname;
                                    }
                                    catch {
                                        return false;
                                    }
                                });
                                if (!trusted)
                                    return false;
                            }
                            if (req.headers['sec-fetch-site'] === 'cross-site')
                                return false;
                            const origin = req.headers.origin;
                            if (origin === undefined || origin === 'dsh-app://app')
                                return true;
                            try {
                                return new URL(origin).hostname === hostUrl.hostname;
                            }
                            catch {
                                return false;
                            }
                        }
                        catch {
                            return false;
                        }
                    };
                    const readBody = async (req) => {
                        const chunks = [];
                        let total = 0;
                        for await (const chunk of req) {
                            total += Buffer.from(chunk).length;
                            // 上限放宽到 4MB：设置页要把压缩后的背景图（data URL）随 settings-set 一起提交
                            if (total > 4_194_304)
                                throw new Error('request body too large');
                            chunks.push(Buffer.from(chunk));
                        }
                        const text = Buffer.concat(chunks).toString('utf8');
                        if (text.trim() === '')
                            return {};
                        return JSON.parse(text);
                    };
                    svcCtx.effect(() => registerRoute({
                        kind: 'prefix',
                        path: '/self/api',
                        handler: async (req, res) => {
                            try {
                                if (!fence(req)) {
                                    json(res, 403, { ok: false, error: { code: 'forbidden', message: 'forbidden' } });
                                    return;
                                }
                                const pathname = new URL(req.url ?? '/', 'http://dsh.internal').pathname;
                                if (req.method === 'GET' && pathname === '/self/api/agentsoul-status') {
                                    json(res, 200, { ok: true, value: qqSoul.status() });
                                    return;
                                }
                                if (req.method === 'GET' && pathname === '/self/api/voice-sample') {
                                    const id = new URL(req.url ?? '/', 'http://dsh.internal').searchParams.get('id');
                                    try {
                                        const bytes = voiceLibrary.sample(id);
                                        res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': bytes.length,
                                            'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
                                        res.end(bytes);
                                    } catch { json(res, 404, { ok: false, error: { code: 'not-found', message: '试听未就绪' } }); }
                                    return;
                                }
                                // GET /self/api/sticker?path=<分类>/<文件名>：直读本地图库图片给页面 <img> 渲染
                                // （必须放在 POST-only 校验之前；rel 经 resolveStickerPath 校验防目录穿越）
                                if (req.method === 'GET' && pathname === '/self/api/sticker') {
                                    const rel = new URL(req.url ?? '/', 'http://dsh.internal').searchParams.get('path') ?? '';
                                    const got = readStickerBytes(stickerDir(), rel);
                                    if (!got) {
                                        json(res, 404, { ok: false, error: { code: 'not-found', message: 'sticker not found' } });
                                        return;
                                    }
                                    res.writeHead(200, { 'content-type': got.mime, 'cache-control': 'max-age=86400' });
                                    res.end(got.bytes);
                                    return;
                                }

                                if (req.method !== 'POST') {
                                    json(res, 405, { ok: false, error: { code: 'method-error', message: 'method not allowed' } });
                                    return;
                                }
                                const method = pathname.startsWith('/self/api/') ? pathname.slice(10) : undefined;
                                const bad = (message) => json(res, 400, { ok: false, error: { code: 'bad-request', message } });
                                const notFound = (what) => json(res, 404, { ok: false, error: { code: 'not-found', message: what } });
                                switch (method) {
                                    case 'chat-timing-status': {
                                        await readBody(req);
                                        json(res, 200, { ok: true, value: { version: TURN_BUDGET_VERSION,
                                            processingLimitMs: 45000, preparationCapMs: 15000, queueMaxAgeMs: 60000,
                                            firstReplyDelayMs: 0, semanticContinuationCheck: false,
                                            measuredRealLatency: false } });
                                        return;
                                    }
                                    case 'access-status': {
                                        await readBody(req);
                                        const users = userRegistry.readForAccess();
                                        json(res, 200, { ok: true, value: { version: ACCESS_POLICY_VERSION, leaseVersion: ACCESS_LEASE_VERSION,
                                            registryReady: !users.unavailable && users.schemaVersion === 1,
                                            ownerAnchorVerified: !!users.owner, revision: users.revision,
                                            roles: ['owner', 'admin', 'user', 'guest', 'blocked'], ingress: onebotIngress.status() } });
                                        return;
                                    }
                                    case 'service-status': {
                                        await readBody(req);
                                        json(res, 200, { ok: true, value: await collectServiceStatus({
                                            getRuntime: voiceRuntimeStatus,
                                            getAccounts: () => qqAccounts.map(a => ({ ...a, state: { ...qqState(a.id) } })),
                                            getScheduler: () => ({ ...chatScheduler.status(), busyAgents: chatBusy.size,
                                                version: 'qq-conversation-scheduler-20261112a' }),
                                            getStorage: () => chatStorage.status(),
                                            getReception: () => inspectReceptionStatus({ accounts: qqAccounts, ingress: onebotIngress.status() }),
                                            getMetrics: () => turnMetrics.status(),
                                        }) });
                                        return;
                                    }
                                    case 'reception-status': {
                                        await readBody(req);
                                        json(res, 200, { ok: true, value: inspectReceptionStatus({ accounts: qqAccounts, ingress: onebotIngress.status() }) });
                                        return;
                                    }
                                    case 'turn-metrics-status': {
                                        await readBody(req);
                                        json(res, 200, { ok: true, value: turnMetrics.status() });
                                        return;
                                    }
                                    case 'chat-scheduler-status': {
                                        await readBody(req);
                                        json(res, 200, { ok: true, value: { ...chatScheduler.status(), busyAgents: chatBusy.size,
                                            version: 'qq-conversation-scheduler-20261112a' } });
                                        return;
                                    }
                                    case 'chat-gallery-status': {
                                        await readBody(req);
                                        json(res, 200, { ok: true, value: await readGalleryFacts() });
                                        return;
                                    }
                                    case 'chat-storage-status': {
                                        await readBody(req);
                                        json(res, 200, { ok: true, value: chatStorage.status() });
                                        return;
                                    }
                                    case 'chat-storage-retry': {
                                        await readBody(req);
                                        const value = await chatStorage.persist();
                                        json(res, 200, { ok: true, value });
                                        return;
                                    }
                                    case 'state': {
                                        const body = await readBody(req);
                                        // v0.10.0 实体化：可传 agentId 查询该陪聊 agent 的独立状态；缺省=宿主
                                        const wantId = typeof body.agentId === 'string' && body.agentId ? body.agentId : HOST_ID;
                                        if (wantId !== HOST_ID && !chatAgents.some((a) => a.id === wantId)) {
                                            bad('agent not found');
                                            return;
                                        }
                                        json(res, 200, { ok: true, value: stateSnapshot(Date.now(), wantId) });
                                        return;
                                    }
                                    case 'agents-list': {
                                        await readBody(req);
                                        json(res, 200, { ok: true, value: { agents: chatAgents } });
                                        return;
                                    }
                                    case 'agents-create': {
                                        const body = await readBody(req);
                                        const norm = normalizeAgentInput(body.name, body.persona);
                                        if (!norm.ok) {
                                            bad(norm.error);
                                            return;
                                        }
                                        if (chatAgents.length >= MAX_AGENTS) {
                                            bad(`最多 ${MAX_AGENTS} 个陪聊伙伴，可先删除旧的`);
                                            return;
                                        }
                                        const agent = {
                                            id: 'ag-' + newId(), name: norm.name, persona: norm.persona, createdAt: Date.now(),
                                        };
                                        chatAgents.push(agent);
                                        chatHists.set(agent.id, []);
                                        persistChatAgents();
                                        // 显式选择性别时立即落 life（未传则由 createLifeState 从人设派生）
                                        const g = body.gender === '男' ? '男' : body.gender === '女' ? '女' : null;
                                        if (g) {
                                            const life = { ...createLifeState(agent.name, agent.persona, Date.now()), gender: g, period: g === '女' ? derivePeriod(agent.name, Date.now()) : null };
                                            lifeStore.set(agent.id, life);
                                            persistLife();
                                        }
                                        console.log(`[self] chat agent created: ${agent.id} "${agent.name}"`);
                                        json(res, 200, { ok: true, value: { agent } });
                                        return;
                                    }
                                    case 'agents-update': {
                                        const body = await readBody(req);
                                        const agent = chatAgents.find((a) => a.id === String(body.id ?? ''));
                                        if (!agent) {
                                            notFound(`agent "${String(body.id ?? '')}" 不存在`);
                                            return;
                                        }
                                        const norm = normalizeAgentInput(body.name ?? agent.name, body.persona ?? agent.persona);
                                        if (!norm.ok) {
                                            bad(norm.error);
                                            return;
                                        }
                                        agent.name = norm.name;
                                        agent.persona = norm.persona;
                                        persistChatAgents();
                                        json(res, 200, { ok: true, value: { agent } });
                                        return;
                                    }
                                    case 'agents-delete': {
                                        const body = await readBody(req);
                                        const id = String(body.id ?? '');
                                        const idx = chatAgents.findIndex((a) => a.id === id);
                                        if (idx < 0) {
                                            notFound(`agent "${id}" 不存在`);
                                            return;
                                        }
                                        const [gone] = chatAgents.splice(idx, 1);
                                        chatHists.delete(id);
                                        lifeStore.delete(id);
                                        persistLife();
                                        diariesStore.delete(id);
                                        deleteDiaryFile(id);
                                        persistChatAgents();
                                        persistChatHist(id); // 快照里已无该键 → 落库即清理
                                        console.log(`[self] chat agent deleted: ${id} "${gone.name}"`);
                                        json(res, 200, { ok: true, value: { id } });
                                        return;
                                    }
                                    case 'agentsoul-status': {
                                        await readBody(req);
                                        json(res, 200, { ok: true, value: qqSoul.status() });
                                        return;
                                    }
                                    case 'agentsoul-nightly': {
                                        await readBody(req);
                                        const value = await qqSoul.nightly(async (system, user, signal) => {
                                            let reply = '';
                                            const stream = ctx.llm.stream({ ...resolveModel(), system,
                                                messages: [{ role: 'user', content: [{ type: 'text', text: user }] }], maxTokens: 2048, signal });
                                            for await (const chunk of stream) if (chunk?.type === 'text-delta' && chunk.text) reply += chunk.text;
                                            return stripThink(reply).trim();
                                        });
                                        json(res, 200, { ok: true, value });
                                        return;
                                    }
                                    case 'memory-draft': {
                                        const body = await readBody(req);
                                        const dialog = String(body.dialog ?? '').slice(-8000);
                                        const previous = Array.isArray(body.previous) ? body.previous.slice(0, 8) : [];
                                        const reply = await generateMemoryDraft((options) => ctx.llm.stream(options), resolveModel(), dialog, previous);
                                        json(res, 200, { ok: true, value: { reply } });
                                        return;
                                    }
                                    case 'companion-draft': {
                                        const body = await readBody(req);
                                        const users = userRegistry.readForAccess();
                                        const uid = String(users.owner);
                                        const agent = chatAgents.find(a => a.id === users.agents?.[uid]);
                                        if (!agent) throw Error('Owner companion unavailable');
                                        const history = chatHists.get('qq:' + uid) ?? [];
                                        const soul = qqSoul.prepare(uid, history, agent.persona ?? '');
                                        const raw = await generateAutonomousDraft(options => ctx.llm.stream(options), resolveModel(), soul.persona + '\n' + soul.memoryNote,
                                            history, { lastSentAt: Number(body.lastSentAt) || 0, recent: Array.isArray(body.recent) ? body.recent.slice(-5) : [], availableStickerCategories: stickerOn() ? stickerCats() : [] });
                                        const portrait = /\[\[portrait\]\]/u.test(raw);
                                        const visible = extractVisible(raw.replace(/\[\[portrait\]\]/gu, ''), true);
                                        const media = portrait ? { type: 'portrait' } : visible.tokens[0] ? { type: 'sticker', category: visible.tokens[0] } : null;
                                        const reply = visible.text.trim();
                                        const safeReply = hasUnverifiedFirstPersonExperience(reply) ? '' : reply;
                                        if (reply && !safeReply) console.log('[self] autonomous draft skipped: unsupported first-person experience');
                                        json(res, 200, { ok: true, value: { reply: safeReply, media } });
                                        return;
                                    }
                                    case 'companion-media': {
                                        const body = await readBody(req);
                                        const users = userRegistry.readForAccess();
                                        const uid = String(users.owner);
                                        if (body.type === 'portrait') {
                                            const result = await requestQqImage({ recipient: uid, request: '你这次想主动分享一张图片，可参考最近主动说的话：' + String(body.context ?? '').slice(0, 500), timeoutMs: 60000 });
                                            if (result?.state !== 'sent' || result.messageId == null) throw Error('Autonomous picture delivery unconfirmed');
                                            try { recordImageDelivery(uid, { file: `job:${result.jobId}`, description: result.description ?? '', messageId: result.messageId, ts: result.ts ?? Date.now(), generated: !!result.generated }); } catch {}
                                            json(res, 200, { ok: true, value: { description: result.description ?? '', messageId: result.messageId, jobId: result.jobId } }); return;
                                        }
                                        if (body.type !== 'sticker' || !stickerOn() || !stickerCats().includes(body.category)) throw Error('Unknown autonomous sticker category');
                                        const s = await resolveSticker(users.agents?.[uid], body.category);
                                        const got = s && stickerBytesOf(s);
                                        const acc = qqAccounts.find(a => a.enabled);
                                        if (!got || !acc) throw Error('Sticker unavailable');
                                        const description = await describeLocalImage(got.bytes);
                                        const r = await fetch(`${acc.apiBase}/send_private_msg`, { method: 'POST', headers: { 'content-type': 'application/json', ...(acc.accessToken ? { authorization: `Bearer ${acc.accessToken}` } : {}) }, body: JSON.stringify({ user_id: Number(uid), message: [{ type: 'image', data: { file: 'base64://' + got.bytes.toString('base64') } }] }), signal: AbortSignal.timeout(15000) });
                                        const result = await r.json();
                                        if (!r.ok || result.retcode !== 0 || result.data?.message_id == null) throw Error('Sticker delivery unconfirmed');
                                        try { recordImageDelivery(uid, { file: 'sticker:' + s.rel, description, messageId: result.data.message_id, ts: Date.now(), generated: false }); } catch {}
                                        json(res, 200, { ok: true, value: { description } }); return;
                                    }
                                    case 'companion-record': {
                                        const body = await readBody(req);
                                        const users = userRegistry.readForAccess();
                                        const uid = String(users.owner), key = 'qq:' + uid;
                                        const reply = String(body.reply ?? '').trim().slice(0, 3000);
                                        if (!reply) throw Error('Empty confirmed outreach');
                                        const history = chatHists.get(key) ?? [];
                                        const message = { role: 'assistant', content: reply, ts: Number(body.ts) || Date.now(), replyPolicy: REPLY_POLICY, proactive: true };
                                        const insertAt = history.findIndex(item => Number(item.ts) > message.ts);
                                        if (insertAt < 0) history.push(message); else history.splice(insertAt, 0, message);
                                        chatHists.set(key, trimHistory(history)); persistChatHist(key);
                                        qqSoul.recordReply(uid, message);
                                        json(res, 200, { ok: true, value: { recorded: true } });
                                        return;
                                    }
                                    case 'qzone-announce': {
                                        const body = await readBody(req);
                                        const users = userRegistry.readForAccess();
                                        const uid = String(users.owner), key = 'qq:' + uid;
                                        const noticeId = String(body.id ?? '');
                                        if (!/^[a-zA-Z0-9-]{8,80}$/.test(noticeId)) throw Error('Invalid share notice id');
                                        const history = chatHists.get(key) ?? [];
                                        const known = history.find(message => message.qzoneNoticeId === noticeId && message.messageId != null);
                                        if (known) { json(res, 200, { ok: true, value: { announced: true, messageId: known.messageId, alreadyConfirmed: true } }); return; }
                                        if (qzoneDeclined(history, body.since)) { json(res, 200, { ok: true, value: { declined: true } }); return; }
                                        const agentId = users.agents?.[uid] ?? chatAgents[0]?.id;
                                        if (history.at(-1)?.role === 'user' || (agentId && chatBusy.has(agentId))) { json(res, 200, { ok: true, value: { deferred: true } }); return; }
                                        const beforeUserAt = Math.max(0, ...history.filter(message => message.role === 'user').map(message => Number(message.ts) || 0));
                                        const candidate = publicShareCandidate(body);
                                        const publicPersona = fs.readFileSync('__COMPANION_APP_PATH__/persona-base.txt', 'utf8');
                                        const reply = await generateQzoneHeadsUp((options) => boundedStream(signal => ctx.llm.stream({ ...options, signal })), resolveModel(), publicPersona, candidate);
                                        const currentHistory = chatHists.get(key) ?? [];
                                        const latestUserAt = rows => Math.max(0, ...rows.filter(message => message.role === 'user').map(message => Number(message.ts) || 0));
                                        if (latestUserAt(currentHistory) !== beforeUserAt || currentHistory.at(-1)?.role === 'user' || (agentId && chatBusy.has(agentId))) { json(res, 200, { ok: true, value: { deferred: true } }); return; }
                                        const acc = qqAccounts.find(account => account.enabled);
                                        if (!acc) throw Error('QQ account unavailable');
                                        const response = await fetch(`${acc.apiBase}/send_private_msg`, { method: 'POST', headers: { 'content-type': 'application/json', ...(acc.accessToken ? { authorization: `Bearer ${acc.accessToken}` } : {}) }, body: JSON.stringify({ user_id: Number(uid), message: reply }), signal: AbortSignal.timeout(15000) });
                                        const result = await response.json();
                                        if (!response.ok || result.retcode !== 0 || result.data?.message_id == null) throw Error('Share thought delivery unconfirmed; do not publish');
                                        const message = { role: 'assistant', content: reply, ts: Date.now(), replyPolicy: REPLY_POLICY, qzoneNoticeId: noticeId, messageId: result.data.message_id };
                                        const updated = chatHists.get(key) ?? [];
                                        updated.push(message); chatHists.set(key, trimHistory(updated)); persistChatHist(key); qqSoul.recordReply(uid, message);
                                        json(res, 200, { ok: true, value: { announced: true, messageId: message.messageId } }); return;
                                    }
                                    case 'qzone-decision-note': {
                                        const body = await readBody(req);
                                        const users = userRegistry.readForAccess();
                                        const uid = String(users.owner), key = 'qq:' + String(users.owner);
                                        const noticeId = String(body.id ?? ''), since = Number(body.since) || 0;
                                        if (!/^[a-zA-Z0-9-]{8,80}$/.test(noticeId)) throw Error('Invalid decision note id');
                                        const history = chatHists.get(key) ?? [];
                                        const known = history.find(message => message.qzoneDecisionId === noticeId && message.messageId != null);
                                        if (known) { json(res, 200, { ok: true, value: { sent: true, messageId: known.messageId, alreadyConfirmed: true } }); return; }
                                        const request = readQzoneRequest();
                                        if (request?.id !== noticeId || request.status !== 'declined' || request.decisionNotice !== 'pending') { json(res, 200, { ok: true, value: { suppressed: true } }); return; }
                                        if (qzoneDeclined(history, since)) { json(res, 200, { ok: true, value: { suppressed: true } }); return; }
                                        const alreadyExplained = history.some(message => message.role === 'assistant' && Number(message.ts) >= since && /(?:这次|这回|刚才).{0,12}(?:先不发|不发空间|决定不发)|决定.{0,8}不发/u.test(String(message.content ?? '')));
                                        if (alreadyExplained) { json(res, 200, { ok: true, value: { suppressed: true } }); return; }
                                        const agentId = users.agents?.[uid] ?? chatAgents[0]?.id;
                                        if (history.at(-1)?.role === 'user' || (agentId && chatBusy.has(agentId))) { json(res, 200, { ok: true, value: { deferred: true } }); return; }
                                        const acc = qqAccounts.find(account => account.enabled);
                                        if (!acc) { json(res, 200, { ok: true, value: { unconfirmed: true } }); return; }
                                        const reply = '这次我决定先不发空间啦。';
                                        const response = await fetch(`${acc.apiBase}/send_private_msg`, { method: 'POST', headers: { 'content-type': 'application/json', ...(acc.accessToken ? { authorization: `Bearer ${acc.accessToken}` } : {}) }, body: JSON.stringify({ user_id: Number(uid), message: reply }), signal: AbortSignal.timeout(15000) });
                                        const result = await response.json();
                                        if (!response.ok || result.retcode !== 0 || result.data?.message_id == null) { json(res, 200, { ok: true, value: { unconfirmed: true } }); return; }
                                        const message = { role: 'assistant', content: reply, ts: Date.now(), replyPolicy: REPLY_POLICY, qzoneDecisionId: noticeId, messageId: result.data.message_id };
                                        const updated = chatHists.get(key) ?? [];
                                        const insertAt = updated.findIndex(item => Number(item.ts) > message.ts);
                                        if (insertAt < 0) updated.push(message); else updated.splice(insertAt, 0, message);
                                        chatHists.set(key, trimHistory(updated)); persistChatHist(key); qqSoul.recordReply(uid, message);
                                        console.log('[self] qzone declined invitation explained in owner chat');
                                        json(res, 200, { ok: true, value: { sent: true, messageId: result.data.message_id } }); return;
                                    }
                                    case 'qzone-draft': {
                                        const body = await readBody(req);
                                        const publicPersona = fs.readFileSync('__COMPANION_APP_WINDOWS_PATH__persona-base.txt', 'utf8');
                                        const users = userRegistry.readForAccess();
                                        const since = Math.max(Number(body.lastPostAt) || 0, Number(body.lastPublishedAt) || 0, Number(body.lastConsideredAt) || 0);
                                        const freshHistory = (chatHists.get('qq:' + String(users.owner)) ?? []).filter(m => Number(m.ts) > since);
                                        const consideredThrough = Math.max(0, ...freshHistory.filter(message => message.role === 'user').map(message => Number(message.ts) || 0));
                                        const themes = publicThemes(freshHistory);
                                        if (body.pendingShare) {
                                            const candidate = publicShareCandidate(body.pendingShare);
                                            const history = chatHists.get('qq:' + String(users.owner)) ?? [];
                                            console.log('[self] qzone pending-share decision requested');
                                            const ownerDeclined = qzoneDeclined(history, body.pendingShare.sourceThrough);
                                            const decision = await decideQzoneShare((options) => boundedStream(signal => ctx.llm.stream({ ...options, signal })), resolveModel(), publicPersona, { candidate, themes, declined: ownerDeclined });
                                            json(res, 200, { ok: true, value: { ...decision, ownerDeclined, consideredThrough, consideredThemes: themes } }); return;
                                        }
                                        const ownerInvited = body.invitation?.ownerInvited === true;
                                        const ownerHistory = chatHists.get('qq:' + String(users.owner)) ?? [];
                                        const ownerDeclined = ownerInvited && qzoneDeclined(ownerHistory, Number(body.invitation?.createdAt) || since);
                                        if (ownerDeclined) { json(res, 200, { ok: true, value: { reply: '[skip]', ownerDeclined: true, consideredThrough, consideredThemes: themes } }); return; }
                                        if (!shouldRequestQzonePlan(themes, body.lastConsideredThemes, { invitation: ownerInvited })) {
                                            console.log('[self] qzone plan skipped: no new eligible topic');
                                            json(res, 200, { ok: true, value: { reply: '[skip]', consideredThrough, consideredThemes: themes } }); return;
                                        }
                                        console.log('[self] qzone plan model call: new topic or invitation');
                                        const plan = await generateQzonePlan((options) => boundedStream(signal => ctx.llm.stream({ ...options, signal })), resolveModel(), publicPersona,
                                            { themes, invitation: ownerInvited ? { ownerInvited: true, kind: body.invitation.kind === 'affection' ? 'affection' : 'interaction' } : null, imageReady: imageEngineStatus().available, recent: { recent: Array.isArray(body.recent) ? body.recent.slice(-5) : [], lastContent: String(body.lastContent ?? '').slice(0, 500), lastPostAt: Number(body.lastPostAt) || 0 } });
                                        json(res, 200, { ok: true, value: { ...plan, consideredThrough, consideredThemes: themes } });
                                        return;
                                    }
                                    case 'chat-history': {
                                        const body = await readBody(req);
                                        const id = String(body.agentId ?? '');
                                        json(res, 200, { ok: true, value: { agentId: id, messages: chatHists.get(id) ?? [] } });
                                        return;
                                    }
                                    case 'chat-send': {
                                        const body = await readBody(req);
                                        const agentId = String(body.agentId ?? '');
                                        const agent = chatAgents.find((a) => a.id === agentId);
                                        if (!agent) {
                                            notFound(`agent "${agentId}" 不存在`);
                                            return;
                                        }
                                        const text = String(body.message ?? '').trim();
                                        if (!text) {
                                            bad('消息不能为空');
                                            return;
                                        }
                                        if (text.length > MAX_MSG_LEN) {
                                            bad(`消息最长 ${MAX_MSG_LEN} 个字`);
                                            return;
                                        }
                                        if (chatBusy.has(agentId)) {
                                            json(res, 409, { ok: false, error: { code: 'busy', message: '上一条回复还在生成中' } });
                                            return;
                                        }
                                        chatBusy.add(agentId);
                                        try {
                                            res.writeHead(200, {
                                                'content-type': 'application/x-ndjson; charset=utf-8',
                                                'cache-control': 'no-cache',
                                            });
                                            const write = (obj) => {
                                                try {
                                                    res.write(JSON.stringify(obj) + '\n');
                                                }
                                                catch { /* 客户端断开 */ }
                                            };
                                            const turn = await runChatTurn(agentId, text, write);

                                            res.end();
                                        }
                                        finally {
                                            chatBusy.delete(agentId);
                                        }
                                        return;
                                    }
                                    case 'models': {
                                        await readBody(req);
                                        const llmAny = ctx.llm;
                                        const requestSettings = await inspectChatModelSettings(llmAny, resolveModel());
                                        const def = (() => {
                                            try {
                                                const s = ctx.get('agentDefaultModel')?.currentSelection?.();
                                                return s?.provider && s?.model ? { provider: String(s.provider), model: String(s.model) } : null;
                                            }
                                            catch {
                                                return null;
                                            }
                                        })();
                                        const groups = [];
                                        try {
                                            const providers = llmAny.listProviders?.() ?? [];
                                            await Promise.all(providers.map(async (p) => {
                                                try {
                                                    const models = await llmAny.listModels(String(p.id));
                                                    if (Array.isArray(models) && models.length > 0) {
                                                        groups.push({
                                                            id: String(p.id), name: String(p.name ?? p.id),
                                                            models: models.map((m) => ({ id: String(m.id), name: String(m.name ?? m.id) })),
                                                        });
                                                    }
                                                }
                                                catch { /* 单个 provider 失败不拖累目录 */ }
                                            }));
                                        }
                                        catch { /* 服务缺席（Fake 宿主）→ 空目录，仅剩「跟随宿主」选项 */ }
                                        json(res, 200, { ok: true, value: { current: chatModel, default: def, groups, requestSettings } });
                                        return;
                                    }
                                    case 'model-set': {
                                        const body = await readBody(req);
                                        const provider = String(body.provider ?? '').trim();
                                        const model = String(body.model ?? '').trim();
                                        if (!provider && !model) {
                                            chatModel = { provider: '', model: '' }; // 跟随宿主
                                        }
                                        else {
                                            if (!provider || !model) {
                                                bad('provider 与 model 需同时指定，或同时留空（跟随宿主）');
                                                return;
                                            }
                                            if (provider.length > 80 || model.length > 120) {
                                                bad('provider/model 过长');
                                                return;
                                            }
                                            chatModel = { provider, model };
                                        }
                                        persistChatSettings();
                                        console.log(`[self] chat model -> ${chatModel.provider || '(host)'}/${chatModel.model || '(default)'}`);
                                        json(res, 200, { ok: true, value: { selection: chatModel, resolved: resolveModel() } });
                                        return;
                                    }

                                    case 'settings-get': {
                                        await readBody(req);
                                        json(res, 200, { ok: true, value: { storage: storageCfg, model: chatModel, sticker: stickerCfg, reme: remeCfg, active: activeCfg, bg: bgCfg } });
                                        return;
                                    }
                                    case 'settings-set': {
                                        const body = await readBody(req);
                                        const clean = (v) => String(v ?? '').trim().slice(0, 300);
                                        // 只带 stickerEnabled 的调用不应重置存储目录：仅当 body 含任一目录键时才改写 storage
                                        const hasDir = ['memoryDir', 'emotionDir', 'feelingDir', 'diaryDir', 'stickerDir']
                                            .some((k) => body[k] !== undefined);
                                        const next = {
                                            memoryDir: clean(body.memoryDir), emotionDir: clean(body.emotionDir), feelingDir: clean(body.feelingDir),
                                            diaryDir: clean(body.diaryDir), stickerDir: clean(body.stickerDir),
                                        };
                                        if (hasDir) {
                                            for (const [key, dir] of Object.entries(next)) {
                                                if (!dir)
                                                    continue;
                                                try {
                                                    fs.mkdirSync(dir, { recursive: true });
                                                    fs.accessSync(dir, fs.constants.W_OK);
                                                }
                                                catch {
                                                    bad(`「${key}」文件夹无法创建或不可写：${dir}`);
                                                    return;
                                                }
                                            }
                                            storageCfg = next;
                                        }
                                        // 图片表情包总开关（v0.10.15）：body 带 stickerEnabled 时才改，缺省保持现值
                                        if (typeof body.stickerEnabled === 'boolean') {
                                            stickerCfg = { enabled: body.stickerEnabled };
                                            console.log(`[self] sticker ${stickerCfg.enabled ? 'enabled' : 'disabled'}`);
                                        }
                                        // ReMe 知识库同步（v0.11.0）：仅当 body 携带任一 reme 字段时才改，缺省保持现值
                                        if (typeof body.remeEnabled === 'boolean' || body.remeDir !== undefined) {
                                            const rdir = body.remeDir !== undefined ? clean(body.remeDir) : remeCfg.dir;
                                            if (rdir) {
                                                try {
                                                    fs.mkdirSync(path.join(rdir, 'companion'), { recursive: true });
                                                    fs.accessSync(rdir, fs.constants.W_OK);
                                                }
                                                catch {
                                                    bad(`「ReMe workspace」文件夹不可写：${rdir}`);
                                                    return;
                                                }
                                            }
                                            remeCfg = { enabled: typeof body.remeEnabled === 'boolean' ? body.remeEnabled : remeCfg.enabled, dir: rdir };
                                            console.log(`[self] reme sync ${remeCfg.enabled ? 'enabled' : 'disabled'} dir=${rdir || '-'}`);
                                        }
                                        // 主动聊天（v0.11.0；v0.11.1 频率由情绪驱动，已无档位）：仅当 body 携带 activeEnabled 时才改
                                        if (typeof body.activeEnabled === 'boolean') {
                                            activeCfg = { enabled: body.activeEnabled };
                                            console.log(`[self] active chat ${activeCfg.enabled ? 'enabled' : 'disabled'}（频率随情绪浮动）`);
                                        }
                                        // 外观（v0.11.2）：面板透明度 + 聊天背景图，仅当 body 携带任一外观字段时才改
                                        if (typeof body.bgOpacity === 'number' || typeof body.bgImage === 'string' || typeof body.bgDim === 'number') {
                                            const img = typeof body.bgImage === 'string' ? body.bgImage.trim() : bgCfg.image;
                                            if (img && !/^(data:image\/|https?:\/\/)/i.test(img)) {
                                                bad('背景图需为本地图片或 http(s) 链接');
                                                return;
                                            }
                                            if (img.length > 3_500_000) {
                                                bad('背景图过大（压缩后仍超约 2.6MB），请换一张更小的图');
                                                return;
                                            }
                                            bgCfg = {
                                                opacity: typeof body.bgOpacity === 'number' ? Math.min(1, Math.max(0.2, body.bgOpacity)) : bgCfg.opacity,
                                                image: img,
                                                dim: typeof body.bgDim === 'number' ? Math.min(0.9, Math.max(0, body.bgDim)) : bgCfg.dim,
                                            };
                                            console.log(`[self] appearance opacity=${bgCfg.opacity} dim=${bgCfg.dim} image=${bgCfg.image ? (bgCfg.image.startsWith('data:') ? `local(${Math.round(bgCfg.image.length / 1024)}KB)` : bgCfg.image.slice(0, 60)) : '-'}`);
                                        }
                                        persistChatSettings();
                                        // 立即镜像一次（全部实体：宿主 + 各 agent），保存后马上能在文件夹看到
                                        for (const id of [HOST_ID, ...chatAgents.map((a) => a.id)]) {
                                            mirrorEmotion(id);
                                            mirrorFeeling(id);
                                        }
                                        void chatStorage.persist('settings');
                                        // 日记文件夹变化：把已装载的日记立即写到新位置
                                        for (const id of chatAgents.map((a) => a.id))
                                            persistDiaryOne(id);
                                        // 图库目录变化：建好分类子目录（索引文件随首次入库生成）
                                        ensureStickerDir(stickerDir());
                                        console.log(`[self] storage dirs -> mem=${next.memoryDir || '-'} emo=${next.emotionDir || '-'} feel=${next.feelingDir || '-'} diary=${next.diaryDir || '(默认 ~/.dsh/diaries)'} sticker=${next.stickerDir || '(默认 ~/.dsh/stickers)'}`);
                                        json(res, 200, { ok: true, value: { storage: storageCfg, sticker: stickerCfg, reme: remeCfg, active: activeCfg, bg: bgCfg } });
                                        return;
                                    }
                                    // ---- 一键备份/恢复（v0.10.3；v0.10.4 支持按伙伴选择导出范围）----
                                    // 导出：agent 名册 + 聊天历史 + 日记 + 模拟人生 + 情绪/自我状态桶（含宿主）+ 模型/存储配置。
                                    // 可传 agentIds 选择部分伙伴导出（scope=partial）：不含宿主桶、飞书/QQ 聊天键
                                    // （无法可靠归属单伙伴），微信键按账号绑定归属；导入时按 id 合并 upsert，不影响其他伙伴。
                                    // 不含 IM 接入凭据（微信/飞书/QQ token 等敏感信息）——换机时在设置页重新接入。
                                    case 'backup-export': {
                                        const body = (await readBody(req));
                                        const want = Array.isArray(body?.agentIds)
                                            ? (body.agentIds.filter((x) => typeof x === 'string'))
                                            : [];
                                        const agents = want.length ? chatAgents.filter((a) => want.includes(a.id)) : chatAgents;
                                        if (want.length && agents.length === 0) {
                                            bad('没有匹配的伙伴');
                                            return;
                                        }
                                        const partial = want.length > 0 && want.length < chatAgents.length;
                                        const selIds = new Set(agents.map((a) => a.id));
                                        const firstAgentId = chatAgents[0]?.id;
                                        // 微信聊天键归属：wx:<accId>:<openid> 按账号绑定判定；wx:ilink / wx:<openid> 旧键归第一个账号
                                        const wxKeyOfSelected = (k) => {
                                            if (!k.startsWith('wx:'))
                                                return false;
                                            const parts = k.split(':');
                                            const accId = parts.length >= 3 ? parts[1] : wechatAccounts[0]?.id;
                                            const acc = accId ? wechatAccounts.find((a) => a.id === accId) : undefined;
                                            const owner = acc?.agentId || firstAgentId;
                                            return !!owner && selIds.has(owner);
                                        };
                                        const moods = {};
                                        for (const [id, b] of moodStore) {
                                            if (partial && (id === HOST_ID || !selIds.has(id)))
                                                continue;
                                            moods[id] = {
                                                affect: b.affect, mood: b.mood, ico: b.ico, meta: b.meta, metaLog: b.metaLog,
                                                selfModel: b.selfModel, motives: b.motives, logs: b.logs,
                                            };
                                        }
                                        const chats = {};
                                        for (const [k, v] of chatHists) {
                                            if (!partial || selIds.has(k) || wxKeyOfSelected(k))
                                                chats[k] = v;
                                        }
                                        const diaries = {};
                                        for (const id of (partial ? [...selIds] : chatAgents.map((a) => a.id))) {
                                            const v = ensureDiaries(id);
                                            if (v.length)
                                                diaries[id] = v;
                                        }
                                        const life = {};
                                        for (const [k, v] of lifeStore) {
                                            if (!partial || selIds.has(k))
                                                life[k] = v;
                                        }
                                        json(res, 200, {
                                            ok: true,
                                            value: {
                                                kind: 'dsh-self-backup', version: 1,
                                                scope: partial ? 'partial' : 'all',
                                                agentIds: agents.map((a) => a.id),
                                                exportedAt: new Date().toISOString(),
                                                app: '0.10.4',
                                                agents,
                                                chats, diaries, life, moods,
                                                settings: { model: chatModel, storage: storageCfg },
                                            },
                                        });
                                        return;
                                    }
                                    case 'backup-import': {
                                        const body = await readBody(req);
                                        const snap = body?.snapshot;
                                        if (!snap || typeof snap !== 'object' || snap.kind !== 'dsh-self-backup') {
                                            bad('不是有效的 dsh-self 备份文件');
                                            return;
                                        }
                                        if (Number(snap.version) !== 1) {
                                            bad(`不支持的备份版本：${String(snap.version)}`);
                                            return;
                                        }
                                        // partial（部分伙伴导出）= 合并式导入：按 id upsert，不影响快照外的伙伴/数据/配置；
                                        // all（全量）= 整体替换（v0.10.3 及以前的无 scope 快照按 all 处理，行为不变）
                                        const partial = snap.scope === 'partial';
                                        // 1) agent 名册
                                        if (Array.isArray(snap.agents)) {
                                            const incoming = snap.agents.filter((a) => a && typeof a.id === 'string' && typeof a.name === 'string');
                                            if (partial) {
                                                const map = new Map(chatAgents.map((a) => [a.id, a]));
                                                for (const a of incoming)
                                                    map.set(a.id, a);
                                                chatAgents = [...map.values()];
                                            }
                                            else {
                                                chatAgents = incoming;
                                            }
                                            persistChatAgents();
                                        }
                                        // 2) 聊天历史：快照里有该键才覆盖（partial 天然只含所选伙伴的键）
                                        if (snap.chats && typeof snap.chats === 'object' && !Array.isArray(snap.chats)) {
                                            for (const [k, v] of Object.entries(snap.chats)) {
                                                if (Array.isArray(v)) {
                                                    chatHists.set(k, v);
                                                    persistChatHist(k);
                                                }
                                            }
                                        }
                                        // 3) 日记 / 4) 模拟人生
                                        if (snap.diaries && typeof snap.diaries === 'object' && !Array.isArray(snap.diaries)) {
                                            for (const [k, v] of Object.entries(snap.diaries)) {
                                                if (Array.isArray(v)) {
                                                    diariesStore.set(k, normalizeDiaries(v));
                                                    persistDiaryOne(k);
                                                }
                                            }
                                        }
                                        if (snap.life && typeof snap.life === 'object' && !Array.isArray(snap.life)) {
                                            for (const [k, v] of Object.entries(snap.life)) {
                                                if (v && typeof v === 'object' && v.needs && Array.isArray(v.npc))
                                                    lifeStore.set(k, v);
                                            }
                                            persistLife();
                                        }
                                        // 5) 情绪/自我状态桶：all=整桶替换（含宿主）；partial=仅 upsert 快照中的实体桶。镜像文件同步重写
                                        if (snap.moods && typeof snap.moods === 'object' && !Array.isArray(snap.moods)) {
                                            const build = (raw) => {
                                                if (!raw || typeof raw !== 'object')
                                                    return null;
                                                const r = raw;
                                                return {
                                                    affect: r.affect ?? null, mood: r.mood ?? null,
                                                    ico: r.ico ?? neutralIco(), meta: r.meta ?? null, metaLog: Array.isArray(r.metaLog) ? r.metaLog : [],
                                                    selfModel: r.selfModel ?? emptySelfModel(), motives: Array.isArray(r.motives) ? r.motives : [],
                                                    logs: Array.isArray(r.logs) ? r.logs : [], guardStreak: 0,
                                                };
                                            };
                                            const touched = [];
                                            if (partial) {
                                                for (const [id, raw] of Object.entries(snap.moods)) {
                                                    const b = build(raw);
                                                    if (b) {
                                                        moodStore.set(id, b);
                                                        touched.push(id);
                                                    }
                                                }
                                            }
                                            else {
                                                const next = new Map();
                                                for (const [id, raw] of Object.entries(snap.moods)) {
                                                    const b = build(raw);
                                                    if (b)
                                                        next.set(id, b);
                                                }
                                                for (const id of [HOST_ID, ...chatAgents.map((a) => a.id)])
                                                    if (!next.has(id))
                                                        next.set(id, mst(id));
                                                moodStore.clear();
                                                for (const [k, v] of next)
                                                    moodStore.set(k, v);
                                                touched.push(...moodStore.keys());
                                            }
                                            for (const id of touched) {
                                                const b = moodStore.get(id);
                                                if (!b)
                                                    continue;
                                                try {
                                                    if (b.affect)
                                                        domain?.table('affect').put('a:' + id, b.affect);
                                                }
                                                catch { /* noop */ }
                                                try {
                                                    if (b.mood)
                                                        domain?.table('mood').put('a:' + id, b.mood);
                                                }
                                                catch { /* noop */ }
                                                try {
                                                    domain?.table('ico').put('a:' + id, b.ico);
                                                }
                                                catch { /* noop */ }
                                                try {
                                                    if (b.meta)
                                                        domain?.table('meta').put('a:' + id, b.meta);
                                                }
                                                catch { /* noop */ }
                                                try {
                                                    domain?.table('meta_log').put('a:' + id, b.metaLog);
                                                }
                                                catch { /* noop */ }
                                                try {
                                                    domain?.table('self_model').put('a:' + id, b.selfModel);
                                                }
                                                catch { /* noop */ }
                                                try {
                                                    domain?.table('motive').put('a:' + id, b.motives);
                                                }
                                                catch { /* noop */ }
                                                try {
                                                    domain?.table('explain_log').put('a:' + id, b.logs);
                                                }
                                                catch { /* noop */ }
                                                mirrorEmotion(id);
                                                mirrorFeeling(id);
                                            }
                                        }
                                        // 6) 模型/存储配置：全量导入才应用（partial 不动本机配置；存储路径变化后全实体立即镜像一次）
                                        const st = snap.settings;
                                        if (!partial && st && typeof st === 'object') {
                                            if (st.model && typeof st.model.provider === 'string') {
                                                chatModel = { provider: String(st.model.provider), model: String(st.model.model ?? '') };
                                            }
                                            if (st.storage && typeof st.storage === 'object') {
                                                storageCfg = {
                                                    memoryDir: String(st.storage.memoryDir ?? ''),
                                                    emotionDir: String(st.storage.emotionDir ?? ''),
                                                    feelingDir: String(st.storage.feelingDir ?? ''),
                                                    diaryDir: String(st.storage.diaryDir ?? ''),
                                                    stickerDir: String(st.storage.stickerDir ?? ''),
                                                };
                                            }
                                            persistChatSettings();
                                            for (const id of [HOST_ID, ...chatAgents.map((a) => a.id)]) {
                                                mirrorEmotion(id);
                                                mirrorFeeling(id);
                                            }
                                            void chatStorage.persist('restore');
                                        }
                                        const n = chatAgents.length;
                                        console.log(`[self] backup imported (scope=${partial ? 'partial' : 'all'}): agents=${n} chats=${Object.keys(snap.chats ?? {}).length} diaries=${Object.keys(snap.diaries ?? {}).length} moods=${Object.keys(snap.moods ?? {}).length}`);
                                        json(res, 200, { ok: true, value: { agents: n, scope: partial ? 'partial' : 'all' } });
                                        return;
                                    }
                                    case 'wechat-get': {
                                        await readBody(req);
                                        json(res, 200, {
                                            ok: true,
                                            value: {
                                                port: wxPort,
                                                listening: wxServer !== null,
                                                personal: { ...personalState },
                                                accounts: wechatAccounts.map((a) => ({
                                                    ...a,
                                                    ilink: {
                                                        ...ilinkRt(a.id).state,
                                                        bound: Boolean(a.ilinkToken && a.ilinkOwnerUserId),
                                                    },
                                                })),
                                            },
                                        });
                                        return;
                                    }
                                    case 'wx-port-set': {
                                        // 回调监听端口为微信/飞书/QQ 三平台共用，单独端点改端口避免误建空账号
                                        const body = await readBody(req);
                                        const p = Number(body.port ?? 0);
                                        if (!(p > 0 && p <= 65535)) {
                                            bad('端口需在 1-65535 之间');
                                            return;
                                        }
                                        wxPort = Math.floor(p);
                                        persistAccounts();
                                        ensureWxServer();
                                        console.log(`[self] callback port -> ${wxPort} (listening=${wxServer !== null})`);
                                        json(res, 200, { ok: true, value: { port: wxPort, listening: wxServer !== null } });
                                        return;
                                    }
                                    case 'wechat-save': {
                                        // 多实例保存：id 存在=更新该账号，否则新增。表单未带凭据字段时继承现值
                                        const body = await readBody(req);
                                        const id = String(body.id ?? '').trim();
                                        const idx = id ? wechatAccounts.findIndex((a) => a.id === id) : -1;
                                        const cur = idx >= 0 ? wechatAccounts[idx] : null;
                                        const merged = normalizeWxAccount(cur ? {
                                            ...cur,
                                            name: body.name ?? cur.name,
                                            enabled: typeof body.enabled === 'boolean' ? body.enabled : cur.enabled,
                                            mode: body.mode ?? cur.mode,
                                            token: body.token ?? cur.token,
                                            appId: body.appId ?? cur.appId,
                                            appSecret: body.appSecret ?? cur.appSecret,
                                            agentId: body.agentId ?? cur.agentId,
                                            personalOnly: body.personalOnly ?? cur.personalOnly,
                                            ilinkToken: body.ilinkToken ?? cur.ilinkToken,
                                            ilinkBaseUrl: body.ilinkBaseUrl ?? cur.ilinkBaseUrl,
                                            ilinkOwnerUserId: body.ilinkOwnerUserId ?? cur.ilinkOwnerUserId,
                                        } : body);
                                        if (merged.enabled && merged.mode === 'official' && (!merged.token || !merged.appId || !merged.appSecret)) {
                                            bad('启用测试号接入需填写 Token / appID / appSecret');
                                            return;
                                        }
                                        // ilink 账号允许未绑定保存（新增流程：先保存行内再扫码）；无凭据时 ensureIlinkLoop 自动跳过不连
                                        if (merged.enabled && merged.agentId && !chatAgents.some((a) => a.id === merged.agentId)) {
                                            bad('绑定的陪聊伙伴不存在');
                                            return;
                                        }
                                        const credChanged = cur && (merged.appId !== cur.appId || merged.appSecret !== cur.appSecret);
                                        if (idx >= 0)
                                            wechatAccounts[idx] = merged;
                                        else
                                            wechatAccounts.push(merged);
                                        if (credChanged) {
                                            wxRt(merged.id).value = '';
                                            wxRt(merged.id).expiresAt = 0;
                                        }
                                        // 端口字段（多账号共用一个回调监听）
                                        const p = Number(body.port ?? 0);
                                        if (p > 0 && p <= 65535)
                                            wxPort = Math.floor(p);
                                        persistAccounts();
                                        ensureWxServer();
                                        void ensurePersonalBridge();
                                        ensureIlinkLoops();
                                        console.log(`[self] wechat account ${idx >= 0 ? 'saved' : 'added'}: ${merged.name} (${merged.mode}, ${merged.enabled ? 'on' : 'off'}) agent=${merged.agentId || '(first)'}`);
                                        json(res, 200, {
                                            ok: true,
                                            value: {
                                                port: wxPort,
                                                listening: wxServer !== null,
                                                accounts: wechatAccounts.map((a) => ({
                                                    ...a,
                                                    ilink: { ...ilinkRt(a.id).state, bound: Boolean(a.ilinkToken && a.ilinkOwnerUserId) },
                                                })),
                                            },
                                        });
                                        return;
                                    }
                                    case 'wechat-account-delete': {
                                        const body = await readBody(req);
                                        const id = String(body.id ?? '');
                                        const idx = wechatAccounts.findIndex((a) => a.id === id);
                                        if (idx < 0) {
                                            notFound(`微信账号 "${id}" 不存在`);
                                            return;
                                        }
                                        // 先停循环（还能拿到凭据发 notifyStop），再移除
                                        await stopIlinkLoop(id);
                                        const [gone] = wechatAccounts.splice(idx, 1);
                                        ilinkRts.delete(id);
                                        delete ilinkBufs[id];
                                        persistAccounts();
                                        ensureWxServer();
                                        void ensurePersonalBridge();
                                        console.log(`[self] wechat account deleted: ${id} "${gone.name}"`);
                                        json(res, 200, { ok: true, value: { id } });
                                        return;
                                    }
                                    case 'wechat-ilink-qr': {
                                        const body = await readBody(req);
                                        const action = body.action === 'start' || body.action === 'poll' || body.action === 'cancel' || body.action === 'unbind'
                                            ? body.action : 'poll';
                                        const verifyCode = typeof body.verifyCode === 'string' ? body.verifyCode : '';
                                        try {
                                            const value = await ilinkQr(action, String(body.accountId ?? ''), verifyCode);
                                            json(res, 200, { ok: true, value });
                                        }
                                        catch (e) {
                                            json(res, 200, { ok: false, value: { message: e?.message ?? '扫码流程失败' } });
                                        }
                                        return;
                                    }
                                    case 'feishu-get': {
                                        await readBody(req);
                                        json(res, 200, {
                                            ok: true,
                                            value: {
                                                port: wxPort,
                                                listening: wxServer !== null,
                                                accounts: feishuAccounts.map((a) => ({ ...a, state: { ...fsState(a.id) } })),
                                            },
                                        });
                                        return;
                                    }
                                    case 'feishu-save': {
                                        const body = await readBody(req);
                                        const id = String(body.id ?? '').trim();
                                        const idx = id ? feishuAccounts.findIndex((a) => a.id === id) : -1;
                                        const cur = idx >= 0 ? feishuAccounts[idx] : null;
                                        const merged = normalizeFsAccount(cur ? {
                                            ...cur,
                                            name: body.name ?? cur.name,
                                            enabled: typeof body.enabled === 'boolean' ? body.enabled : cur.enabled,
                                            appId: body.appId ?? cur.appId,
                                            appSecret: body.appSecret ?? cur.appSecret,
                                            agentId: body.agentId ?? cur.agentId,
                                            encryptKey: body.encryptKey ?? cur.encryptKey,
                                        } : body);
                                        if (merged.enabled && (!merged.appId || !merged.appSecret)) {
                                            bad('启用飞书接入需填写 App ID / App Secret');
                                            return;
                                        }
                                        if (merged.enabled && merged.agentId && !chatAgents.some((a) => a.id === merged.agentId)) {
                                            bad('绑定的陪聊伙伴不存在');
                                            return;
                                        }
                                        const credChanged = cur && (merged.appId !== cur.appId || merged.appSecret !== cur.appSecret);
                                        if (idx >= 0)
                                            feishuAccounts[idx] = merged;
                                        else
                                            feishuAccounts.push(merged);
                                        if (credChanged) {
                                            fsRt(merged.id).value = '';
                                            fsRt(merged.id).expiresAt = 0;
                                        }
                                        const st = fsState(merged.id);
                                        if (merged.enabled) {
                                            st.phase = 'listening';
                                            st.error = '';
                                            st.startedAt = st.startedAt || Date.now();
                                        }
                                        else {
                                            st.phase = 'off';
                                        }
                                        persistAccounts();
                                        ensureWxServer();
                                        console.log(`[self] feishu account ${idx >= 0 ? 'saved' : 'added'}: ${merged.name} (${merged.enabled ? 'on' : 'off'}) agent=${merged.agentId || '(first)'}`);
                                        json(res, 200, {
                                            ok: true,
                                            value: {
                                                port: wxPort,
                                                listening: wxServer !== null,
                                                accounts: feishuAccounts.map((a) => ({ ...a, state: { ...fsState(a.id) } })),
                                            },
                                        });
                                        return;
                                    }
                                    case 'feishu-account-delete': {
                                        const body = await readBody(req);
                                        const id = String(body.id ?? '');
                                        const idx = feishuAccounts.findIndex((a) => a.id === id);
                                        if (idx < 0) {
                                            notFound(`飞书应用 "${id}" 不存在`);
                                            return;
                                        }
                                        const [gone] = feishuAccounts.splice(idx, 1);
                                        feishuTokenCaches.delete(id);
                                        fsStates.delete(id);
                                        persistAccounts();
                                        ensureWxServer();
                                        console.log(`[self] feishu account deleted: ${id} "${gone.name}"`);
                                        json(res, 200, { ok: true, value: { id } });
                                        return;
                                    }
                                    case 'qq-get':
                                        json(res, 200, {
                                            ok: true,
                                            value: { accounts: qqAccounts.map((a) => ({ ...a, state: { ...qqState(a.id) } })) },
                                        });
                                        return;
                                    case 'voice-status':
                                        json(res, 200, { ok: true, value: voiceRuntimeStatus() });
                                        return;
                                    case 'voice-library-list':
                                        json(res, 200, { ok: true, value: voiceLibrary.list() });
                                        return;
                                    case 'voice-library-select': {
                                        const body = await readBody(req);
                                        try {
                                            const library = await voiceLibrary.select(body, commit => voiceClient.withIdleChange(commit));
                                            json(res, 200, { ok: true, value: { library, runtime: voiceRuntimeStatus() } });
                                        } catch (error) { bad(error.message || '音色切换失败'); }
                                        return;
                                    }
                                    case 'voice-mode-status':
                                        json(res, 200, { ok: true, value: voiceReplyModes.status() });
                                        return;
                                    case 'recognition-status':
                                        json(res, 200, { ok: true, value: recognitionInputStatus() });
                                        return;
                                    case 'turn-plan-status':
                                        json(res, 200, { ok: true, value: { version: TURN_PLAN_VERSION, imageCapabilitiesVersion: IMAGE_CAPABILITIES_VERSION,
                                            qqCommandsVersion: QQ_COMMANDS_VERSION, personalVoiceVersion: PERSONAL_VOICE_VERSION, collectionBeforeActions: true,
                                            durableClaims: 'retained-input-history', maxImageActions: 1, maxVoiceActions: 1, realInteractionVerified: false } });
                                        return;
                                    case 'image-capabilities':
                                        json(res, 200, { ok: true, value: readImageCapabilities({ engine: imageEngineStatus() }) });
                                        return;
                                    case 'context-policy-status':
                                        json(res, 200, { ok: true, value: { version: CONTEXT_SOURCE_VERSION, latestCorrectionFirst: true,
                                            transcriptPermanentPreferences: false, maxMessageChars: 24000, maxNoteChars: 10000,
                                            scopedPreferences: true, realInteractionVerified: false } });
                                        return;
                                    case 'dialogue-policy-status':
                                        json(res, 200, { ok: true, value: { version: NATURAL_DIALOGUE_VERSION,
                                            sourceAwareWorkingInput: true, quotedClosingIsNotFarewell: true,
                                            respectsNoComfort: true, maxRepairAttempts: 1, subjectiveNaturalnessVerified: false } });
                                        return;
                                    case 'peer-isolation-status':
                                        json(res, 200, { ok: true, value: { ...peerIsolationStatus(),
                                            bindings: inspectQqBindings(userRegistry.readForAccess(), chatAgents) } });
                                        return;
                                    case 'task-recovery-status':
                                        json(res, 200, { ok: true, value: { ...qqMessageHistory.taskStatus(), version: TASK_RECOVERY_VERSION } });
                                        return;
                                    case 'voice-settings-get':
                                        json(res, 200, { ok: true, value: { settings: readVoiceChatSettings(), runtime: voiceRuntimeStatus() } });
                                        return;
                                    case 'voice-settings-set': {
                                        const body = await readBody(req);
                                        try {
                                            const settings = saveVoiceChatSettings(body);
                                            json(res, 200, { ok: true, value: { settings, runtime: voiceRuntimeStatus() } });
                                        } catch (error) {
                                            bad(error instanceof TypeError || error instanceof RangeError ? error.message : '语音设置保存失败');
                                        }
                                        return;
                                    }
                                    case 'voice-check':
                                        json(res, 200, { ok: true, value: await checkVoiceReadiness({
                                            getRuntime: voiceRuntimeStatus, getAccounts: () => qqAccounts,
                                        }) });
                                        return;
                                    case 'qq-save': {
                                        const body = await readBody(req);
                                        const id = String(body.id ?? '').trim();
                                        const idx = id ? qqAccounts.findIndex((a) => a.id === id) : -1;
                                        const cur = idx >= 0 ? qqAccounts[idx] : null;
                                        const merged = normalizeQqAccount(cur ? {
                                            ...cur,
                                            name: body.name ?? cur.name,
                                            enabled: typeof body.enabled === 'boolean' ? body.enabled : cur.enabled,
                                            apiBase: body.apiBase ?? cur.apiBase,
                                            accessToken: body.accessToken ?? cur.accessToken,
                                            agentId: body.agentId ?? cur.agentId,
                                            allowGroups: body.allowGroups ?? cur.allowGroups,
                                        } : body);
                                        if (merged.enabled && merged.agentId && !chatAgents.some((a) => a.id === merged.agentId)) {
                                            bad('绑定的陪聊伙伴不存在');
                                            return;
                                        }
                                        if (idx >= 0)
                                            qqAccounts[idx] = merged;
                                        else
                                            qqAccounts.push(merged);
                                        persistAccounts();
                                        ensureQqProbe();
                                        console.log(`[self] qq account ${idx >= 0 ? 'saved' : 'added'}: ${merged.name} (${merged.enabled ? 'on' : 'off'} @ ${merged.apiBase}) agent=${merged.agentId || '(first)'}`);
                                        json(res, 200, {
                                            ok: true,
                                            value: { accounts: qqAccounts.map((a) => ({ ...a, state: { ...qqState(a.id) } })) },
                                        });
                                        return;
                                    }
                                    case 'qq-account-delete': {
                                        const body = await readBody(req);
                                        const id = String(body.id ?? '');
                                        const idx = qqAccounts.findIndex((a) => a.id === id);
                                        if (idx < 0) {
                                            notFound(`QQ 机器人 "${id}" 不存在`);
                                            return;
                                        }
                                        const [gone] = qqAccounts.splice(idx, 1);
                                        qqStates.delete(id);
                                        persistAccounts();
                                        ensureQqProbe();
                                        console.log(`[self] qq account deleted: ${id} "${gone.name}"`);
                                        json(res, 200, { ok: true, value: { id } });
                                        return;
                                    }
                                    case 'life-status': {
                                        // 批量状态栏：每个伙伴当前在干什么（查询即推进懒模拟引擎）
                                        await readBody(req);
                                        if (chatAgents.length === 0) {
                                            json(res, 200, { ok: true, value: { agents: [] } });
                                            return;
                                        }
                                        const nowS = Date.now();
                                        const rows = chatAgents.map((a) => {
                                            const life = lifeFor(a.id, a, nowS);
                                            return {
                                                agentId: a.id,
                                                name: a.name,
                                                enabled: life?.enabled === true,
                                                activity: life && life.enabled ? describeActivity(life, nowS) : '',
                                            };
                                        });
                                        json(res, 200, { ok: true, value: { agents: rows } });
                                        return;
                                    }
                                    case 'life-get': {
                                        const body = await readBody(req);
                                        const agent = chatAgents.find((a) => a.id === body.agentId) ?? chatAgents[0];
                                        if (!agent) {
                                            bad('没有可用的陪聊伙伴');
                                            return;
                                        }
                                        const now = Date.now();
                                        const life = lifeFor(agent.id, agent, now);
                                        json(res, 200, {
                                            ok: true,
                                            value: {
                                                agentId: agent.id,
                                                enabled: life.enabled,
                                                jobTitle: life.jobTitle,
                                                company: life.company,
                                                gender: life.gender ?? '女',
                                                body: life.enabled ? bodyHintOf(life, now) : '',
                                                activity: life.enabled ? describeActivity(life, now) : '（模拟人生未启用）',
                                                needs: life.needs,
                                                npc: life.npc,
                                                pet: life.pet ?? null,
                                                interests: life.interests ?? [],
                                                events: life.enabled ? recentEvents(life, 20) : [],
                                            },
                                        });
                                        return;
                                    }
                                    case 'life-set': {
                                        const body = await readBody(req);
                                        const agent = chatAgents.find((a) => a.id === body.agentId) ?? chatAgents[0];
                                        if (!agent) {
                                            bad('没有可用的陪聊伙伴');
                                            return;
                                        }
                                        const now = Date.now();
                                        let life = lifeFor(agent.id, agent, now);
                                        if (body.reset === true) {
                                            life = { ...createLifeState(agent.name, agent.persona, now), enabled: life.enabled };
                                            console.log(`[self] life reset for "${agent.name}"`);
                                        }
                                        else {
                                            life = applyLifeCfg(life, body);
                                        }
                                        lifeStore.set(agent.id, life);
                                        persistLife();
                                        json(res, 200, {
                                            ok: true,
                                            value: {
                                                agentId: agent.id, enabled: life.enabled, jobTitle: life.jobTitle, company: life.company,
                                                gender: life.gender ?? '女',
                                                body: life.enabled ? bodyHintOf(life, now) : '',
                                                activity: life.enabled ? describeActivity(life, now) : '（模拟人生未启用）',
                                                needs: life.needs, npc: life.npc, events: recentEvents(life, 20),
                                            },
                                        });
                                        return;
                                    }
                                    case 'diary-list': {
                                        const body = await readBody(req);
                                        const agent = chatAgents.find((a) => a.id === body.agentId) ?? chatAgents[0];
                                        if (!agent) {
                                            bad('没有可用的陪聊伙伴');
                                            return;
                                        }
                                        json(res, 200, { ok: true, value: { agentId: agent.id, diaries: ensureDiaries(agent.id) } });
                                        return;
                                    }
                                    case 'diary-generate': {
                                        const body = await readBody(req);
                                        const agent = chatAgents.find((a) => a.id === body.agentId) ?? chatAgents[0];
                                        if (!agent) {
                                            bad('没有可用的陪聊伙伴');
                                            return;
                                        }
                                        const ab = mst(agent.id);
                                        const entry = await writeDiary(agent, { auto: false, labels: ab.affect?.labels ?? [], valence: ab.affect?.valence ?? 0, now: Date.now() });
                                        if (!entry) {
                                            bad('日记生成失败，请稍后重试');
                                            return;
                                        }
                                        json(res, 200, { ok: true, value: { agentId: agent.id, diary: entry, diaries: ensureDiaries(agent.id) } });
                                        return;
                                    }
                                    default:
                                        notFound(`unknown self api method "${method ?? ''}"`);
                                }
                            }
                            catch (e) {
                                json(res, 400, { ok: false, error: { code: 'bad-request', message: e instanceof Error ? e.message : String(e) } });
                            }
                        },
                    }), 'self: /self/api route');
                    console.log('[self] ui api mounted at /self/api (state + chat agents + chat send)');
                }
                catch (e) {
                    console.log('[self] ui api mount failed:', e?.message);
                }
            });
        }
        catch (e) {
            console.log('[self] ui api inject failed:', e?.message);
        }
    }
    console.log(`[self] mounted (batch1: perceive+arbitrate+interoception+regulate+guard+tools;`
        + ` batch2: meta-emotion+self-model+motives[${proactive ? 'on' : 'off'}])`);
}


