/** Normalize HTTP and in-band Messages errors into provider-neutral failures. */

import { isContextWindowExceededError, LlmError, ProviderRequestId } from '@deepseek-ai/dsh-llm'

/** Read only provider error fields used by bounded Files recovery.
 * @param raw - decoded HTTP error response.
 * @returns code, type, and message text, without unrelated response fields.
 */
export function providerErrorDetail(raw: unknown): string {
  const error = typeof raw === 'object' && raw !== null && 'error' in raw ? raw.error : undefined
  if (typeof error !== 'object' || error === null) return ''
  const fields = error as Record<string, unknown>
  return [fields.code, fields.type, fields.message].filter((value): value is string => typeof value === 'string').join(' ')
}

/**
 * Classify a provider error without trusting arbitrary response fields.
 *
 * O82 三主体严格分家（与 ui-chat classifyGenerationFailure / displayFailure 对齐）：
 * ① 网关显式用户计费码（BILLING_QUOTA_EXCEEDED / COMMERCIAL_ACCOUNT_QUOTA_EXCEEDED）或明确用户
 *    「积分不足…请充值」→ QUOTA（用户可充值）；
 * ② 上游渠道欠费/预扣费失败/insufficient_balance/insufficient_quota/provider_insufficient_credit、
 *    402/403 非用户计费码拒绝 → SERVER（绝不归 QUOTA 弹充值、也绝不归 AUTH 弹登录过期）；
 * ③ 上游 authentication_error / invalid_api_key / Invalid API key / 403 permission_error 透传 → SERVER；
 *    只有明确登录态 401（网关 JWT 码或登录态措辞、非上游 key 语境）才归 AUTH。
 *
 * @param raw - decoded response or in-band error event.
 * @param status - HTTP status when the error preceded streaming.
 * @param headers - response headers for retry delay and request identity.
 * @returns a stable error consumed by LlmRuntime and llm-retry.
 */
