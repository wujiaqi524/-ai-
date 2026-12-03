// Shared finite error vocabulary. Raw provider messages, payloads, paths and
// credentials never become diagnostic or user-visible text.
export const FAILURE_DIAGNOSTICS_VERSION = 'failure-diagnostics-20261202c';
const stages = new Set(['intent', 'quote', 'vision', 'audio', 'reply', 'gallery', 'context', 'generation',
  'review', 'repair', 'stickers', 'voice', 'delivery', 'queue', 'storage', 'image']);
const definitions = {
  'model-auth': ['模型鉴权失败', '检查模型密钥和服务授权后再试。', '这次没能连上回复服务，需要先检查连接设置。'],
  'model-balance': ['模型额度不足', '检查模型账户余额或可用额度。', '回复服务现在暂时不可用，需要先检查账户额度。'],
  'model-rate-limit': ['模型请求受限', '稍后重新发起新请求；本轮不会自动重试。', '这次回复服务有点忙，过一会儿再聊这句吧。'],
  'model-unavailable': ['模型服务不可用', '检查模型服务状态和网络，恢复后处理新请求。', '这次回复服务暂时没连上，稍后可以再发。'],
  'model-empty': ['模型返回空内容', '检查模型返回与适配器版本；本轮不追加生成重试。', '这次没能生成有效回复，你可以稍后再说一次。'],
  'model-incomplete': ['模型输出未完整结束', '核对输出上限与结束原因；残缺草稿不交给语音，不自动续写。', '这次回复没生成完整，先不发没说完的内容，你可以再说一次。'],
  'model-request-invalid': ['模型请求不兼容', '检查模型名称、消息格式和适配器配置。', '这次回复没有生成出来，需要先检查回复服务设置。'],
  'processing-timeout': ['处理超时', '本轮已停止等待；检查对应阶段耗时，再处理新请求。', '这次等得有点久，回复没完成，稍后可以再发。'],
  'network-unavailable': ['网络连接异常', '检查本机网络和对应服务连接。', '这次连接没成功，稍后可以再试。'],
  'qq-offline': ['QQ连接未就绪', '检查QQ登录和连接，恢复后只处理新请求，不补发旧任务。', 'QQ连接暂时没确认好，这次没有发送，恢复后不会自动补发。'],
  'qq-auth': ['QQ接口鉴权失败', '检查本机QQ接口授权设置，再运行桌面一键启动。', 'QQ连接设置需要检查，这次没有发送。'],
  'qq-account-changed': ['QQ账号或授权变化', '确认机器人账号和本人使用权限；旧任务不自动恢复。', '这次账号或使用权限有变化，任务已停下，没有自动补发。'],
  'qq-delivery-unknown': ['QQ投递结果未知', '先查看QQ是否已收到；不要自动重发或换文字重复投递。', '这条是否送达还没确认，请先看QQ消息，不会自动重复发送。'],
  'qq-rejected': ['QQ拒绝投递', '检查QQ接口返回和账号限制，恢复后由用户重新发起。', 'QQ这次没有接受发送，稍后可以再试。'],
  'storage-full': ['存储空间不足', '释放磁盘空间后重试保存；确认保存成功前不要重启。', '这条记录还没保存好，需要先处理存储空间。'],
  'storage-permission': ['存储权限异常', '修复数据目录写入权限后重试保存；不要清空真实数据。', '这条记录还没保存好，需要检查保存设置。'],
  'storage-failed': ['记录保存失败', '查看保存状态并重试保存；未确认保存时不要继续发送或重启。', '这条记录还没保存好，这次先不继续发送。'],
  'voice-generation-failed': ['语音生成失败', '检查语音引擎与资源；可继续文字聊天。', '这次语音没生成出来，先用文字回复。'],
  'voice-encoding-failed': ['语音编码失败', '检查本地音频编码器；可继续文字聊天。', '这次语音没转好，先用文字回复。'],
  'voice-content-unconfirmed': ['语音字词一致性未确认', '核对本地识音及语音内容；本轮保留完整文字，不重生成或补发。', '这条语音没能确认读完整，先用文字回复。'],
  'voice-choice-changed': ['音色或语音模式变化', '检查本人的当前音色和回复模式；不发送旧声音。', '这次声音设置有变化，先用文字回复。'],
  'audio-unavailable': ['录音识别失败', '检查录音读取、格式和本地识音服务；可用文字纠正。', '这条录音没听清，可以重说或发文字。'],
  'audio-limit': ['录音超过处理限制', '使用60秒以内、15MiB以内的短录音，或改发文字。', '这条录音超出处理范围了，可以分短一点或发文字。'],
  'image-processing-failed': ['图片处理失败', '按原任务查看失败阶段，不用旧图替代本次结果。', '这次图片没有处理成功，可以查看进度后再决定是否重新做。'],
  'image-quality-failed': ['图片核验未通过', '检查本次图与参考素材，未通过的图不作为正式结果发送。', '这张图没有通过检查，这次没有当作成品发送。'],
  'image-reference-missing': ['图片参考素材未就绪', '按图片能力菜单减少要求或补充经核验的参考素材。', '这次需要的参考素材还没准备好，没有开始生成。'],
  'image-busy': ['图片服务忙碌', '等待当前图片任务结束；文字聊天可继续。', '图片服务正在处理别的任务，可以先继续文字聊。'],
  'task-expired': ['任务等待过期', '旧任务已停止，不自动补做；需要时重新提出要求。', '这次任务等得太久，已停下，没有自动补做。'],
  'cancelled': ['任务被取消或替代', '按最新消息处理，不恢复旧任务。', ''],
  'processing-failed': ['处理未完成', '查看对应阶段，检查恢复后下一条正常请求。', '这次处理没完成，稍后可以再试。'],
};
export function describeFailure(code, stage) {
  const entry = Object.hasOwn(definitions, code) ? definitions[code] : null;
  if (!entry) return null;
  const userText = code === 'processing-timeout' && stage === 'voice' ? '这次语音等得太久，先用文字回复。'
    : code === 'processing-timeout' && stage === 'audio' ? '这条录音没能及时听清，可以重说或发文字。'
      : code === 'processing-timeout' && stage === 'image' ? '这次图片处理超时，没有确认发送成功。' : entry[2];
  return { code, stage: stages.has(stage) ? stage : 'reply', label: entry[0], action: entry[1], userText,
    deliveryUnknown: code === 'qq-delivery-unknown', automaticRetry: false };
}

