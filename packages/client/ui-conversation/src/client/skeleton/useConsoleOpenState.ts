/**
 * HeightLab O172 布局终版（2026-11-30 用户拍板）：右侧控制台/向导是否打开。
 * 打开 → 中间开始页整体上移（从上往下，底部留白）；未点开保持原构图。
 *
 * ## 信号有三层（2026-12-03 O208 修）
 *
 * ① **DOM 事实（权威）**：观测面板根节点的 `data-sidebar-right-open`
 *    （SidebarRight.tsx:314 写入）。展开→属性出现，收起→属性消失。
 *    用 MutationObserver（attributes + childList）同步。
 *
 * ② 事件（快速响应）：hl:open-console / open-template-console /
 *    open-module-console / close-console / mode-change
 *
 * ③ localStorage 初值（reload 时右栏可能已持久化打开）
 *
 * ## ⛔ 为什么必须加 ①（2026-12-03 用户实测 bug）
 * 用户报告：「关闭右侧边栏回到开始页面时，这 8 个模板和输入框的距离不对了，
 * 会自动往下挪了很多，离输入框很远」。
 *
 * 根因：用户点**收起按钮**走的是 `controller.toggleExpanded()`，而
 * `hl:close-console` / `hl:rightbar-open{open:false}` 都**不在那条路径上**
 * （lib 只包装了 `layout.openRightbar/closeRightbar`，toggleExpanded 绕过它）。
 * → 本 hook 的 `open` 卡在 `true` → `data-console-open='1'` 一直挂着 →
 * O208 的打开态布局（`--hl-seat-reserve:70px` + 网格顶边距覆盖为 auto）
 * 在右栏已收起后仍生效 → 模板网格被推到底部，与输入框之间出现大段空白。
 * （注：O318 已把该顶边距从 auto 改成固定 20px，所以现在这个残留态不会再
 * 产生「大段空白」；但 hook 仍必须以 DOM 为权威信号——否则打开态的其他
 * 几何变量会继续错挂。）
 *
 * 修复后：无论用户是点收起按钮、快捷键、还是程序性调用，
 * 只要面板 DOM 上的 `data-sidebar-right-open` 消失，本 hook 立即回到 false，
 * 布局回到「刚打开 App」的原始几何。
 *
 * 供 ConversationRoot / ConversationMainPanel 两个 root 挂 data-console-open。
 */
import { useEffect, useState } from 'react'

/** 面板根节点上的展开标记（SidebarRight.tsx:314：`data-sidebar-right-open={expanded || undefined}`）。 */
const PANEL_OPEN_SELECTOR = '[data-sidebar-right-open]'

const isPanelOpenInDom = (): boolean => {
  try { return document.querySelector(PANEL_OPEN_SELECTOR) !== null } catch { return false }
}

export function useConsoleOpenState(): boolean {
  const [open, setOpen] = useState(() => {
    try {
      const mode = localStorage.getItem('hl-console-mode')
      /* ⭐O175ay：agent = 模板 Agent 统一模式（第 2~8 个模板都用它）。 */
      const initial = mode === 'replication' || mode === 'module' || mode === 'agent'
      /* DOM 优先：若右栏此刻并不在页面上，初值不能是 true
       * （否则关掉右栏再 reload 会闪一下打开态布局）。 */
      return initial && isPanelOpenInDom()
    } catch { return false }
  })

  useEffect(() => {
    const openIt = (): void => { setOpen(true) }
    const onMode = (event: Event): void => {
      const mode = (event as CustomEvent<{ mode?: unknown }>).detail?.mode
      setOpen(typeof mode === 'string' && mode !== '')
    }
    /* ⭐ 权威同步：以 DOM 上是否存在 data-sidebar-right-open 为准。
     * 这一条覆盖「点收起按钮」等所有不派发事件的路径 —— 见文件头注释。 */
    const syncFromDom = (): void => { setOpen(isPanelOpenInDom()) }

    window.addEventListener('hl:open-console', openIt)
    window.addEventListener('hl:open-template-console', openIt)
    window.addEventListener('hl:open-module-console', openIt)
    window.addEventListener('hl:mode-change', onMode)

    syncFromDom()
    const observer = new MutationObserver(syncFromDom)
    try {
      observer.observe(document.body, {
        attributes: true,
        attributeFilter: ['data-sidebar-right-open'],
        childList: true,
        subtree: true,
      })
    } catch { /* 非致命：observer 不可用时退化到纯事件模式 */ }

    return () => {
      window.removeEventListener('hl:open-console', openIt)
      window.removeEventListener('hl:open-template-console', openIt)
      window.removeEventListener('hl:open-module-console', openIt)
      window.removeEventListener('hl:mode-change', onMode)
      observer.disconnect()
    }
  }, [])
  return open
}
