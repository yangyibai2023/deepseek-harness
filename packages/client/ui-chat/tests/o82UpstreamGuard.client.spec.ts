// @vitest-environment jsdom
/**
 * O82 补齐回归（Worker F）：
 * ① ui-chat apply.ts 全局 quotaNotice Toast 必须先经 displayFailure 归一化，
 *    上游欠费 / 上游鉴权透传 / 网络 / 未知错误一律不弹全局误导 Toast；
 *    只有真用户积分不足（QUOTA / ACCOUNT_QUOTA）与真登录过期（AUTH）触发。
 * ② heightlab-friendly.ts 中间重试/错误详情文本脱敏：上游欠费类统一
 *    「模型服务繁忙，请稍后重试。」，绝不含欠费/余额/费用/充值字样；
 *    用户明确的积分不足/网关配额文案仍保留充值指引。
 */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { afterEach, describe, expect, it } from 'vitest'
import { SlotTestRuntime, stubConfigForm, usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { SessionLiveEventEntry, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import {
  apply as applyConversation, inject as injectConversation,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { apply as applyChat, inject as injectChat } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { QuotaNoticeInjected } from '@deepseek-ai/dsh-client-ui-chat/client'
import { CHAT_SETTINGS_NAMESPACE, type ChatSettings } from '../src/chat-settings.ts'
import { heightlabFriendlyErrorCode, heightlabFriendlyErrorText } from '../src/client/chat/heightlab-friendly.ts'

usePinnedBrowserLanguages('zh-CN')

const SID = 'session-o82-f' as SessionId
const disposers: Array<() => Promise<void>> = []
const references: SessionReference[] = []

afterEach(async () => {
  for (const reference of references.splice(0)) reference.release()
  for (const dispose of disposers.splice(0).reverse()) await dispose()
})

function errorEntry(seq: number, error: { code: string; message: string; [key: string]: unknown }): SessionLiveEventEntry {
  return {
    type: 'event', event: {
      type: 'turn/end', seq: seq as SessionSeq, time: seq,
      data: { turn: 0, reason: { kind: 'error', error } },
    },
  }
}

async function bench() {
  const runtime = await SlotTestRuntime.create()
  disposers.push(() => runtime.dispose())
  const chatSettings = stubConfigForm<ChatSettings>()
  runtime.ctx.provide('configForms', {
    developerTools: { enabled: createSnapshotStore(true) },
    get: (namespace: string) => namespace === CHAT_SETTINGS_NAMESPACE ? chatSettings.scope : stubConfigForm().scope,
  } as never)
  runtime.ctx.provide('layout', { openRightbar: () => {}, closeRightbar: () => {} } as never)
  runtime.ctx.provide('sidebarRight', { openResource: () => {}, openTab: () => {} } as never)
  runtime.ctx.provide('sidebarRightTabs', {
    register: () => () => {}, get: () => ({}), subscribe: () => () => {},
  } as never)
  runtime.ctx.provide('resources', { register: () => () => {} } as never)
  runtime.ctx.provide('uiWorkspace', {
    openWorkspace: async (_workspaceId: WorkspaceId, beforeOpen: (id: SessionId) => void) => { beforeOpen(SID) },
    openSession: () => {},
  } as never)
  runtime.remote.provideNamespaces({ session: { openWorkspacePath: async () => ({ ok: true, value: { opened: true } }) } })
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  await runtime.declare({
    'shell.overlay': { kind: 'list', scope: 'root' },
    'conversation.approval.detail': { kind: 'single', scope: 'session' },
  } as never)
  await runtime.mount({ inject: [...injectConversation], apply: applyConversation })
  let descriptor: Parameters<typeof runtime.ctx.uiSession.provide>[0] | undefined
  const provide = runtime.ctx.uiSession.provide.bind(runtime.ctx.uiSession)
  runtime.ctx.uiSession.provide = (next) => { descriptor ??= next; return provide(next) }
  await runtime.mount({ inject: [...injectChat], apply: applyChat })
  if (descriptor === undefined) throw new Error('ui-chat did not provide its standard source')
  return { runtime, sourceDescriptor: descriptor }
}

function noticeFace(runtime: SlotTestRuntime): QuotaNoticeInjected {
  const row = runtime.slots.entries('shell.overlay').find(entry => entry.options.id === 'chat.quota-notice')
  const inject = (row?.inject as ((...args: never[]) => QuotaNoticeInjected) | undefined)
  if (inject === undefined) throw new Error('ui-chat did not register the quota notice host')
  return inject()
}

async function attach(runtime: SlotTestRuntime, descriptor: Awaited<ReturnType<typeof bench>>['sourceDescriptor']) {
  await runtime.sessions.add({ id: SID })
  const reference = runtime.sessions.retain(SID)
  references.push(reference)
  descriptor.resolve(reference.binding)
}

describe('O82 apply.ts 全局 Toast 经 displayFailure 归一化', () => {
  it('上游欠费/预扣失败/上游鉴权透传（即便原始 code 被误标 QUOTA 或 AUTH）不触发全局 Toast', async () => {
    const b = await bench()
    await attach(b.runtime, b.sourceDescriptor)
    const notice = noticeFace(b.runtime).hooks.notice
    const cases: Array<{ code: string; message: string; [key: string]: unknown }> = [
      { code: 'QUOTA', status: 403, message: '预扣费额度失败, 用户剩余额度: ¥0.08, 需要预扣费额度: ¥0.15' },
      { code: 'QUOTA', status: 402, message: '402 relay error: 预扣费失败' },
      { code: 'AUTH', status: 401, type: 'authentication_error', message: 'authentication_error: Invalid API key provided' },
      { code: 'AUTH', status: 401, message: '401 Unauthorized: invalid_api_key' },
      { code: 'AUTH', status: 403, message: 'permission_error: request blocked by upstream' },
      { code: 'HTTP_402', status: 402, message: 'Insufficient Balance' },
      { code: 'SERVER', status: 402, message: 'Insufficient Balance' },
      { code: 'insufficient_quota', message: 'insufficient_quota' },
      { code: 'PROVIDER_INSUFFICIENT_CREDIT', status: 402, message: 'Provider credit is insufficient' },
    ]
    let seq = 0
    for (const error of cases) {
      await b.runtime.sessions.appendEvent(SID, errorEntry(seq++, error))
      expect(notice.getSnapshot(), JSON.stringify(error)).toBeNull()
    }
  })

  it('网络错误与未知错误不触发全局误导 Toast', async () => {
    const b = await bench()
    await attach(b.runtime, b.sourceDescriptor)
    const notice = noticeFace(b.runtime).hooks.notice
    const cases: Array<{ code: string; message: string; [key: string]: unknown }> = [
      { code: 'TRANSPORT', message: 'connect ECONNREFUSED 127.0.0.1:8080' },
      { code: 'TIMEOUT', message: 'request timed out after 30000ms' },
      { code: 'AUTH', status: 500, message: 'weird internal state' },
      { code: 'HTTP_404', message: 'Not Found' },
    ]
    let seq = 0
    for (const error of cases) {
      await b.runtime.sessions.appendEvent(SID, errorEntry(seq++, error))
      expect(notice.getSnapshot(), JSON.stringify(error)).toBeNull()
    }
  })

  it('真用户积分不足仍发布 QUOTA / ACCOUNT_QUOTA 全局通知', async () => {
    const b = await bench()
    await attach(b.runtime, b.sourceDescriptor)
    const notice = noticeFace(b.runtime).hooks.notice
    await b.runtime.sessions.appendEvent(SID, errorEntry(0, {
      status: 402, code: 'BILLING_QUOTA_EXCEEDED',
      message: '积分不足：本次预计需要 10 积分，当前可用 1 积分。请充值后继续。',
    }))
    expect(notice.getSnapshot()).toMatchObject({ code: 'QUOTA' })

    await b.runtime.sessions.appendEvent(SID, errorEntry(1, { code: 'ACCOUNT_QUOTA', message: 'quota' }))
    expect(notice.getSnapshot()).toMatchObject({ code: 'ACCOUNT_QUOTA' })

    // transport 归一化后带网关计费码前缀的用户配额 failure 同样识别为 QUOTA
    await b.runtime.sessions.appendEvent(SID, errorEntry(2, {
      code: 'QUOTA', status: 402, message: 'BILLING_QUOTA_EXCEEDED: 当前余额不足，请充值后继续使用',
    }))
    expect(notice.getSnapshot()).toMatchObject({ code: 'QUOTA' })
  })

  it('真登录过期（网关 JWT 码 / 明确 401 token 失效）仍发布 AUTH banner 通知', async () => {
    const b = await bench()
    await attach(b.runtime, b.sourceDescriptor)
    const notice = noticeFace(b.runtime).hooks.notice
    await b.runtime.sessions.appendEvent(SID, errorEntry(0, {
      status: 401, code: 'AUTH', message: 'Authentication token expired',
    }))
    expect(notice.getSnapshot()).toMatchObject({ code: 'AUTH' })

    // 上游 401 之后再发真 AUTH，确认真登录过期仍能触发（不被上游用例掩盖）
    await b.runtime.sessions.appendEvent(SID, errorEntry(1, {
      status: 401, code: 'AUTH_TOKEN_INVALID', message: 'Invalid or expired Logto token',
    }))
    expect(notice.getSnapshot()).toMatchObject({ code: 'AUTH' })
  })
})

describe('O82 heightlab-friendly 上游欠费文本脱敏（商业机密铁律）', () => {
  const SECRET_RE = /欠费|余额|费用|充值/

  it('上游欠费/预扣失败/insufficient_quota/额度不足 → 模型服务繁忙，零金钱字样', () => {
    const inputs = [
      'Insufficient Balance',
      'Error: Insufficient Balance (request_id: abc)',
      '402 Provider returned: {"error":{"message":"Insufficient Balance","type":"insufficient_balance_error"}}',
      'insufficient_quota',
      'insufficient_balance_error: H3 积分余额不足 (1008)',
      'H3 积分余额不足',
      '预扣费额度失败, 用户剩余额度: ¥0.081239, 需要预扣费额度: ¥0.147588',
      '预扣费失败',
      '当前余额不足，请充值后继续使用。',
      '可用额度不足',
      'insufficient credits on account',
      'provider_insufficient_credit',
      'channel disabled: insufficient_user_quota',
      '额度维护中，请稍后再试',
      '403 Forbidden: 账户欠费已停机',
    ]
    for (const raw of inputs) {
      const out = heightlabFriendlyErrorText(raw)
      expect(out, raw).not.toMatch(SECRET_RE)
      expect(out, raw).not.toMatch(/登录已过期/)
      expect(out, raw).toBe('模型服务繁忙，请稍后重试。')
    }
  })

  it('用户明确的积分不足 / 配额文案保留充值指引（不破坏 O82 用户配额分支）', () => {
    expect(heightlabFriendlyErrorText('积分不足，请充值后重试。')).toBe('积分不足，请充值后重试。')
    expect(heightlabFriendlyErrorText('积分不足：本次预计需要 10 积分，当前可用 1 积分。请充值后继续。')).toContain('积分不足')
    expect(heightlabFriendlyErrorText('积分不足：本次预计需要 10 积分，当前可用 1 积分。请充值后继续。')).toContain('充值')
    // ui-chat locale 的 message.failure.quota 文案不被改写
    expect(heightlabFriendlyErrorText('额度已用尽，请充值后继续')).toBe('额度已用尽，请充值后继续')
  })

  it('错误码 UPSTREAM_BUSY 有安全码表映射', () => {
    expect(heightlabFriendlyErrorCode('UPSTREAM_BUSY')).toBe('模型服务繁忙，请稍后重试。')
    expect(heightlabFriendlyErrorText(heightlabFriendlyErrorCode('UPSTREAM_BUSY')!)).not.toMatch(SECRET_RE)
  })
})
