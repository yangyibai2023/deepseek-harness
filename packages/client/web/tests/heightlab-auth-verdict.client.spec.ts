import { describe, expect, it } from 'vitest'
import {
  pushResultFromAuthResponse,
  verdictFromMeBody,
  verdictFromMeError,
  verdictFromMeStatus,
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

  it('C1 /hl/auth 必须 res.ok && data.ok===true 才算成功', () => {
    expect(pushResultFromAuthResponse(true, 200, { ok: true }).ok).toBe(true)
    expect(pushResultFromAuthResponse(false, 503, { ok: false }).ok).toBe(false)
    expect(pushResultFromAuthResponse(true, 200, { ok: false }).ok).toBe(false)
    expect(pushResultFromAuthResponse(true, 200, null).ok).toBe(false)
    expect(pushResultFromAuthResponse(true, 200, { ok: true, restartExpected: true }).restartExpected).toBe(true)
  })
})
