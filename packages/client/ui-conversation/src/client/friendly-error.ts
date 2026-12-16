/**
 * ⭐⭐O240（1216）：会话层错误 → 用户可读文案（与 ui-chat 的
 * heightlabFriendlyErrorText / heightlabFriendlyErrorCode 同口径）。
 *
 * 为什么复制一份而不是跨包 import：ui-conversation 不能依赖 ui-chat（依赖反向会成环）；
 * 这是展示层的小纯函数，两份保持同一张码表——新增错误码必须两处同步（门禁检验）。
 */

const ABSOLUTE_PATH_RE = new RegExp([
  String.raw`\/Users\/[^\s"')\]]+`,
  String.raw`\/home\/[^\s"')\]]+`,
  String.raw`\/private\/[^\s"')\]]+`,
  String.raw`\/tmp\/[^\s"')\]]+`,
  String.raw`[A-Za-z]:\\[^\s"')\]]+`,
].join('|'), 'g')

/** 把 promptError 的 (message, code) 转成用户能看懂的一句话（⛔ 不透出原始技术串）。 */
export function heightlabPromptErrorText(message: string, code: unknown): string {
  const c = String(code ?? '').toUpperCase()
  switch (c) {
    case 'SESSION/AGENT-BUSY':
      return '当前任务还在运行中，请等它结束后再发送。'
    case 'SESSION/REMOVED':
      return '这个会话已被移除，请新建一个会话。'
    case 'SESSION/WRITER-HELD':
      return '会话正被另一个窗口使用，请在原窗口继续。'
    case 'RATE_LIMIT':
    case 'RATE_LIMITED':
      return '请求过于频繁，请稍后重试。'
    case 'QUOTA':
    case 'ACCOUNT_QUOTA':
      return '积分不足，请充值后继续。'
    case 'AUTH':
    case 'ACCOUNT_SIGNED_OUT':
      return '登录已过期，请重新登录。'
    case 'CONTEXT_WINDOW_EXCEEDED':
      return '内容超出模型可处理范围，请精简后重试。'
    default:
      break
  }
  const raw = (message ?? '').trim()
  if (raw === '') return '发送失败，请稍后重试。'
  /* 本地路径/内部错误串不外露；纯英文技术消息走兜底。 */
  const cleaned = raw.replace(ABSOLUTE_PATH_RE, '本地路径（已隐藏）')
  /* 任何不含中文的纯英文消息都视为技术原文 → 统一人话兜底（⛔ 不透出英文内部串）。 */
  if (!/[\u4e00-\u9fff]/.test(cleaned)) {
    return '发送失败，请稍后重试。'
  }
  return cleaned
}
