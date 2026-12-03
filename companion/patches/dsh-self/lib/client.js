"use strict";
// dsh-self 浏览器半包（手写 React，无 JSX 依赖宿主内建模块）：
// 侧边栏「聊天」入口（sidebar.panellist 槽）+ 页内陪聊面板（main 槽，v0.4.0 对齐主会话界面）。
//   - 布局对齐主对话界面：顶栏（agent 快速切换 + 右上 ⚙ 设置）/气泡消息区/底部输入胶囊
//   - 右上 ⚙ 设置弹窗：陪聊 agent 管理（新建/改名/人设/删除）+ 记忆/情绪/感情存储文件夹
//   - 输入胶囊内右下：模型切换下拉（跟随宿主默认 or 目录任一模型）+ 圆形发送按钮
//   - 输入框上方调试条：实时情绪/心境/内感受/元情绪/感情叙事详情（面向调试，可展开）
//   - NDJSON 流式（<think> 前端实时剥离），Enter 发送 / Shift+Enter 换行
//   - 白色不透明卡片承载（主区可能被壁纸插件设透明背景，灰字会隐身）
// 加载契约（对齐 dsh-reboot / 官方 slots 插槽）：
//   window.__ModuleLoader__.load({id, factory})，factory 返回 {apply, inject}。
// 注意：本文件不得含顶层 import/export（需保持无模块语法的脚本形态），构建产物 lib/client.js。
window.__ModuleLoader__.load({
    id: 'dsh-self',
    factory: (require) => {
        const react = require('react');
        const h = react.createElement;
        // 仅依赖宿主运行时提供的 slots 服务；react 为 shell 内建模块
        const inject = ['slots'];
        const PANEL_ID = 'self-chat'; // panellist id 与 main key 一致（官方 schedules 同款约定）
        // 全局色板接入宿主设计令牌（--dsw-alias-*）：主题/壁纸类插件改令牌即可影响本面板；
        // 未安装主题插件时令牌不存在，自动回落到原来的硬编码色，外观与旧版一致
        const PRIMARY = 'var(--dsw-alias-button-info-fill, #0A84FF)'; // 全局主色调
        const SEC = 'var(--dsw-alias-label-secondary, rgba(36,41,47,0.62))';
        const DARK = 'var(--dsw-alias-label-primary, #1f2329)';
        const LINE = 'var(--dsw-alias-border-l1, rgba(31,35,41,0.08))';
        const AVATAR_COLORS = ['#0A84FF', '#7C5CFF', '#00A884', '#FF8D1A', '#E6553F', '#1F7AFF', '#0BBF9A', '#B26BFF'];
        // ---- 传输：document.baseURI 解析（桌面 shell 页面为 dsh-app://app/，同源转发到宿主）----
        function apiBase() {
            const url = new URL(document.baseURI || 'http://dsh.internal/');
            url.search = '';
            url.hash = '';
            if (!url.pathname.endsWith('/'))
                url.pathname += '/';
            return url.href;
        }
        async function callApi(path, payload, { signal } = {}) {
            const response = await fetch(new URL(path, apiBase()).href, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(payload ?? {}),
                signal,
            });
            const parsed = await response.json().catch(() => null);
            if (!response.ok || parsed === null || parsed.ok !== true || parsed.value === undefined) {
                // 业务失败消息可能在 value.message（如 ilinkQr 抛错被路由包成 {ok:false,value:{message}}）
                throw Object.assign(new Error(parsed?.value?.message ?? parsed?.error?.message ?? `HTTP ${response.status}`), { status: response.status });
            }
            return parsed.value;
        }
        // 本地图片 → 压缩后的 data URL（长边 ≤1600、JPEG 0.85）：避免几 MB 原图塞进配置
        function fileToBgDataUrl(file) {
            return new Promise((resolve, reject) => {
                if (!file || !/^image\//.test(String(file.type ?? ''))) {
                    reject(new Error('请选择图片文件'));
                    return;
                }
                const reader = new FileReader();
                reader.onerror = () => reject(new Error('读取失败'));
                reader.onload = () => {
                    const img = new Image();
                    img.onerror = () => reject(new Error('无法解码该图片'));
                    img.onload = () => {
                        const w0 = img.width || 1;
                        const h0 = img.height || 1;
                        const scale = Math.min(1, 1600 / Math.max(w0, h0));
                        const cv = document.createElement('canvas');
                        cv.width = Math.max(1, Math.round(w0 * scale));
                        cv.height = Math.max(1, Math.round(h0 * scale));
                        const cx = cv.getContext('2d');
                        if (!cx) {
                            resolve(String(reader.result ?? ''));
                            return;
                        }
                        cx.drawImage(img, 0, 0, cv.width, cv.height);
                        resolve(String(cv.toDataURL('image/jpeg', 0.85)));
                    };
                    img.src = String(reader.result ?? '');
                };
                reader.readAsDataURL(file);
            });
        }
        // 流式文本实时清洗：先剥已闭合 think 块，再截断未闭合的开头
        function liveText(raw) {
            const s = raw.replace(/<think>[\s\S]*?<\/think>/g, '');
            const cut = s.indexOf('<think');
            return (cut >= 0 ? s.slice(0, cut) : s).trim();
        }
        // 对话气泡线条图标（24×24 视框，currentColor 随侧边栏主题；DeepSeek 风格线条 SVG，不用图片）
        function ChatIcon(props) {
            const size = Number(props?.size) || 24;
            return h('svg', {
                width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true,
                style: { flex: 'none', display: 'block' },
            }, h('path', {
                d: 'M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7'
                    + 'a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z',
                stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
            }));
        }
        // 设置齿轮（feather 风格线条，currentColor）
        function GearIcon(props) {
            const size = Number(props?.size) || 20;
            return h('svg', {
                width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true,
                style: { flex: 'none', display: 'block' },
            }, h('circle', { cx: 12, cy: 12, r: 3.2, stroke: 'currentColor', 'stroke-width': 1.7 }), h('path', {
                d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33'
                    + 'a1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51a1.65 1.65 0 0 0-1.82.33'
                    + 'l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82a1.65 1.65 0 0 0-1.51-1H3'
                    + 'a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83'
                    + 'l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51'
                    + 'h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01'
                    + 'a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
                stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
            }));
        }
        // 发送箭头（↑）
        function SendIcon() {
            return h('svg', {
                width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true,
                style: { flex: 'none', display: 'block' },
            }, h('path', {
                d: 'M12 19V5M5 12l7-7 7 7',
                stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
            }));
        }
        const avatarColor = (name) => {
            let hash = 0;
            for (let i = 0; i < name.length; i++)
                hash = (hash * 31 + name.charCodeAt(i)) | 0;
            return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
        };
        function Avatar(props) {
            const size = Number(props?.size) || 26;
            return h('div', {
                style: {
                    flex: 'none', width: size + 'px', height: size + 'px', borderRadius: '50%',
                    background: avatarColor(props.name || '?'), color: '#fff',
                    fontSize: Math.round(size * 0.44) + 'px', fontWeight: 600, lineHeight: 1,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', userSelect: 'none',
                },
            }, (props.name || '?').slice(0, 1));
        }
        const fmt = (n, d = 2) => (typeof n === 'number' && Number.isFinite(n) ? Number(n).toFixed(d) : '—');
        function ServiceStatusPanel() {
            const [snapshot, setSnapshot] = react.useState({ phase: 'loading', value: null, reason: '' });
            const refreshRef = react.useRef(() => {});
            react.useEffect(() => {
                let stopped = false, running = false, nextTimer, requestController;
                const refresh = async () => {
                    if (stopped || running || document.hidden) return;
                    clearTimeout(nextTimer);
                    running = true;
                    const controller = new AbortController();
                    requestController = controller;
                    setSnapshot(previous => ({ ...previous, phase: 'loading', reason: '' }));
                    let deadline;
                    try {
                        const value = await Promise.race([
                            callApi('self/api/service-status', {}, { signal: controller.signal }),
                            new Promise((_, reject) => {
                                deadline = setTimeout(() => {
                                    controller.abort();
                                    reject(Object.assign(Error('timeout'), { name: 'TimeoutError' }));
                                }, 6500);
                            }),
                        ]);
                        if (!value?.components || value.schemaVersion !== 1 || !value.version
                            || !Number.isFinite(Date.parse(value.checkedAt)) || Date.now() - Date.parse(value.checkedAt) > 30000) {
                            throw Error('invalid-status');
                        }
                        if (!stopped && !document.hidden) setSnapshot({ phase: 'ready', value, reason: '' });
                    } catch (error) {
                        if (!stopped && !document.hidden) setSnapshot({ phase: 'error', value: null,
                            reason: error?.status === 404 ? '状态接口未加载，请重载 DSH'
                                : error?.name === 'TimeoutError' || controller.signal.aborted ? '状态检查超时，请重试'
                                    : '无法读取当前状态，请检查服务后重试' });
                    } finally {
                        clearTimeout(deadline);
                        running = false;
                        requestController = null;
                        if (!stopped && !document.hidden) nextTimer = setTimeout(refresh, 10000);
                    }
                };
                refreshRef.current = refresh;
                const visibility = () => {
                    clearTimeout(nextTimer);
                    if (document.hidden) {
                        requestController?.abort();
                        setSnapshot({ phase: 'paused', value: null, reason: '页面在后台，已暂停状态检查' });
                    } else { void refresh(); }
                };
                document.addEventListener('visibilitychange', visibility);
                void refresh();
                return () => {
                    stopped = true;
                    clearTimeout(nextTimer);
                    requestController?.abort();
                    document.removeEventListener('visibilitychange', visibility);
                };
            }, []);
            const status = snapshot.value;
            const names = { transport: 'QQ登录', reception: '消息上报', chat: '文字', storage: '保存', speech: '说话', recognition: '听语音', image: '图片', scheduler: '队列' };
            const receptionReasons = { 'callback-signature-mismatch': '上报签名不一致，请运行桌面一键启动修复',
                'callback-address-mismatch': '上报地址不匹配，请检查本机QQ配置', 'callback-disabled': '消息上报已关闭',
                'callback-ambiguous': '存在重复上报配置', 'binding-unavailable': '机器人身份绑定未就绪',
                'callback-config-unavailable': '无法读取QQ上报配置', 'callback-config-invalid': 'QQ上报配置格式异常',
                'unsupported-configuration': '当前QQ连接需单独检查', 'partial-configuration': '部分账号上报异常',
                'no-enabled-account': '未启用QQ账号', 'needs-reload': '请重载聊天服务',
                'service-unavailable': '接收诊断暂不可用', timeout: '接收诊断超时' };
            const latencyText = value => !value?.samples ? '尚无成功样本'
                : `${value.samples}条，中位${(value.medianMs / 1000).toFixed(1)}秒，P95 ${(value.p95Ms / 1000).toFixed(1)}秒${value.sufficientSamples ? '' : '（样本不足）'}`;
            const stageLabels = { intent: '意图', quote: '引用', vision: '识图', audio: '识音', reply: '回复处理',
                gallery: '图库', context: '上下文', generation: '模型生成', review: '审核', repair: '修正', voice: '语音', delivery: 'QQ投递', queue: '排队' };
            const stateLabels = { ready: '就绪', offline: '离线', 'not-configured': '未就绪', disabled: '关闭', loading: '保存中', degraded: '异常', unknown: '待确认' };
            const rows = status ? Object.entries(names).map(([key, name]) => {
                const item = status.components[key] ?? { state: 'unknown' };
                const text = key === 'recognition' && item.reason === 'recognition-not-integrated'
                    ? item.tool?.filesReady ? '本机工具就绪，QQ 待接入' : 'QQ 待接入'
                    : key === 'transport' && item.state === 'ready' ? '在线'
                        : key === 'reception' ? item.state === 'ready' ? '落盘配置一致'
                            : receptionReasons[item.reason] ?? '接收状态待确认'
                        : key === 'image' && item.reason === 'gallery-only' ? '图库可用'
                            : item.busy ? '忙碌' : stateLabels[item.state] ?? '待确认';
                return { key, name, item, text };
            }).sort((a, b) => (a.item.state === 'ready' ? 1 : 0) - (b.item.state === 'ready' ? 1 : 0)) : [];
            if (status) rows.push({ key: 'received', name: '实际收件',
                item: { state: status.components.reception?.eventDeliveryVerified ? 'ready' : 'unknown' },
                text: status.components.reception?.eventDeliveryVerified ? `本次运行已接收 ${status.components.reception.observedMessages} 条消息` : '本次运行待首条消息' });
            return h('section', { 'aria-label': '服务状态', 'data-service-status': snapshot.phase,
                style: { flex: 'none', maxHeight: '32vh', overflowY: 'auto', padding: '8px 14px', borderBottom: `1px solid ${LINE}`, fontSize: '11px' } },
                h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
                    h('strong', { style: { color: DARK } }, '服务状态'),
                    h('span', { role: snapshot.phase === 'error' ? 'alert' : 'status', style: { color: SEC } },
                        snapshot.reason || (snapshot.phase === 'loading' ? '检查中…' : status ? `最近检查 ${new Date(status.checkedAt).toLocaleTimeString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' })}` : '等待检查')),
                    h('button', { type: 'button', disabled: snapshot.phase === 'loading', onClick: () => void refreshRef.current(),
                        style: { marginLeft: 'auto', border: `1px solid ${LINE}`, borderRadius: '8px', background: 'transparent', color: PRIMARY, padding: '3px 8px', cursor: 'pointer', font: 'inherit' } },
                        snapshot.phase === 'loading' ? '检查中…' : '刷新状态')),
                rows.length ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '5px 8px', marginTop: '7px' } },
                    rows.map(({ key, name, item, text }) => h('span', { key,
                        style: { padding: '3px 7px', borderRadius: '7px', background: item.state === 'ready' ? 'rgba(10,132,255,0.07)' : 'rgba(245,166,35,0.10)',
                            color: item.state === 'ready' ? DARK : '#925700', overflowWrap: 'anywhere' } }, `${name} · ${text}`))) : null,
                status ? h('details', { style: { marginTop: '6px', color: SEC, overflowWrap: 'anywhere' } },
                    h('summary', { style: { cursor: 'pointer' } }, '版本与任务详情'),
                    h('div', { style: { paddingTop: '5px', lineHeight: 1.7 } },
                        `运行版本 ${status.version}；聊天 ${status.components.chat?.loadedVersion ?? '未确认'}。`, h('br'),
                        `聊天处理中 ${status.components.scheduler?.active ?? '—'}，等待 ${status.components.scheduler?.pending ?? '—'}；语音等待 ${status.components.speech?.waiting ?? '—'}。`, h('br'),
                        `上报元事件 ${status.components.reception?.observedMetaEvents ?? '—'}，拒绝事件 ${status.components.reception?.rejectedEvents ?? '—'}；元事件含启动探针，不作为实际消息。`, h('br'),
                        `最近收件 ${status.components.reception?.lastMessageAt ? new Date(status.components.reception.lastMessageAt).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' }) : '本次运行尚未观察到'}。`, h('br'),
                        `模型结果 ${status.components.chat?.modelResponseVerified ? '本次运行已观察到' : '待实际回复'}；QQ回执 ${status.components.chat?.qqDeliveryObserved ? '本次运行已确认' : '待实际回复'}。`, h('br'),
                        `文字耗时：${latencyText(status.components.chat?.textLatency)}；语音耗时：${latencyText(status.components.chat?.voiceLatency)}。`, h('br'),
                        `当前窗口已观测 ${status.components.chat?.metricsSamples ?? '—'} 个回合，仅统计本次进程最近200回合；成功耗时包含QQ回执等待，子阶段存在嵌套，不可直接相加。`, h('br'),
                        `最近异常阶段：${stageLabels[status.components.chat?.lastFailureStage] ?? (status.components.chat?.lastFailureAt ? '未定位' : '暂无记录')}。`, h('br'),
                        status.components.chat?.lastFailure ? h('div', { role: 'status' }, `最近回复异常：${status.components.chat.lastFailure.label}。${status.components.chat.lastFailure.action}`) : null,
                        status.components.image?.lastFailure ? h('div', null, `最近图片异常：${status.components.image.lastFailure.label}。${status.components.image.lastFailure.action}`) : null,
                        status.components.storage?.primary?.diagnosis ? h('div', null, `保存检查：${status.components.storage.primary.diagnosis.label}。${status.components.storage.primary.diagnosis.action}`) : null,
                        '上报配置来自本机落盘文件；当前进程的事件观测在重启后重新计数。', h('br'),
                        '就绪表示可尝试，真实收发、声音听感和新图画质仍需正常使用验收。',
                        ['failed', 'degraded'].includes(status.components.storage?.state) ? h('div', null, '保存异常，请先使用下方提示重试保存。') : null)) : null);
        }
        function ChatPanel() {
            const [agents, setAgents] = react.useState([]);
            const [activeId, setActiveId] = react.useState(null);
            const [msgs, setMsgs] = react.useState([]);
            const [streamText, setStreamText] = react.useState('');
            const [streaming, setStreaming] = react.useState(false);
            const [note, setNote] = react.useState('');
            const [input, setInput] = react.useState('');
            const [form, setForm] = react.useState(null);
            const [confirmDel, setConfirmDel] = react.useState(null);
            const [settingsOpen, setSettingsOpen] = react.useState(false);
            const [settingsNote, setSettingsNote] = react.useState('');
            const [storageForm, setStorageForm] = react.useState({ memoryDir: '', emotionDir: '', feelingDir: '', diaryDir: '', stickerDir: '', stickerEnabled: false });
            // 本地语音设置与运行状态
            const [voiceForm, setVoiceForm] = react.useState({ enabled: false, delivery: 'chat', maxChars: 120, timeoutMs: 120000 });
            const [voiceRuntime, setVoiceRuntime] = react.useState(null);
            const [voiceLoaded, setVoiceLoaded] = react.useState(false);
            const [voiceBusy, setVoiceBusy] = react.useState(false);
            const [voiceLibrary, setVoiceLibrary] = react.useState(null);
            const [voiceLibraryError, setVoiceLibraryError] = react.useState('');
            const [voiceTestNote, setVoiceTestNote] = react.useState('');
            // ReMe 知识库同步（v0.11.0）：workspace 目录 + 启用开关
            const [remeForm, setRemeForm] = react.useState({ enabled: false, dir: '' });
            // 主动聊天（v0.11.0；v0.11.1 频率改为情绪驱动）：事件驱动主动发消息（早晚安 + 随机分享）
            const [activeForm, setActiveForm] = react.useState({ enabled: false });
            // 外观（v0.11.2）：面板透明度 0.2~1 + 聊天区背景图（data:URL 或链接）+ 压暗程度 0~0.9
            const [bgForm, setBgForm] = react.useState({ opacity: 0.6, image: '', dim: 0.35 });
            const [bgNote, setBgNote] = react.useState('');
            const [agentMenuOpen, setAgentMenuOpen] = react.useState(false);
            const [models, setModels] = react.useState(null);
            const [modelSel, setModelSel] = react.useState({ provider: '', model: '' });
            const [modelMenuOpen, setModelMenuOpen] = react.useState(false);
            const [dbg, setDbg] = react.useState(null);
            const [dbgOpen, setDbgOpen] = react.useState(false);
            const [storageInfo, setStorageInfo] = react.useState({ memoryDir: '', emotionDir: '', feelingDir: '', diaryDir: '', stickerDir: '', stickerEnabled: false });
            const [chatStorage, setChatStorage] = react.useState(null);
            const [storageRetryBusy, setStorageRetryBusy] = react.useState(false);
            const [storageRetryNote, setStorageRetryNote] = react.useState('');
            react.useEffect(() => {
                let stopped = false, loading = false;
                const refresh = async () => {
                    if (loading) return;
                    loading = true;
                    try {
                        const health = await callApi('self/api/chat-storage-status');
                        if (!stopped) setChatStorage(health);
                    } catch { /* Keep a known warning when the host is temporarily unavailable. */ }
                    finally { loading = false; }
                };
                void refresh();
                const timer = setInterval(() => void refresh(), 5000);
                return () => { stopped = true; clearInterval(timer); };
            }, []);
            const retryChatStorage = async () => {
                setStorageRetryBusy(true); setStorageRetryNote('');
                try { setChatStorage(await callApi('self/api/chat-storage-retry')); }
                catch { setStorageRetryNote('重试未完成，请稍后再试。'); }
                finally { setStorageRetryBusy(false); }
            };
            // ---- 多实例平台接入（v0.9.7）：每平台账号列表 + 单个行内编辑表单（editId=null 关闭）----
            const [wxAccounts, setWxAccounts] = react.useState([]);
            const [wxPort, setWxPort] = react.useState(9527);
            const [wxListening, setWxListening] = react.useState(false);
            const [wxPersonal, setWxPersonal] = react.useState({ phase: 'off', nick: '', error: '' });
            const [wxEditId, setWxEditId] = react.useState(null); // 'new'=新增，id=编辑，null=关闭
            const [wxEdit, setWxEdit] = react.useState({ name: '', enabled: true, mode: 'ilink', token: '', appId: '', appSecret: '', agentId: '', port: 9527, personalOnly: '' });
            const [wxQr, setWxQr] = react.useState({ accId: '', active: false, qrUrl: '', qrImg: '', status: '', message: '', verifyCode: '', nonce: 0 });
            const [fsAccounts, setFsAccounts] = react.useState([]);
            const [fsEditId, setFsEditId] = react.useState(null);
            const [fsEdit, setFsEdit] = react.useState({ name: '', enabled: true, appId: '', appSecret: '', agentId: '', encryptKey: '' });
            const [qqAccounts, setQqAccounts] = react.useState([]);
            const [qqEditId, setQqEditId] = react.useState(null);
            const [qqEdit, setQqEdit] = react.useState({ name: '', enabled: true, apiBase: 'http://127.0.0.1:3000', accessToken: '', agentId: '', allowGroups: '' });
            const [accConfirmDel, setAccConfirmDel] = react.useState(''); // 平台账号删除两步确认（'wx:id' 形式）
            const [lifeView, setLifeView] = react.useState(null);
            const [lifeCfg, setLifeCfg] = react.useState({ enabled: false, jobTitle: '', company: '', gender: '女' });
            const [lifeStatuses, setLifeStatuses] = react.useState({});
            const [lifeFocusId, setLifeFocusId] = react.useState(null); // 「人生」按钮锁定的查看对象（null=跟随当前选中伙伴）
            const lifeCardRef = react.useRef(null);
            const [diaries, setDiaries] = react.useState([]);
            const [diaryWin, setDiaryWin] = react.useState(null); // 日记本独立窗口：当前展示的伙伴（null=关闭）
            const [diaryWinBusy, setDiaryWinBusy] = react.useState(false); // 窗口内「写一篇」进行中
            const [diaryWinNote, setDiaryWinNote] = react.useState(''); // 窗口内操作提示
            const [backupBusy, setBackupBusy] = react.useState(''); // 一键备份/恢复进行中标记
            const backupFileRef = react.useRef(null); // 隐藏文件选择框
            const [backupSel, setBackupSel] = react.useState([]); // 导出范围：勾选的伙伴 id（空=全部）
            const listRef = react.useRef(null);
            const inputRef = react.useRef(null);
            const pendingRef = react.useRef([]); // 页面连发防抖：窗口内累积的待发消息
            const pendingTimerRef = react.useRef(null); // 防抖计时器
            const streamingRef = react.useRef(false); // 流式状态镜像（异步 flush 判断用）
            const active = agents.find((a) => a.id === activeId) ?? null;
            const lifeTargetId = lifeFocusId ?? activeId;
            const lifeTarget = agents.find((a) => a.id === lifeTargetId) ?? active;
            // ---- 调试快照（情绪/感情等详情）。v0.10.0 实体化：按当前伙伴 agentId 查询其独立状态 ----
            const refreshDbg = async (id) => {
                try {
                    const [s, st] = await Promise.all([
                        callApi('self/api/state', { agentId: id ?? activeId ?? '' }),
                        callApi('self/api/settings-get').catch(() => null),
                    ]);
                    setDbg(s);
                    if (st?.storage)
                        setStorageInfo({ ...st.storage, stickerEnabled: st?.sticker?.enabled === true });
                }
                catch { /* 快照缺失时调试条显示占位 */ }
            };
            const loadHistory = async (id) => {
                try {
                    const v = await callApi('self/api/chat-history', { agentId: id });
                    setMsgs(v?.messages ?? []);
                }
                catch (e) {
                    setNote(`历史读取失败：${e?.message ?? ''}`);
                }
            };
            // 模型目录（可能较慢，异步填充；失败仅剩「跟随宿主」选项）
            const loadModels = async () => {
                try {
                    const v = await callApi('self/api/models');
                    setModels({ default: v?.default ?? null, groups: Array.isArray(v?.groups) ? v.groups : [] });
                    if (v?.current)
                        setModelSel({ provider: String(v.current.provider ?? ''), model: String(v.current.model ?? '') });
                }
                catch { /* 目录不可用 → 下拉只显示跟随宿主 */ }
            };
            // 状态栏：每个伙伴当前在干什么（life-status 查询即推进懒模拟引擎）
            const refreshLifeStatuses = async () => {
                try {
                    const v = await callApi('self/api/life-status');
                    const map = {};
                    for (const r of (v?.agents ?? []))
                        map[String(r.agentId)] = String(r.activity ?? '');
                    setLifeStatuses(map);
                }
                catch { /* 状态栏获取失败静默 */ }
            };
            // 挂载：载入名册 → 选中第一个 → 载历史 + 调试快照 + 模型目录
            react.useEffect(() => {
                void (async () => {
                    try {
                        const v = await callApi('self/api/agents-list');
                        const list = v?.agents ?? [];
                        setAgents(list);
                        if (list.length > 0) {
                            setActiveId(list[0].id);
                            void loadHistory(list[0].id);
                            void refreshDbg(list[0].id);
                        }
                        else {
                            void refreshDbg();
                        }
                        void loadModels();
                        void refreshLifeStatuses();
                    }
                    catch (e) {
                        setNote(`加载失败：${e?.message ?? ''}`);
                    }
                })();
                // eslint-disable-next-line react-hooks/exhaustive-deps
            }, []);
            // 状态栏定时刷新：查询同时推进生活模拟（1 分钟粒度足够「正在干什么」）
            react.useEffect(() => {
                const t = setInterval(() => { void refreshLifeStatuses(); }, 60_000);
                return () => clearInterval(t);
                // eslint-disable-next-line react-hooks/exhaustive-deps
            }, []);
            // 微信/飞书/QQ 消息镜像到页面历史：轮询检测新消息自动渲染。
            // 生成中跳过（避免覆盖本地流式气泡）；远端条数或末条 ts 与本地一致则不动（零开销重渲染）。
            react.useEffect(() => {
                if (!activeId)
                    return;
                const t = setInterval(() => {
                    // 生成中、或还有待发消息（30s 防抖窗口内服务端尚未落库）时跳过：
                    // 否则服务端历史比本地少，整表替换会把你刚发的气泡抹掉，等落库才重新出现
                    if (streaming || pendingRef.current.length)
                        return;
                    void (async () => {
                        try {
                            const v = await callApi('self/api/chat-history', { agentId: activeId });
                            const incoming = v?.messages ?? [];
                            setMsgs((prev) => {
                                // 只接受「不比本地旧」的快照：条数变多，或条数相同但末条有更新
                                const changed = incoming.length > prev.length
                                    || (incoming.length === prev.length && incoming.length > 0
                                        && incoming[incoming.length - 1]?.ts !== prev[prev.length - 1]?.ts);
                                return changed ? incoming : prev;
                            });
                        }
                        catch { /* 轮询失败静默，下个周期重试 */ }
                    })();
                }, 5_000);
                return () => clearInterval(t);
                // eslint-disable-next-line react-hooks/exhaustive-deps
            }, [activeId, streaming]);
            // 新消息/流式增量 → 自动滚到底
            react.useEffect(() => {
                const el = listRef.current;
                if (el)
                    el.scrollTop = el.scrollHeight;
            }, [msgs.length, streamText, activeId]);
            const selectAgent = (id) => {
                if (streaming || id === activeId)
                    return;
                setActiveId(id);
                setNote('');
                setConfirmDel(null);
                setAgentMenuOpen(false);
                void loadHistory(id);
            };
            const submitForm = async () => {
                if (!form)
                    return;
                const name = form.name.trim();
                if (!name) {
                    setSettingsNote('名字不能为空');
                    return;
                }
                try {
                    if (form.id) {
                        const v = await callApi('self/api/agents-update', { id: form.id, name, persona: form.persona });
                        setAgents((prev) => prev.map((a) => (a.id === form.id ? v.agent : a)));
                    }
                    else {
                        const v = await callApi('self/api/agents-create', { name, persona: form.persona, gender: form.gender ?? undefined });
                        setAgents((prev) => [...prev, v.agent]);
                        setActiveId(v.agent.id);
                        setMsgs([]);
                    }
                    setForm(null);
                    setSettingsNote('');
                }
                catch (e) {
                    setSettingsNote(e?.message ?? '保存失败');
                }
            };
            const deleteAgent = async (id) => {
                try {
                    await callApi('self/api/agents-delete', { id });
                    const rest = agents.filter((a) => a.id !== id);
                    setAgents(rest);
                    setConfirmDel(null);
                    if (id === activeId) {
                        setActiveId(rest.length ? rest[0].id : null);
                        setMsgs([]);
                        if (rest.length)
                            void loadHistory(rest[0].id);
                    }
                    // 伙伴删除后各平台账号的绑定自动回落「默认（第一个）」——回复时按 agentId 找不到即取第一个
                }
                catch (e) {
                    setSettingsNote(e?.message ?? '删除失败');
                }
            };
            // ---- 多实例账号保存/删除（v0.9.7）：三个平台统一 save/delete 入口 ----
            /** 保存账号：id 存在=更新，缺省=新增；成功后用返回的 accounts 列表整体刷新 */
            const saveAccount = async (platform, payload) => {
                const ep = platform === 'wechat' ? 'wechat-save' : platform === 'feishu' ? 'feishu-save' : 'qq-save';
                try {
                    const v = await callApi(`self/api/${ep}`, payload);
                    if (platform === 'wechat') {
                        setWxAccounts(v?.accounts ?? []);
                        setWxPort(Number(v?.port) || 9527);
                        setWxListening(v?.listening === true);
                        if (v?.personal)
                            setWxPersonal(v.personal);
                    }
                    else if (platform === 'feishu') {
                        setFsAccounts(v?.accounts ?? []);
                    }
                    else {
                        setQqAccounts(v?.accounts ?? []);
                    }
                    return v;
                }
                catch (e) {
                    setSettingsNote(e?.message ?? '保存失败');
                    return null;
                }
            };
            /** 删除账号：服务端停循环/清凭据并持久化；成功后刷新对应列表 */
            const deleteAccount = async (platform, id) => {
                const ep = platform === 'wechat' ? 'wechat-account-delete' : platform === 'feishu' ? 'feishu-account-delete' : 'qq-account-delete';
                try {
                    const v = await callApi(`self/api/${ep}`, { id });
                    if (platform === 'wechat') {
                        setWxAccounts(v?.accounts ?? wxAccounts.filter((a) => a.id !== id));
                        if (wxQr.accId === id)
                            setWxQr({ accId: '', active: false, qrUrl: '', qrImg: '', status: '', message: '', verifyCode: '', nonce: 0 });
                    }
                    else if (platform === 'feishu') {
                        setFsAccounts(v?.accounts ?? fsAccounts.filter((a) => a.id !== id));
                    }
                    else {
                        setQqAccounts(v?.accounts ?? qqAccounts.filter((a) => a.id !== id));
                    }
                    setAccConfirmDel('');
                    setSettingsNote('已删除');
                }
                catch (e) {
                    setSettingsNote(e?.message ?? '删除失败');
                }
            };
            const chooseModel = async (provider, model) => {
                setModelMenuOpen(false);
                try {
                    const v = await callApi('self/api/model-set', { provider, model });
                    if (v?.selection)
                        setModelSel({ provider: String(v.selection.provider ?? ''), model: String(v.selection.model ?? '') });
                }
                catch (e) {
                    setNote(e?.message ?? '模型切换失败');
                }
            };
            const openSettings = () => {
                setSettingsOpen(true);
                setSettingsNote('');
                setConfirmDel(null);
                setForm(null);
                setLifeFocusId(null);
                void refreshLifeStatuses();
                setVoiceLoaded(false);
                setVoiceRuntime(null);
                setVoiceLibrary(null);
                setVoiceLibraryError('');
                setVoiceTestNote('');
                void (async () => {
                    try {
                        const v = await callApi('self/api/voice-settings-get');
                        setVoiceForm(v.settings);
                        setVoiceRuntime(v.runtime);
                        setVoiceLoaded(true);
                        try { setVoiceLibrary(await callApi('self/api/voice-library-list')); }
                        catch (e) { setVoiceLibraryError(e?.message ?? '音色目录读取失败'); }
                    } catch (e) { setVoiceTestNote(e?.message ?? '语音设置读取失败'); }
                })();
                void (async () => {
                    try {
                        const v = await callApi('self/api/settings-get');
                        if (v?.storage) {
                            setStorageForm({
                                memoryDir: String(v.storage.memoryDir ?? ''),
                                emotionDir: String(v.storage.emotionDir ?? ''),
                                feelingDir: String(v.storage.feelingDir ?? ''),
                                diaryDir: String(v.storage.diaryDir ?? ''),
                                stickerDir: String(v.storage.stickerDir ?? ''),
                                stickerEnabled: v?.sticker?.enabled === true,
                            });
                        }
                        setRemeForm({
                            enabled: v?.reme?.enabled === true,
                            dir: String(v?.reme?.dir ?? ''),
                        });
                        setActiveForm({ enabled: v?.active?.enabled === true });
                        setBgForm({
                            opacity: typeof v?.bg?.opacity === 'number' ? v.bg.opacity : 0.6,
                            image: String(v?.bg?.image ?? ''),
                            dim: typeof v?.bg?.dim === 'number' ? v.bg.dim : 0.35,
                        });
                    }
                    catch { /* 读取失败保持空白 */ }
                })();
                void (async () => {
                    try {
                        const v = await callApi('self/api/wechat-get');
                        if (v) {
                            setWxAccounts(v.accounts ?? []);
                            setWxPort(Number(v.port) || 9527);
                            setWxListening(v.listening === true);
                            if (v.personal)
                                setWxPersonal(v.personal);
                        }
                    }
                    catch { /* 微信配置读取失败保持默认 */ }
                    try {
                        const f = await callApi('self/api/feishu-get');
                        if (f) {
                            setFsAccounts(f.accounts ?? []);
                            setWxPort(Number(f.port) || wxPort);
                        }
                    }
                    catch { /* 飞书配置读取失败保持默认 */ }
                    try {
                        const q = await callApi('self/api/qq-get');
                        if (q)
                            setQqAccounts(q.accounts ?? []);
                    }
                    catch { /* QQ 配置读取失败保持默认 */ }
                    // 模拟人生（当前选中伙伴）：懒推进由后端完成，查询即最新
                    await loadLifeView(activeId);
                })();
            };
            // 读取指定伙伴的人生详情到 lifeView/lifeCfg
            const loadLifeView = async (id) => {
                try {
                    const l = await callApi('self/api/life-get', id ? { agentId: id } : {});
                    if (l) {
                        setLifeView({
                            enabled: l.enabled === true, jobTitle: String(l.jobTitle ?? ''), company: String(l.company ?? ''),
                            activity: String(l.activity ?? ''), needs: l.needs ?? { energy: 0, hunger: 0, social: 0 },
                            npc: Array.isArray(l.npc) ? l.npc : [], pet: l.pet ?? null,
                            interests: Array.isArray(l.interests) ? l.interests : [], events: Array.isArray(l.events) ? l.events : [],
                            gender: String(l.gender ?? '女'), body: String(l.body ?? ''),
                        });
                        setLifeCfg({ enabled: l.enabled === true, jobTitle: String(l.jobTitle ?? ''), company: String(l.company ?? ''), gender: String(l.gender ?? '女') });
                    }
                }
                catch { /* 模拟人生读取失败保持空 */ }
            };
            // 「人生」按钮：查看指定伙伴的模拟人生详情并滚动到卡片
            const openLifeView = async (id) => {
                setLifeFocusId(id);
                await loadLifeView(id);
                setTimeout(() => lifeCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
            };
            // 拉取指定伙伴的日记（独立窗口打开时才调用；服务端从日记文件读取）
            const loadDiaries = async (id) => {
                try {
                    const v = await callApi('self/api/diary-list', id ? { agentId: id } : {});
                    if (v)
                        setDiaries(Array.isArray(v.diaries) ? v.diaries : []);
                }
                catch { /* 日记读取失败保持空 */ }
            };
            // 「日记」按钮：打开独立日记本窗口（懒加载——此刻才读取该伙伴的日记）
            const openDiaryWindow = async (agent) => {
                setDiaryWin(agent);
                setDiaries([]);
                setDiaryWinNote('');
                await loadDiaries(agent.id);
            };
            const closeDiaryWindow = () => {
                setDiaryWin(null);
                setDiaryWinNote('');
            };
            // 窗口内：手动让 TA 写一篇日记（当天已有也可追加），完成后刷新列表
            const genDiary = async () => {
                if (!diaryWin?.id || diaryWinBusy)
                    return;
                setDiaryWinBusy(true);
                try {
                    const v = await callApi('self/api/diary-generate', { agentId: diaryWin.id });
                    if (v) {
                        setDiaries(Array.isArray(v.diaries) ? v.diaries : []);
                        setDiaryWinNote(`已为 ${diaryWin.name} 写好一篇日记，已保存到日记文件`);
                    }
                }
                catch (e) {
                    setDiaryWinNote(e?.message ?? '日记生成失败');
                }
                finally {
                    setDiaryWinBusy(false);
                }
            };
            // 窗口内：导出当前伙伴全部日记为 Markdown 文件（浏览器下载，前端拼装无需后端）
            const exportDiaryMd = () => {
                if (!diaries.length || !diaryWin)
                    return;
                const pad2 = (n) => String(n).padStart(2, '0');
                const now = new Date();
                const stamp = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
                // 每篇一节：## 日期 星期（心情）+ 正文；节间分隔线；心情徽标并入标题行
                const sections = diaries.map((d) => {
                    const mood = Array.isArray(d.labels) && d.labels.length ? `（${d.labels.join('、')}）` : '';
                    return [`## ${d.day} ${d.weekday}${mood}`, '', String(d.text ?? '')].join('\n');
                });
                const md = [
                    `# ${diaryWin.name} 的日记`, '',
                    `> 共 ${diaries.length} 篇 · 导出于 ${stamp}`, '',
                    sections.join('\n\n---\n\n'), '',
                ].join('\n');
                const safeName = String(diaryWin.name).replace(/[\\/:*?"<>|]/g, '_').slice(0, 20) || '日记';
                const fname = `日记-${safeName}-${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}.md`;
                try {
                    // document 在本插件只声明了 baseURI，导出需要的 DOM 能力做局部断言
                    const doc = document;
                    const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown;charset=utf-8' }));
                    const a = doc.createElement('a');
                    a.href = url;
                    a.download = fname;
                    doc.body.appendChild(a);
                    a.click();
                    a.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 5000);
                    setDiaryWinNote(`已导出 ${diaries.length} 篇日记（${fname}）`);
                }
                catch (e) {
                    setDiaryWinNote(e?.message ?? '导出失败');
                }
            };
            // ---- 模拟人生操作 ----
            const saveLife = async (patch) => {
                try {
                    const l = await callApi('self/api/life-set', { agentId: lifeTargetId ?? undefined, ...patch });
                    if (l) {
                        setLifeView({
                            enabled: l.enabled === true, jobTitle: String(l.jobTitle ?? ''), company: String(l.company ?? ''),
                            activity: String(l.activity ?? ''), needs: l.needs ?? { energy: 0, hunger: 0, social: 0 },
                            npc: Array.isArray(l.npc) ? l.npc : [], pet: l.pet ?? null,
                            interests: Array.isArray(l.interests) ? l.interests : [], events: Array.isArray(l.events) ? l.events : [],
                            gender: String(l.gender ?? '女'), body: String(l.body ?? ''),
                        });
                        setLifeCfg({ enabled: l.enabled === true, jobTitle: String(l.jobTitle ?? ''), company: String(l.company ?? ''), gender: String(l.gender ?? '女') });
                    }
                    setSettingsNote(patch.reset === true ? `已重新生成 ${lifeTarget?.name ?? ''} 的人生设定` : '生活设定已保存');
                }
                catch (e) {
                    setSettingsNote(e?.message ?? '保存失败');
                }
            };
            const saveStorage = async () => {
                try {
                    const v = await callApi('self/api/settings-set', { ...storageForm });
                    if (v?.storage)
                        setStorageInfo({ ...v.storage, stickerEnabled: v?.sticker?.enabled === true });
                    setSettingsNote('存储设置已保存，数据已镜像写入');
                    void refreshDbg();
                }
                catch (e) {
                    setSettingsNote(e?.message ?? '保存失败');
                }
            };
            // ---- 本地语音设置：保存 + 只读状态检查 ----
            const selectVoice = async (id) => {
                if (voiceBusy || !voiceLibrary) return;
                setVoiceBusy(true);
                setVoiceLibraryError('');
                setVoiceTestNote('正在切换音色…');
                try {
                    const v = await callApi('self/api/voice-library-select', { id, expectedRevision: voiceLibrary.revision });
                    setVoiceLibrary(v.library);
                    setVoiceRuntime(v.runtime);
                    const current = v.library.voices.find(voice => voice.selected);
                    setVoiceTestNote('已切换为“' + (current?.label || '所选音色') + '”，下一条语音生效。');
                } catch (e) {
                    setVoiceTestNote(e?.message ?? '音色切换失败，原选择保留');
                    try { setVoiceLibrary(await callApi('self/api/voice-library-list')); } catch {}
                } finally { setVoiceBusy(false); }
            };
            const saveVoice = async () => {
                if (!voiceLoaded || voiceBusy) return;
                setVoiceBusy(true);
                setVoiceTestNote('保存中…');
                try {
                    const v = await callApi('self/api/voice-settings-set', voiceForm);
                    setVoiceForm(v.settings);
                    setVoiceRuntime(v.runtime);
                    setVoiceTestNote('语音设置已保存并生效');
                }
                catch (e) {
                    setVoiceTestNote(e?.message ?? '保存失败');
                }
                finally { setVoiceBusy(false); }
            };
            const testVoice = async () => {
                if (voiceBusy) return;
                setVoiceBusy(true);
                setVoiceTestNote('检查已保存的设置…');
                try {
                    const v = await callApi('self/api/voice-check');
                    if (v.runtime) setVoiceRuntime(v.runtime);
                    const reasons = {
                        'voice-disabled': '已保存的语音开关关闭',
                        'voice-review': '当前音色未启用或文件校验失败',
                        'voice-runtime': '本地语音程序缺失或不可读取，当前只能文字回复；查看 Windows 安全中心的保护历史',
                        'qq-connection': 'QQ接口未连接或未登录',
                        'qq-config': 'QQ配置不可用',
                        'chat-runtime': '聊天服务不可用或需要重载',
                    };
                    setVoiceTestNote(v.ready ? '服务就绪；真实发送和手机播放仍需验收' : (reasons[v.stage] ?? '语音尚未就绪'));
                }
                catch (e) {
                    setVoiceTestNote(e?.message ?? '检查失败');
                }
                finally { setVoiceBusy(false); }
            };
            // ---- 主动聊天（v0.11.0）：保存即生效（幂等，可随时开关）----
            const saveActive = async () => {
                try {
                    await callApi('self/api/settings-set', { activeEnabled: activeForm.enabled });
                    setSettingsNote('主动聊天设置已保存');
                }
                catch (e) {
                    setSettingsNote('保存失败：' + (e?.message ?? ''));
                }
            };
            // ---- 外观（v0.11.2）：面板透明度 + 聊天背景图，保存即生效 ----
            const saveBg = async () => {
                const img = bgForm.image.trim();
                if (img && !/^(data:image\/|https?:\/\/)/i.test(img)) {
                    setBgNote('背景图需为本地图片或 http(s) 链接');
                    return;
                }
                try {
                    await callApi('self/api/settings-set', { bgOpacity: bgForm.opacity, bgImage: img, bgDim: bgForm.dim });
                    setBgNote('外观设置已保存');
                }
                catch (e) {
                    setBgNote('保存失败：' + (e?.message ?? ''));
                }
            };
            // ---- ReMe 知识库同步（v0.11.0）：保存即生效（幂等，可随时开关）----
            const saveReme = async () => {
                try {
                    await callApi('self/api/settings-set', { remeEnabled: remeForm.enabled, remeDir: remeForm.dir });
                    setSettingsNote('ReMe 同步设置已保存');
                }
                catch (e) {
                    setSettingsNote(e?.message ?? '保存失败');
                }
            };
            // ---- 一键备份/恢复（v0.10.3；v0.10.4 可选导出范围：勾选伙伴=部分导出，空=全部）----
            const backupExport = async () => {
                setBackupBusy('export');
                try {
                    const snap = await callApi('self/api/backup-export', { agentIds: backupSel });
                    if (!snap)
                        throw new Error('导出失败');
                    const pad2 = (n) => String(n).padStart(2, '0');
                    const now = new Date();
                    const scopeTag = backupSel.length && backupSel.length < agents.length ? `${backupSel.length}伙伴` : '全部';
                    const fname = `dsh-self-backup-${scopeTag}-${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}.json`;
                    const doc = document;
                    const url = URL.createObjectURL(new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json;charset=utf-8' }));
                    const a = doc.createElement('a');
                    a.href = url;
                    a.download = fname;
                    doc.body.appendChild(a);
                    a.click();
                    a.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 5000);
                    const n = Array.isArray(snap.agents) ? snap.agents.length : 0;
                    setSettingsNote(backupSel.length && backupSel.length < agents.length
                        ? `已导出 ${n} 个伙伴的数据（${fname}）`
                        : `已导出全部 ${n} 个伙伴的数据（${fname}）`);
                }
                catch (e) {
                    setSettingsNote(e?.message ?? '导出失败');
                }
                finally {
                    setBackupBusy('');
                }
            };
            const backupImport = async (file) => {
                setBackupBusy('import');
                try {
                    const snap = JSON.parse(await file.text());
                    if (snap?.kind !== 'dsh-self-backup')
                        throw new Error('不是有效的 dsh-self 备份文件');
                    const n = Array.isArray(snap.agents) ? snap.agents.length : 0;
                    const exported = typeof snap.exportedAt === 'string' ? snap.exportedAt.slice(0, 10) : '未知日期';
                    // window 在本插件只声明了 __ModuleLoader__，confirm 做局部断言
                    const w = window;
                    const msg = snap.scope === 'partial'
                        ? `导入将把备份中的 ${n} 个伙伴（${exported} 导出）合并到当前：覆盖这些伙伴的聊天记录、日记、人生与情绪，不影响其他伙伴与本机配置，确定继续吗？`
                        : `导入将把当前所有陪聊数据（${n} 个伙伴、聊天记录、日记、人生、情绪等）替换为备份（${exported} 导出）的内容，确定继续吗？`;
                    if (!w.confirm(msg)) {
                        setBackupBusy('');
                        return;
                    }
                    await callApi('self/api/backup-import', { snapshot: snap });
                    setSettingsNote(`已从备份恢复 ${n} 个伙伴的数据`);
                    // 全量刷新：名册（activeId 失效则回落第一个）+ 历史/调试条（日记在独立窗口打开时才读取）
                    const v = await callApi('self/api/agents-list');
                    const list = (v?.agents ?? []);
                    setAgents(list);
                    const cur = list.some((a) => a.id === activeId) ? activeId : list[0]?.id;
                    if (cur && cur !== activeId)
                        setActiveId(cur);
                    if (cur)
                        await loadHistory(cur);
                    void refreshDbg();
                }
                catch (e) {
                    setSettingsNote(e?.message ?? '导入失败');
                }
                finally {
                    setBackupBusy('');
                }
            };
            // ---- 多实例账号编辑器：打开（带入账号或新建草稿）→ 提交保存 ----
            const openWxEdit = (acc) => {
                setAccConfirmDel('');
                setWxQr({ accId: '', active: false, qrUrl: '', qrImg: '', status: '', message: '', verifyCode: '', nonce: 0 });
                setWxEdit(acc
                    ? {
                        name: String(acc.name ?? ''), enabled: acc.enabled !== false, mode: acc.mode ?? 'ilink',
                        token: String(acc.token ?? ''), appId: String(acc.appId ?? ''), appSecret: String(acc.appSecret ?? ''),
                        agentId: String(acc.agentId ?? ''), port: wxPort, personalOnly: String(acc.personalOnly ?? ''),
                    }
                    : {
                        name: `微信账号 ${wxAccounts.length + 1}`, enabled: true, mode: 'ilink',
                        token: '', appId: '', appSecret: '', agentId: '', port: wxPort, personalOnly: '',
                    });
                setWxEditId(acc ? String(acc.id) : 'new');
            };
            const submitWxEdit = async () => {
                const v = await saveAccount('wechat', {
                    ...(wxEditId && wxEditId !== 'new' ? { id: wxEditId } : {}),
                    ...wxEdit,
                    port: Number(wxEdit.port) || wxPort,
                });
                if (v) {
                    setWxEditId(null);
                    setSettingsNote(wxEdit.mode === 'personal' ? '已保存，正在连接本机微信…'
                        : wxEdit.mode === 'official' ? '微信接入已保存，回调监听运行中' : '已保存（未扫码时在列表点「扫码绑定」）');
                }
            };
            const openFsEdit = (acc) => {
                setAccConfirmDel('');
                setFsEdit(acc
                    ? {
                        name: String(acc.name ?? ''), enabled: acc.enabled !== false,
                        appId: String(acc.appId ?? ''), appSecret: String(acc.appSecret ?? ''),
                        agentId: String(acc.agentId ?? ''), encryptKey: String(acc.encryptKey ?? ''),
                    }
                    : {
                        name: `飞书应用 ${fsAccounts.length + 1}`, enabled: true,
                        appId: '', appSecret: '', agentId: '', encryptKey: '',
                    });
                setFsEditId(acc ? String(acc.id) : 'new');
            };
            const submitFsEdit = async () => {
                const v = await saveAccount('feishu', { ...(fsEditId && fsEditId !== 'new' ? { id: fsEditId } : {}), ...fsEdit });
                if (v) {
                    setFsEditId(null);
                    setSettingsNote('飞书应用已保存');
                }
            };
            const openQqEdit = (acc) => {
                setAccConfirmDel('');
                setQqEdit(acc
                    ? {
                        name: String(acc.name ?? ''), enabled: acc.enabled !== false,
                        apiBase: String(acc.apiBase ?? 'http://127.0.0.1:3000'), accessToken: String(acc.accessToken ?? ''),
                        agentId: String(acc.agentId ?? ''), allowGroups: String(acc.allowGroups ?? ''),
                    }
                    : {
                        name: `QQ 机器人 ${qqAccounts.length + 1}`, enabled: true,
                        apiBase: 'http://127.0.0.1:3000', accessToken: '', agentId: '', allowGroups: '',
                    });
                setQqEditId(acc ? String(acc.id) : 'new');
            };
            const submitQqEdit = async () => {
                const v = await saveAccount('qq', { ...(qqEditId && qqEditId !== 'new' ? { id: qqEditId } : {}), ...qqEdit });
                if (v) {
                    setQqEditId(null);
                    setSettingsNote('QQ 机器人已保存');
                }
            };
            // ---- 微信 Bot（iLink）扫码绑定流程（按账号隔离）----
            const startQr = async (accId) => {
                setWxQr({ accId, active: false, qrUrl: '', qrImg: '', status: '', message: '', verifyCode: '', nonce: 0 });
                try {
                    // callApi 已解包 envelope：返回值即 ilinkQr 的结果 { ok, qrUrl, qrDataUrl }
                    const v = await callApi('self/api/wechat-ilink-qr', { accountId: accId, action: 'start' });
                    if (!v?.qrUrl) {
                        setWxQr({ accId, active: false, qrUrl: '', qrImg: '', status: '', message: String(v?.message ?? '生成二维码失败'), verifyCode: '', nonce: 0 });
                        return;
                    }
                    setWxQr({ accId, active: true, qrUrl: String(v.qrUrl), qrImg: String(v.qrDataUrl ?? ''), status: 'wait', message: '', verifyCode: '', nonce: 0 });
                }
                catch (e) {
                    setWxQr({ accId, active: false, qrUrl: '', qrImg: '', status: '', message: e?.message ?? '生成二维码失败', verifyCode: '', nonce: 0 });
                }
            };
            const cancelQr = () => {
                const accId = wxQr.accId;
                setWxQr({ accId: '', active: false, qrUrl: '', qrImg: '', status: '', message: '' });
                void callApi('self/api/wechat-ilink-qr', { accountId: accId, action: 'cancel' }).catch(() => { });
            };
            const unbindIlink = async (accId) => {
                try {
                    await callApi('self/api/wechat-ilink-qr', { accountId: accId, action: 'unbind' });
                    const w = await callApi('self/api/wechat-get').catch(() => null);
                    if (w) {
                        setWxAccounts(w.accounts ?? []);
                        setWxListening(w.listening === true);
                    }
                    setSettingsNote('已解除绑定');
                }
                catch (e) {
                    setSettingsNote(e?.message ?? '解除绑定失败');
                }
            };
            // 扫码轮询：服务端 pollLogin 本身是 35s 长轮询，客户端串行请求直到 confirmed/expired
            react.useEffect(() => {
                if (!settingsOpen || !wxQr.active)
                    return undefined;
                let stop = false;
                void (async () => {
                    while (!stop) {
                        try {
                            // callApi 已解包 envelope：返回值即 { ok, status?, message? }
                            const v = await callApi('self/api/wechat-ilink-qr', { accountId: wxQr.accId, action: 'poll', verifyCode: wxQr.verifyCode || undefined });
                            if (stop)
                                return;
                            if (v?.ok === false) {
                                setWxQr((p) => ({ ...p, active: false, qrUrl: '', qrImg: '', message: String(v.message ?? '扫码流程失败') }));
                                return;
                            }
                            const status = String(v?.status ?? 'wait');
                            setWxQr((p) => ({ ...p, status, message: String(v?.message ?? '') }));
                            if (status === 'confirmed') {
                                setWxQr((p) => ({ ...p, active: false }));
                                try {
                                    const w = await callApi('self/api/wechat-get');
                                    // 服务端绑定成功已写入账号凭据并启动循环，整体刷新账号列表即可
                                    if (w) {
                                        setWxAccounts(w.accounts ?? []);
                                        setWxListening(w.listening === true);
                                    }
                                }
                                catch { /* 状态刷新失败不影响绑定结果 */ }
                                setSettingsNote('微信 Bot 绑定成功，收发已启动');
                                return;
                            }
                            if (status === 'expired' || status === 'verify_code_blocked') {
                                setWxQr((p) => ({ ...p, active: false, qrUrl: '', qrImg: '', verifyCode: '', message: String(v?.message || '二维码已过期，请重新扫码绑定') }));
                                return;
                            }
                            if (status === 'need_verifycode') {
                                return; // 停轮询，等用户在输入框提交配对码（nonce 变化后重开）
                            }
                            if (status === 'binded_redirect') {
                                setWxQr((p) => ({ ...p, active: false, qrUrl: '', qrImg: '', message: String(v.message || '该微信账号已绑定过 Bot，无需重复扫码') }));
                                return;
                            }
                        }
                        catch (e) {
                            if (stop)
                                return;
                            setWxQr((p) => ({ ...p, message: e?.message ?? '轮询失败，重试中…' }));
                            await new Promise((r) => setTimeout(r, 2000));
                        }
                    }
                })();
                return () => { stop = true; };
                // eslint-disable-next-line react-hooks/exhaustive-deps
            }, [settingsOpen, wxQr.active, wxQr.nonce]);
            // 配对码提交：带着输入的验证码重开轮询
            const submitVerifyCode = () => {
                setWxQr((p) => ({ ...p, status: 'wait', message: '', nonce: (p.nonce ?? 0) + 1 }));
            };
            // 个人微信连接是异步过程：弹窗打开且为个人模式时每 3s 轮询连接状态
            react.useEffect(() => {
                if (!settingsOpen || !wxAccounts.some((a) => a.enabled && a.mode === 'personal'))
                    return undefined;
                const timer = setInterval(() => {
                    void (async () => {
                        try {
                            const v = await callApi('self/api/wechat-get');
                            if (v?.personal)
                                setWxPersonal(v.personal);
                        }
                        catch { /* 忽略轮询失败 */ }
                    })();
                }, 3000);
                return () => clearInterval(timer);
                // eslint-disable-next-line react-hooks/exhaustive-deps
            }, [settingsOpen, wxAccounts]);
            // QQ 连接状态轮询：弹窗打开且有启用的 QQ 账号时每 5s 拉状态（后端 10s 探测各账号 NapCat）
            react.useEffect(() => {
                if (!settingsOpen || !qqAccounts.some((a) => a.enabled))
                    return undefined;
                const timer = setInterval(() => {
                    void (async () => {
                        try {
                            const q = await callApi('self/api/qq-get');
                            if (q)
                                setQqAccounts(q.accounts ?? []);
                        }
                        catch { /* 忽略轮询失败 */ }
                    })();
                }, 5000);
                return () => clearInterval(timer);
                // eslint-disable-next-line react-hooks/exhaustive-deps
            }, [settingsOpen, qqAccounts.some((a) => a.enabled)]);
            /** 页面连发防抖：每条消息立即乐观上屏并入 pending 队列（新消息重置计时器重新等 30s），
             *  安静 30s 后合并成一条触发一次回合；流式回复进行中则等它结束后再发送，不再静默丢弃 */
            const PAGE_BURST_MS = 30_000;
            const send = () => {
                const text = input.trim();
                if (!active || !text)
                    return;
                setInput('');
                setNote('');
                setMsgs((prev) => [...prev, { role: 'user', content: text, ts: Date.now() }]);
                pendingRef.current.push(text);
                if (pendingTimerRef.current)
                    clearTimeout(pendingTimerRef.current);
                pendingTimerRef.current = setTimeout(() => { void flushPending(); }, PAGE_BURST_MS);
            };
            const flushPending = async () => {
                if (!pendingRef.current.length)
                    return;
                while (streamingRef.current)
                    await new Promise((r) => setTimeout(r, 300)); // 上一回合流式进行中：等它结束
                if (!active || !pendingRef.current.length)
                    return;
                const merged = pendingRef.current.join('\n');
                pendingRef.current = [];
                streamingRef.current = true;
                setStreaming(true);
                setStreamText('');
                let raw = '';
                let finalReply = '';
                let finalStickers = [];
                let finalVoice = '';
                try {
                    const resp = await fetch(new URL('self/api/chat-send', apiBase()).href, {
                        method: 'POST', headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ agentId: active.id, message: merged }),
                    });
                    if (!resp.ok || !resp.body) {
                        const parsed = await resp.json().catch(() => null);
                        throw new Error(parsed?.error?.message ?? `HTTP ${resp.status}`);
                    }
                    const reader = resp.body.getReader();
                    const dec = new TextDecoder();
                    let buf = '';
                    for (;;) {
                        const { done, value } = await reader.read();
                        if (done)
                            break;
                        buf += dec.decode(value, { stream: true });
                        let idx = buf.indexOf('\n');
                        while (idx >= 0) {
                            const line = buf.slice(0, idx).trim();
                            buf = buf.slice(idx + 1);
                            idx = buf.indexOf('\n');
                            if (!line)
                                continue;
                            let obj = null;
                            try {
                                obj = JSON.parse(line);
                            }
                            catch {
                                continue;
                            }
                            if (obj?.delta) {
                                raw += obj.delta;
                                setStreamText(liveText(raw));
                            }
                            if (obj?.asleep)
                                setNote(`${active.name} 睡着了，没有回复`); // 睡眠门控：睡着不回消息，只在状态行提示
                            if (obj?.error)
                                setNote(`回复出错：${obj.error}`);
                            if (obj?.voice)
                                finalVoice = String(obj.voice); // 后端 TTS 完成后推送（v0.11.0）
                            if (obj?.done) {
                                finalReply = String(obj.reply ?? '');
                                finalStickers = Array.isArray(obj.stickers) ? obj.stickers.filter((x) => typeof x === 'string') : [];
                            }
                        }
                    }
                }
                catch (e) {
                    setNote(e?.message ?? '发送失败');
                }
                finally {
                    streamingRef.current = false;
                    setStreaming(false);
                    setStreamText('');
                    if (finalReply || finalStickers.length || finalVoice) {
                        setMsgs((prev) => [...prev, {
                                role: 'assistant', content: finalReply, ts: Date.now(),
                                ...(finalStickers.length ? { stickers: finalStickers } : {}),
                                ...(finalVoice ? { voice: finalVoice } : {}),
                            }]);
                    }
                    // 排队消息由各自的防抖计时器（或自旋中的 flushPending）兜底发出，这里无需补发
                    void refreshDbg();
                    void inputRef.current?.focus?.();
                }
            };
            const onKeyDown = (e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent?.isComposing) {
                    e.preventDefault();
                    void send();
                }
            };
            // ---- 调试详情行 ----
            const debugLines = () => {
                const lines = [];
                const a = dbg?.affect;
                lines.push('情绪 affect：' + (a
                    ? `${(a.labels ?? []).join('/')} · 效价 ${fmt(a.valence)} · 唤醒 ${fmt(a.arousal)} · 强度 ${fmt(a.intensity)}`
                        + ` · 支配 ${fmt(a.dominance)} · 混合 ${a.mixed ? '是' : '否'} · 倾向 ${a.actionTendency ?? '—'}`
                    : '—'));
                lines.push('心境 mood：' + (dbg?.mood ? `效价 ${fmt(dbg.mood.valence)} · 唤醒 ${fmt(dbg.mood.arousal)}` : '—'));
                const i = dbg?.interoception;
                lines.push('内感受：' + (i
                    ? `挫败 ${fmt(i.frustration)} · 谨慎 ${fmt(i.caution)} · 工具调用 ${i.toolCalls ?? 0} · 守卫拦截 ${i.guardRejects ?? 0}`
                    : '—'));
                lines.push('元情绪：' + (dbg?.metaEmotion ? `${dbg.metaEmotion.label}（${dbg.metaEmotion.note ?? ''}）` : '—'));
                lines.push(`调节策略：${dbg?.regulation ?? '—'}`);
                const sm = dbg?.selfModel;
                if (sm) {
                    lines.push(`感情 selfModel：自我认知 ${sm.identity?.length ?? 0} 条 · 关系 ${sm.relations?.length ?? 0} 条 · 成长 ${sm.growth?.length ?? 0} 条`);
                    const triple = [['自我认知', sm.identity], ['关系', sm.relations], ['成长', sm.growth]];
                    for (const [k, arr] of triple) {
                        for (const t of (arr ?? []).slice(-3))
                            lines.push(`　· ${k}：${t}`);
                    }
                }
                lines.push('模型：' + (modelSel.provider && modelSel.model
                    ? `${modelSel.provider}/${modelSel.model}`
                    : `跟随宿主${models?.default ? `（${models.default.provider}/${models.default.model}）` : ''}`));
                lines.push(`存储：记忆 ${storageInfo.memoryDir || '（宿主默认）'} · 情绪 ${storageInfo.emotionDir || '（宿主默认）'} · 感情 ${storageInfo.feelingDir || '（宿主默认）'} · 日记 ${storageInfo.diaryDir || '（默认 ~/.dsh/diaries）'} · 表情包 ${storageInfo.stickerDir || '（默认 ~/.dsh/stickers）'} · 表情包功能 ${storageInfo.stickerEnabled ? '已启用' : '已关闭'} · ReMe 同步 ${remeForm.enabled ? '已启用' : '已关闭'} · 主动聊天 ${activeForm.enabled ? '已启用（频率随情绪）' : '已关闭'}`);
                return lines;
            };
            const moodLine = (() => {
                const a = dbg?.affect;
                if (!a || !a.labels?.length)
                    return '情绪：尚未感知';
                return `情绪：${a.labels.join(a.mixed ? ' + ' : '/')}（效价 ${fmt(a.valence)}）`;
            })();
            // ---- 顶栏：agent 快速切换（左）+ 设置齿轮（右，绿箭头位）----
            const menuItem = (selected) => ({
                padding: '6px 10px', borderRadius: '8px', cursor: 'pointer', font: 'inherit',
                fontSize: '13px', color: selected ? PRIMARY : DARK, background: selected ? 'rgba(10,132,255,0.08)' : 'transparent',
                display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap',
            });
            const topbar = h('div', {
                style: {
                    flex: 'none', display: 'flex', alignItems: 'center', gap: '8px',
                    padding: '10px 14px', borderBottom: `1px solid ${LINE}`,
                },
            }, h('div', { style: { position: 'relative' } }, h('button', {
                type: 'button',
                onClick: () => { void refreshLifeStatuses(); setAgentMenuOpen(!agentMenuOpen); },
                title: '切换陪聊伙伴',
                style: {
                    border: 'none', background: 'transparent', cursor: 'pointer', font: 'inherit',
                    display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 8px', borderRadius: '10px',
                },
            }, active ? h(Avatar, { name: active.name, size: 26 }) : null, h('span', { style: { fontSize: '15px', fontWeight: 600, color: DARK } }, active ? active.name : '未选择伙伴'), h('span', { style: { fontSize: '9px', color: SEC } }, '▾')), agentMenuOpen
                ? h('div', {
                    style: {
                        position: 'absolute', top: '38px', left: 0, minWidth: '180px', maxHeight: '260px', overflowY: 'auto',
                        background: '#fff', border: `1px solid ${LINE}`, borderRadius: '12px',
                        boxShadow: '0 8px 24px rgba(0,0,0,0.16)', zIndex: 40, padding: '6px',
                    },
                }, agents.map((a) => h('div', {
                    key: a.id, style: menuItem(a.id === activeId),
                    onClick: () => selectAgent(a.id),
                    title: a.persona || a.name,
                }, h(Avatar, { name: a.name, size: 20 }), h('div', { style: { display: 'flex', flexDirection: 'column', minWidth: 0 } }, h('span', null, a.name), lifeStatuses[a.id]
                    ? h('span', {
                        style: {
                            fontSize: '11px', color: SEC,
                            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '168px',
                        },
                    }, `· ${lifeStatuses[a.id]}`)
                    : null), a.id === activeId ? h('span', { style: { marginLeft: 'auto', fontSize: '12px' } }, '✓') : null)), h('div', {
                    style: { ...menuItem(false), color: PRIMARY, marginTop: '4px', borderTop: `1px solid ${LINE}`, paddingTop: '8px', borderRadius: '0' },
                    onClick: () => { setAgentMenuOpen(false); openSettings(); },
                }, '+ 新建 / 管理伙伴'))
                : null), h('div', { style: { flex: 1 } }), h('button', {
                type: 'button', onClick: () => openSettings(), title: '聊天设置',
                style: {
                    border: 'none', background: 'transparent', cursor: 'pointer', font: 'inherit',
                    color: SEC, padding: '6px', borderRadius: '8px', display: 'flex', alignItems: 'center',
                },
            }, h(GearIcon, { size: 20 })));
            // 状态栏：当前伙伴正在干什么（生活模拟懒推进，随轮询/对话刷新）
            const lifeStrip = active && lifeStatuses[active.id]
                ? h('div', {
                    style: {
                        flex: 'none', display: 'flex', alignItems: 'center', gap: '7px',
                        padding: '5px 16px', borderBottom: `1px solid ${LINE}`, background: 'rgba(48,209,88,0.05)',
                    },
                }, h('span', { style: { width: '7px', height: '7px', borderRadius: '50%', background: '#30D158', flexShrink: 0 } }), h('span', {
                    style: { fontSize: '12px', color: SEC, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
                }, `${active.name} · ${lifeStatuses[active.id]}`))
                : null;
            // ---- 气泡消息区 ----
            // 聊天背景图：铺在消息区（cover），首层白色渐变作压暗层保证气泡文字可读
            const bgImage = bgForm.image.trim();
            const bubbles = h('div', {
                ref: listRef,
                style: {
                    flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 18px',
                    display: 'flex', flexDirection: 'column', gap: '12px',
                    ...(bgImage
                        ? {
                            backgroundImage: `linear-gradient(rgba(255,255,255,${bgForm.dim}), rgba(255,255,255,${bgForm.dim})), url("${bgImage}")`,
                            backgroundSize: 'cover', backgroundPosition: 'center', backgroundRepeat: 'no-repeat',
                        }
                        : {}),
                },
            }, !active && agents.length === 0
                ? h('div', { style: { color: SEC, fontSize: '13px', textAlign: 'center', margin: 'auto' } }, '还没有陪聊伙伴，点右上角 ⚙ 创建一个吧')
                : msgs.length === 0 && !streaming
                    ? h('div', { style: { color: SEC, fontSize: '13px', textAlign: 'center', margin: 'auto' } }, active ? `和「${active.name}」说点什么吧` : '')
                    : msgs.flatMap((m, i) => {
                        // 一条消息按换行拆成多个独立气泡（配合 prompt 的短消息分条引导），
                        // 同一条消息首行带头像、后续行留空占位对齐——真人连发样式
                        const lines = String(m.content).split(/\n+/).map((s) => s.trim()).filter(Boolean);
                        const rels = Array.isArray(m.stickers) ? m.stickers : [];
                        const textLines = lines.length ? lines : (rels.length ? [] : [String(m.content)]);
                        const els = textLines.map((line, j) => h('div', {
                            key: `${i}-${j}`,
                            style: { display: 'flex', gap: '8px', alignItems: 'flex-end', justifyContent: m.role === 'user' ? 'flex-end' : 'flex-start' },
                        }, m.role === 'assistant' && j === 0 ? h(Avatar, { name: active?.name ?? '?', size: 26 }) : null, m.role === 'assistant' && j > 0 ? h('span', { style: { width: '26px', flexShrink: 0 } }) : null, 
                        // 双方统一：灰底大圆角气泡（specific-bubble / radius-xl / 10px 16px）
                        h('div', {
                            style: {
                                maxWidth: '70%',
                                padding: '10px 16px',
                                borderRadius: 'var(--dsw-radius-xl, 18px)',
                                background: 'var(--dsw-specific-bubble, #E9EBEF)',
                                color: DARK,
                                fontSize: '14px', lineHeight: '22px', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                            },
                        }, line)));
                        // 表情包：图片气泡追加在文字之后，图片由宿主本地图库经 GET self/api/sticker 直读
                        rels.forEach((rel, k) => {
                            els.push(h('div', {
                                key: `${i}-s${k}`,
                                style: { display: 'flex', gap: '8px', alignItems: 'flex-end', justifyContent: 'flex-start' },
                            }, !textLines.length && k === 0 ? h(Avatar, { name: active?.name ?? '?', size: 26 }) : h('span', { style: { width: '26px', flexShrink: 0 } }), h('img', {
                                src: new URL('self/api/sticker?path=' + encodeURIComponent(rel), apiBase()).href,
                                alt: '表情包',
                                style: { maxWidth: '150px', maxHeight: '150px', borderRadius: '12px', display: 'block' },
                            })));
                        });
                        // 语音回复（v0.11.0）：assistant 消息带 voice（TTS 缓存 hash）时追加原生音频播放器
                        if (m.role === 'assistant' && typeof m.voice === 'string' && m.voice) {
                            els.push(h('div', {
                                key: `${i}-v`,
                                style: { display: 'flex', gap: '8px', alignItems: 'flex-end', justifyContent: 'flex-start' },
                            }, h('span', { style: { width: '26px', flexShrink: 0 } }), h('audio', {
                                controls: true,
                                src: new URL('self/api/voice?file=' + encodeURIComponent(m.voice), apiBase()).href,
                                style: { height: '34px', maxWidth: '240px' },
                            })));
                        }
                        return els;
                    }), streaming
                ? h('div', { style: { display: 'flex', gap: '8px', alignItems: 'flex-end', justifyContent: 'flex-start' } }, h(Avatar, { name: active?.name ?? '?', size: 26 }), h('div', {
                    style: {
                        maxWidth: '70%', padding: '10px 16px', borderRadius: 'var(--dsw-radius-xl, 18px)',
                        background: 'var(--dsw-specific-bubble, #E9EBEF)',
                        color: DARK, fontSize: '14px', lineHeight: '22px',
                        whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                    },
                }, (streamText || '…') + ' ▌'))
                : null);
            // ---- 调试条（红箭头位：情绪/感情详情，可展开）----
            const debugBar = h('div', { style: { flex: 'none', borderTop: `1px solid ${LINE}` } }, h('div', {
                style: {
                    display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap',
                    padding: '5px 16px', fontSize: '11px', color: SEC,
                },
            }, h('span', null, moodLine), dbg?.mood ? h('span', null, `心境 ${fmt(dbg.mood.valence)}`) : null, dbg?.interoception ? h('span', null, `挫败 ${fmt(dbg.interoception.frustration)} · 谨慎 ${fmt(dbg.interoception.caution)}`) : null, h('button', {
                type: 'button',
                onClick: () => { setDbgOpen(!dbgOpen); if (!dbgOpen)
                    void refreshDbg(); },
                style: {
                    marginLeft: 'auto', border: 'none', background: 'transparent', cursor: 'pointer',
                    font: 'inherit', fontSize: '11px', color: SEC, padding: '2px 4px',
                },
            }, dbgOpen ? '收起调试 ▴' : '调试详情 ▾')), dbgOpen
                ? h('div', {
                    style: {
                        margin: '0 16px 8px', padding: '8px 10px', borderRadius: '8px',
                        background: 'rgba(36,41,47,0.035)', fontSize: '11px', lineHeight: '18px', color: DARK,
                        maxHeight: '170px', overflowY: 'auto', whiteSpace: 'pre-wrap', fontFamily: 'Consolas, monospace',
                    },
                }, debugLines().join('\n'))
                : null);
            // ---- 输入胶囊（内含模型下拉=蓝箭头位 + 圆形发送按钮）----
            const canSend = !!active && !streaming && input.trim() !== '';
            const modelLabel = () => (modelSel.provider && modelSel.model
                ? modelSel.model
                : `跟随宿主${models?.default ? ` · ${models.default.model}` : ''}`);
            const inputPill = h('div', { style: { flex: 'none', padding: '10px 16px 12px' } }, note ? h('div', { style: { fontSize: '12px', color: '#d93026', margin: '0 4px 6px', lineHeight: '17px' } }, note) : null, 
            // 外观对齐原生 composer 卡片（InputBar.module.css .card）：大圆角、令牌底色、细描边、内部分段留白
            h('div', {
                style: {
                    border: '1px solid var(--dsw-alias-border-l2, rgba(36,41,47,0.10))',
                    borderRadius: 'var(--dsw-radius-panel, 14px)',
                    padding: '8px 0 0',
                    background: 'var(--dsw-specific-input-major, #ffffff)',
                    boxShadow: 'var(--dsw-elevation-soft, 0 1px 4px rgba(0,0,0,0.05))',
                    display: 'flex', flexDirection: 'column', gap: '12px',
                    boxSizing: 'border-box',
                },
            }, h('textarea', {
                ref: inputRef, value: input, rows: 2, maxLength: 2000,
                placeholder: active ? `给「${active.name}」发消息…` : '先在设置里创建一个陪聊伙伴',
                disabled: !active,
                onChange: (e) => setInput(e.target.value),
                onKeyDown: (e) => onKeyDown(e),
                className: 'dsh-self-composer-input',
                style: {
                    width: '100%', boxSizing: 'border-box', resize: 'none', border: 'none', outline: 'none',
                    font: 'inherit', fontSize: '14px', color: DARK, background: 'transparent',
                    lineHeight: '24px', minHeight: '36px', padding: '4px 8px 0 14px',
                },
            }), h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', padding: '2px 8px 6px' } }, h('div', { style: { position: 'relative' } }, h('button', {
                type: 'button',
                onClick: () => setModelMenuOpen(!modelMenuOpen),
                title: '切换聊天使用的模型',
                style: {
                    border: 'none', cursor: 'pointer', fontFamily: 'inherit', borderRadius: 'var(--dsw-radius-sm, 6px)',
                    fontSize: '13px', fontWeight: 500, lineHeight: '20px', color: SEC, height: '28px',
                    display: 'flex', alignItems: 'center', gap: '4px', padding: '0 20px 0 8px',
                    backgroundColor: 'transparent', backgroundRepeat: 'no-repeat',
                    backgroundPosition: 'right 4px center', backgroundSize: '12px 12px',
                    backgroundImage: 'url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'12\' height=\'12\' viewBox=\'0 0 12 12\' fill=\'none\'%3E%3Cpath d=\'M3 4.5L6 7.5L9 4.5\' stroke=\'%2381858C\' stroke-width=\'1.5\' stroke-linecap=\'round\' stroke-linejoin=\'round\'/%3E%3C/svg%3E")',
                },
            }, h('span', null, modelLabel()), h('span', { style: { fontSize: '9px' } }, '▾')), modelMenuOpen
                ? h('div', {
                    style: {
                        position: 'absolute', bottom: '30px', left: 0, width: '270px', maxHeight: '280px', overflowY: 'auto',
                        background: '#fff', border: `1px solid ${LINE}`, borderRadius: '12px',
                        boxShadow: '0 8px 24px rgba(0,0,0,0.16)', zIndex: 40, padding: '6px',
                    },
                }, h('div', {
                    key: '__host', style: menuItem(!modelSel.provider && !modelSel.model),
                    onClick: () => void chooseModel('', ''),
                }, h('span', null, '跟随宿主默认'), models?.default ? h('span', { style: { marginLeft: 'auto', fontSize: '11px', color: SEC } }, models.default.model) : null), (models?.groups ?? []).map((g) => h('div', { key: 'g-' + g.id }, h('div', { style: { fontSize: '11px', color: SEC, padding: '6px 10px 2px' } }, g.name), g.models.map((m) => h('div', {
                    key: m.id, style: menuItem(modelSel.provider === g.id && modelSel.model === m.id),
                    onClick: () => void chooseModel(g.id, m.id),
                }, h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis' } }, m.name), modelSel.provider === g.id && modelSel.model === m.id
                    ? h('span', { style: { marginLeft: 'auto', fontSize: '12px' } }, '✓') : null)))), (models?.groups ?? []).length === 0
                    ? h('div', { style: { fontSize: '12px', color: SEC, padding: '6px 10px' } }, '模型目录不可用，仅可跟随宿主')
                    : null)
                : null), h('button', {
                type: 'button', onClick: () => void send(),
                disabled: !canSend, title: '发送（Enter）',
                style: {
                    flex: 'none', width: '34px', height: '34px', borderRadius: '999px', border: 'none',
                    background: 'var(--dsw-alias-button-info-fill, #0A84FF)', color: '#fff',
                    cursor: canSend ? 'pointer' : 'default', transform: 'translateY(-2px)',
                    display: 'grid', placeItems: 'center', opacity: canSend ? 1 : 0.4,
                },
            }, h(SendIcon)))), h('div', { style: { fontSize: '11px', color: SEC, margin: '6px 6px 0', lineHeight: '16px' } }, 'Enter 发送 · Shift+Enter 换行 · 诚实边界：情绪是模拟状态，非真实主观感受'));
            // ---- 设置弹窗（绿箭头位打开）：agent 管理 + 存储文件夹 ----
            const inputStyle = {
                width: '100%', boxSizing: 'border-box', height: '32px',
                border: '1px solid rgba(36,41,47,0.18)', borderRadius: '8px',
                padding: '0 10px', font: 'inherit', fontSize: '13px', color: DARK, background: '#fff',
            };
            // ---- 多账号行展示辅助：状态徽标 / 伙伴名 / 删除按钮样式 ----
            const agentNameOf = (id) => agents.find((a) => a.id === id)?.name ?? '';
            const wxAccStatus = (acc) => {
                if (!acc.enabled)
                    return { text: '○ 已停用', color: SEC };
                if (acc.mode === 'ilink') {
                    const il = acc.ilink ?? {};
                    if (il.phase === 'connected')
                        return { text: '● 已连接', color: '#0A8842' };
                    if (il.phase === 'linking')
                        return { text: '◐ 连接中…', color: '#B87400' };
                    if (il.phase === 'error')
                        return { text: '✗ 连接异常', color: '#D64545' };
                    return { text: '○ 未绑定', color: SEC };
                }
                if (acc.mode === 'personal') {
                    if (wxPersonal.phase === 'connected')
                        return { text: `● 已连接：${wxPersonal.nick || '微信'}`, color: '#0A8842' };
                    if (wxPersonal.phase === 'starting')
                        return { text: '◐ 连接中…', color: '#B87400' };
                    if (wxPersonal.phase === 'error')
                        return { text: '✗ 连接失败', color: '#D64545' };
                    return { text: '○ 未连接', color: SEC };
                }
                return wxListening ? { text: '● 监听中', color: '#0A8842' } : { text: '○ 未监听', color: SEC };
            };
            const fsAccStatus = (acc) => {
                if (!acc.enabled)
                    return { text: '○ 已停用', color: SEC };
                if (acc.state?.phase === 'error')
                    return { text: '✗ 回调异常', color: '#D64545' };
                if (acc.state?.phase === 'listening' && wxListening)
                    return { text: '● 监听中', color: '#0A8842' };
                return { text: '◐ 启动中…', color: '#B87400' };
            };
            const qqAccStatus = (acc) => {
                if (!acc.enabled)
                    return { text: '○ 已停用', color: SEC };
                if (acc.state?.phase === 'connected')
                    return { text: `● ${acc.state.nick || '已连接'}`, color: '#0A8842' };
                if (acc.state?.phase === 'error')
                    return { text: '✗ 未连上', color: '#D64545' };
                return { text: '◐ 检测中…', color: '#B87400' };
            };
            const delBtn = (active) => ({
                border: 'none', cursor: 'pointer', font: 'inherit', flexShrink: 0,
                fontSize: '11px', padding: '0 8px', height: '24px', borderRadius: '12px',
                color: active ? '#fff' : '#d93026', background: active ? '#d93026' : 'transparent',
            });
            const settingsModal = !settingsOpen ? null : h('div', {
                style: {
                    position: 'fixed', inset: 0, background: 'rgba(15,18,20,0.4)', zIndex: 1000,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                },
                onClick: () => setSettingsOpen(false),
            }, h('div', {
                style: {
                    width: 'min(560px, 92vw)', maxHeight: '84vh', overflowY: 'auto', background: '#fff',
                    borderRadius: '14px', padding: '18px 20px', boxShadow: '0 12px 40px rgba(0,0,0,0.24)', font: 'inherit',
                },
                onClick: (e) => e.stopPropagation(),
            }, 
            // 头部
            h('div', { style: { display: 'flex', alignItems: 'center', marginBottom: '14px' } }, h('div', { style: { fontSize: '16px', fontWeight: 600, color: DARK } }, '聊天设置'), h('div', { style: { flex: 1 } }), h('button', {
                type: 'button', onClick: () => { setSettingsOpen(false); setLifeFocusId(null); }, title: '关闭',
                style: { border: 'none', background: 'transparent', cursor: 'pointer', fontSize: '16px', color: SEC, padding: '4px 8px', font: 'inherit' },
            }, '×')), 
            // 陪聊伙伴管理
            h('div', { style: { fontSize: '13px', fontWeight: 600, color: DARK, marginBottom: '6px' } }, '陪聊伙伴'), h('div', { style: { fontSize: '12px', color: SEC, marginBottom: '8px', lineHeight: '17px' } }, '每个伙伴有独立名字与人设，共享同一份模拟情绪与记忆。'), h('div', { style: { marginBottom: '4px' } }, agents.map((a) => h('div', {
                key: a.id,
                style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 0', borderBottom: `1px solid ${LINE}` },
            }, h(Avatar, { name: a.name, size: 28 }), h('div', { style: { flex: 1, minWidth: 0 } }, h('div', { style: { fontSize: '13px', fontWeight: 600, color: DARK } }, a.name), h('div', {
                style: { fontSize: '12px', color: SEC, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
            }, a.persona || '（无人设）'), lifeStatuses[a.id]
                ? h('div', { style: { display: 'flex', alignItems: 'center', gap: '5px', marginTop: '2px' } }, h('span', { style: { width: '6px', height: '6px', borderRadius: '50%', background: '#30D158', flexShrink: 0 } }), h('span', { style: { fontSize: '12px', color: SEC } }, lifeStatuses[a.id]))
                : null), h('button', {
                type: 'button', onClick: () => void openLifeView(a.id),
                title: `查看 ${a.name} 的模拟人生`,
                style: { border: `1px solid rgba(10,132,255,0.35)`, background: 'transparent', cursor: 'pointer', font: 'inherit', fontSize: '12px', color: PRIMARY, borderRadius: '12px', padding: '3px 10px' },
            }, '人生'), h('button', {
                type: 'button', onClick: () => void openDiaryWindow(a),
                title: `查看 ${a.name} 的日记`,
                style: { border: `1px solid rgba(10,132,255,0.35)`, background: 'transparent', cursor: 'pointer', font: 'inherit', fontSize: '12px', color: PRIMARY, borderRadius: '12px', padding: '3px 10px' },
            }, '日记'), h('button', {
                type: 'button', onClick: () => { setForm({ id: a.id, name: a.name, persona: a.persona ?? '', gender: null }); setSettingsNote(''); },
                style: { border: `1px solid rgba(36,41,47,0.16)`, background: 'transparent', cursor: 'pointer', font: 'inherit', fontSize: '12px', color: DARK, borderRadius: '12px', padding: '3px 10px' },
            }, '编辑'), h('button', {
                type: 'button',
                onClick: () => (confirmDel === a.id ? void deleteAgent(a.id) : setConfirmDel(a.id)),
                title: confirmDel === a.id ? '再点一次确认删除' : '删除',
                style: {
                    border: 'none', cursor: 'pointer', font: 'inherit',
                    fontSize: '12px', padding: '3px 8px', borderRadius: '12px',
                    color: confirmDel === a.id ? '#fff' : '#d93026',
                    background: confirmDel === a.id ? '#d93026' : 'transparent',
                },
            }, confirmDel === a.id ? '确认删除?' : '删除'))), agents.length === 0
                ? h('div', { style: { fontSize: '12px', color: SEC, padding: '8px 0' } }, '还没有伙伴，在下方创建第一个吧')
                : null), agents.length < 8 && !form
                ? h('button', {
                    type: 'button',
                    onClick: () => { setForm({ id: null, name: '', persona: '', gender: '女' }); setSettingsNote(''); },
                    style: {
                        marginTop: '8px', height: '30px', padding: '0 14px', border: `1px dashed rgba(36,41,47,0.24)`,
                        borderRadius: '15px', background: 'transparent', color: PRIMARY,
                        font: 'inherit', fontSize: '13px', cursor: 'pointer',
                    },
                }, '+ 新建伙伴')
                : null, 
            // 新建/编辑表单
            form
                ? h('div', { style: { border: `1px solid ${LINE}`, borderRadius: '10px', padding: '12px', margin: '10px 0', background: 'rgba(36,41,47,0.03)' } }, h('div', { style: { fontSize: '13px', fontWeight: 600, marginBottom: '8px', color: DARK } }, form.id ? '编辑伙伴' : '新建伙伴'), h('input', {
                    value: form.name, maxLength: 20, autoFocus: true,
                    placeholder: '名字（最多 20 个字）',
                    onChange: (e) => setForm({ ...form, name: e.target.value }),
                    style: { ...inputStyle, marginBottom: '8px' },
                }), h('textarea', {
                    value: form.persona, maxLength: 500, rows: 3,
                    placeholder: '人设（可选）：例如「温柔的话痨猫娘」「毒舌但靠谱的技术宅」',
                    onChange: (e) => setForm({ ...form, persona: e.target.value }),
                    style: {
                        width: '100%', boxSizing: 'border-box', marginBottom: '8px', resize: 'vertical',
                        border: '1px solid rgba(36,41,47,0.18)', borderRadius: '8px',
                        padding: '6px 10px', font: 'inherit', fontSize: '13px', color: DARK, background: '#fff',
                    },
                }), !form.id
                    ? h('label', { style: { display: 'block', marginBottom: '8px' } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, '性别'), h('select', {
                        value: form.gender ?? '女',
                        onChange: (e) => setForm({ ...form, gender: e.target.value }),
                        style: { width: '100%', boxSizing: 'border-box', border: '1px solid rgba(36,41,47,0.18)', borderRadius: '8px', padding: '6px 10px', font: 'inherit', fontSize: '13px', color: DARK, background: '#fff' },
                    }, h('option', { value: '女' }, '女'), h('option', { value: '男' }, '男')))
                    : null, h('div', { style: { display: 'flex', gap: '8px' } }, h('button', {
                    type: 'button', onClick: () => void submitForm(),
                    style: { height: '28px', padding: '0 14px', border: 'none', borderRadius: '14px', background: PRIMARY, color: '#fff', font: 'inherit', fontSize: '13px', cursor: 'pointer' },
                }, form.id ? '保存' : '创建'), h('button', {
                    type: 'button', onClick: () => { setForm(null); setSettingsNote(''); },
                    style: { height: '28px', padding: '0 14px', border: '1px solid rgba(36,41,47,0.18)', borderRadius: '14px', background: 'transparent', color: DARK, font: 'inherit', fontSize: '13px', cursor: 'pointer' },
                }, '取消')))
                : null, 
            // 存储文件夹
            h('div', { style: { fontSize: '13px', fontWeight: 600, color: DARK, margin: '16px 0 6px' } }, '存储位置'), h('div', { style: { fontSize: '12px', color: SEC, marginBottom: '8px', lineHeight: '17px' } }, '配置后对应数据会以 JSON 镜像写入该文件夹（宿主默认存储同时保留，重启后以文件夹数据为准）；留空使用宿主默认存储。'), h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, h('label', { style: { display: 'block' } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, '记忆（聊天记录与伙伴名册）'), h('input', {
                value: storageForm.memoryDir, placeholder: '例如 D:\\dsh-data\\memory，留空跟随宿主',
                onChange: (e) => setStorageForm({ ...storageForm, memoryDir: e.target.value }),
                style: inputStyle,
            })), h('label', { style: { display: 'block' } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, '情绪（情绪/心境/内感受状态）'), h('input', {
                value: storageForm.emotionDir, placeholder: '例如 D:\\dsh-data\\emotion，留空跟随宿主',
                onChange: (e) => setStorageForm({ ...storageForm, emotionDir: e.target.value }),
                style: inputStyle,
            })), h('label', { style: { display: 'block' } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, '感情（自我叙事）'), h('input', {
                value: storageForm.feelingDir, placeholder: '例如 D:\\dsh-data\\feeling，留空跟随宿主',
                onChange: (e) => setStorageForm({ ...storageForm, feelingDir: e.target.value }),
                style: inputStyle,
            })), h('label', { style: { display: 'block' } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, '日记（每伙伴一个 diary.<id>.json 文件）'), h('input', {
                value: storageForm.diaryDir, placeholder: '留空用默认 ~/.dsh/diaries',
                onChange: (e) => setStorageForm({ ...storageForm, diaryDir: e.target.value }),
                style: inputStyle,
            })), h('label', { style: { display: 'block' } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, '表情包图库（按分类存放，用过的会留在本地复用）'), h('input', {
                value: storageForm.stickerDir, placeholder: '留空用默认 ~/.dsh/stickers',
                onChange: (e) => setStorageForm({ ...storageForm, stickerDir: e.target.value }),
                style: inputStyle,
            })), h('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' } }, h('input', {
                type: 'checkbox', checked: storageForm.stickerEnabled === true,
                onChange: (e) => setStorageForm({ ...storageForm, stickerEnabled: e.target.checked === true }),
                style: { width: '15px', height: '15px', accentColor: PRIMARY, cursor: 'pointer' },
            }), h('div', { style: { fontSize: '12px', color: DARK } }, '启用图片表情包（关闭后聊天不再发图）'))), h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginTop: '10px' } }, h('button', {
                type: 'button', onClick: () => void saveStorage(),
                style: { height: '30px', padding: '0 16px', border: 'none', borderRadius: '15px', background: PRIMARY, color: '#fff', font: 'inherit', fontSize: '13px', cursor: 'pointer' },
            }, '保存存储设置'), settingsNote ? h('span', { style: { fontSize: '12px', color: '#0A8842' } }, settingsNote) : null), 
            // Voice choices are registered references; audition never changes selection.
            h('div', { style: { marginTop: '18px', fontSize: '13px', fontWeight: 600, color: DARK } }, '语音回复'),
            h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '18px', margin: '6px 0 10px' } },
                '先试听，再点“设为当前”。当前音色供这个机器人与主人、朋友的语音回复共同使用。QQ 私聊说“接下来语音聊”开启本人连续语音，说“改文字”切回；“这句用语音”只用一次。唱歌仍未开放。'),
            voiceRuntime ? h('div', { style: { fontSize: '12px', color: DARK, lineHeight: '20px', marginBottom: '10px', overflowWrap: 'anywhere' } },
                h('div', null, '当前音色：' + (voiceRuntime.voiceLabel || '未配置')),
                h('div', null, '文件检查：' + (voiceRuntime.speech?.identityVerified ? '通过' : '未通过') + ' · 当前开关：' + (voiceRuntime.enabled ? '开启' : '关闭')),
                h('div', null, '最近查询的队列：' + (voiceRuntime.queue?.active ? '生成中' : '空闲') + '，等待 ' + (voiceRuntime.queue?.waiting ?? 0) + ' 条')) : null,
            voiceLibraryError ? h('div', { role: 'alert', style: { color: '#b42318', fontSize: '12px' } }, voiceLibraryError) : null,
            voiceLibrary ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: '10px', marginBottom: '12px' } },
                ...voiceLibrary.voices.map(voice => h('div', { key: voice.id, style: { border: '1px solid ' + (voice.selected ? PRIMARY : '#ddd'), borderRadius: '10px', padding: '10px', minWidth: 0 } },
                    h('div', { style: { fontSize: '13px', color: DARK, fontWeight: 600 } }, voice.label, voice.selected ? ' · 当前' : ''),
                    h('div', { style: { fontSize: '12px', color: SEC, margin: '5px 0' } }, voice.description),
                    h('div', { style: { fontSize: '11px', color: SEC, marginBottom: '6px' } }, !voice.available ? '文件不可用' : voice.listeningReview === 'approved' ? '此前试听认可' : voice.timbreReview === 'approved' ? '音色已认可，语气调整待试听' : '可试听，可爱程度和自然度待你确认'),
                    voice.previewAvailable ? h('audio', { controls: true, preload: 'none', 'aria-label': voice.label + '试听',
                        src: '/self/api/voice-sample?id=' + encodeURIComponent(voice.id), style: { display: 'block', width: '100%', height: '34px', marginBottom: '7px' } }) : h('div', null, '试听暂不可用'),
                    h('button', { type: 'button', disabled: voiceBusy || !voice.available || voice.selected,
                        onClick: () => void selectVoice(voice.id), style: { ...inputStyle, cursor: 'pointer' } }, voice.selected ? '正在使用' : '设为当前')))) : null,
            h('fieldset', { disabled: !voiceLoaded || voiceBusy, style: { border: 0, margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '8px', minWidth: 0 } },
                h('label', { style: { fontSize: '12px', color: DARK } },
                    h('input', { type: 'checkbox', checked: voiceForm.enabled, onChange: e => setVoiceForm({ ...voiceForm, enabled: e.target.checked }) }), ' 启用 QQ 私聊语音输出（不影响听语音）'),
                h('label', { style: { fontSize: '12px', color: DARK } }, '说话语气 ',
                    h('select', { value: voiceForm.delivery, onChange: e => setVoiceForm({ ...voiceForm, delivery: e.target.value }), style: inputStyle },
                        h('option', { value: 'chat' }, '日常聊天'),
                        h('option', { value: 'playful' }, '轻松打趣'), h('option', { value: 'caring' }, '温柔关心'))),
                h('label', { style: { fontSize: '12px', color: DARK } }, '回复字数上限（1～120） ',
                    h('input', { type: 'number', min: 1, max: 120, step: 1, value: voiceForm.maxChars, onChange: e => setVoiceForm({ ...voiceForm, maxChars: Number(e.target.value) }), style: { ...inputStyle, width: '90px' } })),
                h('label', { style: { fontSize: '12px', color: DARK } }, '生成超时（1～180秒，含排队） ',
                    h('input', { type: 'number', min: 1, max: 180, step: 1, value: voiceForm.timeoutMs / 1000, onChange: e => setVoiceForm({ ...voiceForm, timeoutMs: Number(e.target.value) * 1000 }), style: { ...inputStyle, width: '90px' } }))),
            h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', marginTop: '10px' } },
                h('button', { type: 'button', disabled: !voiceLoaded || voiceBusy, onClick: () => void saveVoice(), style: { ...inputStyle, cursor: 'pointer' } }, '保存语音设置'),
                h('button', { type: 'button', disabled: voiceBusy, onClick: () => void testVoice(), style: { ...inputStyle, cursor: 'pointer' } }, '检查运行状态'),
                h('span', { role: 'status', style: { fontSize: '12px', color: SEC } }, voiceTestNote || (voiceLoaded ? '状态检查使用已保存的设置，不会发送消息。' : '正在读取语音设置…'))),

            // ReMe 知识库同步（v0.11.0）：陪聊对话逐字稿落到 ReMe workspace 的 companion 目录
            h('div', { style: { display: 'flex', alignItems: 'center', margin: '18px 0 6px' } }, h('div', { style: { fontSize: '13px', fontWeight: 600, color: DARK } }, 'ReMe 知识库同步')), h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px', marginBottom: '8px' } }, '把每天的陪聊对话写成逐字稿，落到 ReMe workspace 的 companion 目录，可被 reme_search 检索。该目录不在 ReMe 的 auto_dream 监听范围里，所以不会混进现有知识库。'), h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } }, h('input', { value: remeForm.dir, placeholder: 'ReMe workspace 目录，例如 D:/AI/deepseek harness/reme-workspace', onChange: (e) => setRemeForm({ ...remeForm, dir: e.target.value }), style: inputStyle }), h('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' } }, h('input', { type: 'checkbox', checked: remeForm.enabled === true, onChange: (e) => setRemeForm({ ...remeForm, enabled: e.target.checked === true }), style: { width: '15px', height: '15px', accentColor: PRIMARY, cursor: 'pointer' } }), h('div', { style: { fontSize: '12px', color: DARK } }, '启用对话同步到 ReMe'))), h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginTop: '10px' } }, h('button', { type: 'button', onClick: () => void saveReme(), style: { height: '30px', padding: '0 16px', border: 'none', borderRadius: '15px', background: PRIMARY, color: '#fff', font: 'inherit', fontSize: '13px', cursor: 'pointer' } }, '保存 ReMe 设置')), 
            // 主动聊天（v0.11.0；v0.11.1 频率改为情绪驱动）：事件驱动的主动消息（早晚安 + 生活分享）
            h('div', { style: { display: 'flex', alignItems: 'center', margin: '18px 0 6px' } }, h('div', { style: { fontSize: '13px', fontWeight: 600, color: DARK } }, '主动聊天')), h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px', marginBottom: '8px' } }, 'agent 会像真人一样主动发消息：起床/睡觉时报早晚安，生活中遇到有色彩的事（被夸/开黑赢/奶茶/赶需求…）会主动分享。纯事件驱动——没有想说的就安静待着，不会硬找话题。'), h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px', marginBottom: '8px' } }, '说话的疏密由她当下的情绪决定，不设固定频率：心情好、情绪有起伏、独处久了、心里攒着话 → 更主动；低落、烦躁、累了 → 明显安静。发到微信（绑定账号）并同步到页面聊天记录；睡着绝不发。'), h('div', { style: { display: 'flex', alignItems: 'center', gap: '12px' } }, h('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' } }, h('input', { type: 'checkbox', checked: activeForm.enabled === true, onChange: (e) => setActiveForm({ ...activeForm, enabled: e.target.checked === true }), style: { width: '15px', height: '15px', accentColor: PRIMARY, cursor: 'pointer' } }), h('div', { style: { fontSize: '12px', color: DARK } }, '启用主动聊天'))), h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginTop: '10px' } }, h('button', { type: 'button', onClick: () => void saveActive(), style: { height: '30px', padding: '0 16px', border: 'none', borderRadius: '15px', background: PRIMARY, color: '#fff', font: 'inherit', fontSize: '13px', cursor: 'pointer' } }, '保存主动聊天设置')), 
            // 外观（v0.11.2）：面板透明度 + 聊天区背景图
            h('div', { style: { display: 'flex', alignItems: 'center', margin: '18px 0 6px' } }, h('div', { style: { fontSize: '13px', fontWeight: 600, color: DARK } }, '外观')), h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px', marginBottom: '8px' } }, '默认 60% 半透明，壁纸与主题类插件能直接作用于这里；拉到 100% 恢复完全不透明的白卡。也可以给聊天区单独铺一张背景图。改动即时预览，点保存后长期生效。'), h('label', { style: { display: 'block', marginBottom: '10px' } }, h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } }, h('div', { style: { fontSize: '12px', color: DARK, width: '76px', flexShrink: 0 } }, '面板透明度'), h('input', {
                type: 'range', min: '20', max: '100', step: '1', value: String(Math.round(bgForm.opacity * 100)),
                onChange: (e) => setBgForm({ ...bgForm, opacity: Number(e.target.value) / 100 }),
                style: { flex: '1', accentColor: PRIMARY, cursor: 'pointer' },
            }), h('span', { style: { fontSize: '12px', color: SEC, width: '42px', textAlign: 'right' } }, Math.round(bgForm.opacity * 100) + '%'))), bgForm.image
                ? h('label', { style: { display: 'block', marginBottom: '10px' } }, h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } }, h('div', { style: { fontSize: '12px', color: DARK, width: '76px', flexShrink: 0 } }, '压暗程度'), h('input', {
                    type: 'range', min: '0', max: '90', step: '1', value: String(Math.round(bgForm.dim * 100)),
                    onChange: (e) => setBgForm({ ...bgForm, dim: Number(e.target.value) / 100 }),
                    style: { flex: '1', accentColor: PRIMARY, cursor: 'pointer' },
                }), h('span', { style: { fontSize: '12px', color: SEC, width: '42px', textAlign: 'right' } }, Math.round(bgForm.dim * 100) + '%')))
                : null, h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, h('label', {
                style: {
                    height: '30px', padding: '0 14px', border: `1px solid ${LINE}`, borderRadius: '15px',
                    background: '#fff', color: DARK, fontSize: '12px', cursor: 'pointer',
                    display: 'flex', alignItems: 'center',
                },
            }, '选择本地图片', h('input', {
                type: 'file', accept: 'image/*',
                onChange: (e) => {
                    const f = e.target.files?.[0];
                    if (e?.target)
                        e.target.value = '';
                    if (!f)
                        return;
                    void (async () => {
                        try {
                            const url = await fileToBgDataUrl(f);
                            setBgForm((p) => ({ ...p, image: url }));
                            setBgNote('图片已载入（已压缩），点「保存外观设置」生效');
                        }
                        catch (err) {
                            setBgNote('图片读取失败：' + (err?.message ?? ''));
                        }
                    })();
                },
                style: { display: 'none' },
            })), bgForm.image
                ? h('button', {
                    type: 'button',
                    onClick: () => setBgForm((p) => ({ ...p, image: '' })),
                    style: { height: '30px', padding: '0 12px', border: `1px solid ${LINE}`, borderRadius: '15px', background: '#fff', color: '#d93026', font: 'inherit', fontSize: '12px', cursor: 'pointer' },
                }, '清除图片')
                : null, bgForm.image
                ? h('span', { style: { fontSize: '11px', color: SEC } }, bgForm.image.startsWith('data:') ? '当前：本地图片' : '当前：图片链接')
                : null), h('input', {
                value: bgForm.image.startsWith('data:') ? '' : bgForm.image,
                placeholder: '或填图片链接 https://…（选了本地图片时此处留空）',
                onChange: (e) => setBgForm((p) => ({ ...p, image: e.target.value.trim() })),
                style: inputStyle,
            })), h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginTop: '10px' } }, h('button', {
                type: 'button', onClick: () => void saveBg(),
                style: { height: '30px', padding: '0 16px', border: 'none', borderRadius: '15px', background: PRIMARY, color: '#fff', font: 'inherit', fontSize: '13px', cursor: 'pointer' },
            }, '保存外观设置'), bgNote ? h('span', { style: { fontSize: '12px', color: SEC } }, bgNote) : null), 
            // 备份与恢复（v0.10.3）：一键导出/导入全部陪聊数据（不含 IM 接入凭据）
            h('div', { style: { display: 'flex', alignItems: 'center', margin: '18px 0 6px' } }, h('div', { style: { fontSize: '13px', fontWeight: 600, color: DARK } }, '备份与恢复')), h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px', marginBottom: '8px' } }, '导出伙伴的聊天记录、记忆、情绪、情感、日记、人生与配置为 JSON 文件；不勾选任何伙伴=全部导出，勾选后仅导出所选（导入时合并恢复，不影响其他伙伴）。不含微信/飞书/QQ 接入凭据。'), 
            // 导出范围：伙伴 chip 多选（v0.10.4）；全不选=全部
            agents.length
                ? h('div', { style: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px', marginBottom: '10px' } }, h('span', { style: { fontSize: '11px', color: SEC, flexShrink: 0 } }, backupSel.length ? `导出范围（已选 ${backupSel.length}/${agents.length}）：` : '导出范围（全部）：'), ...agents.map((a) => {
                    const on = backupSel.includes(a.id);
                    return h('button', {
                        key: a.id, type: 'button',
                        onClick: () => setBackupSel(on ? backupSel.filter((x) => x !== a.id) : [...backupSel, a.id]),
                        title: on ? '点击取消选择该伙伴' : '点击只导出该伙伴',
                        style: {
                            height: '22px', padding: '0 10px', borderRadius: '11px', font: 'inherit', fontSize: '11px', cursor: 'pointer',
                            border: `1px solid ${on ? PRIMARY : LINE}`,
                            background: on ? 'rgba(10,132,255,0.08)' : '#fff',
                            color: on ? PRIMARY : SEC,
                        },
                    }, (on ? '✓ ' : '') + a.name);
                }), backupSel.length
                    ? h('button', {
                        type: 'button', onClick: () => setBackupSel([]),
                        style: { height: '22px', padding: '0 8px', border: 'none', background: 'transparent', color: SEC, font: 'inherit', fontSize: '11px', cursor: 'pointer', textDecoration: 'underline' },
                    }, '清空（全部）')
                    : null)
                : null, h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, h('button', {
                type: 'button', onClick: () => void backupExport(),
                disabled: backupBusy !== '',
                style: { height: '28px', padding: '0 14px', border: 'none', borderRadius: '14px', background: PRIMARY, color: '#fff', font: 'inherit', fontSize: '12px', cursor: backupBusy ? 'default' : 'pointer', opacity: backupBusy ? 0.6 : 1 },
            }, backupBusy === 'export' ? '导出中…' : backupSel.length && backupSel.length < agents.length ? `导出备份（${backupSel.length} 个伙伴）` : '导出备份（全部）'), h('button', {
                type: 'button', onClick: () => backupFileRef.current?.click(),
                disabled: backupBusy !== '',
                style: { height: '28px', padding: '0 14px', border: `1px solid ${LINE}`, borderRadius: '14px', background: '#fff', color: SEC, font: 'inherit', fontSize: '12px', cursor: backupBusy ? 'default' : 'pointer', opacity: backupBusy ? 0.6 : 1 },
            }, backupBusy === 'import' ? '恢复中…' : '从备份恢复'), 
            // 隐藏文件选择框：change 后即触发导入（含确认弹窗）
            h('input', {
                key: 'backup-file', ref: backupFileRef, type: 'file', accept: '.json,application/json',
                style: { display: 'none' },
                onChange: (ev) => {
                    const f = ev.target?.files?.[0];
                    if (f)
                        void backupImport(f);
                    ev.target.value = ''; // 允许连续选择同一文件
                },
            })), 
            // 微信接入（多账号）：每账号独立模式/扫码/绑定伙伴，三平台共用回调监听端口
            h('div', { style: { display: 'flex', alignItems: 'center', margin: '18px 0 6px' } }, h('div', { style: { fontSize: '13px', fontWeight: 600, color: DARK } }, '微信接入'), wxAccounts.some((a) => a.enabled)
                ? (wxListening
                    ? h('span', { style: { fontSize: '11px', color: '#0A8842', marginLeft: 'auto' } }, `● 监听中 127.0.0.1:${wxPort}`)
                    : h('span', { style: { fontSize: '11px', color: '#B87400', marginLeft: 'auto' } }, '◐ 启动监听中…'))
                : h('span', { style: { fontSize: '11px', color: SEC, marginLeft: 'auto' } }, '○ 未启用')), h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px', marginBottom: '4px' } }, '可添加多个微信账号（Bot 扫码 / 公众号测试号 / 本机个人微信），各自绑定陪聊伙伴独立回复。'), ...wxAccounts.map((acc) => {
                const key = `wx:${acc.id}`;
                const st = wxAccStatus(acc);
                const qrOpen = wxQr.accId === acc.id;
                return h('div', { key: acc.id, style: { borderBottom: `1px solid ${LINE}`, padding: '9px 0' } }, h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, h('span', { style: { fontSize: '11px', color: st.color, flexShrink: 0, width: '92px' } }, st.text), h('div', { style: { flex: 1, minWidth: 0 } }, h('div', { style: { fontSize: '12px', fontWeight: 600, color: DARK, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, acc.name, h('span', { style: { fontSize: '10px', color: SEC, fontWeight: 400, marginLeft: '6px' } }, acc.mode === 'ilink' ? '微信Bot' : acc.mode === 'personal' ? '个人微信' : '测试号')), h('div', { style: { fontSize: '11px', color: SEC, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, `回复：${acc.agentId ? (agentNameOf(acc.agentId) || '（伙伴已删除，回落第一个）') : '默认（第一个）'}`)), acc.mode === 'ilink'
                    ? (acc.ilink?.bound
                        ? h('button', { type: 'button', onClick: () => void unbindIlink(acc.id),
                            style: { height: '24px', padding: '0 10px', border: `1px solid ${LINE}`, borderRadius: '12px', background: '#fff', color: '#d93026', font: 'inherit', fontSize: '11px', cursor: 'pointer', flexShrink: 0 } }, '解除绑定')
                        : h('button', { type: 'button', onClick: () => void startQr(acc.id),
                            style: { height: '24px', padding: '0 10px', border: 'none', borderRadius: '12px', background: PRIMARY, color: '#fff', font: 'inherit', fontSize: '11px', cursor: 'pointer', flexShrink: 0 } }, '扫码绑定'))
                    : null, h('button', { type: 'button', onClick: () => openWxEdit(acc),
                    style: { height: '24px', padding: '0 10px', border: '1px solid rgba(36,41,47,0.16)', borderRadius: '12px', background: 'transparent', color: DARK, font: 'inherit', fontSize: '11px', cursor: 'pointer', flexShrink: 0 } }, '编辑'), h('button', { type: 'button',
                    onClick: () => (accConfirmDel === key ? void deleteAccount('wechat', acc.id) : setAccConfirmDel(key)),
                    title: accConfirmDel === key ? '再点一次确认删除（连同扫码凭据与绑定）' : '删除',
                    style: delBtn(accConfirmDel === key) }, accConfirmDel === key ? '确认删除?' : '删除')), acc.mode === 'ilink' && acc.ilink?.phase === 'error' && acc.ilink?.error
                    ? h('div', { style: { fontSize: '11px', color: '#D64545', lineHeight: '17px', background: 'rgba(214,69,69,0.06)', border: '1px solid rgba(214,69,69,0.2)', borderRadius: '8px', padding: '6px 10px', marginTop: '6px' } }, acc.ilink.error)
                    : null, acc.mode === 'ilink' && !acc.ilink?.bound && !qrOpen
                    ? h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px', marginTop: '4px' } }, '通过腾讯官方 iLink Bot 接口收发消息，扫码授权一次即持续在线——无需公网穿透、不依赖本机微信客户端。')
                    : null, 
                // 扫码面板（该账号）
                qrOpen
                    ? h('div', { style: { display: 'flex', gap: '12px', alignItems: 'flex-start', marginTop: '8px' } }, wxQr.qrUrl
                        ? h('img', { src: wxQr.qrImg || wxQr.qrUrl, alt: '微信扫码二维码', style: { width: '150px', height: '150px', borderRadius: '8px', border: `1px solid ${LINE}`, flex: 'none' } })
                        : null, h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', paddingTop: '4px' } }, h('div', { style: { fontSize: '12px', color: DARK, fontWeight: 600 } }, wxQr.qrUrl
                        ? (wxQr.status === 'scaned' ? '已扫码，请在手机上确认'
                            : wxQr.status === 'need_verifycode' ? '请输入配对码'
                                : '请用微信扫码')
                        : '正在生成二维码…'), h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px' } }, wxQr.message || '打开手机微信 → 扫一扫，扫描左侧二维码并确认登录。'), wxQr.status === 'need_verifycode'
                        ? h('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, h('input', {
                            value: wxQr.verifyCode,
                            placeholder: '手机微信显示的数字',
                            maxLength: 8,
                            onChange: (e) => setWxQr((p) => ({ ...p, verifyCode: e.target.value.replace(/\D/g, '') })),
                            onKeyDown: (e) => { if (e.key === 'Enter')
                                submitVerifyCode(); },
                            style: { ...inputStyle, width: '130px', height: '28px', fontSize: '12px' },
                        }), h('button', {
                            type: 'button', onClick: submitVerifyCode,
                            style: { height: '28px', padding: '0 12px', border: 'none', borderRadius: '14px', background: PRIMARY, color: '#fff', font: 'inherit', fontSize: '12px', cursor: 'pointer' },
                        }, '确认'))
                        : null, h('button', {
                        type: 'button', onClick: cancelQr,
                        style: { alignSelf: 'flex-start', height: '26px', padding: '0 12px', border: `1px solid ${LINE}`, borderRadius: '13px', background: '#fff', color: SEC, font: 'inherit', fontSize: '12px', cursor: 'pointer' },
                    }, '取消')))
                    : null);
            }), wxEditId === null
                ? h('button', { type: 'button', onClick: () => openWxEdit(null),
                    style: { marginTop: '8px', height: '28px', padding: '0 14px', border: '1px dashed rgba(36,41,47,0.24)', borderRadius: '14px', background: 'transparent', color: PRIMARY, font: 'inherit', fontSize: '12px', cursor: 'pointer' } }, '+ 添加微信账号')
                : null, 
            // 微信账号编辑表单（新增/编辑共用）
            wxEditId !== null
                ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', background: 'rgba(10,132,255,0.04)', border: `1px solid ${LINE}`, borderRadius: '10px', padding: '10px 12px', marginTop: '8px' } }, h('div', { style: { display: 'flex', gap: '8px', alignItems: 'flex-end' } }, h('label', { style: { flex: 1 } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, '账号名称'), h('input', { value: wxEdit.name, maxLength: 30, placeholder: '如：小号 Bot',
                    onChange: (e) => setWxEdit({ ...wxEdit, name: e.target.value }), style: inputStyle })), h('label', { style: { display: 'flex', alignItems: 'center', gap: '5px', cursor: 'pointer', paddingBottom: '6px', flexShrink: 0 } }, h('input', { type: 'checkbox', checked: wxEdit.enabled,
                    onChange: (e) => setWxEdit({ ...wxEdit, enabled: e.target.checked }),
                    style: { width: '15px', height: '15px', accentColor: PRIMARY, cursor: 'pointer' } }), h('span', { style: { fontSize: '12px', color: DARK } }, '启用'))), 
                // 接入方式切换
                h('div', { style: { display: 'flex', gap: '12px', flexWrap: 'wrap' } }, ...[['ilink', '微信 Bot（扫码）'], ['official', '公众号测试号'], ['personal', '个人微信（本机）']].map(([m, label]) => h('label', { key: m, style: { display: 'flex', alignItems: 'center', gap: '5px', cursor: 'pointer' } }, h('input', { type: 'radio', name: 'wxmode2', checked: wxEdit.mode === m,
                    onChange: () => setWxEdit({ ...wxEdit, mode: m }),
                    style: { width: '14px', height: '14px', accentColor: PRIMARY, cursor: 'pointer' } }), h('span', { style: { fontSize: '12px', color: DARK } }, label)))), wxEdit.mode === 'official'
                    ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, h('label', { style: { display: 'block' } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, 'Token（自定义，需与测试号接口配置一致）'), h('input', { value: wxEdit.token, maxLength: 64, placeholder: '任意字符串，如 my-wechat-token',
                        onChange: (e) => setWxEdit({ ...wxEdit, token: e.target.value }), style: inputStyle })), h('div', { style: { display: 'flex', gap: '8px' } }, h('label', { style: { flex: 1 } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, 'appID'), h('input', { value: wxEdit.appId, maxLength: 64, placeholder: '测试号信息页的 appID（wx 开头）',
                        onChange: (e) => setWxEdit({ ...wxEdit, appId: e.target.value }), style: inputStyle })), h('label', { style: { flex: 1 } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, 'appSecret'), h('input', { value: wxEdit.appSecret, maxLength: 128, placeholder: '测试号信息页的 appSecret',
                        onChange: (e) => setWxEdit({ ...wxEdit, appSecret: e.target.value }), style: inputStyle }))), wxEditId !== 'new'
                        ? h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px' } }, `回调 URL：https://<公网地址>/self/api/wechat/official/${wxEditId}（内网穿透到本机 ${wxPort} 端口，明文模式）`)
                        : h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px' } }, '先保存，再用生成的回调 URL 去测试号页配置接口信息；用个人微信扫码关注测试号，先发一条消息开启 48 小时回复窗口。'))
                    : wxEdit.mode === 'personal'
                        ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, wxPersonal.phase === 'error'
                            ? h('div', { style: { fontSize: '11px', color: '#D64545', lineHeight: '17px', background: 'rgba(214,69,69,0.06)', border: '1px solid rgba(214,69,69,0.2)', borderRadius: '8px', padding: '8px 10px' } }, wxPersonal.error || '连接失败，详见 %TEMP%\\dsh-self-bridge.log')
                            : null, h('label', { style: { display: 'block' } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, '回复白名单（昵称/备注，逗号分隔；留空=回复所有好友私聊）'), h('input', { value: wxEdit.personalOnly, maxLength: 200, placeholder: '如：文件传输助手, 张三',
                            onChange: (e) => setWxEdit({ ...wxEdit, personalOnly: e.target.value }), style: inputStyle })), h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px' } }, '工作方式：读取本机微信 4.x 客户端收到的私聊消息，回复通过微信窗口自动输入发送。'
                            + '要求：本机微信已登录且窗口可打开；首次使用需在本机执行 pip install wechatauto-replica。'
                            + '多个账号时仅第一个启用的个人微信生效。'))
                        : h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px' } }, '保存后在列表点「扫码绑定」，用手机微信扫码授权即可（仅处理扫码账号本人发来的私聊文本；凭据失效时重新扫码）。'), h('div', { style: { display: 'flex', gap: '8px', alignItems: 'flex-end' } }, h('label', { style: { flex: 1 } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, '绑定的陪聊伙伴（该账号消息由谁回复）'), h('select', { value: wxEdit.agentId,
                    onChange: (e) => setWxEdit({ ...wxEdit, agentId: e.target.value }),
                    style: { ...inputStyle, height: '32px' } }, h('option', { value: '' }, '默认（伙伴列表第一个）'), agents.map((a) => h('option', { value: a.id, key: a.id }, a.name)))), h('button', { type: 'button', onClick: () => void submitWxEdit(),
                    style: { height: '32px', padding: '0 18px', border: 'none', borderRadius: '16px', background: PRIMARY, color: '#fff', font: 'inherit', fontSize: '13px', cursor: 'pointer', flexShrink: 0 } }, '保存'), h('button', { type: 'button', onClick: () => setWxEditId(null),
                    style: { height: '32px', padding: '0 14px', border: `1px solid ${LINE}`, borderRadius: '16px', background: '#fff', color: SEC, font: 'inherit', fontSize: '13px', cursor: 'pointer', flexShrink: 0 } }, '取消')))
                : null, 
            // 回调监听端口（微信/飞书/QQ 三平台共用）
            h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginTop: '8px' } }, h('span', { style: { fontSize: '12px', color: DARK, flexShrink: 0 } }, '回调监听端口'), h('input', { value: String(wxPort), type: 'number', min: 1024, max: 65535,
                onChange: (e) => setWxPort(Number(e.target.value) || 9527),
                style: { ...inputStyle, width: '110px' } }), h('button', { type: 'button', onClick: () => void callApi('self/api/wx-port-set', { port: wxPort }).then((v) => {
                    setWxPort(Number(v?.port) || wxPort);
                    setWxListening(v?.listening === true);
                    setSettingsNote(`端口已应用：${v?.port ?? wxPort}${v?.listening ? '（监听中）' : ''}`);
                }).catch((e) => setSettingsNote(e?.message ?? '端口修改失败')),
                style: { height: '28px', padding: '0 12px', border: '1px solid rgba(36,41,47,0.16)', borderRadius: '14px', background: '#fff', color: DARK, font: 'inherit', fontSize: '12px', cursor: 'pointer', flexShrink: 0 } }, '应用端口'), settingsNote ? h('span', { style: { fontSize: '12px', color: '#0A8842' } }, settingsNote) : null), 
            // 飞书接入（多应用）：每应用独立凭据/绑定伙伴，共用回调监听端口
            h('div', { style: { display: 'flex', alignItems: 'center', margin: '18px 0 6px' } }, h('div', { style: { fontSize: '13px', fontWeight: 600, color: DARK } }, '飞书接入'), fsAccounts.some((a) => a.enabled)
                ? (wxListening
                    ? h('span', { style: { fontSize: '11px', color: '#0A8842', marginLeft: 'auto' } }, `● 监听中 127.0.0.1:${wxPort}`)
                    : h('span', { style: { fontSize: '11px', color: '#B87400', marginLeft: 'auto' } }, '◐ 启动监听中…'))
                : h('span', { style: { fontSize: '11px', color: SEC, marginLeft: 'auto' } }, '○ 未启用')), h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px', marginBottom: '4px' } }, '可添加多个飞书自建应用（机器人），各自绑定陪聊伙伴独立回复。'), ...fsAccounts.map((acc) => {
                const key = `fs:${acc.id}`;
                const st = fsAccStatus(acc);
                return h('div', { key: acc.id, style: { borderBottom: `1px solid ${LINE}`, padding: '9px 0' } }, h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, h('span', { style: { fontSize: '11px', color: st.color, flexShrink: 0, width: '92px' } }, st.text), h('div', { style: { flex: 1, minWidth: 0 } }, h('div', { style: { fontSize: '12px', fontWeight: 600, color: DARK, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, acc.name, h('span', { style: { fontSize: '10px', color: SEC, fontWeight: 400, marginLeft: '6px' } }, String(acc.appId || '').slice(0, 14))), h('div', { style: { fontSize: '11px', color: SEC, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, `回复：${acc.agentId ? (agentNameOf(acc.agentId) || '（伙伴已删除，回落第一个）') : '默认（第一个）'}`)), h('button', { type: 'button', onClick: () => openFsEdit(acc),
                    style: { height: '24px', padding: '0 10px', border: '1px solid rgba(36,41,47,0.16)', borderRadius: '12px', background: 'transparent', color: DARK, font: 'inherit', fontSize: '11px', cursor: 'pointer', flexShrink: 0 } }, '编辑'), h('button', { type: 'button',
                    onClick: () => (accConfirmDel === key ? void deleteAccount('feishu', acc.id) : setAccConfirmDel(key)),
                    title: accConfirmDel === key ? '再点一次确认删除（仅移除接入，不影响聊天记录）' : '删除',
                    style: delBtn(accConfirmDel === key) }, accConfirmDel === key ? '确认删除?' : '删除')), acc.state?.phase === 'error' && acc.state?.error
                    ? h('div', { style: { fontSize: '11px', color: '#D64545', lineHeight: '17px', background: 'rgba(214,69,69,0.06)', border: '1px solid rgba(214,69,69,0.2)', borderRadius: '8px', padding: '6px 10px', marginTop: '6px' } }, acc.state.error)
                    : null);
            }), fsEditId === null
                ? h('button', { type: 'button', onClick: () => openFsEdit(null),
                    style: { marginTop: '8px', height: '28px', padding: '0 14px', border: '1px dashed rgba(36,41,47,0.24)', borderRadius: '14px', background: 'transparent', color: PRIMARY, font: 'inherit', fontSize: '12px', cursor: 'pointer' } }, '+ 添加飞书应用')
                : null, 
            // 飞书应用编辑表单
            fsEditId !== null
                ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', background: 'rgba(10,132,255,0.04)', border: `1px solid ${LINE}`, borderRadius: '10px', padding: '10px 12px', marginTop: '8px' } }, h('div', { style: { display: 'flex', gap: '8px', alignItems: 'flex-end' } }, h('label', { style: { flex: 1 } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, '应用名称'), h('input', { value: fsEdit.name, maxLength: 30, placeholder: '如：工作助手 Bot',
                    onChange: (e) => setFsEdit({ ...fsEdit, name: e.target.value }), style: inputStyle })), h('label', { style: { display: 'flex', alignItems: 'center', gap: '5px', cursor: 'pointer', paddingBottom: '6px', flexShrink: 0 } }, h('input', { type: 'checkbox', checked: fsEdit.enabled,
                    onChange: (e) => setFsEdit({ ...fsEdit, enabled: e.target.checked }),
                    style: { width: '15px', height: '15px', accentColor: PRIMARY, cursor: 'pointer' } }), h('span', { style: { fontSize: '12px', color: DARK } }, '启用'))), h('div', { style: { display: 'flex', gap: '8px' } }, h('label', { style: { flex: 1 } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, 'App ID'), h('input', { value: fsEdit.appId, maxLength: 64, placeholder: '开放平台应用凭证 cli_ 开头',
                    onChange: (e) => setFsEdit({ ...fsEdit, appId: e.target.value }), style: inputStyle })), h('label', { style: { flex: 1 } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, 'App Secret'), h('input', { value: fsEdit.appSecret, maxLength: 128, type: 'password', placeholder: '应用凭证页的 App Secret',
                    onChange: (e) => setFsEdit({ ...fsEdit, appSecret: e.target.value }), style: inputStyle }))), h('label', { style: { display: 'block' } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, 'Encrypt Key（可选，留空=明文模式）'), h('input', { value: fsEdit.encryptKey, maxLength: 128, placeholder: '事件订阅页的 Encrypt Key',
                    onChange: (e) => setFsEdit({ ...fsEdit, encryptKey: e.target.value }), style: inputStyle })), h('div', { style: { display: 'flex', gap: '8px', alignItems: 'flex-end' } }, h('label', { style: { flex: 1 } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, '绑定的陪聊伙伴（该应用消息由谁回复）'), h('select', { value: fsEdit.agentId,
                    onChange: (e) => setFsEdit({ ...fsEdit, agentId: e.target.value }),
                    style: { ...inputStyle, height: '32px' } }, h('option', { value: '' }, '默认（伙伴列表第一个）'), agents.map((a) => h('option', { value: a.id, key: a.id }, a.name)))), h('button', { type: 'button', onClick: () => void submitFsEdit(),
                    style: { height: '32px', padding: '0 18px', border: 'none', borderRadius: '16px', background: PRIMARY, color: '#fff', font: 'inherit', fontSize: '13px', cursor: 'pointer', flexShrink: 0 } }, '保存'), h('button', { type: 'button', onClick: () => setFsEditId(null),
                    style: { height: '32px', padding: '0 14px', border: `1px solid ${LINE}`, borderRadius: '16px', background: '#fff', color: SEC, font: 'inherit', fontSize: '13px', cursor: 'pointer', flexShrink: 0 } }, '取消')), fsEditId !== 'new'
                    ? h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px' } }, `事件订阅请求地址：https://<公网地址>/self/api/feishu/callback/${fsEditId}（内网穿透到本机 ${wxPort} 端口）；添加事件 im.message.receive_v1，发布应用版本后私聊机器人即可。`)
                    : h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px' } }, '先保存，再用生成的回调 URL 去开放平台配置事件订阅（添加 im.message.receive_v1 并发布版本）。'))
                : null, 
            // QQ 接入（多机器人）：每机器人对接各自 NapCat 实例，独立绑定伙伴
            h('div', { style: { display: 'flex', alignItems: 'center', margin: '18px 0 6px' } }, h('div', { style: { fontSize: '13px', fontWeight: 600, color: DARK } }, 'QQ 接入'), qqAccounts.some((a) => a.enabled)
                ? h('span', { style: { fontSize: '11px', color: '#0A8842', marginLeft: 'auto' } }, `● ${qqAccounts.filter((a) => a.enabled && a.state?.phase === 'connected').length}/${qqAccounts.filter((a) => a.enabled).length} 已连接`)
                : h('span', { style: { fontSize: '11px', color: SEC, marginLeft: 'auto' } }, '○ 未启用')), h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px', marginBottom: '4px' } }, '可添加多个 QQ 机器人（各自 NapCat 实例），私聊直接回、群聊白名单 @ 触发。'), ...qqAccounts.map((acc) => {
                const key = `qq:${acc.id}`;
                const st = qqAccStatus(acc);
                return h('div', { key: acc.id, style: { borderBottom: `1px solid ${LINE}`, padding: '9px 0' } }, h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, h('span', { style: { fontSize: '11px', color: st.color, flexShrink: 0, width: '92px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, st.text), h('div', { style: { flex: 1, minWidth: 0 } }, h('div', { style: { fontSize: '12px', fontWeight: 600, color: DARK, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, acc.name), h('div', { style: { fontSize: '11px', color: SEC, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, `${String(acc.apiBase || '')} · 回复：${acc.agentId ? (agentNameOf(acc.agentId) || '（伙伴已删除，回落第一个）') : '默认（第一个）'}`)), h('button', { type: 'button', onClick: () => openQqEdit(acc),
                    style: { height: '24px', padding: '0 10px', border: '1px solid rgba(36,41,47,0.16)', borderRadius: '12px', background: 'transparent', color: DARK, font: 'inherit', fontSize: '11px', cursor: 'pointer', flexShrink: 0 } }, '编辑'), h('button', { type: 'button',
                    onClick: () => (accConfirmDel === key ? void deleteAccount('qq', acc.id) : setAccConfirmDel(key)),
                    title: accConfirmDel === key ? '再点一次确认删除（仅移除接入，不影响聊天记录）' : '删除',
                    style: delBtn(accConfirmDel === key) }, accConfirmDel === key ? '确认删除?' : '删除')), acc.state?.phase === 'error' && acc.state?.error
                    ? h('div', { style: { fontSize: '11px', color: '#D64545', lineHeight: '17px', background: 'rgba(214,69,69,0.06)', border: '1px solid rgba(214,69,69,0.2)', borderRadius: '8px', padding: '6px 10px', marginTop: '6px' } }, acc.state.error)
                    : null);
            }), qqEditId === null
                ? h('button', { type: 'button', onClick: () => openQqEdit(null),
                    style: { marginTop: '8px', height: '28px', padding: '0 14px', border: '1px dashed rgba(36,41,47,0.24)', borderRadius: '14px', background: 'transparent', color: PRIMARY, font: 'inherit', fontSize: '12px', cursor: 'pointer' } }, '+ 添加 QQ 机器人')
                : null, 
            // QQ 机器人编辑表单
            qqEditId !== null
                ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', background: 'rgba(10,132,255,0.04)', border: `1px solid ${LINE}`, borderRadius: '10px', padding: '10px 12px', marginTop: '8px' } }, h('div', { style: { display: 'flex', gap: '8px', alignItems: 'flex-end' } }, h('label', { style: { flex: 1 } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, '机器人名称'), h('input', { value: qqEdit.name, maxLength: 30, placeholder: '如：小号 QQ',
                    onChange: (e) => setQqEdit({ ...qqEdit, name: e.target.value }), style: inputStyle })), h('label', { style: { display: 'flex', alignItems: 'center', gap: '5px', cursor: 'pointer', paddingBottom: '6px', flexShrink: 0 } }, h('input', { type: 'checkbox', checked: qqEdit.enabled,
                    onChange: (e) => setQqEdit({ ...qqEdit, enabled: e.target.checked }),
                    style: { width: '15px', height: '15px', accentColor: PRIMARY, cursor: 'pointer' } }), h('span', { style: { fontSize: '12px', color: DARK } }, '启用'))), h('div', { style: { display: 'flex', gap: '8px' } }, h('label', { style: { flex: 1 } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, 'OneBot API 地址'), h('input', { value: qqEdit.apiBase, maxLength: 200, placeholder: 'NapCat 默认 http://127.0.0.1:3000',
                    onChange: (e) => setQqEdit({ ...qqEdit, apiBase: e.target.value }), style: inputStyle })), h('label', { style: { flex: 1 } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, 'Access Token（可选）'), h('input', { value: qqEdit.accessToken, maxLength: 128, type: 'password', placeholder: 'NapCat 配置了才填',
                    onChange: (e) => setQqEdit({ ...qqEdit, accessToken: e.target.value }), style: inputStyle }))), h('div', { style: { display: 'flex', gap: '8px', alignItems: 'flex-end' } }, h('label', { style: { flex: 1 } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, '绑定的陪聊伙伴（该机器人消息由谁回复）'), h('select', { value: qqEdit.agentId,
                    onChange: (e) => setQqEdit({ ...qqEdit, agentId: e.target.value }),
                    style: { ...inputStyle, height: '32px' } }, h('option', { value: '' }, '默认（伙伴列表第一个）'), agents.map((a) => h('option', { value: a.id, key: a.id }, a.name)))), h('label', { style: { width: '160px', flex: 'none' } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, '群聊白名单（可选）'), h('input', { value: qqEdit.allowGroups, maxLength: 200, placeholder: '群号逗号分隔',
                    onChange: (e) => setQqEdit({ ...qqEdit, allowGroups: e.target.value }), style: inputStyle })), h('button', { type: 'button', onClick: () => void submitQqEdit(),
                    style: { height: '32px', padding: '0 18px', border: 'none', borderRadius: '16px', background: PRIMARY, color: '#fff', font: 'inherit', fontSize: '13px', cursor: 'pointer', flexShrink: 0 } }, '保存'), h('button', { type: 'button', onClick: () => setQqEditId(null),
                    style: { height: '32px', padding: '0 14px', border: `1px solid ${LINE}`, borderRadius: '16px', background: '#fff', color: SEC, font: 'inherit', fontSize: '13px', cursor: 'pointer', flexShrink: 0 } }, '取消')), qqEditId !== 'new'
                    ? h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px' } }, `NapCat「HTTP 上报」地址：http://127.0.0.1:${wxPort}/self/api/qq/onebot/${qqEditId}；私聊机器人 QQ 即可对话，群聊需在白名单内且 @ 机器人才回复。`)
                    : h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px' } }, '工作方式：通过 OneBot v11 协议对接本地 NapCat（扫码登录 QQ、无头运行）。先保存，再把生成的上报地址填进 NapCat 的「HTTP 上报」配置。'))
                : null, 
            // 模拟人生（「人生」按钮锁定查看的伙伴，未锁定时跟随当前选中伙伴）
            h('div', { ref: lifeCardRef, style: { fontSize: '13px', fontWeight: 600, color: DARK, margin: '18px 0 6px', display: 'flex', alignItems: 'center', gap: '8px' } }, h('span', null, '模拟人生', lifeTarget ? h('span', { style: { fontWeight: 400, color: SEC, fontSize: '12px' } }, ` · ${lifeTarget.name}`) : null), lifeFocusId && lifeTargetId !== activeId && active
                ? h('button', {
                    type: 'button', onClick: () => { setLifeFocusId(null); void loadLifeView(activeId); },
                    title: '恢复查看当前选中的伙伴',
                    style: { marginLeft: 'auto', height: '24px', padding: '0 10px', border: `1px solid ${LINE}`, borderRadius: '12px', background: '#fff', color: SEC, font: 'inherit', fontSize: '11px', cursor: 'pointer' },
                }, `查看 ${active.name}`)
                : null), !lifeTarget
                ? h('div', { style: { fontSize: '12px', color: SEC, lineHeight: '17px' } }, '先在上方选择或创建一个陪聊伙伴，再查看 TA 的生活。')
                : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, lifeView
                    ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, h('span', { style: { fontSize: '12px', color: DARK } }, lifeView.enabled ? `现在：${lifeView.activity}` : '模拟人生未启用（聊天不注入生活近况）'), h('button', {
                        type: 'button', onClick: () => void saveLife({ reset: true }),
                        style: { marginLeft: 'auto', height: '26px', padding: '0 12px', border: `1px solid ${LINE}`, borderRadius: '13px', background: '#fff', color: SEC, font: 'inherit', fontSize: '12px', cursor: 'pointer' },
                    }, '重新生成人生')), lifeView.body
                        ? h('div', { style: { fontSize: '11px', color: '#B4544E', lineHeight: '17px', background: 'rgba(224,96,90,0.07)', borderRadius: '8px', padding: '6px 10px' } }, `身体状况：${lifeView.body}`)
                        : null, h('div', { style: { display: 'flex', flexDirection: 'column', gap: '5px' } }, ...[['精力', lifeView.needs.energy, PRIMARY], ['饱腹', lifeView.needs.hunger, '#FF9F0A'], ['社交', lifeView.needs.social, '#30D158']].map(([label, v, color]) => h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' }, key: label }, h('span', { style: { fontSize: '11px', color: SEC, width: '28px', flex: 'none' } }, label), h('div', { style: { flex: 1, height: '7px', borderRadius: '4px', background: 'rgba(36,41,47,0.08)', overflow: 'hidden' } }, h('div', { style: { width: `${Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 100)}%`, height: '100%', borderRadius: '4px', background: color } })), h('span', { style: { fontSize: '11px', color: SEC, width: '34px', textAlign: 'right', flex: 'none' } }, `${Math.round((Number(v) || 0) * 100)}%`)))), lifeView.npc.length
                        ? h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px' } }, `身边的人：${lifeView.npc.map((n) => `${n.name}（${n.role}）`).join('、')}`)
                        : null, lifeView.pet
                        ? h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px' } }, `宠物：${lifeView.pet.name}（${lifeView.pet.kind}）`)
                        : null, (lifeView.interests ?? []).length
                        ? h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px' } }, `爱好：${lifeView.interests.join('、')}（聊天中聊到会自动添加）`)
                        : null, lifeView.events.length
                        ? h('div', { style: { border: `1px solid ${LINE}`, borderRadius: '8px', padding: '8px 10px', maxHeight: '140px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '4px' } }, ...lifeView.events.slice(0, 10).map((e, i) => h('div', { key: i, style: { fontSize: '11px', color: SEC, lineHeight: '16px', display: 'flex', gap: '8px' } }, h('span', { style: { color: 'rgba(36,41,47,0.45)', flex: 'none' } }, new Date(Number(e.ts)).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })), h('span', { style: { flex: 1 } }, String(e.text ?? '')))))
                        : null, h('div', { style: { display: 'flex', gap: '8px', alignItems: 'flex-end' } }, h('label', { style: { width: '72px', flex: 'none' } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, '性别'), h('select', {
                        value: lifeCfg.gender,
                        onChange: (e) => setLifeCfg({ ...lifeCfg, gender: e.target.value }),
                        style: { ...inputStyle, width: '100%' },
                    }, h('option', { value: '女' }, '女'), h('option', { value: '男' }, '男'))), h('label', { style: { width: '110px', flex: 'none' } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, '职业（留空=学生）'), h('input', {
                        value: lifeCfg.jobTitle, maxLength: 20, placeholder: '软件工程师',
                        onChange: (e) => setLifeCfg({ ...lifeCfg, jobTitle: e.target.value }),
                        style: inputStyle,
                    })), h('label', { style: { flex: 1 } }, h('div', { style: { fontSize: '12px', color: DARK, marginBottom: '3px' } }, '公司 / 学校'), h('input', {
                        value: lifeCfg.company, maxLength: 20, placeholder: '星辰科技',
                        onChange: (e) => setLifeCfg({ ...lifeCfg, company: e.target.value }),
                        style: inputStyle,
                    })), h('button', {
                        type: 'button', onClick: () => void saveLife({ ...lifeCfg }),
                        style: { height: '32px', padding: '0 14px', border: 'none', borderRadius: '16px', background: PRIMARY, color: '#fff', font: 'inherit', fontSize: '12px', cursor: 'pointer', flex: 'none' },
                    }, '保存设定')), h('div', { style: { fontSize: '11px', color: SEC, lineHeight: '17px' } }, '工作方式：TA 的时间与现实同步流逝——工作日上下班、三餐、睡觉、周末休息，需求（精力/饱腹/社交）随时间变化，'
                        + '还会和同事朋友家人互动产生生活事件。聊天时这些近况会自动注入，TA 知道自己"刚下班还在路上"或"刚和朋友吃完饭"。'))
                    : h('div', { style: { fontSize: '12px', color: SEC } }, '加载中…')), h('div', { style: { fontSize: '11px', color: SEC, marginTop: '14px', lineHeight: '16px' } }, '诚实边界：情绪是模拟状态，非真实主观感受')));
            // 日记本独立窗口（v0.10.5；v0.10.6 起居中小窗）：点伙伴行「日记」按钮弹出居中小窗（不占满客户端）；
            // 打开时才读取日记文件；点遮罩空白处也可关闭
            const diaryWindow = diaryWin
                // 遮罩：半透明暗底，点空白处也可关闭
                ? h('div', { style: { position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(15,18,22,0.42)', display: 'flex', alignItems: 'center', justifyContent: 'center' },
                    onClick: (ev) => { if (ev.target === ev.currentTarget)
                        closeDiaryWindow(); } }, 
                // 居中小窗（约 520px 宽、72vh 高，不占满客户端）
                h('div', { style: { width: '520px', maxWidth: '90vw', height: '72vh', background: '#f5f6f8', borderRadius: '14px', boxShadow: '0 12px 40px rgba(0,0,0,0.22)', display: 'flex', flexDirection: 'column', overflow: 'hidden' } }, 
                // 顶栏：标题 + 操作按钮
                h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 16px', background: '#fff', borderBottom: `1px solid ${LINE}`, flexShrink: 0 } }, h('div', { style: { fontSize: '14px', fontWeight: 600, color: DARK } }, `${diaryWin.name} 的日记`), h('span', { style: { fontSize: '11px', color: SEC } }, diaries.length ? `共 ${diaries.length} 篇` : ''), h('div', { style: { marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '8px' } }, h('button', {
                    type: 'button', onClick: () => void genDiary(),
                    disabled: diaryWinBusy,
                    title: '让 TA 根据今天的生活与聊天写一篇日记',
                    style: { height: '26px', padding: '0 12px', border: 'none', borderRadius: '13px', background: PRIMARY, color: '#fff', font: 'inherit', fontSize: '11px', cursor: diaryWinBusy ? 'default' : 'pointer', opacity: diaryWinBusy ? 0.6 : 1 },
                }, diaryWinBusy ? '写日记中…' : '写一篇'), diaries.length
                    ? h('button', {
                        type: 'button', onClick: exportDiaryMd,
                        title: `把 ${diaryWin.name} 的 ${diaries.length} 篇日记导出为 Markdown 文件`,
                        style: { height: '26px', padding: '0 12px', border: `1px solid ${LINE}`, borderRadius: '13px', background: '#fff', color: SEC, font: 'inherit', fontSize: '11px', cursor: 'pointer' },
                    }, '导出 Markdown')
                    : null, h('button', {
                    type: 'button', onClick: closeDiaryWindow, title: '关闭日记本',
                    style: { height: '26px', padding: '0 10px', border: `1px solid ${LINE}`, borderRadius: '13px', background: '#fff', color: SEC, font: 'inherit', fontSize: '13px', cursor: 'pointer' },
                }, '✕'))), 
                // 列表主体（滚动区）
                h('div', { style: { flex: 1, overflowY: 'auto', padding: '14px 16px 18px' } }, h('div', { style: { display: 'flex', flexDirection: 'column', gap: '9px' } }, diaryWinNote
                    ? h('div', { style: { fontSize: '12px', color: '#0A8842', background: 'rgba(10,168,66,0.08)', border: '1px solid rgba(10,168,66,0.25)', borderRadius: '10px', padding: '8px 12px' } }, diaryWinNote)
                    : null, diaries.length
                    ? diaries.map((d) => h('div', { key: d.id, style: { border: `1px solid ${LINE}`, borderRadius: '12px', padding: '12px 14px', background: '#fff', boxShadow: '0 1px 4px rgba(0,0,0,0.04)' } }, h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '7px' } }, h('span', { style: { fontSize: '12.5px', color: DARK, fontWeight: 600 } }, `${d.day} ${d.weekday}`), Array.isArray(d.labels) && d.labels.length
                        ? h('span', { style: { fontSize: '11px', color: PRIMARY, background: 'rgba(10,132,255,0.08)', borderRadius: '10px', padding: '1px 8px' } }, d.labels.join('、'))
                        : null, h('span', { style: { marginLeft: 'auto', fontSize: '11px', color: SEC } }, new Date(d.ts).toTimeString().slice(0, 5))), h('div', { style: { fontSize: '12.5px', color: DARK, lineHeight: '20px', whiteSpace: 'pre-wrap' } }, d.text)))
                    : h('div', { style: { fontSize: '12.5px', color: SEC, lineHeight: '19px', padding: '24px 4px', textAlign: 'center' } }, `还没有日记。${diaryWin.name} 每天会自动写一篇（记录自己的生活、心情与聊天感受，当晚生成、漏下的次日补写），也可以点右上「写一篇」让 TA 现在就写。`), h('div', { style: { fontSize: '11px', color: SEC, marginTop: '6px', textAlign: 'center' } }, '日记以文件形式存储，打开本窗口时读取')))))
                : null;
            // 菜单点击外部关闭的透明遮罩
            const backdrop = (agentMenuOpen || modelMenuOpen)
                ? h('div', {
                    style: { position: 'fixed', inset: 0, zIndex: 30 },
                    onClick: () => { setAgentMenuOpen(false); setModelMenuOpen(false); },
                })
                : null;
            return h('div', {
                style: {
                    height: '100%', boxSizing: 'border-box', display: 'flex',
                    justifyContent: 'center', padding: '14px 14px 12px',
                },
            }, backdrop, settingsModal, diaryWindow, h('div', {
                style: {
                    width: '100%', maxWidth: '760px',
                    // 外观：底色取宿主令牌并按透明度稀释 → 壁纸/主题插件可直接透出或改色；
                    // 无令牌时回落白色，行为与旧版一致
                    backgroundColor: `color-mix(in srgb, var(--dsw-alias-bg-base, #ffffff) ${Math.round(bgForm.opacity * 100)}%, transparent)`,
                    border: `1px solid ${LINE}`, borderRadius: 'var(--dsw-radius-panel, 14px)',
                    boxShadow: 'var(--dsw-elevation-soft, 0 4px 18px rgba(0,0,0,0.12))',
                    display: 'flex', flexDirection: 'column', overflow: 'hidden',
                },
            }, topbar, h(ServiceStatusPanel), lifeStrip, chatStorage?.warning ? h('div', {
                role: 'alert', style: { padding: '8px 16px', color: '#9a5700', background: '#fff5df', fontSize: '12px' },
            }, chatStorage.warning, h('button', {
                type: 'button', disabled: storageRetryBusy || chatStorage.primary.pending > 0 || chatStorage.mirror.pending > 0,
                onClick: () => void retryChatStorage(), style: { marginLeft: '10px', cursor: 'pointer' },
            }, storageRetryBusy ? '保存中…' : '重试保存'), storageRetryNote ? h('span', { style: { marginLeft: '8px' } }, storageRetryNote) : null) : null,
            bubbles, debugBar, inputPill));
        }
        function apply(ctx) {
            // 原生 composer 的占位符色是 --dsw-alias-label-caption，textarea 只能通过伪元素设置
            if (typeof document !== 'undefined' && !document.querySelector('style[data-dsh-self-composer]')) {
                const tag = document.createElement('style');
                tag.setAttribute('data-dsh-self-composer', '1');
                tag.textContent = '.dsh-self-composer-input::placeholder{color:var(--dsw-alias-label-caption, rgba(36,41,47,0.42));opacity:1}'
                    + '.dsh-self-composer-input{font-family:var(--dsw-font-family, inherit)}';
                document.head.appendChild(tag);
            }
            // 侧边栏「聊天」图标（order 20：新会话 0 / schedules 10 之后；官方契约 props {size, active}）
            ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
                name: 'sidebar.panellist',
                id: PANEL_ID,
                order: 20,
                label: '聊天',
                registrant: 'dsh-self',
            }, ChatIcon)), 'dsh-self: sidebar entry');
            // main 面板（key 与 panellist id 一致，官方 schedules 同款约定）
            ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
                name: 'main',
                key: PANEL_ID,
                registrant: 'dsh-self',
            }, ChatPanel)), 'dsh-self: chat panel');
        }
        const mod = { exports: {} };
        mod.exports.apply = apply;
        mod.exports.inject = inject;
        return mod.exports;
    },
});
