// Only fixed, general topic labels cross the private -> public boundary.
const TOPICS = [
  ['角色的偏好与想象日常', /分享(?:你|她|我)?自己|分享生活|角色日常|你自己的|你的(?:日常|想法|喜好|偏好)|我.{0,10}(?:喜欢|偏爱|觉得|想象)/u],
  ['猫咪与可爱的小动物', /猫咪|小猫|猫猫|小狗|狗狗|宠物/u],
  ['短视频与有趣的内容', /抖音|短视频|刷视频|B站|哔哩/u],
  ['画画与角色立绘', /画画|画图|生图|生成图|立绘|头像|照片|自拍/u],
  ['表情包与可爱的表达', /表情包|表情|卖萌/u],
  ['音乐与声音', /音乐|听歌|唱歌|语音|音色/u],
  ['游戏与想象', /游戏|手游|开黑|单机/u],
  ['电影与故事', /电影|动漫|动画|电视剧|小说|故事/u],
  ['物理与日常小知识', /物理|牛顿|作用力|反作用力|螺旋定则/u],
  ['美食的小乐趣', /美食|白饭|米饭|蛋糕|奶茶|甜点|火锅|做饭/u],
  ['轻松聊天与默契', /聊天|话题|亲近|真棒|棒棒|夸你|鲸宝|喜欢我|喜欢你|爱我|爱你|想我|想你|鱼片/u],
  ['日常表达与文字', /标点|分段|文字|写作|诗|笑话/u],
  ['新功能与小创意', /功能|机器人|插件|编程|代码|创意/u],
  ['自然与想象中的风景', /风景|大海|星空|月亮|日落|云朵|花草/u],
];
export function publicThemes(history, limit = 4) {
  const result = [];
  for (const message of history.filter(m => m.role === 'user').slice(-40).reverse()) {
    // Ignore visual descriptions of received private images and all raw metadata.
    const text = String(message.content ?? '').split(/\n【本条/u)[0];
    // Operational requests and faults are not a desire to post drawing tutorials.
    const imageTroubleshooting = /(?:生图|生成图|图片|立绘|照片).{0,16}(?:失败|不正常|不能|不对|不像|看不到|看不见)|(?:不能|无法|不会).{0,8}(?:生图|生成|画图)|(?:帮我|给我|请|能不能).{0,8}(?:画|生成|发).{0,8}(?:图|照片|立绘)/u.test(text);
    if (imageTroubleshooting) continue;
    for (const [label, match] of TOPICS) if (match.test(text) && !result.includes(label)) result.push(label);
    if (result.length >= limit) break;
  }
  return result.slice(0, limit);
}
export function validatePublicContent(text, { allowOwnerMention = false } = {}) {
  const value = String(text);
  if (!value.trim() || (!allowOwnerMention && /鱼片/u.test(value))) return false;
  return !/主人|用户|聊天记录|对方(?:刚|说)|他(?:刚|说)|她(?:刚|说)|\b\d{6,}\b|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/u.test(value);
}
export function relatedPublicTheme(text, themes) {
  return themes.find(theme => TOPICS.some(([label, pattern]) => label === theme && pattern.test(text))) ?? null;
}
