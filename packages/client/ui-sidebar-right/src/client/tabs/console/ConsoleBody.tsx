/**
 * HeightLab 创作控制台（营销模式试点：视频复刻）。
 * 分区：①复刻基准（虚线大上传框+缩略图） ②修改元素（图+文字配对）
 * ③生成参数（默认折叠+当前值摘要行）。
 * 会话语义（2026-09-19 用户拍板）：切到老会话=恢复该会话自己的工作流与
 * 草稿；切到新会话/无状态会话=全部清空（进度归零、素材清空、参数回默认）。
 * 草稿只在用户真实交互后落盘（dirtyRef 脏标记），杜绝跨会话残留被固化。
 * 语音/字幕默认「智能识别（跟随原片）」：按阶段1/2 对原片的真实分析判定，
 * 判定规则写进任务文本由模型执行，禁止猜测。
 * 上方进度条经 /hl/workflow-state 轮询真实工作流状态（FY1-M2）；
 * 「生成视频」= dispatch hl:send-template（复用输入框自动发送通道）。
 */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
/* ⭐O190（2026-12-02）：模板归属单一权威源（与 index.ts 共用同一份表）。 */
import {
  AGENT_BY_SNAPSHOT as AGENT_BY_SNAPSHOT_SHARED,
  AGENT_BY_TEMPLATE as AGENT_BY_TEMPLATE_SHARED,
} from '../../templateAttribution.ts'
import { markTemplateSessionAndPersist } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { schemaForTemplate, type TemplateField, type TemplateSchema } from './templateSchemas.ts'
import { WizardShell } from './wizardKit.tsx'
import { WizSelect } from './WizSelect.tsx'
import { VIDEO_REPLICATION_SCHEMA } from './schema.ts'
import { ReplicationWizard } from './ReplicationWizard.tsx'
/* ⭐⭐O175ay：**模板 Agent 向导注册表**。
 *
 * 加第 N 个模板向导只做两件事：
 *   ① 在这里加一行 `<agentId> → 组件`
 *   ② 入口处派发 `hl:open-agent-console { agent: '<agentId>' }`
 * 分发逻辑不用改（ConsoleBody 按 agentId 查这张表）。
 *
 * 组件契约（三条都必需，见 wizardKit.tsx 文档）：
 *   · 接收 `{ sessionId, onExit, todos }`
 *   · 用 `<WizardShell>` 渲染（自带箭头+圆点条，8 模板共用一套交互）
 *   · 失败文案走 wizardKit 的 `userFacingFailureMessage` / `safeNote`
 *
 * ⛔ 禁止在 ConsoleBody 里写 `if (agentId === 'xxx')` 分支——一律走表。 */
import { PosterWizard } from './PosterWizard.tsx'
import { DaohuoWizard } from './DaohuoWizard.tsx'
import { KouboWizard } from './KouboWizard.tsx'
import { VlogWizard } from './VlogWizard.tsx'
import { DianshangWizard } from './DianshangWizard.tsx'
import { XiaohongshuWizard } from './XiaohongshuWizard.tsx'
import { PptWizard } from './PptWizard.tsx'

const AGENT_WIZARDS: Record<string, typeof ReplicationWizard> = {
  replication: ReplicationWizard,
  /* O175az（第 2 个模板 Agent 打样）：海报图片。
   * ⚠️ 已登记但**入口尚未切换到它**——Hero 卡仍走模板工作台（旧路径）。
   * 切换入口 = 在 HeroCategoryDock 里对海报卡派发
   *   hl:open-agent-console { agent: 'poster' } + hl-console-mode='agent'
   * 单独一行改动即可，等向导真机验证通过后再开。 */
  poster: PosterWizard,
  /* O175cn（第 3 个模板 Agent，视频类第 2 个）：带货视频。
   * 与复刻的结构性差异：**没有「拆解原片」阶段**（带货是从产品+卖点创作，
   * 不是复刻别人的片子），第一阶段是「理解产品与卖点 → 规划叙事节拍」。 */
  daohuo: DaohuoWizard,
  /* O175cr（第 4 个模板，视频类第 3 个）：口播视频。
   * 与带货的差异：口播是**一个人一个镜头讲话**，核心是口型同步 + 人物/声音一致；
   * ⛔ 不要做成多镜头蒙太奇（那是带货），切镜就破口型连续性。 */
  koubo: KouboWizard,
  /* O175cs（第 5 个模板，视频类第 4 个 = 视频类收口）：Vlog（Vox 风格信息解说）。
   * ⚠️ 这里的 Vlog 是**信息图式解说视频**，不是「生活记录随手拍」；
   * 纯提示词驱动、不需要任何上传素材、固定 16:9。 */
  vlog: VlogWizard,
  /* O175ct（第 6 个模板，图片类第 2 个）：电商图片。
   * 与海报的差异：**商品图几乎必需**（商品是主角）、**七种模式**、
   * 常是**多张成套**、且核心风险是**合规**（不许编造价格/认证/销量/功效）。 */
  dianshang: DianshangWizard,
  /* O175cu（第 7 个模板，图片类收口）：小红书图文。
   * 与电商图/海报的差异：**文案是主角**、内容平台不是货架、首图决定 80% 点击。
   * 确定性下沉：xiaohongshu_copy / xiaohongshu_content / xiaohongshu_extract 三个现成工具。 */
  xiaohongshu: XiaohongshuWizard,
  /* O175cv（第 8 个模板，最后一个）：PPT 一键生成。
   * 与其余模板的关键差异：**大纲必须先行确认**（PPT 成本在「结构错了要重做」），
   * 产物是**多页演示文稿**（自包含 HTML 主产物 + 可选 pptx）。 */
  ppt: PptWizard,
}
import css from './console.module.css'

/* ── ⭐O235（2026-12-03）模块态广播给 ConsoleTitle ─────────────────────
 *
 * 标题是**兄弟组件**（都注册在 `sidebar.right.pane.tab` 上），拿不到本组件的
 * state。原来只有 agentId 有广播（hl:console-agent-changed），模块态
 * （声音克隆/形象定制/人物）**没有任何通知机制** ⇒ 标题永远停在旧模板名
 * （用户看到「标签页显示电商图片，内容却是声音克隆」）。
 *
 * 这里统一补上：模块态一变就广播，标题侧据此把优先级切成「模块名 > 模板名」。
 * ⛔ 只广播**名称**，不带 moduleId —— 标题只需要显示，不需要业务逻辑，
 *   少传一个字段就少一处可能不一致的地方。 */
const announceModule = (name: string): void => {
  try {
    window.dispatchEvent(new CustomEvent('hl:console-module-changed', { detail: { name } }))
  } catch { /* 非致命 */ }
}

export interface ConsoleBodyProps extends PropsRuntime<'sidebar.right.pane.tab'> {}

interface SlotEntry {
  name: string
  path?: string | undefined
  refLines?: string[] | undefined
}

interface AssetEntry {
  id: string
  kind: string
  name: string
  path?: string | undefined
  url?: string | undefined
  refLines?: string[] | undefined
  origin?: string | undefined
  use_count?: number | undefined
  last_used_at?: string | undefined
}

interface WorkflowProgress {
  stage: string
  status: string
  detail: string
}

/** 0.5.7 模块创作台：入口侧（ui-conversation HubPage）按模块算好的模板条目。 */
export interface ModuleTemplateEntry {
  id: string
  name: string
  tagline: string
  cover: string
  coverFallback?: string
  skill: string
}

/** 模块创作台的模块元数据 + 模板集（hl:open-module-console detail / sessionStorage）。 */
export interface ModuleConsoleState {
  moduleId: string
  name: string
  desc: string
  icon: string
  templates: ModuleTemplateEntry[]
}

type VoiceChoice = 'auto' | 'vo' | 'asset' | 'silent' | 'original' | 'origclone'
type SubtitleChoice = 'auto' | 'burn' | 'none'

/**
 * ⭐O513 收尾（1217）：向导计费预估改为「按当前会员档单价」——
 * 单价由网关 `/api/commercial/credits/overview.videoCreditsPerSecond` 下发
 * （mediaTierPricing.TIER_MEDIA_CREDITS 单一权威：2026 四档 768P 300/200/100/50，
 * 2K ×1.667；非会员 606/1010）。⛔ 不再使用旧折算表 1/2 积分/秒。
 * 本常量仅在拿不到接口数据时兜底（非会员现行价，绝不会低估）。
 */
const FALLBACK_VIDEO_CREDITS_PER_SECOND: Record<string, number> = { '480P': 405, '768P': 606, '1080P': 945, '2K': 1010, '2K_REGEN': 405 }
const STAGES = ['拆解', '方案确认', '生成', '质检', '交付'] as const
const SLOT_KIND: Record<string, string> = {
  'source-video': '视频',
  'product-images': '产品',
  'character-images': '人物',
  'background-images': '场景',
}

/* O172（2026-11-29）：导出给 ReplicationWizard 复用（单一实现，避免双份漂移）。 */
export async function uploadAsset(kind: 'video' | 'image' | 'audio', file: File): Promise<string> {
  const endpoint = kind === 'video' ? '/hl/upload-video' : kind === 'audio' ? '/hl/upload-audio' : '/hl/upload-image'
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(new Error('读取文件失败'))
    reader.readAsDataURL(file)
  })
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ data, mimeType: file.type || (kind === 'video' ? 'video/mp4' : 'image/png'), name: file.name }),
  })
  const json = (await res.json()) as { ok?: boolean; path?: string; message?: string; error?: string }
  /* ⭐O634b：上传失败把宿主给的真实原因抛给调用方展示（⛔ 不再一律「上传失败」静默）。 */
  if (!json.ok || typeof json.path !== 'string') throw new Error(json.message ?? (json.error === 'LOGIN_REQUIRED' ? '登录状态丢失，请重新进入' : '上传失败'))
  return json.path
}

export async function registerAsset(kind: string, name: string, path: string): Promise<void> {
  try {
    await fetch('/hl/assets', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind, name, path, source: 'upload' }),
    })
  } catch { /* 归档失败不影响主流程 */ }
}

/** 本地媒体经 local-media 通道回放（Range 206），裸本地路径在聊天里渲染为问号。 */
export function mediaUrl(path: string): string {
  const isVideo = /\.(mp4|mov|m4v|webm|avi|mkv)$/i.test(path)
  return `/hl/local-media/${isVideo ? 'video.mp4' : 'image.jpg'}?path=${encodeURIComponent(path)}`
}

/** ⭐O299b（2026-12-05 用户令「完全按照爆款复刻的规范来」）：通用模板的
 * 素材上传卡——**与 ReplicationWizard 的 DropZone 同一套 wizDrop 类**（规范
 * §5：1.5px 虚线 / 16px 圆角 / 52px 圆图标 / 15px 主文案 / 12px 提示）。
 * 独立组件而非内联函数：内部需要 input ref，内联会打乱 hooks 顺序。
 * 有素材时在卡内追加 wizImgGrid 缩略图（wizImgCell/wizImgRemove 同款）。
 * ⛔ 不要退回旧 slot 边框网格（用户实测「又丑又不对」）。 */
function TemplateDropZone(props: {
  label: string
  hint: string
  accept: string
  multiple: boolean
  entries: ReadonlyArray<{ name: string; path?: string | undefined }>
  mediaUrl: (path: string) => string
  onFiles: (files: FileList, input: HTMLInputElement) => void
  onRemove: (index: number) => void
}): ReactNode {
  const ref = useRef<HTMLInputElement | null>(null)
  return (
    <div className={css.wizDrop}>
      <button type="button" className={css.wizDropClick} onClick={() => ref.current?.click()}>
        <span className={css.wizDropIcon}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 16V4" /><path d="m6 10 6-6 6 6" /><path d="M4 20h16" />
          </svg>
        </span>
        <span className={css.wizDropText}>{props.entries.length > 0 ? '继续添加' : props.label}</span>
        <span className={css.wizDropHint}>{props.hint}</span>
      </button>
      {props.entries.length > 0 ? (
        <div className={css.wizImgGrid}>
          {props.entries.map((e, i) => (
            <div key={`${e.name}-${String(i)}`} className={css.wizImgCell}>
              {e.path !== undefined
                ? <img src={props.mediaUrl(e.path)} alt={e.name} />
                : <span style={{ fontSize: 11, padding: 6, display: 'block' }}>{e.name}</span>}
              <button type="button" className={css.wizImgRemove} title="移除"
                onClick={() => { props.onRemove(i) }}>×</button>
            </div>
          ))}
        </div>
      ) : null}
      <input
        ref={ref}
        type="file"
        accept={props.accept}
        multiple={props.multiple}
        style={{ display: 'none' }}
        onChange={(e) => {
          const el = e.currentTarget
          if (el.files !== null && el.files.length > 0) props.onFiles(el.files, el)
          el.value = ''
        }}
      />
    </div>
  )
}

