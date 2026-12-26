/**
 * HeightLab 展示层脱敏工具（仅展示，不改会话原文/模型可见内容）。
 * 用于会话错误行、未知内容块等会把内部信息露给用户的兜底展示。
 */

const MCP_TOOL_RE = /mcp__[A-Za-z0-9_]+__[A-Za-z0-9_]+/g
const ABSOLUTE_PATH_RE = new RegExp([
  String.raw`\/Users\/[^\s"')\]]+`,
  String.raw`\/home\/[^\s"')\]]+`,
  String.raw`\/private\/[^\s"')\]]+`,
  String.raw`\/var\/[^\s"')\]]+`,
  String.raw`\/tmp\/[^\s"')\]]+`,
  String.raw`[A-Za-z]:\\[^\s"')\]]+`,
  String.raw`~\/[^\s"')\]]+`,
].join('|'), 'g')
const MODEL_NAME_RE = /(?:deepseek|gpt|claude|minimax|qwen|glm)-[a-z0-9._-]+/gi
const DSH_HARNESS_RE = /\bDeepSeek Harness\b/gi
const DSH_WORD_RE = /\b(?:cordis|harness)\b/gi
const DSH_UI_RE = /\bdsh-ui\b/gi
const DSH_PACKAGE_RE = /@deepseek-ai\/[a-z0-9-]+/gi

/** 错误原文脱敏：本地路径/内部工具名/模型名/DSH 字样 → 友好中文。 */
export function heightlabFriendlyErrorText(text: string): string {
  let t = text
    .replace(MCP_TOOL_RE, '平台工具')
    .replace(ABSOLUTE_PATH_RE, '本地路径（已隐藏）')
    .replace(MODEL_NAME_RE, '当前模型')
    .replace(DSH_UI_RE, '界面')
    .replace(DSH_PACKAGE_RE, '平台组件')
    .replace(DSH_HARNESS_RE, 'HeightLab 平台')
    .replace(DSH_WORD_RE, '平台')
  t = t.replace(/Error: tools\.restrict\(\)[^\n]*/g, '工具配置错误：当前环境缺少所需工具，请稍后重试。')
  t = t.replace(
    /Error: cannot read "[^"]+" as an image:[^\n]*/gi,
    '图片读取失败：当前模型不支持直接读取该图片，请使用支持图片的模型。',
  )
  t = t.replace(/Error: unknown tool "[^"]+"/gi, '调用失败：所需工具当前不可用。')
  // 以下规则命中即替换整行：这些 Provider/网络错误的其余片段（如 " is invalid"）
  // 同样是技术细节，部分替换会留下半截英文，反而更刺眼。
  /* ⭐O82（商业机密铁律）：区分「用户自己的 HeightLab 积分不足」与「上游渠道欠费/额度拒绝」。
   * 只有明确网关计费码 BILLING_QUOTA_EXCEEDED / COMMERCIAL_ACCOUNT_QUOTA_EXCEEDED 或明确用户
   * 「积分不足」措辞（非 H3 积分/积分余额不足/预扣失败）才允许保留充值指引；其余 insufficient
   * balance/quota、预扣费失败、额度/余额不足一律是上游渠道问题，统一「模型服务繁忙，请稍后重试。」
   * ——最终文本绝不含欠费/余额/费用/充值字样。 */
  const upstreamChannelContext = /上游|渠道|\bchannel\b|\bprovider\b|\bupstream\b/i.test(text)
  const hasGatewayBillingCode = /BILLING_QUOTA_EXCEEDED|COMMERCIAL_ACCOUNT_QUOTA_EXCEEDED/i.test(text)
  const hasUserCreditWording = /积分不足/.test(text) && !/H3\s*积分|积分余额不足/i.test(text) && !/预扣费[^,，。\n]{0,12}失败/.test(text) && !upstreamChannelContext
  const isUserQuotaText = hasGatewayBillingCode || hasUserCreditWording
  if (!isUserQuotaText) {
    t = t.replace(/.*(?:\binsufficient[\s_-]+(?:quota|balance|credits?)\b|insufficient_quota|预扣费[^,，。\n]{0,12}失败|扣费[^,，。\n]{0,8}失败|provider_insufficient_credit|额度不足|余额不足|credits?\s+insufficient|额度维护中|欠费).*/i, '模型服务繁忙，请稍后重试。')
  }
  t = t.replace(/.*(?:rate limit|too many requests|requests? too frequent).*/i, '请求过于频繁，请稍后重试。')
  t = t.replace(/.*(?:context length|maximum context|input exceeds|token limit).*/i, '内容超出模型可处理范围，请精简后重试。')
  t = t.replace(/.*(?:api key|authentication failed|unauthorized|invalid key).*/i, '服务鉴权失败，请稍后重试或重新登录。')
  t = t.replace(/.*(?:upstream|timed out|timeout|network error).*/i, '上游服务暂时不可用，请稍后重试。')
  t = t.replace(/.*(?:video_url is empty|not a douyin\.com URL|invalid URL).*/i, '链接无效，请检查输入后重试。')
  t = t.replace(/.*(?:content (?:filter|policy)|sensitive content|内容审核|敏感内容).*/i, '这段内容未通过安全审核，换个表述再试一次。')
  t = t.replace(/.*(?:可用渠道不存在|no available channel|channel not (?:available|exist)|provider_insufficient_credit).*/i, '该能力暂时不可用，我们正在紧急处理。')
  /* 2026-11-30（O175h，用户明确要求）：
   * 「不能提示『上游余额不足』，而是说『遇到错误』，因为不能让用户看到。」
   *
   * 这些是**流式中断类**错误的真实原文——都源自上游断流/欠费/网络抖动，
   * 但原文会暴露内部实现细节：
   *   · "DeepSeek Messages stream: tool input is invalid JSON"（供应商名+解析细节）
   *   · "MALFORMED_RESPONSE" / "STREAM_CLOSED" / "context canceled"
   *   · "client_gone"（New API 的内部原因码）
   * 用户不需要知道这些，只需要知道「失败了，可以重试」。
   * ⚠️ 只做展示层脱敏，不改会话原文（日志/审计仍保留完整信息）。
   * 顺序重要：必须排在下面通用的 `\bError:` 替换之前。 */
  t = t.replace(/.*(?:tool input is invalid JSON|invalid JSON|malformed response|MALFORMED_RESPONSE).*/i, '本轮遇到错误，请重试。')
  t = t.replace(/.*(?:stream (?:closed|ended)|STREAM_CLOSED|stream idle timeout|MESSAGES_IDLE).*/i, '本轮遇到错误，请重试。')
  t = t.replace(/.*(?:context canceled|client_gone|connection reset|socket hang up|ECONNRESET).*/i, '本轮遇到错误，请重试。')
  /* 上游欠费/渠道被自动禁用（New API auto_ban）也归到同一句——
   * 用户无从处理「上游余额」，暴露只会引起困惑与不信任。 */
  if (!isUserQuotaText) {
    t = t.replace(/.*(?:insufficient[_ ]?(?:user[_ ])?quota|channel (?:disabled|banned)|auto[_ ]?ban|exceeded quota).*/i, '模型服务繁忙，请稍后重试。')
  }
  /* ⭐⭐O240（1216）：**同族补全**——流层/适配器层的原始英文错误一律说人话。
   * 这些消息直接来自 llm-deepseek / llm 适配器（translate.ts / sse.ts / adapter-failure.ts），
   * 旧规则只覆盖了少量关键词，EMPTY_RESPONSE、UNSUPPORTED_CONTENT、malformed 细节
   * （duplicate message_start / delta without open block / SSE mismatch …）会整段英文透出。
   * 顺序：具体 → 泛化，放在 `\bError:` 替换之前。 */
  t = t.replace(/.*DeepSeek Messages returned no content.*/i, '模型这次没有返回内容，请重新发送一次。')
  t = t.replace(/.*DeepSeek Messages does not support response block.*/i, '这次返回的内容暂不支持展示，请重新发送一次。')
  t = t.replace(/.*(?:DeepSeek Messages (?:stream|SSE|expected|request failed)|EMPTY_RESPONSE|UNSUPPORTED_CONTENT).*/i, '本轮遇到错误，请重试。')
  t = t.replace(/.*(?:LLM adapter failed|no content blocks|empty response).*/i, '本轮遇到错误，请重试。')
  t = t.replace(/\bError:/gi, '失败：')
  /* 最后一道：仍然没有中文、且看起来是技术英文错误 → 统一兜底（⛔ 不把英文栈原文给用户看）。 */
  if (/^[\x00-\x7F]+$/.test(t) && /(?:error|failed|invalid|timeout|stream|json|sse|http|deepseek|llm|adapter|unknown)/i.test(t)) {
    return '本轮遇到错误，请重试。'
  }
  return t
}

