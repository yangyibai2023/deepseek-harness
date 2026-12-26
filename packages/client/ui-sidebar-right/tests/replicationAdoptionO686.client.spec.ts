// @vitest-environment jsdom
/**
 * O686 非活跃预热 store.create 限活跃会话守卫（纯函数 + store.create 行为级集成）。
 * 运行（vendor/deepseek-harness 根目录）：
 *   pnpm exec vitest run packages/client/ui-sidebar-right/tests/replicationAdoptionO686.client.spec.ts
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { apply, inject } from '../src/client/index.ts'
import type { createSidebarRightStore } from '../src/client/stores.ts'
import { shouldAdoptReplicationStore, shouldOpenOnStoreCreate } from '../src/client/replicationAdoptionGuard.ts'

const ACTIVE = 's-active' as SessionId
const PREHEAT = 's-preheat' as SessionId
const PREHEAT2 = 's-preheat-2' as SessionId

interface Recorded {
  name: string
  store?: unknown
  component: unknown
  [key: string]: unknown
}

const owners: Array<{ dispose(): Promise<void> }> = []
afterEach(async () => {
  for (const owner of owners.splice(0)) await owner.dispose()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
  sessionStorage.clear()
})

describe('O686 纯函数：shouldOpenOnStoreCreate / shouldAdoptReplicationStore', () => {
  it('当前激活会话 = store 所属会话 → 允许开台且立即 adoption', () => {
    expect(shouldOpenOnStoreCreate('s1', 's1')).toBe(true)
    expect(shouldAdoptReplicationStore('s1', 's1')).toBe(true)
  })
  it('已知 activeSid 为另一会话（非活跃预热）→ 不开台、不立即 adoption', () => {
    expect(shouldOpenOnStoreCreate('s1', 's2')).toBe(false)
    expect(shouldAdoptReplicationStore('s1', 's2')).toBe(false)
  })
  it('activeSid 未知（undefined/空串）→ 不开台；无明确其它激活会话时保持原 adoption 语义', () => {
    expect(shouldOpenOnStoreCreate(undefined, 's1')).toBe(false)
    expect(shouldOpenOnStoreCreate('', 's1')).toBe(false)
    expect(shouldOpenOnStoreCreate('   ', 's1')).toBe(false)
    expect(shouldAdoptReplicationStore(undefined, 's1')).toBe(true)
    expect(shouldAdoptReplicationStore('', 's1')).toBe(true)
    expect(shouldAdoptReplicationStore('   ', 's1')).toBe(true)
  })
})

async function bootHarness(initialActive: SessionId | undefined) {
  const ctx = new Context()
  const registered: Recorded[] = []
  const slots = {
    inject: vi.fn((_name: string, register: Parameters<SlotRegistry['inject']>[1]) => ctx.effect(register)),
    register: vi.fn((options: Omit<Recorded, 'component'>, component: unknown) => {
      const entry: Recorded = { ...options, component } as Recorded
      registered.push(entry)
      return () => { const idx = registered.indexOf(entry); if (idx >= 0) registered.splice(idx, 1) }
    }),
  }
  const locale = {
    bind: vi.fn(() => (key: string) => key),
    register: vi.fn(() => () => {}),
  }
  const layout = {
    openRightbar: vi.fn(), closeRightbar: vi.fn(),
    panelInfo: createSnapshotStore<{ activePanelId: string | null }>({ activePanelId: null }),
  }
  const current = createSnapshotStore<{ key: SessionId | undefined }>({ key: initialActive })
  const resources = { pin: vi.fn() }
  ctx.provide('slots', slots as never)
  ctx.provide('locale', locale as never)
  ctx.provide('shortcuts', { runtime: 'web', register: () => () => {}, catalog: { getSnapshot: () => [], subscribe: () => () => {} }, closeWindow: () => Promise.resolve() } as never)
  ctx.provide('layout', layout as never)
  ctx.provide('resources', resources as never)
  ctx.provide('sessions', { retain: vi.fn(() => ({ ready: Promise.resolve(), release: vi.fn() })) } as never)
  ctx.provide('uiSession', { adapter: { current } } as never)
  const fiber = ctx.plugin({ inject: [...inject], apply })
  await fiber.await()
  owners.push({ dispose: async () => { await fiber.dispose() } })
  const seat = registered.find(entry => entry.name === 'rightbar.session')
  if (seat === undefined) throw new Error('rightbar.session not registered')
  const handle = seat.store as ReturnType<typeof createSidebarRightStore>
  return { ctx, current, handle, fiber }
}

describe('O686 store.create 行为级集成', () => {
  it('激活会话正常探针与 adoption；非活跃预热不开台不发探针，激活后再补 adoption', async () => {
    localStorage.setItem('hl-user-session-intent', JSON.stringify({ sessionId: ACTIVE, at: Date.now() }))
    const fetchMock = vi.fn(async (_input: unknown, _init?: unknown) => ({ json: async () => ({ workflow: null, draft: null }) }))
    vi.stubGlobal('fetch', fetchMock)
    const { ctx, current, handle } = await bootHarness(ACTIVE)

    const probeUrls = () => fetchMock.mock.calls.map(call => String(call[0])).filter(url => url.includes('/hl/console-state'))
    // ① 当前激活会话正常：发探针 + 立即 adoption
    const activeInstance = handle.create(ACTIVE)
    expect(probeUrls().some(url => url.includes(encodeURIComponent(ACTIVE)))).toBe(true)
    activeInstance.actions.setExpanded(ACTIVE, true)
    activeInstance.actions.open(ACTIVE)
    expect(ctx.sidebarRight.openTabs.getSnapshot().some(tab => tab.sessionId === ACTIVE)).toBe(true)

    // ② 切到 PREHEAT 之前先恢复 activeSid=ACTIVE，并写入 PREHEAT 的用户意图诱饵（旧实现会据此弹台）
    fetchMock.mockClear()
    localStorage.setItem('hl-user-session-intent', JSON.stringify({ sessionId: PREHEAT, at: Date.now() + 1000 }))
    const preheatUrls = () => probeUrls().filter(url => url.includes(encodeURIComponent(PREHEAT)))
    const preheatInstance = handle.create(PREHEAT)
    // 非活跃预热：零探针请求（boot 阶段对 ACTIVE 的其它请求不计入 PREHEAT）
    expect(preheatUrls()).toEqual([])
    preheatInstance.actions.setExpanded(PREHEAT, true)
    preheatInstance.actions.open(PREHEAT)
    // 非活跃预热：尚未即时 adoption → openTabs 中不出现它的记录
    expect(ctx.sidebarRight.openTabs.getSnapshot().some(tab => tab.sessionId === PREHEAT)).toBe(false)
    // 且因为没走 openConsoleRetrying/ensureReplicationConsole，整个过程中也没再发它的探针（diag 的 /hl/boot-marker 不算探针）
    expect(preheatUrls()).toEqual([])

    // ③ 用户真正切到 PREHEAT → 待定订阅补做 adoption，既有 surface 立即同步进 openTabs
    current.set({ key: PREHEAT })
    expect(ctx.sidebarRight.openTabs.getSnapshot().some(tab => tab.sessionId === PREHEAT)).toBe(true)
  })

  it('未激活过的待定预热订阅在插件卸载后被清理，迟到切会话不会复活死 store', async () => {
    const fetchMock = vi.fn(async (_input: unknown, _init?: unknown) => ({ json: async () => ({ workflow: null, draft: null }) }))
    vi.stubGlobal('fetch', fetchMock)
    const { ctx, current, handle, fiber } = await bootHarness(ACTIVE)
    handle.create(PREHEAT2)
    const openTabs = ctx.sidebarRight.openTabs
    await fiber.dispose()
    current.set({ key: PREHEAT2 })
    expect(openTabs.getSnapshot().some(tab => tab.sessionId === PREHEAT2)).toBe(false)
  })
})