export function providerError(raw: unknown, status: number | undefined, headers?: Headers): LlmError {
  const envelope = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {}
  const nested = typeof envelope.error === 'object' && envelope.error !== null
    ? envelope.error as Record<string, unknown>
    : {}
  const nestedMessage = typeof nested.message === 'string' && nested.message !== '' ? nested.message : undefined
  // O82：兼容网关平铺形状 { error: '积分不足…', code: 'BILLING_QUOTA_EXCEEDED' }（error 为字符串、code 在顶层）。
  const flatError = typeof envelope.error === 'string' && envelope.error !== '' ? envelope.error : undefined
  const flatMessage = typeof envelope.message === 'string' && envelope.message !== '' ? envelope.message : undefined
  const message = nestedMessage ?? flatError ?? flatMessage ?? `DeepSeek Messages request failed (${status ?? 'stream error'})`
  const type = typeof nested.type === 'string' && nested.type !== '' ? nested.type
    : typeof envelope.type === 'string' ? envelope.type : ''
  const codeParts: string[] = []
  for (const candidate of [envelope.code, nested.code]) {
    if (typeof candidate === 'string' && candidate !== '') codeParts.push(candidate)
    else if (typeof candidate === 'number' && Number.isFinite(candidate)) codeParts.push(String(candidate))
  }
  const codeText = codeParts.join(' ')
  const detail = `${type} ${codeText} ${message}`.trim()
  const lower = detail.toLowerCase()
  const codeAndMessage = `${codeText}\n${message}`

  // 上游渠道欠费/预扣闸门/渠道额度特征（New API 渠道拒付、DeepSeek/H3 上游欠费、预扣费失败）。
  const upstreamDebt =
    lower.includes('insufficient_balance') || lower.includes('insufficient balance')
    || /\binsufficient[\s_-]+quota\b/i.test(detail)
    || /pre[_\s-]?consume[_\s-]*(?:token[_\s-]*)?quota/i.test(detail)
    || lower.includes('provider_insufficient_credit')
    || lower.includes('provider_payment_required')
    || /预扣费[^,，。\n]{0,12}失败|扣费[^,，。\n]{0,6}失败/.test(detail)
    || /欠费/.test(detail)
    || /H3\s*积分|积分余额不足/i.test(detail)
    || /上游错误|upstream[\s_-]+error/i.test(detail)
    || /额度维护中|auto[_\s-]?ban|channel\s+(?:disabled|banned)/i.test(detail)
    || /payment\s+required/i.test(detail)

  // 上游 API key / 鉴权透传（含 DeepSeek 官方 authentication_error / Authentication Fails (invalid dsh token)）。
  const upstreamAuth =
    /authentication_error|permission_error|invalid[_\s-]+api[_\s-]+key|incorrect[_\s-]+api[_\s-]+key/i.test(detail)
    || /api[_\s-]+key.{0,40}(?:invalid|incorrect|revoked|expired|authentication|failed|denied)/i.test(detail)
    || /(?:invalid|incorrect|expired|revoked).{0,20}api[_\s-]+key/i.test(detail)
    || /authentication\s+fails|dsh\s+token|无效的令牌|令牌无效/i.test(detail)
    || (/x-api-key/i.test(detail) && /401|403|unauthorized|invalid|authentication/i.test(detail))
  const upstreamChannelContext = /上游|渠道|\bchannel\b|\bupstream\b/i.test(detail)

  // ① 真用户配额：网关显式计费码优先；或明确「积分不足 + 请充值」且非 H3/渠道预扣语境。
  const hasUserBillingCode = /BILLING_QUOTA_EXCEEDED/i.test(codeAndMessage)
  const hasCommercialQuotaCode = /COMMERCIAL_ACCOUNT_QUOTA_EXCEEDED/i.test(codeAndMessage)
  const hasUserCreditWording = /积分不足/.test(message) && /请充值/.test(message)
    && !/H3\s*积分|积分余额不足/i.test(message)
    && !/预扣费[^,，。\n]{0,12}失败/.test(message)
  // 结构化网关计费码字段（顶层或嵌套 code 为 BILLING_QUOTA_EXCEEDED）优先于通用英文 message（如 'Insufficient quota'）。
  const explicitGatewayQuotaCode = codeParts.some(part =>
    part.toUpperCase() === 'BILLING_QUOTA_EXCEEDED' || part.toUpperCase() === 'COMMERCIAL_ACCOUNT_QUOTA_EXCEEDED')
  const isUserQuota = explicitGatewayQuotaCode || (!upstreamDebt && (hasUserBillingCode || hasCommercialQuotaCode || hasUserCreditWording))

  // ③ 明确登录态 401：网关 JWT 码最高优先；否则需登录态措辞且排除上游 key / 渠道语境。
  const hasGatewayAuthCode = /AUTH_TOKEN_EXPIRED|AUTH_TOKEN_INVALID/i.test(codeAndMessage)
    || codeParts.some(part => part.toUpperCase() === 'UNAUTHORIZED')
    || /"code"\s*:\s*"UNAUTHORIZED"/i.test(message)
  const hasLoginWording = /token\s+(?:expired|invalid|revoked)|expired\s+token|invalid\s+or\s+expired|jwt|logto|authentication\s+required|unauthenticated|missing\s+(?:authorization|token)|not\s+logged\s+in|请先登录|登录已过期|登录失效|未登录|登录状态|令牌(?:已?过期|无效)|凭证(?:已?过期|无效)/i.test(message)
  const isLoginAuth = status === 401 && !upstreamDebt && (
    hasGatewayAuthCode
    || (!upstreamAuth && !upstreamChannelContext && !/api[_\s-]?key/i.test(detail) && hasLoginWording)
  )

  let code: string
  /* 注意：verify-billing-gates 钉住本文件中「code = 'QUOTA'」出现在「code = 'AUTH'」之前（QUOTA 先于 AUTH 判定）。 */
  if (isUserQuota) code = 'QUOTA'
  else if (upstreamDebt || upstreamAuth || status === 402 || status === 403) code = 'SERVER'
  else if (isLoginAuth) code = 'AUTH'
  else if (status === 401) code = 'SERVER'
  else if (status === 429 || type === 'rate_limit_error') code = 'RATE_LIMIT'
  else if (isContextWindowExceededError(detail)) code = 'CONTEXT_WINDOW_EXCEEDED'
  else if (status === 400 || status === 413 || type === 'invalid_request_error') code = 'INVALID_REQUEST'
  else if ((status !== undefined && status >= 500) || ['api_error', 'overloaded_error'].includes(type)) code = 'SERVER'
  else code = status === undefined ? 'SERVER' : `HTTP_${status}`

  // 保证 QUOTA failure 序列化后仍携带网关计费证据（下游 classifyGenerationFailure 遇到裸 status=402
  // 或「余额」措辞时会优先走 upstream_busy，除非报文里有 BILLING_QUOTA_EXCEEDED / 积分不足 等用户积分铁证）；
  // 展示层 displayFailure 对 user_quota 会清空 message 改用 locale 安全文案，不会把原文透给用户。
  const messageAlreadyHasUserProof =
    /BILLING_QUOTA_EXCEEDED|COMMERCIAL_ACCOUNT_QUOTA_EXCEEDED/.test(message)
    || (/积分不足/.test(message) && !/H3\s*积分|积分余额不足/i.test(message))
  const llmMessage = isUserQuota && !messageAlreadyHasUserProof
    ? `${hasCommercialQuotaCode ? 'COMMERCIAL_ACCOUNT_QUOTA_EXCEEDED' : 'BILLING_QUOTA_EXCEEDED'}: ${message}`
    : message

  const retry = headers?.get('retry-after')
  const delay = retry == null ? NaN : /^\d+(?:\.\d+)?$/u.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now()
  const id = headers?.get('request-id') ?? headers?.get('x-request-id') ?? headers?.get('x-deepseek-request-id')
  return new LlmError(llmMessage, code, {
    ...status === undefined ? {} : { status },
    ...id ? { requestId: ProviderRequestId(id) } : {},
    ...Number.isFinite(delay) && delay > 0 ? { providerRetryAfterMs: delay } : {},
  })
}
