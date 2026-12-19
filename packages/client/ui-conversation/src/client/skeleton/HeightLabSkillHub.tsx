/**
 * HeightLab 2026-10-14：技能中心（左侧「技能」一级入口的落地页）。
 * 三栏：① 官方技能市场（内置精选，SKILL_BODIES 注册表）
 *      ② 我的技能（$DSH_HOME/skills 用户沉淀，host /hl/skills CRUD）
 *      ③ 创建（表单直建 / 去聊天沉淀）。
 * 官方「使用」与我的「使用」都经 hl:fill-draft 注入加载指令；
 * 创建走聊天 = 关闭技能中心回到会话，附沉淀引导草稿。
 */
import clsx from 'clsx'
import type { ReactNode } from 'react'
import { useCallback, useEffect, useState } from 'react'
import { Button, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import { SKILL_BODIES } from './HeightLabSkillBodies.ts'
import { skillArtwork, skillArtStyle } from './HeightLabSkillArtwork.tsx'
import css from './HeightLabSkillHub.module.css'

/* ── O214（2026-12-03 用户：「字体及 SVG 图标风格不一致」+ 规范 §四.3「全中文」）──
 *
 * 技能 SKILL.md 的 frontmatter 里是 `name: heightlab-studio-xxx` /
 * `description: ...` 这类**英文键值**。旧实现直接取 body 第一行非空非标题行，
 * 结果卡片描述区显示成「name: heightlab-studio-brand-strategy」——
 * 既不是描述，又是英文元数据，两处都违背规范。
 *
 * 修法：跳过 frontmatter 键值行（`xxx:` 形式）与分隔线，取第一行真正的
 * **自然语言描述**；若 description 键存在则优先用它。
 */
const skillDescriptionOf = (body: string): string => {
  const lines = body.split('\n').map(l => l.trim())
  // 优先取 frontmatter 的 description 值
  const descLine = lines.find(l => /^description:\s*\S/i.test(l))
  if (descLine !== undefined) {
    const v = descLine.replace(/^description:\s*/i, '').trim()
    if (v !== '') return v
  }
  // 否则取第一行「不是 key: value、不是标题、不是分隔线」的内容
  const natural = lines.find(l =>
    l !== '' && !l.startsWith('#') && l !== '---'
    && !/^[a-z_][a-z0-9_-]*:\s/i.test(l))
  return natural ?? ''
}

type UserSkill = {
  name: string
  description: string
  updatedAt: number
  /** O216：官方随包技能（云端下发）——「我的技能」页只展示非官方的用户沉淀。 */
  isOfficial?: boolean
  /** O216：用户自选图标（emoji/短文本）；缺省时按名字哈希自动生成。 */
  icon?: string
  /** O216：用户自定义展示名（不改目录名，避免与 skill 工具按名加载脱节）。 */
  displayName?: string
}
/* ── O216（2026-12-03 用户令）───────────────────────────────────────────
 * 「1. 隐藏并下线技能市场。2. 隐藏并下线技能广场。3. 将『创建技能』变成一个
 *   按钮，放到合适的位置。6. 把发布变成共享。」
 *
 * 页签从 5 个收敛到 2 个：官方精选 / 我的技能。
 * 技能市场（market）与技能广场（square）**下线但代码全保留**（同 O214 的
 * 画布/连接做法：只从 Tab 列表移除，渲染分支与所有函数原样留着，改回即恢复）。
 * 「创建技能」从页签降级成「我的技能」页右上角的一个按钮。 */
type Tab = 'official' | 'mine'
/** ⛔ 下线开关：改 true 即恢复「技能市场 / 技能广场」两个页签。 */
const SHOW_MARKET_AND_SQUARE: boolean = false
/** ⭐O562（2026-12-19 用户令）：「官方精选」暂停开放（功能保留、内容为 0）。
 * 官方精选页签与其技能全部隐藏；恢复时改 true 即可（SKILL_BODIES 数据保留）。 */
const SHOW_OFFICIAL: boolean = false

/** 在线市场的一条结果（与 /hl/skills/market 返回一致）。 */
interface MarketSkill {
  slug: string
  namespace?: string
  name: string
  description: string
  installs?: number
  downloads?: number
  version?: string
  category?: string
  homepage?: string
}

function loadUserSkills(): Promise<UserSkill[]> {
  return fetch('/hl/skills', { cache: 'no-store' })
    .then(r => r.json())
    .then(d => (Array.isArray(d?.skills) ? d.skills : []))
    .catch(() => [])
}

type SkillDialog =
  | { kind: 'rename'; skill: UserSkill; value: string }
  | { kind: 'icon'; skill: UserSkill; value: string }
  | { kind: 'share'; skill: UserSkill; spaces: Array<{ id: string; name: string }>; targetId: string }
  | { kind: 'delete'; skill: UserSkill }

export function HeightLabSkillHub({ onClose, embedded }: { onClose: () => void; embedded?: boolean }): ReactNode {
  const [tab, setTab] = useState<Tab>('mine')
  /* N7b（0.5.7 技能广场）：社区共享——浏览他人发布 / 发布我的 / 一键安装。 */
  interface SquareRow {
    id: number
    owner_name: string
    name: string
    description: string
    installs: number
    mine: boolean
  }
  const [square, setSquare] = useState<SquareRow[] | null>(null)
  const [squareBusy, setSquareBusy] = useState(false)
  const [mine, setMine] = useState<UserSkill[] | null>(null)
  /* O216：创建技能从「页签」改成「弹层/内联表单」——用独立开关控制。 */
  const [createOpen, setCreateOpen] = useState(false)
  /* ⭐O550 F1：改名/换头像/共享/删除统一走原生 Modal（替代 window.prompt/confirm）。 */
  const [dialog, setDialog] = useState<SkillDialog | null>(null)
  /* O216（用户：「现有的这些 13 个技能应该是官方精选，我的技能页是用户沉淀的，
   * 没有的话就是零」）：把接口返回的官方技能过滤掉。
   * 判据来自宿主 `/hl/skills` 的 `isOfficial` 字段（云端下发清单命中）。
   * ⛔ 不用名字前缀猜 —— 用户自建技能也可能叫 heightlab-agent-xxx。 */
  const mySkills = (mine ?? []).filter(skill => skill.isOfficial !== true)
  const [form, setForm] = useState({ name: '', description: '', steps: '' })
  const [creating, setCreating] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  /* 在线市场（2026-10-22）：原来「官方技能市场」栏只是 13 个编译期硬编码，
   * 用户无法从这里装新技能。现在接 /hl/skills/market（skillhub.cn 同源），
   * 与 Agent 侧 capability_search 搜到的是同一批。 */
  const [marketQuery, setMarketQuery] = useState('')
  const [market, setMarket] = useState<MarketSkill[] | null>(null)
  const [marketBusy, setMarketBusy] = useState(false)

  const refreshMine = useCallback((): void => {
    loadUserSkills().then(list => setMine(list))
  }, [])
  useEffect(() => { refreshMine() }, [refreshMine])

  /* HeightLab（2026-10-22）：让外部能直接落到「我的技能」页。
   *
   * 场景：模型刚沉淀完一个技能，回复里要告诉用户「已存到 插件·技能 → 我的技能」，
   * 并给一个可点链接直达。只给文字，用户还得自己找三层入口。
   *
   * 这里必须处理**两种时序**，否则链接会「打开技能中心但停在官方精选」：
   *   ① 本组件已挂载 → 直接监听 hl:open-skill 生效；
   *   ② 本组件尚未挂载（页面刚开、或当前不在技能页）→ 事件先于挂载到达，
   *      监听器还没注册，事件丢掉。调用方同时写入 `window.__hlPendingSkillTab`，
   *      我们在挂载时消费一次。
   *
   * `refreshMine` 必须重跑：新写的 SKILL.md 是刚落盘的，组件缓存的列表还是旧的。
   * 消费后立刻清标记（与 ConversationRoot 消费 __hlPendingHub 同一条纪律：
   * 不清就会在下次挂载时被再消费一次，表现为「关掉后又被弹回去」）。 */
  useEffect(() => {
    const applyTab = (tab?: Tab, refresh?: boolean): void => {
      /* O562：官方精选已隐藏，指向 official 的旧链接统一落到「我的技能」。 */
      setTab(!SHOW_OFFICIAL && tab === 'official' ? 'mine' : (tab ?? 'mine'))
      if (refresh !== false) refreshMine()
    }
    const onOpenSkill = (event: Event): void => {
      const detail = (event as CustomEvent<{ tab?: Tab; refresh?: boolean }>).detail
      applyTab(detail?.tab, detail?.refresh)
    }
    window.addEventListener('hl:open-skill', onOpenSkill)
    const pending = (window as unknown as { __hlPendingSkillTab?: Tab | null }).__hlPendingSkillTab
    if (pending !== undefined && pending !== null) {
      ;(window as unknown as { __hlPendingSkillTab?: Tab | null }).__hlPendingSkillTab = null
      applyTab(pending, true)
    }
    return () => { window.removeEventListener('hl:open-skill', onOpenSkill) }
  }, [refreshMine])

  /* 2026-11-09（用户实测「这些技能是不是真的能点击使用」）：官方精选的
   * SKILL.md 本体在 `~/.heightlab/heightlab-skills/<name>/`（随包模板播种），
   * **不在** DSH 技能发现根（$DSH_HOME/skills、~/.agents/skills）——旧
   * prompt 只说「技能目录下 <name>/SKILL.md，可用 skill 工具读取」，Agent
   * 在发现根里找不到该技能，点了等于空转。现直接给绝对路径（fs 读取），
   * 并说明「不要等 skill 工具」。 */
  /* ── O217（2026-12-03 实测）：原来这里硬编码 `~/.heightlab/heightlab-skills/`，
   * 而技能实际落在 `$DSH_HOME/skills/`（dev 是 ~/.heightlab-dev/dsh-home/skills）
   * → 模型拿到的是**不存在的路径**，只能靠猜。
   *
   * 修法：不写死 home。让模型用 `skill` 工具按名加载（DSH 原生能力，
   * 它自己知道技能发现根在哪），并附「找不到再用 fs 读」的兜底。
   * ⛔ 不要再写任何绝对路径 —— home 会随 dev/正式/Windows 变化。 */
  const useOfficialPrompt = (name: string): string =>
    `请加载技能「${name}」（用 skill 工具按名加载；若该工具不可用，再用 fs 工具读取该技能目录下的 SKILL.md），严格按其流程执行我的任务：\n`

  /* 「我的技能」由 host 落到 $DSH_HOME/skills（DSH 发现根内），skill 工具
   * 可按名加载——保持原语义。 */
  const useSkillPrompt = (name: string): string =>
    `请加载技能「${name}」（用 skill 工具按名加载；若该工具不可用，再用 fs 工具读取该技能目录下的 SKILL.md），严格按其流程执行我的任务：\n`

  /* ── O215（2026-12-03 用户实测「点击使用没有任何作用」）─────────────────
   *
   * 症状：技能页点「使用」/「使用此技能」→ 输入框没有任何内容。
   *
   * 根因：技能页是 **hub 覆盖层**，它盖住底下的聊天页；而 `hl:fill-draft`
   * 的唯一监听者是 `InputBar`（InputBar.tsx:362），**InputBar 在聊天页里**。
   * 旧实现同一帧里先 `hl:close-hub` 再 `hl:fill-draft`：
   *   · React 还没重渲染（关 hub 是异步的）；
   *   · 此刻 InputBar 仍未挂载 → 事件派发出去**没有接收者** → 静默丢失；
   *   · 等 hub 真关掉、InputBar 挂上来时，事件早已过去。
   * 实测佐证：在技能页直接派发 `hl:fill-draft`，输入框数量 = 0（不存在）。
   *
   * 修法：关 hub 后**等 InputBar 真正挂载**再注入，而不是猜一个固定延时。
   *   用 requestAnimationFrame 轮询「找到了可编辑输入框」才派发，
   *   最多等 1200ms（超时也派发一次，保证行为可预期、不会永久静默）。
   *   轮询而非 setTimeout 定值：hub 卸载 + InputBar 挂载耗时随设备/负载波动，
   *   定值会在慢机器上再次丢事件（这类「定时器猜时序」我们已踩过多次，
   *   见 O204 的意图标记取代 bootAt 计时器）。 */
  const useInChat = (prompt: string): void => {
    const dispatch = (): void => {
      window.dispatchEvent(new CustomEvent('hl:fill-draft', { detail: { text: prompt } }))
    }
    /* ── O217（2026-12-03 用户实测：O215 的修复没解决）────────────────────
     * O215 只派发了 `hl:close-hub`，但技能中心挂在「专家与技能」这个
     * **原生 panel** 里，不是 hub 覆盖层 —— `hl:close-hub` 对它无效。
     * 实测：点「使用此技能」后窗口级监听器确实收到了 `hl:fill-draft`，
     * 但技能页仍在、`[data-composer-seat]` 不存在、contenteditable 数量 = 0。
     *
     * 修法：**两个都派发**（幂等，互不干扰）——
     *   · `hl:close-hub`   → 关 hub 覆盖层（技能中心作为 hub 页打开时）
     *   · `hl:close-panel` → 关原生 panel（技能中心作为原生页打开时，即现状）
     * 然后等 InputBar 真正挂载再注入。 */
    window.dispatchEvent(new CustomEvent('hl:close-hub'))
    window.dispatchEvent(new CustomEvent('hl:close-panel'))
    const deadline = Date.now() + 2500
    const waitForInputBar = (): void => {
      /* ⭐ 判据必须是「InputBar 组件已挂载」，而不是「存在 contenteditable」。
       * 原因：`hl:fill-draft` 的消费者调 `inputActions.setDraft(text)`——
       * 那是 **Lexical 内部状态**，不碰 DOM；而 InputBar 的监听器是
       * 在它的 useEffect 里注册的。所以只要 InputBar 挂载了、监听器就在，
       * 哪怕 contenteditable 还没渲染出来也能收到事件。
       * `[data-composer-seat]` 是 ConversationContent 渲染 InputBar 时的
       * 稳定容器标记（composerSeat），比内部类名可靠。 */
      if (document.querySelector('[data-composer-seat]') !== null) {
        dispatch()
        return
      }
      if (Date.now() > deadline) {
        dispatch()
        return
      }
      window.requestAnimationFrame(waitForInputBar)
    }
    window.requestAnimationFrame(waitForInputBar)
  }

  /**
   * O216：改名 / 换头像（写 $DSH_HOME/skills/<name>/meta.json）。
   * 两者共用同一个端点 `/hl/skills/meta`，用 nameOnly/iconOnly 区分交互。
   * ⛔ 不改目录名 —— 目录名是 DSH 的技能标识（skill 工具按名加载），
   *   改了会让「使用」按钮拼接的路径失效。所以「改名」只改展示名。
   */
  const openSkillDialog = (next: SkillDialog): void => { setDialog(next) }

  const applySkillMeta = async (
    skill: UserSkill,
    mode: { nameOnly?: boolean; iconOnly?: boolean },
    value: string,
  ): Promise<void> => {
    const body: Record<string, unknown> = { name: skill.name }
    if (mode.iconOnly === true) body.icon = value
    else body.displayName = value
    try {
      const res = await fetch('/hl/skills/meta', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const d = await res.json().catch(() => ({}))
      if (d?.ok === true) {
        setNotice(mode.iconOnly === true ? '头像已更新' : '名称已更新')
        refreshMine()
      } else {
        setNotice(`更新失败：${String(d?.error ?? '未知原因')}`)
      }
    } catch {
      setNotice('更新失败（宿主不可达）')
    }
  }

  /**
   * O216：共享技能给他人 —— 复用「共享对话」的协作空间通道。
   *
   * 用户原话：「把发布变成共享。可以像共享对话一样，直接共享给其他人一个逻辑，
   * 复用他的逻辑就行」。
   *
   * 与共享对话同一套 API（space-collab 插件的 `/hl/collab/space-sessions/...`）：
   *   ① GET  /hl/collab/spaces                  → 我的协作空间列表
   *   ② POST .../spaces/<id>/assets             → 以 kind='skill' 共享
   * 对方在空间的「资产」区就能看到并领取到自己机器。
   *
   * ⛔ 不再走云端 skillhub 广场（那个已按用户要求下线）。
   */
  const openShareDialog = async (skill: UserSkill): Promise<void> => {
    try {
      const res = await fetch('/hl/collab/spaces')
      const d = await res.json().catch(() => ({}))
      const spaces = Array.isArray(d?.spaces) ? d.spaces as Array<{ id: string; name: string }> : []
      if (spaces.length === 0) {
        setNotice('还没有协作空间——先到「共享协作」页新建一个，再回来共享技能')
        return
      }
      const first = spaces[0]
      if (first === undefined) return
      openSkillDialog({ kind: 'share', skill, spaces, targetId: first.id })
    } catch {
      setNotice('共享失败（协作服务不可达）')
    }
  }

  const shareSkillTo = async (skill: UserSkill, target: { id: string; name: string }): Promise<void> => {
    const name = skill.name
    try {
      const contentRes = await fetch(`/hl/skills/content?name=${encodeURIComponent(name)}`)
      const contentData = await contentRes.json().catch(() => ({}))
      if (contentData?.ok !== true || typeof contentData.content !== 'string') {
        setNotice('读取技能内容失败，无法共享')
        return
      }
      const shareRes = await fetch(`/hl/collab/space-sessions/spaces/${encodeURIComponent(target.id)}/assets`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          kind: 'skill',
          name,
          mode: 'copy',
          payload: {
            name,
            content: contentData.content,
            description: typeof contentData.description === 'string' ? contentData.description : '',
            sharedAt: new Date().toISOString(),
          },
        }),
      })
      const shareData = await shareRes.json().catch(() => ({}))
      if (shareData?.ok === true) setNotice(`已共享「${name}」到协作空间「${target.name}」`)
      else setNotice(`共享失败：${String(shareData?.error ?? '未知原因')}`)
    } catch {
      setNotice('共享失败（协作服务不可达）')
    }
  }

  const confirmDialog = (): void => {
    if (dialog === null) return
    const current = dialog
    setDialog(null)
    if (current.kind === 'rename') void applySkillMeta(current.skill, { nameOnly: true }, current.value.trim())
    else if (current.kind === 'icon') void applySkillMeta(current.skill, { iconOnly: true }, current.value.trim())
    else if (current.kind === 'delete') deleteUserSkill(current.skill.name)
    else {
      const target = current.spaces.find(sp => sp.id === current.targetId)
      if (target !== undefined) void shareSkillTo(current.skill, target)
    }
  }

  const createUserSkill = (): void => {
    if (creating) return
    setCreating(true)
    setNotice(null)
    fetch('/hl/skills/create', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(form),
    })
      .then(r => r.json())
      .then((d) => {
        setCreating(false)
        if (d?.ok) {
          setNotice(`技能「${d.name}」已创建，可直接使用或发送消息调用`)
          setForm({ name: '', description: '', steps: '' })
          refreshMine()
        } else {
          setNotice(`创建失败：${d?.error ?? '未知错误'}`)
        }
      })
      .catch(() => { setCreating(false); setNotice('创建失败，请稍后重试') })
  }

  const deleteUserSkill = (name: string): void => {
    fetch('/hl/skills/delete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
    })
      .then(r => r.json())
      .then((d) => { if (d?.ok) refreshMine() })
      .catch(() => { /* 下次刷新可见 */ })
  }

  const searchMarket = useCallback((query: string) => {
    const q = query.trim()
    if (q === '') { setMarket([]); return }
    setMarketBusy(true)
    fetch(`/hl/skills/market?q=${encodeURIComponent(q)}&limit=40`)
      .then(r => r.json())
      .then((d) => {
        if (d?.ok) setMarket(d.results as MarketSkill[])
        else setNotice(d?.error === 'MARKET_UNAVAILABLE' ? '技能市场暂时连不上，稍后再试' : null)
      })
      .catch(() => { setNotice('技能市场暂时连不上，稍后再试') })
      .finally(() => { setMarketBusy(false) })
  }, [])

  /* 从市场装一个技能：走与 Agent 完全相同的审批链路。
   * 页面上点「安装」= 用户已经明确同意，所以这里直接带 confirm。
   * 真正的写盘仍由 capability_install 完成（同一个 store，路径围栏一致）。 */
  const installFromMarket = useCallback((skill: MarketSkill) => {
    setNotice(`正在安装 ${skill.name}…`)
    fetch('/hl/skills/install', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slug: skill.slug, namespace: skill.namespace, name: skill.name, version: skill.version }),
    })
      .then(r => r.json())
      .then((d) => {
        setNotice(d?.ok ? `已安装 ${skill.name}，可直接使用` : `安装失败：${d?.error ?? '未知原因'}`)
        if (d?.ok) refreshMine()
      })
      .catch(() => { setNotice('安装失败：宿主不可达') })
  }, [])

  /* 广场 API 走云端（/api/market/square，鉴权用户）；安装落盘走宿主 /hl/skills/import。 */
  const cloudApi = (typeof window !== 'undefined' && window.location.hostname !== 'localhost' && !window.location.hostname.startsWith('127.'))
    ? `${window.location.protocol}//${window.location.hostname}`
    : 'https://heightlabai.com'
  const refreshSquare = useCallback((): void => {
    setSquareBusy(true)
    fetch(`${cloudApi}/api/market/square`, { headers: { 'content-type': 'application/json' } })
      .then(r => r.json())
      .then((d) => { setSquare(Array.isArray(d?.skills) ? d.skills : []); setSquareBusy(false) })
      .catch(() => { setSquare([]); setSquareBusy(false) })
  }, [cloudApi])
  const installSquare = useCallback((row: { id: number; name: string }): void => {
    setSquareBusy(true)
    fetch(`${cloudApi}/api/market/square/${row.id}/install`, { method: 'POST', headers: { 'content-type': 'application/json' } })
      .then(r => r.json())
      .then((d) => {
        if (!d?.ok) throw new Error(d?.error ?? 'failed')
        return fetch('/hl/skills/import', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: d.name ?? row.name, content: d.content }),
        })
      })
      .then(r => r.json())
      .then((d) => {
        setSquareBusy(false)
        setNotice(d?.ok ? `已安装「${row.name}」到我的技能` : `安装失败：${d?.error ?? '未知原因'}`)
        if (d?.ok) refreshMine()
      })
      .catch(() => { setSquareBusy(false); setNotice('安装失败（需登录账号）') })
  }, [cloudApi])
  const unpublishSquare = useCallback((row: { id: number; name: string }): void => {
    setSquareBusy(true)
    fetch(`${cloudApi}/api/market/square/${row.id}`, { method: 'DELETE' })
      .then(() => { setSquareBusy(false); setNotice(`已下架「${row.name}」`); refreshSquare() })
      .catch(() => { setSquareBusy(false) })
  }, [cloudApi, refreshSquare])
  /* O216：发布到技能广场已下线（改为「共享」，见 shareSkill）。
   * 代码保留以便回滚；void 引用避免 TS6133（unused）。 */
  const publishMine = useCallback((name: string): void => {
    fetch(`/hl/skills/content?name=${encodeURIComponent(name)}`)
      .then(r => r.json())
      .then((d) => {
        if (!d?.ok || typeof d.content !== 'string') throw new Error(d?.error ?? 'no content')
        return fetch(`${cloudApi}/api/market/square`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name, content: d.content, description: d.description ?? '' }),
        })
      })
      .then(r => r.json())
      .then((d) => {
        setNotice(d?.ok ? `「${name}」已发布到广场` : `发布失败：${d?.error ?? '未知原因'}`)
        if (d?.ok) { refreshSquare() }
      })
      .catch((err) => { setNotice(`发布失败：${err instanceof Error ? err.message : '需登录账号'}`) })
  }, [cloudApi, refreshSquare])
  /* O216：技能广场已下线，publishMine 保留以便回滚；此处引用避免 TS unused。 */
  void publishMine

  /* O562：官方精选暂停开放 —— 返回空清单（功能保留、数据 0 条、页签隐藏）。 */
  const official = SHOW_OFFICIAL
    ? Object.entries(SKILL_BODIES).map(([id, s]) => ({
      id,
      name: s.dir,
      title: s.title,
      body: s.body,
    }))
    : []

  return (
    <div className={clsx(css.skillHubRoot, embedded && css.skillHubRootEmbedded)} data-hl-skill-hub="1">
      {/* ── O216（2026-12-03 用户令）──────────────────────────────────────
       * 用户：「4. 去掉技能中心的大标题和副标题，因为要符合我们新的 UI 规范。
       *        5. 整页内容往上移动，现在离顶部太远了。
       *        6. 将『创建技能』变成一个按钮，放到合适的位置。」
       *
       * 去标题符合一级页规范 §一「大标题（H1）一律去掉：侧栏高亮已表明位置」。
       * 整页上移：去掉 header 块 + 缩短 tabs 的 padding-top，
       *   让页签行贴近面板顶部（与运营面板 `padding: 4px …` 同口径）。
       * 「创建技能」→ 页签行右端的小按钮（我的技能页总能在同一位置找到它）。 */}
      <div className={css.skillHubTabs}>
        {([
          ...(SHOW_OFFICIAL ? [['official', `官方精选（${official.length}）`] as [Tab, string]] : []),
          ['mine', `我的技能（${mySkills.length}）`] as [Tab, string],
        ] as Array<[Tab, string]>).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={css.skillHubTabButton}
            data-active={tab === id}
            onClick={() => {
              setTab(id)
              /* O215：进入「我的技能」总是重新拉一次（新沉淀的技能立刻可见）。 */
              if (id === 'mine') refreshMine()
            }}
          >
            {label}
          </button>
        ))}
        {/* O216：原「创建技能」页签 → 右侧按钮（位置固定，两个页签下都在）。 */}
        <button
          type="button"
          className={css.skillHubCreateButton}
          onClick={() => { setTab('mine'); setCreateOpen(true) }}
        >
          ＋ 创建技能
        </button>
        {!embedded && (
          <button type="button" className={css.skillHubClose} aria-label="关闭" onClick={onClose} style={{ marginLeft: 'auto' }}>×</button>
        )}
      </div>
      <div className={css.skillHubBody}>
        {/* O216 下线：技能市场。恢复=focus 下面这行改成 true。 */}
        {SHOW_MARKET_AND_SQUARE && (tab as string) === 'market' && (
          <div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
              <input
                value={marketQuery}
                onChange={event => setMarketQuery(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') searchMarket(marketQuery) }}
                placeholder="搜索在线技能（如 pdf、表格、爬虫）"
                /* O214：搜索框同规范 —— 灰底无边框。 */
                style={{ flex: 1, height: 34, padding: '0 12px', borderRadius: 10, border: 'none', background: 'rgba(127, 127, 127, 0.07)', color: 'inherit', fontSize: 13, outline: 'none' }}
              />
              <button type="button" className={css.skillHubAction} disabled={marketBusy} onClick={() => searchMarket(marketQuery)}>
                {marketBusy ? '搜索中…' : '搜索'}
              </button>
            </div>
            {market !== null && market.length === 0 && !marketBusy && (
              <div style={{ fontSize: 12.5, color: 'var(--dsw-alias-label-tertiary)' }}>
                输入关键词后回车搜索。技能来自 skillhub.cn，与对话里让 AI 自己搜的是同一批。
              </div>
            )}
            <div className={css.skillHubColumns}>
              {(market ?? []).map(skill => (
                <div key={skill.slug} className={css.skillHubCard}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
                    <span style={skillArtStyle}>{skillArtwork(skill.name, skill.description)}</span>
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: 'block', fontWeight: 600, fontSize: 13.5, lineHeight: '20px' }}>{skill.name}</span>
                      <span style={{ display: 'block', fontSize: 11, lineHeight: '16px', color: 'var(--dsw-alias-label-tertiary)' }}>
                        {skill.category ?? '技能'}{skill.installs !== undefined && skill.installs > 0 ? ` · ${skill.installs.toLocaleString('en-US')} 次安装` : ''}
                      </span>
                    </span>
                  </div>
                  <div style={{ fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)', marginBottom: 10, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                    {skill.description || '（无描述）'}
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className={css.skillHubAction} onClick={() => installFromMarket(skill)}>
                      安装
                    </button>
                    <button type="button" className={css.skillHubAction} onClick={() => useInChat(`请用 capability_search 查一下 ${skill.name} 这个技能，然后告诉我它能做什么`)}>
                      问问 AI
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        {/* O216 下线：技能广场。恢复=同上。 */}
        {SHOW_MARKET_AND_SQUARE && (tab as string) === 'square' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }}>
                社区共享的技能，一键装进「我的技能」；发布需登录账号
              </span>
              <button type="button" className={css.skillHubAction} disabled={squareBusy} onClick={refreshSquare}>刷新</button>
            </div>
            {(square ?? []).length === 0 && (
              <div style={{ fontSize: 13, color: 'var(--dsw-alias-label-tertiary)', padding: '24px 0', textAlign: 'center' }}>
                {squareBusy ? '加载中…' : '广场还没有技能——到「我的技能」把你的沉淀发布出来'}
              </div>
            )}
            {(square ?? []).map(row => (
              /* O214（规范 §三.1「无边框」）：原 borderBottom 分割线 → 灰底行 + hover。
               * 行仍是纯列表（不包灰底卡）——广场是「行式列表」，与卡片网格区分开。 */
              <div key={row.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', marginBottom: 4, borderRadius: 10, background: 'rgba(127, 127, 127, 0.07)' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>
                    {row.name}
                    <span style={{ marginLeft: 8, fontSize: 11, color: 'var(--dsw-alias-label-tertiary)', fontWeight: 400 }}>
                      {row.owner_name} · {row.installs} 次安装{row.mine ? ' · 我发布的' : ''}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--dsw-alias-label-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {row.description || '（无描述）'}
                  </div>
                </div>
                {row.mine
                  ? <button type="button" className={css.skillHubAction} disabled={squareBusy} onClick={() => unpublishSquare(row)}>下架</button>
                  : <button type="button" className={css.skillHubAction} disabled={squareBusy} onClick={() => installSquare(row)}>安装</button>}
              </div>
            ))}
          </div>
        )}
        {SHOW_OFFICIAL && tab === 'official' && (
          <div className={css.skillHubColumns}>
            {official.map(skill => (
              /* 2026-11-09（用户拍板「UI 必须和场景创作/资产空间统一」）：
               * 彩色渐变图标头行（44px 描边框）+ 名称/描述统一行距（4/6/10），
               * 与 hub 页模块卡同一套语言。 */
              <div key={skill.id} className={css.skillHubCard}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 }}>
                  <span style={skillArtStyle}>{skillArtwork(skill.name, skill.title)}</span>
                  <span style={{ fontWeight: 600, fontSize: 13.5, lineHeight: '20px', minWidth: 0 }}>
                    {skill.title}
                  </span>
                </div>
                <div style={{ fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)', marginBottom: 10, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                  {skillDescriptionOf(skill.body)}
                </div>
                <button
                  type="button"
                  className={css.skillHubAction}
                  onClick={() => useInChat(useOfficialPrompt(skill.name))}
                >
                  使用此技能
                </button>
              </div>
            ))}
          </div>
        )}
        {tab === 'mine' && (
          <div className={css.skillHubColumns}>
            {mySkills.map(skill => (
              <div key={skill.name} className={css.skillHubCard}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 }}>
                  {/* O216（用户：「用户沉淀的技能也应该自动生成图标，并且支持
                   * 用户改名和更换头像。用户没改之前，是自动生成的名字和头像」）：
                   * · 有 meta.icon → 显示用户选的图标（emoji/短文本）
                   * · 否则 → skillArtwork() 的稳定哈希图标（自动生成、永不重复）
                   * 点图标即可更换头像。 */}
                  <button
                    type="button"
                    className={css.skillHubIconBtn}
                    title="更换头像"
                    onClick={() => { openSkillDialog({ kind: 'icon', skill, value: skill.icon ?? '' }) }}
                  >
                    {skill.icon !== undefined && skill.icon !== ''
                      ? <span style={{ fontSize: 22, lineHeight: 1 }}>{skill.icon}</span>
                      : skillArtwork(skill.name, skill.description)}
                  </button>
                  {/* 展示名：用户改过用 displayName，否则用目录名（自动生成）。 */}
                  <span style={{ fontWeight: 600, fontSize: 13.5, lineHeight: '20px', minWidth: 0, flex: 1 }}>
                    {skill.displayName !== undefined && skill.displayName !== '' ? skill.displayName : skill.name}
                  </span>
                  <button
                    type="button"
                    className={css.skillHubMiniBtn}
                    title="重命名"
                    onClick={() => { openSkillDialog({ kind: 'rename', skill, value: skill.displayName !== undefined && skill.displayName !== '' ? skill.displayName : skill.name }) }}
                  >
                    改名
                  </button>
                </div>
                <div style={{ fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)', marginBottom: 10, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                  {skill.description || '（无描述）'}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className={css.skillHubAction}
                    onClick={() => useInChat(useSkillPrompt(skill.name))}
                  >
                    使用
                  </button>
                  {/* O216（用户：「把发布变成共享。可以像共享对话一样，直接共享给
                   * 其他人一个逻辑，复用他的逻辑就行」）：
                   * 原「发布到技能广场」→「共享给他人」。
                   * 复用 space-collab 的**共享资产**通道（与共享对话同一套
                   * `/hl/collab/space-sessions/spaces/<id>/assets`）：
                   * 选一个协作空间 → 以 kind='skill' 共享过去，对方在空间里即可
                   * 看到并装到自己机器。⛔ 不再往 skillhub 广场发（那个已下线）。 */}
                  <button
                    type="button"
                    className={css.skillHubAction}
                    onClick={() => { void openShareDialog(skill) }}
                  >
                    共享
                  </button>
                  <button
                    type="button"
                    className={css.skillHubAction}
                    data-danger="1"
                    onClick={() => { openSkillDialog({ kind: 'delete', skill }) }}
                  >
                    删除
                  </button>
                </div>
              </div>
            ))}
            {mySkills.length === 0 && (
              <div style={{ color: 'var(--dsw-alias-label-tertiary)', fontSize: 13, lineHeight: '20px' }}>
                还没有你自己沉淀的技能。<br />
                在对话里把一套流程跑顺后，直接说「把这套流程存成技能」，它就会出现在这里；
                也可以用右上角「＋ 创建技能」手动建一个。
              </div>
            )}
          </div>
        )}
        {/* O216：原「创建技能」页签 → 由「＋ 创建技能」按钮打开的独立视图。 */}
        {createOpen && (
          <div className={css.skillHubCreate}>
            <label className={css.skillHubField}>
              <span>技能名称（英文/数字/中划线）</span>
              <input
                value={form.name}
                onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                placeholder="my-weekly-report"
              />
            </label>
            <label className={css.skillHubField}>
              <span>一句话描述（何时该用它）</span>
              <input
                value={form.description}
                onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
                placeholder="当我需要整理周报数据时使用"
              />
            </label>
            <label className={css.skillHubField}>
              <span>执行步骤（每行一步）</span>
              <textarea
                value={form.steps}
                onChange={e => setForm(f => ({ ...f, steps: e.target.value }))}
                rows={6}
                placeholder={'1. 收集本周会话要点\n2. 按项目分组输出\n3. 生成下周计划'}
              />
            </label>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <button type="button" className={css.skillHubAction} onClick={createUserSkill} disabled={creating}>
                {creating ? '创建中…' : '创建技能'}
              </button>
              <button
                type="button"
                className={css.skillHubSecondary}
                onClick={() => {
                  window.dispatchEvent(new CustomEvent('hl:close-hub'))
                  const guide = form.name || form.description
                    ? `我想把下面这个流程沉淀成可复用的技能（名字：${form.name || '待定'}；用途：${form.description || '待补充'}）：\n${form.steps}\n\n请帮我整理成标准技能文件。`
                    : '我想把刚才对话里的流程沉淀成可复用的技能，请帮我整理成标准技能文件（名称/触发时机/执行步骤）。'
                  window.dispatchEvent(new CustomEvent('hl:fill-draft', { detail: { text: guide } }))
                }}
              >
                去聊天创建
              </button>
              {notice && <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>{notice}</span>}
            </div>
          </div>
        )}
      </div>
      {dialog !== null && (
        <Modal
          open
          onClose={() => { setDialog(null) }}
          title={dialog.kind === 'rename' ? '重命名技能' : dialog.kind === 'icon' ? '更换头像' : dialog.kind === 'share' ? '共享技能' : '删除技能'}
          closeLabel="关闭"
          footer={(
            <>
              <Button variant="outline" onClick={() => { setDialog(null) }}>取消</Button>
              <Button
                variant="primary"
                disabled={dialog.kind === 'share' && dialog.targetId === ''}
                onClick={confirmDialog}
              >
                {dialog.kind === 'delete' ? '删除' : dialog.kind === 'share' ? '共享' : '保存'}
              </Button>
            </>
          )}
        >
          {dialog.kind === 'delete' && (
            <div style={{ fontSize: 13, lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' }}>
              确定删除技能「{dialog.skill.name}」？删除后不可恢复。
            </div>
          )}
          {dialog.kind === 'share' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontSize: 13, lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)', marginBottom: 4 }}>
                把「{dialog.skill.name}」共享到哪个协作空间？
              </div>
              {dialog.spaces.map(sp => (
                <label key={sp.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, lineHeight: '20px', cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="skill-share-space"
                    checked={dialog.targetId === sp.id}
                    onChange={() => { setDialog(d => d !== null && d.kind === 'share' ? { ...d, targetId: sp.id } : d) }}
                  />
                  {sp.name}
                </label>
              ))}
            </div>
          )}
          {dialog.kind === 'rename' && (
            <Input
              value={dialog.value}
              placeholder="新的展示名（留空=恢复目录名）"
              data-modal-autofocus
              onChange={(e) => { setDialog(d => d !== null && (d.kind === 'rename' || d.kind === 'icon') ? { ...d, value: e.target.value } : d) }}
            />
          )}
          {dialog.kind === 'icon' && (
            <Input
              value={dialog.value}
              placeholder="输入一个 emoji（留空=恢复自动生成）"
              data-modal-autofocus
              onChange={(e) => { setDialog(d => d !== null && (d.kind === 'rename' || d.kind === 'icon') ? { ...d, value: e.target.value } : d) }}
            />
          )}
        </Modal>
      )}
    </div>
  )
}
