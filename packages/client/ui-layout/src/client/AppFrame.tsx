/**
 * Three-column shell frame, registered into the built-in 'root' slot (the web
 * shell renders only 'root'). Owns the grid tracks (sidebar | center |
 * rightbar), the drag handles (pointer capture + rAF throttle), the column
 * solve (columns.ts), and the child-slot render decisions: the sidebar slot
 * receives live parameters from that solve. The root-scoped main slot selects
 * the Conversation or a global panel. Each column occupant owns its Session
 * binding and reports the geometry it needs.
 *
 * The right column is a track, not a box: its occupant draws its panel anchored
 * to the frame's right edge at the resolved normal width, and the
 * track only decides whether the centre makes room for it. The occupant reports
 * shown/track/fullscreen through `ctx.layout`; fullscreen keeps the reported
 * track but hides the outer resize handle. Everything arrives through the framework
 * shares — zero cordis or framework imports, zero self-made hooks.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type {
  PropsLocale, PropsRenderSlots, PropsRuntime, PropsStore,
} from '@deepseek-ai/dsh-client-ui-slots'
import { CENTER_MIN, clampWidth, computeColumns, RIGHTBAR_DEFAULT_RATIO, RIGHTBAR_MAX_RATIO, RIGHTBAR_MIN, SIDEBAR_COLLAPSED, SIDEBAR_DEFAULT } from './columns.ts'
import { IconPanelLeftOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { DocumentTitle } from './DocumentTitle.tsx'
import type { createLayoutStore } from './stores.ts'
import css from './AppFrame.module.css'

/** Full composed props: runtime share + child-slot render share + store share. */
export type AppFrameProps =
  & PropsRuntime<'root'>
  & PropsRenderSlots<'sidebar' | 'main' | 'rightbar' | 'shell.bottom' | 'shell.overlay' | 'shell.leading'>
  & PropsStore<ReturnType<typeof createLayoutStore>>
  & PropsLocale<'common'>

/** Center column grid item (session-body building block). */
function CenterColumn(props: { children?: ReactNode }) {
  return <div className={css.centerCol}>{props.children}</div>
}

/** Subscribe to the main key without subscribing the column frame to each panel id. */
function MainPanel({ usePanelInfo, renderSlot }: Pick<PropsRuntime<'root'>, 'usePanelInfo'> & PropsRenderSlots<'main'>) {
  const panelId = usePanelInfo(info => info.activePanelId)
  return renderSlot('main', {}, { entryKey: panelId ?? 'conversation' })
}

/**
 * Right column grid item. Zero-width unless the occupant asked for a track; the
 * occupant's panel is positioned against the column's right edge, which never
 * moves, so it can hang over the centre when there is no track.
 */
function RightbarColumn(props: { children?: ReactNode }) {
  return <div className={css.rightbarCol} data-rightbar-col>{props.children}</div>
}

/**
 * One drag handle: pointer capture, rAF-throttled dx reports against the drag-start origin.
 * `side` keys the hover-reveal CSS to the owning column.
 */
function DragHandle(props: { side: 'sidebar' | 'rightbar'; left: number; onStart: () => void; onDrag: (dx: number) => void; onEnd: () => void }) {
  const [dragging, setDragging] = useState(false)
  const origin = useRef(0)
  const latest = useRef(0)
  const frame = useRef<number | null>(null)
  const capture = useRef<{ element: HTMLDivElement; id: number } | null>(null)
  const callbacks = useRef({ onStart: props.onStart, onDrag: props.onDrag, onEnd: props.onEnd })
  callbacks.current = { onStart: props.onStart, onDrag: props.onDrag, onEnd: props.onEnd }

  const endDrag = useCallback(() => {
    const active = capture.current
    if (active === null) return
    capture.current = null
    if (frame.current !== null) { cancelAnimationFrame(frame.current); frame.current = null }
    if (active.element.hasPointerCapture(active.id)) active.element.releasePointerCapture(active.id)
    setDragging(false)
    callbacks.current.onEnd()
  }, [])
  useEffect(() => endDrag, [endDrag])

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || capture.current !== null) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    capture.current = { element: e.currentTarget, id: e.pointerId }
    origin.current = e.clientX
    latest.current = e.clientX
    callbacks.current.onStart()
    setDragging(true)
  }, [])
  const onPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (capture.current?.id !== e.pointerId) return
    latest.current = e.clientX
    frame.current ??= requestAnimationFrame(() => {
      frame.current = null
      callbacks.current.onDrag(latest.current - origin.current)
    })
  }, [])
  const onPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (capture.current?.id !== e.pointerId) return
    callbacks.current.onDrag(e.clientX - origin.current)
    endDrag()
  }, [endDrag])
  const onPointerCancel = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (capture.current?.id === e.pointerId) endDrag()
  }, [endDrag])

  return (
    <div
      className={css.handle}
      style={{ left: props.left }}
      data-side={props.side}
      data-dragging={dragging || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onPointerCancel}
    />
  )
}

