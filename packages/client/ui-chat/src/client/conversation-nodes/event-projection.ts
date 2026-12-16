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
export function displayFailure(failure: unknown): DisplayFailure {
  if (failure === null || typeof failure !== 'object') return { message: String(failure) }
  const record = failure as { code?: unknown; message?: unknown }
  const rawCode = typeof record.code === 'string' ? record.code : undefined
  const rawMessage = typeof record.message === 'string' ? record.message : ''
  /* 2026-11-03（0.5.4 FIX-7a，Windows 0.5.1 用户实测）：
   * 余额耗尽时上游返回的是 `insufficient_quota` / `quota_exceeded` / HTTP 402
   * 等**未归一化**的错误，`code` 不是精确的 'QUOTA'，于是判决表落到 auth 分支，
   * 用户看到「登录已过期，请重新登录」，而真实原因是积分不足。
   * 用户实测：余额 16 积分仍能生成十几张图，最后提示"方案受限/登录过期"。
   *
   * 修法：在投影层把余额类错误**统一归一化成 'QUOTA'**，让下游判决表、
   * 余额提示条（QuotaNotice 监听 hl:turn-failed）都能正确响应。
   * 判据同时看 code 与 message（上游不同渠道给的形态不一致）。 */
  const QUOTA_CODE_RE = new RegExp(
    '^(insufficient[_-]?quota|quota[_-]?exceeded|insufficient[_-]?(balance|credits?)'
    + '|billing[_-]?(hard[_-]?limit|quota|error)|account[_-]?quota)$',
    'i',
  )
  const QUOTA_TEXT_RE = new RegExp(
    'insufficient[\\s_-]+(?:quota|balance|credits?)|额度不足|余额不足'
    + '|credits?\\s+insufficient|quota\\s+exceeded'
    + '|exceeded\\s+your\\s+(?:current\\s+)?quota|payment\\s+required|insufficient_quota'
    /* B2（0.5.7 计费链路）：New API 视频预扣 403 的原生措辞是「预扣费额度失败」，
     * 不含「额度不足」四字 → 之前漏出 QUOTA 判定，用户看到裸 403 且无充值按钮。 */
    + '|预扣费(?:额度)?失败|用户额度不足',
    'i',
  )
  /* ⭐O240（1216）：rawCode 已经是**本仓结构化错误码**（全大写，transport/providerError
   * 归一化产物）时，信任该码——不再用 message 反推。否则上游渠道欠费的
   * `SERVER + "Insufficient Balance"` 会被这里的 QUOTA_TEXT_RE 重新改判成
   * QUOTA → 用户看到「积分不足+充值」，而真实原因是平台侧欠费（充值解决不了，
   * 且违反「永不向用户暴露上游金额问题」铁律——O240/1129 待办 B）。 */
  const isHarnessCode = rawCode !== undefined && /^[A-Z][A-Z0-9_]*$/.test(rawCode)
  /* 与 ui-chat heightlabFriendlyErrorCode 码表同步：有表义项清空原文。 */
  const CODE_TABLE_CODES = new RegExp('^(?:' + [
    'SERVER', 'INVALID_RESPONSE', 'EMPTY_RESPONSE', 'STREAM_CLOSED',
    'MALFORMED_RESPONSE', 'UNSUPPORTED_CONTENT', 'CONTEXT_WINDOW_EXCEEDED',
    'RATE_LIMIT', 'RATE_LIMITED', 'UPSTREAM_RATE_LIMITED',
  ].join('|') + ')$')
  const looksQuota = (rawCode !== undefined && QUOTA_CODE_RE.test(rawCode))
    || (!isHarnessCode && QUOTA_TEXT_RE.test(rawMessage))
    || rawCode === '402'
  if (looksQuota && rawCode !== 'QUOTA' && rawCode !== 'ACCOUNT_QUOTA') {
    return { code: 'QUOTA', message: '' }
  }
  const code = rawCode
  // Provider AUTH messages may echo a masked or partially preserved credential.
  // Keep the raw diagnostic in the Session log, but never retain it in UI state.
  // HeightLab：QUOTA/MODEL_UNAVAILABLE 同理——原文可能是网关英文或内部术语，
  // 一律由 locale 按码出用户文案（余额提示条也依赖该码刷新）。
  if (code === 'AUTH' || code === 'QUOTA' || code === 'MODEL_UNAVAILABLE') {
    return { code, message: '' }
  }
  /* ⭐O240（1216）：其余**有码表文案**的结构化码同样清空原文——文案由码表统一出。
   * 关键是 SERVER + "Insufficient Balance"（上游渠道欠费的原样英文 402）：
   * 绝不能让原文进 UI（哪怕展示层会翻译），码表说「服务暂时不可用，请稍后重试」。 */
  if (rawCode !== undefined && isHarnessCode && CODE_TABLE_CODES.test(rawCode)) {
    return { code: rawCode, message: '' }
  }
  return {
    ...(code === undefined ? {} : { code }),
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
