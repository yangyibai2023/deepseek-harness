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
