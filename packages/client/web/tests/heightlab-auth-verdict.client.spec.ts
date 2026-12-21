import { describe, expect, it } from 'vitest'
import {
  AUTH_MSG_INVALID,
  AUTH_MSG_OAUTH_RESTART,
  AUTH_MSG_UNREACHABLE,
  authorizeUrlFromStartResponse,
  classifyLoginError,
  formatLoginDiag,
  hostOAuthResultFromResponse,
  isStaleLoginGeneration,
  outcomeForHostOAuth,
  outcomeForVerdict,
  pushResultFromAuthResponse,
  safeErrorName,
  verdictFromMeBody,
  verdictFromMeError,
  verdictFromMeStatus,
  verdictFromSessionBody,
} from '../src/heightlab-auth-verdict.ts'

/* O626/O629 登录三态判定单测（2026-12-22）：
 * 覆盖 0.6.0 假登录事故（503 被当成功）+ 离线被误清零 + /hl/auth 非 2xx 吞失败。 */
describe('O626/O629 登录三态判定', () => {
  it('A1 503/502/504 → unreachable（绝不判 invalid 清凭据）', () => {
    expect(verdictFromMeStatus(503)).toBe('unreachable')
    expect(verdictFromMeStatus(502)).toBe('unreachable')
    expect(verdictFromMeStatus(504)).toBe('unreachable')
  })

  it('A2 401/403/500 → invalid；200 → null（继续核对 sub）', () => {
    expect(verdictFromMeStatus(401)).toBe('invalid')
    expect(verdictFromMeStatus(403)).toBe('invalid')
    expect(verdictFromMeStatus(500)).toBe('invalid')
    expect(verdictFromMeStatus(200)).toBeNull()
  })

  it('A3 超时/网络异常 → unreachable', () => {
    expect(verdictFromMeError()).toBe('unreachable')
  })

  it('B1 /hl/me 200 且 userId===sub → ok；不一致/缺 sub → invalid', () => {
    expect(verdictFromMeBody('user-1', { userId: 'user-1' })).toBe('ok')
    expect(verdictFromMeBody('user-1', { userId: 'user-2' })).toBe('invalid')
    expect(verdictFromMeBody('user-1', null)).toBe('invalid')
    expect(verdictFromMeBody(null, { userId: 'user-1' })).toBe('invalid')
  })

  it('D1 outcomeForVerdict 四态单一权威：ok+push ok→signed-in', () => {
    expect(outcomeForVerdict('ok', { ok: true, status: 200, restartExpected: false }))
      .toEqual({ state: 'signed-in' })
  })

  it('D2 unreachable 保凭据可重试；push 5xx/0 也是 unreachable', () => {
    expect(outcomeForVerdict('unreachable')).toEqual({
      state: 'unreachable', message: AUTH_MSG_UNREACHABLE,
    })
    expect(outcomeForVerdict('ok', { ok: false, status: 503, restartExpected: false }))
      .toEqual({ state: 'unreachable', message: AUTH_MSG_UNREACHABLE })
    expect(outcomeForVerdict('ok', { ok: false, status: 0, restartExpected: false }))
      .toEqual({ state: 'unreachable', message: AUTH_MSG_UNREACHABLE })
  })

  it('D3 invalid 与 push 401/403/400 → signed-out（清凭据重登）', () => {
    expect(outcomeForVerdict('invalid')).toEqual({ state: 'signed-out', message: AUTH_MSG_INVALID })
    for (const status of [400, 401, 403]) {
      expect(outcomeForVerdict('ok', { ok: false, status, restartExpected: false }))
        .toEqual({ state: 'signed-out', message: AUTH_MSG_INVALID })
    }
  })

  it('D4 只有 verdict=ok 且无 push 结果（不应发生）默认拒绝假登录语义外的路径', () => {
    expect(outcomeForVerdict('ok')).toEqual({ state: 'signed-in' })
  })

  it('C1 /hl/auth 必须 res.ok && data.ok===true 才算成功', () => {
    expect(pushResultFromAuthResponse(true, 200, { ok: true }).ok).toBe(true)
    expect(pushResultFromAuthResponse(false, 503, { ok: false }).ok).toBe(false)
    expect(pushResultFromAuthResponse(true, 200, { ok: false }).ok).toBe(false)
    expect(pushResultFromAuthResponse(true, 200, null).ok).toBe(false)
    expect(pushResultFromAuthResponse(true, 200, { ok: true, restartExpected: true }).restartExpected).toBe(true)
  })

  it('E1 诊断分类：状态码矩阵（网络/5xx 可重试，400/401/403 不可重试）', () => {
    expect(classifyLoginError({ stage: 'me', status: 503 })).toMatchObject({ code: 'NETWORK_UNREACHABLE', retryable: true })
    expect(classifyLoginError({ stage: 'me', status: 0 })).toMatchObject({ code: 'NETWORK_UNREACHABLE', retryable: true })
    expect(classifyLoginError({ stage: 'me', status: 401 })).toMatchObject({ code: 'AUTH_DENIED', retryable: false })
    expect(classifyLoginError({ stage: 'auth', status: 400, ok: false })).toMatchObject({ code: 'AUTH_INVALID', retryable: false })
    expect(classifyLoginError({ stage: 'auth', status: 403, ok: false })).toMatchObject({ code: 'AUTH_DENIED', retryable: false })
    expect(classifyLoginError({ stage: 'auth', status: 200, ok: false })).toMatchObject({ code: 'HOST_ERROR', retryable: true })
    expect(classifyLoginError({ stage: 'auth', status: 200, ok: true })).toMatchObject({ code: 'OK', retryable: false })
  })

  it('E2 诊断分类：verdict/exchange/gate 语义', () => {
    expect(classifyLoginError({ stage: 'me', verdict: 'unreachable' })).toMatchObject({ code: 'NETWORK_UNREACHABLE', retryable: true })
    expect(classifyLoginError({ stage: 'me', verdict: 'invalid' })).toMatchObject({ code: 'AUTH_INVALID', retryable: false })
    expect(classifyLoginError({ stage: 'exchange', ok: false })).toMatchObject({ code: 'OAUTH_EXCHANGE_FAILED', retryable: true })
    expect(classifyLoginError({ stage: 'gate', ok: false })).toMatchObject({ code: 'UNEXPECTED', retryable: true })
  })

  it('E3 日志白名单：formatLoginDiag 仅枚举/数字；safeErrorName 不吐 message', () => {
    const line = formatLoginDiag(classifyLoginError({ stage: 'gate', ok: false }))
    expect(line).toBe('[hl/auth] diag stage=gate code=UNEXPECTED status=0 retryable=1')
    expect(line).not.toContain('token')
    expect(safeErrorName(new Error('secret-token-123 at https://x?code=abc'))).toBe('Error')
    expect(safeErrorName(new TypeError('x'))).toBe('TypeError')
    expect(safeErrorName({ name: 'Evil', message: 'x' })).toBe('UnknownError')
    expect(safeErrorName('raw string secret')).toBe('UnknownError')
  })

  it('E4 会话代数：陈旧响应可判别（二期 lease/generation 地基）', () => {
    expect(isStaleLoginGeneration(null, 1)).toBe(false)
    expect(isStaleLoginGeneration(2, 2)).toBe(false)
    expect(isStaleLoginGeneration(3, 2)).toBe(true)
    expect(isStaleLoginGeneration(2, Number.NaN)).toBe(false)
  })

  it('F1 宿主会话权威：/hl/me 无 token 响应判定', () => {
    expect(verdictFromSessionBody({ ok: true, userId: 'u1' })).toBe('ok')
    expect(verdictFromSessionBody({ ok: true, userId: '' })).toBe('invalid')
    expect(verdictFromSessionBody({ ok: false, userId: 'u1' })).toBe('invalid')
    expect(verdictFromSessionBody(null)).toBe('invalid')
  })

  it('F2 宿主 OAuth start：仅 https URL 可用', () => {
    expect(authorizeUrlFromStartResponse(true, { ok: true, url: 'https://auth.heightlabai.com/oidc/auth?x=1' }))
      .toBe('https://auth.heightlabai.com/oidc/auth?x=1')
    expect(authorizeUrlFromStartResponse(true, { ok: true, url: 'http://evil.example/x' })).toBeNull()
    expect(authorizeUrlFromStartResponse(false, { ok: true, url: 'https://a/b' })).toBeNull()
    expect(authorizeUrlFromStartResponse(true, { ok: false, url: 'https://a/b' })).toBeNull()
    expect(authorizeUrlFromStartResponse(true, null)).toBeNull()
  })

  it('F3 宿主 OAuth callback 结果 → 四态', () => {
    expect(hostOAuthResultFromResponse(true, 200, { ok: true, authOwner: 'host' })).toMatchObject({ ok: true, status: 200 })
    expect(outcomeForHostOAuth({ ok: true, status: 200, error: '', retryable: false })).toEqual({ state: 'signed-in' })
    expect(outcomeForHostOAuth({ ok: false, status: 503, error: 'LOGIN_UNREACHABLE', retryable: true }))
      .toEqual({ state: 'unreachable', message: AUTH_MSG_UNREACHABLE })
    expect(outcomeForHostOAuth({ ok: false, status: 401, error: 'LOGIN_INVALID', retryable: false }))
      .toEqual({ state: 'signed-out', message: AUTH_MSG_INVALID })
    expect(outcomeForHostOAuth({ ok: false, status: 409, error: 'OAUTH_STATE_LOST', retryable: false }))
      .toEqual({ state: 'signed-out', message: AUTH_MSG_OAUTH_RESTART })
    expect(outcomeForHostOAuth({ ok: false, status: 0, error: 'LOGIN_UNREACHABLE', retryable: true }))
      .toEqual({ state: 'unreachable', message: AUTH_MSG_UNREACHABLE })
  })
})
