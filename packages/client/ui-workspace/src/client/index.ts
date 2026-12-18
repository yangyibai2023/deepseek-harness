/**
 * Workspace plugin, browser half. Two registrations: WorkspaceBrowser fills
 * the sidebar shell's `sidebar.workspaces` hole (the whole browsing region),
 * and WorkspacePicker fills the conversation hero's picker hole
 * (`conversation.hero.workspace` — both hero forms). Both read real Host
 * Workspaces through the global useWorkspaces hook, and each declares its
 * own `single` directory-flow child hole for the composed picker package's
 * client half. WorkspaceBrowser additionally declares the two Session row
 * action lists, and this apply registers the shipped actions — pin, rename,
 * fork, archive — into them the way any client plugin would, each with its
 * own behavior, plus the rename dialog and the row-action notice into
 * `shell.overlay` (see the contract module doc). It also declares two
 * Session-row seats: the leading decoration a row renders only while its own
 * primary state is idle, and the section the row's hover card renders between
 * its relative time and its trailing status line. Export discipline:
 * packages/client/AGENTS.md.
 */
import type {} from '@deepseek-ai/dsh-client-product-analytics/client'
import type { Context } from '@deepseek-ai/cordis'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type { RemoteHostFacts } from '@deepseek-ai/dsh-api-remotes/client'
import type { ISessions, SessionForkError } from '@deepseek-ai/dsh-api-session-controller/client'
import type {
  IWorkspaces, SessionActivity, WorkspaceArchiveError, WorkspaceSnapshot,
} from '@deepseek-ai/dsh-api-workspace-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable, SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
// Type-only: pulls the Controller service merges.
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the SlotRegistry service merge (ctx.slots).
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: pulls the Session root standard-hook merge.
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import {
  type ArchiveSessionInjected, type ForkSessionInjected, menuOpenStateFactory, type PinSessionInjected,
  type SessionArchiveConfirmInjected, type SessionArchiveConfirmRequest,
  type RenameSessionInjected, type RowToast, type RowToastInjected, type RowToastState, type SessionRenameDialogInjected,
  type WorkspaceBrowserInjected, type WorkspacePickerInjected,
} from './contract/slots.ts'
import { createWorkspaceShortcutControls, installWorkspaceShortcuts } from './shortcuts.ts'
import { UiWorkspaceService } from './navigation.ts'
import { resolveDefaultWorkspace } from './default-workspace.ts'
import { createWorkspaceViewStore } from './stores.ts'
import { WorkspaceBrowser } from './rows/WorkspaceBrowser.tsx'
import { ArchiveSessionMenuItem, ArchiveSessionRowButton, SessionArchiveConfirmDialog } from './session-actions/ArchiveSession.tsx'
import { derive } from './session-actions/derived.ts'
import { ForkSessionMenuItem } from './session-actions/ForkSession.tsx'
import { PinSessionMenuItem, PinSessionRowButton } from './session-actions/PinSession.tsx'
import { RenameSessionMenuItem, SessionRenameDialog } from './session-actions/RenameSession.tsx'
import { RowActionToast } from './session-actions/RowActionToast.tsx'
import { WorkspacePicker } from './WorkspacePicker.tsx'
import { en, zh, type WorkspaceKey } from './locales.ts'

export type { StartSessionOptions, UiWorkspace } from './navigation.ts'
export type {
  DirectoryFlowOwnerProps, DirectoryFlowSlotName, DirectoryPickingHooks, DirectoryPickingInjected,
  MenuOpenState, RowToast, SessionRenameTarget, SessionRowOwnerProps, UseMenuOpenState, WorkspaceBrowserInjected,
  SessionRowScheduleOwnerProps,
  WorkspaceBrowserProps,
  WorkspacePickerInjected, WorkspacePickerProps,
} from './contract/slots.ts'
export type { WorkspaceKey } from './locales.ts'
// HeightLab（2026-10-18）：个人/团队融合开关的读写与团队工作区 id，供设置页
// （ui-settings-general 的 FusionRow）与工作区列表共用同一份状态。
export { FUSION_EVENT, readFusion, writeFusion, teamWorkspaceId } from './fusion.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface GlobalStandardProps {
    /** Selector hook over the pure Workspace Controller snapshot. */
    useWorkspaces: SnapshotSelectorHook<WorkspaceSnapshot>
  }

  interface LocaleNamespaceMap {
    /** The workspace browsing region and pick/create flow copy. */
    workspace: WorkspaceKey
  }
}

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    workspaceOperation: unknown
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'workspace'

/**
 * Required services (cordis fiber inject). The target slots are declared by
 * the ui-sidebar / ui-conversation applies, whose activation order relative
 * to this one is NOT constrained: dsh.client.inject edges are informational
 * (loading/prefetch metadata, never apply sequencing) and neither owner
 * provides a waitable service. apply therefore depends on each slot
 * declaration through `slots.inject()` instead of assuming order.
 */
export const inject = [
  'slots', 'sessions', 'workspaces', 'locale', 'remote', 'remote.directoryPicker', 'layout', 'shortcuts',
]

/**
 * Register the browser and picker once their slot declarations are on the
 * ledger. Inject factories return plain callbacks; data reads use the
 * framework's global hooks.
 * @param ctx - client root context.
 */
