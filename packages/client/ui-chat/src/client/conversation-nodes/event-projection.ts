/** Chat-owned conversion from durable Session events to Chat view data. */

import type { ContentBlock, StreamChunk } from '@deepseek-ai/dsh-llm/types'
import type {
  AssistantBlock, ContextProducerView, KnownContextForm,
} from '@deepseek-ai/dsh-client-ui-conversation/client'

/* jscpd:ignore-start -- Chat and Trajectory own independent event-to-view projections. */

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function readString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key]
  return typeof value === 'string' && value.length > 0 ? value : null
}

function collect(source: Record<string, unknown>, member: string, field: string): string[] {
  const list = source[member]
  if (!Array.isArray(list)) return []
  const seen: string[] = []
  for (const entry of list) {
    const record = asRecord(entry)
    const value = record === null ? null : readString(record, field)
    if (value !== null && !seen.includes(value)) seen.push(value)
  }
  return seen
}

function joined(names: string[]): string | null {
  return names.length > 0 ? names.join(', ') : null
}

/** Forms Chat presents structurally; unknown merge-extensible values remain opaque. */
const KNOWN_FORMS: readonly KnownContextForm[] = [
  'instructions', 'catalog', 'snapshot', 'notice', 'relay', 'recall',
]

/**
 * Read the target-supported presentation form from a durable message source.
 * @param source - Logged `user/message` source.
 * @returns Supported form, or null for the opaque presentation.
 */
export function contextForm(source: unknown): KnownContextForm | null {
  const record = asRecord(source)
  const form = record === null ? null : readString(record, 'form')
  return form !== null && (KNOWN_FORMS as readonly string[]).includes(form)
    ? form as KnownContextForm
    : null
}

/**
 * Project a durable message source to the Chat row's role and producer label.
 * @param source - Logged `user/message` source.
 * @returns Role and label rendered by Chat.
 */
export function contextProducer(source: unknown): ContextProducerView {
  const record = asRecord(source)
  const kind = record === null ? null : readString(record, 'kind')
  if (record === null || kind === null) return { role: 'inject', label: null }
  switch (kind) {
    case 'session-reference':
      return { role: 'recall', label: joined(collect(record, 'references', 'label')) ?? kind }
    case 'agent-instructions':
      return { role: 'inject', label: joined(collect(record, 'changes', 'path')) ?? kind }
    case 'skill-invocation':
      return { role: 'inject', label: readString(record, 'name') ?? kind }
    default: {
      // HeightLab（2026-10-17）：平台插件注入（0.2.1 的 producer-owned 形态
      // `plugin:<name>`，如 plugin:heightlab-dispatch）在「谁已收到」行是动态
      // 源——label 取插件名，UI 侧映射为「{当前智能体} 已收到」。
      if (kind.startsWith('plugin:')) return { role: 'inject', label: kind.slice('plugin:'.length) }
      // MessageSourceMap is merge-extensible; keep an unknown producer
      // visible by its durable kind.
      return { role: 'inject', label: kind }
    }
  }
}

/**
 * Read distinct labels cited by a durable cross-session recall source.
 * @param source - Logged `user/message` source.
 * @returns Labels in first-seen order.
 */
export function sessionRecallLabels(source: unknown): string[] {
  const record = asRecord(source)
  if (record === null || readString(record, 'kind') !== 'session-reference') return []
  return collect(record, 'references', 'label')
}

/**
 * Read the skill name a durable skill-invocation injection loaded.
 * @param source - Logged `user/message` source.
 * @returns The skill name, or null for every other source.
 */
export function skillInvocationName(source: unknown): string | null {
  const record = asRecord(source)
  if (record === null || readString(record, 'kind') !== 'skill-invocation') return null
  return readString(record, 'name')
}

/**
 * Classify finalized Assistant content for Chat rendering.
 * @param content - Core content blocks.
 * @returns Chat blocks in source order.
 */
export function toAssistantBlocks(content: readonly ContentBlock[]): AssistantBlock[] {
  return content.map(toAssistantBlock)
}

/**
 * Classify one finalized Assistant block for Chat rendering.
 * @param block - Core content block.
 * @returns Chat block.
 */
export function toAssistantBlock(block: ContentBlock): AssistantBlock {
  switch (block.type) {
    case 'text': return { kind: 'text', text: block.text }
    case 'reasoning': return { kind: 'reasoning', text: block.text }
    case 'image': return { kind: 'image', attachment: block.attachment }
    case 'tool-call': return { kind: 'tool-call', callId: String(block.id), name: block.name, argsRaw: block.arguments }
    default: return { kind: 'other', block }
  }
}

