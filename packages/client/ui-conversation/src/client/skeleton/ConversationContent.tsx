import { useCallback, useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { workspaceDisplayTitle } from '@deepseek-ai/dsh-api-workspace-controller/default-workspace'
import type { ConversationContentProps, ConversationViewsProps, InputZone } from '../contract/slots.ts'
import { HeroShell, WorkspaceChip, workspaceLabel } from './EmptyHero.tsx'
import { HeroCategoryBar, HeroCategoryCards, type HeroCategory } from './HeroCategoryDock.tsx'
// HeightLab：首页视频模板网格（V32：hero 输入卡下方、栈内滚动）与余额提示条。
// O131：精选网格隐藏保留（回滚=恢复下方 JSX 注释行）；void 引用保持 import 活性。
import { HeightLabVideoGrid } from './HeightLabVideoGrid.tsx'
import { QuotaNotice } from './QuotaNotice.tsx'
import css from './ConversationRoot.module.css'

function ConversationSessionView({ renderSlot }: ConversationViewsProps) {
  return renderSlot('conversation.session', {})
}

function NoConversationWidthControls() {
  return null
}

/**
 * Render the shared Conversation body and its occurrence-selected local Components.
 * @param props - Factory input, standard Session sources, and Conversation seats.
 * @returns the Conversation view, Composer, and optional width controls.
 */
export function ConversationContent(props: ConversationContentProps) {
  const {
    sessionId, phase, hero, useSession, useSessions, useSessionStatus,
    useWorkspaces, useInput, useComposerBlock, renderSlot, renderSlotChain,
    selectWorkspace, t, useFactorySlot,
  } = props
  const session = useSession(snapshot => snapshot)
  const Views = useFactorySlot('views', ConversationSessionView)
  const WidthControls = useFactorySlot('widthControls', NoConversationWidthControls)
  const [body, setBody] = useState<HTMLDivElement | null>(null)
  const pendingInteraction = useSessionStatus(snapshot =>
    sessionId === undefined ? undefined : snapshot.get(sessionId)?.pendingInteraction)
  const inputState = useInput(s => s)
  const cwd = useSessions(s => sessionId === undefined ? undefined : s.byId[sessionId]?.cwd)
  const workspaces = useWorkspaces(s => s)
  // A plugin this package cannot import (ui-model-selection) says this session cannot
  // send; its reason is already localized by whoever raised it.
  const composerBlock = useComposerBlock(block => block)

  const [pickerOpen, setPickerOpen] = useState(false)
  const [pendingWorkspaceId, setPendingWorkspaceId] = useState<WorkspaceId | undefined>()
  const pickerAnchor = useRef<HTMLButtonElement>(null)

  // HeightLab V26c：App 每次启动（进程加载本模块）时清除复刻模式标记——
  // 模式是「入口点击的一次性意图」，不得跨启动残留（用户实测：重启直接
  // 进入复刻模式）。sessionStorage 进程内只清一次，同进程内「视频创作→
  // 爆款复刻」设置的模式不受影响。
  try {
    if (sessionStorage.getItem('hl-boot-mode-cleared') === null) {
      localStorage.removeItem('hl-console-mode')
      sessionStorage.setItem('hl-boot-mode-cleared', '1')
    }
  } catch { /* 隐私模式等存储不可用时跳过 */ }
  // HeightLab V24b：视频复刻模式（侧边栏「视频创作」→「爆款复刻」进入）——
  // 空状态布局切换：hero 引导贴顶、输入卡贴底（.composerHeroReplication）。
  /* O131（2026-11-27 用户拍板）：主页分类选中态——按钮条（输入框上方）与大卡区（下方）共享。 */
  /* ⭐O300：默认「精选」——与灵感中心默认页一致。 */
  const [heroCategory, setHeroCategory] = useState<HeroCategory>('featured')
  void HeightLabVideoGrid // O131 回滚保留（见下方 JSX 注释）
  const [replicationMode, setReplicationMode] = useState(
    () => localStorage.getItem('hl-console-mode') === 'replication',
  )
  /* 0.5.7 模块创作台：'module' 与 'replication' 同权——模板网格隐藏、
   * 输入卡贴底布局一致（用户拍板「创作模式中间不放通用模板」）。 */
  const [moduleMode, setModuleMode] = useState(
    () => localStorage.getItem('hl-console-mode') === 'module',
  )
  /* O134 十五轮（用户拍板「创作台打开→中间 UI 自动压缩」）：右栏可见性——
   * 订阅 ui-sidebar-right 派发的 hl:rightbar-open（open/close 包层派发）。
   *
   * ⭐⭐⭐O176q（1202 用户实测「所有 UI 都变成很老的版本」的真根因之一）：
   * 上面那条注释原本写着「初值探一次（面板先于本组件打开的时序）」，
   * 但**代码里从来没有那次探测**——只有事件监听。
   *
   * 后果（真机复现）：右栏从持久化状态（`dsh.sidebar-right.v1.session-*`
   * 里的 `layout.expanded`）**在挂载前就已展开**时，本组件一条事件都收不到
   * → rightbarOpen 恒为 false → compact 恒为 false → 卡片按 **4 列**渲染，
   * 被右栏挤到每张 55px，标题被 ellipsis 切成一个字（实测「爆」「口」「带」
   * 「V.」「小」「电」「海」「P.」），分类胶囊也被挤到换行 —— 用户看到
   * 「UI 全退回老版本」，实际代码一行没变。
   *
   * 为什么时好时坏（竞态）：`SidebarRight` 的 syncPresentation 派发时机
   * 与本组件的监听器注册谁先谁后，取决于会话恢复耗时/host 响应速度。
   *
   * 修法（不改任何 UI 形态，只把现成通道补通）：
   *   ① 挂载时**按 DOM 实测**rightbarCol 宽度，补初值
   *   ② ResizeObserver 跟住不派发事件的宽度变化（恢复、拖拽、窗口缩放、
   *      自动全屏切换）
   *   ③ 事件监听保留（它是廉价的主通道）
   * 判据用 ui-layout 的稳定属性 `[data-rightbar-col]`——⛔ 不要用 CSS module
   * 类名子串（那是构建哈希，改名就静默失效）。 */
  const [rightbarOpen, setRightbarOpen] = useState(false)
  /* ── ⭐⭐⭐O237（2026-12-03 用户实测）右栏开合状态「自己会变」───────���──────
   *
   * ## 用户现象
   * 「为什么我调了一下窗口大小，这个页面的布局就变了呢？我点新建任务，
   *  它还会变回去，但一会儿又变回来，这是什么逻辑？」
   * 布局变化的具体表现：首页 8 张模板卡在 **4 列 / 2 列** 之间跳。
   * 4 列 = `compact=false`（右栏关），2 列 = `compact=true`（右栏开）。
   *
   * ## 真根因：**三条通道判据互相矛盾，在动画中间态上打架**
   * 历史上这里有三个来源同时 setRightbarOpen：
   *   ① `hl:rightbar-open` 事件 —— 只在 openRightbar/closeRightbar 派发，
   *      用户点收起按钮走 toggleExpanded，**收不到**
   *   ② `[data-sidebar-right-open]` 属性 —— 关闭时立刻消失（无中间态）✅
   *   ③ `[data-rightbar-col]` 宽度 > 0 —— **关闭动画期间宽度从 410 逐步收到 0**
   *      ⇒ 中途任何一次 ResizeObserver 回调都读到 >0 ⇒ 判成「打开」❌
   *
   * ②③ 一个说关一个说开，谁后触发谁赢 → 状态反复横跳。
   * 再叠加 ② 的 MutationObserver 监听 `body` 的 `subtree: true` ——
   * **整个 DOM 任何变化都会触发**，等于给这个抖动加了无限次触发源。
   *
   * ## 修法：**单一权威 = `[data-sidebar-right-open]` 属性**
   * 它是 ui-sidebar-right 直接由 `expanded` 布尔渲染的（`expanded || undefined`），
   * **没有任何动画中间态**，语义也最准：「右栏是否展开」。
   *   · 保留 MutationObserver（它只在属性真的变化时回调），
   *     但**去掉 `childList`/`subtree`** —— 只监听那一个 attributeFilter，
   *     否则 DOM 噪声会把它变成高频触发器
   *   · 删掉宽度判据（ResizeObserver）—— 动画中间态是错误信号的来源
   *   · 保留事件通道作**加速**（它值正确，只是覆盖不全）
   *
   * ⛔ 不要再引入「宽度 > 0」之类的几何判据 —— 布局有过渡动画，
   *   几何值在动画期间是**连续中间态**，不能当布尔用。
   * ⛔ MutationObserver 不要开 `subtree/childList` —— 这个 state 只需
   *   关心一个属性，范围开大只会带来误触发与性能损耗。 */
  useEffect(() => {
    /* 唯一权威：右栏根节点上的 `data-sidebar-right-open`。 */
    const readOpen = (): boolean => {
      try { return document.querySelector('[data-sidebar-right-open]') !== null } catch { return false }
    }
    const syncEvent = (event: Event): void => {
      const open = (event as CustomEvent<{ open?: boolean }>).detail?.open
      /* 事件只作为「立即生效」的加速通道；仍以 DOM 属性为准做一次校正，
       * 避免事件与真实状态不同步（toggleExpanded 绕过事件时）。 */
      if (typeof open === 'boolean') setRightbarOpen(open)
      setRightbarOpen(readOpen())
    }
    window.addEventListener('hl:rightbar-open', syncEvent)
    setRightbarOpen(readOpen())
    /* 只监听属性变化（attributeFilter 已限定），不开 subtree/childList。 */
    const observer = new MutationObserver(() => { setRightbarOpen(readOpen()) })
    try {
      observer.observe(document.body, {
        attributes: true,
        attributeFilter: ['data-sidebar-right-open'],
      })
    } catch { /* 非致命 */ }
    /* ui-sidebar-right 的根节点可能晚于本组件挂载：前 30 帧重探一次，
     * 之后就完全靠 MutationObserver（不再周期性读几何）。 */
    let raf = 0
    const tick = (tries: number): void => {
      if (document.querySelector('[data-rightbar-col]') !== null) {
        setRightbarOpen(readOpen())
        return
      }
      if (tries > 0) raf = window.requestAnimationFrame(() => { tick(tries - 1) })
    }
    tick(30)
    return () => {
      window.removeEventListener('hl:rightbar-open', syncEvent)
      if (raf !== 0) window.cancelAnimationFrame(raf)
      observer.disconnect()
    }
  }, [])
  useEffect(() => {
    const sync = (): void => {
      const mode = localStorage.getItem('hl-console-mode')
      const next = mode === 'replication'
      setModuleMode(mode === 'module')
      setReplicationMode(next)
      // V26c 用户实测：进入二级页面（本视图挂载）时工作台才可能可靠打开
      //（此刻会话 surface 必已就绪）——挂载即打开，替代此前不可靠的
      // 「先广播后挂载」时序。
      /* 仅 replication 走这个兜底：hl:open-console 在 ConsoleBody 侧的语义是
       * 「清除模板/模块态」，模块会话的控制台由 seed+store-create 打开，
       * 这里再派发会把自己刚进入的模块态清掉（2026-11-08 实测回落复刻面板）。 */
      if (next) {
        window.setTimeout(() => {
          /* O175bm：模式切到复刻时必须声明 agent=replication，否则会继承上次的
           * poster（用户实测「点爆款视频复刻右侧却是海报生成」）。 */
          window.dispatchEvent(new CustomEvent('hl:open-console'))
        }, 120)
      }
    }
    window.addEventListener('hl:mode-change', sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener('hl:mode-change', sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  // HeightLab V32：hero 滚动流——composerStack 成为滚动容器；输入卡与
  // 品牌层（标题 + 工作区行）都靠纯 CSS sticky 常驻顶部（见 module.css V32 块）。
  //
  // 2026-10-21 用户拍板 V44：「输入框也不动，是输入框内部高度压缩……滑动
  // 的时候，高度缩短一半，只留一行字的空间。分类行跟着输入框一块儿上移，
  // 它和输入框的距离是固定不变的。」
  //
  // 这里只做一件事：把 scrollTop 0→24px 映射为 --hl-squeeze 0→1。
  // 24px = 文字区从两行（52）压到一行（28）的差值；CSS 侧（InputBar /
  // HeightLabVideoGrid）用 calc 消费它。品牌层不再收缩淡出（V32 的
  // --hl-collapse 已移除）——标题全程固定不动。
  const stackRef = useRef<HTMLDivElement | null>(null)

  /* O142（2026-11-29 用户拍板）：「可以不向上滑动，但要保留输入框折叠动效」——
   * 滑动的前 24px 直接驱动输入框两行→一行折叠（--hl-squeeze 0→1），模板
   * 随折叠一起上移，形成可见的动态反馈；继续滑（小窗口）时才轮到品牌层滚出。
   * 24px = 文字区两行(52) → 一行(28) 的差值（对齐 2026-10-21 V44 原始设计）。
   * CSS 侧保证栈恒有 ≥24px 可滑量（.composerHero padding-bottom 40px）。 */
  /* O173 续（1130 用户二次反馈「还是抖动」）：**rAF 合帧**——滚动事件按输入
   * 设备节奏触发（触控板高频且间隔不均），变量按事件节奏写入=不均匀跳变。
   * 改为事件只记坐标、requestAnimationFrame 每帧写一次（帧率=渲染节拍），
   * 与量化（整数像素）叠加后折叠过渡逐帧均匀。函数/间距不变。 */
  /* O173 终修（1130 用户三次反馈「还是抖动」+ 真机采样实锤）：真机数据表明
   * 快速滚动时 scrollTop 0→104.5 一帧跨过，折叠区间（0→24px）无中间态渲染
   * =跳变。修法=**缓动**：current 向 target 逐帧渐近（×0.4），每帧都渲染
   * 中间态；端点/间距/折叠功能不变。 */
  const squeezeCurRef = useRef(0)
  const squeezeRafRef = useRef(0)
  const applySqueezeRef = useRef<(el: HTMLDivElement) => void>(() => {})
  const onStackScroll = useCallback((event: React.UIEvent<HTMLDivElement>): void => {
    const el = event.currentTarget
    /* O151（2026-11-29 用户：「滑动会回弹、抖动，体验太差」）：**只读 scrollTop，
     * 绝不回写**。上一版的 clamp（超限时 el.scrollTop = maxScroll）在 onScroll
     * 里改滚动位置 = 触发新的 scroll 事件 → 反馈循环 → 浏览器回弹+抖动。
     * 防重合改由 CSS 布局保证（压缩态模板区自带 max-height + 内滚，见
     * HeroCategoryDock），因此这里无需 clamp。 */
    if (squeezeRafRef.current !== 0) return
    squeezeRafRef.current = requestAnimationFrame(() => {
      squeezeRafRef.current = 0
      applySqueezeRef.current(el)
    })
  }, [])
  /* 缓动循环（挂载一次）：每帧 current += (target−current)×0.4，未收敛续帧；
   * 量化保留（整数像素防亚像素噪声）。诊断采样（临时，定位后撤）随帧推送。 */
  useEffect(() => {
    applySqueezeRef.current = (el: HTMLDivElement): void => {
      const target = Math.min(1, Math.max(0, Math.round(el.scrollTop) / 24))
      /* ⭐⭐⭐O304（2026-12-05 用户令「输入框和横排按钮还是挤一块儿，要认真解决」）：
       * rise 上限 29 → 10。
       *
       * ## 实测取证（浏览器 getBoundingClientRect，滚到底）
       * rise=29 时：胶囊底 248 → 卡片顶 242 = **-6px（重叠）**，缝隙被完全吃掉；
       * 静止态本有 40px（margin 32 + 栈 gap 8）。这条 rise 是 O153 为「吃掉与
       * 横排条之间 41px 多余间距」设计的——当时缝隙冗余多，如今用户明确要求
       * **保留缝隙**，这条吃掉缝隙的动画必须让步。
       *
       * ## 定值依据（实测两轮，不是推算）
       * rise=29 → 滚到底净空 **-6px（重叠）**，用户截图「挤一块儿」。
       * rise=10 → 滚到底净空 **13px**，仍不足 20px 目标（肉眼仍读作贴边）。
       * rise=0  → 净空回到静止态的 40px，滚动全程不变。
       *
       * → 取 **0**：缝隙优先。折叠动效（输入框两行→一行）由 --hl-squeeze
       *   独立驱动，不依赖卡片位移，所以视觉收缩仍在，只是不再上浮吃缝。
       * ⛔ 不得回到 29/10：两者实测都让滚动时净空 < 20px。
       * 回滚：改回 29 即复现用户截图「挤一块儿」。 */
      const CARD_RISE_MAX = 0
      const cur = squeezeCurRef.current
      const next = Math.abs(target - cur) <= 0.02 ? target : cur + (target - cur) * 0.4
      squeezeCurRef.current = next
      el.style.setProperty('--hl-squeeze', next.toFixed(4))
      el.style.setProperty('--hl-card-rise', `${Math.round(next * CARD_RISE_MAX)}px`)
      if (next !== target && squeezeRafRef.current === 0) {
        squeezeRafRef.current = requestAnimationFrame(() => {
          squeezeRafRef.current = 0
          applySqueezeRef.current(el)
        })
      }
    }
  }, [])

  /* O144（2026-11-29 用户：「只有鼠标在输入框上才能滑动，整页都该能滑，
   * 体验太差」）：**全页滚轮接管**。
   * 根因：滚动容器是 composerStack；滚轮只有在它身上才滚（鼠标在标题/卡片/
   * 空白处时事件走别的祖先，栈收不到）。修法：window 级 wheel——目标不在
   * 栈内时把 deltaY 转成栈的 scrollTop；排除带修饰键、栈本身不可滚、以及
   * 目标处在可独立滚动元素内（编辑器/下拉）的情况，保持原生。 */
  useEffect(() => {
    if (!hero || replicationMode) return
    const onWheel = (event: WheelEvent): void => {
      const el = stackRef.current
      if (el === null || event.ctrlKey || event.metaKey || event.altKey) return
      /* O173（2026-11-30 用户：「右侧不小心鼠标上滑，左侧输入框页面会跟着
       * 抖动」）：**右栏子树永不接管**。接管把 deltaY 转成中间栈 scrollTop，
       * 右栏（创作工作台/控制台/媒体等）里滚动会驱动开始页折叠=抖动。
       * data-sidebar-right-session 是右栏整个面板的根标记（含 tab 条与
       * 内容体，SidebarRight.tsx SidebarPanel）；右栏滚动容器原生自滚。 */
      if (event.target instanceof Element && event.target.closest('[data-sidebar-right-session]') !== null) return
      /* O175 v19（1130 用户实测「打开右侧面板后，鼠标停在左侧边栏滚，只有中间在动、
       * 左侧会话记录完全不动」）：**接管的前提是目标真的落在「无处可滚」的空白处**。
       * 旧实现只在「目标在中间栈内」时才做滚动祖先检查；目标在栈外（左栏）就直接
       * 把 deltaY 抢给中间栈——左栏自己的滚动容器永远收不到滚轮。
       *
       * 修法两层：
       * ①**通用**：目标处在任何可滚动祖先内 → 一律不接管（与栈内同一判据），
       *   左栏/右栏/任意面板都原生自滚；
       * ②**显式**：左栏整列（data-hl-sidebar-left，AppFrame 标记）永不接管——
       *   即使那一段恰好不可滚，也绝不该驱动中间栈折叠。
       * 「接管」只保留给真正的空白背景，语义回到 O144 的初衷。 */
      if (event.target instanceof Element && event.target.closest('[data-hl-sidebar-left]') !== null) return
      /* ── O213 第二层（用户原话「全页面滑动都生效」）：
       * 覆盖层页面（运营面板/资产空间/共享协作…）里有**冻结行**：
       * chips 分类行 + 工具栏行是滚动区的**兄弟**节点（不是祖先），
       * 鼠标停在这两行上时往上找不到可滚祖先 → 会被下面逻辑当空白背景劫持
       * （实测 preventDefault=true、页面 scrollTop 恒 0）。
       * 正解：目标处在覆盖层页面内时，让**该页自己的滚动容器**接管，
       * 把 deltaY 交过去后立即 return（永不碰中间栈）。
       * 这样「整页任意位置滑动」都生效，用户不需要对准缝隙。
       * ⚠️ 只做一次（在祖先遍历之前），不要放进循环里。 */
      if (event.target instanceof Element) {
        const pageRoot = event.target.closest('[data-hl-hub="1"], [class*="hubOverlay"], [data-hl-spaces-page]')
        if (pageRoot !== null) {
          for (const cand of pageRoot.querySelectorAll('*')) {
            if (!(cand instanceof HTMLElement)) continue
            const ccs = getComputedStyle(cand)
            if ((ccs.overflowY !== 'auto' && ccs.overflowY !== 'scroll') || cand.scrollHeight <= cand.clientHeight) continue
            /* 跳过「点进去就是想滚它自己」的独立小滚动区（下拉/代码块/输入框）：
             * 目标本身在该候选内部时保持原生。 */
            if (cand.contains(event.target)) return
            const atTop = cand.scrollTop <= 0
            const atBottom = cand.scrollTop + cand.clientHeight >= cand.scrollHeight - 1
            if ((event.deltaY < 0 && atTop) || (event.deltaY > 0 && atBottom)) return
            cand.scrollTop += event.deltaY
            event.preventDefault()
            return
          }
        }
      }
      if (event.target instanceof Node) {
        let node: HTMLElement | null = event.target instanceof HTMLElement
          ? event.target
          : event.target.parentElement
        while (node !== null && node !== document.body) {
          const cs = getComputedStyle(node)
          if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return
          /* ── O213（2026-12-03 用户实测「资产空间滑动只能从素材缝隙，应该全页面
           * 都能滑」的另一半根因）：
           * 上面的判据只认「可滚祖先」，于是**内容溢出但 overflow:hidden 的祖先
           * 被当成「无处可滚」** → 落到本函数最后的 `el.scrollTop += deltaY`，
           * 把滚轮抢去驱动中间栈，而不是让页面自己的滚动容器滚。
           *
           * 实测：资产空间工具栏按钮上滚 → `preventDefault=true` 且
           * libraryScroll.scrollTop 保持 0（滚轮被抢走）。
           *
           * 修法：祖先 overflowY 为 hidden/clip **且内容确实溢出**时，视为
           * 「这里的滚轮应该交给下游自己去处理」→ 不接管（直接 return）。
           * 注意必须带 `scrollHeight > clientHeight` 条件：内容不溢出的 hidden
           * 祖先（大量纯布局容器）仍然允许接管，否则空白区就滑不动了。 */
          if (
            (cs.overflowY === 'hidden' || cs.overflowY === 'clip')
            && node.scrollHeight > node.clientHeight
          ) return
          if (node === el) break
          node = node.parentElement
        }
      }
      // O146：栈不可滚时**不接管**——否则滚轮会落到外层把 hero 滚成会话态
      // （实测：模板卡全消失、页面变聊天页）。
      if (el.scrollHeight <= el.clientHeight) return
      const target = event.target
      if (target instanceof Node && el.contains(target)) return
      /* O154（1129 用户：「滑到最上面之后再滑就不要有任何反应，一有反应就抖动」）：
       * **边界判断**——已经到顶还向下滚（deltaY<0）/ 到底还向上滚（deltaY>0）时
       * 直接吞掉事件、不写 scrollTop。此前无条件 `scrollTop += deltaY` 会在越界
       * 位置反复赋值，浏览器橡皮筋/回弹 → 抖动（用户实测）。
       * 同时在容器上设了 overscroll-behavior: contain（见 CSS），双保险。 */
      const atTop = el.scrollTop <= 0
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1
      if ((event.deltaY < 0 && atTop) || (event.deltaY > 0 && atBottom)) {
        event.preventDefault()
        return
      }
      el.scrollTop += event.deltaY
      event.preventDefault()
    }
    window.addEventListener('wheel', onWheel, { passive: false })
    return () => { window.removeEventListener('wheel', onWheel) }
  }, [hero, replicationMode])

  // Publishes the two live measurements floating View chrome reads off the
  // scroll body: the seat's height as --dsh-composer-height, so controls clear
  // the composer as it grows, and the scrollport's own height as
  // --dsh-conversation-viewport-height, so a control can sit in the band the
  // seat leaves visible. Callback ref, not an effect; stable identity prevents
  // observer churn while the first blank session fills the resident body
  // outlet.
  const seatObserver = useRef<ResizeObserver | null>(null)
  const seatResizeRef = useCallback((seat: HTMLDivElement | null): void => {
    seatObserver.current?.disconnect()
    seatObserver.current = null
    /* ⭐O258：composerSeat 已移出 scrollBody，成为 .body（[data-conversation-content]）
     * 的最后一个流内子项 → seat.parentElement = .body（不再是滚动体）。
     * 变量仍发布在 .body 上；scrollBody 及其中的视图是它的后代，CSS 变量照常继承。 */
    const scroller = seat?.parentElement ?? null
    if (seat === null || scroller === null) return
    seatObserver.current = new ResizeObserver(() => {
      /* ⑩-O6（2026-11-08 抖动修复）：offsetHeight 本身是整数，但 seat 的 CSS
       * 高度可能是小数（transform 缩放/百分比行高等），ResizeObserver 在
       * **亚像素变化**时也会触发——思考/流式期间 seat 内数字文本更新会让
       * 高度在小数区间来回摆（如 152.4 <-> 152.6），每次都重发变量 ->
       * 滚动体高度跟着变 -> 整页内容上下微移 = 用户看到的「偶尔整页抖动」。
       * 修法：发布值取整到整数像素（<=1px 的视觉差异不可感知，但断开了
       * 亚像素振荡链），且与上次发布值相同则跳过写 DOM。 */
      const composerH = Math.round(seat.offsetHeight)
      const viewportH = Math.round(scroller.clientHeight)
      if (
        scroller.style.getPropertyValue('--dsh-composer-height') === `${composerH}px`
        && scroller.style.getPropertyValue('--dsh-conversation-viewport-height') === `${viewportH}px`
      ) return
      scroller.style.setProperty('--dsh-composer-height', `${composerH}px`)
      scroller.style.setProperty('--dsh-conversation-viewport-height', `${viewportH}px`)
    })
    seatObserver.current.observe(seat)
    seatObserver.current.observe(scroller)
  }, [])

  /* ⭐⭐⭐O305（2026-12-05 用户令「输入框上方会被上方的横排按钮挡住边缘，
   * 这是不可以的，不能接受」）——**实测品牌层高度**并写入 --hl-brand-h，
   * 供 .composerHero :has(> [data-composer-card]) 的 sticky top 消费。
   *
   * ## 为什么必须实测，不能写死
   * 品牌层 = logo 行 + 横排胶囊（含其上下 margin）。胶囊高度/留白任何一次
   * 调整都会改变品牌层总高：O302/O303 加间距后品牌层从 150 变成 160，而
   * sticky top 还写死 150 → 输入卡上边缘被压住 10px（用户截图）。
   * 这类「布局参数变了、别处的魔法数字没跟着变」的事故已发生多次
   * （见 heightlab-composer-scroll skill 的「上移 vs 折叠」节）。
   *
   * ## 实现要点
   * · 与 seatObserver 同款模式：回调 ref + ResizeObserver，取整防亚像素抖动
   * · 只在值变化时写 DOM（ResizeObserver 高频回调，避免无谓重排）
   * · 观察 brandWrap 本身；品牌层不存在（复刻/模块态）时清掉变量回落默认 */
  const brandObserver = useRef<ResizeObserver | null>(null)
  const brandResizeRef = useCallback((brand: HTMLDivElement | null): void => {
    brandObserver.current?.disconnect()
    brandObserver.current = null
    const scroller = brand?.closest<HTMLElement>('[class*="composerHero"], [class*="composerStack"]') ?? null
    if (brand === null || scroller === null) return
    brandObserver.current = new ResizeObserver(() => {
      const brandH = Math.round(brand.offsetHeight)
      if (brandH <= 0) return
      if (scroller.style.getPropertyValue('--hl-brand-h') === `${brandH}px`) return
      scroller.style.setProperty('--hl-brand-h', `${brandH}px`)
    })
    brandObserver.current.observe(brand)
    /* 首帧立即量一次（ResizeObserver 首次回调也在下一帧，先同步写更稳）。 */
    const initial = Math.round(brand.offsetHeight)
    if (initial > 0) scroller.style.setProperty('--hl-brand-h', `${initial}px`)
  }, [])

  const sessionWorkspace = sessionId === undefined
    ? undefined
    : workspaces.items.find(workspace => workspace.sessionIds.includes(sessionId))
  const pendingWorkspace = workspaces.items.find(
    workspace => workspace.workspaceId === pendingWorkspaceId,
  )

  // Clear the pending pick once the session lands in it, or when the picked
  // workspace disappears from a ready list (deleted from the sidebar).
  useEffect(() => {
    if (pendingWorkspaceId === undefined) return
    if (sessionWorkspace?.workspaceId === pendingWorkspaceId
      || (workspaces.phase === 'ready' && pendingWorkspace === undefined)) {
      setPendingWorkspaceId(undefined)
    }
  }, [pendingWorkspaceId, sessionWorkspace?.workspaceId, workspaces.phase, pendingWorkspace])

  const zone: InputZone | undefined =
    session === undefined || inputState === undefined ? undefined : { session, input: inputState }

  // The chip is a selector; label resolution walks the flow top-down:
  //   1. a just-picked workspace (pending) → its title;
  //   2. cold start, no session yet → placeholder ("Choose workspace");
  //   3. the blank session's workspace is in the list → its title;
  //   4. list still loading → cwd folder name bridges so the title does not
  //      flash on refresh (empty cwd → placeholder);
  //   5. list ready but no owning workspace (deleted from the sidebar) →
  //      placeholder, never the deleted folder's name via cwd.
  // A title still automatic reads in the reader's language, matching the
  // sidebar row the same Workspace has there.
  const storedChipTitle = pendingWorkspace?.title
    ?? (sessionId === undefined
      ? undefined
      : sessionWorkspace?.title
        ?? (workspaces.phase === 'ready' || cwd === undefined || cwd === ''
          ? undefined
          : workspaceLabel(cwd)))
  /* O156（2026-11-29 用户确认选 1「显示真实名字」）：**删除别名映射**——
   * O134 十一轮曾把 provision 默认名「我的工作区」映射显示为「工作区」，
   * 造成「同一工作区两处两个名字」（侧栏「我的工作区」/ chip「工作区」）。
   * 现在纯 DSH 原生数据驱动：workspaceDisplayTitle 产出什么就显示什么
   * （「我的工作区」显示「我的工作区」，其他工作区显示其真名）。 */
  const chipTitle = storedChipTitle === undefined
    ? undefined
    : workspaceDisplayTitle(storedChipTitle, t('workspace.defaultName'))

  // The placeholder chip ("Choose workspace") and the Workspace-trigger input travel
  // together: no workspace picked yet (cold start, no session at all), or a
  // blank session whose workspace vanished (deleted from the sidebar). The
  // bar is ONE session-maybe slot rendered unconditionally — inert is a prop,
  // not a different tree, so the textarea DOM survives the transition.
  const inert = sessionId === undefined || (hero && chipTitle === undefined)
  // A raised block is the same inert posture with the blocker's own reason:
  // one disabled textarea, never a second tree. The no-workspace state wins
  // when both hold — picking a workspace is the earlier prerequisite.
  const blocked = !inert && composerBlock !== undefined

  const heroWorkspaceRow = (
    <div className={css.heroWorkspaceRow}>
      <WorkspaceChip
        buttonRef={pickerAnchor}
        /* O156：显示**真实工作区名**（DSH 原生数据驱动）；未选时走
         * placeholder「选择工作区」。 */
        label={chipTitle}
        menuOpen={pickerOpen}
        onClick={() => { setPickerOpen(open => !open) }}
        t={t}
      />
      {/* O134：权限按钮也在托盘层（工作区 chip 右侧）——但 slot 归
       * composer.bar 单父（双父声明=启动挂死，1128 实锤回退），由
       * InputBar 的 footer wrapper 渲染（见 InputBar.tsx）。 */}
      {renderSlot('conversation.hero.workspace', {
        open: pickerOpen,
        anchorRef: pickerAnchor,
        selectedId: pendingWorkspaceId ?? sessionWorkspace?.workspaceId,
        onPick: (workspaceId) => {
          setPickerOpen(false)
          setPendingWorkspaceId(workspaceId)
          void selectWorkspace(workspaceId).catch(() => {
            setPendingWorkspaceId(current => current === workspaceId ? undefined : current)
          })
        },
        onClose: () => { setPickerOpen(false) },
      })}
      {renderSlot('conversation.hero.agentPreset', {})}
    </div>
  )
  /* O134（2026-11-28 用户拍板）：工作区底栏作为 composer.bar 的 footer 传进
   * 输入卡 sticky 根容器——滚动停靠时随卡片一起走，不再被卡片盖住（此前放
   * 栈内卡片之后，用户实测「选择工作区看不到了」）。复刻/模块态底栏保持在
   * 输入框上方（下方独立渲染处），不传 footer。 */
  const composerFooter = hero && !replicationMode && !moduleMode ? heroWorkspaceRow : undefined
  const inputBar = renderSlot('conversation.composer.bar', {
    variant: hero ? 'hero' : 'composer',
    ...(inert
      ? {
        disabled: true,
        placeholder: t('placeholder.workspace'),
        workspacePickerOpen: pickerOpen,
        onRequestWorkspace: () => { setPickerOpen(true) },
      }
      : blocked
        // `blocked`, not `disabled`: the bar refuses input either way, but a
        // block keeps the model seat live because choosing a model is how the
        // user clears it.
        ? { blocked: composerBlock, placeholder: composerBlock.reason }
        : hero ? { placeholder: t('placeholder.hero') } : {}),
    ...(composerFooter !== undefined ? { footer: composerFooter } : {}),
  })

  const composerBar = (
    <div
      ref={stackRef}
      className={clsx(css.composerStack, hero && (replicationMode || moduleMode ? css.composerHeroReplication : css.composerHero))}
      /* O152（1129 用户：「整体上移一下，把模板露出来」）：创作台打开时把整个栈
       * 上移 65px（实测压缩态内容超出窗口 65px）——用内联 style 而非 :has
       * （后者匹配不到子组件类名，实测 seat margin 未生效）。 */
      style={hero && moduleMode && !replicationMode ? { marginTop: -65 } : undefined}
      onScroll={hero && !replicationMode ? onStackScroll : undefined}
    >
      {/* O140（2026-11-29 用户实测「第一排模板和标题被白色东西挡住，能不能去掉」）：
        * 全宽不透明 sticky 遮挡带（composerShield）**移除**——它诞生于 2026-10-21
        * 「标题常驻固定、模板从背后划过」的旧形态：那时需要一层白底把划过的
        * 模板挡掉。O138 两段式滚动后品牌层已随内容滚出、模板不再从标题背后
        * 穿过，这层遮挡只剩副作用：滚动时压住第一排卡与标题（用户截图实锤）。
        * 回滚=恢复 <div className={css.composerShield} aria-hidden />（CSS 类保留）。 */}
      {hero && (replicationMode ? (
        <>
          <HeroShell t={t} renderSlot={renderSlot} />
          {heroWorkspaceRow}
        </>
      ) : (
        // V32：品牌收缩包装层——收缩淡出只作用于普通 hero；复刻态布局
        // （贴顶引导）不参与，保持原结构。
        <div className={css.heroBrandWrap} ref={brandResizeRef}>
          <HeroShell t={t} renderSlot={renderSlot} />
          {/* O131（2026-11-27 用户二次修正）：按钮条在**标题与工作区行中间**。
              O134（2026-11-28）：工作区行挪到输入框下方（见 inputBar 之后）。 */}
          <HeroCategoryBar selected={heroCategory} onSelect={setHeroCategory} compact={hero && rightbarOpen} />
        </div>
      ))}
      {zone !== undefined && renderSlot('conversation.input.dock', zone)}
      {inputBar}
      {/* ⭐⭐O302（2026-12-05 用户实测第二版退回）：「输入框、下方模板的灰色底色、
       * 上方的横排标题，它们之间不能接触在一块儿，必须留一点边距。」
       *
       * ## 为什么只调 margin 不够（第一版失败原因）
       * 工作区托盘（footer）与模板卡用**同一个灰**（--dsw-specific-sidebar-fill
       * #f9fafb），且托盘靠 `margin-top:-16px` 向上缩进卡片背后、底部再向下
       * 延伸约 50px。模板网格的 margin-top 在 flex 里**不会与它合并**，于是
       * 卡片会直接压在托盘下沿上 —— 两块同色灰连成一片，视觉上就是「挤一块」。
       *
       * ## 修法：插入**真实空白间隔层**
       * 这是一个独立的 flex 兄弟，高度 20px，背景透明（露出页面底色）。
       * 它排在 inputBar（含托盘）之后、模板网格之前，所以不论托盘向下延伸
       * 多少，卡片都不会再贴上去；这块白是货真价实的「缝」，不是同色补法。
       * ⭐O307（2026-12-05 用户：「内容离输入框都有点远，我们原来好像没有这么远」）：
       * 高度 36 → **0（整层删除）**。O302/O303 连加 margin+间隔层后实测
       * 卡片底→网格顶达到 **108px**（用户判「太远」），远超当时的缝需求。
       * 缝隙现在由 .composerHero 的栈 gap + 托盘下沿自身留白保证，
       * 不需要额外挂一层。⛔ 不要再加回来——需要更大缝时调托盘 padding。
       * ⛔ 也不许改用 box-shadow / 同色伪元素补缝（用户明确要「留边距」）。
       * ⛔ 不要动 .composerHero 的 padding-bottom:40px（滚动行程契约，O207 七轮）。 */}
      {hero && !replicationMode ? (
        <div aria-hidden style={{ height: 0, flex: 'none' }} data-hl-hero-gap="tpl" />
      ) : null}
      {/* O131（2026-11-27 用户拍板）：输入框下方=类目模板大卡区。原「精选
          模板网格」HeightLabVideoGrid 隐藏保留（回滚=恢复下行、摘除
          HeroCategoryCards）：
      {hero && !replicationMode && !moduleMode && <HeightLabVideoGrid />} */}
      {/* O134 十五轮：创作台打开（右栏挤压）→ 卡片压缩形态（两字+图）；
        * moduleMode 且右栏未开（0.5.7 创作模式中间不放模板）→ 维持隐藏。 */}
      {hero && !replicationMode && (!moduleMode || rightbarOpen)
        && <HeroCategoryCards category={heroCategory} compact={hero && rightbarOpen} />}
      {/* O142（1129 用户：「可以不上滑，但滑动时要有输入框折叠动效」）：尾部
        * 24px 透明垫片提供折叠行程（一次轻滑输入框压成一行、模板随之上移）。
        * 注：曾试动态测量高度 → ResizeObserver 自反馈把栈撑到 12178px
        * （垫片变高→栈变高→再测量=死循环实锤），故固定值。 */}
      {hero && !replicationMode && (
        /* ⭐⭐⭐O318（2026-12-08）：右栏打开态的剩余空间**改由本垫片吸收**。
         * 原来由网格的 `margin-top: auto` 吃掉 → 卡片越少缝越宽（品牌 4 张
         * 时约 230px）。现在网格改成固定 20px（ConversationRoot.module.css
         * 的同名注释），空白下移到网格**下方** → 栈总高度不变、滚动行程不变，
         * 「输入卡 → 网格」间距对所有分类恒定。
         * ⛔ marginTop:auto 只在 flex 列有剩余空间时生效（右栏关闭时为 0）。 */
        <div aria-hidden style={{ height: 24, flex: 'none', marginTop: 'auto' }} />
      )}
    </div>
  )

  // HeightLab V32：离开 hero 再回来时（新会话/返回首页），栈内滚动位置与
  // 收缩变量必须归零——溢出被收回时 scrollTop 静默清零、不触发 scroll
  // 事件，残留的 --hl-collapse=1 会让品牌区在初始态就被隐藏。
  useEffect(() => {
    if (phase !== 'hero') return
    const el = stackRef.current
    if (el === null) return
    el.scrollTop = 0
    el.style.removeProperty('--hl-collapse')
    /* O144：--hl-squeeze 一并归零——否则 scrollTop 被重置后折叠态残留
     * （实测 st=0 但 squeeze=1.000、卡片停在 84px 折叠高）。 */
    el.style.removeProperty('--hl-squeeze')
    // O147：品牌层不再由 JS 位移（见 onStackScroll 注释）。
    el.style.removeProperty('--hl-card-rise')
  }, [phase])

  const composer = renderSlotChain(
    'conversation.composer',
    { sessionId, session, pendingInteraction },
    { fallback: composerBar, fallbackOnly: sessionId === undefined, overlay: true },
  )

  // Sticky wraps the whole chain output (fallback + elected overlay), not
  // only `.composerStack`: overlay:true renders those as siblings, and sticky
  // on the fallback alone would leave a business-owned takeover at the content
  // end off-screen when the user is not pinned to the floor.
  const composerSeat = (
    <div ref={seatResizeRef} className={css.composerSeat} data-composer-seat="" data-conversation-region="composer">
      {composer}
    </div>
  )

  return (
    <div
      ref={setBody}
      className={clsx(css.body, props.variant === 'embedded' && css.embeddedBody)}
      data-conversation-content=""
      data-conversation-session={sessionId}
      data-conversation-region="chat"
      data-content-phase={phase}
      data-hl-conversation-body=""
    >
      {/* 2026-10-21 用户拍板：余额提醒放在**大标题上方的空白区**。
          必须脱离滚动流（绝对定位在 .body 内）：
          它原先放在 composerStack 里，使栈高 758 > 可视区 601，静止态就被
          滚掉 116px，提示条被顶出可视区、视觉上压住大标题。
          脱流后既不参与 hero 的 sticky/收缩计算，也不影响输入框周围布局。 */}
      {hero && !replicationMode && (
        <div className={css.quotaNoticeSlot}>
          <QuotaNotice />
        </div>
      )}
      {/*
       * ⭐⭐⭐O258（2026-12-04 用户：「整个对话页面上下滑动时，输入框会像弹簧
       * 一样跟着动，这是不对的，输入框应该不能跟着滑动」）——**结构性根治**：
       *
       * 旧结构把 composerSeat 放在 `.scrollBody`（overflow-y:auto 的滚动体）
       * 内部，用 `position: sticky; bottom: 0` 假装固定。sticky 的元素平时在
       * 流内，滚动/惯性/回弹时先跟内容走一小段才粘住 → 被放大成「弹簧感」
       * （O257 曾改 absolute 导致旧对话输入框滚出视野，已回滚）。
       *
       * 现在：composerSeat 是 `.scrollBody` 的**兄弟**（.body flex 列的最后一
       * 行）——滚动体只装 Views，seat 天然不参与滚动，不需要 sticky/absolute。
       * hero 态 scrollBody 为空（Views 为 null）→ CSS 里 `display:none`，
       * seat 仍以 margin-top 定位在原落点（几何不变）。
       */}
      <div className={css.scrollBody} data-conversation-scroll="">
        {sessionId === undefined ? null : <Views />}
      </div>
      {composerSeat}
      <WidthControls container={body} phase={phase} />
    </div>
  )
}