/**
 * ⭐O240：错误码 → 用户可读文案（单点映射）。
 * 与 MessageItem.failureMessage 的码表配套：未命中返回 null，由调用方走文本翻译。
 * ⛔ 文案只讲用户能做什么，不出现内部术语/供应商名/模型名/HTTP 状态码。
 */
export function heightlabFriendlyErrorCode(code: unknown): string | null {
  switch (String(code ?? '').toUpperCase()) {
    case 'RATE_LIMIT':
    case 'RATE_LIMITED':
    case 'UPSTREAM_RATE_LIMITED':
      return '请求过于频繁，请稍后重试。'
    case 'CONTEXT_WINDOW_EXCEEDED':
      return '内容超出模型可处理范围，请精简后重试。'
    case 'INVALID_REQUEST':
      return '请求未完成，请检查输入后重试。'
    case 'SERVER':
    case 'INVALID_RESPONSE':
      return '服务暂时不可用，请稍后重试。'
    case 'UPSTREAM_BUSY':
      return '模型服务繁忙，请稍后重试。'
    case 'EMPTY_RESPONSE':
    case 'STREAM_CLOSED':
    case 'MALFORMED_RESPONSE':
    case 'UNSUPPORTED_CONTENT':
      return '本轮遇到错误，请重试。'
    default:
      return null
  }
}

/** 未知/内部内容块的展示占位，不暴露原始 JSON 与内部类型名。 */
export const HEIGHTLAB_UNKNOWN_BLOCK_TEXT = '未知内容块（内容已隐藏）'
