/**
 * O82 专属回归矩阵：余额/配额/上游欠费/登录失效/网络错误严格分家。
 *
 * 运行（vendor/deepseek-harness 根目录）：
 *   pnpm exec vitest run packages/client/ui-chat/tests/eventProjectionBillingO82.client.spec.ts
 */
import { describe, expect, it } from 'vitest'
import {
  NETWORK_SAFE_MESSAGE, UNKNOWN_SAFE_MESSAGE, UPSTREAM_BUSY_SAFE_MESSAGE, USER_QUOTA_SAFE_MESSAGE,
  classifyGenerationFailure, displayFailure,
} from '../src/client/conversation-nodes/event-projection.ts'
import { heightlabFriendlyErrorCode, heightlabFriendlyErrorText } from '../src/client/chat/heightlab-friendly.ts'
import { resolveTurnVerdict } from '../src/client/chat/turn-verdict.ts'
import { zh } from '../src/client/locale.ts'

function t(key: string): string {
  return (zh as Record<string, string>)[key] ?? key
}

/** 与 MessageItem.tsx failureMessage 完全同构的映射（不挂 React，纯算最终可见字符串）。 */
function failureMessageText(message: string, code: string | undefined): string {
  if (code === 'ACCOUNT_SIGNED_OUT') return t('message.failure.accountSignedOut')
  if (code === 'ACCOUNT_SIGN_IN_REQUIRED') return t('message.failure.accountSignInRequired')
  if (code === 'QUOTA' || code === 'ACCOUNT_QUOTA') return t('message.failure.quota')
  if (code === 'MODEL_UNAVAILABLE') return t('message.failure.modelUnavailable')
  if (code === 'AUTH') return t('message.failure.auth')
  const byCode = heightlabFriendlyErrorCode(code)
  if (byCode !== null) return byCode
  return message
}

/** 复算 TurnErrorItem 渲染给用户的全部文本（标题 + 正文）与恢复动作。 */
function visibleBubble(failure: unknown) {
  const d = displayFailure(failure)
  const verdict = resolveTurnVerdict({ code: d.code, message: d.message })
  const title = t(verdict.titleKey)
  const body = heightlabFriendlyErrorText(failureMessageText(d.message, d.code))
  return { d, verdict, title, body, allText: title + '\n' + body }
}

const SECRET_RULE_RE = /欠费|余额|费用|充值/
const MISLEAD_AUTH_RE = /登录已过期|模型服务连接异常/

