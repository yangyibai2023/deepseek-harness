/**
 * O82 transport 补齐回归（Worker F）：
 * ① providerError 兼容网关平铺错误 { error: '...', code: 'BILLING_QUOTA_EXCEEDED' } 与嵌套形状；
 * ② 上游欠费/预扣失败/insufficient_quota/provider_insufficient_credit → SERVER（绝不 QUOTA/AUTH）；
 * ③ 上游 authentication_error / invalid_api_key / Invalid API key / 403 permission_error → SERVER；
 * ④ 明确登录态 401（网关 JWT 码或登录态措辞）→ AUTH；
 * ⑤ 跨层下游 displayFailure / friendly 一致性断言见 mcp-tools 的 replicationO82TransportBridge.test.ts（避免单包 tsconfig 跨层 TS6307）。
 */
import { describe, expect, it } from 'vitest'
import { providerError } from '../src/transport.ts'
import { LlmError } from '@deepseek-ai/dsh-llm'
import { DeepSeekAdapter } from '../src/adapter.ts'
import * as Messages from '@deepseek-ai/dsh-llm-deepseek-api-key'
import { chunks, options, prepareExtensions } from './helpers.ts'


describe('O82 transport.providerError', () => {
  it('平铺网关用户配额 { error: string, code: BILLING_QUOTA_EXCEEDED } → QUOTA，message/status 不丢', () => {
    const err = providerError({
      success: false,
      code: 'BILLING_QUOTA_EXCEEDED',
      error: '积分不足：本次预计需要 1,015 积分，当前可用 12 积分，还差 1,003 积分。请充值后继续。',
    }, 402)
    expect(err.code).toBe('QUOTA')
    expect(err.failure.status).toBe(402)
    expect(err.message).toContain('积分不足')
  })

  it('平铺网关英文配额文案（Insufficient quota + BILLING_QUOTA_EXCEEDED）保留证据使下游判 user_quota', () => {
    const err = providerError({ code: 'BILLING_QUOTA_EXCEEDED', error: 'Insufficient quota' }, 429)
    expect(err.code).toBe('QUOTA')
    expect(err.message).toContain('BILLING_QUOTA_EXCEEDED')
  })

  it('嵌套 { error: { message, type, code } } 兼容不变', () => {
    const err = providerError({ error: { message: 'invalid request payload', type: 'invalid_request_error', code: 'bad_param' } }, 400)
    expect(err.code).toBe('INVALID_REQUEST')
    expect(err.message).toBe('invalid request payload')
    expect(err.failure.status).toBe(400)
  })

  const upstreamDebtCases: Array<{ name: string; raw: unknown; status: number | undefined }> = [
    { name: '预扣费额度失败 (New API 403)', raw: { error: '预扣费额度失败, 用户剩余额度: ¥0.081239, 需要预扣费额度: ¥0.147588' }, status: 403 },
    { name: '预扣费额度失败 嵌套', raw: { error: { message: '预扣费额度失败, 用户剩余额度: ¥0.08' } }, status: 402 },
    { name: 'Insufficient Balance 嵌套 type', raw: { error: { type: 'insufficient_balance_error', message: 'Insufficient Balance' } }, status: 402 },
    { name: 'insufficient_balance code', raw: { error: { code: 'insufficient_balance' } }, status: 400 },
    { name: 'insufficient_quota code 429', raw: { error: { code: 'insufficient_quota', message: 'insufficient_quota' } }, status: 429 },
    { name: 'provider_insufficient_credit', raw: { error: { code: 'provider_insufficient_credit', message: 'Provider credit is insufficient' } }, status: 402 },
    { name: 'H3 积分余额不足', raw: { error: { type: 'insufficient_balance_error', message: 'H3 积分余额不足 (1008)' } }, status: 402 },
    { name: '账户欠费', raw: { error: '403 Forbidden: 账户欠费已停机' }, status: 403 },
    { name: '402 无用户计费码中文余额拒绝', raw: { error: { message: '当前余额不足' } }, status: 402 },
  ]
  for (const c of upstreamDebtCases) {
    it(`上游欠费归 SERVER（非 QUOTA/AUTH）：${c.name}`, () => {
      const err = providerError(c.raw, c.status)
      expect(err.code).toBe('SERVER')
      expect(err.failure.status).toBe(c.status)
      // 经下游 displayFailure 后：不落 QUOTA/ACCOUNT_QUOTA/AUTH，用户可见文本零金钱泄露
    })
  }

  const upstreamAuthCases: Array<{ name: string; raw: unknown; status: number | undefined }> = [
    { name: 'authentication_error type', raw: { error: { type: 'authentication_error', message: 'Invalid API key provided' } }, status: 401 },
    { name: 'Invalid API key message only', raw: { error: { message: 'Invalid API key' } }, status: 401 },
    { name: 'invalid_api_key code', raw: { error: { code: 'invalid_api_key', message: 'invalid_api_key' } }, status: 401 },
    { name: '403 permission_error', raw: { error: { type: 'permission_error', message: 'permission denied' } }, status: 403 },
    { name: '403 上游错误', raw: { error: '上游错误：渠道鉴权失败' }, status: 403 },
    { name: '401 空对象', raw: {}, status: 401 },
    { name: '401 非 JSON（raw undefined）', raw: undefined, status: 401 },
  ]
  for (const c of upstreamAuthCases) {
    it(`上游鉴权透传/裸 401 归 SERVER（非 AUTH）：${c.name}`, () => {
      const err = providerError(c.raw, c.status)
      expect(err.code).toBe('SERVER')
      expect(err.failure.status).toBe(c.status)
    })
  }

  const loginAuthCases: Array<{ name: string; raw: unknown }> = [
    { name: '平铺 AUTH_TOKEN_EXPIRED', raw: { code: 'AUTH_TOKEN_EXPIRED', error: 'Authentication token expired' } },
    { name: '平铺 AUTH_TOKEN_INVALID', raw: { success: false, code: 'AUTH_TOKEN_INVALID', message: 'Invalid or expired Logto token' } },
    { name: '平铺 UNAUTHORIZED Missing header', raw: { code: 'UNAUTHORIZED', error: 'Missing Authorization header' } },
    { name: '嵌套 UNAUTHORIZED', raw: { error: { code: 'UNAUTHORIZED', message: 'Authentication required' } } },
  ]
  for (const c of loginAuthCases) {
    it(`明确登录态 401 归 AUTH：${c.name}`, () => {
      const err = providerError(c.raw, 401)
      expect(err.code).toBe('AUTH')
      expect(err.failure.status).toBe(401)
    })
  }
})

