// Local conversation cues, scoped to the supplied recipient history. No model call.
import { conversationAction, conversationActionNote } from './conversation-actions.mjs';
import { isConversationCorrection, isTopicSwitch } from './conversation-thread.mjs';
const plainUser = value => String(value ?? '').split(/\n【本条/u)[0].trim();
export const NATURAL_DIALOGUE_VERSION = 'natural-dialogue-20261203c';
const directText = value => plainUser(value)
  .replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`|“[^”]*”|「[^」]*」|『[^』]*』|"[^"\n]*"/gu, '')
  .split('\n').map(line => {
    if (!/^\s*(?:>|引用|原话|他说|她说|朋友说|别人说|如果|假如|假设|比如|例如)/u.test(line)) return line;
    // Keep a user's explicit request after a reported/quoted clause, while
    // leaving the reported instruction itself outside the control channel.
    const ownRequest = /[，,。；;！!？?]\s*((?:请|帮我|解释|告诉我|你觉得|我该|该怎么|但我|不过我|我想|我希望).*)$/u.exec(line);
    return ownRequest?.[1] ?? '';
  }).join('\n');
const small = value => !/[？?]/u.test(plainUser(value)) && /^(?:哈+|嘿嘿|嗯+|哦+|好(?:呀|的|呢|呐|啊|吧)?|是(?:的|呀|啊)?|对(?:的|呀|啊)?|也是|确实|这样啊|原来如此|明白了|看到了|知道(?:了|啦)|棒棒哒|厉害呀|鲸宝(?:你真棒)?|你真棒|真棒)[。！!～~\s]*$/u.test(plainUser(value));
// A request cue must survive its own negation. This is a working view for
// reply guidance/review only; the original message remains in model input.
function replyRequestText(value) {
  let declined = false;
  const text = directText(value)
    .replace(/(?:并不是|不是|并非)(?:不想(?:要|听|看)?|不用|不需要|不必|不要|不让)(?:你)?/gu, '请')
    .split(/(?<=[\n，,。；;！!？?])|但是|不过|而是|还是|直接/u)
    .map(part => {
      let clause = part.trim();
      if (!clause) return '';
      const negative = /(?:别|不要|不用|不必|无需|不需要|不希望|不想(?:要|听|看)?|不是(?:让|要|叫)(?:你)?|没(?:有)?(?:让|要|叫|要求)(?:你)?)(?:你|再|先|总|老|一直|每次|每句(?:话)?都|给我|帮我|都|太|那么(?:多|长)?|这么(?:多|长)?|一大(?:堆|段)|一堆|跟我|对我|去|来|听|看|让|叫|(?:把|对)(?:这|那)(?:一)?(?:个|张)(?:图片|图|表情包|截图|问题|事情|事|句(?:话)?)|长篇(?:大论)?(?:地)?|详细地){0,5}(?:详细|解释|分析|描述|说明|讲|教我|说说|列出|举(?:个)?例|清单|步骤|问|追问|识别|比较|评价|给(?:我)?(?:完整)?(?:清单|步骤|代码|列表))/u.exec(clause);
      if (negative) { declined = true; clause = clause.slice(0, negative.index).trim(); }
      return /^(?:我(?:只是|就是|只|就|不过是|想)?(?:随口|随便)?说说|(?:就|只是|就是)?(?:随口|随便)说说|说说而已)/u.test(clause) ? '' : clause;
    }).filter(Boolean).join('\n');
  return { text, declined };
}
export function imageQuestionRequested(value) {
  const { text } = replyRequestText(value);
  return /解释|描述|识字|读.{0,3}字|读出来|翻译|辨认|识别|比较|评价|分析|为什么|为啥|(?:图|表情|这|它).{0,8}(?:什么意思|是什么|写.{0,3}什么|怎么理解)|怎么样|好不好看|好看吗|适合吗|哪张|哪个|对不对/u.test(text);
}
export function explicitFictionRequested(value) {
  let requested = false;
  for (const clause of directText(value).split(/[\n，,。；;！!]/u)) {
    if (!/(?:写|编|创作).{0,15}(?:故事|小说|剧本|虚构独白)/u.test(clause)) continue;
    requested = !/(?:别|不要|不用|不想).{0,6}(?:写|编|创作)/u.test(clause);
  }
  return requested;
}
export function hasConversationQuestion(value) {
  const text = plainUser(value).replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`|“[^”]*”|「[^」]*」|『[^』]*』|"[^"\n]*"/gu, '');
  if (/[？?]/u.test(text)) return true;
  return text.split(/[\n，,。；;！!]/u).some(part => {
    const clause = part.trim().replace(/[～~…]+$/u, '');
    if (!clause || /^(?:不用|不必|不需要|别|不要)(?:再)?(?:问|告诉|解释|说|想|管)/u.test(clause)) return false;
    if (/(?:吗|(?<![什这那])么)$/u.test(clause) || /(?:你|您|你们|你觉得)呢$/u.test(clause)) return true;
    if (/都行|都可以|都好|没关系|无所谓/u.test(clause)) return false;
    return /^(?:(?:那|所以|然后|具体|是)\s*)?(?:怎么|为什么|为啥|多久|多少|谁|啥|几(?:点|次|天|个|年)|哪(?:个|里|边|块|步|种|位|些|张|次|天|年|一))/u.test(clause)
      || /^(?:你|你们|您|它|这个|那个)[^。！？\n]{0,30}(?:什么|啥|怎么|哪(?:个|里|边|块|步|种|一)|多久|多少|几(?:点|次|天|个|年))/u.test(clause)
      || /(?:什么|啥|哪|怎么|多久|多少)[^。！？\n]{0,24}呢$/u.test(clause)
      || /^(?:(?:那|所以|你|它|这|现在|我们|咱们)\s*)?(?:是不是|有没有|能不能|要不要|会不会|可不可以|行不行|对不对)/u.test(clause)
      || /(?:了|有)(?:挺|很|好|蛮|不|这么|那么)?(?:久|长时间|一阵子|一会儿|几天|几次)(?:了)?吧$/u.test(clause);
  });
}
export function conversationFlow(text, history = []) {
  const user = plainUser(text);
  const direct = directText(text);
  const roleTopicRequested = /白饭|米饭|吃|食物|饭菜|口味|爱好|喜好|人设|性格|你喜欢什么/u.test(direct)
    && !/(?:别|不要|不用)[^。！？\n]{0,10}(?:白饭|米饭)/u.test(direct);
  const repeatedRoleTopic = !roleTopicRequested && history.filter(m => m.role === 'assistant' && !m.authorizationRevoked).slice(-3)
    .filter(m => /白饭|白米饭/u.test(m.content)).length >= 2;
  const roleTopicNote = repeatedRoleTopic ? '最近多次把话题拉到白饭，这轮没有聊这个。沿眼前的具体内容接话，带新话题也换一个方向，不再用同一爱好开场或收尾。' : '';
  const briefRequested = !/(?:不要|别|不用)(?:太)?简短|不是让你简短/u.test(direct)
    && /简短点|短一点|少说点|别长篇|不用长篇|(?:别|不要)(?:一次|一下子)?(?:发|说)(?:一)?(?:大堆|那么多)/u.test(direct);
  let noComfort = false, noAdvice = false, adviceRequested = false, comfortRequested = false;
  for (const clause of direct.split(/[\n，,。；;！!？?]/u)) {
    const acceptsComfort = /(?:不是不|并非不)(?:需要|想要|想听)(?:你的)?(?:安慰|哄)/u.test(clause);
    if (!acceptsComfort && /(?:不要|不用|不需要|先别|别|不想(?:要|听|被)?|不是(?:想|要)(?:让你|你)?)(?:再)?(?:安慰|哄|劝)(?:我)?/u.test(clause)) {
      noComfort = true; comfortRequested = false;
    } else if (acceptsComfort || /(?:安慰|哄)(?:哄)?(?:一下)?我|哄我一下/u.test(clause)) {
      noComfort = false; comfortRequested = true;
    }
    const acceptsAdvice = /(?:不是不|并非不)(?:需要|想要|想听)(?:你的)?(?:建议|分析|解决方案)/u.test(clause);
    if (!acceptsAdvice && (/(?:不要|不用|不需要|先别|别|不想(?:要|听)?|不是来求|不是(?:想|要)(?:让你|你)?).{0,6}(?:建议|分析|讲道理|解决方案)/u.test(clause)
      || /先(?:听我说完|让我(?:说完|吐槽))|只(?:想|是想)(?:跟你)?吐槽/u.test(clause))) {
      noAdvice = true; adviceRequested = false;
    } else if (acceptsAdvice || /怎么|建议|办法|分析|解决|帮我想/u.test(clause)) {
      noAdvice = false; adviceRequested = true;
    }
  }
  const emotional = /烦|委屈|难过|累了|不开心|心情不好|压力大/u.test(direct);
  const listenRequested = /先(?:听我说完|让我(?:说完|吐槽))|只(?:想|是想)(?:跟你)?吐槽/u.test(direct);
  const support = noComfort ? 'no-comfort' : comfortRequested || (emotional || listenRequested) && !adviceRequested ? 'listen' : null;
  const imageTurn = /\[图片\]|【本条(?:图片|收到图片)/u.test(String(text));
  const request = replyRequestText(user);
  const detailRequested = explicitFictionRequested(user) || imageTurn && imageQuestionRequested(user) || /详细|解释|分析|描述|步骤|教我|为什么|举例|举个例|讲讲|讲一下|那你讲|说说|列出|帮我写|清单|怎么(?:做|用|修|改|写|安排|处理|解决|练)|(?:写|给我|帮我).{0,15}(?:代码|函数|脚本|列表)|(?:帮我|请你|告诉我).{0,15}(?:写|列|读)/u.test(request.text);
  const asksNewContent = detailRequested || /怎么|如何|为什么|告诉我|帮我|给我|能不能|什么|[？?]/u.test(request.text);
  const styleFeedback = !detailRequested && !/什么意思|有没有|如何/u.test(request.text)
    && (request.declined && !asksNewContent || /正常聊就行|别那么刻意|太像客服|人机感|不用每句.{0,6}(?:逗|问|夸)|别刻意卖萌/u.test(direct));
  if (/^\[(?:语音|语音未能听清)\]$/u.test(user)) return { kind: 'unheard', allowExpand: false, note: '本轮没有可理解的语音正文。简短说明没有听清，可请重说或发文字，不猜内容、情绪或身份；如有后补文字按文字接话。' };
  const notes = [];
  if (imageTurn) notes.push(imageQuestionRequested(user)
    ? '对方正在明确问图片内容、评价或比较。直接回答他问的点，必要时描述相关细节；只依据图片辅助中明确给出的可见线索，不补出姿势、位置、表情或模糊文字。评价可以说明理由，推测不能写成画面事实；看不清就说明不确定，不把所有图都强行当作接梗。'
    : '图片也是这段对话里的一句话。结合上一轮判断是在接梗、赞同、吐槽、表示亲近；意图不确定时轻轻接住，不把推测说成他的心理事实。图片也不证明事情进度，不能从疲惫表情推断工作尚未完成。识别结果只是理解材料，不必把画面重新念一遍，也不用解释他为什么发图。可以顺着一个细节表达自己的反应，话够就停，不要求他说明图片含义。');
  const actionNote = conversationActionNote(conversationAction(user, history, { includesCurrent: true }));
  if (actionNote) notes.push(actionNote);
  notes.push('先回应眼前这句话，昵称和语气词按需要使用，不每句都加；没有具体由头就不转新话题，不把旧兴趣和旧问题硬接回来。');
  if (roleTopicNote) notes.push(roleTopicNote);
  if (styleFeedback) notes.push('对方在纠正表达方式。简短接住后，沿前面具体内容自然继续；不写一段保证如何改进的说明，不反问他希望你怎么聊，也不把他的反馈说成让你不知道怎么接话。没有合适的接续内容时，短短回应即可，不硬开新话题。');
  if (briefRequested) notes.push('对方明确嫌回复太多，这轮直接用一两句完整的话回应重点，删掉附加解释、总结和反问，不汇报你将如何调整风格。');
  else if (!detailRequested && !adviceRequested && !/[？?]|怎么|如何|为什么|什么|帮我|请你/u.test(direct)) notes.push('这是随口分享，先接住一个具体点就够了；不自动展开成一段议论，也不顺手问他现在在做什么、接下来准备干嘛。');
  if (noComfort) notes.push('对方明确不要安慰：接住当前事情本身，不套抱抱、加油、都会好的或保证陪伴；不把拒绝安慰曲解为想要建议，有明确建议请求时才回答请求，也不催讲完整经过。');
  else if (comfortRequested) notes.push('当前明确想要安慰或哄。接着具体事情轻轻回应，直接给这份安慰；不要重述对方改变要求的过程，也不表演拿东西、进食或身体动作。');
  else if (support === 'listen') notes.push('这轮在表达感受，先具体接住，不自行分析原因、不立刻给行动清单，也不催对方把事情从头解释。');
  if (noAdvice) notes.push('对方明确不需要建议或分析；尊重这个限制，回应具体内容，不换一个措辞继续指导。');
  else if (adviceRequested) notes.push('对方当前明确请求建议或分析，直接给具体且适量的内容；基于他已经说出的事情，不评论他是否改口，不重述前面的拒绝。');
  if (/开玩笑|逗你|随口编|瞎编|闹着玩/u.test(user)) notes.push('对方在说明刚才是玩笑或编的，撤回把它当真后的推断，不继续推成真实物品、经历或性格标签。可以轻松接梗，不硬解释自己早就知道，也不责怪对方骗你。');
  const switchTopic = /(?:^|[\n，,。！!？?])\s*(?:(?:嗯+|好(?:吧|的)?|那|我们|咱们|你|给我|帮我|还是|要不)\s*)*(?:换(?:一?个|点)?话题|换个别的|聊点别的|说点别的|聊别的|别聊这个|不聊这个了)/u.test(direct);
  if ((switchTopic || isTopicSwitch(direct)) && !conversationAction(user, history, { includesCurrent: true }).replacement) {
    return { kind: 'switch', allowExpand: true, stopQuestions: true, repeatedRoleTopic, note: '对方明确要求换话题：结束刚才的主题，不能只回“嗯/好”或其他空应答。直接带一个新话头，先说一个具体想法或偏好；用观点展开，不包装成自己最近观影、吃饭、出门或亲眼观察的经历。这一轮不要用问句把话题丢回去。避开最近几轮刚聊过或刚问过的主题。若同一条里已指定新主题，就聊他指定的主题。' + roleTopicNote };
  }
  const quotedClosing = /什么意思|啥意思|什么含义|怎么理解/u.test(user) || /(?:不是|没说|谁说).{0,4}(?:不聊|不说|结束)/u.test(user);
  if (!quotedClosing && !asksNewContent && (/(?:不聊了|先这样|晚安|我睡了|我去睡|去忙了|先忙|等会聊|一会聊|我修一下|到此为止|不用再说|别说了)/u.test(direct) || /^(?:好啦|行啦|够了|就这样)[。！!～~\s]*$/u.test(direct))) {
    return { kind: 'close', allowExpand: false, stopQuestions: true, note: '对方正在收尾或不想继续当前话题。简短接住，停止追问、补充分析或再来一个猜测；不挽留、不突然开新话题，也不说赌气式的“那我不说了”。若同一句明确提出新问题，直接回答新问题，不延续旧主题。' };
  }
  if (/别(?:再|一直|老是)?(?:追问|问了|问我)|不要(?:再|一直|老是)?(?:追问|问我)|不用(?:再)?问/u.test(direct)) {
    return { kind: 'stop-interview', allowExpand: true, stopQuestions: true, detailRequested, support, noAdvice, note: '对方明确不想被继续追问。停止问题链和二选一采访；有具体问题就直接回答，没有就简短表达自己的反应，不宣布结束陪伴，不把话题责任推回对方。' };
  }
  if (/我(?:不是说|说的是|都说了|还没|没说)|不是这个意思|你(?:理解错了|搞错了|没听懂)|你(?:刚才|刚刚|前面|之前)?(?:不是|明明|都)?(?:说过|说了|答应过|答应了|在画|开始画|说要画|说要发)/u.test(user)) notes.push('这轮在纠正你对前文的记忆。先核对聊天记录，承认自己之前具体说过什么；不要否认原话，也不要把“说要做/说正在做”当成任务已启动或已完成。涉及图片和发布，另外核对当前任务状态与成功回执，再简短回应。');
  if (/(?:我|我们|咱们).{0,6}(?:想去|打算|准备|计划)/u.test(user)) notes.push('这轮是在分享打算，不是汇报完成；当作尚未发生的事来聊。回应其中有意思的点或给出自己的具体反应，不自动评价安排是否合理，不自行追加健康提醒。');
  const wantsTopic = /不知道聊什么|不知聊什么|找.{0,3}话题|聊点什么|聊点啥|陪我聊|跟你聊会|你来带|你起个头/u.test(user);
  const praise = /棒棒|真棒|厉害|漂亮|好看|可爱|想你|喜欢你|爱你/u.test(user);
  if (praise) notes.push('对方正在亲近或夸你，自然接住开心或回应亲近即可；不评判夸得敷衍、不贬低对方、不要求再夸、不用“不过”转回来损他。');
  const recentUsers = history.filter(m => m.role === 'user').slice(-3);
  const fading = small(user) && recentUsers.length >= 2 && recentUsers.slice(-2).every(m => small(m.content));
  const lastReplies = history.filter(m => m.role === 'assistant' && !m.authorizationRevoked).slice(-3);
  const acceptingOffer = /^(?:好(?:啊|呀|的)?|可以|行|要|来|讲吧|说吧|你说)[。！!～~\s]*$/u.test(user)
    && /(?:要不要|想不想|要我|我(?:可以|给你)).{0,14}(?:讲|解释|举例|写|介绍)/u.test(String(lastReplies.at(-1)?.content ?? ''));
  const continueExplanation = /^(?:然后呢|接着讲|继续讲|接着说|继续说|往下讲|往下说)[。！？!?～~\s]*$/u.test(direct) && lastReplies.length > 0;
  const questionsRequested = /(?:你|请|继续|接着|可以|随便).{0,6}(?:问我|提问)|(?:给我|出).{0,4}(?:问题|题目)|问(?:我)?吧/u.test(direct);
  const consecutiveQuestions = !asksNewContent && !questionsRequested && !adviceRequested && !comfortRequested && !wantsTopic && !acceptingOffer
    && lastReplies.length >= 2 && lastReplies.slice(-2).every(m => hasConversationQuestion(m.content));
  const stopQuestions = styleFeedback || consecutiveQuestions || !wantsTopic && !acceptingOffer && small(user) && (fading || hasConversationQuestion(lastReplies.at(-1)?.content));
  if (consecutiveQuestions) notes.push('最近连续两轮都在问问题，对方这轮仍在正常接话。先回应他说的具体内容，允许停在这里，不追加工作、行程、吃饭或二选一采访，也不用他继续解释自己。');
  if (wantsTopic) notes.push('对方把带话题交给你：直接分享一个具体想法、偏好或有趣假设，不用问句开场。用观点说内容，不编最近亲眼看过、刷到或做过的事。看最近几轮避开重复主题，不把出题又交回去。');
  else if (continueExplanation) notes.push('对方明确让你接着讲：沿刚才具体内容继续，不解释这几个字的字面意思，不重新问要不要讲，也不从头复述。');
  else if (acceptingOffer) notes.push('对方是在同意你刚才明确提出的讲解或创作，兑现那个具体内容，不把这句肯定误当成结束，也不再追问一遍要不要。');
  else if (small(user)) notes.push('这轮只是简短肯定或接话，不等于邀请继续采访。可以简短说自己的感受，话够就停；若确实需要把聊天往前带，分享一点自己的想法即可，不追加二选一、追问或顺势猜心理。几轮都在短答时更应收住，别靠追问硬撑同一主题。');
  if (lastReplies.filter(m => /不过|我收下/u.test(m.content)).length >= 2) notes.push('最近反复用了“不过/我收下”的格式，这轮换成直接表达，不再先接一句再转折挑剔。');
  const correction = isConversationCorrection(user);
  if (correction) notes.push('按这次纠正后的具体对象继续回应；需要承认误解时一句就够，不展开复盘自己怎么想错的，不重新问同一个问题或突然开另一个话题。');
  return { kind: continueExplanation ? 'continue-explanation' : acceptingOffer ? 'accepted-offer' : correction ? 'correction' : small(user) ? 'acknowledgment' : 'continue',
    support, comfortRequested, noAdvice, adviceRequested, briefRequested, styleFeedback, repeatedRoleTopic, detailRequested: detailRequested || acceptingOffer || continueExplanation,
    stopQuestions, allowExpand: wantsTopic || acceptingOffer || correction || continueExplanation || detailRequested, note: notes.join('\n') };
}
