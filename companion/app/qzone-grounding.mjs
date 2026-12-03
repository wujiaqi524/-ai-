const clean=value=>String(value??'').split(/\n【本条/u)[0].trim();
export function isQzoneContentTurn(user,history=[]) {
  const text=clean(user);
  if(/(?:实时|直接).{0,6}(?:打开|浏览|访问)/u.test(text) && !/正文|文案|内容|配图/u.test(text)) return false;
  if(/(?:别人|朋友|同学|他|她)(?:的|发的).{0,8}(?:空间|动态|说说)/u.test(text) && !/你自己|你发的/u.test(text)) return false;
  if(/评论|点赞|访客|权限/u.test(text) && !/正文|文案|配图|发的内容/u.test(text)) return false;
  if(/空间|动态|说说|发布记录|回执|配图/u.test(text)) return true;
  const previous=history.filter(message=>message.role==='assistant').at(-1)?.content??'';
  if([...text].length<=24 && /空间|动态|说说|发布记录|回执/u.test(clean(previous)) && !/换.{0,3}话题|聊点别的|不聊这个|说点别的/u.test(text)) return true;
  if(!/看|读|打开|点开|进去|知道|你自己|你发的|哪条|那条|这条|前面|后面|前半句|后半句|发了什么|刚发|内容|文案|配图|图里|新的|旧的|新.{0,5}旧|旧.{0,5}新|发了吗|没发/u.test(text)) return false;
  return history.slice(-8).some(message=>/空间|动态|说说|发布记录|回执/u.test(clean(message.content)));
}
export function disownsKnownPublication(reply,user='') {
  const text=String(reply);
  if(/(?:看不到|看不见|无法看|不能看|没法看).{0,14}(?:空间|动态|说说)|(?:空间|动态|说说).{0,14}(?:看不到|看不见|无法看|不能看|没法看)|(?:不知道|不清楚).{0,8}(?:自己|我).{0,6}发|(?:我|自己).{0,8}(?:不知道|不清楚).{0,8}发/u.test(text)) return true;
  if(/(?:你|鱼片).{0,8}(?:看到|看见).{0,12}(?:新的|旧的|刚发|哪一条|哪条)|(?:贴|抄|复制).{0,12}(?:正文|内容|文案|空间|动态)|(?:正文|内容|文案).{0,12}(?:贴给我|抄给我|发给我)/u.test(text)) return true;
  const newAttempt=/(?:刚|这次|刚才).{0,6}(?:让|叫|请|要求).{0,5}(?:发|发布)|这次邀请|这次发布/u.test(clean(user));
  return !newAttempt && /(?:只|仅).{0,24}回执|(?:只|仅).{0,12}(?:旧|之前|以前|上次).{0,8}(?:回执|记录)|(?:没有|没拿到|没收到|还没).{0,10}(?:新.{0,4})?(?:回执|发布记录)/u.test(text);
}
export function publicationFallback({user='',history=[],publicationConfirmed=false,publications=[]}={}) {
  if(!publicationConfirmed || !isQzoneContentTurn(user,history)) return null;
  const posts=publications.filter(post=>typeof post?.content==='string' && post.content.trim());
  if(!posts.length) return null;
  const query=clean(user)+'\n'+history.filter(message=>message.role==='user').slice(-2).map(message=>clean(message.content)).join('\n');
  let best=posts[0],bestScore=0;
  for(const post of posts) {
    const content=post.content.replace(/\s+/gu,'');let score=0;
    for(let i=0;i+4<=content.length;i++) if(query.includes(content.slice(i,i+4))) score++;
    if(score>bestScore){best=post;bestScore=score;}
  }
  const caption=best.content.slice(0,500);
  const image=/配图|照片|图片|图里|画面/u.test(clean(user)) && best.image ? '\n配图是'+String(best.image).slice(0,220) : '';
  return '我发过这条：「'+caption+'」'+image;
}