export function diagnoseFailure(stage, error = {}) {
  if (Object.hasOwn(definitions, error?.diagnosticCode)) return describeFailure(error.diagnosticCode, stage);
  const suppliedCode = error?.code, reason = error?.reason;
  const status = [error?.status, error?.statusCode, error?.response?.status, error?.cause?.status]
    .find(value => Number.isInteger(value));
  const timeout = error?.name === 'TimeoutError' || ['timeout', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'turn-budget-exhausted'].includes(suppliedCode);
  let code;
  if (suppliedCode === 'action-save-failed' || stage === 'storage') {
    code = ['ENOSPC', 'SQLITE_FULL'].includes(suppliedCode) ? 'storage-full'
      : ['EACCES', 'EPERM', 'EROFS'].includes(suppliedCode) ? 'storage-permission' : 'storage-failed';
  } else if (suppliedCode === 'authorization-revoked') code = 'qq-account-changed';
  else if (error?.name === 'AbortError' || ['cancelled', 'superseded'].includes(suppliedCode)) code = 'cancelled';
  else if (suppliedCode === 'transport-unavailable') {
    code = reason === 'authentication-error' ? 'qq-auth'
      : ['account-changed', 'bot-identity-changed', 'authorization-revoked', 'permission-changed'].includes(reason) ? 'qq-account-changed'
        : reason === 'task-expired' ? 'task-expired' : 'qq-offline';
  } else if (['delivery_unconfirmed', 'delivery_rejected'].includes(suppliedCode)) code = suppliedCode === 'delivery_rejected' ? 'qq-rejected' : 'qq-delivery-unknown';
  else if (stage === 'delivery') {
    // Only explicit API rejection proves non-delivery. HTTP/network/timeout
    // failures after submission remain unknown, even if the HTTP status is 401.
    code = suppliedCode === 'api-rejected' ? 'qq-rejected' : 'qq-delivery-unknown';
  } else if (suppliedCode === 'task-expired' || stage === 'queue') code = 'task-expired';
  else if (timeout || suppliedCode === 'image_render_timeout') code = 'processing-timeout';
  else if (['generation', 'repair'].includes(stage)) {
    code = [401, 403].includes(status) || ['invalid_api_key', 'authentication_error', 'model-credential-unavailable'].includes(suppliedCode) ? 'model-auth'
      : status === 402 || suppliedCode === 'insufficient_quota' ? 'model-balance'
        : status === 429 || suppliedCode === 'rate_limit_exceeded' ? 'model-rate-limit'
          : status >= 500 ? 'model-unavailable'
            : [400, 404, 422].includes(status) ? 'model-request-invalid'
              : suppliedCode === 'model-empty' ? 'model-empty'
                : ['ECONNRESET', 'ENOTFOUND', 'ECONNREFUSED', 'fetch-failed'].includes(suppliedCode) || error?.name === 'TypeError' ? 'network-unavailable' : 'model-unavailable';
  } else if (stage === 'voice') code = suppliedCode === 'voice-encoding-failed' ? 'voice-encoding-failed'
    : suppliedCode === 'voice-choice-changed' ? 'voice-choice-changed' : 'voice-generation-failed';
  else if (stage === 'audio') code = ['audio-too-large', 'audio-too-long', 'too-many-records'].includes(suppliedCode) ? 'audio-limit' : 'audio-unavailable';
  else if (['image', 'vision', 'gallery'].includes(stage)) code = ['quality-check-failed', 'verification-failed', 'character-verification-failed', 'quality_rejected', 'artwork_validation_failed'].includes(suppliedCode) ? 'image-quality-failed'
    : ['reference_review_invalid', 'missing_reference_materials', 'reference_role_conflict', 'reference_limit_exceeded'].includes(suppliedCode) ? 'image-reference-missing'
      : suppliedCode === 'image_busy' ? 'image-busy' : 'image-processing-failed';
  else code = 'processing-failed';
  return describeFailure(code, stage);
}
