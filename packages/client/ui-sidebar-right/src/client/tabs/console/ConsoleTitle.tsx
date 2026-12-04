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
/* ⭐O298（2026-12-05 用户令「选中了哪个标签页，就应该叫什么名字」）：
 * 通用模板向导打开时 ConsoleBody 写入的模板名。不写它时本键为空串。 */
const TEMPLATE_KEY = 'hl-console-template'
/* ConsoleBody 在 onModuleOpen / 挂载恢复时写入的模块态（含 name）。
 * 这是**资产面板**（声音克隆 / 形象定制 / 人物）的唯一真源。 */
const MODULE_KEY = 'hl-module-console'

const readAgent = (): string => {
  try { return sessionStorage.getItem(AGENT_KEY) ?? '' } catch { return '' }
}

/** 读通用模板名。返回 '' 表示「当前开的是 8 个产品级模板 / 资产模块」。 */
const readTemplateName = (): string => {
  try { return sessionStorage.getItem(TEMPLATE_KEY) ?? '' } catch { return '' }
}

/** 读当前模块态的名称。返回 '' 表示「当前不是资产模块态」。 */
const readModuleName = (): string => {
  try {
    const raw = sessionStorage.getItem(MODULE_KEY)
    if (raw === null) return ''
    const parsed = JSON.parse(raw) as { name?: unknown; moduleId?: unknown }
    /* 只有真正带 moduleId 的记录才算模块态 —— 空对象/坏数据一律当「没有」，
     * 否则会把标题清成空串（比显示错名字更糟）。 */
    if (typeof parsed?.moduleId !== 'string' || parsed.moduleId === '') return ''
    return typeof parsed.name === 'string' ? parsed.name : ''
  } catch {
    return ''
  }
}

export function ConsoleTitle(_props: ConsoleTitleProps): ReactNode {
  const [agentId, setAgentId] = useState<string>(readAgent)
  const [moduleName, setModuleName] = useState<string>(readModuleName)
  const [templateName, setTemplateName] = useState<string>(readTemplateName)

  useEffect(() => {
    const onAgent = (e: Event): void => {
      const id = (e as CustomEvent<{ agentId?: unknown }>).detail?.agentId
      if (typeof id === 'string' && id !== '') setAgentId(id)
    }
    /* ── ⭐⭐O235（2026-12-03 用户）「这个标签页怎么显示电商图片什么东西呢？
     * 是标签页的名字不对吧？修复一下，同时检查有没有其他标签页还存在这个问题。」
     *
     * ## 根因
     * 本组件原来**只**监听 `hl-console-agent-changed`（模板身份 agentId），
     * 完全不认**模块态**（声音克隆 / 形象定制 / 人物）。
     * 点这些资产卡时 ConsoleBody 走的是 `onModuleOpen` → 只写
     * `hl-module-console`，**不动 agentId**；而 agentId 还停在上一次
     * 打开的模板（比如「电商图片制作」）→ 标题显示与内容无关的旧名字。
     *
     * ## 修法（优先级：模块态 > 模板身份）
     *   · 有模块态 → 用模块名（声音克隆 / 形象定制 / 人物）
     *   · 否则 → 用 consoleTitleOf(agentId)（模板名 / 创作控制台）
     * 监听两条通道：agent 事件 + 模块事件（新建，见 ConsoleBody）。
     * 另外每次挂载补读两者，覆盖「Title 比 Body 先挂载」。
     *
     * ⛔ 不要只加事件不读 storage —— Body 卸载后 tab 仍在，标题要能恢复。
     * ⛔ 不要在模块态为空时把标题置空 —— 回落模板名/兜底名。 */
    const onModule = (): void => { setModuleName(readModuleName()) }
    /* ⭐O298：模板名事件（detail.name 由 ConsoleBody 写入，空串=关掉通用模板）。 */
    const onTemplate = (e: Event): void => {
      const name = (e as CustomEvent<{ name?: unknown }>).detail?.name
      setTemplateName(typeof name === 'string' ? name : readTemplateName())
    }
    window.addEventListener('hl:console-agent-changed', onAgent)
    window.addEventListener('hl:console-module-changed', onModule)
    window.addEventListener('hl:console-template-changed', onTemplate)
    /* 兜底：Title 可能早于 Body 挂载，挂载后补读一次。 */
    setAgentId(readAgent())
    setModuleName(readModuleName())
    setTemplateName(readTemplateName())
    return () => {
      window.removeEventListener('hl:console-agent-changed', onAgent)
      window.removeEventListener('hl:console-module-changed', onModule)
      window.removeEventListener('hl:console-template-changed', onTemplate)
    }
  }, [])

  /* 优先级（O298）：模块态 > 通用模板名 > 8 个产品级模板（agentId）> 兜底名。
   * 用户原话：「选中了哪个标签页，就应该叫什么名字」——车内主播不能再叫
   * 爆款视频复刻。 */
  return <span>{moduleName !== '' ? moduleName : (templateName !== '' ? templateName : consoleTitleOf(agentId))}</span>
}
