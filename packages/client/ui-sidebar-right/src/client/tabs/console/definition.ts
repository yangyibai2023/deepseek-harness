/**
 * HeightLab 创作控制台（营销模式）：按需出现的页面型 tab。
 * 不注册 guide 入口——指南页不列出、用户无法点击打开；
 * 仅在做同款/聊天意图触发 openTab(kind) 时出现（见 hl:open-console）。
 */
import type { SidebarRightTabDefinition } from '../../tab-registry.ts'
import { consoleTitleOf } from '../../templateAttribution.ts'

export const CONSOLE_ID = '@heightlab/dsh-client-ui-sidebar-right/console'
export const CONSOLE_KIND = 'heightlab-console'

/** ConsoleBody 写入当前 agentId 的 sessionStorage key（O206）。 */
export const CONSOLE_AGENT_KEY = 'hl-console-agent'

export function consoleDefinition(): SidebarRightTabDefinition {
  return {
    id: CONSOLE_ID,
    kind: CONSOLE_KIND,
    priority: 'builtin',
    /* ⭐O206（2026-12-03 用户令）：按模板显示标题，不再一律「创作控制台」。
     * 这里读 ConsoleBody 写入的 sessionStorage —— 该函数在 tab 渲染时求值，
     * 拿得到最新 agentId；agentId 变化时 ConsoleTitle 组件会实时更新，
     * 本静态标题作为首帧/兜底值。未知 agentId → 「创作控制台」。 */
    title: () => {
      try {
        return consoleTitleOf(sessionStorage.getItem(CONSOLE_AGENT_KEY))
      } catch {
        return consoleTitleOf(null)
      }
    },
  }
}
