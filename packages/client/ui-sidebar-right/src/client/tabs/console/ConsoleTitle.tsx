/** 创作控制台的 chip 标题。
 *
 * ⭐O206（2026-12-03 用户令）：按模板显示不同名字，不再一律「创作控制台」。
 * 用户原话：「比如说，『爆款视频复刻』就叫『爆款视频复刻』，
 * 『口播视频制作』就叫『口播视频制作』，而不是显示通用的『创作控制台』」。
 *
 * 数据来源两条（首帧正确 + 后续跟随）：
 *   ① sessionStorage['hl-console-agent'] —— ConsoleBody 的 effect 写入，
 *      覆盖「Title 比 Body 先挂载」与「Body 卸载后 tab 仍在」
 *   ② window 事件 'hl:console-agent-changed' —— Body 的 agentId 变化时实时同步
 * 两者都由 ConsoleBody 维护，标题侧只读，不改任何开台逻辑。 */
import { useEffect, useState, type ReactNode } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { consoleTitleOf } from '../../templateAttribution.ts'

export type ConsoleTitleProps = PropsRuntime<'sidebar.right.pane.tab'>

const AGENT_KEY = 'hl-console-agent'

const readAgent = (): string => {
  try { return sessionStorage.getItem(AGENT_KEY) ?? '' } catch { return '' }
}

export function ConsoleTitle(_props: ConsoleTitleProps): ReactNode {
  const [agentId, setAgentId] = useState<string>(readAgent)

  useEffect(() => {
    const onChanged = (e: Event): void => {
      const id = (e as CustomEvent<{ agentId?: unknown }>).detail?.agentId
      if (typeof id === 'string' && id !== '') setAgentId(id)
    }
    window.addEventListener('hl:console-agent-changed', onChanged)
    /* 兜底：若 Title 挂载时 Body 还没写 storage，补读一次（覆盖迟到挂载）。 */
    setAgentId(readAgent())
    return () => { window.removeEventListener('hl:console-agent-changed', onChanged) }
  }, [])

  return <span>{consoleTitleOf(agentId)}</span>
}
