/**
 * Sidebar shell: column geometry and global panel navigation.
 * Collapse is a slide plus crossfade:
 * content freezes at its expanded width (inline style) and fades out in place
 * while the sliding column (AppFrame grid tracks) clips it — nothing reflows
 * mid-slide. At settle the wide-only content unmounts and the upper
 * controls enter the 56px rail from the same horizontal offset (one icon each,
 * same top-down order) on one fade that ends with the slide. The bottom-pinned
 * settings control only fades. The workspace/session browsing region between
 * global panel rows and the foot is the `sidebar.workspaces` registrant's,
 * and the foot holds `sidebar.settings` plus `sidebar.footer.action`; the shell
 * hands them the wide flag (plus an expand request callback for the browser).
 *
 * The column also owns whether the scroll regions nested in it draw a
 * scrollbar at all: the shell tracks the pointer and rebinds ui-theme's
 * scrollbar indirection away while it is elsewhere, so a list the user is not
 * pointing at carries no bar.
 */
import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
// HeightLab（2026-10-17 用户拍板）：侧栏自建行图标统一到原生 panelRow 的
// OutlineRegular 系列——基准是「插件·技能」(IconPluginPinwheelOutlineRegular)
// 与「自动化任务」(IconClockOutlineRegular)：同线条粗细、同视觉重量、同尺寸。
// 原实现「视频创作」用实心 IconSparkleRegular、「资产中心」用
// IconLibraryStroke16（不同族），折叠后三项观感明显不一致。
import {
  IconBrowseOutlineRegular, IconGaugeOutlineRegular, IconNewChatOutlineRegular, IconShareOutlineRegular,
  IconPlanOutlineRegular, IconWorkspaceTreeOutlineRegular, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import {
// HeightLab V31：创意灵感一级入口暂时隐藏（首页输入框下方的视频模板网格
// 已承接其职责，对标 MiniMax Design）。回滚：取消下面数组里 inspiration
// 行与第 25 行 import 中的 IconInspirationStroke16 注释即可。
// IconInspirationStroke16,
// IconPanelLeftStroke16,  // O229：已改用右侧栏同款 IconPanelLeftOutlineRegular（保留导出供其他处使用）
// IconAutomationStroke16,  // HeightLab 2026-10-16：自建「自动化」入口取消（原生自动化任务承接），随条目一并停用
} from './sidebar-icons.tsx'
import { HlModeSwitcher } from './hl-mode.tsx'
import { IconPanelLeftOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  SidebarPanelMetadata, SidebarRootComponentProps, SidebarRootInjected, SidebarSectionOwnerProps,
} from './contract/slots.ts'
import css from './SidebarRoot.module.css'

/** Wide-content unmount delay; matches the 150ms wide-content fade-out. */
const COLLAPSE_SETTLE_MS = 150

/**
 * How long the column's scrollbars stay drawn after the pointer leaves it.
 * The bar is a pointer affordance here, and hiding it on the leave event
 * itself makes it blink out while the pointer is only crossing the column's
 * edge — on the way to the conversation, or around a portalled menu.
 */
const SCROLLBAR_LINGER_MS = 2000

/** Format complete-build metadata for the local brand badge. */
function localBuildVersion(): string | undefined {
  const version = process.env.DSH_CLIENT_VERSION
  if (version === undefined) return undefined
  const commit = process.env.DSH_CLIENT_COMMIT_HASH
  return version
    + (commit === undefined ? '' : `-${commit}`)
    + (process.env.DSH_CLIENT_GIT_DIRTY === 'true' ? '-dirty' : '')
}

type PanelRowProps =
  Pick<SidebarPanelMetadata, 'id' | 'label'>
  & Pick<SidebarSectionOwnerProps, 'wide'>
  & Pick<PropsRuntime<'sidebar'>, 'usePanelInfo'>
  & Pick<InjectFace<SidebarRootInjected>, 'selectPanel'>
  & PropsRenderSlots<'sidebar.panellist'>

/** Each panel row subscribes only to its own selection state. */
function PanelRow({ id, label, wide, usePanelInfo, selectPanel, renderSlot }: PanelRowProps) {
  const active = usePanelInfo(info => info.activePanelId === id)
  return (
    <Tooltip label={label} delayMs={500} disabled={wide}>
      <button
        type="button"
        className={clsx(css.panelRow, active && css.panelActive)}
        aria-label={label}
        aria-current={active ? 'page' : undefined}
        onClick={() => { selectPanel(id) }}
      >
        <span className={css.panelGlyph} aria-hidden="true">
          {renderSlot('sidebar.panellist', { size: wide ? 16 : 18, active }, { only: id })}
        </span>
        {wide && (
          <span className={clsx(css.panelTitle, css.wide)}>
            {label}
          </span>
        )}
      </button>
    </Tooltip>
  )
}

/**
 * Render the sidebar column shell.
 * @param props - composed slot props (runtime share + injected callbacks, contract/slots.ts).
 * @returns the sidebar element tree.
 */
export function SidebarRoot({
  collapsed,
  width,
  startSession,
  toggleSidebar,
  selectPanel,
  usePanels,
  usePanelInfo,
  t,
  renderSlot,
}: SidebarRootComponentProps) {
  const panels = usePanels(snapshot => snapshot)
  // Wide content stays mounted while the collapse animates (fading via
  // .collapsed .wide), unmounts at settle, and remounts right away on expand.
  const [settled, setSettled] = useState(collapsed)
  // HeightLab V26e：hl:start-replication 的消费方已迁移至 ui-workspace
  // （openWorkspace beforeOpen 精确时机：设置复刻模式标记+广播会话就绪），
  // 本组件不再监听——避免与 ui-workspace 路径双重创建会话。

  useEffect(() => {
    if (!collapsed) { setSettled(false); return }
    const timer = window.setTimeout(() => { setSettled(true) }, COLLAPSE_SETTLE_MS)
    return () => { window.clearTimeout(timer) }
  }, [collapsed])
  /* ── ⭐⭐O231（2026-12-03 用户）悬浮唤出时**必须按宽态渲染** ─────────────
   *
   * 现象（第一版实测截图）：鼠标移入左边缘，浮层滑进来了，但里面只有**图标**，
   * 没有菜单文字 —— 因为 `collapsed` 还是 true，`wide` 为 false，
   * 渲染走的是 rail 分支。
   *
   * 修法：读 AppFrame 打在 `<html>` 上的 `data-hl-sidebar-flyout` 标记，
   * 为 true 时强制按宽态渲染（与真展开的视觉完全一致）。
   *
   * 为什么用 DOM 标记而不是 props/context：
   *   浮层状态在 ui-layout 的 AppFrame 里（它才知道鼠标在不在感应带），
   *   而 SidebarRoot 在 ui-sidebar 包 —— 跨包传 props 要改两层契约。
   *   一个 data 属性 + MutationObserver 是最小改动面。
   * ⛔ 不要在 SidebarRoot 里自己监听 pointermove —— 感应带属于 layout 层，
   *   两边各判一次必然不一致（一个说开一个说关）。 */
  const [flyoutOpen, setFlyoutOpen] = useState(false)
  useEffect(() => {
    /* 主通道：ui-layout 派发的 hl:sidebar-flyout 事件。
     * 兜底：<html> 上的 data 属性（纯 CSS 场景/事件丢失时）。 */
    const readAttr = (): void => {
      setFlyoutOpen(document.documentElement.hasAttribute('data-hl-sidebar-flyout'))
    }
    const onFlyout = (e: Event): void => {
      const open = (e as CustomEvent<{ open?: boolean }>).detail?.open === true
      setFlyoutOpen(open)
    }
    readAttr()
    window.addEventListener('hl:sidebar-flyout', onFlyout)
    const observer = new MutationObserver(readAttr)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-hl-sidebar-flyout'],
    })
    return () => {
      window.removeEventListener('hl:sidebar-flyout', onFlyout)
      observer.disconnect()
    }
  }, [])
  const wide = !collapsed || !settled || flyoutOpen

  // Freeze the content at its expanded width while it fades out (collapsed
  // && wide): the sliding column then clips it instead of reflowing it. The
  // rail layout (.collapsed styles) only applies once the fade settles.
  const lastWideWidth = useRef(width)
  if (!collapsed) lastWideWidth.current = width

  // Rail-in only crossfades a live collapse: a refresh straight into the
  // collapsed state renders the rail statically (no delay-hidden icons).
  const everWide = useRef(!collapsed)
  if (!collapsed) everWide.current = true

  // Scrollbars in the column follow the pointer (.quietBars rebinds them
  // away): drawn while it is inside, and for SCROLLBAR_LINGER_MS after it
  // leaves. A pointer that returns within that window cancels the pending
  // hide rather than restarting from a hidden bar.
  const column = useRef<HTMLDivElement>(null)
  const [pointerInside, setPointerInside] = useState(false)
  // HeightLab（2026-10-17）：自建 hub 行（视频创作/资产中心）的选中态跟踪——
  // 与原生 panelActive 同款反馈；关闭 hub/新会话/点面板行时清除。
  const [activeHub, setActiveHub] = useState<string | null>(null)
  /* N18（0.5.7 实验室 Dock）：一级菜单收纳实验性工具入口（首个=智能剪辑台）。
   * 回滚开关：SHOW_FILM_STUDIO_ROW=1 恢复剪辑台独立一级行。 */
  const showFilmStudioRow = (() => {
    try { return window.localStorage.getItem('SHOW_FILM_STUDIO_ROW') === '1' } catch { return false }
  })()
  /* O44（2026-11-08 用户拍板）：实验室不再用 Dock 抽屉——与 hub 一级行完全
   * 同款语义（pending hub + hl:open-hub {page:'lab'}），打开实验室整页
   * （插件·技能同款布局：彩色渐变图标 + 行式卡片 + 分组标题）。 */
  const openLabHub = (): void => {
    ;(window as unknown as { __hlPendingHub?: string | null }).__hlPendingHub = 'lab'
    setActiveHub('lab')
    window.dispatchEvent(new CustomEvent('hl:open-hub', { detail: { page: 'lab' } }))
    /* O44（2026-11-09 双高亮修复）：selectPanel(null) 清原生面板行的选中态
     * （activePanelId 残留会导致「专家·技能·连接」+「更多能力」双高亮），
     * 放在事件派发**之后**——React 18 同批提交（外部 store 与 state 同帧），
     * 不产生「先卸面板露首页」的中间帧。 */
    selectPanel(null)
  }
  const lingerTimer = useRef<number | undefined>(undefined)
  const armLinger = (): void => {
    if (lingerTimer.current !== undefined) return
    lingerTimer.current = window.setTimeout(() => {
      lingerTimer.current = undefined
      setPointerInside(false)
    }, SCROLLBAR_LINGER_MS)
  }
  const cancelLinger = (): void => {
    window.clearTimeout(lingerTimer.current)
    lingerTimer.current = undefined
  }
  // Leaving is decided by the column's BOX, not by DOM containment, and only
  // while the bars are drawn. ui-settings renders its full-viewport panel as a
  // fixed-position DESCENDANT of this column, so a pointer moved onto that
  // panel — or onto the conversation once it closes — fires no `pointerleave`
  // here, and the bars would stay drawn over a column nobody is pointing at.
  // The element's own leave stays as the one signal geometry cannot give: a
  // pointer that leaves the window emits no further moves.
  useEffect(() => {
    const onCloseHub = (): void => { setActiveHub(null) }
    window.addEventListener('hl:close-hub', onCloseHub)
    /* O44：实验室整页的「自动化任务」卡 → 原生面板（hub 关闭 + selectPanel）。
     * 面板页自身无法拿到 layout 服务，由本组件把窗口事件转成 selectPanel——
     * 与下方「更多能力」图标转发的既有模式相同。 */
    const onOpenPanel = (event: Event): void => {
      const panelId = (event as CustomEvent<{ panelId?: unknown }>).detail?.panelId
      if (typeof panelId !== 'string' || panelId === '') return
      setActiveHub(null)
      selectPanel(panelId as never)
    }
    window.addEventListener('hl:open-panel', onOpenPanel)
    /* ── O217（2026-12-03 用户实测「点击使用技能还是没有任何反应」的真根因）──
     *
     * 技能中心挂在「专家与技能」这个**原生 panel** 里（不是 hub 覆盖层）。
     * 它的「使用」按钮原来派发 `hl:close-hub` —— 那个事件只清 hub 覆盖层，
     * 对原生 panel 完全无效 → 面板不关 → 底下的聊天页 InputBar 不挂载
     * → `hl:fill-draft` 派发了却没人接收（实测：窗口级监听器收到事件，
     *   但 `[data-composer-seat]` 不存在、contenteditable 数量 = 0）。
     *
     * 修法：加一个语义明确的「关闭原生面板」事件，由本组件（唯一持有
     * selectPanel 能力的地方）转成 selectPanel(null)。
     * ⛔ 不复用 hl:open-panel 传空串 —— 那个 handler 会拒绝空值（守卫
     *   `panelId === ''` 时 return），语义也不清晰。 */
    const onClosePanel = (): void => {
      setActiveHub(null)
      selectPanel(null)
    }
    window.addEventListener('hl:close-panel', onClosePanel)
    return () => {
      window.removeEventListener('hl:close-hub', onCloseHub)
      window.removeEventListener('hl:open-panel', onOpenPanel)
      window.removeEventListener('hl:close-panel', onClosePanel)
    }
  }, [])

  // HeightLab（2026-10-19）：底部「更多能力」图标要打开插件面板。那个按钮在
  // HeightLabAccountFoot 里（ui-settings-general），拿不到 layout 服务，因此
  // 由本组件把窗口事件转成 selectPanel —— selectPanel 就在本组件 props 里。
  useEffect(() => {
    const onOpenPanel = (event: Event): void => {
      const panel = (event as CustomEvent<{ panel?: unknown }>).detail?.panel
      if (typeof panel !== 'string' || panel === '') return
      setActiveHub(null)
      selectPanel(panel as Parameters<typeof selectPanel>[0])
    }
    window.addEventListener('hl:open-panel', onOpenPanel)
    return () => { window.removeEventListener('hl:open-panel', onOpenPanel) }
  }, [selectPanel])

  // HeightLab C 组（2026-10-30）：Agent 工具 heightlab_new_chat 的执行通道
  // ——与「新会话」按钮完全同款（清控制台模式标记 + 清 hub/面板 + startSession）。
  useEffect(() => {
    const onNewChat = (): void => {
      window.localStorage.removeItem('hl-console-mode')
      window.dispatchEvent(new CustomEvent('hl:mode-change', { detail: { mode: '' } }))
      setActiveHub(null)
      selectPanel(null)
      startSession()
    }
    window.addEventListener('hl:new-chat-request', onNewChat)
    return () => { window.removeEventListener('hl:new-chat-request', onNewChat) }
  }, [selectPanel, startSession])

  useEffect(() => {
    if (!pointerInside) return
    const onMove = (event: PointerEvent): void => {
      const rect = column.current?.getBoundingClientRect()
      /* v8 ignore next -- the listener only exists while the column is mounted and revealed. */
      if (rect === undefined) return
      const inside = event.clientX >= rect.left && event.clientX < rect.right
        && event.clientY >= rect.top && event.clientY < rect.bottom
      if (inside) cancelLinger()
      else armLinger()
    }
    document.addEventListener('pointermove', onMove)
    return () => {
      document.removeEventListener('pointermove', onMove)
      cancelLinger()
    }
  }, [pointerInside])

  const buildVersion = localBuildVersion()

  return (
    <div
      ref={column}
      className={clsx(
        css.root, !wide && css.collapsed, !wide && everWide.current && css.railIn,
        /* ── ⭐⭐O231（2026-12-03）**fading 只用于折叠动画，不用于浮层唤出** ──
         *
         * 现象（实测）：鼠标移入左边缘，浮层灰底滑进来了、`hasText` 也能查到
         * 文字，但**屏幕上什么都看不到** —— 因为 `.fading > *` 把子元素
         * `opacity: 0` 了。
         *
         * 根因：条件是 `collapsed && wide`。浮层唤出让 `wide` 变 true
         * （为了让侧栏按宽态渲染菜单文字），于是同时命中了 `fading` ——
         * 但 fading 的语义是「折叠动画过程中把内容淡出」，浮层是**要显示**的。
         *
         * 修法：把 `flyoutOpen` 排除在 fading 之外。
         * ⛔ 不要改成 `!collapsed && css.fading` —— 那会丢掉折叠动画。
         * ✅ 判据保持「折叠中 + 宽态 + **且不在浮层唤出中**」。 */
        collapsed && wide && !flyoutOpen && css.fading, !pointerInside && css.quietBars,
      )}
      style={wide ? { width: collapsed ? lastWideWidth.current : width } : undefined}
      onPointerEnter={() => {
        cancelLinger()
        setPointerInside(true)
      }}
      onPointerLeave={() => { armLinger() }}
    >
      <div className={css.logoRow}>
        {/* Expanded, the brand doubles as a New Session shortcut; the
            collapsed rail's logo is the expand toggle below instead. */}
        {wide && (
          <button
            type="button"
            className={clsx(css.brand, css.wide)}
            aria-label={t('session.new.label')}
            onClick={() => {
            // HeightLab 2026-09-19：普通创作入口清除控制台模式标记。
              window.localStorage.removeItem('hl-console-mode')
              window.dispatchEvent(new CustomEvent('hl:mode-change', { detail: { mode: '' } }))
              startSession()
            }}
          >
            <span className={css.brandIdentity} aria-hidden="true">
              <span className={css.brandMark}>
                {/* HeightLab 2026-08-26：黑色胶囊 PNG（透明底），随 build:web
                    进 public→dist；暗色主题由 CSS invert 转白。 */}
                {renderSlot('sidebar.brand.mark', { size: 20 }, { fallback: <img src="/heightlab-logo.png" alt="" width={20} height={20} draggable={false} style={{ width: 20, height: 20, objectFit: 'contain' }} /> })}
              </span>
              <span className={css.brandName}>
                {renderSlot('sidebar.brand.name', {}, {
                  fallback: buildVersion === undefined
                    ? <span className={css.fallbackBrandName}>HEIGHTLAB</span>
                    : (
                      <span className={css.localBuildBrand}>
                        <span className={css.localBuildTitle}>HEIGHTLAB</span>
                        <span className={css.buildVersion}>{buildVersion}</span>
                      </span>
                    ),
                })}
              </span>
            </span>
          </button>
        )}
        {/* Rail resting state is the whale mark; hovering swaps in the panel
            icon (the expand affordance, figma sidebar-hover flow). */}
        <Tooltip label={collapsed ? t('toggle.open') : t('toggle.collapse')} delayMs={500}>
          <button
            type="button"
            className={clsx(css.iconButton, css.toggle)}
            aria-label={collapsed ? t('toggle.open') : t('toggle.collapse')}
            onClick={() => { toggleSidebar() }}
          >
            {!wide && (
              <span className={css.railMark} aria-hidden="true">
                {/* HeightLab 2026-08-26：折叠态胶囊 fallback，同款黑 PNG。 */}
                {renderSlot('sidebar.brand.mark', { size: 24 }, { fallback: <img src="/heightlab-logo.png" alt="" width={24} height={24} draggable={false} style={{ width: 24, height: 24, objectFit: 'contain' }} /> })}
              </span>
            )}
            {/* Rail icons render at 18 (figma rail spec); expanded keeps the glyph-native sizes. */}
            {/* ── ③ O229（2026-12-03 用户截图实据）「左右侧边栏的按钮，你看截图
             * 并没有一致啊。」
             *
             * 上一轮我只改了**容器**（radius 50%→8px、padding 0→6px），
             * 但**图标本身**两边不是同一个：
             *
             *   左侧 IconPanelLeftStroke16（本文件自定义）
             *     · 外框 rx=2.5（更圆）
             *     · 左侧竖条 rect width=2.75 **fill 实心**（粗）
             *   右侧 IconPanelLeftOutlineRegular（DSH 原生）
             *     · 外框 rx=2（更方）
             *     · 左侧竖条是**描边**（细）
             *
             * 用户看到的「细线 vs 粗线」正是这个实心/描边的差别。
             * 修法：**直接用右侧栏同一个图标组件**（同源 = 永远一致，
             * 不用手工对齐两个手绘 SVG 的 rx/stroke 参数）。
             * ⛔ 不要再去微调 IconPanelLeftStroke16 的数值 —— 手工对齐
             *   两个独立 SVG 必然再次漂移。 */}
            <IconPanelLeftOutlineRegular className={css.panelIcon} />
          </button>
        </Tooltip>
      </div>

      {/* HeightLab 2026-08-28（企业版 M3）：营销|办公切换在「新建任务」**上方**，
          仅企业账号渲染；新建任务等其余内容自然下移。
          2026-09-15：迁移时此块被错放到新建任务之后（顺序搬反），此处按稳定线归位。 */}
      {wide && <HlModeSwitcher />}

      {/* HeightLab 2026-10-17：「技能」一级入口并入插件面板（插件·技能合并页，
          页内「技能」标签承载技能中心）；本行删除，入口保留在 git 历史。 */}

      {/* HeightLab V24b：视频创作一级页点「爆款复刻」→ 在这里执行真正的
          进入动作（startSession 在本组件手里；ConversationRoot 只负责关 Hub）。 */}
      {/* handled in useEffect below */}

      {/* HeightLab（2026-10-17 用户拍板）：自建一级行（新建任务/视频创作/资产中心）
          与原生面板行（插件·技能/自动化任务）合并进同一 panelList 容器——
          同款 .panelRow 结构/间距/悬停/选中（panelActive），UI 与反馈完全一致。
          hub 行激活态由 activeHub 跟踪（hl:close-hub / 新会话 / 面板行点击时清除）。 */}
      <nav className={css.panelList} aria-label={t('panels.label')}>
        {(() => {
          const hubRows: readonly { key: string; label: string; Icon: typeof IconPlanOutlineRegular; page: string }[] = [
            /* O44（2026-11-08 用户拍板侧栏 7→5）：「视频创作」→「创作中心」
             * → 2026-11-09 用户拍板再改「场景创作」（文案/图片/视频/文档四
             * 分页容器；key 'video-studio' 不动零风险）；「资产中心」→
             * 「资料与知识」→ 同日再改「资产空间」（key 'library' 不动零
             * 风险；素材+知识库都在这一个空间里）。 */
            /* O131（2026-11-28 用户拍板）：侧栏「场景创作」入口**隐藏**——主页
             * 输入框下方已有八项创作入口（爆款复刻/口播/带货/Vlog/小红书/电商图/
             * 海报/PPT），侧栏入口重复。仅隐藏入口：页面/路由/主页卡片点击链路
             * 全部保留。回滚=取消下行注释。
            { key: 'video-studio', label: '场景创作', Icon: IconPlanOutlineRegular, page: 'video-studio' },
            */
            /* O49（2026-11-10 用户拍板，第二次修正）：运营面板**放在场景创作下方**
             * ——创作是主线，运营是「做完之后看数据」的下游动作，顺序符合使用心智。
             * 2026-11-14 用户拍板换图标：IconDataOutlineRegular 主体是 fill 实心
             * 画法（邻居全是 1px 线稿），观感显重显挤；改 IconGaugeOutlineRegular
             * （仪表盘线稿，同 16 网格/同笔画体系，「运营=仪表」语义直接）。 */
            { key: 'ops', label: '运营面板', Icon: IconGaugeOutlineRegular, page: 'ops' },
            // N18（2026-11-07 用户拍板）：剪辑台一级入口隐藏，收纳进「实验室」Dock
            //（不删除；回滚开关 = localStorage SHOW_FILM_STUDIO_ROW=1 恢复本行）。
            ...(showFilmStudioRow ? [{ key: 'film-studio', label: '智能剪辑台', Icon: IconBrowseOutlineRegular, page: 'film-studio' }] : []),
            { key: 'library', label: '资产空间', Icon: IconWorkspaceTreeOutlineRegular, page: 'library' },
            /* O81 R3（2026-11-22 用户拍板）：共享空间=主区独立面板入口（像
               运营面板；WorkBuddy 同款形态），不占侧栏 tab。 */
            { key: 'shared-space', label: '共享协作', Icon: IconShareOutlineRegular, page: 'shared-space' },
          ]
          return (
            <>
              <Tooltip label={t('session.new.label')} delayMs={500} disabled={wide}>
                <button
                  type="button"
                  className={css.panelRow}
                  aria-label={t('session.new.label')}
                  onClick={() => {
                    // HeightLab 2026-09-19：普通创作入口清除控制台模式标记。
                    window.localStorage.removeItem('hl-console-mode')
                    // O44（2026-11-08 补）：模块/模板状态也要清——实测只清
                    // hl-console-mode 时 sessionStorage 残留（hl-module-console /
                    // hl-template-console），用户之后手动打开创作控制台会恢复成
                    // 上次的模块/模板面板而非默认控制台。
                    try {
                      window.sessionStorage.removeItem('hl-module-console')
                      window.sessionStorage.removeItem('hl-template-console')
                    } catch { /* 非致命 */ }
                    window.dispatchEvent(new CustomEvent('hl:mode-change', { detail: { mode: '' } }))
                    setActiveHub(null)
                    selectPanel(null)
                    startSession()
                  }}
                >
                  <span className={css.panelGlyph} aria-hidden="true">
                    <IconNewChatOutlineRegular size={wide ? 16 : 18} />
                  </span>
                  {wide && <span className={clsx(css.panelTitle, css.wide)}>{t('session.new')}</span>}
                </button>
              </Tooltip>
              {hubRows.map(({ key, label, Icon, page }) => {
                const active = activeHub === key
                return (
                  <Tooltip key={key} label={label} delayMs={500} disabled={wide}>
                    <button
                      type="button"
                      className={clsx(css.panelRow, active && css.panelActive)}
                      aria-label={label}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => {
                        // hub 页先记 pending，供 ConversationRoot 挂载后消费。
                        ;(window as unknown as { __hlPendingHub?: string | null }).__hlPendingHub = page
                        setActiveHub(key)
                        // 2026-10-20 用户拍板：剪辑台要「左影片、右侧边对话」。
                        // 覆盖层只占左侧，右边保持 Chat 视图不动——所以这里
                        // 不切视图、不清会话，天然就是同一段对话。
                        selectPanel(null)
                        window.dispatchEvent(new CustomEvent('hl:open-hub', { detail: { page } }))
                      }}
                    >
                      <span className={css.panelGlyph} aria-hidden="true">
                        <Icon size={wide ? 16 : 18} />
                      </span>
                      {wide && <span className={clsx(css.panelTitle, css.wide)}>{label}</span>}
                    </button>
                  </Tooltip>
                )
              })}
            </>
          )
        })()}
        {panels.map(({ id, label }) => (
          <PanelRow
            key={id}
            id={id}
            label={label}
            wide={wide}
            usePanelInfo={usePanelInfo}
            selectPanel={(id) => { setActiveHub(null); selectPanel(id) }}
            renderSlot={renderSlot}
          />
        ))}
        {/* N18（0.5.7 用户拍板）：一级菜单末位=「实验室」——程序坞式收纳实验工具。
            图标/字号/间距与 panelRow 完全同款；点击弹出玻璃 Dock。 */}
        <Tooltip label="更多能力" delayMs={500} disabled={wide}>
          <button
            type="button"
            className={clsx(css.panelRow, activeHub === 'lab' && css.panelActive)}
            aria-label="更多能力"
            aria-current={activeHub === 'lab' ? 'page' : undefined}
            onClick={() => { openLabHub() }}
          >
            <span className={css.panelGlyph} aria-hidden="true">
              {/* N18（用户拍板）：程序坞式 2×2 圆角方格描边形（Launchpad 语义），
                1.2 描边/圆角端点与 OutlineRegular 族完全同款；不用彩色。 */}
              <svg viewBox="0 0 16 16" width={wide ? 16 : 18} height={wide ? 16 : 18} fill="none" aria-hidden>
                <rect x="2.1" y="2.1" width="4.8" height="4.8" rx="1.5" stroke="currentColor" strokeWidth="1.2" />
                <rect x="9.1" y="2.1" width="4.8" height="4.8" rx="1.5" stroke="currentColor" strokeWidth="1.2" />
                <rect x="2.1" y="9.1" width="4.8" height="4.8" rx="1.5" stroke="currentColor" strokeWidth="1.2" />
                <rect x="9.1" y="9.1" width="4.8" height="4.8" rx="1.5" stroke="currentColor" strokeWidth="1.2" />
              </svg>
            </span>
            {wide && <span className={clsx(css.panelTitle, css.wide)}>更多能力</span>}
          </button>
        </Tooltip>
      </nav>

      {/* The browsing region fills the column between the controls and the
          foot in both states; its rail icon column rides the same slot. */}
      <div className={css.regionArea}>
        {renderSlot('sidebar.workspaces', {
          wide,
          expandSidebar: () => { if (collapsed) toggleSidebar() },
        })}
      </div>

      {/* Footer actions stack above Settings in both sidebar widths. */}
      <div className={css.footArea}>
        {/* HeightLab（2026-10-19 用户拍板）：底部「DSH BOT 设置」行已移除——
            团队侧栏顶部第三个圆钮（原折叠按钮位置）已换成齿轮设置入口，
            点开即设置页；折叠仍由上方通用按钮承担。
            恢复 = 还原 ds-bot 补丁里的 collapseButton→settingsButton 替换，
            并恢复 git 历史中的这一行。 */}
        <div className={css.footerActions}>
          {renderSlot('sidebar.footer.action', { wide })}
        </div>
        <div className={css.settingsArea}>
          {renderSlot('sidebar.settings', { wide })}
        </div>
      </div>
      {/* O44（2026-11-08 用户拍板）：实验室 Dock 抽屉已废弃——实验室改为
          hub 整页（HeightLabHubPage page='lab'，插件·技能同款布局 + 彩色
          渐变图标），点击侧栏「实验室」行即 hl:open-hub {page:'lab'}。 */}
    </div>
  )
}
