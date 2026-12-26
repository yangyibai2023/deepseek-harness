/**
 * Browser half: fill the frame's right column with the panel, put the expand
 * button in the conversation header, and own the seats a tab type registers
 * into.
 *
 * Two seats share one session-scoped store, which the slot runtime allows
 * because both are session-scoped (a handle may not span scopes). The panel seat
 * in the frame draws the surface normally or fullscreen, retaining the track
 * on wide viewports; the header's corner seat draws the way back in
 * while the panel is hidden. The store is the layout's only source of truth; the docking
 * kit's pure planners compute every change and the store records them, one
 * history entry per intent.
 *
 * The frame is a base package and never injects this one. What it needs —
 * whether the panel is shown and whether it wants a track — arrives through its
 * own `ctx.layout` action face, reported by the seat that knows both facts.
 *
 * Tab types register in two stages: the type itself into `ctx.sidebarRightTabs`,
 * its body into the keyed `sidebar.right.pane.tab` seat under the same kind. The
 * guide registers through those stages unmodified, exactly as a type shipped
 * from another package does — `ui-sidebar-documentpreview` is the live proof.
 */
import type {} from '@deepseek-ai/dsh-client-shortcuts/client'
import { shouldApplyProbeResult } from './probeGuard.ts'
import { shouldAdoptReplicationStore, shouldOpenOnStoreCreate } from './replicationAdoptionGuard.ts'
import { observeSidebarFocus } from './focus.ts'
import { registerSidebarShortcuts } from './shortcuts.ts'
/* ⭐O190（2026-12-02）：模板归属单一权威源。
 * 以前 index.ts 与 ConsoleBody.tsx 各写一份映射且判据不一致（前者只看 draft，
 * 后者看 workflow+draft）→ 「点用过模板的对话右栏不弹」。现统一到这里。 */
import { inferSessionAgent } from './templateAttribution.ts'
import { autoOpenAllowedOnCurrentPage } from './hub-guard.ts'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { ILayout } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from './contract/slots.ts'
import { GuideBody, type GuideInjected } from './tabs/guide/GuideBody.tsx'
import { GuideTitle } from './tabs/guide/GuideTitle.tsx'
import { ExpandButton } from './shell/ExpandButton.tsx'
import { RightbarSeat, type SidebarRightInjected } from './shell/SidebarRight.tsx'
import { closeWithPaneFocus, openWithPaneFocus } from './shell/close-focus.ts'
import { RightbarRoot, type RightbarRootInjected } from './shell/RightbarRoot.tsx'
import { SidebarSessionViews } from './session-views.ts'
import { createSidebarRightController, type SidebarRightController } from './service.ts'
import { SidebarRightTabRegistry } from './tab-registry.ts'
import { createSidebarRightStore } from './stores.ts'
import { en, zh } from './locales.ts'
import { GUIDE_ID, guideDefinition } from './tabs/guide/definition.ts'
// HeightLab：创作控制台（营销模式）页面型 tab——按需出现，不注册 guide 入口。
import { CONSOLE_ID, CONSOLE_KIND, consoleDefinition } from './tabs/console/definition.ts'
import { ConsoleBody } from './tabs/console/ConsoleBody.tsx'
import { ConsoleTitle } from './tabs/console/ConsoleTitle.tsx'
import { guideTabInfoFactory, tabInfoFactory } from './tab-info.ts'
import type { TabId } from '@deepseek-ai/dsh-client-ui-dockkit'
import { defaultSeed } from './contract/seed.ts'

export type { SidebarRightTarget } from './focus.ts'
export type { RightbarSeatProps, SidebarRightInjected, SidebarRightPresentation } from './shell/SidebarRight.tsx'
export type { GuideBodyProps, GuideInjected } from './tabs/guide/GuideBody.tsx'
export type { ExpandButtonProps } from './shell/ExpandButton.tsx'
export type { SidebarRightState, SurfaceState } from './stores.ts'
export type {
  ISidebarRight, SidebarRightOpenResourceOptions, SidebarRightOpenTabOptions,
  SidebarRightPlacement, SidebarRightCloseHandler, SurfaceActions,
} from './service.ts'
export type {
  SidebarRightGuideBox, SidebarRightGuideEntry, SidebarRightTabClaim, SidebarRightTabDefinition,
  SidebarRightTabPriority,
} from './tab-registry.ts'
export type {
  SidebarRightTabInfo, SidebarRightTabInjected, UseSidebarRightTabInfo, SidebarRightTabActions,
  SidebarRightTabMenuOwnerProps, SidebarRightTabNavigation, SidebarRightTabPlacement, SidebarRightGuideEntryOwnerProps,
} from './contract/slots.ts'
export type {
  SidebarRightNavigationParams, SidebarRightResourceParams, SidebarRightResourceParamsMap,
  SidebarRightTabParams, SidebarRightTabParamsFor, SidebarRightTabParamsMap,
} from './contract/params.ts'
// The layout ids and rectangle the navigation face takes, so a caller needs no import from the kit.
export type { FloatRect, PaneId, TabId, TabRecord } from '@deepseek-ai/dsh-client-ui-dockkit'
export type { PinResource, SidebarRightNavigator, TabOccurrence, SidebarRightOccurrenceId } from './tab-domain.ts'
export type { SidebarRightKey } from './locales.ts'
export type { OpenContentIntent } from './stores.ts'
export type { SidebarRightOpenTab } from './tab-inventory.ts'

/** This package's copy namespace. */
const NS = 'sidebarRight'

/* ⭐⭐⭐O175co（1202 全链审计，**D5 复制阻断项**）：
 *
 * `session-switched` 的两条恢复分支（10 分钟鲜活 / 未登记会话探测）此前都
 * **硬编码只查 `draft.hlWizard`**。而 `ConsoleBody` 侧有独立的
 * `AGENT_BY_SNAPSHOT` 表（hlWizard→复刻 / hlPosterWizard→海报 / hlDaohuoWizard→带货）。
 * 于是：
 *   · 海报会话切回来 → 侧栏判「无快照」→ **closeIn 把控制台关掉** + 清 mode；
 *   · 带货以及剩下 6 个模板同理，全部进不了自己的面板。
 * 这是「表与硬编码双份漂移」的典型后果，也是复制模板时第一个会撞的墙。
 *
 * 修法：把「快照 key → agent」做成**本文件的单一来源常量**，两条分支都按它遍历。
 * ⛔ 新增模板时必须同时更新这里与 ConsoleBody 的 AGENT_BY_SNAPSHOT
 *    （门禁 I10ew3 校验两处一致）。
 */
/* ⭐O190（2026-12-02）：本地 SNAPSHOT_AGENTS/agentOfDraft 已迁到
 * `templateAttribution.ts`（单一权威源，含 workflow.template 判据）。
 * 本文件的两个恢复分支现统一用 `inferSessionAgent`（同时看 workflow + draft），
 * 不再直接调 agentOfDraft —— 故此处不留薄包装（避免未使用变量）。 */

/** Required browser services: the slot registry, the frame's panel actions, copy, and the resource model. */
export const inject = ['slots', 'layout', 'locale', 'resources', 'sessions', 'uiSession', 'shortcuts']

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Right-Sidebar navigation and presentation face. */
    sidebarRight: SidebarRightController
    /** Right-Sidebar tab-type registry (stage one of a tab type's registration). */
    sidebarRightTabs: SidebarRightTabRegistry
  }
}

/**
 * Client plugin body: provide the registry and the navigation face, register the
 * panel seat and the rail seat over one store with their extension children, and
 * register the guide type through the same public two-stage path any other type
 * uses.
 * @param ctx - client root context carrying the slot registry, the frame's face, and copy.
 */
