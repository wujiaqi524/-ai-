import { voiceModeDirective } from './voice-reply-mode.mjs';
export const QQ_COMMANDS_VERSION = 'qq-commands-20261203a';
const order = ['library-shaonv-20261130', 'spoken-sweet-v2-20261130', 'spoken-casual-v2-20261130', 'library-yujie-20261130', 'library-shaoyu-20261130'];
const aliases = { 少女: 'library-shaonv-20261130', 元气: 'library-shaonv-20261130', 软甜: 'spoken-sweet-v2-20261130',
  清糯: 'spoken-casual-v2-20261130', 御姐: 'library-yujie-20261130', 少御: 'library-shaoyu-20261130' };
export function parseQqCommand(value) {
  const text = String(value ?? '').trim();
  if (!text || text.includes('\n') || /[“”‘’「」『』`"<>]/u.test(text)) return null;
  if (/^\/?(?:帮助|菜单|help)$/iu.test(text)) return { kind: 'help' };
  if (/^\/?(?:音色|音色列表|voices)$/iu.test(text)) return { kind: 'voices' };
  if (/^\/?(?:状态|当前设置|status)$/iu.test(text)) return { kind: 'status' };
  if (/^\/(?:语音|语音聊天)$/u.test(text)) return { kind: 'mode', mode: 'voice' };
  if (/^\/(?:文字|文字聊天)$/u.test(text)) return { kind: 'mode', mode: 'text' };
  const direct = text.replace(/[。！!？?]+$/u, '').trim();
  // Existing scoped and mixed controls keep their conversational reply path.
  // Standalone chat-mode requests receive a deterministic acknowledgement.
  if (!/[，,。；;！!？?`]/u.test(direct)) {
    const directive = voiceModeDirective(direct);
    const standaloneChat = /^(?:(?:那就|那|好的|好|我们|咱们|咱俩|请你|请|你就|你|就)\s*)*(?:(?:改回|改用|改|换成|换|切回|切到|切换到|切换成|还是|用)\s*)?(?:打字(?:聊(?:天)?)?|文字聊(?:天)?|语音(?:一起|跟我|和我)?聊(?:天)?)(?:吧|呗|呀|啊|好吗|可以吗|了|\s)*$/u.test(direct);
    const bareVoice = directive.mode === 'voice' && /发(?:给我)?语音/u.test(direct);
    if ((standaloneChat || bareVoice) && directive.mode && directive.override === directive.mode) return { kind: 'mode', mode: directive.mode };
  }
  if (/^(?:(?:现在|目前|当前)(?:的)?(?:是|用的|用的是)?(?:什么|哪个)?音色(?:是(?:什么|哪个))?|(?:现在|目前|当前)?(?:用的)?(?:是)?(?:什么|哪个)音色|音色(?:切换|换)(?:成功|好了|好|成)(?:了)?)(?:吗|了吗|了没|没有|没)?[。！!？?]*$/u.test(text)) return { kind: 'voice-status' };
  const voice = /^(?:\/(?:音色|切换音色)|切换音色|换音色)\s+(.{1,40})$/u.exec(text);
  if (voice) return { kind: 'select', choice: voice[1].trim() };
  const preview = /^\/?试听(?:音色)?\s+(.{1,40})$/u.exec(text);
  if (preview) return { kind: 'preview', choice: preview[1].trim() };
  const action = /^\/(发图|画图|进度|取消|图片能力|称呼|回复)(?:\s+(.*))?$/u.exec(text);
  if (action) {
    const [, verb, body = ''] = action;
    if (verb === '画图' && !body.trim()) return { kind: 'notice', text: '发“/画图 想画的内容”，例如：/画图 Q版小鲸鱼在海边挥手' };
    if (verb === '称呼' && (!body.trim() || body.length > 30)) return { kind: 'notice', text: '发“/称呼 小林”，把小林换成你想用的称呼。' };
    if (verb === '回复' && !['简短', '详细'].includes(body.trim())) return { kind: 'notice', text: '发“/回复 简短”或“/回复 详细”。' };
    if (['进度', '取消', '图片能力'].includes(verb) && body.trim()) return { kind: 'notice', text: `这条只要发“/${verb}”即可。` };
    return { kind: 'rewrite', text: verb === '发图' ? `从图库挑一张${body.trim() || '照片'}给我`
      : verb === '画图' ? `现在帮我画一张${body.trim()}` : verb === '进度' ? '刚才那张图怎么样了？'
        : verb === '取消' ? '取消，别发图片了' : verb === '图片能力' ? '你支持哪些动作、服装和场景？'
          : verb === '称呼' ? `以后叫我${body.trim()}` : body.trim() === '简短' ? '以后回复简短一点' : '以后回复详细一点' };
  }
  if (text.startsWith('/')) return { kind: 'notice', text: '没找到这条指令，发“帮助”看菜单。' };
  return null;
}
export const qqHelpText = owner => [
  '小鲸鱼 · QQ菜单', '平时直接聊天、发录音或图片就行。', '',
  '音色 → 查看声音编号', '/音色 1 → 切换你自己的声音', '/试听 1 → 听这个声音，不切换',
  '发语音 或 /语音 → 以后用语音聊', '发一条语音 → 只回复这一条，不切换模式',
  '打字聊、文字聊 或 /文字 → 改回文字', '/发图 海边 → 从图库挑图',
  '/画图 Q版小鲸鱼挥手 → 画新图', '/进度 → 查刚才的图片', '/取消 → 停止当前图片任务',
  '/图片能力 → 问能画什么', '/称呼 小林 → 设置自己的称呼', '/回复 简短 → 回复短一些（也可填“详细”）',
  '/状态 → 当前声音和聊天模式',
  ...(owner ? ['', '朋友先加机器人；你发 /add QQ号 开通，/del QQ号 停用，/who 看名单。'] : []),
  '', '音色和语音/文字模式只影响你，朋友各选各的。',
].join('\n');
export function commandVoiceList(library) {
  return [...library.voices].sort((a, b) => (order.indexOf(a.id) < 0 ? 100 : order.indexOf(a.id)) - (order.indexOf(b.id) < 0 ? 100 : order.indexOf(b.id)));
}
export function createQqCommands({ library, personalVoices, modes, runtimeStatus }) {
  return {
    async run(command, { owner, allowed, canVoice, scope, canUse = () => true } = {}) {
      if (!allowed()) return { state: 'denied', text: '当前不能执行这条指令。' };
      if (command.kind === 'notice') return { text: command.text };
      if (command.kind === 'help') return { text: qqHelpText(owner) };
      if (command.kind === 'mode') {
        const result = modes.apply(scope, command.mode === 'voice' ? '开启连续语音模式' : '关闭连续语音模式', { canEnable: canVoice() });
        return { text: result.failed ? '聊天模式没能保存，先用文字；可以稍后再试。'
          : result.blocked ? '现在语音暂时用不了，先用文字聊。'
            : result.mode === 'voice' ? '已开启语音聊天，之后适合朗读的短回复会用语音。发 /文字 可以切回来。'
              : '已改回文字聊天。你仍然可以发录音给我。' };
      }
      try {
        const list = library.list(), personal = personalVoices.profile(scope), voices = commandVoiceList(list);
        const current = voices.find(item => item.id === personal.voice.id);
        if (command.kind === 'voice-status') return { text: `当前${personal.personalRevision > 0 ? '已保存的' : '使用的默认'}音色是「${personal.voice.label}」。` };
        if (command.kind === 'voices') return { text: ['音色列表（当前：' + (current?.label ?? '暂时读不到') + '）',
          ...voices.map((item, index) => `${index + 1}. ${item.label}${item.id === personal.voice.id ? ' ✓' : ''}${item.available ? '' : '（暂不可用）'}`),
          '', '切换：/音色 1 或 切换音色 少女', '试听：/试听 1 或 /试听 御姐', '只影响你，朋友的音色不变。'].join('\n') };
        if (command.kind === 'status') {
          const mode = modes.get(scope), status = runtimeStatus({ profile: personal });
          return { text: `当前音色：${current?.label ?? '暂时读不到'}\n你的回复模式：${mode.ready ? mode.mode === 'voice' ? '语音' : '文字' : '设置暂时读不到'}\n语音输出：${current?.available && status.enabled && status.speech?.identityVerified && status.speech?.engineFiles?.ready !== false ? '可尝试' : '暂不可用'}\n正在合成/等待：${status.queue?.active ? '是' : '否'} / ${status.queue?.waiting ?? 0}\n发“帮助”看菜单。` };
        }
        const choice = command.choice;
        const entry = /^\d+$/u.test(choice) ? voices[Number(choice) - 1]
          : voices.find(item => item.id === aliases[choice] || item.label === choice || item.label.replace('·', '') === choice);
        if (!entry) return { text: '没有这个音色，发“音色”查看编号和名字。' };
        if (command.kind === 'select') {
          if (!canUse('tts')) return { text: '当前没有选择语音音色的权限。' };
          if (!entry.available) return { text: '这个音色暂时用不了，当前声音没有切换。' };
          personalVoices.select(scope, entry.id, { expectedRevision: personal.revision, allowed: () => allowed() && canUse('tts') });
          return { text: `你的音色已切换为「${entry.label}」，只影响你。发 /语音 可以用这个声音聊。` };
        }
        if (command.kind === 'preview') {
          if (!canUse('tts')) return { text: '当前没有试听语音的权限。' };
          if (!entry.previewAvailable) return { text: '这个音色的试听暂时不可用，当前声音没有变化。' };
          const wav = library.sample(entry.id);
          return { sample: wav, label: entry.label };
        }
      } catch (error) {
        return { text: /正在生成|排队/u.test(error?.message ?? '') ? '语音正在生成或排队，等这一条结束再切换音色。'
          : /其他页面|刷新/u.test(error?.message ?? '') ? '音色刚被修改了，发“音色”看最新列表后再选。'
            : '这次音色操作没能确认成功，发“音色”查看当前选择后再试。' };
      }
      return { text: '发“帮助”看可用指令。' };
    },
  };
}
