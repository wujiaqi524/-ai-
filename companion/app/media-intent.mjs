// Explicit actions can omit the medium only while a recent matching topic exists.
const rawText = value => String(value ?? '').split(/\n【本条/u)[0].trim()
  .replace(/^(?:鲸宝|小鲸鱼|大肥鱼)[，,、：:\s]*/u, '')
  .replace(/[，,、\s]*(?:鲸宝|小鲸鱼|大肥鱼)[。！!？?～~\s]*$/u, '').trim();
const ending = '[吧呀啊呢呗嘛哦啦哒！!。？?～~\\s]*';
const photoFollowup = new RegExp('^(?:(?:那就|那|你|请你|帮我|给我|要不)\\s*)*(?:发|(?:发|来)(?:一)?张(?:看看|试试)?|再(?:发|来|换)(?:一)?(?:张|个)(?:看看|试试)?|随便(?:挑|选)(?:一张|一个|一下)?|(?:挑|选)(?:一张|一个))' + ending + '$', 'u');
const cancelFollowup = new RegExp('^(?:算了|不用(?:了)?|不要(?:了)?|别(?:发|画)?了|取消|停止|先不(?:发|画)(?:了)?)' + ending + '$', 'u');
export function isPhotoFollowup(text) { return photoFollowup.test(rawText(text)); }

// Asking about a picture is not permission to send another picture.
export function isExistingImageQuestion(text, { recentPhoto = false } = {}) {
  const value = rawText(text);
  if (/(?:再|重新|另外|另).{0,4}(?:发|来|给)|换.{0,4}(?:张|个|图)|发我|给我发|发给我/u.test(value)) return false;
  if (!recentPhoto && !/图片|照片|这张|那张|刚发的图/u.test(value)) return false;
  return /^(?:这|那)是[？?]?$/u.test(value)
    || /(?:图|照片|这张|那张|刚发的|你发的).{0,12}(?:什么|哪里|谁|怎么|为何)|(?:你|自己).{0,15}(?:看不到|看不见|不知道|不清楚|看得到|知道).{0,10}(?:吗|是什么|哪张)|(?:你|自己).{0,8}(?:发的|要发的).{0,12}(?:什么|知道)|(?:发了|发的是).{0,6}什么/u.test(value);
}