export function apply(ctx: ClientContext): void {
  // The registry and the face it backs are built here, at apply's top level,
  // and never inside an effect. A registry other packages register into cannot
  // have an effect-internal scope as its host: `register()` adds an effect to
  // this fiber, and doing that from another plugin's apply while the effect is
  // still the active scope stalls browser boot with no error at all. The
  // template this follows (ui-conversation's definition registry) is built at
  // its own apply top level for the same reason.
  const t = ctx.locale.bind(NS)
  const tabs = new SidebarRightTabRegistry(ctx)
  const views = new SidebarSessionViews(ctx.sessions)
  ctx.effect(() => {
    const current = ctx.uiSession.adapter.current
    const sync = (): void => { views.select(current.getSnapshot().key as SessionId | undefined) }
    const unsubscribe = current.subscribe(sync)
    sync()
    return () => { unsubscribe(); views.dispose() }
  }, 'ui-sidebar-right: retained Session views')
  const layout: ILayout = ctx.layout
  /* O134 十五轮（用户拍板「创作台打开→中间 UI 自动压缩」）：右栏可见性
   * 全局事件——生产代码里 open/close 只有本文件两处调用（其余是测试桩），
   * 包一层派发 hl:rightbar-open 覆盖全部转换；ui-conversation 订阅它驱动
   * 分类胶囊/模板卡压缩形态。 */
  const rawOpenRightbar = layout.openRightbar.bind(layout)
  const rawCloseRightbar = layout.closeRightbar.bind(layout)
  layout.openRightbar = (track: boolean, fullscreen: boolean): void => {
    rawOpenRightbar(track, fullscreen)
    window.dispatchEvent(new CustomEvent('hl:rightbar-open', { detail: { open: true } }))
  }
  layout.closeRightbar = (): void => {
    rawCloseRightbar()
    window.dispatchEvent(new CustomEvent('hl:rightbar-open', { detail: { open: false } }))
  }
  // The automatic fullscreen rule as the seats last rendered it: the frame
  // hands them its width as owner props, and every seat reports the same rule.
  let autoFullscreen = false
  const { controller, adopt, forget, show, measure } = createSidebarRightController(
    tabs,
    (address, signal) => { ctx.resources.pin(address, signal) },
    {
      autoFullscreen: () => autoFullscreen,
      openWithFocus: (sessionId, open) => { openWithPaneFocus(document, sessionId, open) },
      closeWithFocus: (sessionId, paneId, close) => { closeWithPaneFocus(document, sessionId, paneId, close) },
    },
  )
  // The Session on screen: the selected one while the Conversation fills the
  // main column. Both sources notify before React renders their change, so the
  // service names the arriving Session before any component of that commit
  // reads it, and its seat mints the Session's store in the same render.
  ctx.effect(() => {
    const sync = (): void => {
      const selected = views.source.getSnapshot().find(view => view.selected)
      show(layout.panelInfo.getSnapshot().activePanelId === null ? selected?.sessionId : undefined)
    }
    const unsubscribeViews = views.source.subscribe(sync)
    const unsubscribePanel = layout.panelInfo.subscribe(sync)
    sync()
    return () => {
      unsubscribeViews()
      unsubscribePanel()
      show(undefined)
    }
  }, 'ui-sidebar-right: on-screen Session')
  const disposeRegistry = ctx.reflect.provide('sidebarRightTabs', tabs)
  const disposeService = ctx.reflect.provide('sidebarRight', controller)
  // Registered first, so it tears down last: the faces outlive every seat and
  // type that reaches for them. provide()'s disposer settles asynchronously;
  // teardown is synchronous fire-and-forget, matching ui-layout's root entry.
  // Unloading aborts every tab occurrence, which releases every pin.
  ctx.effect(() => () => {
    controller.tabDomain.dispose()
    void disposeService()
    void disposeRegistry()
  }, 'ui-sidebar-right: service faces')

  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-sidebar-right: dictionaries')
  ctx.effect(() => registerSidebarShortcuts(ctx.shortcuts, controller, t, () => {
    void ctx.shortcuts.closeWindow().catch((error: unknown) => { console.error('Window close failed', error) })
  }), 'ui-sidebar-right: shortcuts')
  if (typeof document !== 'undefined') ctx.effect(() => observeSidebarFocus(document), 'ui-sidebar-right: focus')

  ctx.effect(() => {
    // HeightLab 创作控制台（营销模式）：按需出现的页面型 tab。
    // 不注册 guide 入口——仅做同款/聊天意图 dispatch hl:open-console 时打开。
    const disposeConsoleTypes = [tabs.register(consoleDefinition())]
    const disposeConsoleBody = ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
      { name: 'sidebar.right.pane.tab', key: CONSOLE_ID },
      ConsoleBody,
    ))
    const disposeConsoleTitle = ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
      { name: 'sidebar.right.pane.tab.title', key: CONSOLE_ID },
      ConsoleTitle,
    ))
    // HeightLab V26c 二修：openTab 在新会话 surface 未挂载时同步抛错
    //（'no session surface is mounted'），此前被静默吞掉导致「进入视频复刻
    // 工作台不弹出」。改为带重试的打开：每 400ms 一次、最多 8 次（覆盖
    // 新会话创建→视图挂载→面板绑定的全部时序），就绪即成功；多触发点
    // （入口/二级页挂载/做同款）均安全——openTab 幂等，重复只是聚焦。
    /* ⭐⭐⭐O204（2026-12-03 用户实测「重启后默认打开右侧工作台」）：
     * **用「用户意图」区分，不再用计时器猜。**
     *
     * ## V48 旧方案为什么错
     * 旧实现：
     *     const bootAt = Date.now()
     *     const inBootWindow = (src) => (src==='store-create'||src==='session-switched')
     *                                     && Date.now() - bootAt < 3000
     * 它假设「启动 3 秒内就完成自动选中上次会话」。实测不成立：壳启动 +
     * 宿主就绪 + 会话列表加载 + 恢复上次会话可能远超 3 秒（我重建 lib/dist
     * 后启动变慢，用户立刻复现「重启后右栏默认打开」）。
     * 超窗后 `session-switched` 被当成「用户主动点会话」→ ensureReplicationConsole
     * 命中服务端创作状态 → openConsoleRetrying(true) → 右栏自动展开。
     *
     * **根本问题不是窗口多长，而是「谁触发的」这件事本来就有明确答案，
     * 不该用时间猜。** 两条路本来就不同：
     *   · 启动自动恢复 → ui-workspace `tryAutoStart` → connectWorkspace + 内部 openSession
     *   · 用户主动点会话 → ui-workspace `openSession()` 包装（WorkspaceBrowser 的 open）
     * 后者是用户意图的唯一入口，可在此打显式标记。
     *
     * ## 新判据（意图标记，与时序无关）
     * ui-workspace 的用户点击路径会写 `hl-user-session-intent`（值为 sessionId
     * + 时间戳）。本侧消费时：
     *   · 标记存在且 sessionId 匹配 → **用户主动打开**，允许自动开台
     *   · 标记不存在/不匹配 → **被动恢复**，不自动开台（右栏保持关闭）
     *   · 标记一次性消费（读后即删），避免影响后续被动切换
     *
     * ⛔ 不变量（用户 2026-12-02 定的归属模型）：用户点回「用过模板的对话」
     *    时右栏仍必须还原到第 N 步 —— 那条路径会带意图标记，照常开台。
     * ⛔ 兼容旧行为：若标记机制整体不可用（storage 抛错），退回 V48 的
     *    3 秒窗口兜底，避免「永远不开台」的更大故障。 */
    const USER_INTENT_KEY = 'hl-user-session-intent'
    const USER_INTENT_TTL_MS = 15_000

    /** 读取「用户主动打开会话」意图标记（**只读，不消费**）。
     *
     * 为什么只读不消费：同一个 sessionId 会在多条恢复路径上被检查
     * （session-switched / store-create / replication-hold）。若第一次读就删，
     * 后续路径读不到标记 → 行为随「哪条路径先跑」而变（不确定性）。
     * 陈旧性由 15 秒 TTL 兜底：用户在 15 秒内点开会话，任一恢复路径读到
     * 都是合理语义；超过 15 秒的标记不再采信。 */
    const readUserSessionIntent = (sid: string): boolean => {
      try {
        const raw = localStorage.getItem(USER_INTENT_KEY)
        if (raw === null) return false
        const parsed = JSON.parse(raw) as { sessionId?: unknown; at?: unknown }
        if (typeof parsed?.sessionId !== 'string' || parsed.sessionId !== sid) return false
        const at = Number(parsed?.at)
        if (!Number.isFinite(at) || at <= 0) return false
        return Date.now() - at < USER_INTENT_TTL_MS
      } catch {
        return false
      }
    }

    const bootAt = Date.now()
    /* 兜底：标记机制不可用时（storage 异常/老版本 ui-workspace 未写标记）
     * 才退回时间窗口。正常路径不再依赖它。 */
    const inBootWindowFallback = (source: string): boolean =>
      (source === 'store-create' || source === 'session-switched') && Date.now() - bootAt < 3000

    /**
     * `hl-console-mode === 'replication'` 是否"新鲜"到可以据此自动弹面板。
     *
     * 2026-10-23：这个键是跨会话的全局开关，正常情况下应在退出创作时清掉，
     * 但实测会残留（切会话/异常退出/localStorage 被旧版本写脏）。残留时
     * 用户打开任何无关对话都会被弹创作台并挤走左侧栏 —— 用户明确反馈
     * 「这个对话和视频没有关系，也没有使用过创作台，它不应该自动弹出」。
     *
     * 判据：只在写入后 10 分钟内的复刻模式算作"用户当前正在创作"。
     * 写入方（ui-workspace / HeightLabTemplateDock）会同步写
     * `hl-console-mode-at` 时间戳；没有时间戳的旧数据一律视为过期。
     */
    const REPLICATION_MODE_TTL_MS = 10 * 60 * 1000
    const replicationModeFresh = (): boolean => {
      try {
        const at = Number(localStorage.getItem('hl-console-mode-at') ?? '0')
        if (!Number.isFinite(at) || at <= 0) return false
        return Date.now() - at < REPLICATION_MODE_TTL_MS
      } catch {
        return false
      }
    }
    /* HeightLab 0.5.7 模块创作台（2026-11-08）：hl-console-mode 有两类创作
     * 模式——'replication'（爆款复刻）与 'module'（视频创作一级页其余七模块）。
     * 二者共用同一套「新会话自动开创作台 / 鲜活期不自动关 / 空白会话登记」
     * 机制，判断统一走这里，禁止散落 `=== 'replication'` 字面量。 */
    /* ⭐O175ay：加入 `'agent'`——模板 Agent 模式的统一开关。
     * 以后再接第 2~8 个模板时，都用 `hl-console-mode='agent'` + 当前 agentId，
     * 不再为每个模板加一个新 mode（否则白名单会无限增长）。 */
    const isStudioConsoleMode = (mode: string | null): boolean =>
      mode === 'replication' || mode === 'module' || mode === 'agent'

    let expandLoopRunning = false
    /* ⭐⭐⭐O285（2026-12-04 用户实测「点资产空间/更多能力，右栏自动弹出复刻进度，
     * 时有时无」）——**自动恢复路径的展开重试循环必须复查页面作用域**。
     *
     * ## 事故链（宿主日志 + 代码双实证）
     *   ① 用户回到「用过模板的会话」→ session-switched → 探针命中快照
     *      （此刻 hlHub='0'，O188 守卫合法放行）→ openConsoleRetrying(true)
     *   ② 本函数的重试循环随后在 **3.6 秒**（12×300ms）内持续尝试展开
     *   ③ 用户在这几秒内点开 hub 页（资产空间/更多能力）→ onOpen 发
     *      collapse-rightbar 把栏收起 → **循环的下一拍又把它顶开**
     *   ④ 用户看到「打开资产空间，右栏自动弹出复刻向导」；是否命中取决于
     *      点击是否落在重试窗口内 → 时有时无（用户实测交替出现）。
     *   日志铁证：probe-hit-open 与 probe-hit-skip-hub 在相邻周期交替出现。
     *
     * ## 修法（带白名单，不误伤合法入口）
     * O188 注释明确警告过：⛔ 不能在总出口无差别加 hub 守卫——
     * 「更多能力」页的声音/形象卡片（hl:open-module-console）、模板卡
     * （hl:open-template-console）、做同款（hl:start-replication）都是
     * **用户在该页上的主动点击**，右栏弹出正是预期响应。
     * 所以守卫按调用来源区分：
     *   · 自动恢复（探针 probe-hit-open）→ 默认受守卫：循环每拍复查
     *     dataset.hlHub==='1' 即停止，不把栏顶到 hub 页上；
     *   · 用户主动点击（overHub: true）→ 放行，保持 O44/O175 系行为。 */
    const openConsoleRetrying = (expand: boolean, opts?: { overHub?: boolean }): void => {
      if (expand && expandLoopRunning) return
      /* ⭐O285 补漏（1219 实测「点更多能力时右栏弹了一下爆款复刻，再点才关」）：
       * 自动恢复（openTab 本身会把右栏置为展开）的入口原来只在 tryExpand 循环里
       * 复查 hub，**tryOpen 本体与 400ms 重试没有复查** —— 若自动恢复的 fetch 恰好
       * 在用户点开 hub 之后才回来 / openTab 抛错进入重试，openTab 仍会在 hub 页
       * 把右栏展开并露出上一次的「爆款复刻」。用户主动点击入口（overHub: true）
       * 不受影响。 */
      if (!autoOpenAllowedOnCurrentPage(opts?.overHub === true)) return
      // V40 修复：展开判定改 DOM 实测——isExpanded() 状态可能与 DOM 脱同步
      //（实测列宽 0 但状态=已展开 → 展开被跳过，面板挂在 0 宽列上位移出屏，
      // 用户看到「点了没反应」）。以侧栏列实际宽度为准，不足就强制切换。
      const colWidth = (): number =>
        document.querySelector('[class*="rightbarCol"]')?.getBoundingClientRect().width ?? 0
      let attempt = 0
      const tryOpen = (): void => {
        if (!autoOpenAllowedOnCurrentPage(opts?.overHub === true)) return
        attempt += 1
        try {
          controller.openTab(CONSOLE_KIND)
        } catch {
          if (!autoOpenAllowedOnCurrentPage(opts?.overHub === true)) return
          if (attempt < 8) window.setTimeout(tryOpen, 400)
          return
        }
        if (!expand) return
        let expandAttempt = 0
        expandLoopRunning = true
        const tryExpand = (): void => {
          expandAttempt += 1
          /* O285：自动恢复来源的循环，每拍复查是否已切到 hub 页。 */
          if (opts?.overHub !== true) {
            try {
              if (document.body.dataset.hlHub === '1') { expandLoopRunning = false; return }
            } catch { /* 非致命 */ }
          }
          try { if (colWidth() < 300) controller.toggleExpanded() } catch { /* 静默重试 */ }
          if (colWidth() < 300 && expandAttempt < 12) window.setTimeout(tryExpand, 300)
          else expandLoopRunning = false
        }
        tryExpand()
      }
      tryOpen()
    }
    // HeightLab V29 诊断埋点：复刻带回链路各分叉 POST /hl/boot-marker，
    // 宿主日志（~/.heightlab/logs/dsh-host.log）grep hlReplication 即可
    // 定位断点；链路确认稳定后整体撤除。
    const diag = (stage: string, extra: Record<string, unknown> = {}): void => {
      try {
        void fetch('/hl/boot-marker', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ hlReplication: true, stage, ...extra }),
        }).catch(() => { /* 非致命 */ })
      } catch { /* 非致命 */ }
    }
    // HeightLab V29：目标会话的复刻判定与带回（两级判定共用）。打开动作走
    // openConsoleRetrying 幂等轮询（铁律 17）。普通会话探到双 null 不打扰。
    //
    // 2026-10-23 修复「无关的对话也自动弹出创作台」（Windows 用户实测，
    // 且会连带把左侧栏挤掉、侧栏按钮消失，属严重体验事故）：
    //
    // 原实现先查 localStorage 里的 `hl-replication-sessions` 注册表，命中就
    // 无条件展开右栏。但这个注册表是**跨会话的全局缓存**，只在少数路径清理；
    // 一旦用户在某次创作里进过复刻模式，之后**打开任何历史对话**都可能被
    // 判定成复刻会话 → 右栏强制展开 + 左栏被挤走。
    //
    // 修法：注册表**不再单独构成证据**。它只用来省一次网络请求，且必须与该
    // 会话自己的服务端状态一致才采信；否则一律以 `/hl/console-state` 为准。
    // 服务端状态是 per-session 文件，不会串会话。
    const ensureReplicationConsole = (sid: string, source: string): void => {
      let intentRawAtStart: string | null = null
      try { intentRawAtStart = localStorage.getItem('hl-user-session-intent') } catch { /* ignore */ }
      let cached = false
      try {
        const rep = JSON.parse(localStorage.getItem('hl-replication-sessions') ?? '[]') as unknown[]
        cached = Array.isArray(rep) && rep.includes(sid)
      } catch { /* 忽略 */ }
      diag('probe-start', { sid, source, cached })
      void fetch(`/hl/console-state?session=${encodeURIComponent(sid)}`)
        .then(res => res.json() as Promise<{ workflow?: unknown; draft?: unknown }>)
        .then((state) => {
          const hasState =
            (state?.workflow ?? null) !== null || (state?.draft ?? null) !== null
          if (!hasState) {
            // 服务端明确说这个会话没有创作状态 —— 不管本地注册表怎么说，
            // 都不能自动弹面板。顺手把这条脏记录摘掉，避免下次又命中。
            diag('probe-miss', { sid, source, cached })
            /* 2026-10-26（A1 配套）：刚进复刻模式紧随创建的新会话，服务端
             * 尚无创作状态是正常的（用户还没开始填）——此时不能摘注册表，
             * 否则下一次 session-switched 又判成非复刻会话把控制台关掉。 */
            let justEnteredReplication = false
            try {
              const at = Number(localStorage.getItem('hl-console-mode-at') ?? '0')
              justEnteredReplication = isStudioConsoleMode(localStorage.getItem('hl-console-mode'))
                && Number.isFinite(at) && at > 0 && Date.now() - at < 15_000
            } catch { /* 忽略 */ }
            if (cached && !justEnteredReplication) {
              try {
                const list = JSON.parse(localStorage.getItem('hl-replication-sessions') ?? '[]') as unknown[]
                if (Array.isArray(list)) {
                  localStorage.setItem(
                    'hl-replication-sessions',
                    JSON.stringify(list.filter(id => id !== sid).slice(-50)),
                  )
                }
              } catch { /* 非致命 */ }
            }
            return
          }
          try {
            const list = JSON.parse(localStorage.getItem('hl-replication-sessions') ?? '[]') as unknown[]
            if (Array.isArray(list) && !list.includes(sid)) {
              list.push(sid)
              localStorage.setItem('hl-replication-sessions', JSON.stringify(list.slice(-50)))
            }
          } catch { /* 非致命 */ }
          /* ⭐⭐⭐O188（2026-12-02 用户实测「点共享协作/更多能力，右栏自动弹口播」）：
           *
           * ## 这里才是真凶（原判据漏看页面作用域）
           * 本函数只问「这个会话有没有创作状态」，命中就 `openConsoleRetrying(true)`
           * —— **完全不看用户现在在哪个一级菜单**。于是：
           *   ① 用户在「新建任务」页点口播 → 该会话有了 hlKouboWizard 草稿
           *   ② 关 App 重开（hl-console-mode 被启动逻辑清掉，但
           *      hl-replication-sessions 与服务的 draft 都还在）
           *   ③ 启动时 session-switched → 本 probe 命中 hasState=true
           *   ④ → openConsoleRetrying(true) 强行展开右栏并恢复口播向导
           *   ⑤ 用户点「共享协作」→ hub 只折叠不关 tab → 口播向导留在右栏
           *
           * 实测日志铁证：`{"hlReplication":true,"stage":"probe-hit-open",...}`
           *
           * ## 修法（用户 2026-12-02 定的归属模型）
           * 每个一级菜单 → 中间页 → 该页自己的右栏。模板向导**只属于「新建任务」
           * 作用域**。当前若在 hub 页（dataset.hlHub='1'），不得自动开台。
           *   · 在 hub 页 → 跳过开台（右栏保持关闭/空）
           *   · 在开始页/会话页（hlHub='0'）→ 保留原行为（自动恢复，O175d 要求）
           *
           * ⛔ 不变量：点回「用过模板的对话」时右栏仍还原到第 N 步
           *    —— 那条路径 hlHub='0'，不受影响。 */
          const onHubPage = ((): boolean => {
            try { return document.body.dataset.hlHub === '1' } catch { return false }
          })()
          if (onHubPage) {
            diag('probe-hit-skip-hub', { sid, source })
            return
          }
          /* O673 工程稳定性：探针在途期间用户已切到更新的会话意图 → 丢弃旧探针结果，防迟到探针抢占当前工作台 */
          let intentRawNow: string | null = null
          try { intentRawNow = localStorage.getItem('hl-user-session-intent') } catch { /* ignore */ }
          if (!shouldApplyProbeResult(source, sid, intentRawAtStart, intentRawNow)) {
            diag('probe-stale-skip', { sid, source })
            return
          }
          /* ⭐O190（2026-12-02）：开台前把「本会话属于哪个模板」写成待打开标记，
           * 让 ConsoleBody 挂载/消费时直接显示**正确的**向导。
           * 原实现只 openConsoleRetrying(true) 不传 agent → ConsoleBody 回落
           * 默认 'replication' → 用户点小红书/口播会话却看到复刻向导。 */
          const { agent: probedAgent, from: probedFrom } = inferSessionAgent(state as {
            workflow?: unknown
            draft?: Record<string, unknown> | null
          })
          diag('probe-hit-open', { sid, source, agent: probedAgent, from: probedFrom })
          if (probedAgent !== null) {
            try { sessionStorage.setItem('hl-pending-agent', probedAgent) } catch { /* 非致命 */ }
          }
          openConsoleRetrying(true)
        })
        .catch(() => { diag('probe-error', { sid, source }) })
    }
    // HeightLab V24b：回到主页/普通会话时创作工作台自动关闭。触发：
    // hl:close-console（显式）或 hl:mode-change 清除模式。2026-10-14 0.2.1
    // 适配：closeKind 已不存在，按 mounted 会话经 closeIn 关控制台 tab。
    // V31g：控制台关闭且无其他活动 tab 时，同时收起右栏栏体——空栏残留
    // 会把主页模板区挤压变形且无法自行恢复（用户实测）。
    /* ⭐⭐⭐O176j（1202 用户实测回归「点哪个模板都成视频复刻」）：
     * **只折叠栏体、不关控制台 tab** —— 给 hub 这类「纯导航层」用。
     *
     * 为什么需要单独一个事件：`hl:close-console` 会 `closeIn(sid, CONSOLE_ID)`，
     * 把 ConsoleBody **卸载**；而 ConsoleBody 的 `requestedAgentRef`（本次点卡意图）
     * 是内存 ref，卸载即丢 → 用户再点模板卡时回落 `'replication'`
     * → 「点什么都成视频复刻」。
     *
     * 教训：**「让右栏消失」不等于「销毁控制台」**。折叠栏体就够，tab 与组件状态全留。 */
    const onCollapseRightbar = (): void => {
      try {
        if (controller.isExpanded()) controller.toggleExpanded()
      } catch { /* 右栏未挂载时静默 */ }
    }

    const onCloseConsole = (): void => {
      const sid = controller.mounted.getSnapshot()
      if (sid !== undefined) {
        try { controller.closeIn(sid, CONSOLE_ID as TabId) } catch { /* 无 tab 时静默 */ }
      }
      try {
        if (controller.active() === undefined && controller.isExpanded()) controller.toggleExpanded()
      } catch { /* 右栏未挂载时静默 */ }
    }
    // HeightLab V26e：hl:start-replication——新会话 seed 已天生带控制台首
    // tab（contract/seed.ts）；这里只负责右栏若收起则自动展开。
    const onStartReplication = (): void => {
      /* P0-#8（0.5.7 用户实测「爆款复刻面板丢了」）：复用会话路径右栏已 seed
       * guide tab，原实现只 toggleExpanded 不开创作台 tab → 用户看到的是右栏
       * 打开但内容是默认页而非复刻工作台。改走 openConsoleRetrying(true)：
       * 幂等开 tab + DOM 实测展开重试（V40 同款），与新建路径行为一致。 */
      window.setTimeout(() => { openConsoleRetrying(true, { overHub: true }) }, 600)
    }
    // HeightLab V29：会话切换事件。V31g：切到「非复刻会话」时同步清理复刻
    // 上下文（0.2.1 适配：按切入会话 closeIn）。
    const onSessionSwitched = (event: Event): void => {
      const sid = (event as CustomEvent<{ sessionId?: unknown }>).detail?.sessionId
      if (typeof sid !== 'string' || sid === '') return
      /* 2026-10-26（1024 优化 A1，用户实测「爆款复刻的创作台自己关闭」）：
       * 该事件由 ConversationSessionHeader 的 useEffect 派发——**每个渲染出来的
       * 会话 header 都会广播自己的 ID**，不只是用户真正导航到的那个。无头实测
       * 事件链：start-replication → 新会话 ab96 广播 → 创作台展开 → 740ms 后
       * **旧会话 2eff 的 header 重新挂载又广播一次** → 这里当成"切回旧会话"
       * → 关控制台。那不是导航，是 UI 重渲染的回声。
       *
       * 权威真源是 controller.mounted（上游定义的 on-screen Session）：广播的
       * ID 与它不一致即为过时回声，直接忽略。 */
      const onScreen = controller.mounted.getSnapshot()
      if (onScreen !== undefined && onScreen !== sid) {
        diag('session-switched-stale', { sid, onScreen })
        return
      }
      diag('session-switched', { sid })
      let rep: unknown[] = []
      try { rep = JSON.parse(localStorage.getItem('hl-replication-sessions') ?? '[]') as unknown[] } catch { /* 忽略 */ }
      /* 「爆款复刻」= 进复刻模式 → 新建会话 → 切入。切入时新会话**还没登记进**
       * 注册表（登记发生在后面的服务端探针命中之后），这里会被判成"非复刻会话"。
       * 修法：复刻模式**刚刚**（15s 窄窗口）被进入时，这个紧随其后的新会话
       * 就是复刻目标——不关控制台、顺手登记注册表让后续判定一致。窄窗口而
       * 非 10 分钟 TTL：避免 10 分钟内切到任何旧会话都被当成复刻会话。 */
      let justEnteredReplication = false
      try {
        const at = Number(localStorage.getItem('hl-console-mode-at') ?? '0')
        justEnteredReplication = isStudioConsoleMode(localStorage.getItem('hl-console-mode'))
          && Number.isFinite(at) && at > 0 && Date.now() - at < 15_000
      } catch { /* 忽略 */ }
      const registered = Array.isArray(rep) && rep.includes(sid)
      /* 2026-10-26 追凶补充：复刻模式下，恢复中的旧会话 header 会**迟到广播**
        （无头实测：新会话创作台展开 4s 后旧会话 8218 广播到达）。此刻 mounted
        可能仍是旧会话（React 未提交新选择），"onScreen 校验"拦不住。而创作台
        的关闭只有这一处会误触发，因此收敛为：复刻模式鲜活（fresh TTL 10 分钟，
        与既有 replicationModeFresh 同口径）期间，**本监听器不做任何关闭动作**
        ——只是不关，不主动开，故不会重现 2026-10-23 的"无关对话自动弹面板"
        事故（那是 openConsole 的问题，此处不碰 openConsole）。用户手动关闭
        （hl:close-console → onCloseConsole）不受影响。 */
      if (replicationModeFresh()) {
        diag('session-switched-replication-hold', { sid })
        if (!registered) {
          try {
            const list = Array.isArray(rep) ? rep : []
            list.push(sid)
            localStorage.setItem('hl-replication-sessions', JSON.stringify(list.slice(-50)))
          } catch { /* 非致命 */ }
        }
        /* ⚠️O188 调查留痕：本分支（replicationModeFresh，10 分钟 TTL）**不是**
         * 「点 hub 页弹出口播」的成因——实测该键在启动时被
         * ConversationContent 的一次性清理摘掉（hl-console-mode 根本不存在），
         * 所以本分支不会被走到。真正的成因在 ensureReplicationConsole 的
         * probe-hit-open（见该函数内 O188 注释）。
         * 这里**不加**守卫：保持 O175d 的原有语义（鲜活期内按快照恢复），
         * 避免改到「对话还原」这条用户明确要求保留的路径。 */
        /* ⭐O175d 修（1130 用户实测「点开用过模板的会话，右栏没恢复向导」）：
         *
         * 上面这个 return 的原意是「复刻模式鲜活期间**不要关闭**创作台」
         * （2026-10-26 误关事故）。但它把**开台决策**也一起跳过了 ——
         * 表现：10 分钟内切到任何用过模板的会话，右栏保持原状，
         * 不会自动恢复该会话的向导快照（用户以为持久化没生效）。
         *
         * 修法：保留「不关闭」的意图，补上「按本会话快照开台」：
         * 查 hlWizard 快照，有则开台 + 恢复复刻标记。
         * 无快照 → 什么都不做（维持原「不关不开」，不重现
         * 2026-10-23「无关对话自动弹面板」事故）。
         * ⚠️ 这里只**开**不**关**，与上面注释的承诺一致。 */
        void (async () => {
          try {
            const res = await fetch(`/hl/console-state?session=${encodeURIComponent(sid)}`, {
              signal: AbortSignal.timeout(2500),
            })
            const j = (await res.json()) as {
              workflow?: unknown
              draft?: Record<string, unknown> | null
            }
            /* ⭐O190（2026-12-02）：改用**统一判定**——同时看 workflow.template
             * 与 draft 快照。原实现只看 draft，导致「有 workflow 但没填过表单」
             * 的会话被判成无状态（用户实测：小红书图文会话右栏不弹）。 */
            const { agent } = inferSessionAgent(j)
            if (agent === null) return
            /* ⭐⭐⭐O188（2026-12-02）：**自动恢复路径之三**必须判页面作用域。
             *
             * 三条自动恢复路径（都会在用户没点任何东西时开台）：
             *   ① ensureReplicationConsole 的 probe-hit-open
             *   ② session-switched 的 snapshot-restore（!registered 分支）
             *   ③ 本处 replication-hold-restore（replicationModeFresh 分支）
             * 三条都必须遵守「模板向导只属于新建任务作用域」。
             *
             * ⛔ **不加**在 openConsoleRetrying 总出口：那里还有用户主动点击
             *    的合法入口（hl:open-module-console = 更多能力页的声音/形象/人物
             *    面板、hl:open-template-console、hl:start-replication），
             *    在总出口加 hub 守卫会**误拦自己页面的右栏**。
             *
             * ⛔ 不变量：点回「用过模板的对话」（hlHub='0'）仍按快照还原。 */
            const onHubPage = ((): boolean => {
              try { return document.body.dataset.hlHub === '1' } catch { return false }
            })()
            if (onHubPage) {
              diag('session-switched-hold-skip-hub', { sid, agent })
              return
            }
            /* ⭐O204（2026-12-03 用户实测「重启后默认打开右侧工作台」第二条路径）：
             * 这里也是**自动恢复**（用户没点任何东西）。与 ensureReplicationConsole
             * 同样必须用「用户意图」区分，不能因为是会话页就恢复。
             *
             * 实测证据：启动后日志出现
             *   session-switched → replication-hold → replication-hold-restore
             * 即使 store-create 已被 passive-skip 拦住，这条分支仍把右栏顶开了
             * —— 它只查 hub 页（hlHub='1'），而启动时用户在会话页（hlHub='0'）
             * 所以守卫放行。
             *
             * ⛔ 不变量：用户主动点回「用过模板的对话」时，openSession 会写意图
             *    标记 → 本处放行 → 右栏照常还原到第 N 步。 */
            const holdIntent = readUserSessionIntent(sid)
            if (!holdIntent && inBootWindowFallback('session-switched')) {
              diag('session-switched-hold-skip-passive', { sid, agent })
              return
            }
            diag('session-switched-replication-hold-restore', { sid, agent })
            try {
              localStorage.setItem('hl-console-mode', 'agent')
              localStorage.setItem('hl-console-mode-at', String(Date.now()))
              /* O175bm：恢复复刻会话时必须声明 agent=replication，
               * 否则会继承上次用过的 poster，恢复出错误向导。 */
            } catch { /* 非致命 */ }
            window.dispatchEvent(new CustomEvent('hl:open-console', { detail: { restore: true } }))
          } catch { /* 宿主未就绪 → 按无快照处理，不打扰用户 */ }
        })()
        return
      }
      /* ⭐⭐⭐O189（2026-12-02 用户实测「点对话，右栏根本没打开」）：
       *
       * ## 原逻辑的致命前提
       * 原代码是 `else if (!registered) { 查快照 → 恢复右栏 }`。
       * `registered` = 该 sid 是否在 localStorage['hl-replication-sessions'] 里。
       * 于是「已经登记过的会话」**完全不查快照、不恢复右栏**。
       *
       * ## 实测（2026-12-02，dev 环境）
       * 注册表累积了 **47 条**（历史测试残留），几乎覆盖所有用过的会话。
       * 其中 session-982f1d85 有真实的 hlKouboWizard 草稿
       * （/hl/console-state 返回 {"draft":{"hlKouboWizard":{...}}}），
       * 但它已在注册表里 → registered=true → 点它右栏**不弹**。
       *
       * ## 用户需求（O175d，2026-11-30）
       * 「点回用过模板的会话，右栏要恢复它当时的向导与进度」
       * —— 现在这条需求被 registered 前提**整条阻断**，只在
       * 「尚未登记」这一小段窗口里偶然成立。
       *
       * ## 修法（用户 2026-12-02 拍板方案 A）
       * **去掉 !registered 阻断**：只要有快照就恢复（含已完成态——
       * 用户要的是"还原它进行到哪一步"，完成态也是状态）。
       * 注册表降级为「省一次请求的缓存提示」，不再构成开台前提。
       *
       * ## 为什么安全
       * · 判据仍是**服务端 per-session 快照**（/hl/console-state），
       *   不是注册表这个跨会话全局缓存 → 不会串台。
       * · 无快照时仍走原清理逻辑（关台 + 清 mode），不重现
       *   2026-10-23「无关对话自动弹面板」事故。
       * · hub 页守卫（O188）在下面继续生效 → 在共享协作/更多能力等
       *   hub 页时仍不弹。
       * · 代价：每次切会话多一次本地请求（几毫秒）——原注释担心的
       *   「省一次请求」换来的正是这个 bug，不值得。 */
      if (!registered && justEnteredReplication) {
        diag('session-switched-adopt', { sid })
        try {
          const list = Array.isArray(rep) ? rep : []
          list.push(sid)
          localStorage.setItem('hl-replication-sessions', JSON.stringify(list.slice(-50)))
        } catch { /* 非致命 */ }
      } else {
        /* ── O175 v21（1130 用户令「再次点击该对话时，仍会自动打开右侧边栏，
         * 并进入当时使用模板对应的状态」）──────────────────────────────
         * 切到一个会话时，先向宿主查一次该会话是否存有向导快照
         * （/hl/console-state → draft.hlKouboWizard 等）。有 → 这是"用过模板
         * 的会话"：恢复复刻模式标记 + 自动开台，让向导读回快照回到当时那一步。
         * 查不到 → 维持原行为（关台 + 清 mode），不会重现 2026-10-23 的
         * 「无关对话自动弹面板」事故（那次是无条件开台，这里是按会话快照开）。
         * 探测走异步且**不阻塞**本监听器的同步路径：先按老逻辑关台，命中
         * 快照再开回来（用户看到的是"自动打开"，中间不闪空白）。
         *
         * ⭐ O189（2026-12-02）：原条件为 `else if (!registered)`，
         * 把「已登记会话」整条阻断 → 用户实测「点对话右栏根本不打开」。
         * 现改为无条件进入（详见上方 O189 长注释）。 */
        void (async () => {
          let hasSnapshot = false
          let restoredAgent: string | null = null
          try {
            const res = await fetch(`/hl/console-state?session=${encodeURIComponent(sid)}`, {
              signal: AbortSignal.timeout(2500),
            })
            const j = (await res.json()) as {
              workflow?: unknown
              draft?: Record<string, unknown> | null
            }
            /* ⭐O190（2026-12-02）：统一判定（workflow.template > draft）。
             * 这是「点对话右栏不弹」的**直接修复点**：
             * 会话 session-63d4627b 的服务端状态是
             *   {"workflow":{"template":"小红书图文","stage":"拆解"},"draft":null}
             * 旧代码只看 draft → null → 判无快照 → 不弹右栏。
             * 改用统一判定后：workflow.template='小红书图文' → agent='xiaohongshu'
             * → 正常开台并恢复到「拆解」那一步。 */
            const inferred = inferSessionAgent(j)
            restoredAgent = inferred.agent
            hasSnapshot = restoredAgent !== null
            if (hasSnapshot) {
              diag('session-switched-agent-inferred', { sid, from: inferred.from, agent: restoredAgent })
            }
          } catch { /* 宿主未就绪 → 无快照 */ }
          if (!hasSnapshot) {
            try { controller.closeIn(sid as SessionId, CONSOLE_ID as TabId) } catch { /* 无 tab 时静默 */ }
            try { localStorage.removeItem('hl-console-mode') } catch { /* 忽略 */ }
            window.dispatchEvent(new CustomEvent('hl:mode-change', { detail: { mode: '' } }))
            return
          }
          /* 命中快照：登记为复刻会话 + 恢复模式标记 + 开台（只动右栏）。 */
          /* ⭐⭐⭐O188（2026-12-02 用户实测「点共享协作/更多能力，右栏自动弹口播」）：
           *
           * ## 真凶就是这一段（实测日志：session-switched-snapshot-restore）
           * 本分支只问「这个会话有没有模板快照」，命中就：
           *   写全局 hl-console-mode='agent' + sessionStorage['hl-pending-agent']
           *   + dispatch('hl:open-console')  → 开台恢复向导
           * **完全不看用户现在在哪个一级菜单**（grep activeHub 在本包零命中）。
           *
           * ## 事故链（真机 + 日志双证实）
           *   ① 用户在「新建任务」页点口播 → 该会话产生 hlKouboWizard 草稿
           *   ② 关 App 重开 → 启动时 session-switched（3 秒窗口之后仍会触发）
           *   ③ 本分支命中 hasSnapshot=true → 自动开台恢复口播向导
           *   ④ 用户点「共享协作」→ hub 只折叠不关 tab → 口播向导留在右栏
           *   实测：http://127.0.0.1:3080/hl/console-state 返回
           *        {"draft":{"hlKouboWizard":{...}}}  ← 快照确实在
           *
           * ## 用户定的归属模型（2026-12-02）
           * 每个一级菜单 → 中间页 → 该页自己的右栏。模板向导**只属于
           * 「新建任务」作用域**。当前在 hub 页（共享协作/更多能力/资产空间/
           * 运营面板/专家与技能）时，不得自动开台。
           *
           * ## 修法
           *   · 在 hub 页（dataset.hlHub='1'）→ 只登记归属，**不开台**
           *   · 在开始页/会话页（hlHub='0'）→ 保留原行为（O175d 要求）
           *
           * ⛔ 不变量（用户明确要求保留）：**点回「用过模板的对话」时，
           *    右栏仍须还原到该会话的第 N 步** —— 那条路径 hlHub='0'，
           *    本守卫不拦截，功能原样保留。 */
          const onHubPage = ((): boolean => {
            try { return document.body.dataset.hlHub === '1' } catch { return false }
          })()
          if (onHubPage) {
            diag('session-switched-snapshot-skip-hub', { sid, agent: restoredAgent })
            return
          }
          /* ⭐O204 第四处补漏（2026-12-03 用户实测「重启之后右侧边栏又自动打开」）：
           * 本路径也派发 `hl:open-console` 展开右栏 —— 但它原先只查 hub 页，
           * **没有意图判断**。启动时用户在会话页（hlHub='0'）→ 放行 → 右栏自动开。
           * 日志铁证：`session-switched-agent-inferred` + `session-switched-snapshot-restore`
           * 成对出现，而 store-create / replication-hold 两条已被 passive-skip 拦住。
           *
           * 与其它三条路径同一判据：无用户意图标记且仍在启动窗口内 → 不恢复。 */
          const snapshotIntent = readUserSessionIntent(sid)
          if (!snapshotIntent && inBootWindowFallback('session-switched')) {
            diag('session-switched-snapshot-skip-passive', { sid, agent: restoredAgent })
            return
          }
          diag('session-switched-snapshot-restore', { sid })
          try {
            const list = Array.isArray(rep) ? rep : []
            if (!list.includes(sid)) list.push(sid)
            localStorage.setItem('hl-replication-sessions', JSON.stringify(list.slice(-50)))
            localStorage.setItem('hl-console-mode', 'agent')
            localStorage.setItem('hl-console-mode-at', String(Date.now()))
            /* O175co：把识别到的模板写成待打开标记（ConsoleBody 挂载即消费），
             * 这样切回会话时打开的是**它自己的**向导，而不是默认复刻。 */
            if (restoredAgent !== null) {
              try { sessionStorage.setItem('hl-pending-agent', restoredAgent) } catch { /* 忽略 */ }
            }
          } catch { /* 非致命 */ }
          window.dispatchEvent(new CustomEvent('hl:open-console', { detail: { restore: true } }))
        })()
      }
      /* O204：区分「用户主动打开」与「被动恢复」，不靠计时器猜。
       *
       *   · 带用户意图标记        → 主动打开：探测并开台（点击必须被响应）
       *   · 无标记且启动窗口内    → 被动恢复：不探测、不弹（本次 bug 根因）
       *   · 无标记且启动窗口外    → 可能是「老版本 ui-workspace 未写标记」，
       *                             保留 V48 行为以免「永远不开台」的更大故障。
       *                             新版本 ui-workspace 一定会写标记，此分支
       *                             只服务老客户端/降级场景。 */
      const intent = readUserSessionIntent(sid)
      if (intent) {
        diag('session-switched-user-intent', { sid })
        ensureReplicationConsole(sid, 'session-switched')
      } else if (!inBootWindowFallback('session-switched')) {
        diag('session-switched-legacy-window', { sid })
        ensureReplicationConsole(sid, 'session-switched')
      } else {
        diag('session-switched-passive-skip', { sid })
      }
    }

    const handle = createSidebarRightStore(() => defaultSeed(tabs))
    // Each Session Context generation owns one Store. Background tab actions
    // use the latest adoption for that Session.
    const adoptions = new Map<SessionId, () => void>()
    const store: typeof handle = {
      ...handle,
      create: (scopeKey) => {
        const instance = handle.create(scopeKey)
        if (scopeKey !== undefined) {
          // HeightLab V24b 二修（V28 复核升级）：复刻模式下新会话 surface 就绪
          // （store 采用）即自动打开创作工作台——挂在「store 采用」这个精确
          // 时机上，且走幂等重试（V26c 教训：openTab 在 surface 未挂载时抛错
          // 被吞，单发延迟不可靠）。seed 已带首 tab，本开启是双保险——但
          // 双保险自己必须可靠（宪法铁律 17）。
          //
          // 2026-10-23：加时效约束。`hl-console-mode` 是个**跨会话的全局开关**，
          // 用户上一次创作结束后它可能一直留着 'replication'；此时哪怕新开
          // 一个跟视频无关的会话，也会因为读到这个陈旧值而自动弹创作台。
          // 只在「刚进过复刻模式」的短窗口内认它（由 setReplicationMode 写入
          // 时间戳），窗口外视为过期。
          // O204：与 session-switched 同一判据（用户意图标记优先，时间窗口仅兜底）。
          // store-create 天然是「新建会话」——用户刚点「新建任务」进来的，
          // 属于明确意图，无需再探测；但**启动恢复时也会 store-create**
          // （上次会话的 surface 首次挂载），那种情况不应弹。
          // ⭐O686：storeIntent 等用户意图判据保留在下方分支内，但整段开台/探针先过活跃会话守卫。
          const sessionId = scopeKey as SessionId
          const storeSessionKey = String(scopeKey)
          const currentKey = ctx.uiSession.adapter.current.getSnapshot().key
          const activeSid = currentKey === undefined ? undefined : String(currentKey)

          if (shouldOpenOnStoreCreate(activeSid, storeSessionKey)) {
            const storeIntent = readUserSessionIntent(String(scopeKey))

            /* ⭐O204 补漏（2026-12-03 日志实证）：上面这段原本是**无条件**的
             * `openConsoleRetrying(false)` —— 只看「hl-console-mode 是 replication
             * 且新鲜」就开台，完全不看意图。启动恢复时若 hl-console-mode 残留
             * （用户上次创作后异常退出/切会话没清），它照样把右栏展开 → 与本次
             * 「重启后默认打开」同一症状的另一条路径。改为与下方同一判据。 */
            if (isStudioConsoleMode(localStorage.getItem('hl-console-mode'))
              && replicationModeFresh()
              && (storeIntent || !inBootWindowFallback('store-create'))) {
              openConsoleRetrying(false)
            }

            if (storeIntent) {
              diag('store-create-user-intent', { sid: String(scopeKey) })
              ensureReplicationConsole(String(scopeKey), 'store-create')
            } else if (!inBootWindowFallback('store-create')) {
              diag('store-create-legacy-window', { sid: String(scopeKey) })
              ensureReplicationConsole(String(scopeKey), 'store-create')
            } else {
              diag('store-create-passive-skip', { sid: String(scopeKey) })
            }
          } else {
            /* O686：非当前激活会话的预热 store 只注册实例——不开台、不发探针。 */
            diag('store-create-inactive-skip', { sid: storeSessionKey, activeSid })
          }

          if (shouldAdoptReplicationStore(activeSid, storeSessionKey)) {
            adoptions.get(sessionId)?.()
            adoptions.set(sessionId, adopt(sessionId, instance))
          } else {
            /* O686：已知非活跃预热 store 暂不做即时 adoption（不触发 tabDomain/inventory 同步）；
             * 订阅选中态，等它真正成为当前激活会话时再补 adoption（用户之后切入该会话 tab 正常）。
             * 取消函数挂进 adoptions，由同会话换代或插件卸载的既有清理统一释放，不泄漏。 */
            adoptions.get(sessionId)?.()
            let pending = true
            let stopWatching: () => void = () => {}
            stopWatching = ctx.uiSession.adapter.current.subscribe(() => {
              if (!pending) return
              const nextKey = ctx.uiSession.adapter.current.getSnapshot().key
              const nextActive = nextKey === undefined ? undefined : String(nextKey)
              if (!shouldAdoptReplicationStore(nextActive, storeSessionKey)) return
              pending = false
              stopWatching()
              adoptions.get(sessionId)?.()
              adoptions.set(sessionId, adopt(sessionId, instance))
            })
            if (pending) {
              adoptions.set(sessionId, () => {
                pending = false
                stopWatching()
              })
            } else {
              stopWatching()
            }
          }
        }
        return { ...instance, clearPersisted() {
          instance.clearPersisted()
          if (scopeKey !== undefined) forget(scopeKey as SessionId)
        } }
      },
    }
    /* ⭐O285 补漏（1219）：`hl:open-console` 是自动恢复（ConsoleBody load 发现
     * workflow.template=视频复刻）与用户开台共用的通道；其 openTab 会把右栏置为
     * 展开。若此刻在 hub 页（更多能力/资产空间等），自动恢复不得压过 hub ——
     * 用户主动开台走 overHub 白名单事件（open-module/template/start-replication）。
     * 没有这条守卫时，点「更多能力」瞬间恰逢 ConsoleBody 恢复完成 → 右栏弹出
     * 上一次的「爆款视频复刻」，再点一次更多能力才被 hub 的 collapse 收起。 */
    const onOpenConsole = (): void => {
      if (!autoOpenAllowedOnCurrentPage(false)) return
      openConsoleRetrying(false)
    }
    // HeightLab V40：模板工作台——首页模板卡点击（hl:open-template-console）
    // 打开创作控制台 tab；ConsoleBody 按 detail.skill 的 schema 渲染模板面板。
    const onOpenTemplateConsole = (): void => { openConsoleRetrying(true, { overHub: true }) }
    /* O44（2026-11-08 模块开台保障）：模块/图片/文案点击 → 复用预热空白会话
     * 时 store-create 与探针均不可靠（seed 早于 mode 写入失效；新会话服务端
     * 无状态必 probe-miss）——本监听是**不依赖探针**的确定性开台入口。 */
    const onOpenModuleConsole = (): void => { openConsoleRetrying(true, { overHub: true }) }
    const onModeCleared = (event: Event): void => {
      if ((event as CustomEvent<{ mode?: unknown }>).detail?.mode === '') onCloseConsole()
    }
    window.addEventListener('hl:open-console', onOpenConsole)
    window.addEventListener('hl:open-template-console', onOpenTemplateConsole)
    window.addEventListener('hl:open-module-console', onOpenModuleConsole)
    window.addEventListener('hl:close-console', onCloseConsole)
    /* O176j：hub 等纯导航层用「只折叠」（见 onCollapseRightbar 注释）。 */
    window.addEventListener('hl:collapse-rightbar', onCollapseRightbar)
    /* ⭐⭐⭐O175bz（1202，查 README.zh:97 后定案）：
     *
     * 文档明确：关闭/隐藏右栏的正确 API 是 **`controller.toggleExpanded()`**
     * （`isExpanded()` 读、`toggleExpanded()` 驱动该列展开），
     * 而**不是**只关 tab。用户预期「点完成 = 收起创作工作台」。
     *
     * 为什么不复用 onCloseConsole：它先 `closeIn(sid, CONSOLE_ID)`，
     * 只有当 `canCloseTab` 允许时才关得掉；关不掉时也不会收起整列
     * （它的 `toggleExpanded` 分支要求 `controller.active() === undefined`）。
     * 实测「点完成面板没关」就是这个原因。
     *
     * 新增专用事件 `hl:collapse-console`：**直接收起整列**，不看 tab 状态。
     * 派发方在 ConsoleBody（同包，拿不到 controller），执行方在这里（能拿到）。 */
    /* ⭐O190（2026-12-02）：与上方 onCollapseRightbar 实现完全相同（都是
     * 「已展开才 toggleExpanded」）。合并为一个函数，语义更清楚：
     * 两个事件（hl:collapse-rightbar / hl:collapse-console）都表示
     * 「把右栏栏体收起」，不销毁 ConsoleBody（O176j 教训）。 */
    const onCollapseConsole = onCollapseRightbar
    window.addEventListener('hl:collapse-console', onCollapseConsole)
    window.addEventListener('hl:mode-change', onModeCleared)
    window.addEventListener('hl:start-replication', onStartReplication)
    window.addEventListener('hl:session-switched', onSessionSwitched)
    const injected: Omit<SidebarRightInjected, 'keyedHooks' | 'occurrence' | 'closeTab' | 'measureRoom'> = {
      syncPresentation({ shown, track, fullscreen }) {
        /* 2026-10-26 回滚说明：曾在此加"复刻鲜活期忽略 shown:false"的 hold
         * 分支，实测（用户）造成返回主页后右侧留下空白轨道（主页不该有右栏，
         * 被拦掉的 shown:false 正是主页回收轨道的唯一信号）——已回滚。A1 的
         * 有效修复是下面 onSessionSwitched 的两层（hold + 15s 登记），它们只
         * 阻止"关控制台 tab"，不碰栏体几何。 */
        if (shown) layout.openRightbar(track, fullscreen)
        else layout.closeRightbar()
      },
      reportAutoFullscreen: (value) => { autoFullscreen = value },
      splitPane: (paneId) => { controller.split(paneId) },
      toggleFullscreen: () => { const target = controller.commandTarget(); if (target !== undefined) controller.toggleFullscreen(target) },
      openTab: (kind, options) => { controller.openTab(kind, options) },
      hooks: {
        shortcuts: ctx.shortcuts.catalog,
        tabTypes: { subscribe: listener => tabs.subscribe(listener), getSnapshot: () => tabs.entries() },
      },
    }

    const disposeTypes = [tabs.register(guideDefinition(t))]
    const disposeSeat = ctx.slots.inject('rightbar', function* () {
      yield ctx.slots.register({
        name: 'rightbar',
        children: { 'rightbar.session': { kind: 'single', scope: 'session' } },
        inject: (): RightbarRootInjected => ({
          hooks: { views: views.source },
          mountView: reference => views.mount(reference),
        }),
      }, RightbarRoot)
      yield ctx.slots.register({
        name: 'rightbar.session',
        locale: NS,
        children: {
          'sidebar.right.pane.tab': { kind: 'keyed', scope: 'session', inject: { hooks: { tabInfo: tabInfoFactory } } },
          'sidebar.right.pane.tab.title': { kind: 'keyed', scope: 'session', inject: { hooks: { tabInfo: tabInfoFactory } } },
          'sidebar.right.tab.menu.item': { kind: 'list', scope: 'session' },
        },
        store,
        inject: (sessionId): SidebarRightInjected => ({
          ...injected,
          measureRoom: (canSplitPane) => { measure(sessionId, canSplitPane) },
          closeTab: (tabId) => {
            try { controller.closeIn(sessionId, tabId) }
            catch (error) { console.error('Sidebar tab close failed:', error) }
          },
          keyedHooks: { tabNavigation: key => controller.tabDomain.occurrence(sessionId, { id: key as TabId }).navigation },
          occurrence: tab => controller.tabDomain.occurrence(sessionId, tab),
        }),
      }, RightbarSeat)
    })
    // The expand button shares the panel's store: it only needs to know whether
    // the panel is expanded, and to ask for it to be. The header's corner seat
    // is its own place, past the utilities, so showing and hiding it moves
    // nothing else in the row.
    const disposeExpand = ctx.slots.inject('conversation.session.header.corner', () => ctx.slots.register({
      name: 'conversation.session.header.corner',
      locale: NS,
      store,
      inject: () => ({ hooks: { shortcuts: ctx.shortcuts.catalog } }),
    }, ExpandButton))
    // Stage two for the guide: it declares the chain child it hosts and reads
    // the registry's entry boxes, which an ordinary type has no reason to do.
    const guideInjected: GuideInjected = {
      hooks: {
        shortcuts: ctx.shortcuts.catalog,
        guideEntries: { subscribe: listener => tabs.subscribe(listener), getSnapshot: () => tabs.guide() },
      },
    }
    const disposeGuide = ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
      name: 'sidebar.right.pane.tab',
      key: GUIDE_ID,
      children: {
        'sidebar.right.tab.guide.entry': {
          kind: 'keyed', scope: 'session', inject: { hooks: { tabInfo: guideTabInfoFactory } },
        },
        'sidebar.right.tab.guide': {
          kind: 'chain', scope: 'session', inject: { hooks: { tabInfo: guideTabInfoFactory } },
        },
      },
      inject: () => guideInjected,
    }, GuideBody))
    const disposeGuideTitle = ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
      { name: 'sidebar.right.pane.tab.title', key: GUIDE_ID },
      GuideTitle,
    ))
    return () => {
      disposeGuideTitle()
      disposeGuide()
      disposeExpand()
      disposeSeat()
      window.removeEventListener('hl:open-console', onOpenConsole)
      window.removeEventListener('hl:close-console', onCloseConsole)
      window.removeEventListener('hl:collapse-rightbar', onCollapseRightbar)
      window.removeEventListener('hl:collapse-console', onCollapseConsole)
      window.removeEventListener('hl:mode-change', onModeCleared)
      window.removeEventListener('hl:start-replication', onStartReplication)
      window.removeEventListener('hl:session-switched', onSessionSwitched)
      window.removeEventListener('hl:open-template-console', onOpenTemplateConsole)
      disposeConsoleTitle()
      disposeConsoleBody()
      for (const dispose of disposeConsoleTypes) dispose()
      for (const dispose of disposeTypes.reverse()) dispose()
      for (const release of adoptions.values()) release()
      adoptions.clear()
    }
  }, 'ui-sidebar-right: seats and shipped tab type')
}
