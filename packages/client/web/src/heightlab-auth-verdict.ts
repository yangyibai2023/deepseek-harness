/**
 * 1222 O626/O629：登录判定单一权威（纯函数，便于单测/门禁）。
 *
 * 三态语义：
 *   ok          = 凭据有效且 /hl/me 回显 userId 与 JWT sub 一致
 *   invalid     = 宿主明确判无效（401/403 或 userId 不匹配）
 *   unreachable = 登录服务不可达 / 超时（保留本地凭据，留在登录页可重试，绝不清登录态）
 */
export type HostTokenVerdict = 'ok' | 'invalid' | 'unreachable'

/** /hl/me 的 HTTP 状态 → 明确判定；返回 null 表示 2xx，还需继续核对 userId。 */
export function verdictFromMeStatus(status: number): HostTokenVerdict | null {
  if (status === 502 || status === 503 || status === 504) return 'unreachable'
  if (status < 200 || status >= 300) return 'invalid'
  return null
}

/** /hl/me 200 时：只有回显 userId 与 JWT sub 完全一致才 ok（防假 token 放行）。 */
export function verdictFromMeBody(expectedSub: string | null, body: { userId?: unknown } | null): HostTokenVerdict {
  if (expectedSub === null) return 'invalid'
  return body?.userId === expectedSub ? 'ok' : 'invalid'
}

/** 网络错误 / 8s 超时 → unreachable（不是 invalid，绝不清本地凭据）。 */
export function verdictFromMeError(): HostTokenVerdict {
  return 'unreachable'
}

/** 推送到宿主的结果（/hl/auth）。ok 要求 res.ok 且 data.ok===true；失败不得置 signed-in。 */
export interface PushTokenToHostResult {
  ok: boolean
  status: number
  restartExpected: boolean
}

export function pushResultFromAuthResponse(
  resOk: boolean,
  status: number,
  data: { ok?: unknown; restartExpected?: unknown } | null,
): PushTokenToHostResult {
  return {
    ok: resOk && data?.ok === true,
    status,
    restartExpected: data?.restartExpected === true,
  }
}

/* ⭐O629（1222）：登录门状态单一权威（四态）——
 *   checking → signed-in | signed-out | unreachable
 * 由 verdict（/hl/me 校验）+ 可选 push 结果（/hl/auth）派生，UI/AppRoot 只消费它。 */
export type AuthGateState = 'checking' | 'signed-in' | 'signed-out' | 'unreachable'

export const AUTH_MSG_UNREACHABLE = '无法连接登录服务，请检查网络后重试。您的登录状态未失效。'
export const AUTH_MSG_INVALID = '登录凭据无效或已过期，请重新登录。'

export interface AuthGateOutcome {
  state: Exclude<AuthGateState, 'checking'>
  message?: string
}

/**
 * 把 (verdict, push) 归一成登录门状态：
 *   verdict=unreachable / ok+push 网络失败(0/5xx) → unreachable（保凭据可重试）
 *   verdict=invalid / ok+push 400/401/403        → signed-out（清凭据重登）
 *   verdict=ok + push ok                          → signed-in
 */
export function outcomeForVerdict(verdict: HostTokenVerdict, push?: PushTokenToHostResult): AuthGateOutcome {
  if (verdict === 'unreachable') return { state: 'unreachable', message: AUTH_MSG_UNREACHABLE }
  if (verdict === 'invalid') return { state: 'signed-out', message: AUTH_MSG_INVALID }
  if (push !== undefined) {
    if (push.ok) return { state: 'signed-in' }
    if (push.status === 400 || push.status === 401 || push.status === 403) {
      return { state: 'signed-out', message: AUTH_MSG_INVALID }
    }
    return { state: 'unreachable', message: AUTH_MSG_UNREACHABLE }
  }
  return { state: 'signed-in' }
}

/* ⭐O629（1222）：登录错误诊断分类 + 日志白名单（对照 MiniMax Code 日志白名单诊断）。
 * 事故面：登录相关 console 日志此前直接打印 error 对象 / data.error（可能带 token、
 * URL、邮箱、堆栈），既泄敏又难定位。现在只允许记录枚举字段：
 *   stage（阶段）/ code（分类）/ status（HTTP 状态，0=网络失败）/ retryable。
 * 分类是纯函数，单测与 verify-login-fault-matrix.mjs 共用同一权威。 */
export type LoginStage = 'me' | 'auth' | 'exchange' | 'gate'

export type LoginErrorCode =
  | 'OK'
  | 'NETWORK_UNREACHABLE'
  | 'AUTH_INVALID'
  | 'AUTH_DENIED'
  | 'HOST_ERROR'
  | 'OAUTH_EXCHANGE_FAILED'
  | 'UNEXPECTED'