export function recentMediaContext(history = [], { now = Date.now(), maxAgeMs = 5 * 60_000 } = {}) {
  const none = { recentPhoto: false, recentQzone: false };
  const hasImageProof = history.slice(-8).some(message => now - Number(message.ts) <= maxAgeMs
    && (message.imageRequest?.receipt?.messageId != null || (message.deliveryReceipts ?? []).some(receipt => receipt.type === 'image' && receipt.messageId != null)));
  const hasPhotoTopic = history.slice(-8).some(message => now - Number(message.ts) <= maxAgeMs
    && (message.imageRequest || /图片|照片|自拍|发图|画图/u.test(rawText(message.content))));
  for (const message of history.slice(-8).reverse()) {
    const ts = Number(message.ts);
    if (!(ts > 0) || now - ts > maxAgeMs || ts > now + 5000) return none;
    const text = rawText(message.content);
    if (cancelFollowup.test(text) || mediaIntent(text).denied) return none;
    if (/换.{0,3}话题|聊点别的|先聊别的/u.test(text)) return none;
    // The nearest topic wins. A later unrelated turn ends the old image topic.
    if (/空间|动态(?!图|表情|效果|壁纸)|(?:发|条|个)说说|说说.{0,5}(?:配图|正文)/u.test(text)) return { recentPhoto: false, recentQzone: true };
    if (/表情包|表情图|\[\[sticker:/u.test(text)) return none;
    if (message.role === 'assistant' && (hasPhotoTopic || /照片|图片|张图/u.test(text))
      && /(?:给你|我|等着|等我).{0,10}(?:发|挑|选|来).{0,6}(?:一张|照片|图片)/u.test(text)) return { recentPhoto: true, recentQzone: false };
    if (message.imageRequest || (message.deliveryReceipts ?? []).some(receipt => receipt.type === 'image')
        || mediaIntent(text).photo || /图片|照片|自拍|图库|图包|发图|绘图|画图/u.test(text)) return { recentPhoto: true, recentQzone: false };
    if (hasImageProof && /图.{0,12}(?:发|没|回执)|(?:发|没|回执).{0,12}图/u.test(text)) return { recentPhoto: true, recentQzone: false };
    if (/^(?:嗯+|哦+|好(?:的|呀|啊|吧)?|行|知道了|明白了|哈+|谢谢|可以|继续|棒棒哒|应该(?:可以|能|行)吧|我看看)[。！!～~\s]*$/u.test(text) || isPhotoFollowup(text)) continue;
    if (hasPhotoTopic && message.role === 'assistant' && /^(?:(?:嗯|好|好嘞|可以|行)[，,！!。\s]*)?(?:这就来|马上来|来|等着|等我)[。！!～~\s]*$/u.test(text)) continue;
    if (hasImageProof && /(?:这|那|上一|前一)张|发出来了|发出去了|收到了|看到了|到啦/u.test(text)) continue;
    if (hasPhotoTopic && isExistingImageQuestion(text, { recentPhoto: true })) continue;
    if (hasImageProof && message.role === 'user' && /^(?:(?:这|那|她|这个角色的)?(?:衣服|裙子|发色|头发|背景|画面|角色|姿势|配饰|帽子).{0,10})?(?:好看|可爱|漂亮|自然|喜欢|好可爱|真可爱|太棒了)[。！!～~\s]*$/u.test(text)) continue;
    // A short visual description continues the topic; it is never delivery proof.
    if (hasPhotoTopic && message.role === 'assistant'
      && /画面|背景|(?:这|那)张|(?:蓝|黑|白|红|粉|绿|紫|金)(?:色)?(?:头)?发|(?:坐|站)(?:在)?(?:那里|那儿|那边)/u.test(text)) continue;
    if (message.role === 'assistant' && /^(?:(?:那|好|嗯|让我|我|先|来|就)\s*)*(?:看看|看一下|挑挑|选选|挑一张|选一张)[吧呀啊哦啦。！!？?～~\s]*$/u.test(text)) continue;
    return none;
  }
  return none;
}
export function recentQzoneContext(history = []) {
  for (const message of history.slice(-8).reverse()) {
    const text = String(message.content ?? '').split(/\n【本条/u)[0];
    if (/空间|说说|动态(?!图|表情|效果|壁纸)/u.test(text)) return true;
    if (/照片|自拍|发图|图片/u.test(text)) return false;
  }
  return false;
}
export function mediaIntent(text, { recentPhoto = false, recentQzone = false } = {}) {
  const value = rawText(text);
  if (/(?:发|给|来|看看|挑|选|找).{0,8}图库|图库.{0,8}(?:发|给我|里面的|里的)/u.test(value)
    && !/空间|说说|动态/u.test(value)
    && !/(?:不要|不用|别|不许)[^，,。；;\n]{0,6}(?:发|用|图库)/u.test(value)) return { photo: true, qzone: false, generate: false, denied: false };
  const deny = cancelFollowup.test(value) || /(?:不要|不用|别再|别|不许|停止|取消|先不|(?:不是|没)(?:说)?(?:要|让|叫)).{0,10}(?:发|拍|画|图|照片|自拍|说说|空间|动态)/u.test(value);
  const publicPost = '(?:QQ\\s*空间|qq\\s*空间|空间(?:动态)?|说说|动态(?!图|表情|效果|壁纸))';
  const postAction = new RegExp('(?:发|更|更新|写|来|分享|发布|晒).{0,12}' + publicPost + '|' + publicPost + '.{0,10}(?:发一|发个|发条|发张|发布|更新)', 'u');
  const pastPost = /(?:我|你|他|她)(?:刚|刚才|之前|昨天|今天|已经)?(?:发|发布|更新)(?:过|了|的).{0,8}(?:动态|空间|说说)/u.test(value);
  const explicitNewPost = /(?:再|重新|帮我|请你|给我|来|要不|可以|能不能).{0,6}(?:发|写|发布|更新).{0,8}(?:动态|空间|说说)/u.test(value);
  const followupPost = recentQzone && /^(?:(?:你|那|请你|帮我|要不)\s*)*(?:再|重新)(?:发|写|来)(?:一?条|一?个|一下|一次)[吧呀啊呢呗嘛！!。\s]*$/u.test(value);
  const qzone = !deny && (postAction.test(value) || followupPost) && (!pastPost || explicitNewPost);
  const pastPhoto = /(?:我|你|他|她)(?:刚|刚才|之前|昨天|今天|已经)?(?:发|拍|生成|画)(?:过|了|的).{0,12}(?:图|照片|自拍)/u.test(value);
  const selfAction = /^(?:(?:那|现在|这次|接下来|刚才|刚刚|已经)\s*)*我(?:给你|来|再|先|刚才|刚|已经|要|准备|打算|自己|正在|在|可以)*(?:发|拍|画|生成|上传|添加).{0,20}(?:图|照片|自拍|画)/u.test(value);
  const newPhoto = /(?:再|重新|帮我|请你|给我|来|要不|可以|能不能).{0,6}(?:发|拍|画|生成|来|换)/u.test(value);
  const photo = !deny && !qzone && !selfAction && (!pastPhoto || newPhoto) && (/(?:发|来|拍|换|再).{0,10}(?:图片|照片|自拍|张图|个图|一下图)|(?:发|拍).{0,5}图(?:吧|呀|啊|呢|呗|吗|嘛|哈哈|！|!|$)|(?:想|要|想再).{0,3}看(?:看)?(?:你|照片|图片)|你长什么样|看看你|自拍/u.test(value)
    || (recentPhoto && !recentQzone && isPhotoFollowup(value)));
  const startFollowupDraw = recentPhoto && /^(?:(?:那|好|你|现在|就|嗯+|可以)\s*)*(?:开始画|继续画|画吧|画一下|画一张|画个|开始生成|继续生成)[呀哒吧啊呢嘛！!。\s]*$/u.test(value);
  const generate = !deny && !qzone && !selfAction && (!pastPhoto || newPhoto) && (/(?:画|绘|生成|创作|做).{0,12}(?:图|画|照片|壁纸|头像)|(?:图|画).{0,8}(?:生成|画出来)|(?:画|绘)(?:一|个|只|张|幅|一下|给我)|帮我画|给我画/u.test(value) || startFollowupDraw);
  return { photo: photo || generate, qzone, generate, denied: deny };
}
