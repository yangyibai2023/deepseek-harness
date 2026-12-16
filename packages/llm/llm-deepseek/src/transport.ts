/** Normalize HTTP and in-band Messages errors into provider-neutral failures. */

import { isContextWindowExceededError, isQuotaExceededError, LlmError, ProviderRequestId } from '@deepseek-ai/dsh-llm'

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

/** Classify a provider error without trusting arbitrary response fields.
 * @param raw - decoded response or in-band error event.
 * @param status - HTTP status when the error preceded streaming.
 * @param headers - response headers for retry delay and request identity.
 * @returns a stable error consumed by LlmRuntime and llm-retry.
 */
export function providerError(raw: unknown, status: number | undefined, headers?: Headers): LlmError {
  const envelope = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {}
  const error = typeof envelope.error === 'object' && envelope.error !== null ? envelope.error as Record<string, unknown> : {}
  const message = typeof error.message === 'string' ? error.message : `DeepSeek Messages request failed (${status ?? 'stream error'})`
  const type = typeof error.type === 'string' ? error.type : ''
  const detail = `${type} ${typeof error.code === 'string' ? error.code : ''} ${message}`
  let code: string
  /* HeightLab（2026-11-15，O52 根治）：**余额/额度拒绝必须先于 401/403 判定**。
   *
   * 实测事故：Windows 用户看到「模型服务连接异常…登录已过期，请重新登录」，
   * 反复重登/重启无效。真因是 New API 对余额不足返回
   *   `403 relay error: 预扣费额度失败, 用户剩余额度: ¥0.081239, 需要预扣费额度: ¥0.147588`
   * 而这里把 `status === 403` 一律判成 AUTH → 前端映射成「登录已过期」。
   * 用户被告知去重登，实际要做的是充值——方向完全相反。
   *
   * 为什么顺序要倒过来：403 语义上是「你无权做这件事」，既可能是身份问题，
   * 也可能是「钱不够」。可靠区分只能看报文（`isQuotaExceededError` 已覆盖
   * 中文「余额/额度不足」与英文 insufficient quota/balance/credits）。
   * 报文命中即 QUOTA；报文没线索才退回 AUTH（这是原先的本意）。
   * 401 同理先看报文——网关偶尔用 401 报余额。 */
  /* ⭐⭐O240（1216 用户问「永远不要说上游没有钱，这个没说吧？」）：**402 双形态必须区分**。
   * 同样是 402，有两种完全不同的主体：
   *   ① **用户自己的余额不足** —— New API 预扣费闸门拒绝，报文是中文：
   *      `预扣费额度失败, 用户剩余额度: ¥x, 需要预扣费额度: ¥y`（用户能解决 → QUOTA + 充值入口）。
   *   ② **上游渠道（平台自己的 DeepSeek 账户）欠费** —— DeepSeek 官方原样 402：
   *      `Insufficient Balance`（纯英文，带 request_id）。New API 原样转发给用户。
   *      ⇒ 这时告诉用户「余额不足请充值」是**方向性误导**（充了也解决不了平台侧欠费），
   *        且 1129 待办 B 已实锤发生过（`Insufficient Balance … status=402`，平台余额充足）。
   * 判据：402 且报文**不含中文** = 上游原文 → 归 SERVER（稍后重试，零金钱字样）；
   *       402 含中文（网关预扣费）或其它 quota 特征 → QUOTA（用户侧，可充值）。
   * ⛔ 上游欠费的任何字样（余额/欠费/费用）永不进用户视野——用户铁律 2026-12-06。 */
  if (status === 402 && !/[\u4e00-\u9fff]/.test(detail)) code = 'SERVER'
  else if (isQuotaExceededError(detail) || status === 402) code = 'QUOTA'
  else if (status === 401 || status === 403 || ['authentication_error', 'permission_error'].includes(type)) code = 'AUTH'
  else if (status === 429 || type === 'rate_limit_error') code = 'RATE_LIMIT'
  else if (isContextWindowExceededError(detail)) code = 'CONTEXT_WINDOW_EXCEEDED'
  else if (status === 400 || status === 413 || type === 'invalid_request_error') code = 'INVALID_REQUEST'
  else if ((status !== undefined && status >= 500) || ['api_error', 'overloaded_error'].includes(type)) code = 'SERVER'
  else code = status === undefined ? 'SERVER' : `HTTP_${status}`
  const retry = headers?.get('retry-after')
  const delay = retry == null ? NaN : /^\d+(?:\.\d+)?$/u.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now()
  const id = headers?.get('request-id') ?? headers?.get('x-request-id') ?? headers?.get('x-deepseek-request-id')
  return new LlmError(message, code, {
    ...status === undefined ? {} : { status },
    ...id ? { requestId: ProviderRequestId(id) } : {},
    ...Number.isFinite(delay) && delay > 0 ? { providerRetryAfterMs: delay } : {},
  })
}