/**
 * Create the initial Chat block for one streamed Assistant block kind.
 * @param blockType - Wire block kind.
 * @returns Empty block ready to receive deltas.
 */
export function emptyAssistantBlock(blockType: string): AssistantBlock {
  switch (blockType) {
    case 'text': return { kind: 'text', text: '' }
    case 'reasoning': return { kind: 'reasoning', text: '' }
    case 'tool-call': return { kind: 'tool-call', callId: '', name: '', argsRaw: '' }
    default: return { kind: 'other', block: null }
  }
}

/** Display-safe failure fields retained by Chat projections. */
export interface DisplayFailure {
  readonly code?: string
  readonly message: string
}

/**
 * Convert a durable failure to locale-independent fields safe for Chat.
 * @param failure - Failure preserved by a Session event.
 * @returns Sanitized message and optional stable provider code.
 */
export type GenerationFailureCategory = 'user_quota' | 'upstream_busy' | 'auth_expired' | 'network' | 'unknown'

/** O82 分类结果：category 供纯函数单测与 displayFailure 映射，userMessage 为对应安全文案。 */
export interface GenerationFailureClassification {
  readonly category: GenerationFailureCategory
  readonly userMessage: string
}

/** 用户自己在 HeightLab 的积分不足：明确指引充值，绝不含登录过期/连接异常。 */
export const USER_QUOTA_SAFE_MESSAGE = '积分不足，请充值后重试。'
/** 上游渠道拥挤/欠费/额度维护：⛔ 商业机密铁律——绝不出现欠费/余额/费用/充值字样。 */
export const UPSTREAM_BUSY_SAFE_MESSAGE = '模型服务繁忙，请稍后重试。'
/** 普通网络超时/连接拒绝。 */
export const NETWORK_SAFE_MESSAGE = '网络连接异常，请检查网络后重试。'
/** 未知错误兜底：不冒充 AUTH，也不透传原始报文。 */
export const UNKNOWN_SAFE_MESSAGE = '本轮运行未成功，请稍后重试。'

/* FIX-7a 进包探针钉住字面量 insufficient_quota，保留在正则源码中。 */
const QUOTA_CODE_RE = new RegExp(
  '^(insufficient[_-]?quota|quota[_-]?exceeded|insufficient[_-]?(balance|credits?)'
  + '|billing[_-]?(hard[_-]?limit|quota|error)|account[_-]?quota)$',
  'i',
)
const QUOTA_TEXT_RE = new RegExp(
  'insufficient[\\s_-]+(?:quota|balance|credits?)|insufficient_quota|额度不足|余额不足'
  + '|credits?\\s+insufficient|quota\\s+exceeded'
  + '|exceeded\\s+your\\s+(?:current\\s+)?quota|payment\\s+required',
  'i',
)

function safeJson(value: unknown): string {
  try { return JSON.stringify(value) ?? '' } catch { return '' }
}

function toHttpStatus(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599) return value
  if (typeof value === 'string' && /^\d{3}$/.test(value.trim())) {
    const parsed = Number(value.trim())
    if (parsed >= 100 && parsed <= 599) return parsed
  }
  return undefined
}