export function apply(ctx: Context): void {
  const sessions = ctx.get('sessions') as ISessions
  const workspaces = ctx.get('workspaces') as IWorkspaces
  // One viewing-store instance, created here as ui-layout does for its layout
  // store: the browser declares the handle, and the UiWorkspace service writes
  // view order through the same instance the renderer hands the browser.
  const viewHandle = createWorkspaceViewStore()
  const viewInstance = viewHandle.create()
  const viewStore: typeof viewHandle = { ...viewHandle, create: () => viewInstance }
  const rowToast = createSnapshotStore<RowToastState | null>(null)
  let toastSeq = 0
  const notify = (toast: RowToast): void => { rowToast.set({ ...toast, seq: ++toastSeq }) }
  const uiWorkspace = new UiWorkspaceService(
    ctx, ctx.remote.directoryPicker, workspaces, sessions, viewInstance.actions, notify,
  )
  ctx.slots.provideRoot({ hooks: { workspaces: workspaces.list } })
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-workspace: dictionaries')

  // ── HeightLab 回植（2026-10-14，自 da30b40951；0.2.1 合并曾丢弃）──────
  /* 创作入口（爆款复刻 hl:start-replication / 模块创作台 hl:start-module）共用的
   * 目标工作区解析。0.2.1 适配：SessionListState 不再有 current——按工作区解析。
   * 2026-11-08（用户实测「从已有对话里点复刻毫无反应，左栏还停在旧对话，右栏
   * 是上次残留的控制台」）：原 fallback 只用 workspace.sessionIds ∩ sessions.byId
   * 交集——该索引已被本文件实测证实不可靠（工作区 sessionIds 漏登记当前会话；
   * 个人工作区同样会出现交集全空）。交集空 => target undefined => **静默 return**
   * => 不建会话不导航。改三级解析 + 每级留痕（/hl/boot-marker 诊断通道）：
   *   ① sessionIds ∩ byId（原法；索引健康时最准）
   *   ② cwd 匹配（byId 摘要 cwd == 工作区 path；与 reuseOrCreateBlank 的空白
   *     会话判定同源，不依赖 sessionIds 索引）
   *   ③ 第一个工作区兜底（个人模式恒为「我的工作区」） */
  const resolveStudioWorkspace = (
    detailWorkspaceId: string | undefined, source: string,
  ): WorkspaceId | undefined => {
    const sessionList = sessions.list.getSnapshot()
    const wsItems = workspaces.list.getSnapshot().items
    const byId = sessionList.byId
    const diag = (stage: string, extra: Record<string, unknown>): void => {
      try {
        void fetch('/hl/boot-marker', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ hlStudioEntry: true, source, stage, ...extra }),
        }).catch(() => { /* 诊断失败不影响主流程 */ })
      } catch { /* 非致命 */ }
    }
    const intersectHit = wsItems.find(item => item.sessionIds.some(id => byId[id] !== undefined))
    const cwdHit = intersectHit === undefined
      ? wsItems.find(item => Object.values(byId).some(s => s !== undefined && s.cwd === item.path))
      : undefined
    const fallbackItem = intersectHit ?? cwdHit ?? wsItems[0]
    const target = (detailWorkspaceId ?? fallbackItem?.workspaceId) as WorkspaceId | undefined
    if (target === undefined) {
      diag('no-workspace', { wsCount: wsItems.length, sessionCount: Object.keys(byId).length })
      return undefined
    }
    if (detailWorkspaceId === undefined && intersectHit === undefined) {
      diag('fallback-resolved', {
        via: cwdHit !== undefined ? 'cwd' : 'first-item',
        wsCount: wsItems.length,
      })
    }
    return target
  }

  /* 创作秒开预热（2026-11-08 用户实测「点开很慢/没反应」）：创作入口
   * （复刻/模块）点击时 connectBlank(reuse=true) 会优先复用空白会话——有
   * 空白可复用是毫秒级，没有就要现场建会话（秒级，用户感知为卡/无反应）。
   * 这里保证个人工作区**常备 1 个空白会话**：启动后预热 + 每次创作进入
   * 消耗后后台补建，点击永远走 adoption 快路径。 */
  const ensureSpareBlank = (): void => {
    void (async () => {
      try {
        const sessionList = sessions.list.getSnapshot()
        const wsItems = workspaces.list.getSnapshot().items
        const byId = sessionList.byId
        const ws = wsItems.find(item => Object.values(byId).some(sv => sv !== undefined && sv.cwd === item.path)) ?? wsItems[0]
        if (ws === undefined) return
        const archived = workspaces.list.getSnapshot().archivedSessionIds ?? []
        const hasBlank = sessionList.ids.some((id) => {
          const sv = byId[id]
          return sv !== undefined && sv.blank && sv.cwd === ws.path
            && ws.sessionIds.includes(id) && !(archived as readonly string[]).includes(id)
        })
        if (!hasBlank) await uiWorkspace.connectWorkspace(ws.workspaceId)
      } catch { /* 预热失败静默：点击时仍可现场创建（慢路径兜底） */ }
    })()
  }
  // 启动预热：8s/20s/35s 三次尝试（等工作区/会话列表就绪）。
  for (const delay of [8_000, 20_000, 35_000]) {
    setTimeout(() => { if (typeof window !== 'undefined') ensureSpareBlank() }, delay)
  }

  // HeightLab V26e-b：视频创作一级页「爆款复刻」（hl:start-replication）——
  // 新建会话并在导航打开前设置复刻模式标记 + 广播会话就绪（右栏展开消费）。
  ctx.effect(() => {
    if (typeof window === 'undefined') return () => {}
    const onStart = (event: Event): void => {
      /* detail 空 defensively：卡片派发的 CustomEvent 不带 detail（spec 默认
       * null），直接读 .workspaceId 会 TypeError 使整个入口静默崩溃——
       * 2026-11-08 实锤「复刻点击毫无反应、模块却正常」的根因（模块入口
       * 写了 ?? {} 而这里漏了）。 */
      const detail = (event as CustomEvent<{ workspaceId?: unknown }>).detail ?? {}
      const detailWorkspaceId = typeof detail.workspaceId === 'string' ? detail.workspaceId : undefined
      const target = resolveStudioWorkspace(detailWorkspaceId, 'replication')
      if (target === undefined) return
      void uiWorkspace.openWorkspace(target, (sessionId) => {
        try {
          localStorage.setItem('hl-console-mode', 'replication')
          // 时间戳供侧栏判定"这次复刻模式是不是当前的"（2026-10-23）。
          // 没有它时旧值会被当成过期，见 ui-sidebar-right 的
          // replicationModeFresh。
          localStorage.setItem('hl-console-mode-at', String(Date.now()))
        } catch { /* 非致命 */ }
        // HeightLab V29：恢复旧监听的完整职责——EmptyHero/ConversationContent/
        // TemplateDock 三处复刻判定都靠 hl:mode-change 事件刷新（左侧引导
        // 选项区+输入框贴底）。
        window.dispatchEvent(new CustomEvent('hl:mode-change', { detail: { mode: 'replication' } }))
        window.dispatchEvent(new CustomEvent('hl:replication-session-open', { detail: { sessionId } }))
        // 本次进入消耗了预热空白——2.5s 后（导航稳定）后台补建。
        window.setTimeout(() => { ensureSpareBlank() }, 2_500)
      }).catch((reason: unknown) => {
        console.warn('replication session failed:', reason)
      })
    }
    window.addEventListener('hl:start-replication', onStart)
    return () => { window.removeEventListener('hl:start-replication', onStart) }
  }, 'ui-workspace: replication entry')

  // ⭐⭐⭐O539（1218 用户实测「首页点模板保留了上一次状态」）：首页模板卡 =
  // 全新会话 + 全新向导。旧链路不建会话、只打 mode/pending 并开右栏 → 右栏挂在
  // 当前选中的会话上 → 向导按该会话旧快照/工作流状态恢复旧进度。
  // 入口派发可取消事件 hl:start-template-fresh；本监听负责「新建会话 + 写意图凭据
  // + 开右栏」，派发方见 defaultPrevented 即不再发旧事件。
  ctx.effect(() => {
    if (typeof window === 'undefined') return () => {}
    const onFresh = (event: Event): void => {
      const e = event as CustomEvent<{ agent?: unknown; workspaceId?: unknown }>
      const agent = typeof e.detail?.agent === 'string' ? e.detail.agent : ''
      if (agent === '') return
      e.preventDefault()
      const detailWorkspaceId = typeof e.detail?.workspaceId === 'string' ? e.detail.workspaceId : undefined
      const target = resolveStudioWorkspace(detailWorkspaceId, 'template-fresh')
      if (target === undefined) return
      void uiWorkspace.newSession(target, (sessionId) => {
        try {
          sessionStorage.setItem('hl-pending-agent', agent)
          sessionStorage.setItem('hl-fresh-entry', '1')
          localStorage.setItem('hl-console-mode', 'agent')
          localStorage.setItem('hl-console-mode-at', String(Date.now()))
        } catch { /* 非致命 */ }
        window.dispatchEvent(new CustomEvent('hl:mode-change', { detail: { mode: 'agent' } }))
        window.dispatchEvent(new CustomEvent('hl:open-agent-console', { detail: { agent } }))
        window.dispatchEvent(new CustomEvent('hl:open-console'))
        window.dispatchEvent(new CustomEvent('hl:replication-session-open', { detail: { sessionId } }))
        window.setTimeout(() => { ensureSpareBlank() }, 2_500)
      }).catch((reason: unknown) => {
        console.warn('fresh template session failed:', reason)
      })
    }
    window.addEventListener('hl:start-template-fresh', onFresh)
    return () => { window.removeEventListener('hl:start-template-fresh', onFresh) }
  }, 'ui-workspace: fresh template entry')

  // HeightLab O73（2026-11-17）：聊天会话管理执行器——hl:ops-session-op
  // （MCP heightlab_sessions 经桥 app-command 下发）。五个操作全部走
  // uiWorkspace 原生方法（与侧栏右键菜单同款 API），失败 console.warn
  // 不静默（写入类操作失败会在下次 list 里显形）。
  ctx.effect(() => {
    if (typeof window === 'undefined') return () => {}
    const onSessionOp = (event: Event): void => {
      const detail = (event as CustomEvent<{ op?: unknown; session_id?: unknown }>).detail ?? {}
      const op = typeof detail.op === 'string' ? detail.op : ''
      const sessionId = typeof detail.session_id === 'string' ? detail.session_id : ''
      if (sessionId === '') return
      const fail = (what: string): void => { console.warn(`[session-op] ${what} 失败：`, sessionId) }
      if (op === 'open') {
        try { uiWorkspace.openSession(sessionId as SessionId) } catch { fail('open') }
        return
      }
      const run: (() => Promise<void>) | undefined = {
        archive: () => uiWorkspace.archiveSession(sessionId as SessionId, { stopActivity: true }),
        unarchive: () => uiWorkspace.unarchiveSession(sessionId as SessionId),
        pin: () => uiWorkspace.pinSession(sessionId as SessionId),
        unpin: () => uiWorkspace.unpinSession(sessionId as SessionId),
      }[op]
      if (run === undefined) { console.warn('[session-op] 未知 op：', op); return }
      run().catch(() => { fail(op) })
    }
    window.addEventListener('hl:ops-session-op', onSessionOp)
    return () => { window.removeEventListener('hl:ops-session-op', onSessionOp) }
  }, 'ui-workspace: session-op executor')

  // HeightLab 0.5.7 模块创作台（2026-11-08 用户拍板「一个功能驾驭多个模板」）：
  // 视频创作一级页其余七模块（hl:start-module）——与爆款复刻共用「新建会话 +
  // 创作模式标记 + 右栏消费」链路，模式值='module'；模板集由入口侧（HubPage，
  // 与模板目录同包）算好随 detail 传入，写 sessionStorage('hl-module-console')
  // 供 ConsoleBody 渲染模板选择网格。左栏=全新空白会话（默认引导页）。
  ctx.effect(() => {
    if (typeof window === 'undefined') return () => {}
    interface StudioModuleTemplate {
      id: string
      name: string
      tagline: string
      cover: string
      coverFallback?: string
      skill: string
    }
    const onStartModule = (event: Event): void => {
      const detail = (event as CustomEvent<{
        moduleId?: unknown
        name?: unknown
        desc?: unknown
        icon?: unknown
        templates?: unknown
        workspaceId?: unknown
        /* O44（2026-11-08）：可选——指定后直接落到该模板的工作台（不经模块
         * 网格），返回钮仍回模块全量网格。 */
        template?: unknown
      }>).detail ?? {}
      const moduleId = typeof detail.moduleId === 'string' ? detail.moduleId : ''
      if (moduleId === '') return
      const templates: StudioModuleTemplate[] = Array.isArray(detail.templates)
        ? (detail.templates as unknown[]).filter((t): t is StudioModuleTemplate =>
          typeof t === 'object' && t !== null
            && typeof (t as { id?: unknown }).id === 'string'
            && typeof (t as { skill?: unknown }).skill === 'string')
        : []
      const moduleState = {
        moduleId,
        name: typeof detail.name === 'string' ? detail.name : moduleId,
        desc: typeof detail.desc === 'string' ? detail.desc : '',
        icon: typeof detail.icon === 'string' ? detail.icon : '🎬',
        templates,
      }
      /* 目标模板（可选）：写入 hl-template-console，ConsoleBody 挂载/切换恢复
       * 后直达模板工作台。 */
      const templateDetail = ((): { id: string; template: string; skill: string } | undefined => {
        const t = detail.template
        if (typeof t !== 'object' || t === null) return undefined
        const id = (t as { id?: unknown }).id
        const skill = (t as { skill?: unknown }).skill
        const name = (t as { name?: unknown }).name
        if (typeof id !== 'string' || typeof skill !== 'string' || id === '' || skill === '') return undefined
        return { id, template: typeof name === 'string' ? name : id, skill }
      })()
      const target = resolveStudioWorkspace(
        typeof detail.workspaceId === 'string' ? detail.workspaceId : undefined, 'module',
      )
      if (target === undefined) return
      void uiWorkspace.openWorkspace(target, (sessionId) => {
        try {
          localStorage.setItem('hl-console-mode', 'module')
          localStorage.setItem('hl-console-mode-at', String(Date.now()))
        } catch { /* 非致命 */ }
        try { sessionStorage.setItem('hl-module-console', JSON.stringify(moduleState)) } catch { /* 非致命 */ }
        try {
          if (templateDetail !== undefined) sessionStorage.setItem('hl-template-console', JSON.stringify(templateDetail))
          else sessionStorage.removeItem('hl-template-console')
        } catch { /* 非致命 */ }
        /* O44（2026-11-08 模块开台保障，修复「点模块不弹面板」间歇性 bug）：
         * 开台原本只靠 seed/store-create（仅新建会话路径有效——两者都在 mode
         * 写入**之前**执行）+ 服务端探针（新会话必无状态必 probe-miss）。
         * 复用预热空白会话时两条全失效 → 右栏不弹。以下确定性序列不依赖
         * 探针：open-console 开台（ConsoleBody onClear 清残留态）→
         * open-module-console 设模块态（SidebarRoot 同名监听开台）→
         * [有直达模板时] open-template-console 直达模板工作台（后写胜出，
         * 覆盖 onModuleOpen 的 removeItem）。 */
        /* O175bm：先声明 agent=replication（模块/模板态随后会覆盖渲染分支，
         * 但不清就会把上一次的 poster 残留带进来）。 */
        window.dispatchEvent(new CustomEvent('hl:open-console'))
        window.dispatchEvent(new CustomEvent('hl:open-module-console', { detail: moduleState }))
        if (templateDetail !== undefined) {
          window.dispatchEvent(new CustomEvent('hl:open-template-console', { detail: templateDetail }))
        }
        window.dispatchEvent(new CustomEvent('hl:mode-change', { detail: { mode: 'module' } }))
        window.dispatchEvent(new CustomEvent('hl:replication-session-open', { detail: { sessionId } }))
        window.setTimeout(() => { ensureSpareBlank() }, 2_500)
      }).catch((reason: unknown) => {
        console.warn('module session failed:', reason)
      })
    }
    window.addEventListener('hl:start-module', onStartModule)
    return () => { window.removeEventListener('hl:start-module', onStartModule) }
  }, 'ui-workspace: module entry')

  // HeightLab 定制：全新环境自动完成首次初始化——没有工作区时自动创建
  // 「~/HeightLab」工作区；没有会话时自动开始一个新会话。直接进入产品
  // 输入框状态，而不是 DSH 原生“选择工作区”空状态。0.2.1 适配：
  // SessionListState 无 current，以「列表为空」判定未初始化（轮询内幂等）。
  ctx.effect(() => {
    let attempts = 0
    let timer = 0
    const debug = (payload: Record<string, unknown>): void => {
      try {
        void fetch('/hl/boot-marker', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ hlAutoStart: true, ...payload }),
        }).catch(() => { /* 非致命 */ })
      } catch {
        // 非致命
      }
    }
    /* 1126 第三层根因（用户 Windows 0.5.10 实机 boot 06:20 实锤）：
     * 原判定 `sessions.list.ids.length > 0` = 「磁盘上存在会话」，被误当成
     * 「界面已打开会话」。130 条历史会话的机器上：首次尝试时工作区清单尚未
     * 就绪（wsCount:0）→ 兜底 initializeDefault 在竞态窗口内报「注册表非空」
     * → 2 秒后重试时会话清单恰好加载完 → 判定「已有会话」→ 静默 return，
     * 永远不 connectWorkspace/openSession → 主界面容器不渲染
     * （diag hostDisplay:no-host）→ 用户死等粒子页。机器快时首次尝试即胜出，
     * 故历史上时好时坏（Mac 大注册表未复现）。
     * 权威信号 = 会话详情页当前挂载的会话 id（dsh.sessions.current，会话页
     * 挂载时写入）；openedOnce 兜住「openSession 后 localStorage 尚未落盘」
     * 的 2 秒轮询窗口，避免重复 connect 建出双会话。基线比对见下。 */
    let openedOnce = false
    const readCurrentSessionId = (): string | undefined => {
      try {
        const raw = localStorage.getItem('dsh.sessions.current')
        const parsed = raw === null ? undefined : JSON.parse(raw) as { sessionId?: unknown }
        return typeof parsed?.sessionId === 'string' ? parsed.sessionId : undefined
      } catch {
        return undefined
      }
    }
    /* 基线 = 本 effect 启动瞬间持久化的选择。它可能是**上一进程遗留的陈旧值**
     * （只有带 ?hl_boot 的启动会清它；watcher-restart 走 ?token= 不清），
     * 所以「值存在」不等于「本界面已打开会话」。只有值相对基线发生变化，
     * 或我们自己的 openSession 已成功（openedOnce），才算真的打开了。 */
    const baselineSessionId = readCurrentSessionId()
    const hasOpenedSession = (): boolean => {
      if (openedOnce) return true
      const current = readCurrentSessionId()
      return current !== undefined && current !== baselineSessionId
    }
    const tryAutoStart = async (): Promise<void> => {
      if (attempts >= 15) return
      // 未登录（登录门 out/未判定）绝不自动开会话——否则登录页背后会
      // 反复建会话（hlAutoStart enter 循环）。登录成功后轮询接管。
      if (document.body.dataset.hlAuth !== 'in') return
      attempts += 1
      try {
        let workspaceList = workspaces.list.getSnapshot()
        debug({ at: 'enter', attempts, wsCount: workspaceList.items.length })
        if (hasOpenedSession()) return
        // 2026-11-27（O105）：不再用 items[0]——注册表顺序不保证个人优先，
        // 第一项若是团队工作区，启动即把会话建进团队目录（违反个人绝不停
        // 团队铁律）。统一走 resolveDefaultWorkspace（排除团队+标题/路径
        // 优先+recent 兜底）。
        let workspaceId = resolveDefaultWorkspace(workspaceList.items)
        if (workspaceId === undefined && workspaceList.items.length === 0) {
          // 兜底：初始化脚本没种成功时，走宿主端默认工作区初始化。
          // 1126 修（用户 Windows 实机实锤的粒子页第二层根因）：原实现调
          // directoryPicker.list/createDirectory——wire 层 requireCapability
          // 要求 browse 能力，桌面端组合器解析为 native 后必然拒绝 →
          // 卸载重装（空注册表 wsCount=0）→ 自动进入死循环 → 粒子页。
          // initializeDefault 走宿主端 Documents 目录解析（native-command
          // 通道，免 browse），幂等且仅在空注册表生效——与 navigation 流
          // （initializeDefaultWorkspace）同款机制。
          const created = await workspaces.initializeDefault(new AbortController().signal)
          if (created === undefined) {
            // 竞态（非错误）：本次 wsCount 快照滞后于真实注册表——宿主端
            // 看到注册表非空/已有会话历史而拒绝初始化。2 秒后重试会读到
            // 真实工作区清单并直接开会话；这里绝不能当成「已有会话」退出。
            debug({ at: 'retry', reason: 'initializeDefault-not-applicable' })
            return
          }
          workspaceId = created.workspaceId
          try {
            await workspaces.rename(workspaceId, '我的工作区')
          } catch {
            // 重命名失败不阻塞。
          }
          workspaceList = workspaces.list.getSnapshot()
        }
        workspaceId = workspaceId ?? resolveDefaultWorkspace(workspaceList.items)
        if (workspaceId !== undefined && !hasOpenedSession()) {
          debug({ at: 'startSession', workspaceId })
          try {
            const sessionId = await uiWorkspace.connectWorkspace(workspaceId)
            debug({ at: 'connected', sessionId })
            openedOnce = true
            uiWorkspace.openSession(sessionId)
            debug({ at: 'opened' })
          } catch (error) {
            debug({ at: 'connectError', message: error instanceof Error ? error.message : String(error) })
          }
        }
      } catch (error) {
        debug({ at: 'error', message: error instanceof Error ? error.message : String(error) })
      }
    }
    const run = (): void => {
      void tryAutoStart().then(() => {
        /* 停机条件同源：只有「界面真的打开了会话」才算完成。用 sessions.list
         * 判停会在 130 条历史会话的机器上首轮就停（磁盘有会话≠界面已打开），
         * 正是 06:20 卡死那次的直接原因。 */
        if (hasOpenedSession() || attempts >= 15) {
          window.clearInterval(timer)
        }
      })
    }
    if (typeof window === 'undefined') return () => {}
    run()
    timer = window.setInterval(run, 2000)
    return () => {
      window.clearInterval(timer)
    }
  }, 'ui-workspace: auto-start first session')

  // ── HeightLab（2026-10-18 用户铁律）个人/团队工作区隔离 ─────────────────────
  // 「个人」= 经典 Agent，会话必须落在官方默认工作区（我的工作区）；
  // 「团队」= ds-bot，会话只能在 ds-bot 自己的团队工作区（显示名统一「团队」）。
  // 两条硬规定：①切回个人绝不留在团队目录；②团队工作区名必须与顶部切换一致。
  // ds-bot 的工作区 id 以它自己的 /api/bot state 为准（权威），不靠猜标题。
  ctx.effect(() => {
    if (typeof window === 'undefined') return () => {}
    let renaming = false
    const dsBotWorkspaceId = async (): Promise<string | undefined> => {
      try {
        const res = await fetch('/api/bot', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ endpoint: 'state', payload: {} }),
        })
        if (!res.ok) return undefined
        const data = await res.json() as { ok?: boolean; value?: { workspaceId?: unknown } }
        return data.ok === true && typeof data.value?.workspaceId === 'string'
          ? data.value.workspaceId
          : undefined
      } catch {
        return undefined
      }
    }
    // 团队工作区显示名统一为「团队」：它默认建出来叫「DS Bot」，是历史遗留。
    const renameTeamWorkspace = async (workspaceId: string): Promise<void> => {
      if (renaming) return
      const current = workspaces.list.getSnapshot().items
        .find(item => item.workspaceId === workspaceId)
      if (current === undefined || current.title === '团队') return
      renaming = true
      try {
        await workspaces.rename(workspaceId as Parameters<typeof workspaces.rename>[0], '团队')
      } catch {
        // 重命名失败不阻塞切换，下次启动会再试。
      } finally {
        renaming = false
      }
    }
    const pickPersonalWorkspace = (): string | undefined => {
      // 2026-11-27（O105）：与 auto-start/navigation 共用同一选择器——
      // 排除团队（权威 id + 标题兜底）→ 标题/路径精确 → recent → 非团队
      // 第一项。原实现无兜底（找不到精确匹配就放弃归位），统一后归位到
      // 最近使用的个人工作区，优于未分组堆积，且不违反绝不停团队。
      const snap = workspaces.list.getSnapshot()
      return resolveDefaultWorkspace(snap.items, sessions.list.getSnapshot().byId)
    }
    /* 2026-11-03 诊断埋点（问题定位后撤除）：把判定依据落宿主日志，
     * 用来区分「索引命中 / cwd 命中 / 查不到」三种情况，避免再靠猜。
     * 必须定义在 sync 之前——sync 的第一个分支就要用它。 */
    /* ⭐⭐⭐O310（2026-12-07 用户令「把默认位置改成我的工作区，不要再有未分组」）：
     * 掉队会话补登记。根因：会话树的分组=工作区注册表的 sessionIds 索引；
     * 凡创建路径没走 connectWorkspace 登记的会话（复刻/bot/断连窗口等）全部
     * 堆进「未分组」桶——dev 实测注册表只登记 1 条而会话缓存 871 条。
     *
     * 修法：cwd 落在「我的工作区」目录内、但未登记进任何工作区的会话，
     * 走 insertSessionBefore 正规 API 补登记（幂等：已登记的天然跳过）。
     * 铁律：cwd 不匹配个人目录的（团队/bot 会话）绝不迁入个人区。
     * sync 周期性跑 → 首轮收敛后每轮零操作。失败单条不阻塞，下一轮重试。 */
    const healStraySessions = async (): Promise<void> => {
      const personal = pickPersonalWorkspace()
      if (personal === undefined) return
      const wsSnap = workspaces.list.getSnapshot()
      const sessionSnap = sessions.list.getSnapshot()
      const registered = new Set(wsSnap.items.flatMap(item => item.sessionIds))
      const norm = (value: string): string => value.replace(/\/+$/, '')
      const target = wsSnap.items.find(item => item.workspaceId === personal)
      if (target === undefined) return
      const root = norm(target.path)
      let attached = 0
      for (const id of sessionSnap.ids) {
        if (registered.has(id)) continue
        const cwd = sessionSnap.byId[id]?.cwd
        if (cwd === undefined || cwd === null || cwd === '') continue
        const normalized = norm(cwd)
        if (normalized !== root && !normalized.startsWith(`${root}/`)) continue
        try {
          await workspaces.insertSessionBefore(personal as WorkspaceId, id)
          attached += 1
        } catch { /* 单条失败不阻塞，下一轮重试 */ }
      }
      if (attached > 0) diagSync('stray-attached', { attached })
    }
    let strayHealRunning = false
    const healStraySessionsOnce = (): void => {
      if (strayHealRunning) return
      strayHealRunning = true
      void healStraySessions().finally(() => { strayHealRunning = false })
    }

    const diagSync = (stage: string, extra: Record<string, unknown>): void => {
      try {
        void fetch('/hl/boot-marker', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ hlSync: true, stage, ...extra }),
        }).catch(() => { /* 非致命 */ })
      } catch { /* 非致命 */ }
    }
    /* O175bb：记住上次上报的 surface，避免每 2 秒刷同一条诊断。 */
    let lastDiagSurface: string | null | undefined
    const sync = async (intent?: 'team' | 'personal'): Promise<void> => {
      // 点击切换时以事件意图为准（此刻 ds-bot 的 localStorage 可能还没写入）；
      // 轮询时退回读实际 surface。
      const surface = intent ?? (() => {
        try { return localStorage.getItem('ds-bot:surface') } catch { return null }
      })()
      /* 2026-11-03（0.5.3 用户实测「团队模式聊天区一直闪 + 一直向上滑」根治）：
       *
       * 5s 轮询分支**绝不允许导航或建会话**。
       *
       * 实测证据：团队工作区 8400e2d5 的 sessionIds 只有 3 个，而用户正在看的
       * 历史会话 4599639a（cwd = bot/workspace，确属团队区）不在索引里；
       * sessions.list 快照的 byId 也没有它（诊断埋点实测 cwd:null）。
       * 于是每 5s 轮询都判定「不在团队工作区」→ connectWorkspace →
       * 找不到可复用 blank → sessions.create() → openSession → 会话视图重挂载
       * → ds-bot 聊天滚到底。宿主日志实证 store-create 在 4599639a ↔ 7f963ef7
       * 乒乓 24 轮，用户看到的就是「一直闪、一直往上滑」。
       *
       * 结论：定时器不能产生副作用。轮询只做无副作用的事实发布（团队工作区
       * id），导航一律只由用户显式操作（intent 存在）驱动。
       * 代价：用户若用 ds-bot 自带的切换按钮换 surface，工作区不跟随——
       * 高亮仍由 hl-mode 的 600ms 轮询同步，点一次顶部切换即可归位。
       * 这远好于每 5 秒重建会话。 */
      const team = intent !== undefined ? intent === 'team' : surface === 'bot'
      // 无论当前是哪个模式，都先解析并发布团队工作区 id：个人模式的工作区列表
      // 需要它来隐藏团队行（融合开关关闭时），不能等切到团队才发布。
      /* 2026-11-04（0.5.4 回归修复，用户朋友 Mac 实测）：发布必须**广播事件**。
       * 原因：WorkspaceBrowser 的 teamId 是非响应式读取 globalThis（渲染时取
       * 一次），0.5.3 里轮询的 connectWorkspace 副作用恰好触发重渲染、掩盖了
       * 「id 发布后 UI 不知道」；轮询改为 poll-publish-only（只发布不导航）
       * 之后，UI 永远不会重算 → 个人模式下团队行永远显示（回归）。
       * 现在发布时 dispatch hl:team-workspace-id，消费方监听后 setState。 */
      {
        const resolved = await dsBotWorkspaceId()
        if (resolved !== undefined) {
          ;(globalThis as { __hlTeamWorkspaceId?: string }).__hlTeamWorkspaceId = resolved
          window.dispatchEvent(new CustomEvent('hl:team-workspace-id', { detail: { id: resolved } }))
        }
      }
      if (intent === undefined) {
        /* ⭐O175bb（1201 后端审计）：**这条诊断不能每轮都发**。
         *
         * 事故：`setInterval(run, 2000)` 每 2 秒调一次 sync()，而 sync 在无 intent 时
         * 无条件 `diagSync('poll-publish-only')` ——每次都发一个 HTTP POST 到
         * /hl/boot-marker，宿主把它写进 dsh-host.log。
         * 实测：最近 2000 行日志里 **1629 条**都是这一句，一小时约 1800 条。
         * 危害：①日志被灌满（10MB 上限，约 5 小时就轮转，真正有用的启动诊断被冲掉）
         * ②每 2 秒一次无意义 HTTP 请求。
         *
         * 修：只在**首次**和**surface 变化**时上报一次（诊断价值就在这里），
         * 稳态轮询静默。⛔不要为了"看得见心跳"改回每轮上报——那是拿日志当监控，
         * 真需要心跳应该用低频（≥60s）且带序号的可聚合格式。 */
        if (lastDiagSurface !== surface) {
          lastDiagSurface = surface
          diagSync('poll-publish-only', { surface })
        }
        return
      }
      const activeSessionId = (): SessionId | undefined => {
        try {
          const raw = localStorage.getItem('dsh.sessions.current')
          const parsed = raw === null ? undefined : JSON.parse(raw) as { sessionId?: unknown }
          return typeof parsed?.sessionId === 'string' ? parsed.sessionId as SessionId : undefined
        } catch {
          return undefined
        }
      }
      /* 2026-11-03（0.5.3 用户实测双 bug 根因）：判断「当前会话是否属于某工作区」
       * 不能只用 workspace.sessionIds.includes()。
       *
       * 实测数据：团队工作区 8400e2d5 的 sessionIds = [7f963ef7, e5084636, 72732f56]，
       * 而用户正在看的 Colin 会话 4599639a 的 cwd 明确是
       * ~/.heightlab/dsh-home/bot/workspace（= 团队工作区路径），却不在 sessionIds 里
       * （10-21 创建，历史数据未登记）。
       *
       * 后果（两个 bug 同源）：
       *   Bug1 团队模式：5s 轮询读到「不在团队工作区」→ connectWorkspace →
       *        找不到可复用 blank → sessions.create() 新建会话 → 会话视图重挂载
       *        → ds-bot 聊天滚到底 → 用户看到「聊天区一直闪 + 一直向上滑」。
       *        日志实证：store-create 在 4599639a ↔ 7f963ef7 之间乒乓 24 轮。
       *   Bug2 切回个人：sync('personal') 同样因 sessionIds 不含它而提前 return，
       *        永远离不开 bot 聊天，回不到个人主页。
       *
       * 修法：以 cwd（会话实际所在目录）为权威判定归属——它由会话自身记录，
       * 不会因工作区索引漏登记而失真。sessionIds 作为补充（新建未落盘时为唯一线索）。 */
      const belongsToWorkspace = (sessionId: SessionId, workspaceId: string): boolean => {
        const entry = workspaces.list.getSnapshot().items
          .find(item => item.workspaceId === workspaceId)
        if (entry === undefined) return false
        if (entry.sessionIds.includes(sessionId)) return true
        // cwd 兜底：会话记录的 cwd 落在该工作区路径下即算归属。
        const summary = sessions.list.getSnapshot().byId[sessionId]
        const cwd = summary?.cwd
        if (typeof cwd !== 'string' || cwd === '' || entry.path === '') return false
        const norm = (value: string): string => value.replace(/\/+$/, '')
        const root = norm(entry.path)
        return norm(cwd) === root || norm(cwd).startsWith(`${root}/`)
      }
      if (team) {
        const teamId = await dsBotWorkspaceId()
        /* L1-B2（0.5.7）：「桥还没挂出工作区 id」不再是静默 return——落宿主日志
         * + 安排短重试（ds-bot apply 是异步的，400ms 后桥通常就绪）。避免半程
         * 状态：顶部已切团队、会话还留在个人区，用户看到的是「点了没反应」。 */
        if (teamId === undefined) {
          try {
            void fetch('/hl/boot-marker', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ hlSync: true, stage: 'team-id-missing',
                active: activeSessionId() ?? null }),
            }).catch(() => { /* 非致命 */ })
          } catch { /* 非致命 */ }
          window.setTimeout(() => { void sync('team') }, 400)
          return
        }
        // 发布团队工作区 id：navigation.openSession 用它判断「用户点开的是不是
        // 团队会话」——单一权威，不靠标题匹配。
        ;(globalThis as { __hlTeamWorkspaceId?: string }).__hlTeamWorkspaceId = teamId
        window.dispatchEvent(new CustomEvent('hl:team-workspace-id', { detail: { id: teamId } }))
        void renameTeamWorkspace(teamId)
        // 团队模式：会话必须落在团队工作区；当前不在就切过去（复用空白会话）。
        const teamEntry = workspaces.list.getSnapshot().items
          .find(item => item.workspaceId === teamId)
        /* L1-B2（0.5.7）：团队工作区条目未就绪同样不静默——工作区列表是异步
         * 建的，短重试一次比「点了没反应」体感好。 */
        if (teamEntry === undefined) {
          try {
            void fetch('/hl/boot-marker', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ hlSync: true, stage: 'team-entry-missing', teamId }),
            }).catch(() => { /* 非致命 */ })
          } catch { /* 非致命 */ }
          window.setTimeout(() => { void sync('team') }, 400)
          return
        }
        const active = activeSessionId()
        // 用 cwd 归属判定（见 belongsToWorkspace 注释）：历史会话可能不在
        // sessionIds 索引里，若只查索引会每 5s 重建会话导致聊天区闪烁上滑。
        if (active !== undefined && belongsToWorkspace(active, teamEntry.workspaceId)) return
        diagSync('team-renavigate', {
          active,
          teamId: teamEntry.workspaceId,
          inIds: active !== undefined ? teamEntry.sessionIds.includes(active) : null,
          cwd: active !== undefined ? (sessions.list.getSnapshot().byId[active]?.cwd ?? null) : null,
          teamPath: teamEntry.path,
          idsCount: teamEntry.sessionIds.length,
        })
        await uiWorkspace.connectWorkspace(teamEntry.workspaceId).then(
          (sessionId) => { uiWorkspace.openSession(sessionId) },
          () => { /* 创建失败交给宿主提示 */ },
        )
        return
      }
      // 个人模式：绝不停在团队工作区（用户铁律，无条件执行）。
      // 2026-11-03（Bug2：用户实测「切回个人应回主页，却停在和 bot 的聊天」）：
      // 原实现要求「当前会话证明属于团队区」才导航，但历史团队会话既不在
      // teamEntry.sessionIds 索引里、sessions.list 快照也没有它（实测 cwd:null），
      // 判定为假 → 直接 return → 永远离不开 bot 聊天。
      // 改为正向判据：只要当前会话**不在个人工作区**，就回到个人主页（我的工作区）。
      // 反方向判定不需要「证明属于团队」，因此对脏索引免疫。
      const personal = pickPersonalWorkspace()
      /* L1-B2（0.5.7）：个人工作区未就绪不静默——同样短重试一次。 */
      if (personal === undefined) {
        try {
          void fetch('/hl/boot-marker', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ hlSync: true, stage: 'personal-entry-missing' }),
          }).catch(() => { /* 非致命 */ })
        } catch { /* 非致命 */ }
        window.setTimeout(() => { void sync('personal') }, 400)
        return
      }
      const activeId = activeSessionId()
      if (activeId !== undefined && belongsToWorkspace(activeId, personal)) {
        diagSync('personal-already', { active: activeId })
        /* ⭐O310：归位正常时顺手做一轮掉队补登记（fire-and-forget，收敛后零操作）。 */
        healStraySessionsOnce()
        return
      }
      diagSync('personal-navigate', { active: activeId ?? null, personal })
      await uiWorkspace.connectWorkspace(personal as never).then(
        (sessionId) => { uiWorkspace.openSession(sessionId) },
        () => { /* 失败不阻塞 */ },
      )
    }
    const onModeChanged = (event: Event): void => {
      const detail = (event as CustomEvent<{ mode?: unknown }>).detail
      void sync(detail.mode === 'enterprise' ? 'team' : 'personal')
    }
    // 用户点了团队工作区里的某个会话（navigation.openSession 派发）：把 surface
    // 切到团队页。切换走 hl-mode 的桥接（点 ds-bot 官方按钮），surface 变更后
    // 本 effect 的轮询会把高亮同步，不需要在这里重复做工作区校验。
    const onTeamSessionOpened = (): void => {
      window.dispatchEvent(new CustomEvent('hl:request-team-surface'))
    }
    window.addEventListener('hl:mode-changed', onModeChanged)
    window.addEventListener('hl:team-session-opened', onTeamSessionOpened)
    // 启动时跑一次：把历史遗留的「DS Bot」工作区名纠正为「团队」。
    void sync()
    const timer = window.setInterval(() => { void sync() }, 5000)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('hl:mode-changed', onModeChanged)
      window.removeEventListener('hl:team-session-opened', onTeamSessionOpened)
    }
  }, 'ui-workspace: HeightLab personal/team workspace isolation')
  const shortcutControls = createWorkspaceShortcutControls()

  const searchSessions: WorkspaceBrowserInjected['searchSessions'] = async (query, signal) => {
    const result = await sessions.search(query, signal)
    if (!result.ok) throw new Error(result.error.message)
    return result.value
  }

  // Stable per-surface occupancy sources (the renderer's hook cache keys by
  // source identity): true while the surface's directory-flow hole is filled.
  const flowSource = (hole: 'sidebar.workspaces.directoryFlow' | 'conversation.hero.workspace.directoryFlow'): HostObservable<boolean> => ({
    getSnapshot: () => ctx.slots.entries(hole).length > 0,
    subscribe: listener => ctx.slots.subscribe(hole, listener),
  })
  const browserFlowSource = flowSource('sidebar.workspaces.directoryFlow')
  const hostInfo: HostObservable<RemoteHostFacts> = {
    getSnapshot: () => ctx.remote.$host,
    subscribe: listener => ctx.on('connection/reset', listener),
  }
  const pickerFlowSource = flowSource('conversation.hero.workspace.directoryFlow')
  const openSession: WorkspaceBrowserInjected['open'] = (sessionId) => {
    /* ⭐⭐⭐O204（2026-12-03）：**用户主动打开会话的意图标记**。
     *
     * 为什么需要：ui-sidebar-right 之前用「启动后 3 秒内算被动恢复」的计时器
     * 去猜「谁触发了 session-switched」—— 启动慢于 3 秒就猜错，导致用户实测
     * 「重启后右栏默认打开右侧工作台」。计时器是错的：这个函数就是用户意图的
     * 唯一入口（会话行点击 / 搜索结果 / 团队卡等全部经此），在这里打标记
     * 才能让消费侧**明确知道**是用户点的，而不是靠时间推断。
     *
     * 覆盖范围：WorkspaceBrowser 的 `open`（会话行 + 搜索 + 项目树）、团队卡
     * 点击等所有经 injected.open 的路径。启动自动恢复走的是
     * `tryAutoStart → connectWorkspace + uiWorkspace.openSession`（不经过这里），
     * 因此不会误打标记 —— 这正是能把两者区分开的关键。 */
    try {
      localStorage.setItem('hl-user-session-intent', JSON.stringify({
        sessionId: String(sessionId),
        at: Date.now(),
      }))
    } catch { /* 存储不可用则退化为旧行为（消费侧有时间窗口兜底） */ }
    uiWorkspace.openSession(sessionId)
  }
  // Registry-global sets as Sets, rebuilt only when the Workspace snapshot changes.
  const pinnedSet = derive(workspaces.list, snapshot => new Set<SessionId>(snapshot.pinnedSessionIds))
  const archivedSet = derive(workspaces.list, snapshot => new Set<SessionId>(snapshot.archivedSessionIds))
  // Plugin-private facts the row actions and their overlay surfaces share:
  // the pending rename request and the notice on display. Each business
  // writes through its own injected callback and the surface reads through
  // its bound hook.
  const renameRequest = derive(shortcutControls.state, state => state.renameTarget)
  const archiveRequest = createSnapshotStore<SessionArchiveConfirmRequest | null>(null)
  const requestSessionRename = shortcutControls.rename
  const unarchiveSession = (sessionId: SessionId): void => {
    uiWorkspace.unarchiveSession(sessionId).catch((reason: unknown) => {
      console.warn('session unarchive rejected:', reason)
    })
  }
  const renameSession: SessionRenameDialogInjected['renameSession'] = async (sessionId, title) => {
    const result = await sessions.using(
      sessionId,
      { source: 'workspaceOperation' },
      reference => reference.binding.session.rename(title),
    )
    if (!result.ok) throw new Error(result.error.message)
  }
  const pinInjected = (): PinSessionInjected => ({
    hooks: { pinned: pinnedSet, archived: archivedSet },
    // Pin failures surface as a notice: nothing else on the surface moves, so
    // a silent failure would read as a dead action.
    pinSession: (sessionId) => {
      uiWorkspace.pinSession(sessionId).catch(() => { notify({ kind: 'pinFailed' }) })
    },
    unpinSession: (sessionId) => {
      uiWorkspace.unpinSession(sessionId).catch(() => { notify({ kind: 'unpinFailed' }) })
    },
  })
  const archiveInjected = (): ArchiveSessionInjected => ({
    hooks: { archived: archivedSet },
    // Archive preserves the log and the account position, so a quiet Session
    // needs no confirmation; the notice offers undo and the archived filter.
    // The Host's refusal for running work is the one case that asks first:
    // the confirmation names that work and offers to stop it.
    archiveSession: (sessionId) => {
      uiWorkspace.archiveSession(sessionId).then(() => {
        notify({ kind: 'archived', sessionId })
      }).catch((reason: unknown) => {
        const activity = activeSessionRefusal(reason)
        if (activity === undefined) {
          console.warn('session archive rejected:', reason)
          return
        }
        const displayTitle = sessions.list.getSnapshot().byId[sessionId]?.displayTitle ?? sessionId
        archiveRequest.set({ sessionId, displayTitle, activity })
      })
    },
    unarchiveSession,
  })
  installWorkspaceShortcuts(ctx, uiWorkspace, shortcutControls, archiveInjected().archiveSession)
  const archiveConfirmInjected = (): SessionArchiveConfirmInjected => ({
    hooks: { archiveRequest },
    settleSessionArchive: () => { archiveRequest.set(null) },
    stopAndArchiveSession: async (sessionId) => {
      await uiWorkspace.archiveSession(sessionId, { stopActivity: true })
      notify({ kind: 'stoppedAndArchived', sessionId })
    },
  })
  const forkInjected = (): ForkSessionInjected => ({
    forkSession: (sessionId) => {
      uiWorkspace.forkSession(sessionId, (childId) => {
        ctx.get('productAnalytics')?.track('branch_session_click', { session_id: childId, parent_session_id: sessionId, click_position: 'sidebar' })
      }, { allowMigration: false }).catch((error: unknown) => {
        if (error instanceof Error && error.name === 'SessionForkError'
          && (error as SessionForkError).rpcError.code === 'session/migration-required') {
          notify({ kind: 'forkRequiresOpen', sessionId })
        }
      })
    },
  })
  const renameInjected = (): RenameSessionInjected => ({ requestSessionRename })
  const renameDialogInjected = (): SessionRenameDialogInjected => ({
    hooks: { renameRequest },
    settleSessionRename: shortcutControls.closeRename,
    renameSession,
  })
  const rowToastInjected = (): RowToastInjected => ({
    hooks: { toast: rowToast },
    dismissToast: () => { rowToast.set(null) },
    undoArchive: unarchiveSession,
    showArchived: () => { viewInstance.actions.setArchivedFilter('show') },
    openForkSource: (sessionId) => {
      if (workspaces.list.getSnapshot().archivedSessionIds.includes(sessionId)) {
        notify({ kind: 'archivedNotOpenable' })
        return
      }
      openSession(sessionId)
    },
  })
  const browserInjected = (): WorkspaceBrowserInjected => ({
    // Explicit group actions keep their target; unscoped New Session inherits
    // the current Session Workspace before the recent-Workspace fallback.
    // HeightLab V26e：视频创作入口「爆款复刻」——新建会话并在其导航打开前
    // 设置复刻模式标记（seed 于 tab 创建时同步读取）+ 广播会话就绪（右栏
    // 展开消费）。不用 openSession 后补打开，零时序竞态。
    startReplicationSession: (workspaceId) => {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('hl:close-hub'))
        window.dispatchEvent(new CustomEvent('hl:close-automation'))
      }
      // workspaceId 可选（继承最近工作区），openWorkspace 需非空——
      // 解析逻辑与 navigation.startSession 一致（显式 → 最近 → clear）。
      // （2026-10-14 0.2.1 适配：SessionListState 不再有 current；
      // recentWorkspace 为 navigation 内部函数未导出，此处以「含已有会话的
      // 第一个工作区」近似，复刻入口恒有 HeightLab 工作区，实际不受影响。）
      const snap = workspaces.list.getSnapshot()
      const sessionsSnap = sessions.list.getSnapshot()
      // 2026-11-27（O105）：第四处漂移（「含会话的第一个工作区」近似）并入
      // 统一选择器——排除团队 + 标题/路径优先 + recent 兜底。
      const resolved = workspaceId ?? resolveDefaultWorkspace(snap.items, sessionsSnap.byId)
      if (resolved === undefined) {
        // 与 navigation.startSession 的 target===undefined 分支同语义：清空主区回新会话页。
        uiWorkspace.startSession(undefined, undefined)
        return
      }
      void uiWorkspace.openWorkspace(resolved, (sessionId) => {
        try {
          localStorage.setItem('hl-console-mode', 'replication')
          localStorage.setItem('hl-console-mode-at', String(Date.now()))
        } catch { /* 存储不可用时跳过 */ }
        window.dispatchEvent(new CustomEvent('hl:replication-session-open', { detail: { sessionId } }))
      })
    },
    startSession: (workspaceId, options) => { uiWorkspace.startSession(workspaceId, options) },
    open: openSession,
    searchSessions,
    searchResultLimit: sessions.searchResultLimit,
    requestSessionRename,
    notifyArchivedNotOpenable: () => { notify({ kind: 'archivedNotOpenable' }) },
    renameWorkspace: async (workspaceId, title) => { await workspaces.rename(workspaceId, title) },
    deleteWorkspace: async (workspaceId) => { await workspaces.delete(workspaceId) },
    insertWorkspaceBefore: async (workspaceId, beforeWorkspaceId) => {
      await workspaces.insertBefore(workspaceId, beforeWorkspaceId)
    },
    unarchiveSession: async (sessionId) => { await uiWorkspace.unarchiveSession(sessionId) },
    createWorkspace: input => workspaces.create(input),
    requestSearch: shortcutControls.search,
    requestAddWorkspace: shortcutControls.add,
    closeAddWorkspace: shortcutControls.closeAdd,
    setDirectoryBusy: shortcutControls.directoryBusy,
    dismissForkError: shortcutControls.dismissForkError,
    hooks: { directoryFlow: browserFlowSource, hostInfo, workspaceShortcuts: shortcutControls.state, shortcuts: ctx.shortcuts.catalog },
  })
  const pickerInjected = (): WorkspacePickerInjected => ({
    createWorkspace: input => workspaces.create(input),
    hooks: { directoryFlow: pickerFlowSource },
  })
  // Each registration declares its owned children in the same call; slot
  // injection follows both the owner and declaration HMR lifetimes.
  ctx.slots.inject('sidebar.workspaces', () => ctx.slots.register(
    {
      name: 'sidebar.workspaces',
      children: {
        'sidebar.workspaces.directoryFlow': { kind: 'single', scope: 'root' },
        // Every row entry reads the menu's open state through a hook bound
        // from the row's render occurrence (the owner passes the state pair
        // as hookContext).
        'sidebar.workspaces.session.menu.item': {
          kind: 'list', scope: 'root', inject: { hooks: { menuOpenState: menuOpenStateFactory, shortcuts: ctx.shortcuts.catalog } },
        },
        'sidebar.workspaces.session.row.action': { kind: 'list', scope: 'root' },
        'sidebar.session.row.leading': { kind: 'list', scope: 'root' },
        'sidebar.session.row.hover': { kind: 'list', scope: 'root' },
      },
      store: viewStore,
      inject: browserInjected,
      locale: NS,
    },
    WorkspaceBrowser,
  ))
  // The shipped row actions take the same route as a plugin's: `slots.inject`
  // waits for the browser registration above to declare each list, and the
  // entries leave with it. Orders step by 100 so a plugin entry can land
  // between them.
  ctx.slots.inject('sidebar.workspaces.session.menu.item', function* () {
    yield ctx.slots.register({ name: 'sidebar.workspaces.session.menu.item', id: 'pin', order: 100, locale: NS, inject: pinInjected }, PinSessionMenuItem)
    yield ctx.slots.register({ name: 'sidebar.workspaces.session.menu.item', id: 'rename', order: 200, locale: NS, inject: renameInjected }, RenameSessionMenuItem)
    yield ctx.slots.register({ name: 'sidebar.workspaces.session.menu.item', id: 'fork', order: 300, locale: NS, inject: forkInjected }, ForkSessionMenuItem)
    yield ctx.slots.register({ name: 'sidebar.workspaces.session.menu.item', id: 'archive', order: 400, locale: NS, inject: archiveInjected }, ArchiveSessionMenuItem)
  })
  ctx.slots.inject('sidebar.workspaces.session.row.action', function* () {
    yield ctx.slots.register({ name: 'sidebar.workspaces.session.row.action', id: 'archive', order: 100, locale: NS, inject: archiveInjected }, ArchiveSessionRowButton)
    yield ctx.slots.register({ name: 'sidebar.workspaces.session.row.action', id: 'pin', order: 200, locale: NS, inject: pinInjected }, PinSessionRowButton)
  })
  // The surfaces the actions raise live in the frame-wide layer: they must
  // outlive the row menu the action sat in.
  ctx.slots.inject('shell.overlay', function* () {
    yield ctx.slots.register({
      name: 'shell.overlay', id: 'workspace.session-rename', locale: NS, inject: renameDialogInjected,
    }, SessionRenameDialog)
    yield ctx.slots.register({
      name: 'shell.overlay', id: 'workspace.session-archive', locale: NS, inject: archiveConfirmInjected,
    }, SessionArchiveConfirmDialog)
    // The toast shares the browser's viewing store: it reads the archived
    // filter to drop the archived notice's filter action once rows are visible.
    yield ctx.slots.register({
      name: 'shell.overlay', id: 'workspace.row-toast', locale: NS, store: viewStore, inject: rowToastInjected,
    }, RowActionToast)
  })
  ctx.slots.inject('conversation.hero.workspace', () => ctx.slots.register(
    {
      name: 'conversation.hero.workspace',
      children: { 'conversation.hero.workspace.directoryFlow': { kind: 'single', scope: 'root' } },
      inject: pickerInjected,
      locale: NS,
    },
    WorkspacePicker,
  ))
}

/**
 * The activity a Host `workspace/session-active` refusal reported, or nothing
 * for any other failure. The class identity check goes by name: client plugin
 * bundles do not share error-class identity.
 */
function activeSessionRefusal(reason: unknown): readonly SessionActivity[] | undefined {
  if (!(reason instanceof Error) || reason.name !== 'WorkspaceArchiveError') return undefined
  const { rpcError } = reason as WorkspaceArchiveError
  return rpcError.code === 'workspace/session-active' ? rpcError.details.activity : undefined
}