export function ConsoleBody(props: ConsoleBodyProps): ReactNode {
  // HeightLab V27：slot runtime 注入的当前会话身份（UI 切换会话即实时变化）——
  // 替代此前的 /hl/current-session 轮询（该文件只在消息 turn 开始时写盘，
  // 切会话不发消息则永不更新 = 「所有会话共享最后一次状态」串扰的根因）。
  const { sessionId: runtimeSessionId } = props
  /* O175 v11（用户令「提供精准的进度对应」）：会话任务清单投影——rightbar
   * session 槽位的标准 kit 自带 useProjection，向导的进度数字直接取真实
   * 任务完成度（与左侧任务条逐项同步）。无投影（旧宿主）时保持 undefined，
   * 向导回落 v9 台阶窄带。 */
  const wizTodos = props.useProjection('todos') as ReadonlyArray<{ status?: string; content?: string; activeForm?: string }> | undefined
  const defaultFields = (): Record<string, string> => {
    const init: Record<string, string> = {}
    for (const f of VIDEO_REPLICATION_SCHEMA.fields) {
      if (f.kind === 'select') init[f.id] = f.options?.[0]?.value ?? ''
    }
    return init
  }
  const [model, setModel] = useState(VIDEO_REPLICATION_SCHEMA.models[0]?.value ?? '')
  const [ratio, setRatio] = useState(VIDEO_REPLICATION_SCHEMA.ratios[0]?.value ?? '9:16')
  const [resolution, setResolution] = useState(VIDEO_REPLICATION_SCHEMA.resolutions[0]?.value ?? '768P')
  const [seconds, setSeconds] = useState(VIDEO_REPLICATION_SCHEMA.seconds.defaultValue)
  const [durationMode, setDurationMode] = useState<'same' | 'custom'>('same')
  const [voice, setVoice] = useState<VoiceChoice>('auto')
  const [subtitle, setSubtitle] = useState<SubtitleChoice>('auto')
  // V40：模板工作台模式——首页模板卡点击进入（hl:open-template-console），
  // 右侧面板按该模板 skill 的参数 schema 渲染；普通控制台入口（hl:open-console
  // /hl:start-replication）清除本模式。sessionStorage 持久化以扛 tab 重挂载。
  const [templateSchema, setTemplateSchema] = useState<TemplateSchema | null>(null)
  const [templateName, setTemplateName] = useState('')
  const [templateValues, setTemplateValues] = useState<Record<string, string>>({})
  /* ⭐O295/O297（2026-12-05 用户拍板）：模板工作台**分步向导**状态。
   * tplStep=当前步下标；tplMaxStep=已到达最远步（圆点只许回看已到达步）；
   * tplView 三档（⭐O297 双模式规范）：
   *   · standard（默认）=**一屏只填一个输入**——「人是很笨的，内容多了就觉得乱」；
   *   · advanced=一屏一节（多个输入）；
   * 默认值来自 设置→通用「模板向导默认模式」（localStorage hl-tpl-wizard-mode），
   * 头部切换只影响本次，不写默认值。 */
  const [tplStep, setTplStep] = useState(0)
  const [tplMaxStep, setTplMaxStep] = useState(0)
  /* ⭐O298（1205 用户令）：整页表单档**下线**——只留 standard/advanced 两档。 */
  const [tplView, setTplView] = useState<'standard' | 'advanced'>(() => {
    try { return localStorage.getItem('hl-tpl-wizard-mode') === 'advanced' ? 'advanced' : 'standard' } catch { return 'standard' }
  })
  /* O295：换模板（schema 变化）时步序归零——不复位会把上一个模板的
   * 步下标带到新模板（越界/错屏）。O297：视图也回到设置默认值。 */
  useEffect(() => {
    setTplStep(0)
    setTplMaxStep(0)
    try { setTplView(localStorage.getItem('hl-tpl-wizard-mode') === 'advanced' ? 'advanced' : 'standard') } catch { /* 非致命 */ }
  }, [templateSchema])

  /* ⭐⭐⭐O298（2026-12-05 用户实测「选的是车内主播，tab 却叫爆款视频复刻，
   * 中间还高亮复刻卡」）：**通用模板工作台的身份通道**。
   *
   * 复用 O206/O235 的双通道模式（storage 供后挂载者补读 + 事件供实时同步）：
   *   · sessionStorage['hl-console-template'] = 当前通用模板名（'' = 未打开）
   *   · 事件 'hl:console-template-changed'
   * 消费方：① ConsoleTitle（tab 名=模板名，优先级 模块态>模板>agent）
   *        ② HeroCategoryDock（打开通用模板时 8 卡一律不高亮——
   *           修复「agentId 残留 replication → 复刻卡误亮」）。 */
  useEffect(() => {
    const name = templateSchema !== null ? (templateName !== '' ? templateName : templateSchema.title) : ''
    try { sessionStorage.setItem('hl-console-template', name) } catch { /* 非致命 */ }
    window.dispatchEvent(new CustomEvent('hl:console-template-changed', { detail: { name } }))
  }, [templateSchema, templateName])
  /* 0.5.7 模块创作台（2026-11-08，用户拍板「一个功能驾驭多个模板」）：视频创作
   * 一级页模块卡进入（hl:start-module -> ui-workspace 建新会话 + 写
   * sessionStorage）后，控制台先渲染**该模块的模板选择网格**，点模板卡再进
   * V40 的模板专属工作台——模板列表由入口侧（HubPage，与模板目录同包）算好
   * 放进 detail/sessionStorage，本包不依赖模板目录。 */
  const [moduleConsole, setModuleConsole] = useState<ModuleConsoleState | null>(null)
  /* ⭐O539（1218 用户实测「首页点模板保留了上一次状态」）：首页点卡 = 全新开始。
   * 入口在 sessionStorage 写 hl-fresh-entry='1'；这里消费后置 true → 传给向导
   * 跳过旧快照恢复；到别的会话后自动复位（点对话仍恢复其自己的进度）。 */
  const [freshEntry, setFreshEntry] = useState(false)
  /* ⭐O547（1218 用户实测：O539 改成新建会话后点模板重新弹右栏、反应极慢；恢复同会话无缝切换）：
   * 同一会话里连续点同一个/不同模板卡时，sessionId 不变，只靠 freshEntry 布尔无法触发向导重挂 →
   * 用递增 nonce 进 wizard key：每次点卡都让向导以**全新状态**重新挂载（跳过旧快照恢复），
   * 但不新建会话、不重新弹右栏 → 无缝切换。 */
  const [freshNonce, setFreshNonce] = useState(0)
  const freshPendingRef = useRef(false)
  const consumeFreshEntry = (): void => {
    try {
      if (sessionStorage.getItem('hl-fresh-entry') === '1') {
        sessionStorage.removeItem('hl-fresh-entry')
        freshPendingRef.current = true
        setFreshEntry(true)
        setFreshNonce(n => n + 1)
        setProgress(null)
      }
    } catch { /* 非致命 */ }
  }
  useEffect(() => {
    /* ⭐⭐O175ck（1202 全链审计）：**挂载时也要消费 pending**。
     *
     * 事故：入口点卡写 `sessionStorage['hl-pending-agent']` 后立刻派发事件。
     * 而右侧 tab 是**异步打开**的，ConsoleBody 常常在事件派发**之后**才挂载 →
     * 事件丢失（监听器还没注册）；此时若仍在开始页（sessionId === ''），
     * 会话 effect 也直接 return（它只处理有会话的情况）→ **pending 永远没人读** →
     * 右栏停在初始的 'replication'。用户点「海报」却看到复刻向导。
     *
     * 这正是 O175bt/O175bs 两次想解决但只治了「已挂载」场景的剩余缺口。
     * 修法：挂载即读一次并消费掉（这是**最后一个**消费点——事件监听器在本 effect
     * 之后才注册，所以挂载时读到的就是「事件已丢失」的那份，删掉不会误伤）。 */
    try {
      const bootPending = sessionStorage.getItem('hl-pending-agent')
      if (bootPending !== null && bootPending !== '') {
        setRequestedAgent(bootPending)
        setAgentId(bootPending)
        sessionStorage.removeItem('hl-pending-agent')
      }
      consumeFreshEntry()
    } catch { /* 非致命 */ }
    try {
      const saved = sessionStorage.getItem('hl-template-console')
      if (saved !== null) {
        const parsed = JSON.parse(saved) as { id?: string; template?: string; skill?: string }
        if (parsed.skill !== undefined) {
          setTemplateSchema(schemaForTemplate(parsed.id ?? '', parsed.skill))
          setTemplateName(parsed.template ?? '')
        }
      }
      const savedModule = sessionStorage.getItem('hl-module-console')
      /* O44（2026-11-09 修正 v2）：恢复凭据=创作标记（hl-console-mode==='module'）
       * **或**浏览标记（hl-module-console-browse，分类卡浏览态写入）。二者都
       * 不满足（普通会话）则不恢复，防浏览态残留污染。 */
      const restoreModule = localStorage.getItem('hl-console-mode') === 'module'
        || sessionStorage.getItem('hl-module-console-browse') === '1'
      if (savedModule !== null && restoreModule) {
        const restored = JSON.parse(savedModule) as ModuleConsoleState
        setModuleConsole(restored)
        /* O235：恢复模块态时也要广播，否则重新打开 tab 标题又回到旧模板名。 */
        announceModule(restored.name ?? '')
      }
    } catch { /* 非致命 */ }
    const onOpen = (e: Event): void => {
      const detail = (e as CustomEvent<{ id?: string; template?: string; skill?: string }>).detail ?? {}
      setTemplateSchema(schemaForTemplate(detail.id ?? '', detail.skill ?? ''))
      setTemplateName(detail.template ?? '')
      setTemplateValues({})
      try { sessionStorage.setItem('hl-template-console', JSON.stringify({ id: detail.id ?? '', template: detail.template ?? '', skill: detail.skill ?? '' })) } catch { /* 非致命 */ }
      dirtyRef.current = true
    }
    const onClear = (): void => {
      setTemplateSchema(null)
      setModuleConsole(null)
      /* ⭐⭐O175az 关键修复（1201 真机实测「第一次点海报卡打开的却是复刻向导」）：
       *
       * 竞态：入口代码是「写 localStorage('hl-agent-console') → 派发
       * hl:open-agent-console → 派发 hl:open-console」三连，同一个 tick 内完成。
       * 但 ConsoleBody 可能是**刚挂载**的（右侧 tab 是异步开的），
       * `hl:open-agent-console` 监听器还没注册 → **事件丢失** → agentId 停在旧值。
       * 用户看到的就是「第一次点海报，出来复刻向导；关掉再点，才对」。
       *
       * 修法：`hl:open-console` 是**最后派发**的那个事件（且它能确保面板打开），
       * 在这里再读一次 localStorage，把 agentId 补回来。localStorage 是
       * 入口侧的权威写入点，事件只是加速通知——两条路径都要能取到值。
       * ⛔ 不要改成「只在事件里读」——事件会丢，localStorage 不会。 */
      /* ⭐O175bn（1202）：**这里不再读任何全局存储**。
       *
       * 历史上这里先后做过两件事，都是错的：
       *   ① 无条件读 `localStorage['hl-agent-console']` → 上次点过海报就串到海报
       *   ② 让每条入口都写它 → 变成「点什么都是最后一次点的那个」
       * 根因：**用「最后一次点过什么」当权威**，而模板归属是**会话属性**。
       *
       * 现在 agentId 的权威来源只有一处：**本会话快照**（见会话切换 effect 里的
       * `AGENT_BY_SNAPSHOT` 推断）。`hl:open-console` 只是「打开面板」的信号，
       * 不带也不该带 agent 信息。 */
      try {
        sessionStorage.removeItem('hl-template-console')
        sessionStorage.removeItem('hl-module-console')
      } catch { /* 非致命 */ }
      /* O235：清掉模块态后标题回落到模板名/兜底名。 */
      announceModule('')
    }
    const onModuleOpen = (e: Event): void => {
      const detail = (e as CustomEvent<ModuleConsoleState>).detail ?? null
      if (detail === null || typeof detail.moduleId !== 'string' || detail.moduleId === '') return
      setModuleConsole(detail)
      setTemplateSchema(null)
      /* O44 交互重构（2026-11-09 修正）：**必须落盘**——右栏 tab 是异步开启
       * 的（open-console 轮询），open-module-console 派发时新挂载的
       * ConsoleBody 尚未存在，其挂载恢复依赖此处写入的 hl-module-console。
       * 不落盘会导致浏览态网格丢失（回落默认控制台，用户实测复现）。
       * 普通会话的残留由挂载恢复条件（hl-console-mode==='module'）把关。 */
      try {
        sessionStorage.setItem('hl-module-console', JSON.stringify(detail))
        sessionStorage.removeItem('hl-template-console')
      } catch { /* 非致命 */ }
      /* O235：通知标题跟着换成模块名（声音克隆/形象定制/人物） */
      announceModule(detail.name)
    }
    /* 显式进入爆款复刻（hl:mode-change replication）时收掉模块/模板模式——
     * ConsoleBody 跨会话不重挂，不收会残留上一个流程的面板。
     * 2026-11-08 补：mode='module' 时**同步恢复**模块态——本组件跨会话不重挂，
     * 仅靠挂载时读 sessionStorage 会错过「旧会话控制台已开 → 切入模块新会话」
     * 的场景（实测控制台回落成复刻面板）。 */
    const onModeChange = (e: Event): void => {
      const mode = (e as CustomEvent<{ mode?: unknown }>).detail?.mode
      /* ⭐⭐⭐O309 SUB-M4（2026-12-07 用户实测「先点其他模板→点爆款复刻，
       * 第一次显示的还是其他模板，第二次才对」）：
       *
       * 根因：进入复刻模式只清了模块/模板**网格态**（onClear），**没有把
       * agentId 归位到 'replication'**——agentId 停留在上一模板（如 'koubo'），
       * 渲染查表 AGENT_WIZARDS[agentId] 就交付了上一模板的向导。
       * 会话切换 effect 的三档优先级里「fresh intent（requested，8 秒窗口）」
       * 优先级最高——上一模板的 requested 残留恰好压过本次复刻意图。
       *
       * 修法：显式进入复刻模式 = 明确的身份声明 → agentId 同步归位
       * 'replication'（并更新 requested，防止 fresh-intent 窗口反压旧值）。
       * 不影响其他路径：进入「用过的口播/海报会话」不走 mode-change，
       * 仍走会话切换 effect 的快照推断（inferSessionAgent）——身份随会话走，
       * 逐会话正确，互不污染。 */
      if (mode === 'replication') {
        consumeFreshEntry()
        setAgentId('replication')
        setRequestedAgent('replication', { markIntent: false })
      }
      if (mode === 'agent') consumeFreshEntry()
      /* ⭐O175ay：agent 模式等同于「进入某个模板 Agent 的向导」——
       * 与 replication 一样要收掉模块/模板残留（否则面板串台）。 */
      if (mode === 'replication' || mode === 'agent') { onClear(); return }
      if (mode === 'module') {
        try {
          const parsed = JSON.parse(sessionStorage.getItem('hl-module-console') ?? 'null') as ModuleConsoleState | null
          if (parsed !== null && typeof parsed.moduleId === 'string') {
            setModuleConsole(parsed)
            /* O44（2026-11-08）：入口侧可能已预写 hl-template-console（点模板卡
             * 直达工作台）——此时必须**恢复它**而不是清掉，否则跨会话复用
             * ConsoleBody 实例时模板面板丢失只剩模块网格。 */
            const tpl = JSON.parse(sessionStorage.getItem('hl-template-console') ?? 'null') as { id?: string; template?: string; skill?: string } | null
            if (tpl !== null && tpl.skill !== undefined) {
              setTemplateSchema(schemaForTemplate(tpl.id ?? '', tpl.skill))
              setTemplateName(tpl.template ?? '')
              setTemplateValues({})
            } else {
              setTemplateSchema(null)
            }
          }
        } catch { /* 非致命 */ }
      }
    }
    window.addEventListener('hl:open-template-console', onOpen)
    window.addEventListener('hl:open-console', onClear)
    window.addEventListener('hl:open-module-console', onModuleOpen)
    window.addEventListener('hl:mode-change', onModeChange)
    return () => {
      window.removeEventListener('hl:open-template-console', onOpen)
      window.removeEventListener('hl:open-console', onClear)
      window.removeEventListener('hl:open-module-console', onModuleOpen)
      window.removeEventListener('hl:mode-change', onModeChange)
    }
  }, [])
  /* ⭐⭐O175ay（1201 用户「每个模板都是 Agent」）：**向导选择机制**。
   *
   * ## 之前的结构问题
   * `wizardOn && moduleConsole===null && templateSchema===null` 就渲染**唯一一个**
   * `ReplicationWizard` —— 代码里根本没有「第 N 个模板的向导」这个概念。
   * 加第二个模板 Agent 时无处可插（只能改这个条件，越改越乱）。
   *
   * ## 现在
   * `agentId` 决定渲染哪个向导（注册在 `AGENT_WIZARDS` 表）。
   * 默认 `'replication'` = 爆款复刻，**老行为零变化**（向后兼容）。
   *
   * ## 新模板接入两步
   * 1. 入口处派发 `hl:open-agent-console` 且 `detail.agent = '<id>'`
   * 2. 在 `AGENT_WIZARDS` 表里登记 `<id> → 组件`
   * ⛔ 不要在这里加 `if (agentId === 'xxx')` 分支——一律走表，否则 8 个模板 8 处 if。
   */
  /* ⭐⭐⭐O175bn（1202 用户两次实测后拍板）：
   *
   * **agentId 属于「会话」，不属于「浏览器」。**
   *
   * ## 我犯过的两个错（同一个根因的两面）
   * ① 第一版：`agentId` 存在**全局** localStorage → 上次点过海报，
   *    点复刻卡开出来的是海报（用户实测：「点爆款复刻，右侧却是海报生成」）。
   * ② 第二版：给每条入口都加「写全局 localStorage」→ 变成「点什么都是爆款」
   *    （用户实测：「点开原来的海报聊天页面，显示的竟然是爆款视频复刻」）。
   *
   * 根因同一个：**用「最后一次点过什么」当权威**。
   * 同一个用户会在不同会话里做不同模板的事，全局值必然是错的。
   *
   * ## 现在的判据（按优先级，写死在这里，禁止再改回全局）
   *   ① **该会话的快照里有哪个向导的快照** → 就是那个 agent（**权威**）
   *      `hlWizard` → replication，`hlPosterWizard` → poster，未来模板在此登记
   *   ② 该会话**还没有任何快照**（全新会话）→ 用「本次点卡派发的 agent」
   *   ③ 都拿不到 → `replication`（老默认，向后兼容）
   *
   * 这样「一对一」是结构性保证：做海报的会话永远开海报（并恢复到它自己的进度），
   * 做复刻的会话永远开复刻，与用户后来点过哪张卡完全无关。
   */
  /* ⭐⭐O190（2026-12-02）：两张映射表已迁到 `../../templateAttribution.ts`
   * （单一权威源）。原实现本文件与 index.ts 各写一份，且**判据不一致**：
   * 这里看 workflow.template + draft，index.ts 只看 draft →
   * 用户实测「点用过模板的对话，右栏根本没打开」。
   *
   * 共享模块导出：AGENT_BY_TEMPLATE（workflow.template → agentId，最权威）
   * / AGENT_BY_SNAPSHOT（draft key → agentId）/ inferSessionAgent（统一判定）。
   * ⛔ 新增模板只在 templateAttribution.ts 加一行，两处消费方自动同步。
   * 注意 AGENT_BY_SNAPSHOT 在这里是**数组**（保持 key 声明顺序用于遍历匹配）。 */
  const AGENT_BY_SNAPSHOT = AGENT_BY_SNAPSHOT_SHARED
  const AGENT_BY_TEMPLATE = AGENT_BY_TEMPLATE_SHARED
  /** 当前会话快照推断出的 agent（'' = 该会话还没有可识别的快照）。 */
  const snapshotAgentRef = useRef<string>('')
  /** 诊断用：让 onAgent 闭包能读到当前 sessionId（effect 只注册一次）。 */
  const sessionIdRef = useRef<string>('')
  /** ⭐⭐O176b（1202 真机实测确诊）：上一轮 sessionId —— 用来区分
   * 「开始页点卡进来的新会话」与「在两个已有会话之间切换」。
   * 两者的 `requestedAgentRef` 清空语义**完全不同**（见会话 effect 的 cameFromHome）。 */
  const prevSessionIdRef = useRef<string>('')
  /** ⭐O175bs：本次入口点卡请求的 agent（用于对抗「会话 effect 后到覆盖 'none'」的竞态）。
   * ⭐⭐⭐O176j（1202 用户实测回归「点哪个模板都成视频复刻」）：
   * 这是**内存 ref**，组件一旦卸载就丢。而 ConsoleBody 会被卸载（点「更多能力」
   * 曾用 `hl:close-console` 关 tab、切会话等）→ 回来点模板卡时 requested 为空
   * → 回落 `'replication'` → 点什么都成复刻。
   * 修：**同步镜像到 sessionStorage**（同标签页有效、不跨会话），组件重启后能恢复。 */
  const REQUESTED_KEY = 'hl-requested-agent'
  const requestedAgentRef = useRef<string>(((): string => {
    try { return sessionStorage.getItem(REQUESTED_KEY) ?? '' } catch { return '' }
  })())
  /** ⭐O176k：本次点卡意图的写入时刻。会话 effect 用它判断「是不是刚点过卡」——
   * 刚点过就必须尊重用户意图；纯切会话（没有新意图）才用该会话自己的快照。 */
  const askedAtRef = useRef<number>(0)
  /** 写入 requested（同时落 sessionStorage，防组件卸载丢意图）。 */
  const setRequestedAgent = (v: string, opts?: { markIntent?: boolean }): void => {
    requestedAgentRef.current = v
    /* 只有「用户点卡」才打时间戳（清空时不算新意图）。 */
    if (v !== '' && opts?.markIntent !== false) askedAtRef.current = Date.now()
    try {
      if (v === '') sessionStorage.removeItem(REQUESTED_KEY)
      else sessionStorage.setItem(REQUESTED_KEY, v)
    } catch { /* 非致命 */ }
  }

  /* ⭐O175bu（1202 回到文档原设计）：
   * 文档 §六.2 明确：「ConsoleBody 向导分支（wizardOn 且无模块/模板态时接管）」——
   * **默认接管者就是复刻向导**，没有 agentId 概念。开始页点任何非模板卡，
   * 右侧弹的就是复刻向导的**全新状态**（这是 O172 已验收的原有行为）。
   * agentId 只是在这之上加的「多模板分流」：默认 replication，绝不默认 none。 */

  const [agentId, setAgentId] = useState<string>('replication')
  /* ⭐O206（2026-12-03 用户令「右栏标题按模板显示」）：
   * 把当前 agentId 广播给 ConsoleTitle。标题是**兄弟组件**（都注册在
   * `sidebar.right.pane.tab` slot 上），拿不到 ConsoleBody 的 state，
   * 所以用事件同步。纯加法：不改任何既有开台/切换逻辑。
   *
   * 同时写入 sessionStorage：Title 组件可能在 Body 之后挂载
   * （或 Body 卸载后 tab 标题仍在），首帧就要有正确名字，不能等事件。 */
  useEffect(() => {
    if (agentId === '') return
    try { sessionStorage.setItem('hl-console-agent', agentId) } catch { /* 非致命 */ }
    try {
      window.dispatchEvent(new CustomEvent('hl:console-agent-changed', { detail: { agentId } }))
    } catch { /* 非致命 */ }
  }, [agentId])

  useEffect(() => {
    const onAgent = (e: Event): void => {
      const id = (e as CustomEvent<{ agent?: unknown }>).detail?.agent
      if (typeof id !== 'string' || id === '') return
      /* ⭐ 核心门禁：本会话**已有**快照且属于另一个 agent → 拒绝切换。
       * 这正是「点复刻卡却把海报会话切成复刻」的拦截点。
       * 要换模板请开新会话（产品语义：一个会话 = 一件事）。 */
      /* ⭐⭐⭐O176k（1202 用户实测「点哪个模板都进视频复刻」，反复出现）：
       *
       * ## 死锁现场
       * 归属锁定（`owned !== '' && owned !== id` → 拒绝）本意是防串台，
       * 但它有一个致命前提没被守住：**`owned` 只在 sessionId 变化时才被重置**。
       * 而 `snapshotAgentRef` 会被会话 effect 的**异步回调**写入——
       * 如果这个回调在「用户已回到开始页」之后才返回（网络慢/切页快），
       * 就给开始页留了一个非空归属。此后用户点任何模板卡：
       *   · onAgent 判 `owned='replication' ≠ 'koubo'` → **拒绝**
       *   · onOpenConsume 用同一判据 → **也拒绝**
       *   → 右栏永远停在复刻向导 → **点什么都像复刻**。
       * 而且开始页 effect 依赖 [sessionId]，不会再跑 → 这条脏归属永久残留。
       *
       * ## 修法：**开始页不允许有归属**
       * sessionId 为空 = 没有会话 = 没有任何模板可以被「归属」。
       * 此时一律清掉 owned 并放行点卡意图。归属锁定只在**真实会话内**生效。
       * ⛔ 这不削弱串台防护：串台的前提是「已有一个会话」，
       *    开始页没有会话，谈不上串台。 */
      /* ⭐⭐⭐O176k（1202 用户第三次实测「点哪个模板都停在同一个面板」）：
       *
       * ## 真根因：**归属锁定把用户点击本身拦掉了**
       * 上一版保留的 `if (owned !== '' && owned !== id) return` 本意防串台，
       * 但它拦的是「用户主动点卡」——而点卡是**最强的用户意图**，
       * 任何时候都不该被拦。真实现场（真机复现）：
       *   ① 点第一张卡 → 建会话 → 该会话继承旧快照 → `snapshotAgentRef` 被写成某模板
       *   ② 再点任何别的卡 → `owned !== id` → **直接 return**
       *   ③ 面板永远停在第一个模板 → 用户看到「点什么都一样」
       *
       * ## 为什么这条判据本身是错的
       * 它想防的是「切到别人的历史会话时继承上次点卡」——
       * 但那个场景**根本不经过这里**（切会话走 session effect，不派发 agent 事件）。
       * 把「防串台」写在「用户点击」这条路径上，等于用拒绝点击来防串台。
       *
       * ## 正确分工
       *   · 用户点卡（本处理器）→ **永远接受**，这就是本次意图
       *   · 切到历史会话（session effect）→ 没有新意图时用该会话自己的快照
       * 串台防护在后者，不在前者。 */
      const owned = snapshotAgentRef.current
      console.info(`[hl/agent] 收到 agent=${id}，本会话归属=${owned || '(无)'}，sessionId=${sessionIdRef.current || '(开始页)'}（用户点卡 → 一律接受）`)
      consumeFreshEntry()
      setRequestedAgent(id)
      setAgentId(id)
      /* 切 agent 时收掉模块/模板态（否则会残留在新 agent 的面板上）。 */
      setModuleConsole(null)
      setTemplateSchema(null)
    }
    /* ⭐O175bt：`hl:open-console` 也要消费待打开标记——
     * 覆盖「ConsoleBody 已挂载、sessionId 没变（仍在开始页）」的场景：
     * 此时会话 effect 不会重跑，只能在这里消费。 */
    const onOpenConsume = (): void => {
      try {
        const pending = sessionStorage.getItem('hl-pending-agent')
        if (pending === null || pending === '') return
        /* ⭐⭐O175cj（1202 全链审计，**归属门禁旁路**）：
         *
         * onAgent 有「本会话已归属别的模板 → 拒绝切换」的门禁，但**这里没有**。
         * 而入口点卡正是「先写 sessionStorage['hl-pending-agent']，再**同时**派发
         * `hl:open-agent-console` 和 `hl:open-console`」（HeroCategoryDock）。
         * 于是：用户在**已归属复刻**的会话里点「海报」卡 →
         *   ① onAgent 检查 owned='replication' ≠ 'poster' → 正确拒绝；
         *   ② onOpenConsume 读到 pending='poster' → **无条件 setAgentId('poster')**
         *   → 已归属复刻的会话被切成海报向导。用户实测过的「串台」正是这条。
         *
         * 修法：与 onAgent 用**同一套归属判据**——已归属且不同 → 丢弃 pending 并拒绝。
         * 开始页（无归属）不受影响，点卡照常生效。 */
        /* O176k：用户点卡永远生效（理由见 onAgent 的长注释）。
         * pending 标记正是「用户刚点了某张卡」的凭据，不存在「串台」问题。 */
        sessionStorage.removeItem('hl-pending-agent')
        consumeFreshEntry()
        setRequestedAgent(pending)
        setAgentId(pending)
        setModuleConsole(null)
        setTemplateSchema(null)
      } catch { /* 非致命 */ }
    }
    window.addEventListener('hl:open-agent-console', onAgent)
    window.addEventListener('hl:open-console', onOpenConsume)
    return () => {
      window.removeEventListener('hl:open-agent-console', onAgent)
      window.removeEventListener('hl:open-console', onOpenConsume)
    }
  }, [])
  /* O172（2026-11-29）：向导模式开关——复刻模式下默认渲染傻瓜式向导
   * （ReplicationWizard）；localStorage hl-replication-wizard='0' 或用户点
   * 向导里的「经典控制台」时回落经典单页表单（下方原实现零删改=可回滚）。
   * 模块/模板控制台不受向导影响。 */
  const [wizardOn, setWizardOn] = useState(() => {
    try {
      const v = localStorage.getItem('hl-replication-wizard')
      /* ⭐⭐⭐O175cb（1202）：**修复被 bug 污染的复刻开关**。
       *
       * 事故链：海报「完成」误用 `onExit` → `enterWizard(false)` →
       * 把 `hl-replication-wizard` 写成 **'0'**（那是复刻的回滚开关，
       * 见 O172 文档 §六.4）。这个值**持久存在**，导致：
       *   · 之后打开任何复刻会话都显示经典表单（用户实测「变成老版本」）
       *   · 后续所有会话的 wizardOn 都是 false
       *
       * 判据：**只有用户主动点过「经典控制台」/「→ 向导模式」才该有偏好**。
       * 但被 bug 写入的值与用户主动设置**无法区分**（都是 '0'）。
       * 折中：加一次性迁移标记 —— 如果发现 '0' 且没有「用户主动选择」标记
       * （`hl-replication-wizard-user-set`），视为污染，清掉回向导。
       * 用户此后主动点「经典控制台」会同时写 user-set，不再被误清。 */
      if (v === '0' && localStorage.getItem('hl-replication-wizard-user-set') !== '1') {
        /* 污染值：清掉，恢复向导（用户没主动选过经典表单） */
        localStorage.removeItem('hl-replication-wizard')
        return true
      }
      return v !== '0'
    } catch { return true }
  })
  useEffect(() => {
    const onWiz = (e: Event): void => {
      const v = (e as CustomEvent<{ on?: unknown }>).detail?.on
      if (typeof v === 'boolean') setWizardOn(v)
    }
    window.addEventListener('hl:wizard-mode', onWiz)
    return () => { window.removeEventListener('hl:wizard-mode', onWiz) }
  }, [])
  const enterWizard = (on: boolean): void => {
    setWizardOn(on)
    try {
      localStorage.setItem('hl-replication-wizard', on ? '1' : '0')
      /* O175cb：标记「这是用户主动选的」，避免被上面的污染清理误删。 */
      localStorage.setItem('hl-replication-wizard-user-set', '1')
    } catch { /* 忽略 */ }
    window.dispatchEvent(new CustomEvent('hl:wizard-mode', { detail: { on } }))
  }
  /* ⭐⭐⭐O175bw（1202 用户实测「点完成之后变成老版本视频复刻创作控制台」）：
   *
   * **`onExit` ≠ `enterWizard(false)`，两者语义完全不同，不能混用！**
   *
   * 查记录（`docs/70-PLANS/2026-11-29-O172爆款复刻向导式重做拆解.md` §六.4）：
   *   `hl-replication-wizard` 是**复刻的回滚开关**
   *   （'1'=向导，'0'=**经典单页表单**）
   * 所以 `enterWizard(false)` = 「把复刻切到经典表单」，**不是「关闭面板」**。
   *
   * 事故：海报向导的「完成」按钮传的是 `onExit`（= `enterWizard(false)`）→
   *   ① 右侧变成**复刻经典控制台**（用户看到「老版本视频复刻」）
   *   ② 更糟：把 `hl-replication-wizard` 写成 '0'，**以后复刻也变经典表单**（二次伤害）
   *
   * 现在拆成两个语义：
   *   · `onExit`      → 仅复刻自己用（回滚到经典表单）
   *   · `onClose`     → **关闭整个创作控制台**（所有模板的「完成」走这个）
   *
   * 关闭走官方通道 `hl:close-console`（`ui-sidebar-right/index.ts:553` 的
   * onCloseConsole），不碰任何 localStorage 开关。 */
  const closeConsole = (): void => {
    /* 双通道（O175by，1202 实测「点完成面板没关」）：
     * `hl:close-console` 的 handler 依赖 `controller.mounted.getSnapshot()`，
     * 实测在某些时序下返回 undefined → 关不掉。
     * 因此同时派发 `hl:mode-change{mode:''}`：
     * `ui-sidebar-right/index.ts` 的 `onModeCleared` 里 `mode === ''` 会 `onCloseConsole()`，
     * 且 `ui-conversation/useConsoleOpenState` 的 onMode 在 mode==='' 时 setOpen(false)
     * → **两条独立路径**，任一条生效即可关闭。 */
    /* ⭐O175bz（1202，查 README.zh:97）：**正确的关闭 = 收起整列**（toggleExpanded），
     * 由同包的 index.ts 执行（那里才能拿到 controller）。
     * 前面两条保留作兼容（老路径可能对某些会话有效）。 */
    window.dispatchEvent(new CustomEvent('hl:collapse-console'))
    window.dispatchEvent(new CustomEvent('hl:close-console'))
    window.dispatchEvent(new CustomEvent('hl:mode-change', { detail: { mode: '' } }))
  }
  const [execution, setExecution] = useState<'step' | 'once'>('step')
  const [count, setCount] = useState(1)
  // 拆解抽帧密度（interval 秒/帧，内置 extract_frames 参数）：1=标准（每秒1帧）、
  // 0.5=精细、2=快速。35s 视频默认出 35 帧。
  const [frameInterval, setFrameInterval] = useState<'0.5' | '1' | '2'>('1')
  // 复刻方式（2026-09-19 用户拍板）：storyboard=分镜驱动（原版，默认）；
  // pixel=像素复刻（逐段带原片分段 video_paths 视频参考）。
  const [repMode, setRepMode] = useState<'storyboard' | 'pixel'>('storyboard')
  const [fields, setFields] = useState<Record<string, string>>(defaultFields)
  const [slots, setSlots] = useState<Record<string, SlotEntry[]>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<WorkflowProgress | null>(null)
  const [picker, setPicker] = useState<{ slotId: string; kind: string } | null>(null)
  const [assetList, setAssetList] = useState<AssetEntry[]>([])
  const [voiceAsset, setVoiceAsset] = useState<AssetEntry | null>(null)
  /* ⭐O513 收尾（1217）：当前会员档视频每秒积分（/hl/plan-limits → 网关
   * credits/overview.videoCreditsPerSecond；拿不到用 FALLBACK 非会员价）。 */
  const [videoCreditsPerSecond, setVideoCreditsPerSecond] = useState<Record<string, number> | null>(null)
  useEffect(() => {
    let alive = true
    fetch('/hl/plan-limits')
      .then(r => r.ok ? r.json() : null)
      .then((d: { videoCreditsPerSecond?: Record<string, unknown> } | null) => {
        if (!alive || d === null) return
        const v = d.videoCreditsPerSecond
        if (v && typeof v['768P'] === 'number' && typeof v['2K'] === 'number') {
          const out: Record<string, number> = { '768P': v['768P'] as number, '2K': v['2K'] as number }
          for (const k of ['480P', '1080P', '2K_REGEN']) {
            if (typeof v[k] === 'number') out[k] = v[k] as number
          }
          setVideoCreditsPerSecond(out)
        }
      })
      .catch(() => { /* 保持兜底价 */ })
    return () => { alive = false }
  }, [])
  // 会话感知（V27 修正）：sessionId 来自 slot runtime 的实时注入（UI 切换
  // 会话即变化），语义（2026-09-19 拍板）：老会话有复刻状态/草稿 → 恢复；
  // 新会话/无关会话 → 全部清空（进度归零）。
  const sessionId = typeof runtimeSessionId === 'string' ? runtimeSessionId : ''
  /* 诊断用：onAgent 是只注册一次的 effect，靠 ref 读最新会话 id。 */
  sessionIdRef.current = sessionId
  // 脏标记：只有用户真实交互过的表单才允许落盘草稿——会话切换时的
  // 重置/恢复动作不算交互，防止上个会话的残留被固化成新会话的草稿。
  const dirtyRef = useRef(false)

  const resetAll = (): void => {
    setModel(VIDEO_REPLICATION_SCHEMA.models[0]?.value ?? '')
    setRatio(VIDEO_REPLICATION_SCHEMA.ratios[0]?.value ?? '9:16')
    setResolution(VIDEO_REPLICATION_SCHEMA.resolutions[0]?.value ?? '768P')
    setSeconds(VIDEO_REPLICATION_SCHEMA.seconds.defaultValue)
    setDurationMode('same')
    setVoice('auto')
    setSubtitle('auto')
    setExecution('step')
    setCount(1)
    setFrameInterval('1')
    setRepMode('storyboard')
    setFields(defaultFields())
    setSlots({})
    setVoiceAsset(null)
    setError('')
    setPicker(null)
  }

  /* ⭐⭐⭐O175bo：**开始页（无会话）的行为**。
   *
   * 用户原话：「在开始页面，我点哪个模板就是哪个模板，而且右侧的创作工作台
   *   是全新的一个状态，对吧？」
   *
   * 开始页 `sessionId === ''` → 不读任何会话快照 → agentId 由**点卡派发**决定
   * （`hl:open-agent-console` 的 onAgent 处理器里已经 setAgentId）。
   * 只要保证「离开会话时把向导态清干净」，就自然是全新状态：
   *   · stopAgent 不清 → 回开始页还是上一个会话的进度（假状态）
   *
   * 这里把「无会话」当成显式状态处理：清掉归属与模块/模板残留。
   * ⛔ 不要在这里 setAgentId('replication') —— 那会让开始页永远先闪一下复刻，
   *    再被点卡的事件覆盖（用户能看到闪跳）。 */
  useEffect(() => {
    if (sessionId !== '') return
    snapshotAgentRef.current = ''
    /* ⭐O176b：回到开始页 → 基线重置为「无会话」。
     * 这是 cameFromHome 判据的关键一环：下次会话从 '' 变非空 = 点卡新建。 */
    prevSessionIdRef.current = ''
    /* ⛔ 不要清 requestedAgentRef —— 开始页点卡正是靠它。
     * 它会在「切到别的已有会话」时被上面的 effect 用快照覆盖。 */
    setModuleConsole(null)
    setTemplateSchema(null)
  }, [sessionId])

  // 会话切换驱动（V27 修正）：sessionId 变化（含首挂）即拉取该会话的
  // 工作流与草稿——有则恢复、无则全清。同步清 dirtyRef 防止「A 的内容经
  // 保存 effect 串写进 B 的草稿」。
  useEffect(() => {
    if (sessionId === '') return
    let alive = true
    dirtyRef.current = false
    /* ⭐⭐⭐O176b（1202 真机实测确诊）：cameFromHome = 本次会话是**从开始页点卡
     * 新建**的（上一轮 sessionId 为空），而不是「在两个已有会话之间切换」。
     *
     * ## 事故
     * 开始页点「小红书图文生成」→ 右栏画出**复刻向导**（12 步 / 上传原片）。
     * （实测：点口播/小红书/电商图…任一新会话卡片都是复刻。）
     *
     * ## 根因：O175cp 的过度修正
     * 点卡链路是「写 sessionStorage['hl-pending-agent'] → 派发 agent 事件 →
     * 派发 open-console」。**onOpenConsume 会先把 pending 消费掉**（它是正常行为），
     * 随后会话被创建、sessionId 由 '' 变非空 → 本 effect 跑起来时：
     *   · pending2 = ''（已被消费）
     *   · inferred = ''（新会话没有 workflow/draft）
     *   → 命中 O175cp 那条 `if (inferred === '' && pending2 === '') requestedAgentRef.current = ''`
     *   → requested 被清空 → 回落 `'replication'`。
     *
     * O175cp 想拦的是「切到**别人的**纯对话会话时不要继承上一个点卡请求」；
     * 但这条判据把「刚点卡新建会话」的主路径一起清掉了 —— 8 个模板全部失效。
     *
     * ## 修法
     * 只在**会话之间切换**（上一轮已有具体会话）时才清 `requestedAgentRef`。
     * 从开始页点卡进来的那一次，`requestedAgentRef` 就是**本次入口意图**，必须保留。 */
    const cameFromHome = prevSessionIdRef.current === ''
    prevSessionIdRef.current = sessionId
    /* ⭐O539：本次进入是首页点卡（全新开始）→ 不恢复该会话旧快照/旧进度。 */
    const freshNowEntry = freshPendingRef.current
    freshPendingRef.current = false
    setFreshEntry(freshNowEntry)
    const load = async (): Promise<void> => {
      try {
        if (freshNowEntry) {
          resetAll()
          setProgress(null)
          setAgentId(((): string => {
            const req = requestedAgentRef.current
            return req !== '' ? req : 'replication'
          })())
          return
        }
        const res = await fetch(`/hl/console-state?session=${encodeURIComponent(sessionId)}`)
        const state = (await res.json()) as {
          workflow?: { template?: string; stage?: string; status?: string; detail?: string } | null
          draft?: Record<string, unknown> | null
        }
        if (!alive) return
        if (state.workflow?.template === '视频复刻') {
          setProgress({
            stage: state.workflow.stage ?? '',
            status: state.workflow.status ?? '',
            detail: state.workflow.detail ?? '',
          })
          /* O285 补漏（1219）：hub 页（更多能力/资产空间等）上不主动展开右栏。 */
          try {
            if (document.body.dataset.hlHub !== '1') window.dispatchEvent(new CustomEvent('hl:open-console'))
          } catch { /* 非致命 */ }
        } else {
          // 新会话/无关会话：进度归零——绝不显示上一个会话的完成态。
          setProgress(null)
        }
        /* ⭐⭐⭐O175bo（1202 用户实测后澄清的完整模型）：
         *
         * 用户原话：「在开始页面点哪个模板就是哪个模板，右侧是全新状态。
         *   点击已有对话时，它应该显示那个对话对应的创作工作台，完成到哪一步就是哪一步；
         *   **如果没完成，也不会有对话**。切到某一个对话，右侧就变成那个对话
         *   对应的创作工作台，以及它进行到哪一步的状态。」
         *
         * 据此把 `agentId` 收敛成**三态**（之前只有两态，缺了「无」这一态）：
         *   · 有 hlWizard 快照        → 'replication'（恢复该会话自己的进度）
         *   · 有 hlPosterWizard 快照  → 'poster'（恢复该会话自己的进度）
         *   · **都没有（'' / 'none'）** → 这个会话不是走向导做的 → **右侧不显示任何向导**
         *
         * 之前缺「无」这一态的直接后果（用户实测）：
         * 切到一个用纯对话做出来的海报会话 → draft 为空 → 保留了上一个会话的
         * 'replication' → 右侧画出复刻向导「上传要复刻的视频」，
         * 中间却是海报结果 —— 完全对不上。
         *
         * 「开始页点卡」由另一个 effect 负责（sessionId === '' 时按派发的 agent 显示），
         * 两者互不干扰：进对话后被会话快照接管，离开对话回开始页按点卡决定。 */
        /* ⭐⭐⭐O175bp（1202 用户第三次纠正，这次是正确答案）：
         *
         * 用户原话：「这个海报是什么呢？是我曾经通过模板去做的，
         *   然后我又在对话里继续聊了。哪怕是这种情况，
         *   它也应该保持它原来的创作工作台的进度状态才对。」
         *
         * ## 我漏掉的权威来源：workflow-state 的 `template` 字段
         * 上面那段 `state` 里本来就有：
         *   `{ template: "海报图片", stage: "交付", status: "done",
         *      detail: "9:16 海报已出（1008x1792），LOGO 原样合成，质检通过" }`
         * 这才是「这个会话做过哪个模板、做到哪一步」的**第一权威**——
         * 由 agent 通过 `workflow_stage` 主动上报，且**与后续聊天无关**
         * （用户做完海报又在对话里继续聊，这个状态文件仍然在）。
         *
         * 我却只看了 `draft`（向导 UI 快照）→ 那个会话 draft 恰好是空的 →
         * 被判成「没有向导」→ 显示出别的向导/空面板。完全错了。
         *
         * ## 现在的判据（按权威度排序）
         *   ① `state.workflow.template` → 直接给出模板名（**最权威**）
         *   ② 否则看 draft 里哪个向导快照（有些会话 UI 快照还在但 state 被清）
         *   ③ 都没有 → 'none'
         * 「template 名 → agentId」的映射见 `AGENT_BY_TEMPLATE`（新增模板要登记）。 */
        const draft = (state.draft ?? {}) as Record<string, unknown>
        let inferred = ''
        const wfTemplate = typeof state.workflow?.template === 'string' ? state.workflow.template : ''
        if (wfTemplate !== '') inferred = AGENT_BY_TEMPLATE[wfTemplate] ?? ''
        if (inferred === '') {
          /* O190：AGENT_BY_SNAPSHOT 现在是数组（[{key, agent}]），按声明顺序遍历。 */
          for (const { key, agent } of AGENT_BY_SNAPSHOT) {
            const v = draft[key]
            if (v !== undefined && v !== null) { inferred = agent; break }
          }
        }
        /* ⭐O176k：本次刚点过卡（fresh intent）→ **不要**用该会话的陈旧 inferred
         * 覆盖归属。否则点卡后归属又被写成旧模板，下一次判断又把它当「owned」。 */
        const freshNow = askedAtRef.current !== 0 && Date.now() - askedAtRef.current < 8000
        if (!freshNow) snapshotAgentRef.current = inferred
        /* ⭐ 关键：**无论有无快照都要落地 agentId**。
         * 有 → 用会话归属（恢复它自己的进度）；
         * 无 → 'none'（这个会话没有向导，右侧不画向导）。
         * ⛔ 绝不能「无快照时保留旧值」——那正是串台的来源。 */
        /* ⭐⭐⭐O175bs（1202 真机实测确诊的竞态）：
         *
         * 现象（诊断行实锤）：点海报卡后 `agentId=none` —— 点卡事件明明派发了 'poster'。
         *
         * 时序：
         *   ① 用户点卡 → 派发 hl:open-agent-console{agent:'poster'} → setAgentId('poster')
         *   ② 本 effect 的 fetch 返回（该会话 draft 为空）→ **setAgentId('none')** 覆盖
         *
         * 这个会话是「开始页点卡进来的新会话」——它没有历史快照，
         * 但有**本次点的卡**。'none' 只该用于「切到别人的已有会话」，
         * 不该用于「刚从这里点了卡」。
         *
         * 判据：`snapshotAgentRef` 已被 onAgent 写过（记下 requested）就尊重它。
         * 用 requestedAgentRef 记住「本次入口请求的 agent」，只有它为空时才用 'none'。 */
        /* O175bu：无快照 → 用本次点卡请求的 agent；都没有 → **replication**
         * （回到 O172 原设计：向导分支默认接管者就是复刻）。
         * ⛔ 不要用 'none' —— 那会让「开始页点卡/普通会话」右侧空掉，
         *    破坏 O172 已验收的「点卡即出创作工作台」。 */
        const pending2 = (() => {
          try {
            const p = sessionStorage.getItem('hl-pending-agent')
            if (p !== null && p !== '') { sessionStorage.removeItem('hl-pending-agent'); return p }
          } catch { /* 非致命 */ }
          return ''
        })()
        if (pending2 !== '') setRequestedAgent(pending2)
        /* ⭐⭐O175cp（1202 全链审计，**D4 复制阻断项**）：
         *
         * `requestedAgentRef` 是「**开始页**点卡请求的 agent」，它跨会话不清。
         * 原注释说「切到别的已有会话时会被上面的 effect 用快照覆盖」——
         * 但那只在 `inferred !== ''`（该会话真有模板快照）时成立。
         *
         * 反例（复制成 6 个模板后必现）：
         *   ① 开始页点「海报」→ requestedAgentRef='poster'
         *   ② 再点开一个**没有任何 workflow/draft** 的历史会话
         *   ③ inferred='' → 回落到 requested='poster'
         *   → 这个纯对话的会话右侧画出了**海报向导**（用户没在这里做过海报）。
         *
         * 修法：进入具体会话时，requestedAgentRef 只允许由**本会话的 pending 标记**
         * 提供（pending2 已处理）；既无快照归属又无 pending → 立刻清空，回落默认复刻。
         * 这样「点卡请求」的生命周期被严格限制在「开始页 → 该次新建会话」之内。
         *
         * ⭐⭐⭐O176b（1202 真机实测）：**上面这条判据过度了**。
         * `pending2` 在正常点卡链路上**一定**已被 `onOpenConsume` 消费掉，
         * 所以「刚点卡新建的会话」也命中这里 → requested 被清空 → 8 个模板全部
         * 回落成复刻向导（实测：点口播/小红书/电商图都画成「上传要复刻的视频」）。
         * 现在改为：只有**从一个已有会话切到另一个会话**（cameFromHome === false）
         * 才清空。从开始页点卡进来的那一次保留 requested —— 那是本次入口意图。 */
        /* ⭐⭐⭐O176k（1202 用户实测「点哪个模板都停在同一个面板」）：
         *
         * ## 死锁现场（真机复现，连续点 8 个模板全停在 Vlog 面板）
         * `cameFromHome` 只在**第一次**为真（prev 从 '' 变 sid）。
         * 用户点第二张卡时 prev 已是上一个会话 → cameFromHome=false
         * → 走到这条 `if (inferred==='' && pending2==='' && !cameFromHome)`
         * → **requested 被清空**（pending2 也早被 onOpenConsume 消费）
         * → 回落到 stale `inferred`（上一次那个模板）→ **面板不切换**。
         *
         * ## 为什么这条判据必须放宽
         * 它原本要拦的场景是「切到一个**别人的历史会话**时不要继承上次点卡」。
         * 但**用户在开始页主动点卡**和**切到历史会话**是两件不同的事：
         *   · 点卡 = 明确表达「我要这个模板」→ 必须生效
         *   · 切历史会话 = 没有新的意图 → 用该会话自己的快照
         * 判据不能用「上一次是否有会话」，要用「**本次有没有新的点卡意图**」。
         *
         * ## 修法：`hasFreshIntent` = 本次 onAgent/onOpenConsume 刚写入过 requested
         * 有 fresh intent → 保留 requested（用户刚点的就是这个模板）；
         * 无 fresh intent（纯切会话）→ 才允许清空、用该会话自己的快照。 */
        const hasFreshIntent = askedAtRef.current !== 0 && Date.now() - askedAtRef.current < 8000
        if (inferred === '' && pending2 === '' && !cameFromHome && !hasFreshIntent) setRequestedAgent('')
        const requested = requestedAgentRef.current
        /* ⭐O176k 第三重保险：`inferred` 来自本会话的 workflow/draft 快照。
         * 若本会话**没有任何快照**（inferred='')，就用本次点卡意图；
         * 两者都没有才回落 replication（默认接管者，O172 语义）。
         * ⛔ 绝不能在「有 requested」时仍用 stale inferred 覆盖——
         *    那就是「点口播却显示复刻」的另一种成因。 */
        /* O176k：**fresh intent 优先级最高**——用户刚点了卡，就该显示那张卡的向导，
         * 哪怕这个会话有别的历史快照（那是上一次的，不是本次意图）。
         * 三档优先级：本次点卡(fresh intent) > 会话快照(inferred) > 默认 replication。 */
        setAgentId(hasFreshIntent && requested !== ''
          ? requested
          : (inferred !== '' ? inferred : (requested !== '' ? requested : 'replication')))
        if (state.draft !== null && state.draft !== undefined) restoreDraft(state.draft)
        else resetAll()
      } catch { /* 静默：宿主未就绪 */ }
    }
    void load()
    return () => { alive = false }
  }, [sessionId])

  // Dock 快捷标签同步（2026-09-19）：复刻模式下输入框上方的快捷标签
  // 远程切换控制台的复刻方式/语音/字幕（外部用户意图，计入脏标记落盘）。
  useEffect(() => {
    const onMode = (e: Event): void => {
      const v = (e as CustomEvent<{ value?: unknown }>).detail?.value
      if (v === 'storyboard' || v === 'pixel') { dirtyRef.current = true; setRepMode(v) }
    }
    const onVoice = (e: Event): void => {
      const v = (e as CustomEvent<{ value?: unknown }>).detail?.value
      if (v === 'auto' || v === 'vo' || v === 'asset' || v === 'silent' || v === 'original' || v === 'origclone') { dirtyRef.current = true; setVoice(v) }
    }
    const onSubtitle = (e: Event): void => {
      const v = (e as CustomEvent<{ value?: unknown }>).detail?.value
      if (v === 'auto' || v === 'burn' || v === 'none') { dirtyRef.current = true; setSubtitle(v) }
    }
    window.addEventListener('hl:rep-mode', onMode)
    window.addEventListener('hl:rep-voice', onVoice)
    window.addEventListener('hl:rep-subtitle', onSubtitle)
    return () => {
      window.removeEventListener('hl:rep-mode', onMode)
      window.removeEventListener('hl:rep-voice', onVoice)
      window.removeEventListener('hl:rep-subtitle', onSubtitle)
    }
  }, [])

  const restoreDraft = (draft: Record<string, unknown>): void => {
    if (typeof draft.model === 'string') setModel(draft.model)
    if (typeof draft.ratio === 'string') setRatio(draft.ratio)
    if (typeof draft.resolution === 'string') setResolution(draft.resolution)
    if (typeof draft.seconds === 'number') setSeconds(draft.seconds)
    if (draft.durationMode === 'custom' || draft.durationMode === 'same') setDurationMode(draft.durationMode)
    if (draft.voice === 'auto' || draft.voice === 'vo' || draft.voice === 'silent' || draft.voice === 'asset' || draft.voice === 'original' || draft.voice === 'origclone') setVoice(draft.voice)
    if (draft.subtitle === 'auto' || draft.subtitle === 'burn' || draft.subtitle === 'none') setSubtitle(draft.subtitle)
    if (draft.execution === 'step' || draft.execution === 'once') setExecution(draft.execution)
    if (draft.repMode === 'storyboard' || draft.repMode === 'pixel') setRepMode(draft.repMode)
    if (typeof draft.count === 'number') setCount(draft.count)
    if (draft.frameInterval === '0.5' || draft.frameInterval === '1' || draft.frameInterval === '2') setFrameInterval(draft.frameInterval)
    if (draft.fields !== null && typeof draft.fields === 'object') {
      setFields(draft.fields as Record<string, string>)
    }
    if (draft.slots !== null && typeof draft.slots === 'object') {
      setSlots(draft.slots as Record<string, SlotEntry[]>)
    }
  }

  const buildDraft = (): Record<string, unknown> => ({
    model, ratio, resolution, seconds, durationMode, voice, subtitle, execution, count, repMode, frameInterval,
    fields, slots,
    voiceAssetName: voiceAsset?.name ?? null,
    updatedAt: new Date().toISOString(),
  })

  // 复刻会话登记（V28 提前到挂载即登记；V27 时挂在草稿保存成功之后，零
  // 交互的会话切走再切回会漏登记，导致切入时不自动带回工作台）。
  useEffect(() => {
    if (sessionId === '') return
    try {
      const list = JSON.parse(localStorage.getItem('hl-replication-sessions') ?? '[]')
      if (Array.isArray(list) && !list.includes(sessionId)) {
        list.push(sessionId)
        localStorage.setItem('hl-replication-sessions', JSON.stringify(list.slice(-50)))
      }
    } catch { /* 非致命 */ }
  }, [sessionId])

  // 草稿保存：参数/素材变化后 2 秒去抖落盘（按当前会话隔离），且仅在用户
  // 真实交互后（dirtyRef）——重置/恢复引起的 state 变化不落盘。
  useEffect(() => {
    if (sessionId === '' || !dirtyRef.current) return
    const timer = window.setTimeout(() => {
      void fetch('/hl/console-draft', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ session: sessionId, draft: buildDraft() }),
      }).catch(() => undefined)
    }, 2000)
    return () => window.clearTimeout(timer)
  // eslint-disable-next-line @stylistic/max-len -- 依赖数组为字面集合，折行反而更难核对
  }, [sessionId, model, ratio, resolution, seconds, durationMode, voice, subtitle, execution, count, repMode, frameInterval, fields, slots, voiceAsset])

  const openPicker = async (slotId: string, kind: string): Promise<void> => {
    setPicker({ slotId, kind })
    const all = await fetchMergedAssets()
    // 槽位分类过滤（用户拍板）：人物槽只列人物、场景槽只列场景……
    // 「其他」（历史上传的未分类素材）在所有槽可见，避免资产被藏住。
    const slotKinds: Record<string, readonly string[]> = {
      'source-video': ['视频'],
      'product-images': ['产品', '其他'],
      'character-images': ['人物', '其他'],
      'background-images': ['场景', '其他'],
    }
    const allowed = slotKinds[slotId] ?? [kind]
    setAssetList(all.filter(a => allowed.includes(a.kind)))
  }

  /**
   * 合并四个来源：本地资产登记表（/hl/assets，含历史上传与自动归档）、
   * 设置→人物（characters）、设置→场景（scenes）、设置→声音克隆（/hl/voices）。
   * 全部以统一条目呈现，kind 标注来源，任一来源失败不影响其他。
   */
  const fetchMergedAssets = async (): Promise<AssetEntry[]> => {
    const merged: AssetEntry[] = []
    const local: Array<Promise<void>> = []
    local.push((async () => {
      try {
        const res = await fetch('/hl/assets')
        const json = (await res.json()) as { assets?: Array<Record<string, unknown>> }
        for (const a of json.assets ?? []) {
          merged.push({
            id: String(a.id ?? ''), kind: String(a.kind ?? '其他'), name: String(a.name ?? ''),
            path: typeof a.path === 'string' ? a.path : undefined,
            origin: String(a.source ?? '资产库'), use_count: typeof a.use_count === 'number' ? a.use_count : 0,
            last_used_at: typeof a.last_used_at === 'string' ? a.last_used_at : undefined,
          })
        }
      } catch { /* 本地源失败忽略 */ }
    })())
    local.push((async () => {
      try {
        const res = await fetch('/api/content-tools/video-assets/characters')
        const json = (await res.json()) as { data?: { items?: Array<Record<string, unknown>> } }
        for (const it of json.data?.items ?? []) {
          const name = String(it.name ?? '人物资产')
          const videoUrl = typeof it.video_url === 'string' ? it.video_url : ''
          const audioUrl = typeof it.audio_url === 'string' && it.audio_url !== '' ? it.audio_url : null
          const refLines = [`- 人物资产：已选择（${name}）`, `  人物视频参考 URL：${videoUrl}`]
          if (audioUrl !== null) refLines.push(`  人物声音参考 URL：${audioUrl}`)
          merged.push({
            id: `set-char-${String(it.character_reference ?? name)}`,
            kind: '人物', name, url: videoUrl, refLines, origin: '设置资产',
            use_count: 0, last_used_at: undefined,
          })
        }
      } catch { /* 设置人物源失败忽略 */ }
    })())
    local.push((async () => {
      try {
        const res = await fetch('/api/content-tools/video-assets/scenes')
        const json = (await res.json()) as { data?: { items?: Array<Record<string, unknown>> } }
        for (const it of json.data?.items ?? []) {
          const name = String(it.name ?? '场景资产')
          const imageUrl = typeof it.image_url === 'string' ? it.image_url : ''
          merged.push({
            id: `set-scene-${String(it.scene_reference ?? name)}`,
            kind: '场景', name, url: imageUrl,
            refLines: [`- 场景：已选择（${name}）`, `  场景图片参考 URL：${imageUrl}`],
            origin: '设置资产', use_count: 0, last_used_at: undefined,
          })
        }
      } catch { /* 设置场景源失败忽略 */ }
    })())
    local.push((async () => {
      try {
        const res = await fetch('/hl/voices')
        const json = (await res.json()) as { data?: { items?: Array<Record<string, unknown>> }; items?: Array<Record<string, unknown>> }
        for (const it of json.data?.items ?? json.items ?? []) {
          const ref = String(it.voice_reference ?? it.id ?? '')
          if (ref === '') continue
          const name = String(it.title ?? it.name ?? ref)
          // 公网参考 URL 优先（生成侧 audio_urls 需要 http(s)，云端可达）
          const publicUrl = typeof it.url === 'string' && it.url !== '' ? it.url : ''
          merged.push({
            id: `set-voice-${ref}`, kind: '声音', name,
            url: publicUrl !== '' ? publicUrl : ref,
            refLines: publicUrl !== ''
              ? [`- 音色：用户资产声音「${name}」，声音参考 URL：${publicUrl}（显式指定，非自动附加）`]
              : [`- 音色：用户资产声音「${name}」（${ref}），生成时经 video_assets 查询参考 URL`],
            origin: '设置·声音克隆', use_count: 0, last_used_at: undefined,
          })
        }
      } catch { /* 声音源失败忽略 */ }
    })())
    await Promise.all(local)
    return merged
  }

  const openVoicePicker = async (): Promise<void> => {
    setPicker({ slotId: 'voice', kind: '声音' })
    setAssetList(await fetchMergedAssets())
  }

  const pickAsset = (a: AssetEntry): void => {
    if (picker === null) return
    dirtyRef.current = true
    if (picker.slotId === 'voice') {
      setVoiceAsset(a)
      setVoice('asset')
    } else {
      setSlots(prev => ({
        ...prev,
        [picker.slotId]: [{
          name: a.name,
          ...(a.path !== undefined ? { path: a.path } : {}),
          ...(a.refLines !== undefined ? { refLines: a.refLines } : {}),
        }],
      }))
    }
    void fetch('/hl/assets', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ use_id: a.id }),
    }).catch(() => undefined)
    setPicker(null)
  }

  const setFiles = async (slotId: string, kind: 'video' | 'image', fileList: FileList | null, inputEl?: HTMLInputElement): Promise<void> => {
    if (fileList === null || fileList.length === 0) return
    setBusy(true)
    setError('')
    try {
      // V27 修复：先快照 FileList 再立即清空 input value——否则删除素材后
      // 重新选择同一文件时 value 未变、onChange 不触发（浏览器经典陷阱），
      // 表现为「删除后传不了了」。
      const files = Array.from(fileList)
      if (inputEl !== undefined) inputEl.value = ''
      const incoming: SlotEntry[] = []
      for (const file of files) {
        const path = await uploadAsset(kind, file)
        incoming.push({ name: file.name, path })
        void registerAsset(SLOT_KIND[slotId] ?? '其他', file.name, path)
      }
      dirtyRef.current = true
      setSlots((prev) => {
        // 追加语义：图片槽多次上传累加（不超过 max）；原视频槽 max=1 即替换。
        const spec = VIDEO_REPLICATION_SCHEMA.slots.find(s => s.id === slotId)
        const merged = [...(prev[slotId] ?? []), ...incoming]
        return { ...prev, [slotId]: spec?.max === undefined ? merged : merged.slice(0, spec.max) }
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传失败')
    } finally {
      setBusy(false)
    }
  }

  const removeSlotEntry = (slotId: string, index: number): void => {
    dirtyRef.current = true
    setSlots(prev => ({ ...prev, [slotId]: (prev[slotId] ?? []).filter((_, n) => n !== index) }))
  }

  const sourceVideo = slots['source-video']?.[0]
  const canGenerate = sourceVideo !== undefined && !busy

  const findField = (id: string): (typeof VIDEO_REPLICATION_SCHEMA.fields)[number] => {
    const f = VIDEO_REPLICATION_SCHEMA.fields.find(x => x.id === id)
    if (f === undefined) throw new Error(`console schema missing field: ${id}`)
    return f
  }

  const generate = (): void => {
    if (sourceVideo === undefined) {
      setError('请先在 ① 复刻基准里上传原视频')
      return
    }
    const markers: string[] = []
    if (sourceVideo !== undefined && sourceVideo.path !== undefined) {
      markers.push(`[用户上传了一个视频，本地路径：${sourceVideo.path}]`)
    }
    for (const [slotId, entries] of Object.entries(slots)) {
      if (slotId === 'source-video') continue
      for (const e of entries ?? []) {
        if (e.refLines !== undefined && e.refLines.length > 0) markers.push(...e.refLines)
        else if (e.path !== undefined) markers.push(`[用户上传了一张图片，本地路径：${e.path}]`)
      }
    }
    const requirementLines = VIDEO_REPLICATION_SCHEMA.fields.flatMap((f) => {
      const value = (fields[f.id] ?? '').trim()
      return value === '' ? [] : [`- ${f.label}：${value}`]
    })
    const voiceLine = voice === 'auto'
      ? '- 语音：智能识别（跟随原片）——以阶段1/2 对原片的真实分析为准：原片有人声 → 按原片形态生成人声（唱则唱、说则说，不得改成口播）；原片无人声（仅背景音/环境音）→ 不生成任何人声。判定依据须在方案确认里说明，禁止猜测。'
      : voice === 'silent'
        ? '- 语音：静音（绝对不生成任何语音、口播或音效）'
        : voice === 'original'
          ? '- 语音：原片声音（2026-09-22 用户拍板模式）——原片音轨整体作为成片音轨与主时间轴：旁白/BGM/环境音全部来自原片，禁止任何 TTS、重配音或旁白重排；分镜切点必须落在原片语音停顿处（silencedetect 实测边界）；每段生成时长 ≥ 对应原片段时长，生成后逐段裁切到原段精确时长（ffprobe 实测误差 ≤1 帧）再拼接，语音/口型/节奏与原片逐帧对齐；字幕直接用阶段2 原片 SRT（原片真实时间码），禁止按生成节拍重算；改款改动了口播文案时必须 ask_user：①保留原声原词（如实提示措辞与新画面矛盾）或 ②仅改动句 TTS 重配（TTS 优先用原片声线克隆，见 persona c4；如实说明残余差异），禁止默认替用户决定。'
          : voice === 'origclone'
            ? '- 语音：原片声音复刻（2026-09-22 用户拍板模式，用于按原片结构重写文案）——用原片旁白的声线念全部（重写后）文案：①阶段2 用 ffmpeg silencedetect 取原片最长连续旁白段（≥10s 最佳）去噪裁纯人声做样本；②talking_head_production {action:"create_voice", audio_source:<样本>} 提交克隆（免费），克隆训练与其它工作并行、TTS 前 voice_clone_status 轮询到 ready；③节奏=原句时间窗网格：每句 TTS 后用 atempo 精确适配原句时长窗（0.8-1.3 倍以内，超限如实告知），按原句起始时间放置、保留原片句间停顿——全片韵律与原片一致；④逐句响度对齐原句实测 mean_volume；⑤样本 <10s 或 BGM 压制严重时事先告知克隆相似度可能受限；克隆失败/超时回退通用 TTS 并如实说明。字幕与文案以用户重写稿为准。'
            : voice === 'asset' && voiceAsset !== null
              ? `- 语音：有声（忠实原片表演形态）· 音色使用用户资产声音「${voiceAsset.name}」（${voiceAsset.path}），显式指定，非自动附加`
              : '- 语音：有声（忠实原片表演形态：原片是演唱就演唱、是口播就口播，不得改成口播）'
    const subtitleLine = subtitle === 'auto'
      ? '- 字幕：智能识别（跟随原片）——以真实抽帧网格图判断原片画面是否带烧录字幕：有 → 同样烧录字幕；无 → 画面不得出现任何字幕文字。'
      : subtitle === 'burn'
        ? '- 字幕：烧录字幕（口播文案以字幕形式烧进画面）'
        : '- 字幕：无字幕（画面中不得出现任何字幕文字）'
    const text = [
      '【视频复刻任务】请按视频复刻工作流执行，以下参数为用户在创作控制台的指定：',
      `- 模型：${model}`,
      `- 拆解抽帧密度：每 ${frameInterval} 秒一帧（分镜网格图用；35s 片子默认约 35 帧）`,
      `- 清晰度：${resolution}` ,
      durationMode === 'same'
        ? '- 时长：同原视频时长（以实测原片时长为准，不要为凑数拉长节奏）'
        : `- 时长：${seconds} 秒（原片不足时按分镜节奏自然展开，不要硬凑）`,
      `- 画幅：${ratio}`,
      `- 生成数量：${count} 条（全部交付并编号，供用户挑选）`,
      voiceLine,
      subtitleLine,
      repMode === 'pixel'
        ? '- 复刻方式：像素复刻——先用 ffmpeg 按分镜切点把原片分段（落盘工作区），逐段调 heightlab_video_generate 时必须传 video_paths=[该段原片分段]（视频参考生视频），prompt 只描述「保持该段原片画面构图节奏 + 替换控制台指定元素」，上一段末帧作为下一段 image_paths 首图压跳变'
        : '- 复刻方式：分镜驱动（原版）——按分镜方案逐段生成新画面，携带产品/人物/场景参考图（image_paths），以分镜提示词驱动，不要求也不得伪造原片分段视频参考',
      execution === 'step'
        ? '- 执行方式：逐步确认——完成拆解与分镜方案后必须停下，等用户明确确认（如回复「确认/继续」）后才可进入生成；用户未确认前严禁生成任何镜头'
        : '- 执行方式：一次生成——无需中途确认，但每个阶段完成时必须调用 workflow_stage 输出进度',
      ...requirementLines,
      ...markers,
    ].join('\n')
    setProgress(null)
    /* O548：经典控制台派发复刻任务 → 该会话是模板会话（聊天区技术封装）。 */
    markTemplateSessionAndPersist(sessionId, '视频复刻')
    window.dispatchEvent(new CustomEvent('hl:send-template', { detail: { text } }))
  }

  // 资产库弹窗（2026-09-19 用户拍板）：点「资产库」弹框，选中即入并自动
  // 关闭；点遮罩/右上角 × 也可关闭。条目 = 缩略图卡片（不再文字列表）。
  const assetCard = (a: AssetEntry): ReactNode => (
    <button key={a.id} type="button" className={css.modalCell} onClick={() => pickAsset(a)}>
      {a.kind === '声音'
        ? <span className={css.modalVoiceTile}>♪</span>
        : a.path !== undefined
          ? <img className={css.modalCellImg} src={mediaUrl(a.path)} alt={a.name} />
          : a.url !== undefined && a.url !== ''
            ? <img className={css.modalCellImg} src={a.url} alt={a.name} />
            : <span className={css.modalVoiceTile}>？</span>}
      <span className={css.modalCellName}>{a.name}</span>
      <span className={css.modalCellMeta}>{a.kind} · {a.origin ?? '资产库'}{typeof a.use_count === 'number' && a.use_count > 1 ? ` · 用过 ${a.use_count} 次` : ''}</span>
    </button>
  )

  const renderAssetModal = (): ReactNode => {
    if (picker === null) return null
    const items = picker.slotId === 'voice' ? assetList.filter(a => a.kind === '声音') : assetList
    /* ⭐O550 F2：资产选择弹窗改用设计系统 Modal（与设置/技能/模板预览同一套遮罩与卡片样式）。 */
    return (
      <Modal
        open
        onClose={() => setPicker(null)}
        title={`选择${picker.kind}素材`}
        closeLabel="关闭"
        className={css.assetModalModal ?? ''}
        footer={<Button variant="outline" onClick={() => setPicker(null)}>关闭</Button>}
      >
        <div className={css.modalGrid}>
          {items.length === 0
            ? <div className={css.modalEmpty}>暂无{picker.kind}素材（上传过的素材会自动归档到这里；设置里的人物/场景/声音也会出现在此）</div>
            : items.map(assetCard)}
        </div>
      </Modal>
    )
  }

  // ① 复刻基准：虚线大上传框（点击/拖入）；已有文件 = 缩略图 + 悬浮右上角叉号。
  const renderSourceUpload = (): ReactNode => {
    const entries = slots['source-video'] ?? []
    const entry = entries[0]
    return (
      <div className={css.slot}>
        <div className={css.slotLabel}>
          原视频
          <span className={css.badge}>必选</span>
          <span className={css.slotSpacer} />
          {entry === undefined ? (
            <button type="button" className={css.libLink} onClick={() => void openPicker('source-video', '视频')}>从资产库选择</button>
          ) : null}
        </div>
        {entry === undefined ? (
          <label
            className={css.uploadBox}
            htmlFor="console-file-source-video"
            onDragOver={e => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              void setFiles('source-video', 'video', e.dataTransfer.files)
            }}>
            <span className={css.uploadPlus}>+</span>
            <span className={css.uploadText}>点击或拖入要复刻的原视频</span>
            <span className={css.uploadHint}>MP4 / MOV 等常见格式；抽帧与分镜的唯一依据</span>
          </label>
        ) : (
          <div className={css.thumbBox}>
            {entry.path !== undefined ? (
              <video className={css.thumbVideo} src={`${mediaUrl(entry.path)}#t=0.001`} muted preload="metadata" playsInline />
            ) : null}
            <button type="button" className={css.thumbDelete} title="移除"
              onClick={() => removeSlotEntry('source-video', 0)}>×</button>
            <span className={css.thumbName}>{entry.name}</span>
          </div>
        )}
        <input id="console-file-source-video" className={css.fileInput} type="file" accept="video/*"
          onChange={e => void setFiles('source-video', 'video', e.target.files, e.currentTarget)} />
      </div>
    )
  }

  // ② 修改元素：图片槽 = 缩略图网格 + 未满加号块 + 悬浮叉号删除 + 计数。
  const renderImageSlot = (slotId: string): ReactNode => {
    const spec = VIDEO_REPLICATION_SCHEMA.slots.find(s => s.id === slotId)
    if (spec === undefined) return null
    const entries = slots[slotId] ?? []
    const max = spec.max ?? 9
    const inputId = `console-file-${slotId}`
    return (
      <div className={css.slot}>
        <div className={css.slotLabel}>
          {spec.label}
          <span className={css.counter}>{entries.length}/{max}</span>
          <span className={css.slotSpacer} />
          <button type="button" className={css.libLink} onClick={() => void openPicker(slotId, SLOT_KIND[slotId] ?? '其他')}>资产库</button>
        </div>
        <div className={css.slotCaption}>{spec.caption}</div>
        <div className={css.imgGrid}>
          {entries.map((e, i) => (
            <div key={`${e.name}-${i}`} className={css.imgCell}>
              {e.path !== undefined
                ? <img className={css.imgCellImg} src={mediaUrl(e.path)} alt={e.name} />
                : <span className={css.imgNameFallback}>{e.name}</span>}
              <button type="button" className={css.imgDelete} title="移除" onClick={() => removeSlotEntry(slotId, i)}>×</button>
            </div>
          ))}
          {entries.length < max ? (
            <label className={css.addTile} htmlFor={inputId} title={`添加${spec.label}（最多 ${max} 张）`}>
              <span className={css.addTilePlus}>+</span>
            </label>
          ) : null}
        </div>
        <input id={inputId} className={css.fileInput} type="file" multiple={max > 1 && spec.kind !== 'video'} accept={spec.kind === 'video' ? 'video/*' : 'image/*'}
          onChange={e => void setFiles(slotId, spec.kind, e.target.files, e.currentTarget)} />
      </div>
    )
  }

  const renderField = (f: (typeof VIDEO_REPLICATION_SCHEMA.fields)[number]): ReactNode => (
    <label key={f.id} className={f.id === 'product' || f.id === 'notes' ? `${css.field} ${css.fieldWide}` : css.field}>
      <span>{f.label}</span>
      {f.kind === 'select' ? (
        <WizSelect
          value={fields[f.id] ?? ''}
          options={(f.options ?? []).map(o => ({ value: o.value, label: o.label }))}
          onChange={next => setFields(prev => ({ ...prev, [f.id]: next }))}
        />
      ) : (
        <input type="text" value={fields[f.id] ?? ''} placeholder={f.placeholder}
          onChange={e => setFields(prev => ({ ...prev, [f.id]: e.target.value }))} />
      )}
    </label>
  )

  const currentStageIndex = progress === null ? -1 : STAGES.indexOf(progress.stage as never)
  const stageState = (idx: number): string | undefined => {
    if (progress === null || currentStageIndex < 0) return css.stageTodo
    if (idx < currentStageIndex) return css.stageDone
    if (idx > currentStageIndex) return css.stageTodo
    return progress.status === 'done' ? css.stageDone : `${css.stageActive}`
  }
  const perSecond = videoCreditsPerSecond?.[resolution] ?? FALLBACK_VIDEO_CREDITS_PER_SECOND[resolution] ?? 606
  const creditsText = durationMode === 'same'
    ? `预估积分：≈ 原片时长 × ${count} 条 × ${perSecond}/秒（${resolution} · 按当前档单价估算）`
    : `预估积分：≈ ${seconds * count * perSecond}（${seconds}s × ${count} 条 × ${perSecond}/秒 · 按当前档单价估算）`

  const labelOf = (arr: ReadonlyArray<{ value: string; label: string }>, value: string): string =>
    arr.find(o => o.value === value)?.label ?? value
  const voiceSummary = voice === 'auto'
    ? '声音跟随原片'
    : voice === 'silent'
      ? '静音'
      : voice === 'original'
        ? '原片声音'
        : voice === 'origclone'
          ? '原片声音复刻'
          : voice === 'asset'
            ? `音色:${voiceAsset?.name ?? '待选'}`
            : '有声'
  const subtitleSummary = subtitle === 'auto' ? '字幕跟随原片' : subtitle === 'burn' ? '烧录字幕' : '无字幕'
  const paramSummary = [
    labelOf(VIDEO_REPLICATION_SCHEMA.models, model),
    labelOf(VIDEO_REPLICATION_SCHEMA.ratios, ratio),
    labelOf(VIDEO_REPLICATION_SCHEMA.resolutions, resolution),
    durationMode === 'same' ? '同原片时长' : `${seconds}秒`,
    voiceSummary,
    subtitleSummary,
  ].join(' · ')

  /* O165（2026-11-29 用户拍板拆分）：资产面板没有模板概念——它们是
   * 「上传→保存→列表」的单一动作，不走模板网格。
   * 两个独立 moduleId 各渲染自己的面板，互不干扰：
   *   'voice-clone' → 声音克隆面板
   *   'face-clone'  → 形象定制面板
   * 单独短路在模板分支之前，避免落到「模板整理中」的空态。
   * 面板本体在 ui-conversation 里（那里有 fetch 约定），通过全局注册点取用。 */
  /* O176f：增加 'character-clone'（人物：上传一段说话视频，形象+声音一次取到）。 */
  if (moduleConsole !== null && (moduleConsole.moduleId === 'voice-clone' || moduleConsole.moduleId === 'face-clone' || moduleConsole.moduleId === 'character-clone')) {
    const panels = (globalThis as { __hlAssetPanels?: Record<string, () => JSX.Element> }).__hlAssetPanels
    const AssetPanel = panels?.[moduleConsole.moduleId]
    return (
      <div className={css.console}>
        {/* ⭐O310（2026-12-07 用户令二轮）：面板标题整行删掉——tab 本身就有名字
         * 「声音克隆」，面板里再放一个「声音克隆」标题是重复（O169「一级页标题
         * 移除」同族：面板内容贴顶，tab 行即标题行）。desc 也已在更能力页卡片
         * 展示过。规范依据：一级页设计规范 §二.1「贴顶无分割线」。 */}
        {AssetPanel !== undefined
          ? <AssetPanel />
          : <div className={css.headHint}>面板正在加载，请稍后重试。</div>}
      </div>
    )
  }

  /* 0.5.7 模块创作台：先选模板（用户拍板「一个功能驾驭多个模板」），选中后
   * 进下方 V40 模板专属工作台；「返回模板集」由模板面板头部的返回钮承担。 */
  if (moduleConsole !== null && templateSchema === null) {
    return (
      <div className={css.console}>
        <div className={css.head}>
          <div className={css.schemaTitle}>{moduleConsole.icon} {moduleConsole.name} · 选择模板</div>
          <div className={css.headHint}>{moduleConsole.desc}——一个功能可驾驭多个模板，点击卡片进入对应创作工作台。</div>
        </div>
        {moduleConsole.templates.length === 0
          ? <div className={css.headHint}>该模块的模板集整理中，可先使用「爆款复刻」。</div>
          : (
            <div className={css.moduleGrid}>
              {moduleConsole.templates.map(t => (
                <button key={t.id} type="button" className={css.moduleCard} title={t.tagline}
                  onClick={() => {
                    /* O44 交互重构（用户拍板「点模板才变聊天框」）：点模板 =
                     * 开创作会话（hl:start-module 带 template 直达模板工作台）
                     * + 关创作中心。moduleConsole 为浏览态当前分类（模板集=
                     * 返回钮的全量网格来源）。 */
                    window.dispatchEvent(new CustomEvent('hl:start-module', {
                      detail: {
                        moduleId: moduleConsole?.moduleId ?? '',
                        name: moduleConsole?.name ?? '',
                        desc: moduleConsole?.desc ?? '',
                        icon: '',
                        templates: moduleConsole?.templates ?? [],
                        template: { id: t.id, name: t.name, skill: t.skill },
                      },
                    }))
                    window.dispatchEvent(new CustomEvent('hl:close-hub'))
                  }}
                >
                  <img
                    className={css.moduleCardCover}
                    src={t.cover}
                    alt=""
                    draggable={false}
                    onError={(e) => {
                      if (t.coverFallback !== undefined && e.currentTarget.src !== t.coverFallback) e.currentTarget.src = t.coverFallback
                    }}
                  />
                  <span className={css.moduleCardName}>{t.name}</span>
                  <span className={css.moduleCardTag}>{t.tagline}</span>
                </button>
              ))}
            </div>
          )}
      </div>
    )
  }

  // V40：模板工作台——按 skill schema 渲染的模板专属面板（替代复刻控制台）。
  /* ⭐⭐⭐O295（2026-12-05 用户拍板「全部模板都要傻瓜式下一步下一步」）：
   * 模板工作台升级为**分步向导**——schema 的每个 section 天然就是一步
   * （一页一件事），末尾加「确认开做」屏；派发链路与旧整页表单**逐字同源**
   * （同一份 taskText + hl:send-template，零新链路）。
   * ⭐O298：整页表单档已下线（用户令），只留标准/高级。
   *
   * 遵守 template-agent skill 的既有原则：
   *   · 原则 2 显式选项：select 逐项列出，必填未填禁下一步；
   *   · 原则 7 进度≠光标：圆点只能回看已到达步（reached=tplMaxStep）；
   *   · 原则 15 写文件≠启动：开做按钮仍走 hl:send-template 触发回合；
   *   · 原则 16：JSX 内不写裸注释（长注释全在本块外）。
   * ⛔ 上传槽位/字段渲染与旧表单共用同一个 renderTplField——两套 UI 一份实现，
   *    防「向导能传图、整页表单不能」这类分叉。 */
  if (templateSchema !== null) {
    const taskText = [
      `【模板创作任务】模板：${templateName || templateSchema.title}（skill: ${templateSchema.skill}）`,
      ...templateSchema.sections.flatMap(sec => sec.fields.flatMap((f) => {
        // V41：素材字段读真实槽位条目（本地路径标记，agent 侧可直接取用）。
        if (f.type === 'images' || f.type === 'video') {
          const entries = slots[`tpl-${f.id}`] ?? []
          if (entries.length === 0) return []
          return entries.map(e => `- ${f.label}：${e.path !== undefined ? e.path : `（未就绪：${e.name}）`}`)
        }
        const v = (templateValues[f.id] ?? '').trim()
        return v === '' ? [] : [`- ${f.label}：${v}`]
      })),
      `- 官方 skill：执行前先调用 skill 工具按名加载 \`${templateSchema.skill}\`（只按 skill 名路由，由运行时解析真实路径；返回的 resourceBase 目录即该 skill 目录，references/ 一并可读；读不到就如实说明，不要凭猜测执行）；本任务参数与其冲突时以 skill 为准。`,
    ].join('\n')

    /* ⭐⭐⭐O299b（2026-12-05 用户令「完全按照爆款复刻的规范来……坚决杜绝自己猜」）：
     * 本块**严格按 docs/70-PLANS/2026-12-05-模板向导UI规范.md** 实现——
     * 全部复用复刻的 wiz* 类与 <WizardShell>，禁止任何自造样式。
     *
     * 每屏结构（规范 §1）：WizardShell 顶栏(‹ › + 第N步 + 圆点条) →
     * wizTitle(22px/700) → wizSub(13px 一句提示) → 字段块 → wizActions 居中胶囊。
     *
     * ⛔ O299 教训：曾自造 twz* 极简族（无进度条/无提示/右对齐小按钮），
     *    被用户判定「都挤一块儿，又丑，而且就是不对」。已整族删除。
     * ⛔ 不许砍掉提示行（「也不能一句提示都没有，不然用户不知道填什么」）。 */
    const sections = templateSchema.sections
    /* O627（1223 用户实测「模板任务全文直出用户气泡暴露 skill 名」）：通用模板工作台
     * 改走专属向导同款「隐藏注入」通道——长任务文本 POST /hl/wizard-task 落文件，
     * 由 dispatch 在 pre-step 注入模型上下文（不是用户可见消息）；用户气泡只留一句人话。
     * 必须先 await 落盘再发消息：否则 pre-step 读不到任务文件 → 任务丢失。 */
    const dispatchTask = async (): Promise<void> => {
      const label = templateName || templateSchema.title
      /* O548：通用模板工作台派发 → 该会话是模板会话。 */
      markTemplateSessionAndPersist(sessionId, label)
      try {
        await fetch('/hl/wizard-task', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ session: sessionId, label, prompt: taskText }),
        })
      } catch { /* 宿主不在线时仍发消息（模型看不到任务） */ }
      window.dispatchEvent(new CustomEvent('hl:send-template', { detail: { text: `请按「${label}」继续（任务参数已由右侧创作控制台下发）。` } }))
    }

    /** 字段提示（规范 §7）：hint → placeholder → 类型默认，保证每屏都有提示。 */
    const hintOf = (f: TemplateField): string => {
      if (f.hint !== undefined && f.hint !== '') return f.hint
      if (f.type === 'images') return '支持 JPG / PNG，白底或实拍最佳'
      if (f.type === 'video') return '支持 MP4 / MOV / WebM'
      if (f.type === 'select') return '选一个即可，默认已帮你选好'
      if (f.type === 'number') return '填数字即可'
      return f.placeholder ?? '按你的想法填写即可'
    }

    /** 素材控件：wizDrop 虚线上传大卡（与复刻 DropZone 同款，规范 §5）。 */
    const renderTplUpload = (f: TemplateField): ReactNode => {
      const slotId = `tpl-${f.id}`
      const max = f.type === 'video' ? 1 : 9
      const entries = slots[slotId] ?? []
      return (
        <TemplateDropZone
          label={f.type === 'video' ? '点击选择视频文件' : '点击选择图片'}
          hint={`${hintOf(f)}（最多 ${String(max)} 张）`}
          accept={f.type === 'video' ? 'video/*' : 'image/*'}
          multiple={max > 1}
          entries={entries.map(e => ({ name: e.name, path: e.path }))}
          mediaUrl={mediaUrl}
          onFiles={(files, input) => { void setFiles(slotId, f.type === 'video' ? 'video' : 'image', files, input) }}
          onRemove={(i) => { removeSlotEntry(slotId, i) }}
        />
      )
    }

    /* 控件与外壳分离：renderTplControl=纯控件（标题已在用，无需再 label）；
     * renderTplField=块 + wizFieldLabel + 控件（高级模式多字段用）。 */
    const renderTplControl = (f: TemplateField): ReactNode => {
      const value = templateValues[f.id] ?? ''
      if (f.type === 'images' || f.type === 'video') return renderTplUpload(f)
      if (f.type === 'select') {
        return (
          <WizSelect
            value={value}
            options={f.options ?? []}
            onChange={next => setTemplateValues(v => ({ ...v, [f.id]: next }))}
          />
        )
      }
      if (f.type === 'textarea') {
        return (
          <textarea className={css.wizLinkInput} style={{ height: 'auto', minHeight: 96, padding: '12px', lineHeight: '22px', resize: 'vertical' }} rows={3}
            placeholder={f.placeholder ?? ''} value={value}
            onChange={e => setTemplateValues(v => ({ ...v, [f.id]: e.target.value }))} />
        )
      }
      return (
        <input className={css.wizLinkInput} type={f.type === 'number' ? 'number' : 'text'}
          placeholder={f.placeholder ?? ''} value={value}
          onChange={e => setTemplateValues(v => ({ ...v, [f.id]: e.target.value }))} />
      )
    }
    const renderTplField = (f: TemplateField): ReactNode => (
      <div key={f.id} className={css.wizFieldBlock}>
        <span className={css.wizFieldLabel}>{f.label}</span>
        {renderTplControl(f)}
      </div>
    )

    /* 必填闸：当前节的 required 字段必须已填（素材=槽位非空；select 有默认即算填）。 */
    const sectionFilled = (idx: number): boolean => {
      const sec = sections[idx]
      if (sec === undefined) return true
      return sec.fields.every((f) => {
        if (f.required !== true) return true
        if (f.type === 'images' || f.type === 'video') return (slots[`tpl-${f.id}`] ?? []).length > 0
        if (f.type === 'select') return true
        return (templateValues[f.id] ?? '').trim() !== ''
      })
    }
    const gotoStep = (idx: number): void => {
      const clamped = Math.max(0, Math.min(idx, confirmIdx))
      setTplStep(clamped)
      setTplMaxStep(prev => Math.max(prev, clamped))
    }
    /* 标准模式（O297 用户定稿「人是很笨的，内容多了就觉得乱」）：字段拍平为
     * 「一屏一个输入」序列；节名不再占用屏标题，改为 wizSub 提示的一部分。 */
    const flatFields = sections.flatMap((sec, si) =>
      sec.fields.map(f => ({ key: `fld-${String(si)}-${f.id}`, secTitle: sec.title, f })))
    /** 单字段必填判据（与 sectionFilled 同口径）。 */
    const fieldFilled = (f: { id: string; type: string; required?: boolean }): boolean => {
      if (f.required !== true) return true
      if (f.type === 'images' || f.type === 'video') return (slots[`tpl-${f.id}`] ?? []).length > 0
      if (f.type === 'select') return true
      return (templateValues[f.id] ?? '').trim() !== ''
    }

    /* 顶栏 = WizardShell 自带（‹ › + 第N步 + 圆点条），规范 §1/§3。
     * 这里只额外提供「返回模板集」入口（模块态才有）与模式切换（弱化文字按钮）。 */
    const headBlock = (
      <div className={css.wizTop}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          {moduleConsole !== null && (
            <button type="button" className={css.wizBackBtn}
              onClick={() => {
                setTemplateSchema(null)
                try { sessionStorage.removeItem('hl-template-console') } catch { /* 非致命 */ }
              }}
            >
              ← {moduleConsole.name}
            </button>
          )}
          <span className={css.wizStepLabel} style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {templateName || templateSchema.title}
          </span>
        </span>
        <button type="button" className={css.wizClassicBtn}
          onClick={() => { setTplView(v => (v === 'standard' ? 'advanced' : 'standard')); setTplStep(0); setTplMaxStep(0) }}>
          {tplView === 'standard' ? '高级模式' : '标准模式'}
        </button>
      </div>
    )

    const standard = tplView === 'standard'
    const stepKeys = standard
      ? [...flatFields.map(x => x.key), 'confirm']
      : [...sections.map((_, idx) => `sec-${String(idx)}`), 'confirm']
    const stepLabels: Record<string, string> = standard
      ? Object.fromEntries([...flatFields.map(x => [x.key, x.f.label]), ['confirm', '确认开做']])
      : Object.fromEntries([...sections.map((sec, idx) => [`sec-${String(idx)}`, sec.title]), ['confirm', '确认开做']])
    const confirmIdx = stepKeys.length - 1
    const current = Math.min(tplStep, confirmIdx)
    const onConfirm = current === confirmIdx
    const currentFilled = onConfirm
      ? true
      : standard
        ? (() => { const cur = flatFields[current]; return cur === undefined ? true : fieldFilled(cur.f) })()
        : sectionFilled(current)

    /* 确认屏（规范 §6 按钮 + wizSummary 汇总卡，无自造行样式）。 */
    const confirmScreen = (
      <div>
        <div className={css.wizTitle}>确认任务参数</div>
        <div className={css.wizSub}>没问题就开做；要改就点顶栏箭头回去。</div>
        <div className={css.wizSummary}>
          {sections.map((sec) => {
            const lines = sec.fields.flatMap((f) => {
              if (f.type === 'images' || f.type === 'video') {
                const n = (slots[`tpl-${f.id}`] ?? []).length
                return [`${f.label}：${n > 0 ? `已上传 ${String(n)} 个` : '未上传'}`]
              }
              const v = (templateValues[f.id] ?? '').trim()
              return v === '' ? [] : [`${f.label}：${v}`]
            })
            if (lines.length === 0) return null
            return (
              <div key={sec.title} style={{ marginBottom: 8 }}>
                <div style={{ color: '#8a9097', fontSize: 12 }}>{sec.title}</div>
                {lines.map((ln, k) => <div key={`${String(k)}-${ln.slice(0, 12)}`}>{ln}</div>)}
              </div>
            )
          })}
        </div>
        <div className={css.wizActions}>
          <button type="button" className={`${css.wizBtn} ${css.wizBtnGhost}`}
            onClick={() => { gotoStep(current - 1) }}>
            上一步
          </button>
          <button type="button" className={`${css.wizBtn} ${css.wizBtnPrimary}`} onClick={() => { void dispatchTask() }}>
            {templateSchema.actionLabel}
          </button>
        </div>
      </div>
    )

    /* 一屏正文（规范 §1 三段结构：标题 → 一句提示 → 字段 → 居中胶囊按钮）。 */
    const bodyOf = (title: string, hint: string, control: ReactNode): ReactNode => (
      <>
        <div className={css.wizTitle}>{title}</div>
        <div className={css.wizSub}>{hint}</div>
        {control}
        <div className={css.wizActions}>
          {current > 0 ? (
            <button type="button" className={`${css.wizBtn} ${css.wizBtnGhost}`}
              onClick={() => { gotoStep(current - 1) }}>
              上一步
            </button>
          ) : null}
          <button type="button"
            className={`${css.wizBtn} ${css.wizBtnPrimary} ${currentFilled ? '' : css.wizBtnDisabled}`}
            disabled={!currentFilled}
            onClick={() => { gotoStep(current + 1) }}>
            下一步
          </button>
        </div>
      </>
    )

    /* ⭐O299b 最终结构（规范 §1）：**两种模式共用同一个 WizardShell**——
     * 顶栏箭头/第N步/圆点条 + 自定义顶行（模板名 + 模式切换）。
     * 标准模式一屏一个字段；高级模式一屏一节。 */
    const shellTop = (children: ReactNode): ReactNode => (
      <WizardShell
        navSeq={stepKeys}
        navIdx={current}
        labels={stepLabels}
        stepLabel={`第 ${String(current + 1)} 步 · 共 ${String(stepKeys.length)} 步`}
        onLook={(key) => {
          const idx = stepKeys.indexOf(key)
          if (idx >= 0 && idx <= tplMaxStep) setTplStep(idx)
        }}
        reached={stepKeys.slice(0, tplMaxStep + 1)}
        classNames={{
          shell: css.wizShell, top: css.wizTop, navGroup: css.wizNavGroup,
          navArrow: css.wizNavArrow, navArrowOff: css.wizNavArrowOff,
          stepLabel: css.wizStepLabel, stepDots: css.wizStepDots,
          stepDot: css.wizStepDot, stepDotDone: css.wizStepDotDone, stepDotOn: css.wizStepDotOn,
        }}
      >
        {children}
      </WizardShell>
    )

    return (
      <div
        className={css.console}
        data-hl-tpl-wizard="1"
        data-hl-tpl-mode={tplView}
        onChangeCapture={() => { dirtyRef.current = true }}
        onClickCapture={() => { dirtyRef.current = true }}>
        {headBlock}
        {shellTop(onConfirm ? confirmScreen : standard ? (
          (() => {
            const cur = flatFields[current]
            if (cur === undefined) return null
            return bodyOf(cur.f.label, cur.secTitle !== '' ? `${cur.secTitle} · ${hintOf(cur.f)}` : hintOf(cur.f), renderTplControl(cur.f))
          })()
        ) : (
          (() => {
            const sec = sections[current]
            if (sec === undefined) return null
            const firstField = sec.fields[0]
            const secHint = firstField === undefined ? '按提示填写即可' : hintOf(firstField)
            return bodyOf(sec.title, secHint, (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {sec.fields.map(f => renderTplField(f))}
              </div>
            ))
          })()
        ))}
      </div>
    )
  }
  /* O172：复刻主路径优先渲染向导（模块/模板控制台分支已在上方 return，不受影响）。
   * ⭐O175ay：按 `agentId` 查表选向导——不再固定渲染 ReplicationWizard。
   * 表里没有该 agentId 时**回落到复刻向导**（保护老会话的 hl-agent-console 脏值），
   * 但会打一条 console.warn 便于排查「为什么打开的是复刻」。 */
  /* ⭐⭐⭐O175bx（1202 用户第二次实测：「点完成之后它变成了老版本的视频复刻
   * 创作控制台」，而且**打开海报会话也变成复刻经典表单**）：
   *
   * ## 两层叠加的锅
   * ① 上一轮 bug：海报「完成」误用 `onExit` → `enterWizard(false)` →
   *    把 **`hl-replication-wizard` 写成 '0'**（那是复刻的回滚开关）。
   *    这个污染是**持久的**——之后所有会话的 `wizardOn` 都变成 false。
   * ② `wizardOn === false` 的分支是**硬编码的复刻经典控制台**，
   *    完全不看 agentId → 海报会话也画成复刻表单。
   *
   * ## 修法（两处都要）
   * A. 「向导开关」只该对 **replication** 有意义。非复刻模板不看这个开关
   *    （海报没有「经典表单」这种东西，它的替代品是「没有面板」）。
   * B. `wizardOn === false` 且当前不是 replication → 不渲染复刻经典表单。
   *
   * ⛔ 不要只改 A：用户已经被写成 '0' 了，A 改完复刻那侧还是经典表单
   *    （那是复刻**正常**的回滚行为，不该擅自改回向导）；
   *    但**海报绝对不能被复刻的开关影响**。 */
  const wizardEnabledForCurrent = agentId === 'replication' ? wizardOn : true
  if (wizardEnabledForCurrent && moduleConsole === null && templateSchema === null) {
    /* O175bu：回到 O172 原设计——未知 agentId 一律回落**复刻**，
     * 绝不显示「没有创作任务」（那会破坏已验收的「点卡即出工作台」）。 */
    const PickedWizard = AGENT_WIZARDS[agentId] ?? AGENT_WIZARDS.replication
    if (PickedWizard === undefined) return null
    if (AGENT_WIZARDS[agentId] === undefined && agentId !== 'replication') {
      console.warn(`[ConsoleBody] 未知 agentId「${agentId}」→ 回落复刻向导`)
    }
    return (
      <PickedWizard
        key={`${agentId}-${sessionId}-${freshEntry ? 'f' : 'r'}-${String(freshNonce)}`}
        sessionId={sessionId}
        onExit={() => enterWizard(false)}
        onClose={closeConsole}
        todos={wizTodos}
        freshEntry={freshEntry}
      />
    )
  }
  /* ⭐O175bx B：走到这里 = 复刻经典表单分支（wizardOn=false 且无模块/模板态）。
   * 但**非复刻 agent 绝不能落到这里**——那会把海报会话画成复刻表单
   * （用户实测「打开海报会话变成老版本视频复刻」）。
   * 非复刻 agent 且向导关闭时，正确行为是**不渲染控制台内容**（让右栏空着/收起）。 */
  if (agentId !== 'replication' && moduleConsole === null && templateSchema === null) {
    return null
  }
  return (
    <div
      className={css.console}
      onChangeCapture={() => { dirtyRef.current = true }}
      onClickCapture={() => { dirtyRef.current = true }}>
      <div className={css.head}>
        <div className={css.schemaTitle}>视频复刻 · 创作控制台</div>
        <div className={css.headHint}>素材和参数都在这里填，点「生成视频」后任务进入左侧对话执行。</div>
        {/* O172：经典表单一键切回向导模式（与 ReplicationWizard 的「经典控制台」互为回滚开关）。 */}
        <button type="button" className={css.moduleBack} onClick={() => enterWizard(true)}>→ 向导模式</button>
      </div>

      {progress !== null ? (
        <div className={css.progress}>
          <div className={css.progressStages}>
            {STAGES.map((s, idx) => (
              <div key={s} className={`${css.stage} ${stageState(idx)}`}>
                <span className={css.stageDot}>{idx < currentStageIndex || (idx === currentStageIndex && progress.status === 'done') ? '✓' : idx + 1}</span>
                <span className={css.stageName}>{s}</span>
              </div>
            ))}
          </div>
          {progress.detail !== '' ? <div className={css.progressDetail}>{progress.detail}</div> : null}
        </div>
      ) : null}

      <div className={css.sectionTitle}>① 复刻基准</div>
      <div className={css.modeRow}>
        <button type="button" className={repMode === 'storyboard' ? `${css.modeBtn} ${css.modeBtnActive}` : css.modeBtn}
          onClick={() => setRepMode('storyboard')}>
          <span className={css.modeName}>分镜驱动</span>
          <span className={css.modeDesc}>官方原版 · 按分镜重新演绎</span>
        </button>
        <button type="button" className={repMode === 'pixel' ? `${css.modeBtn} ${css.modeBtnActive}` : css.modeBtn}
          onClick={() => setRepMode('pixel')}>
          <span className={css.modeName}>像素复刻</span>
          <span className={css.modeDesc}>逐段贴原片 · 更像原片</span>
        </button>
      </div>
      {renderSourceUpload()}

      <div className={css.sectionTitle}>
        ② 修改元素
        <span className={css.sectionHint}>不想改的就留空 = 保持原片；图 + 文字一起给最准</span>
      </div>
      <div className={css.pairRow}>
        {renderImageSlot('product-images')}
        {renderField(findField('product'))}
      </div>
      <div className={css.pairRow}>
        {renderImageSlot('character-images')}
        {renderField(findField('character'))}
      </div>
      <div className={css.pairRow}>
        {renderImageSlot('background-images')}
        {renderField(findField('scene'))}
      </div>
      <div className={css.grid2}>
        {renderField(findField('copy-mode'))}
        {renderField(findField('style'))}
      </div>
      {/* 声音（2026-09-23 用户拍板）：与文案同为复刻核心要素，从折叠的
          生成参数区上移到文案下方常驻展示，不再折叠。 */}
      <label className={`${css.field} ${css.fieldWide}`}>
        <span>声音</span>
        <select value={voice} onChange={(e) => {
          const v = e.target.value as VoiceChoice
          setVoice(v)
          if (v === 'asset') void openVoicePicker()
        }}>
          <option value="auto">智能识别（跟随原片：有人声则有声，无人声则静音）</option>
          <option value="original">原片声音（直接用原片音轨：旁白/BGM/节奏与原片完全一致，推荐复刻自己的视频）</option>
          <option value="origclone">原片声音复刻（按原片旁白声线生成全部文案，节奏按原片对齐；适合按原片结构重写）</option>
          <option value="vo">有声（忠实原片形态：唱则唱、说则说）</option>
          <option value="asset">我的资产声音</option>
          <option value="silent">静音（无任何人声）</option>
        </select>
      </label>
      {renderField(findField('notes'))}

      <details className={css.paramsDetails}>
        <summary className={css.paramsSummary}>
          <span className={css.paramsTitle}>③ 生成参数</span>
          <span className={css.paramsMeta}>{paramSummary}</span>
          <span className={css.paramsChevron}>▾</span>
        </summary>
        <div className={css.paramsBody}>
          <div className={css.grid2}>
            <label className={css.field}>
              <span>模型</span>
              <select value={model} onChange={e => setModel(e.target.value)}>
                {VIDEO_REPLICATION_SCHEMA.models.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
            <label className={css.field}>
              <span>画面比例</span>
              <select value={ratio} onChange={e => setRatio(e.target.value)}>
                {VIDEO_REPLICATION_SCHEMA.ratios.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
            <label className={css.field}>
              <span>分辨率</span>
              <select value={resolution} onChange={e => setResolution(e.target.value)}>
                {VIDEO_REPLICATION_SCHEMA.resolutions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
            <label className={css.field}>
              <span>拆解抽帧密度</span>
              <select value={frameInterval} onChange={e => setFrameInterval(e.target.value as '0.5' | '1' | '2')}>
                <option value="1">每秒 1 帧（标准，推荐）</option>
                <option value="0.5">每 0.5 秒 1 帧（精细，图更大）</option>
                <option value="2">每 2 秒 1 帧（快速，图更小）</option>
              </select>
            </label>
            <label className={css.field}>
              <span>生成数量</span>
              <select value={count} onChange={e => setCount(Number(e.target.value))}>
                {[1, 2, 3, 4].map(n => <option key={n} value={n}>{n} 条{n > 1 ? '（按倍数计费）' : ''}</option>)}
              </select>
            </label>
            <label className={css.field}>
              <span>时长</span>
              <select value={durationMode} onChange={e => setDurationMode(e.target.value === 'custom' ? 'custom' : 'same')}>
                <option value="same">同原视频时长（推荐）</option>
                <option value="custom">自定义秒数</option>
              </select>
            </label>
            {durationMode === 'custom' ? (
              <label className={css.field}>
                <span>成片秒数：{seconds} 秒</span>
                <input type="range" min={VIDEO_REPLICATION_SCHEMA.seconds.min} max={VIDEO_REPLICATION_SCHEMA.seconds.max}
                  step={VIDEO_REPLICATION_SCHEMA.seconds.step} value={seconds}
                  onChange={e => setSeconds(Number(e.target.value))} />
              </label>
            ) : null}
            <label className={css.field}>
              <span>字幕</span>
              <select value={subtitle} onChange={e => setSubtitle(e.target.value as SubtitleChoice)}>
                <option value="auto">智能识别（跟随原片：原片有字幕则烧录，无则不加）</option>
                <option value="burn">烧录字幕</option>
                <option value="none">无字幕</option>
              </select>
            </label>
            <label className={`${css.field} ${css.fieldWide}`}>
              <span>执行方式</span>
              <select value={execution} onChange={e => setExecution(e.target.value === 'once' ? 'once' : 'step')}>
                <option value="step">逐步确认（推荐）：先出拆解方案，你确认后再生成</option>
                <option value="once">一次生成：拆解后直接生成成片</option>
              </select>
            </label>
          </div>
          {voice === 'asset' ? (
            <>
              <label className={css.field}>
                <span>音色来源</span>
                <button type="button" className={css.slotButton} onClick={() => void openVoicePicker()}>
                  {voiceAsset !== null ? `${voiceAsset.name}（点击更换）` : '从资产库选择声音'}
                </button>
              </label>
              {voiceAsset !== null ? (
                <div className={css.hint}>已选声音：{voiceAsset.name}（点上方按钮可更换）</div>
              ) : null}
            </>
          ) : null}
        </div>
      </details>

      {error !== '' ? <div className={css.error}>{error}</div> : null}
      <div className={css.actions}>
        <button type="button" className={css.generate} disabled={busy || !canGenerate}
          onClick={() => generate()}>
          {busy ? '上传中…' : '生成视频'}
        </button>
      </div>
      <div className={css.status}>
        {canGenerate ? '已就绪：点「生成视频」提交，任务在左侧对话中执行' : '等待提交：先在 ① 上传原视频，其余按需填写'}
        <span className={css.credits}>{creditsText}</span>
      </div>
      {renderAssetModal()}
    </div>
  )
}