function readHttpStatus(record: Record<string, unknown> | null, errorRecord: Record<string, unknown> | null, text: string, override?: number): number | undefined {
  const explicit = override !== undefined ? toHttpStatus(override) : undefined
  if (explicit !== undefined) return explicit
  for (const candidate of [record?.status, record?.httpStatus, record?.statusCode, errorRecord?.status, errorRecord?.http_code, typeof record?.code === 'number' ? record.code : undefined]) {
    const parsed = toHttpStatus(candidate)
    if (parsed !== undefined) return parsed
  }
  for (const pattern of [
    /\bHTTP(?:\/\d(?:\.\d)?)?\s+(\d{3})\b/i,
    /(?:status(?:_code)?|http_code)\s*["']?\s*[:=]\s*["']?(\d{3})\b/i,
  ]) {
    const match = pattern.exec(text)
    if (match?.[1] !== undefined) {
      const parsed = toHttpStatus(match[1])
      if (parsed !== undefined) return parsed
    }
  }
  const leading = /^(?:error\s*:\s*)?(\d{3})(?:\s|:|-|\{)/i.exec(text.trim())
  return leading?.[1] === undefined ? undefined : toHttpStatus(leading[1])
}

function hasCodeToken(haystack: string, token: string): boolean {
  return new RegExp('(?:^|[^A-Za-z0-9_])' + token + '(?:$|[^A-Za-z0-9_])', 'i').test(haystack)
}

/**
 * O82 计费/鉴权/网络错误纯函数分类器（零副作用，可独立单测）。
 *
 * 三种主体严格分开：
 * ① user_quota —— 仅当 HeightLab 网关自身拒绝用户积分扣费（BILLING_QUOTA_EXCEEDED
 *    或 mediaCreditPrecheck 的「积分不足：本次预计需要…当前可用…积分」、非渠道语境的
 *    用户额度字段）才判用户积分不足并指引充值。
 * ② upstream_busy —— 上游渠道/平台侧欠费、预扣费闸门失败（预扣费…失败 / insufficient_balance_error /
 *    insufficient_quota / Insufficient Balance / 上游错误 / upstream error / 无网关用户计费码的 402/403）、
 *    上游 authentication_error / api key 透传：统一说成「模型服务繁忙，请稍后重试。」，
 *    ⛔ 永不提示充值、永不出现欠费/余额/费用字样、永不落「登录已过期」。
 * ③ auth_expired —— 只有网关自身 JWT/登录鉴权失败（AUTH_TOKEN_EXPIRED / AUTH_TOKEN_INVALID /
 *    精确 code UNAUTHORIZED，或排除上游 key 透传后的 harness AUTH / 明确 401 token 失效措辞）。
 *
 * @param failure - 原始 failure 对象（turn/end 的 LlmFailure 或网关/原始 error 对象）。
 * @param httpStatus - 可选显式 HTTP 状态码覆盖（默认读取 status/httpStatus/statusCode 等字段）。
 * @returns 分类枚举与对应用户安全文案。
 */
export function classifyGenerationFailure(failure: unknown, httpStatus?: number): GenerationFailureClassification {
  const record = asRecord(failure)
  const errorField = record?.error
  const errorRecord = asRecord(errorField)
  const rawCode = typeof record?.code === 'string' ? record.code : undefined
  const rawCodeUpper = rawCode?.toUpperCase()
  const messageParts: string[] = []
  for (const candidate of [
    typeof failure === 'string' ? failure : undefined,
    record?.message,
    errorRecord?.message,
    typeof errorField === 'string' ? errorField : undefined,
    asRecord(record?.cause)?.message,
  ]) {
    if (typeof candidate === 'string' && candidate !== '') messageParts.push(candidate)
  }
  const codeParts: string[] = []
  for (const candidate of [record?.code, record?.managementCode, record?.errorCode, record?.type, errorRecord?.code, errorRecord?.type]) {
    if (typeof candidate === 'string' && candidate !== '') codeParts.push(candidate)
  }
  const jsonText = record !== null ? safeJson(record) : ''
  const haystack = [...codeParts, ...messageParts, jsonText].join('\n')
  const lower = haystack.toLowerCase()
  const status = readHttpStatus(record, errorRecord, messageParts.join('\n') || haystack, httpStatus)

  const upstreamChannelContext = /上游|渠道|\bchannel\b|\bprovider\b|\bupstream\b/i.test(haystack)
  const upstreamAuthPassthrough =
    /authentication_error|invalid[_\s-]+api[_\s-]+key|incorrect[_\s-]+api[_\s-]+key/i.test(haystack)
    || /api[_\s-]+key.{0,40}(?:invalid|incorrect|revoked|expired|authentication|failed|denied)/i.test(haystack)
    || /(?:invalid|incorrect|expired|revoked).{0,20}api[_\s-]+key/i.test(haystack)
    || (/x-api-key/i.test(haystack) && /401|403|unauthorized|invalid|authentication/i.test(haystack))
    || (status === 401 && upstreamChannelContext && /unauthorized|authentication|api[_\s-]?key/i.test(haystack))

  const upstreamDebtSpecific =
    lower.includes('insufficient_balance_error')
    || lower.includes('insufficient_balance')
    || lower.includes('insufficient balance')
    || /\binsufficient[_\s-]+quota\b/i.test(haystack)
    || /pre[_\s-]?consume[_\s-]*(?:token[_\s-]*)?quota/i.test(haystack)
    || lower.includes('provider_insufficient_credit')
    || hasCodeToken(haystack, 'PROVIDER_INSUFFICIENT_CREDIT')
    || lower.includes('provider_payment_required')
    || /预扣费[^,，。\n]{0,12}失败|扣费[^,，。\n]{0,6}失败/.test(haystack)
    || haystack.includes('欠费')
    || /上游错误|upstream[\s_-]+error/i.test(haystack)
    || /渠道(?:额度|余额|欠费)|额度维护中|auto[_\s-]?ban|channel\s+(?:disabled|banned)/i.test(haystack)

  // 账号登出/未登录生命周期码由 displayFailure 原样保留专属 code，这里归到 auth_expired 语义。
  if (rawCode === 'ACCOUNT_SIGNED_OUT' || rawCode === 'ACCOUNT_SIGN_IN_REQUIRED') {
    return { category: 'auth_expired', userMessage: '请先登录 HeightLab 后重试。' }
  }

  // ① 用户自身积分不足：只认网关显式用户计费码或明确的 HeightLab 积分口径（最高优先级）。
  const hasUserBillingCode = hasCodeToken(haystack, 'BILLING_QUOTA_EXCEEDED') || hasCodeToken(haystack, 'COMMERCIAL_ACCOUNT_QUOTA_EXCEEDED')
  const hasUserCreditWording =
    (/积分不足/.test(haystack) && !/积分余额不足/.test(haystack) && !/H3\s*积分/i.test(haystack) && (!upstreamChannelContext || hasUserBillingCode))
    || /本次预计需要[\s\S]{0,80}当前可用[\s\S]{0,40}积分/.test(haystack)
  const hasUserQuotaFieldWording =
    (lower.includes('insufficient_user_quota') || haystack.includes('用户额度不足'))
    && !upstreamChannelContext && !upstreamDebtSpecific

  if (hasUserBillingCode || hasUserCreditWording || hasUserQuotaFieldWording) {
    return { category: 'user_quota', userMessage: USER_QUOTA_SAFE_MESSAGE }
  }

  // ② 上游渠道欠费/配额/鉴权透传/402/403：永远 upstream_busy，绝不让用户充值或重登。
  if (upstreamDebtSpecific || upstreamAuthPassthrough || status === 402 || status === 403) {
    return { category: 'upstream_busy', userMessage: UPSTREAM_BUSY_SAFE_MESSAGE }
  }
  if (upstreamChannelContext && (QUOTA_TEXT_RE.test(haystack) || QUOTA_CODE_RE.test(haystack) || /quota|balance|credit|payment/i.test(haystack))) {
    return { category: 'upstream_busy', userMessage: UPSTREAM_BUSY_SAFE_MESSAGE }
  }
  // harness 已归一化成 QUOTA/ACCOUNT_QUOTA 且无上游渠道语境的通用额度拒绝：保持用户配额语义。
  if (rawCodeUpper === 'QUOTA' || rawCodeUpper === 'ACCOUNT_QUOTA') {
    return { category: 'user_quota', userMessage: USER_QUOTA_SAFE_MESSAGE }
  }

  // ③ 真正的登录态失效：网关自身 JWT/鉴权码，或排除上游 key 透传后的 harness AUTH / 401 登录措辞。
  const hasGatewayAuthCode =
    hasCodeToken(haystack, 'AUTH_TOKEN_EXPIRED')
    || hasCodeToken(haystack, 'AUTH_TOKEN_INVALID')
    || rawCodeUpper === 'UNAUTHORIZED'
    || (typeof errorRecord?.code === 'string' && errorRecord.code.toUpperCase() === 'UNAUTHORIZED')
    || /"code"\s*:\s*"UNAUTHORIZED"/i.test(jsonText + '\n' + haystack)
  const hasLoginWording = /token\s+(?:expired|invalid|revoked)|expired\s+token|invalid\s+or\s+expired\s+token|jwt|authentication\s+required|unauthenticated|missing\s+(?:authorization|token)|not\s+logged\s+in|请先登录|登录已过期|登录失效|未登录|登录状态|令牌(?:已?过期|无效)|凭证(?:已?过期|无效)/i.test(haystack)
  if (hasGatewayAuthCode) {
    return { category: 'auth_expired', userMessage: '登录已过期，请重新登录' }
  }
  if (rawCodeUpper === 'AUTH' && (status === 401 || status === undefined)) {
    return { category: 'auth_expired', userMessage: '登录已过期，请重新登录' }
  }
  if (status === 401 && hasLoginWording) {
    return { category: 'auth_expired', userMessage: '登录已过期，请重新登录' }
  }

  // ④ 普通网络超时/连接拒绝。
  if (/(?:fetch\s+failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|socket\s+hang\s+up|network\s+(?:error|failure|unreachable)|timed\s+out|\btimeout\b|connection\s+(?:refused|reset|aborted|closed|timed\s+out)|连接超时|连接被拒绝|网络(?:连接)?(?:异常|错误|超时|中断))/i.test(haystack)) {
    return { category: 'network', userMessage: NETWORK_SAFE_MESSAGE }
  }

  return { category: 'unknown', userMessage: UNKNOWN_SAFE_MESSAGE }
}

/**
 * Convert a durable failure to locale-independent fields safe for Chat.
 * @param failure - Failure preserved by a Session event.
 * @returns Sanitized message and optional stable provider code.
 */
export function displayFailure(failure: unknown): DisplayFailure {
  if (failure === null || typeof failure !== 'object') return { message: String(failure) }
  const record = failure as { code?: unknown; message?: unknown }
  const rawCode = typeof record.code === 'string' ? record.code : undefined
  const isHarnessCode = rawCode !== undefined && /^[A-Z][A-Z0-9_]*$/.test(rawCode)
  /* 与 ui-chat heightlabFriendlyErrorCode 码表同步：有表义项清空原文。 */
  const CODE_TABLE_CODES = new RegExp('^(?:' + [
    'SERVER', 'INVALID_RESPONSE', 'EMPTY_RESPONSE', 'STREAM_CLOSED',
    'MALFORMED_RESPONSE', 'UNSUPPORTED_CONTENT', 'CONTEXT_WINDOW_EXCEEDED',
    'RATE_LIMIT', 'RATE_LIMITED', 'UPSTREAM_RATE_LIMITED',
  ].join('|') + ')$')

  // 登出/需登录账号生命周期码保留专属 code，MessageItem 有专属 locale 文案。
  if (rawCode === 'ACCOUNT_SIGNED_OUT' || rawCode === 'ACCOUNT_SIGN_IN_REQUIRED') {
    return { code: rawCode, message: typeof record.message === 'string' ? record.message : '' }
  }

  const classification = classifyGenerationFailure(failure)
  switch (classification.category) {
    case 'user_quota':
      // 保持 QUOTA 码：locale 出「积分不足 / 额度已用尽，请充值后继续」+ 充值按钮 + QuotaNotice 刷新。
      return { code: rawCode === 'ACCOUNT_QUOTA' ? 'ACCOUNT_QUOTA' : 'QUOTA', message: '' }
    case 'upstream_busy':
      // ⛔ 绝不落 AUTH（避免「模型服务连接异常…」+「登录已过期」双误导），也绝不落 QUOTA（避免误引导充值）。
      // 保留 SERVER 结构化码兼容 O240 既有契约（码表出「服务暂时不可用，请稍后重试。」，零金钱字样）。
      if (rawCode === 'SERVER') return { code: 'SERVER', message: '' }
      return { code: 'UPSTREAM_BUSY', message: classification.userMessage }
    case 'auth_expired':
      return { code: 'AUTH', message: '' }
    case 'network':
      return { code: 'NETWORK', message: classification.userMessage }
    case 'unknown':
      break
  }

  if (rawCode === 'MODEL_UNAVAILABLE') return { code: 'MODEL_UNAVAILABLE', message: '' }
  if (isHarnessCode && rawCode !== undefined && CODE_TABLE_CODES.test(rawCode)) {
    return { code: rawCode, message: '' }
  }
  // 未通过严格 auth_expired 判据的 AUTH 码不得透传（防 code === 'AUTH' 触发「登录已过期」）。
  if (rawCode === 'AUTH') {
    return { code: 'UNKNOWN', message: classification.userMessage }
  }
  return {
    ...(rawCode === undefined ? {} : { code: rawCode }),
    message: typeof record.message === 'string' ? record.message : JSON.stringify(failure),
  }
}

/**
 * Whether a stream chunk carries visible model output for Chat timing.
 * @param chunk - Stream chunk to inspect.
 * @returns true for a non-empty text, reasoning, or Tool-call delta.
 */
export function isTokenDelta(chunk: StreamChunk): boolean {
  switch (chunk.type) {
    case 'text-delta':
    case 'reasoning-delta':
      return chunk.text !== ''
    case 'tool-call-delta':
      return chunk.argumentsDelta !== '' || chunk.name !== undefined
    default:
      return false
  }
}

/* jscpd:ignore-end */