/** The three-column frame (see module doc). */
export function AppFrame({
  useStore,
  useSessions,
  usePanelInfo,
  actions,
  renderSlot,
  t,
}: AppFrameProps) {
  const layoutInfo = useStore(state => state.layoutInfo)
  const frameRef = useRef<HTMLDivElement | null>(null)
  const viewport = layoutInfo.viewportWidth
  /* ⭐O229：frame 内边距（三列布局的四边留白）。手柄坐标必须加上它，
   * 否则偏一个 padding 的量（实测 8px，用户看到"光标在线的左边/右边"）。
   * ⛔ 从 CSS 变量读，不要硬编码 —— CSS 改 padding 时这里自动跟随。 */
  const framePad = (() => {
    const el = frameRef.current
    if (el === null) return 8
    const raw = getComputedStyle(el).getPropertyValue('--hl-frame-gap').trim()
    const n = Number.parseFloat(raw)
    return Number.isFinite(n) && n >= 0 ? n : 8
  })()

  // HeightLab：better-sidebar 打开右侧面板时自动收起左侧边栏，
  // 保证中间输入区宽度足够；用户仍可手动展开左侧。
  useEffect(() => {
    const onRightPanelOpen = (): void => {
      if (layoutInfo.sidebar !== 0) actions.toggleSidebar()
    }
    /* O588（1220）：插件/页面可请求把一个合适的初始右栏宽度（如剪辑台要宽一些）。
     * 之后用户仍可拖拽边线调整；这里只 clamp 到合法区间。 */
    const onSetRightbarWidth = (event: Event): void => {
      const raw = (event as CustomEvent<{ width?: unknown }>).detail?.width
      const width = typeof raw === 'number' ? raw : Number(raw)
      if (!Number.isFinite(width) || width <= 0) return
      const max = Math.max(300, Math.round(layoutInfo.viewportWidth * 0.7))
      actions.setRightbar(Math.min(max, Math.max(300, Math.round(width))))
    }
    window.addEventListener('heightlab:right-panel-open', onRightPanelOpen)
    window.addEventListener('hl:set-rightbar-width', onSetRightbarWidth)
    return () => {
      window.removeEventListener('heightlab:right-panel-open', onRightPanelOpen)
      window.removeEventListener('hl:set-rightbar-width', onSetRightbarWidth)
    }
  }, [actions, layoutInfo.sidebar, layoutInfo.viewportWidth])

  // Track the frame's own box (not the window): rAF-throttled ResizeObserver.
  useLayoutEffect(() => {
    const el = frameRef.current
    /* v8 ignore next -- the ref is always attached by effect time: the frame div renders unconditionally. */
    if (el === null) return
    let raf: number | null = null
    let disposed = false
    const measure = () => {
      const width = el.getBoundingClientRect().width
      if (width > 0) actions.setViewportWidth(width)
    }
    measure()
    const observer = new ResizeObserver(() => {
      if (disposed) return
      raf ??= requestAnimationFrame(() => {
        raf = null
        measure()
      })
    })
    observer.observe(el)
    return () => {
      disposed = true
      observer.disconnect()
      if (raf !== null) cancelAnimationFrame(raf)
    }
  }, [actions])

  // HeightLab：禁用窄视口自动折叠，侧边栏只由用户手动折叠。
  const narrow = false
  const sidebarCollapsed = narrow ? !layoutInfo.narrowExpanded : layoutInfo.sidebar === 0
  const sidebarPreference = sidebarCollapsed
    ? 0
    : layoutInfo.sidebar === 0 ? SIDEBAR_DEFAULT : layoutInfo.sidebar
  const rightbarPreference = layoutInfo.rightbar ?? viewport * RIGHTBAR_DEFAULT_RATIO
  const darwin = document.documentElement.dataset.platform === 'darwin'
  /* ── ⭐⭐O231（2026-12-03 用户）折叠态改为「零内容 + 悬浮唤出」 ──────────
   *
   * 用户原话：「折叠之后左侧没有任何东西，展开之后才有。同时，如果鼠标移动
   * 到左侧这一列的位置，它就会悬浮出来——目前先进的软件就是这么做的。
   * 当鼠标离开面板，它就不再悬浮了。它继续保持折叠状态，直到用户点击折叠按钮。」
   *
   * 历史包袱已解除：56px rail 原本存在的唯一理由就是「Tauri 壳没有折叠后
   * 重开控件」（见 git 里 2026-10-24 / 0.4.15 的注释）。现在有了悬浮唤出，
   * rail 不再需要 → `SIDEBAR_COLLAPSED = 0`，折叠后左列宽度归零。
   *
   * 下面是唤出状态机（**只在折叠时生效**）：
   *   · 左边缘 10px 不可见感应带 onPointerEnter → 打开浮层
   *   · 浮层自身 onPointerLeave → 关闭（用户「鼠标离开面板就不再悬浮」）
   *   · 点浮层里的折叠按钮 → 真正展开并钉住（toggleSidebar，既有路径）
   * ⛔ 不能做成「鼠标一离开就立刻消失」的零延迟——移向浮层途中有 10px 空隙，
   *   会抖。给 120ms 宽限（见 scheduleFlyoutClose）。
   * ⛔ 浮层不参与 grid（position:fixed），绝不挤压中间区——否则内容会跳动。 */
  const collapsedWidth = SIDEBAR_COLLAPSED
  const [sidebarFlyout, setSidebarFlyout] = useState(false)
  const flyoutCloseTimer = useRef<number | null>(null)
  const openFlyout = useCallback(() => {
    if (flyoutCloseTimer.current !== null) {
      window.clearTimeout(flyoutCloseTimer.current)
      flyoutCloseTimer.current = null
    }
    setSidebarFlyout(true)
  }, [])
  const scheduleFlyoutClose = useCallback(() => {
    if (flyoutCloseTimer.current !== null) window.clearTimeout(flyoutCloseTimer.current)
    /* 120ms 宽限：鼠标在「感应带 → 浮层」之间移动时会短暂离开两者之一。 */
    flyoutCloseTimer.current = window.setTimeout(() => {
      flyoutCloseTimer.current = null
      setSidebarFlyout(false)
    }, 120)
  }, [])
  /* 展开后浮层状态必须复位，否则下次折叠会「残留已打开」。 */
  useEffect(() => {
    if (!sidebarCollapsed && sidebarFlyout) setSidebarFlyout(false)
  }, [sidebarCollapsed, sidebarFlyout])
  /* O231：把浮层态广播给 ui-sidebar（它在另一个包，读不到这里的 state）。
   *
   * ⚠️ 第一版用 `<html>` 上的 data 属性 + SidebarRoot 里的 MutationObserver，
   *    实测**没生效**（`frame[data-sidebar-flyout]` 为 true 而 html 属性没设上），
   *    浮层里仍渲染成图标 rail。
   * ⇒ 改用仓库既有的 `hl:*` 自定义事件模式（与 hl:close-panel / hl:open-console
   *   同族）—— 跨包状态广播在本仓库一律走事件，DOM 属性只作 CSS 兜底。
   * ⛔ 不要退回 MutationObserver 方案。 */
  useEffect(() => {
    const active = sidebarCollapsed && sidebarFlyout
    /* CSS 兜底：layout 自己的样式（.frame[data-sidebar-flyout]）已够用，
     * html 属性只给外部的 ui-sidebar 做纯 CSS 场景预留。 */
    const html = document.documentElement
    if (active) html.setAttribute('data-hl-sidebar-flyout', '')
    else html.removeAttribute('data-hl-sidebar-flyout')
    /* JS 通道：SidebarRoot 据此切换 wide 渲染。 */
    window.dispatchEvent(new CustomEvent('hl:sidebar-flyout', { detail: { open: active } }))
  }, [sidebarCollapsed, sidebarFlyout])
  /* ── O231：悬浮唤出的指针绑定。
   *
   * 为什么用**原生 addEventListener** 而不是 React 的 onPointerEnter/Leave：
   *   ① `pointerenter/pointerleave` **不冒泡**，React 的合成事件系统对它们
   *      的委托行为在不同版本上不一致，实测派发合成事件无法触发；
   *   ② 浮层是 `position:fixed` 且 `translateX(-100%)` 在屏幕外，
   *      React 的 enter/leave 判定依赖 layout，容易漏。
   * 原生监听 + `contains()` 判定最稳。
   *
   * ⛔ 监听必须绑在 frame 上而不是各自元素上 —— 折展切换时那两个元素
   *   会重新挂载/卸载（感应带只在折叠态渲染），绑在元素上会丢。 */
  useEffect(() => {
    const el = frameRef.current
    if (el === null) return
    const onMove = (e: PointerEvent): void => {
      if (!sidebarCollapsed) return
      const target = e.target as Node | null
      const zone = el.querySelector('[data-hl-sidebar-flyout-zone]')
      const col = el.querySelector('[data-hl-sidebar-left]')
      const inZone = zone !== null && target !== null && zone.contains(target)
      const inCol = col !== null && target !== null && col.contains(target)
      if (inZone || inCol) openFlyout()
      else scheduleFlyoutClose()
    }
    el.addEventListener('pointermove', onMove, { passive: true })
    return () => { el.removeEventListener('pointermove', onMove) }
  }, [sidebarCollapsed, openFlyout, scheduleFlyoutClose])
  useEffect(() => () => {
    if (flyoutCloseTimer.current !== null) window.clearTimeout(flyoutCloseTimer.current)
  }, [])
  // Opening on a narrow frame collapses the left sidebar. Eligibility must
  // include that space before the occupant's first shown report arrives.
  const cols = computeColumns(viewport, sidebarPreference, layoutInfo.rightbarTrack ? rightbarPreference : 0, collapsedWidth)
  const colsRef = useRef(cols)
  colsRef.current = cols
  /* ⭐O593-A（1220 用户实测「右侧边栏拉宽到一定值后卡片边界消失、与输入框融合」）：
   * cols.rightbar 按「整帧宽 viewport」算，而 grid 内容区实际是 viewport - 2×framePad，
   * 再加上列间距与中心列最小宽（CENTER_MIN），grid 会把第三列压窄（实测请求 850 →
   * grid 列 796，而面板拿到 820，多出 24px 向左溢出，盖住 4px 灰缝和中间卡片圆角）。
   * 这里按 grid 的真实约束算出第三列实际宽度，传给右栏槽；面板宽度永远 ≤ 列宽，
   * 卡片之间的灰缝与圆角边界始终存在。 */
  const gridContent = Math.max(0, viewport - framePad * 2)
  const gridColGap = (() => {
    const el = frameRef.current
    if (el === null) return 4
    const raw = getComputedStyle(el).getPropertyValue('--hl-frame-col-gap').trim()
    const n = Number.parseFloat(raw)
    return Number.isFinite(n) && n >= 0 ? n : 4
  })()
  /* ⚠️ 不能用 layoutInfo.rightbarTrack 作为门控：RightbarSeat 首次展开时
   * track 尚未上报（它要等 syncPresentation 的 useLayoutEffect 才置位），
   * 若这里返回 0 会让 canShow=false → RightbarSeat 的 useLayoutEffect 立刻
   * 把刚展开的面板又 setExpanded(false)，所有右侧栏都打不开（O593-A 回归）。
   * 未上报 track 时按「可容纳的右栏列宽」给出 canShow 宽度。 */
  const rightbarCandidate = layoutInfo.rightbarTrack && cols.rightbar > 0
    ? cols.rightbar
    : clampWidth(rightbarPreference, RIGHTBAR_MIN, viewport * RIGHTBAR_MAX_RATIO)
  const gridRightbarWidth = rightbarCandidate > 0
    ? Math.max(0, Math.min(rightbarCandidate, gridContent - cols.sidebar - gridColGap * 2 - CENTER_MIN))
    : 0
  const rightbarWidth = useRef(gridRightbarWidth)
  rightbarWidth.current = gridRightbarWidth

  // The drag base is the rendered width captured at drag start (grabbing a
  // concession-clamped panel must not jump back to the stored preference);
  // it stays frozen for the whole gesture so dx deltas do not compound.
  const sidebarBase = useRef(0)
  const rightbarBase = useRef(0)
  // Track-level transitions pause for the whole gesture: eased tracks would
  // detach the column edge from the pointer (AppFrame.module.css).
  const [dragging, setDragging] = useState(false)
  // Track easing is scoped to a discrete open/close toggle: data-animating
  // goes up when the collapse state or the rightbar track flips and comes down
  // at transition end (timeout as the reduced-motion/covered-frame fallback).
  // Steady-state viewport updates stay instant (AppFrame.module.css), and so
  // does a toggle arriving together with a viewport change — that is the
  // responsive auto-collapse firing mid window-resize, where easing would
  // chase the live window edge. The counter restarts the settle window when a
  // re-toggle interrupts a running transition.
  const [animating, setAnimating] = useState(0)
  const trackToggle = `${sidebarCollapsed}:${layoutInfo.rightbarTrack}`
  const previousToggle = useRef(trackToggle)
  const previousViewport = useRef(viewport)
  useLayoutEffect(() => {
    const viewportChanged = previousViewport.current !== viewport
    previousViewport.current = viewport
    if (previousToggle.current === trackToggle) return
    previousToggle.current = trackToggle
    if (viewportChanged) return
    setAnimating(token => token + 1)
  }, [trackToggle, viewport])
  useEffect(() => {
    if (animating === 0) return
    const frame = frameRef.current
    /* v8 ignore next -- the ref is always attached by effect time: the frame div renders unconditionally. */
    if (frame === null) return
    const settle = () => { setAnimating(0) }
    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target === frame && event.propertyName === 'grid-template-columns') settle()
    }
    frame.addEventListener('transitionend', onTransitionEnd)
    const timer = setTimeout(settle, 600)
    return () => {
      frame.removeEventListener('transitionend', onTransitionEnd)
      clearTimeout(timer)
    }
  }, [animating])
  const onDragEnd = useCallback(() => { setDragging(false) }, [])
  const onSidebarStart = useCallback(() => { sidebarBase.current = colsRef.current.sidebar; setDragging(true) }, [])
  const onSidebarDrag = useCallback((dx: number) => {
    actions.setSidebar(sidebarBase.current + dx)
  }, [actions])
  const onRightbarStart = useCallback(() => { rightbarBase.current = rightbarWidth.current; setDragging(true) }, [])
  const onRightbarDrag = useCallback((dx: number) => {
    actions.setRightbar(rightbarBase.current - dx)
  }, [actions])
  const productTitle = process.env.DSH_CLIENT_TITLE ?? t('brand.localBuild')
  // The rendered template lets the grid solve the squeeze natively: the centre
  // declares its protected minimum and the right column bids up to the clamped
  // preference, so a window resize lands in the same layout pass as the frame
  // edge. The JS solve lags the viewport by a ResizeObserver + rAF frame; when
  // it priced the squeeze itself, the centre column absorbed each width change
  // whole and was corrected two frames later — visible jitter. cols keeps only
  // the discrete decisions (track present, collapse state) and the drag base.
  const rightbarMax = cols.rightbar === 0 ? 0 : clampWidth(rightbarPreference, RIGHTBAR_MIN, viewport * RIGHTBAR_MAX_RATIO)
  const sidebar = useMemo(() => renderSlot('sidebar', {
    collapsed: sidebarCollapsed,
    width: cols.sidebar,
  }), [renderSlot, sidebarCollapsed, cols.sidebar])
  const main = useMemo(() => (
    <MainPanel usePanelInfo={usePanelInfo} renderSlot={renderSlot} />
  ), [usePanelInfo, renderSlot])
  const overlays = useMemo(() => renderSlot('shell.overlay', {}), [renderSlot])
  // Window-chrome seat over the main panels' top-left corner: only a fully
  // hidden sidebar column on macOS desktop leaves window chrome without a
  // home — the Windows zero-width collapse keeps its controls in the caption
  // row (ui-sidebar). AppFrame.module.css publishes the matching
  // --dsh-frame-leading-clearance under the same collapsed condition.
  const leading = useMemo(() => renderSlot('shell.leading', {}), [renderSlot])
  const leadingMounted = darwin && sidebarCollapsed

  return (
    <div
      ref={frameRef}
      className={css.frame}
      style={{
        ...(document.documentElement.hasAttribute('data-windows-titlebar')
          ? { '--dsh-windows-sidebar-width': `${cols.sidebar}px` } : {}),
        gridTemplateColumns:
          `${cols.sidebar}px minmax(${cols.rightbar === 0 ? 0 : CENTER_MIN}px, 1fr) minmax(0px, ${rightbarMax}px)`,
      }}
      data-sidebar-collapsed={sidebarCollapsed || undefined}
      data-sidebar-flyout={(sidebarCollapsed && sidebarFlyout) || undefined}
      data-rightbar-collapsed={cols.rightbar === 0 || undefined}
      data-rightbar-fullscreen={layoutInfo.rightbarFullscreen || undefined}
      data-rightbar-instant={layoutInfo.rightbarInstant || undefined}
      data-dragging={dragging || undefined}
      data-animating={animating > 0 || undefined}
      /* ── ⭐⭐O257（2026-12-04 用户）最大化/全屏形态 ─────────────────────
       *
       * 用户两条需求都只在「窗口最大化」时成立：
       *   ③ 折叠按钮要在左上角（现在 left:88px 是给 macOS 红绿灯让位的，
       *      最大化后红绿灯消失 → 88px 空在那很难受）
       *   ④ hero 区（logo/标题/胶囊/输入框/模板卡）整体放大 10~20%
       *
       * ## 为什么用 viewport 宽度判断，而不是查全屏 API
       * macOS 有两种「变大」：点绿灯充满屏幕（不进全屏空间）、Cmd+Ctrl+F 进
       * 独立全屏空间。两者在 Tauri 里是不同事件，且 Web 层拿不到可靠的
       * 「是否最大化」信号（`window.screenX === 0` 在多显示器下不可靠）。
       * ⇒ 用**视口宽度阈值**：≥1600px 视为「宽屏形态」。
       * 这个判据对两种形态都成立（普通窗口 1600+ 也适合这套布局），
       * 且完全在 Web 层，不需要改壳层、不会有 Tauri 事件时序问题。
       *
       * ⛔ 阈值 1600 的依据：用户截图最大化后窗口逻辑宽 ≈2392/2 = 1196？
       *    —— 不对，那是被缩放过的图。按 Apple 13" 默认 1470×956 逻辑
       *    分辨率，点绿灯后视口宽 ≈1470 < 1600。**故阈值取 1400**：
       *    13" 充满 ≈1470 命中；外接 1920/2560 更命中；普通 1300 窗口不命中。
       *    实测校准：若用户机器是 14"/16"（1512/1728 逻辑宽），1400 同样命中。
       *
       * 回滚：删掉下面这行即可（两条 CSS 规则同时失效，回到原布局）。 */
      data-wide={viewport >= 1400 || undefined}
    >
      <DocumentTitle
        productTitle={productTitle}
        useSessions={useSessions}
        usePanelInfo={usePanelInfo}
      />
      {/* O175 v19（1130 用户实测「打开右侧面板后左侧边栏会话记录滑不动」）：
          左栏整列加标记——中间栈的全局滚轮接管层据此排除左栏子树，
          否则鼠标停在左栏也会把滚轮转成中间栈 scrollTop。 */}
      {/* O231：折叠时左边缘的**不可见感应带**。鼠标移入即浮出完整侧栏。
          ⛔ 只在折叠态渲染 —— 展开态它的 z-index 会挡住侧栏里的按钮。
          ⛔ 宽度 10px：够好命中，又不至于盖住中间区内容（中间区贴着窗口左缘时）。 */}
      {sidebarCollapsed && (
        <>
          {/* O232 ②：感应带加宽到侧栏 1/3（93px），鼠标稍微往中间就唤出。 */}
          <div
            className={css.sidebarFlyoutZone}
            data-hl-sidebar-flyout-zone=""
            aria-hidden="true"
          />
          {/* ⭐⭐O232 ①（2026-12-03 用户）「折叠之后应该有一个折叠按钮，
           * 在 macOS 第三个按钮的右侧，这样用户比较容易打开。」
           *
           * 悬浮唤出是「知道才找得到」的交互，需要一个**可见的**发现路径。
           * 这个钮常驻在红绿灯右侧（left 82 / top 8，与灯同线），
           * 点它 = 真正展开并钉住（走既有 toggleSidebar，不新建路径）。
           * ⛔ 不在浮层里放第二个 —— 浮层内有完整折叠钮，两个会打架
           *   （CSS 里浮层打开时把它 opacity:0 + pointer-events:none）。 */}
          <button
            type="button"
            className={css.sidebarReopenBtn}
            data-hl-sidebar-reopen=""
            aria-label="展开侧边栏"
            title="展开侧边栏"
            onClick={() => { actions.toggleSidebar() }}
          >
            {/* 与侧栏/右栏折叠钮**同一个图标组件**（同源=永不漂移） */}
            <IconPanelLeftOutlineRegular />
          </button>
        </>
      )}
      <div className={css.sidebarCol} data-hl-sidebar-left="">
        {sidebar}
      </div>
      <>
        <CenterColumn>{main}</CenterColumn>
        <RightbarColumn>
          {renderSlot('rightbar', { width: gridRightbarWidth, viewportWidth: viewport, canShow: gridRightbarWidth > 0 })}
        </RightbarColumn>
      </>
      <div className={css.bottomRow} data-shell-bottom>
        {renderSlot('shell.bottom', {})}
      </div>
      <div className={css.overlayLayer} data-shell-overlay>
        {overlays}
      </div>
      {leadingMounted && (
        <div className={css.leadingSeat} data-shell-leading>
          {leading}
        </div>
      )}
      {/* The collapsed rail is fixed-width: no resize handle while closed. */}
      {/* ── ⭐⭐O229（2026-12-03 用户实测）「左右侧边栏不都是可以拉伸宽度的吗？
       * 现在鼠标放上去虽然还能拉伸，但光标并不是正好停在分割线上，而是在线的
       * 右侧或者是左侧。它应该精准地在线上出现那个拉伸箭头。」
       *
       * ## 根因：手柄用了**列宽**，而分割线在「padding 内沿 + 列宽」处
       * `.handle` 是 absolute，`left` 基准是 `.frame` 的 **padding box**
       * （`left:0` = padding 内侧，不含那 8px 留白）；而 `cols.sidebar` /
       * `normal.rightbar` 只是列宽。所以：
       *   · 侧栏分割线 x = padding + cols.sidebar（窗口坐标）
       *   · 但 handle.left 已在 padding 内 → 传 pads 会**多加一次**
       *
       * ## 实测校准（唯一可信，别再靠推理）
       * 第一版写 `pad + cols.sidebar` → 手柄中心落到 **296**，而真实线在 288。
       * 差值正好是一个 padding ⇒ 说明 `left` 基准已经在 padding 内。
       * ⇒ 正解：**left 直接用列宽**（零偏移），右侧用 `vw - pad*2 - 列宽`。
       *
       * ⛔ 不要再往 left 里加 padding。
       * ⛔ 也不要硬编码 8 —— pad 从 CSS 变量读，改 padding 时自动跟随。 */}
      {!sidebarCollapsed && (
        <DragHandle
          side="sidebar"
          left={cols.sidebar}
          onStart={onSidebarStart}
          onDrag={onSidebarDrag}
          onEnd={onDragEnd}
        />
      )}
      {layoutInfo.rightbarShown && !layoutInfo.rightbarFullscreen && gridRightbarWidth > 0 && (
        <DragHandle
          side="rightbar"
          left={viewport - framePad * 2 - gridRightbarWidth}
          onStart={onRightbarStart}
          onDrag={onRightbarDrag}
          onEnd={onDragEnd}
        />
      )}
    </div>
  )
}