describe('O82 classifyGenerationFailure 纯函数分类矩阵', () => {
  describe('① 网关自身拒绝当前用户积分扣费 → user_quota', () => {
    // 真实证据 1：mediaCreditPrecheck.ts assertMediaCredits 文案 + videoGeneration.ts 402 + code BILLING_QUOTA_EXCEEDED
    const precheckBody = {
      success: false,
      code: 'BILLING_QUOTA_EXCEEDED',
      error: '积分不足：本次预计需要 1,015 积分，当前可用 12 积分，还差 1,003 积分。请充值后继续。',
    }
    // 转成 transport LlmFailure 常见形态（body 被拼进 message / 平铺 code）
    const cases: Array<{ name: string; input: unknown; status?: number }> = [
      { name: '网关 AppError 原始 JSON 对象（error 字符串 + code 字段）', input: precheckBody, status: 402 },
      { name: 'transport 形态：code 为 HTTP_402 但 message 带积分不足文案', input: { code: 'HTTP_402', status: 402, message: '积分不足：本次预计需要 1,800 积分，当前可用 20 积分，还差 1,780 积分。请充值后继续。' } },
      { name: '网关 BILLING_QUOTA_EXCEEDED 英文文案形态（tools.ts/fastChat.ts/intent.ts）', input: { status: 402, code: 'BILLING_QUOTA_EXCEEDED', message: '当前余额不足，请充值后继续使用' } },
      { name: 'catalog 默认 429 + BILLING_QUOTA_EXCEEDED（contentTools/capabilities AppError）', input: { status: 429, code: 'BILLING_QUOTA_EXCEEDED', message: 'Usage quota exceeded' } },
      { name: 'message 内嵌网关 JSON 字符串（code 被 transport 丢掉时仍能凭 BILLING_QUOTA_EXCEEDED 识别）', input: { code: 'AUTH', status: 403, message: 'gateway rejected: {"error":"Insufficient quota","code":"BILLING_QUOTA_EXCEEDED"}' } },
      { name: '非上游语境的 insufficient_user_quota 字段', input: { code: 'insufficient_user_quota', status: 402, message: 'insufficient_user_quota' } },
      { name: '非上游语境的用户额度不足', input: { status: 402, message: '用户额度不足，请充值' } },
    ]
    for (const c of cases) {
      it(c.name, () => {
        const r = classifyGenerationFailure(c.input, c.status)
        expect(r.category).toBe('user_quota')
        expect(r.userMessage).toBe(USER_QUOTA_SAFE_MESSAGE)
        expect(r.userMessage).toMatch(/积分不足/)
        expect(r.userMessage).toMatch(/充值/)
        expect(r.userMessage).not.toMatch(MISLEAD_AUTH_RE)
        expect(r.userMessage).not.toMatch(/欠费|余额|费用/)

        const b = visibleBubble(c.input)
        expect(b.d.code).toBe('QUOTA')
        expect(b.verdict.recovery).toBe('recharge')
        expect(b.allText).toContain('积分不足')
        expect(b.allText).toContain('充值')
        expect(b.allText).not.toMatch(MISLEAD_AUTH_RE)
      })
    }
  })

  describe('② 上游欠费/渠道预扣/上游鉴权透传 → upstream_busy（零泄露 + 零误导充值 + 零登录过期）', () => {
    const cases: Array<{ name: string; input: unknown }> = [
      { name: '裸「预扣费额度失败」', input: { message: '预扣费额度失败' } },
      { name: 'New API 403 relay 预扣费额度失败（带剩余额度数字与¥）', input: { code: 'AUTH', status: 403, message: '403 relay error: 预扣费额度失败, 用户剩余额度: ¥0.081239, 需要预扣费额度: ¥0.147588' } },
      { name: 'transport 已误标 QUOTA 的预扣费失败（必须在本层纠正为 upstream_busy）', input: { code: 'QUOTA', status: 403, message: '预扣费额度失败, 用户剩余额度: ¥0.08' } },
      { name: 'insufficient_balance_error 平铺（秘塔 H3）', input: { type: 'insufficient_balance_error', code: 'insufficient_balance_error', message: 'H3 积分余额不足 (1008)', http_code: '402' } },
      { name: 'insufficient_balance_error 包裹嵌套 error 对象', input: { status: 402, error: { type: 'insufficient_balance_error', message: 'H3 积分余额不足 (1008)' } } },
      { name: '「上游错误」原文', input: { code: 'HTTP_502', status: 502, message: '上游错误' } },
      { name: '「upstream error」原文', input: { code: 'SERVER', message: 'upstream error: relay unavailable' } },
      { name: '402 上游渠道额度失败（无网关 BILLING_QUOTA_EXCEEDED）', input: { status: 402, code: 'QUOTA', message: '402 上游渠道额度失败，请稍后重试' } },
      { name: '402 Payment Required 纯英文（无用户计费码）', input: { status: 402, code: 'HTTP_402', message: 'Payment Required' } },
      { name: 'SERVER + Insufficient Balance（O240 既有钉死样本）', input: { code: 'SERVER', message: 'Insufficient Balance' } },
      { name: '夹带英文 Insufficient Balance 的完整上游响应体字符串', input: { code: 'HTTP_402', status: 402, message: 'Provider returned 402: {"error":{"message":"Insufficient Balance","type":"insufficient_balance_error"}} (request_id: de2c8dae)' } },
      { name: '裸 Insufficient Balance（无 status）', input: { code: 'UNKNOWN', message: 'Error: Insufficient Balance (request_id: abc)' } },
      { name: '裸 insufficient_quota 上游错误码', input: { code: 'insufficient_quota', message: 'insufficient_quota' } },
      { name: 'pre_consume_token_quota_failed 令牌预扣码', input: { code: 'pre_consume_token_quota_failed', message: 'pre_consume_token_quota_failed' } },
      { name: 'provider_insufficient_credit / PROVIDER_INSUFFICIENT_CREDIT', input: { status: 402, code: 'PROVIDER_INSUFFICIENT_CREDIT', message: 'Provider credit is insufficient' } },
      { name: '上游渠道额度维护 / 渠道被禁用 auto_ban', input: { status: 403, message: 'channel disabled: insufficient_user_quota' } },
      { name: '上游 authentication_error 透传（带 401 也不是用户登录过期）', input: { code: 'AUTH', status: 401, type: 'authentication_error', message: 'authentication_error: Invalid API key provided' } },
      { name: '上游渠道 401 invalid_api_key', input: { code: 'AUTH', status: 401, message: '401 Unauthorized: invalid_api_key' } },
      { name: '上游 403 permission_error（无用户配额码 → 不判 auth_expired）', input: { code: 'AUTH', status: 403, message: 'permission_error: request blocked by upstream' } },
      { name: '403 欠费（欠费字样优先于 AUTH/403）', input: { code: 'AUTH', status: 403, message: '403 Forbidden: 账户欠费已停机' } },
    ]
    for (const c of cases) {
      it(c.name, () => {
        const r = classifyGenerationFailure(c.input)
        expect(r.category).toBe('upstream_busy')
        expect(r.userMessage).toBe(UPSTREAM_BUSY_SAFE_MESSAGE)
        expect(r.userMessage).not.toMatch(SECRET_RULE_RE)
        expect(r.userMessage).not.toMatch(MISLEAD_AUTH_RE)
        expect(r.userMessage).not.toContain('上游错误')

        const b = visibleBubble(c.input)
        // 最终用户可见气泡文案（标题+正文+按钮语义）零欠费/余额/费用/充值泄露
        expect(b.allText).not.toMatch(SECRET_RULE_RE)
        expect(b.allText).not.toMatch(MISLEAD_AUTH_RE)
        expect(b.allText).not.toContain('上游错误')
        // 不进 QUOTA（不出充值按钮、不触发 QUOTA 横幅），也不进 AUTH
        expect(b.d.code).not.toBe('QUOTA')
        expect(b.d.code).not.toBe('ACCOUNT_QUOTA')
        expect(b.d.code).not.toBe('AUTH')
        expect(b.verdict.kind).not.toBe('quota')
        expect(b.verdict.kind).not.toBe('auth')
        expect(b.verdict.recovery).not.toBe('recharge')
        expect(b.verdict.recovery).not.toBe('sign-in')
        expect(b.verdict.showBanner).toBe(false)
      })
    }
  })

  describe('③ 真 401 网关 JWT 失效 → auth_expired；网络 → network；未知 → unknown', () => {
    const authCases: Array<{ name: string; input: unknown }> = [
      { name: '网关 logto-auth.ts 真实 JWT 失效：401 + AUTH_TOKEN_INVALID + Invalid or expired Logto token', input: { status: 401, code: 'AUTH_TOKEN_INVALID', message: 'Invalid or expired Logto token' } },
      { name: '网关 JWT 过期：401 + AUTH_TOKEN_EXPIRED', input: { status: 401, code: 'AUTH_TOKEN_EXPIRED', message: 'Authentication token expired' } },
      { name: '网关 logtoAuthMiddleware 无头：401 + UNAUTHORIZED + Missing Authorization header', input: { status: 401, code: 'UNAUTHORIZED', message: 'Missing Authorization header' } },
      { name: '网关 index.ts 未登录：401 + UNAUTHORIZED + Authentication required', input: { status: 401, code: 'UNAUTHORIZED', message: 'Authentication required' } },
      { name: 'harness 已归一化 AUTH（status=401，message 为 token expired）', input: { code: 'AUTH', status: 401, message: 'token expired' } },
      { name: '既有契约：裸 code AUTH 无 status（保持 AUTH 清空原文）', input: { code: 'AUTH', message: 'secret' } },
    ]
    for (const c of authCases) {
      it('auth_expired: ' + c.name, () => {
        const r = classifyGenerationFailure(c.input)
        expect(r.category).toBe('auth_expired')
        const d = displayFailure(c.input)
        expect(d).toEqual({ code: 'AUTH', message: '' })
      })
    }

    const networkCases: Array<{ name: string; input: unknown }> = [
      { name: 'ECONNREFUSED', input: { code: 'TRANSPORT', message: 'connect ECONNREFUSED 127.0.0.1:8080' } },
      { name: 'TypeError fetch failed + cause ETIMEDOUT', input: { code: 'TRANSPORT', message: 'TypeError: fetch failed', cause: { message: 'ETIMEDOUT' } } },
      { name: 'request timeout 普通网络超时', input: { code: 'TIMEOUT', message: 'request timed out after 30000ms' } },
      { name: '中文网络连接异常', input: { message: '网络连接异常，请检查网络' } },
    ]
    for (const c of networkCases) {
      it('network: ' + c.name, () => {
        const r = classifyGenerationFailure(c.input)
        expect(r.category).toBe('network')
        expect(r.userMessage).toBe(NETWORK_SAFE_MESSAGE)
        const b = visibleBubble(c.input)
        expect(b.allText).toContain('网络')
        expect(b.allText).not.toMatch(MISLEAD_AUTH_RE)
        expect(b.allText).not.toMatch(SECRET_RULE_RE)
      })
    }

    const unknownCases: Array<{ name: string; input: unknown }> = [
      { name: '401 但无 token/登录证据且非 harness AUTH（不猜登录过期）', input: { status: 401, code: 'HTTP_401', message: 'Unauthorized' } },
      { name: '未归一化未知业务错误', input: { code: 'SOMETHING_WEIRD', status: 500, message: 'mystery failure xyz' } },
      { name: '无码普通错误', input: { message: 'something broke' } },
      { name: 'code AUTH 但 status 500 冲突（unknown 也不得透传 AUTH）', input: { code: 'AUTH', status: 500, message: 'weird internal state' } },
    ]
    for (const c of unknownCases) {
      it('unknown: ' + c.name, () => {
        const r = classifyGenerationFailure(c.input)
        expect(r.category).toBe('unknown')
        expect(r.userMessage).toBe(UNKNOWN_SAFE_MESSAGE)
        const b = visibleBubble(c.input)
        expect(b.d.code).not.toBe('AUTH')
        expect(b.allText).not.toMatch(MISLEAD_AUTH_RE)
      })
    }
  })

  it('既有契约回归（与 conversation.client.spec.ts 同口径）', () => {
    expect(displayFailure({ code: 'AUTH', message: 'secret' })).toEqual({ code: 'AUTH', message: '' })
    expect(displayFailure({ code: 'SERVER', message: 'Insufficient Balance' })).toEqual({ code: 'SERVER', message: '' })
    expect(displayFailure({ code: 'HTTP_404', message: 'raw' })).toEqual({ code: 'HTTP_404', message: 'raw' })
    expect(displayFailure({ code: 'TRANSPORT', message: 'offline' })).toEqual({ code: 'TRANSPORT', message: 'offline' })
    expect(displayFailure({ code: 'UNKNOWN' })).toEqual({ code: 'UNKNOWN', message: '{"code":"UNKNOWN"}' })
    expect(displayFailure(null)).toEqual({ message: 'null' })
    expect(displayFailure({ code: 'RATE_LIMIT', message: '429 rate limit' })).toEqual({ code: 'RATE_LIMIT', message: '' })
    expect(displayFailure({ code: 'ACCOUNT_SIGNED_OUT', message: 'Stopped because you signed out of HeightLab.' })).toEqual({ code: 'ACCOUNT_SIGNED_OUT', message: 'Stopped because you signed out of HeightLab.' })
  })
})
