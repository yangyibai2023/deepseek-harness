/**
 * HeightLab O172 布局终版（2026-11-30 用户拍板）：右侧控制台/向导是否打开。
 * 打开 → 中间开始页整体上移（从上往下，底部留白）；未点开保持原构图。
 * 信号 = 既有开台/关台事件（hl:open-console / open-template-console /
 * open-module-console / close-console / mode-change）+ localStorage 初值
 * （reload 时右栏可能已持久化打开；该初值兜不到的场景由下一次事件自愈）。
 * 供 ConversationRoot / ConversationMainPanel 两个 root 挂 data-console-open。
 */
import { useEffect, useState } from 'react'

export function useConsoleOpenState(): boolean {
  const [open, setOpen] = useState(() => {
    try {
      const mode = localStorage.getItem('hl-console-mode')
      /* ⭐O175ay：agent = 模板 Agent 统一模式（第 2~8 个模板都用它）。 */
      return mode === 'replication' || mode === 'module' || mode === 'agent'
    } catch { return false }
  })
  useEffect(() => {
    const open = (): void => { setOpen(true) }
    const close = (): void => { setOpen(false) }
    const onMode = (event: Event): void => {
      const mode = (event as CustomEvent<{ mode?: unknown }>).detail?.mode
      setOpen(typeof mode === 'string' && mode !== '')
    }
    window.addEventListener('hl:open-console', open)
    window.addEventListener('hl:open-template-console', open)
    window.addEventListener('hl:open-module-console', open)
    window.addEventListener('hl:close-console', close)
    window.addEventListener('hl:mode-change', onMode)
    return () => {
      window.removeEventListener('hl:open-console', open)
      window.removeEventListener('hl:open-template-console', open)
      window.removeEventListener('hl:open-module-console', open)
      window.removeEventListener('hl:close-console', close)
      window.removeEventListener('hl:mode-change', onMode)
    }
  }, [])
  return open
}