export interface LoginDiagInput {
  stage: LoginStage
  status?: number
  verdict?: HostTokenVerdict
  ok?: boolean
}

export interface LoginDiagnostic {
  stage: LoginStage
  code: LoginErrorCode
  status: number
  retryable: boolean
}

export function classifyLoginError(input: LoginDiagInput): LoginDiagnostic {
  const stage = input.stage
  const status = typeof input.status === 'number' && Number.isFinite(input.status) ? input.status : 0
  const finish = (code: LoginErrorCode, retryable: boolean): LoginDiagnostic => ({ stage, code, status, retryable })
  if (input.ok === true) return finish('OK', false)
  if (input.verdict === 'unreachable') return finish('NETWORK_UNREACHABLE', true)
  if (input.verdict === 'invalid') return finish('AUTH_INVALID', false)
  if (stage === 'exchange') return finish('OAUTH_EXCHANGE_FAILED', true)
  if (stage === 'gate') return finish('UNEXPECTED', true)
  if (status === 0) return finish('NETWORK_UNREACHABLE', true)
  if (status === 400) return finish('AUTH_INVALID', false)
  if (status === 401 || status === 403) return finish('AUTH_DENIED', false)
  if (status === 502 || status === 503 || status === 504) return finish('NETWORK_UNREACHABLE', true)
  return finish('HOST_ERROR', true)
}

/** 日志白名单：只输出枚举/数字字段，永不拼接 error.message / token / URL / code。 */
export function formatLoginDiag(d: LoginDiagnostic): string {
  return `[hl/auth] diag stage=${d.stage} code=${d.code} status=${d.status} retryable=${d.retryable ? '1' : '0'}`
}

const SAFE_ERROR_NAMES = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'AbortError', 'TimeoutError', 'NetworkError', 'DOMException'])

/** 错误对象只允许输出白名单 name，禁止 message/stack（可能含 token/URL/路径）。 */
/** 宿主会话代数（二期 lease/generation 地基）：incoming 小于已见代数 = 陈旧响应。 */
export function isStaleLoginGeneration(seen: number | null, incoming: number): boolean {
  if (seen === null || !Number.isFinite(incoming)) return false
  return incoming < seen
}


/* ⭐O629 二期（1222）：宿主独占 OAuth 会话——renderer 不接触 token 的会话判定纯函数。 */
export const AUTH_MSG_OAUTH_RESTART = '登录会话已失效，请重新点击登录。'

/** /hl/me（宿主会话权威）200 响应：ok===true 且带 userId 才算已登录。 */
export function verdictFromSessionBody(body: { ok?: unknown; userId?: unknown } | null): HostTokenVerdict {
  return body?.ok === true && typeof body?.userId === 'string' && body.userId !== '' ? 'ok' : 'invalid'
}

export interface HostOAuthResult {
  ok: boolean
  status: number
  error: string
  retryable: boolean
}

/** /hl/auth/start 响应 → 授权 URL（仅 https；不可用返回 null）。 */
export function authorizeUrlFromStartResponse(
  resOk: boolean,
  data: { ok?: unknown; url?: unknown } | null,
): string | null {
  if (!resOk || data?.ok !== true || typeof data.url !== 'string') return null
  return data.url.startsWith('https://') ? data.url : null
}

/** /hl/auth/callback 响应 → 归一结果（宿主响应永不含 token）。 */
export function hostOAuthResultFromResponse(
  resOk: boolean,
  status: number,
  data: { ok?: unknown; error?: unknown; retryable?: unknown; authOwner?: unknown } | null,
): HostOAuthResult {
  return {
    ok: resOk && data?.ok === true,
    status,
    error: typeof data?.error === 'string' ? data.error : '',
    retryable: data?.retryable === true,
  }
}

/** 宿主 OAuth 回调结果 → 登录门四态 outcome。 */
export function outcomeForHostOAuth(result: HostOAuthResult): AuthGateOutcome {
  if (result.ok) return { state: 'signed-in' }
  if (result.error === 'OAUTH_STATE_LOST' || result.error === 'OAUTH_STATE_INVALID' || result.error === 'OAUTH_CODE_MISSING') {
    return { state: 'signed-out', message: AUTH_MSG_OAUTH_RESTART }
  }
  if (result.status === 400 || result.status === 401 || result.status === 403) {
    return { state: 'signed-out', message: AUTH_MSG_INVALID }
  }
  return { state: 'unreachable', message: AUTH_MSG_UNREACHABLE }
}

export function safeErrorName(error: unknown): string {
  if (error instanceof Error && SAFE_ERROR_NAMES.has(error.name)) return error.name
  if (typeof error === 'object' && error !== null) {
    const name = (error as { name?: unknown }).name
    if (typeof name === 'string' && SAFE_ERROR_NAMES.has(name)) return name
  }
  return 'UnknownError'
}