describe('O82 DeepSeekAdapter.stream 端到端归码（不依赖 Cordis boot/Hmr）', () => {

  it('deepseek-official 形态：上游 authentication_error 401 → 抛 SERVER 而非 AUTH（用户不看到登录过期）', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: { type: 'authentication_error', message: 'API key is invalid' } }), {
      status: 401, headers: { 'content-type': 'application/json' },
    })) as typeof fetch
    try {
      const llm = new DeepSeekAdapter({
        options: () => Messages.resolveAdapterOptions({}),
        resolveAuth: () => Promise.resolve({ headers: { 'x-api-key': 'fixture-key' } }),
        resolveUserId: () => 'fixture-user' as never,
        prepareExtensions,
      })
      await expect(chunks(llm.stream(options()))).rejects.toMatchObject({ code: 'SERVER', failure: { code: 'SERVER', status: 401 } })
    } finally { globalThis.fetch = originalFetch }
  })

  it('deepseek-account 形态：上游 401 即便 transport 归 SERVER，onRequestError 仍按 status=401 映射 ACCOUNT_TOKEN_INVALID 并 rejectToken', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: { type: 'authentication_error', message: 'API key is invalid' } }), {
      status: 401, headers: { 'content-type': 'application/json' },
    })) as typeof fetch
    const rejected: string[] = []
    try {
      const llm = new DeepSeekAdapter({
        options: () => Messages.resolveAdapterOptions({}),
        resolveAuth: () => Promise.resolve({
          headers: { 'x-dsh-auth-token': 'fixture-token' },
          onRequestError: async (error: unknown) => {
            if (!(error instanceof LlmError)) return error
            if (error.failure.status !== 401) return error
            const mapped = new LlmError(error.message, 'ACCOUNT_TOKEN_INVALID', { ...error.failure, cause: error })
            rejected.push('fixture-token')
            return mapped
          },
        }),
        resolveUserId: () => 'fixture-user' as never,
        prepareExtensions,
      })
      await expect(chunks(llm.stream(options()))).rejects.toMatchObject({ code: 'ACCOUNT_TOKEN_INVALID', failure: { status: 401 } })
      expect(rejected).toEqual(['fixture-token'])
    } finally { globalThis.fetch = originalFetch }
  })

  it('deepseek-account 形态：403 上游 permission_error/authentication_error 归 SERVER 且不触发 rejectToken（对应 adapter.spec.ts 403 契约）', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: { type: 'authentication_error', message: 'API key is invalid' } }), {
      status: 403, headers: { 'content-type': 'application/json' },
    })) as typeof fetch
    const rejected: string[] = []
    try {
      const llm = new DeepSeekAdapter({
        options: () => Messages.resolveAdapterOptions({}),
        resolveAuth: () => Promise.resolve({
          headers: { 'x-dsh-auth-token': 'fixture-token' },
          onRequestError: async (error: unknown) => {
            if (!(error instanceof LlmError)) return error
            if (error.failure.status !== 401) return error
            rejected.push('fixture-token')
            return new LlmError(error.message, 'ACCOUNT_TOKEN_INVALID', { ...error.failure, cause: error })
          },
        }),
        resolveUserId: () => 'fixture-user' as never,
        prepareExtensions,
      })
      await expect(chunks(llm.stream(options()))).rejects.toMatchObject({ code: 'SERVER', failure: { code: 'SERVER', status: 403 } })
      expect(rejected).toEqual([])
    } finally { globalThis.fetch = originalFetch }
  })

  it('网关 JWT 过期 401（平铺 AUTH_TOKEN_EXPIRED）→ 抛 AUTH，下游 displayFailure 给登录过期', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () => new Response(JSON.stringify({ code: 'AUTH_TOKEN_EXPIRED', error: 'Authentication token expired' }), {
      status: 401, headers: { 'content-type': 'application/json' },
    })) as typeof fetch
    try {
      const llm = new DeepSeekAdapter({
        options: () => Messages.resolveAdapterOptions({}),
        resolveAuth: () => Promise.resolve({ headers: { 'x-api-key': 'fixture-key' } }),
        resolveUserId: () => 'fixture-user' as never,
        prepareExtensions,
      })
      await expect(chunks(llm.stream(options()))).rejects.toMatchObject({ code: 'AUTH', failure: { code: 'AUTH', status: 401 } })
    } finally { globalThis.fetch = originalFetch }
  })
})

