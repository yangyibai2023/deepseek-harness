/**
 * 模板归属单一权威源（2026-12-02 O190 立）
 *
 * ## 为什么要有这个文件
 * 「这个会话是哪个模板的」这个问题，此前在**两个地方各写了一份映射**，
 * 且判据还不一致——这正是不停「修一个坏一个」的结构性原因：
 *
 *   · `index.ts`（本次会话切会话 → 是否自动开右栏）
 *       只看 `draft`（hlKouboWizard 等表单快照）
 *   · `ConsoleBody.tsx`（面板内 agentId 推断）
 *       同时看 `workflow.template`（**最权威**）+ draft
 *
 * 后果（2026-12-02 用户实测「点用过模板的对话，右栏根本没打开」）：
 *   会話 `session-63d4627b` 的服务端状态是
 *     {"workflow":{"template":"小红书图文","stage":"拆解","status":"start"},
 *      "draft":null}
 *   —— 有 workflow、**没有** draft。
 *   `index.ts` 只认 draft → 判「无快照」→ 不弹右栏。
 *   而 ConsoleBody 的判据认 workflow → 两处打架。
 *
 * ## 本文件的契约
 * 1. `AGENT_BY_TEMPLATE` 的键必须与 **MCP 侧 `workflowStage.ts` 的
 *    `TEMPLATE_STAGES` 键逐字符一致**（服务端上报什么名字，这里就认什么）。
 * 2. `AGENT_BY_SNAPSHOT` 的键必须与各向导写进 draft 的 key 一致
 *    （`hlXxxWizard`）。
 * 3. 新增模板时**只改这里**；两处消费方自动同步。
 * 4. 权威度顺序：`workflow.template` > `draft` 快照 key
 *    （前者由 agent 主动上报，与后续聊天无关；后者是 UI 表单快照，
 *     用户可能填了一半就退出，甚至从没填过）。
 *
 * ⛔ 不要在别处再复制这两张表——要加模板就改本文件。
 */

/** 服务端 `workflow.template` → agentId。
 *  键必须与 services/mcp-tools/src/tools/workflowStage.ts 的 TEMPLATE_STAGES 一致。 */
export const AGENT_BY_TEMPLATE: Readonly<Record<string, string>> = {
  视频复刻: 'replication',
  口播视频: 'koubo',
  带货视频: 'daohuo',
  Vlog视频: 'vlog',
  小红书图文: 'xiaohongshu',
  电商图片: 'dianshang',
  海报图片: 'poster',
  PPT生成: 'ppt',
}

/** `draft` 里的向导快照 key → agentId。
 *  键必须与各向导组件写入 sessionStorage/服务端 draft 的 key 一致。 */
export const AGENT_BY_SNAPSHOT: ReadonlyArray<{ key: string; agent: string }> = [
  { key: 'hlWizard', agent: 'replication' },
  { key: 'hlPosterWizard', agent: 'poster' },
  { key: 'hlDaohuoWizard', agent: 'daohuo' },
  { key: 'hlKouboWizard', agent: 'koubo' },
  { key: 'hlVlogWizard', agent: 'vlog' },
  { key: 'hlDianshangWizard', agent: 'dianshang' },
  { key: 'hlXhsWizard', agent: 'xiaohongshu' },
  { key: 'hlPptWizard', agent: 'ppt' },
]

/** 从 draft 里认出「这是哪个模板的会话」。返回 null = draft 里没有模板快照。 */
export function agentOfDraft(draft: Record<string, unknown> | null | undefined): string | null {
  if (draft === null || draft === undefined) return null
  for (const { key, agent } of AGENT_BY_SNAPSHOT) {
    const v = draft[key]
    if (v !== undefined && v !== null) return agent
  }
  return null
}

/** 从 workflow.template 认出 agentId。返回 null = workflow 缺失或模板名未登记。 */
export function agentOfWorkflow(workflow: unknown): string | null {
  if (workflow === null || typeof workflow !== 'object') return null
  const t = (workflow as { template?: unknown }).template
  if (typeof t !== 'string' || t === '') return null
  return AGENT_BY_TEMPLATE[t] ?? null
}

export interface SessionStateLike {
  workflow?: unknown
  draft?: Record<string, unknown> | null
}

export interface InferredAgent {
  /** 推断出的 agentId；null = 该会话没有任何模板痕迹。 */
  agent: string | null
  /** 命中来源：'workflow'（最权威）/ 'draft' / null。 */
  from: 'workflow' | 'draft' | null
}

/**
 * 统一的「这个会话属于哪个模板」判定。
 *
 * 权威度顺序（与 ConsoleBody 既有语义一致）：
 *   ① `workflow.template`（agent 主动上报，最权威，与后续聊天无关）
 *   ② `draft` 里的向导快照 key（UI 表单快照，可能只是填了一半）
 *   ③ 都没有 → null（不是模板会话，右栏不该自动弹）
 */
export function inferSessionAgent(state: SessionStateLike | null | undefined): InferredAgent {
  if (state === null || state === undefined) return { agent: null, from: null }
  const byWf = agentOfWorkflow(state.workflow)
  if (byWf !== null) return { agent: byWf, from: 'workflow' }
  const byDraft = agentOfDraft(state.draft)
  if (byDraft !== null) return { agent: byDraft, from: 'draft' }
  return { agent: null, from: null }
}

/* ⭐O206（2026-12-03 用户令）：右栏标题按模板显示，不再一律「创作控制台」。
 *
 * 用户原话：「打开右侧边栏之后，显示的都叫『创作控制台』……我希望它能根据每个
 * 模板显示不同的名字。比如说，『爆款视频复刻』就叫『爆款视频复刻』，
 * 『口播视频制作』就叫『口播视频制作』」。
 *
 * 名称必须与聊天框下方模板卡的**用户可见文字逐字符一致**
 * （来源：ui-conversation 的 `AGENT_READY` 表，其 key 就是卡片 displayName）：
 *   海报图片制作 / 带货视频制作 / 口播视频制作 / Vlog 视频制作 /
 *   电商图片制作 / 小红书图文生成 / PPT 一键生成 / 爆款视频复刻
 *
 * ⛔ 这是 agentId → 显示名的唯一权威表。要改文案只改这里。
 * ⛔ 兜底文案「创作控制台」保留：agentId 未知时（老数据/未来新模板未登记）
 *    宁可显示通用名，也不要显示空白或 agentId 原文。 */
export const TITLE_BY_AGENT: Readonly<Record<string, string>> = {
  replication: '爆款视频复刻',
  koubo: '口播视频制作',
  daohuo: '带货视频制作',
  vlog: 'Vlog 视频制作',
  xiaohongshu: '小红书图文生成',
  dianshang: '电商图片制作',
  poster: '海报图片制作',
  ppt: 'PPT 一键生成',
}

/** 右栏标题兜底（agentId 未知时）。 */
export const CONSOLE_TITLE_FALLBACK = '创作控制台'

/** agentId → 右栏标题。未知 agentId 返回兜底名。 */
export function consoleTitleOf(agentId: string | null | undefined): string {
  if (typeof agentId !== 'string' || agentId === '') return CONSOLE_TITLE_FALLBACK
  return TITLE_BY_AGENT[agentId] ?? CONSOLE_TITLE_FALLBACK
}
