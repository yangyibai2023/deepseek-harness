/**
 * DaohuoWizard —— 带货视频模板 Agent 的向导（O175cn，1202）。
 *
 * ## 这是「模板 Agent」的第 3 个样本（视频类的第 2 个）
 * 爆款复刻（2100 行，视频）→ 海报（1187 行，图片）→ 本文件（带货，视频）。
 *
 * ## 与复刻的本质差异（**不要照抄复刻**）
 * | 环节 | 爆款复刻 | 带货 |
 * |---|---|---|
 * | 起点 | 别人的爆款原片 | **产品 + 卖点**（无原片） |
 * | 第一阶段 | 拆解原片（抽帧/ASR/分镜） | **理解产品与卖点**，规划叙事节拍 |
 * | 分段依据 | 原片镜头切点 | **叙事节拍**（Hook/问题/产品/证明/CTA） |
 * | 核心风险 | 语义跑偏（抹布悬浮） | **跨镜人物/产品不一致** |
 *
 * ⛔ 复刻有「拆解原片」而带货没有——这是两个模板最大的结构性差异。
 *
 * ## 本轮（1202 全链审计）的教训**已内嵌**，这是重点
 * 这些不是风格问题，每一条都对应一个已验收的真缺陷：
 * 1. **轮询必须读 `deliverable`**（O175ci）—— 不读就永远拿不到成片
 * 2. **结果页按有无产物分支**（O175cg/I10eu）—— 没产物不许说「已生成」
 * 3. **卡死兜底**（O175cg）—— 引擎空闲/45s 绝对兜底，绝不永久停在生成中
 * 4. **重试刷新派发时刻**（O175cm）—— 否则被上一次的 blocked 立刻弹回
 * 5. **每条 workflow_stage 带 `template=带货视频`**（O175cf）—— 否则进度记到复刻名下
 * 6. **归一化按有无产品图条件化**（O175cd）—— 纯文字带货不该要求归一化
 * 7. **快照走 `draft:` 包装**（O175ce）—— 骨架已修，本文件用标准调用
 *
 * ## 复用了什么（一行都不用重写）
 * `WizardShell` / `useWizardSnapshot` / `safeNote` / `userFacingFailureMessage` /
 * `console.module.css` 的 `wiz*` 类名 / `uploadAsset` / `registerAsset`。
 *
 * ## 可回滚
 * `AGENT_WIZARDS.daohuo` 未登记时不会渲染本组件；未登记 `AGENT_BY_TEMPLATE` 时
 * 该会话仍走复刻向导，老行为零变化。
 */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import css from './console.module.css'
import {
  WizardShell, useWizardSnapshot,
  safeNote, userFacingFailureMessage, isDeliverableReady,
} from './wizardKit.tsx'
import { uploadAsset, registerAsset } from './ConsoleBody.tsx'
import { BGM_OPTIONS } from './KouboWizard.tsx'

/** ⭐O385：带货 BGM 选项（复用口播曲库，新增「智能匹配」默认档）。 */
const DAOHUO_BGM_OPTIONS = [
  { id: 'smart', name: '智能匹配', desc: '按拍摄风格自动选曲（推荐）' },
  ...BGM_OPTIONS,
] as const

/** ⭐O385：按拍摄风格映射默认 BGM（用户未手动指定时由代码确定，不让模型私自选曲）。 */
function resolveDaohuoBgm(bgmTrack: string, style: string): { track: string; label: string } {
  if (bgmTrack !== 'smart') return { track: bgmTrack, label: DAOHUO_BGM_OPTIONS.find(b => b.id === bgmTrack)?.name ?? bgmTrack }
  const mapped = style === 'desktop' ? 'focus' : style === 'outdoor' ? 'upbeat' : style === 'fixed' ? 'calm' : 'warm'
  return { track: mapped, label: `智能匹配 · ${BGM_OPTIONS.find(b => b.id === mapped)?.name ?? mapped}` }
}
import type { TemplateWizardProps } from './ReplicationWizard.tsx'

/* ════════ 一、业务配置（新模板只需改这一段 + 各屏 JSX）════════ */

/** 屏枚举。planning / generating 是瞬时屏（不参与导航）。 */
type Screen =
  | 'product' | 'name' | 'selling' | 'duration' | 'style' | 'cast' | 'specs'
  | 'planning' | 'generating' | 'failed' | 'result'

/** 屏中文名（圆点 tooltip）。 */
const LABELS: Partial<Record<Screen, string>> = {
  product: '要卖的产品',
  name: '产品名称',
  selling: '卖点与人群',
  duration: '视频时长',
  style: '拍摄风格',
  cast: '出镜方式',
  specs: '确认方案',
  planning: '生成方案',
  generating: '生成中',
  failed: '失败',
  result: '结果',
}

/** 瞬时屏：引擎正在跑，不是可停留位置。 */
const TRANSIENT: Screen[] = ['planning', 'generating']

/** 视频时长档位（成本与分段数可预期，不给模型猜）。 */
const DURATIONS = [
  { id: '15', name: '15 秒', desc: '2~4 镜 · 抖音/视频号主流' },
  { id: '30', name: '30 秒', desc: '3~6 镜 · 信息量更足' },
  { id: '60', name: '60 秒', desc: '5~10 镜 · 完整种草/测评' },
] as const
type DurationId = (typeof DURATIONS)[number]['id']

/** 拍摄风格（UGC 的真实感来源，必须显式选）。 */
const STYLES = [
  { id: 'handheld', name: '手持自拍', desc: '第一人称，最像真人推荐' },
  { id: 'fixed', name: '固定机位', desc: '三脚架/桌面，稳，适合讲解' },
  { id: 'desktop', name: '桌面俯拍', desc: '产品特写与细节展示' },
  { id: 'outdoor', name: '户外漫步', desc: '边走路边说，生活感强' },
] as const
type StyleId = (typeof STYLES)[number]['id']

/** 出镜方式（有无人是硬约束，直接决定 prompt 与参考素材）。 */
const CASTS = [
  { id: 'ai', name: 'AI 生成人物', desc: '不用出镜，AI 造一个真人感主角' },
  { id: 'none', name: '不要人物', desc: '纯产品展示 + 字幕，最稳' },
  { id: 'asset', name: '用我的形象', desc: '用资产库里的真人形象（一致性最好）' },
] as const
type CastId = (typeof CASTS)[number]['id']

/* ── ⭐O227（2026-12-03）带货向导的「用我的形象」原来也是**悬空档位**：
 * 只输出一句「用资产库里的真人形象」，没有任何具体资产引用，模型只能猜。
 * 这里给它接上与口播相同的「选到具体哪一个」下拉 + 任务文本注入。 */
interface CharacterPick {
  ref: string
  name: string
  videoUrl: string
  audioUrl: string
  frameUrls: string[]
}

/** 上传的图片（与海报/复刻同构）。 */
interface PickedFile {
  name: string
  size: number
  uploading?: boolean
  path?: string
  localUrl?: string
}

/**
 * 从快照恢复图片列表——**必须丢弃 blob URL**（O175ah 血泪教训）。
 * blob 只在创建它的页面会话内有效，重载后必破图。
 */
function rehydratePicked(list: unknown): PickedFile[] {
  if (!Array.isArray(list)) return []
  return list
    .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
    .map((x) => {
      const path = typeof x.path === 'string' ? x.path : undefined
      const staleBlob = typeof x.localUrl === 'string' && x.localUrl.startsWith('blob:')
      const reusable = typeof x.localUrl === 'string' && x.localUrl !== '' && !staleBlob
        ? x.localUrl : undefined
      const localUrl = reusable
        ?? (path !== undefined && path !== ''
          ? `/hl/local-media?path=${encodeURIComponent(path)}` : undefined)
      return {
        name: String(x.name ?? ''),
        size: typeof x.size === 'number' ? x.size : 0,
        uploading: false,
        ...(localUrl !== undefined ? { localUrl } : {}),
        ...(path !== undefined ? { path } : {}),
      }
    })
}

/** 快照版本（改结构时 +1，旧快照自动失效）。 */
const SNAP_VERSION = 1

interface DaohuoSnapshot {
  v: number
  screen: Screen
  /** 要不要出现产品（决定后面是否插入 name 屏）。 */
  useProduct: 'unset' | 'yes' | 'no'
  productName: string
  productImgs: PickedFile[]
  sellingPoints: string
  audience: string
  duration: DurationId
  style: StyleId
  cast: CastId
  /** AI 规划出来的口播文案（用户可编辑）。 */
  copyDraft: string
  /** AI 规划出来的分镜摘要（只读展示，来自 workflow detail）。 */
  storyboardNote: string
  /** 成片路径（来自 workflow deliverable——**必须真的去读**）。 */
  deliverable: string | null
  /** ⭐O385：BGM 选择与动效包装风格（复用口播 motion_package）。 */
  bgmTrack?: string
  bgmUploadPath?: string
  bgmUploadName?: string
  motionStyleId?: string
  /** ⭐O387：选定的人物资产进快照（选择即契约，工具层扣费前硬校验）。 */
  characterAsset?: CharacterPick | null
  failureNote: string
  visited: Screen[]
}

/* ════════ 二、组件 ════════ */

export function DaohuoWizard(props: TemplateWizardProps): ReactNode {
  const { sessionId, onExit, onClose, freshEntry } = props
  /* 完成 → 关闭控制台（onClose）；老调用方没传 → 回落 onExit（向后兼容）。 */
  const finish = onClose ?? onExit

  /* ── 业务状态（全部进快照）── */
  const [screen, setScreen] = useState<Screen>('product')
  /** 真实进度（只有 goNext 写；goLook 只改 screen）。 */
  const [progressScreen, setProgressScreen] = useState<Screen>('product')
  const [useProduct, setUseProduct] = useState<'unset' | 'yes' | 'no'>('unset')
  const [productName, setProductName] = useState('')
  const [productImgs, setProductImgs] = useState<PickedFile[]>([])
  const [sellingPoints, setSellingPoints] = useState('')
  const [audience, setAudience] = useState('')
  const [duration, setDuration] = useState<DurationId>('15')
  const [style, setStyle] = useState<StyleId>('handheld')
  const [bgmTrack, setBgmTrack] = useState('smart')
  const [bgmUploadPath, setBgmUploadPath] = useState('')
  const [bgmUploadName, setBgmUploadName] = useState('')
  const [bgmUploading, setBgmUploading] = useState(false)
  const [motionStyleId, setMotionStyleId] = useState('word-pop-knowledge')
  const [cast, setCast] = useState<CastId>('ai')
  /* O227：asset 档下的具体人物资产 */
  const [characterAsset, setCharacterAsset] = useState<CharacterPick | null>(null)
  const [characterList, setCharacterList] = useState<CharacterPick[]>([])
  /* ⭐O497：人物资产变更版本号（形象定制里新建人物后立即刷新，不再缓存旧清单） */
  const [charactersVersion, setCharactersVersion] = useState(0)
  const [copyDraft, setCopyDraft] = useState('')
  const [storyboardNote, setStoryboardNote] = useState('')
  const [deliverable, setDeliverable] = useState<string | null>(null)
  const [failureNote, setFailureNote] = useState('')
  const [visited, setVisited] = useState<Screen[]>(['product'])
  const [busy, setBusy] = useState(false)
  const [hydrated, setHydrated] = useState(false)
  const [wfStage, setWfStage] = useState('')
  const [wfDetail, setWfDetail] = useState('')

  /** 派发时刻（轮询时间窗用；重试必须刷新——O175cm）。 */
  const dispatchTimeRef = useRef(0)
  const dispatchedRef = useRef<'plan' | 'generate' | null>(null)
  /* ⭐O266（2026-12-04 用户拍板「只是点开没启动对话就不算，点了退出还保存状态是错误的」）：
   * 派发标记的 state 镜像 —— useWizardSnapshot 的落盘门槛要用它，
   * 而 ref 置位不触发重渲染，必须 state。与复刻向导 O265 同构。 */
  const [dispatched, setDispatched] = useState<'plan' | 'generate' | null>(null)
  /** 探测让路：快照恢复成功后不再被 workflow 探测覆盖。 */
  const restoredRef = useRef(false)

  /* ── 导航：真前进 vs 回看 ── */
  const goNext = (s: Screen): void => {
    setScreen(s)
    setProgressScreen(s)
    setVisited(v => (v.includes(s) ? v : [...v, s]))
  }
  const goLook = (s: Screen): void => {
    setScreen(s)  // 只改查看位置，不动 progressScreen
  }

  /* 步序：有产品时多一步「产品名称」（不需要产品 → 那屏根本不存在，不是跳过）。 */
  const ORDER_BASE: Screen[] = ['selling', 'duration', 'style', 'cast', 'specs', 'result']
  const activeOrder: Screen[] = useProduct === 'yes'
    ? ['product', 'name', ...ORDER_BASE]
    : ['product', ...ORDER_BASE]
  /* progressScreen 只在「下一步」真前进时变；screen 可被回看改。
   * 「是否在回看」要真的用起来——回看时在步数旁标出来，用户才知道自己看的
   * 是历史步骤、真实进度并没有倒退（只算不用会被 tsc 判未使用）。 */
  const isLookingBack = screen !== progressScreen
  const navSeq: Screen[] = [...activeOrder]
  const navIdx = navSeq.indexOf(screen)
  /* 未走完全程时显示计划总步数（否则刚进来会显示「共 1 步」）。 */
  const walkedAll = activeOrder.every(s => visited.includes(s))
  const totalSteps = walkedAll ? navSeq.length : activeOrder.length
  const stepLabel = navIdx >= 0
    ? `第 ${String(navIdx + 1)} 步 · 共 ${String(totalSteps)} 步${isLookingBack ? ' · 回看中' : ''}`
    : ''

  const shell = (children: ReactNode): ReactNode => (
    <WizardShell
      navSeq={navSeq}
      navIdx={navIdx}
      reached={visited}
      labels={LABELS}
      stepLabel={stepLabel}
      onLook={goLook}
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

  /* ⚠️ 类名必须与 console.module.css 的真实定义一致：
   * 按钮 = `wizBtn` + `wizBtnPrimary`/`wizBtnGhost` + `wizBtnDisabled`；
   * 分段 = `wizSeg` + `wizSegOn`；选择卡 = `wizChoice` + `wizChoiceOn`。
   * （凭印象写类名会「完全没样式」，类型检查查不出——只能 grep 核对。） */
  const primaryBtn = (label: string, disabled: boolean, onClick: () => void): ReactNode => (
    <button
      type="button"
      className={`${css.wizBtn} ${css.wizBtnPrimary} ${disabled ? css.wizBtnDisabled : ''}`}
      disabled={disabled}
      onClick={onClick}
    >{label}</button>
  )
  const ghostBtn = (label: string, onClick: () => void): ReactNode => (
    <button type="button" className={`${css.wizBtn} ${css.wizBtnGhost}`} onClick={onClick}>{label}</button>
  )

  /* ══ 挂载恢复（快照 → workflow-state 二级兜底）══
   *
   * 与复刻/海报同一套权威链：
   *   ① draft 里有本模板快照 → 用它（能精确恢复到第几步、填了什么）
   *   ② draft 没有但 workflow.template 对得上 → 按 stage 恢复粗粒度位置
   *      （用户「做完带货又在对话里继续聊」时 draft 可能已被清，但状态文件还在）
   *   ③ 都没有 → 全新状态
   */
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        if (sessionId === '') { setHydrated(true); return }
        /* ⭐O539：首页点模板卡 = 全新状态，不恢复该会话历史快照（仅点对话才恢复）。 */
        if (freshEntry === true) { setHydrated(true); return }
        const res = await fetch(`/hl/console-state?session=${encodeURIComponent(sessionId)}`)
        const j = (await res.json()) as {
          draft?: Record<string, unknown> | null
          workflow?: { template?: string; stage?: string; status?: string; detail?: string; deliverable?: unknown } | null
        }
        const snap = ((j.draft ?? {}) as { hlDaohuoWizard?: DaohuoSnapshot }).hlDaohuoWizard
        if (!alive) return
        const wf = j.workflow ?? null
        const wfIsOurs = typeof wf?.template === 'string' && /带货/.test(wf.template)

        if (snap === undefined || snap.v !== SNAP_VERSION) {
          /* 无 draft → 用 workflow-state 做二级恢复（只认本模板）。 */
          if (wfIsOurs) {
            const stage = typeof wf?.stage === 'string' ? wf.stage : ''
            const status = typeof wf?.status === 'string' ? wf.status : ''
            const d = (wf as { deliverable?: unknown }).deliverable
            if (typeof d === 'string' && d !== '') setDeliverable(d)
            if (typeof wf?.detail === 'string') setWfDetail(wf.detail)
            setWfStage(stage)
            const done = status === 'done' && stage === '交付'
            const target: Screen = done ? 'result' : 'specs'
            setScreen(target)
            setProgressScreen(target)
            setVisited(v => (v.includes(target) ? v : [...v, target]))
          }
          setHydrated(true)
          return
        }

        restoredRef.current = true
        if (snap.useProduct === 'yes' || snap.useProduct === 'no' || snap.useProduct === 'unset') setUseProduct(snap.useProduct)
        if (typeof snap.productName === 'string') setProductName(snap.productName)
        if (Array.isArray(snap.productImgs)) setProductImgs(rehydratePicked(snap.productImgs))
        if (typeof snap.sellingPoints === 'string') setSellingPoints(snap.sellingPoints)
        if (typeof snap.audience === 'string') setAudience(snap.audience)
        if (DURATIONS.some(x => x.id === snap.duration)) setDuration(snap.duration)
        if (STYLES.some(x => x.id === snap.style)) setStyle(snap.style)
        if (typeof snap.bgmTrack === 'string') setBgmTrack(snap.bgmTrack)
        if (typeof snap.bgmUploadPath === 'string') setBgmUploadPath(snap.bgmUploadPath)
        if (typeof snap.bgmUploadName === 'string') setBgmUploadName(snap.bgmUploadName)
        if (typeof snap.motionStyleId === 'string' && snap.motionStyleId !== '') setMotionStyleId(snap.motionStyleId)
        if (snap.characterAsset !== undefined && (snap.characterAsset === null || typeof snap.characterAsset.ref === 'string')) {
          setCharacterAsset(snap.characterAsset)
        }
        if (CASTS.some(x => x.id === snap.cast)) setCast(snap.cast)
        if (typeof snap.copyDraft === 'string') setCopyDraft(snap.copyDraft)
        if (typeof snap.storyboardNote === 'string') setStoryboardNote(snap.storyboardNote)
        if (typeof snap.deliverable === 'string') setDeliverable(snap.deliverable)
        if (typeof snap.failureNote === 'string') setFailureNote(snap.failureNote)
        if (Array.isArray(snap.visited)) {
          setVisited(snap.visited.filter((s): s is Screen => activeOrder.includes(s) || TRANSIENT.includes(s)))
        }
        /* 瞬时屏不恢复（引擎没在跑，进去只会看到冻结的进度）。 */
        const restored = TRANSIENT.includes(snap.screen)
          ? (snap.visited?.at(-1) ?? 'product')
          : snap.screen
        setScreen(restored)
        setProgressScreen(restored)
      } catch { /* ignore: 宿主未就绪/无快照 → 从第 1 步开始（预期路径） */ }
      if (alive) setHydrated(true)
    })()
    return () => { alive = false }
  }, [sessionId, freshEntry])

  /* ══ 快照落盘（骨架统一实现：去抖 800ms + 精确 session + draft 包装）══ */
  const snapshot: Record<string, unknown> = {
    hlDaohuoWizard: {
      v: SNAP_VERSION, screen, useProduct, productName, productImgs, sellingPoints, audience,
      duration, style, cast, copyDraft, storyboardNote, deliverable, failureNote, visited,
      bgmTrack, bgmUploadPath, bgmUploadName, motionStyleId, characterAsset,
    } satisfies DaohuoSnapshot,
  }
  useWizardSnapshot(sessionId, snapshot,
    /* O266：派发过（对话真实运行过）才落盘 —— 只点开向导不启动对话不记录，
     * 否则「点了之后退出，它还保存状态」（用户 1204 原话，判定为错误）。 */
    hydrated && dispatched !== null)

  /* ══ 卡死兜底（O175cg 同款双分支，绝不永久卡死）══
   * ① 引擎跑过又转空闲 ≥4s（留缓冲让最后一拍 workflow_stage 汇报先被轮询吃掉）
   * ② 引擎始终没跑起来 → 45s 绝对兜底
   */
  const [stalled, setStalled] = useState<'idle' | 'timeout' | null>(null)
  useEffect(() => {
    if (screen !== 'planning' && screen !== 'generating') { setStalled(null); return }
    let seenRunning = false
    let idleSince = 0
    const t0 = Date.now()
    const iv = window.setInterval(() => {
      const running = document.querySelector('[data-chat-running]') !== null
      if (running) { seenRunning = true; idleSince = 0; setStalled(null); return }
      if (seenRunning) {
        if (idleSince === 0) { idleSince = Date.now(); return }
        if (Date.now() - idleSince > 4000) setStalled('idle')
        return
      }
      if (Date.now() - t0 > 45_000) setStalled('timeout')
    }, 1000)
    return () => { window.clearInterval(iv) }
  }, [screen])

  /* ══ 轮询（planning 读 copy_draft；generating 读 deliverable）══
   *
   * ⭐ 这一段的两个字段都必须读：
   *   · `copy_draft` —— 方案规划的产物（口播文案），O175cl 修过的通道
   *   · `deliverable` —— 成片路径，**O175ci 的教训：不读就永远拿不到成品**
   */
  useEffect(() => {
    if ((screen !== 'planning' && screen !== 'generating') || sessionId === '') return
    let alive = true
    const tick = async (): Promise<void> => {
      try {
        const res = await fetch(`/hl/workflow-state?session=${encodeURIComponent(sessionId)}`)
        const raw = (await res.json()) as Record<string, unknown>
        const w = (raw.workflow ?? raw) as Record<string, unknown>
        const k = (key: string): unknown => raw[key] ?? w[key]
        if (!alive) return
        const stageNow = typeof k('stage') === 'string' ? String(k('stage')) : ''
        const statusNow = typeof k('status') === 'string' ? String(k('status')) : ''
        const detailNow = typeof k('detail') === 'string' ? String(k('detail')) : ''
        setWfStage(stageNow)
        if (detailNow !== '') setWfDetail(detailNow)

        /* 口播文案（方案规划的产物） */
        const draft = k('copy_draft')
        if (typeof draft === 'string' && draft.trim() !== '') {
          setCopyDraft(prev => (prev === draft.trim() ? prev : draft.trim()))
        }
        if (detailNow !== '') setStoryboardNote(prev => (prev === detailNow ? prev : detailNow))

        /* 成片路径——**必须读**，否则结果页永远空 */
        const d = k('deliverable')
        if (typeof d === 'string' && d.trim() !== '') setDeliverable(d.trim())

        if (statusNow === 'blocked' && alive) {
          setBusy(false)
          setFailureNote(userFacingFailureMessage(screen === 'planning' ? 'analyze' : 'generate'))
          goNext('failed')
          return
        }
        /* 方案就绪 → 落到确认屏（让用户改文案再生成） */
        if (screen === 'planning' && statusNow === 'done' && (draft !== undefined || stageNow !== '')) {
          goNext('specs')
          return
        }
        /* 成片就绪 → 结果页 */
        if (screen === 'generating' && isDeliverableReady({ status: statusNow, deliverable: d })) {
          goNext('result')
        }
      } catch { /* ignore: 宿主未就绪，下一拍再试（预期路径） */ }
    }
    void tick()
    const poll = window.setInterval(() => { void tick() }, 3000)
    return () => { alive = false; window.clearInterval(poll) }
  }, [screen, sessionId])

  /* ══ 上传（与海报/复刻同一条链路：uploadAsset → 本机 path）══ */
  const pickImages = async (files: FileList): Promise<void> => {
    const list = Array.from(files).slice(0, 6 - productImgs.length)
    if (list.length === 0) return
    for (const file of list) {
      const placeholder: PickedFile = { name: file.name, size: file.size, uploading: true }
      setProductImgs(prev => [...prev, placeholder])
      try {
        const path = await uploadAsset('image', file)
        void registerAsset('图片', file.name, path)
        setProductImgs(prev => prev.map(p =>
          p === placeholder
            ? { name: file.name, size: file.size, uploading: false, path, localUrl: URL.createObjectURL(file) }
            : p,
        ))
      } catch {
        setProductImgs(prev => prev.filter(p => p !== placeholder))
      }
    }
  }

  /* ⭐O387：派发前把选定人物写入全局 video-pref（宿主自动补齐人物视频/原声/关键帧 URL），
   * 否则工具层只能读到旧任务残留偏好（串入他人视频/原片）。 */
  const persistDaohuoCharacter = async (): Promise<void> => {
    if (cast !== 'asset' || characterAsset === null) return
    try {
      await fetch('/hl/video-preference', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ratio: '9:16', inputMode: 'reference', characterReference: characterAsset.ref }),
      })
    } catch { /* 宿主短暂不可达时由工具层读快照兜底 */ }
  }

  /* ══ 派发①：生成方案（只出分镜与口播，不生成任何画面 → 不扣视频费用）══ */
  const dispatchPlan = async (): Promise<void> => {
    setBusy(true)
    setFailureNote('')
    await persistDaohuoCharacter()
    dispatchTimeRef.current = Date.now() - 5000
    dispatchedRef.current = 'plan'
    setDispatched('plan')
    goNext('planning')

    const styleName = STYLES.find(s => s.id === style)?.name ?? style
    const castName = CASTS.find(c => c.id === cast)?.name ?? cast
    const dur = DURATIONS.find(d => d.id === duration)?.name ?? `${duration} 秒`
    const hasProductImg = productImgs.length > 0

    const text = [
      '【模板创作任务】带货视频',
      '（执行前先读章程 skill：`heightlab-agent-daohuo`。读不到就如实说明，不要凭猜测执行）',
      '',
      `产品图（用户上传）：${productImgs.map(p => p.path).filter(Boolean).join('、') || '（未上传）'}`,
      productName !== '' ? `产品名称：${productName}` : '产品名称：（未填，请从产品图或卖点推断）',
      sellingPoints !== '' ? `核心卖点：${sellingPoints}` : '核心卖点：（未填，请从产品图推断 2–3 个，并说明是推断）',
      audience !== '' ? `目标人群：${audience}` : '目标人群：（未填，请推断）',
      `视频时长：**${dur}**（分段总和必须严格等于这个时长）`,
      `拍摄风格：**${styleName}**`,
      `出镜方式：**${castName}**`,
      '',
      '执行要求（这一步**只出方案，禁止生成任何画面/视频，禁止扣费调用**）：',
      /* O175cd 的教训：归一化必须按有没有产品图条件化。 */
      hasProductImg
        ? '1. ⛔**先调 `heightlab_product_normalize`** 把上面产品图归一化成纯白底图'
          + '（剥离促销字/水印/手）。直接拿详情页图去生成会把促销字和手画进画面（1201 实测实锤）。'
        : '1. 本次**没有产品图**——⛔不要调 `heightlab_product_normalize`，⛔不要凭空编造产品外观；'
          + '方案里的产品描述只写用户给出的卖点，缺的细节标「需用户确认」。',
      '2. **按叙事节拍分段，⛔不要用总时长除以固定秒数**：先写必要节拍'
        + '（Hook → 问题 → 产品出现 → 证明 → CTA），合并不能独立成镜的相邻节拍，'
        + '每镜只给**一个主要动作**。⭐H3 原生支持 **4–15 秒任意整数秒**，按对白字数（约 4.2 字/秒，说完不留 1–2 秒干站尾帧）与动作完成时间分配秒数，⛔ 不要一律凑 5 秒。'
        + `**各段秒数总和必须严格等于 ${duration} 秒**。Hook 必须落在 0–3 秒。`,
      '2.5 ⭐**必须先产出「产品物理机制卡」**（⛔ 缺了生成阶段会被工具拒发）：写明产品在真实世界中的物理规律——重力方向、流体/液体走向、支撑与碰撞关系、产品工作原理（例如「沥水筛：水只在重力下垂直穿过细密网孔滴入下方容器，菜叶/豆渣被拦截在网内，⛔ 禁止整盆泼洒或反重力飞溅」）。',
      '3. 建**跨镜连续性账本**并写进方案：人物（同一人：脸/发/服装）、产品（同款同色同包装）、'
        + '场景（同一空间与光线方向）、机位语言（同一晃动幅度）。同场景连续镜头用「上一段尾帧 → 下一段首帧（FL2VA）」接力并声明 one-take。⛔换镜不许换人换衣服换产品。',
      '4. 产出两份内容：①逐镜分镜表（第几镜/秒数/画面/动作/镜头）②完整口播文案（一句一行）。',
      '5. ⭐**必须调 `workflow_stage` 把口播文案回传**（这是右侧读取的唯一通道）：'
        + '`workflow_stage(action=update, template=带货视频, stage=方案确认, status=done, '
        + 'detail="<一段话：N 镜 / 共 M 秒 / 每镜一句话>", copy_draft="<逐行口播文案>")`'
        + '——不调这一步，右侧确认页永远是空的，用户点不了「开始生成」。',
      '6. 对话里给用户一段人话摘要（几镜、多少秒、讲了什么），⛔不要贴完整 Prompt。',
    ].filter(Boolean).join('\n')

    try {
      await fetch('/hl/wizard-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: '带货视频 · 生成方案', prompt: text }),
      })
    } catch { /* 宿主不在线：仍发人话，模型会缺上下文 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「带货视频 · 生成方案」继续（任务参数已由右侧创作控制台下发）。' },
    }))
    window.setTimeout(() => setBusy(false), 60_000)
  }

  /* ── ⭐O497：人物资产变更（形象定制新建/删除）→ 立即刷新本向导清单 ── */
  useEffect(() => {
    const onChanged = (): void => { setCharactersVersion(v => v + 1) }
    window.addEventListener('hl:characters-changed', onChanged)
    return () => window.removeEventListener('hl:characters-changed', onChanged)
  }, [])

  /* ── O227：进入 asset 档时加载人物资产（每次进入都读最新，不再缓存旧清单） ── */
  useEffect(() => {
    if (cast !== 'asset') return
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch('/hl/characters')
        if (!res.ok) return
        const j = (await res.json()) as { items?: Array<Record<string, unknown>> }
        const rows: CharacterPick[] = []
        for (const it of j.items ?? []) {
          const ref = String(it.character_reference ?? '')
          if (ref === '') continue
          const frames = Array.isArray(it.frame_urls)
            ? (it.frame_urls as unknown[]).filter((u): u is string => typeof u === 'string' && /^https?:\/\//.test(u))
            : []
          const videoUrl = typeof it.video_url === 'string' && /^https?:\/\//.test(it.video_url) ? it.video_url : ''
          const audioUrl = typeof it.audio_url === 'string' && /^https?:\/\//.test(it.audio_url) ? it.audio_url : ''
          if (frames.length === 0 && videoUrl === '') continue
          rows.push({ ref, name: String(it.name ?? '') || '未命名人物', videoUrl, audioUrl, frameUrls: frames.slice(0, 3) })
        }
        if (!cancelled) setCharacterList(rows)
      } catch { /* 静默 */ }
    })()
    return () => { cancelled = true }
  }, [cast, charactersVersion])

  /* ══ 派发②：开始生成（含用户改过的口播文案）══ */
  const dispatchGenerate = async (userRegenerate = false): Promise<void> => {
    setBusy(true)
    setFailureNote('')
    await persistDaohuoCharacter()
    dispatchTimeRef.current = Date.now() - 5000
    dispatchedRef.current = 'generate'
    setDispatched('generate')
    setDeliverable(null)
    goNext('generating')

    const styleName = STYLES.find(s => s.id === style)?.name ?? style
    const castName = CASTS.find(c => c.id === cast)?.name ?? cast
    const dur = DURATIONS.find(d => d.id === duration)?.name ?? `${duration} 秒`
    const hasProductImg = productImgs.length > 0
    const bgm = resolveDaohuoBgm(bgmTrack, style)
    const bgmArg = bgmTrack === 'upload' && bgmUploadPath !== ''
      ? `bgm_path="${bgmUploadPath}"`
      : bgm.track !== 'none' ? `bgm_track="${bgm.track}"` : ''
    const assetOwnsVoice = cast === 'asset' && characterAsset !== null

    const text = [
      '【模板创作任务】带货视频 · 开始生成',
      '（执行前先读章程 skill：`heightlab-agent-daohuo`）',
      '',
      `总时长：**${dur}**｜出镜：**${castName}**`,
      copyDraft.trim() !== '' ? `【确认的口播文案（逐行，必须逐句说出，不改字）】\n${copyDraft.trim()}` : '',
      storyboardNote !== '' ? `【已确认的分镜方案】\n${storyboardNote}` : '',
      hasProductImg ? `产品图（已归一化后作为参考）：${productImgs.map(p => p.path).filter(Boolean).join('、')}` : '',
      '',
      `拍摄风格：**${styleName}**｜背景音乐：**${bgm.label}**｜动效包装风格：**${motionStyleId}**`,
      '执行要求（严格按顺序）：',
      '1. ⭐**第一个动作**先调 `workflow_stage`（template=带货视频, action=update, stage=生成, status=start, confirmed=true）'
        + '——右侧靠它判断任务真的启动了；漏调=界面只能等 45 秒兜底。'
        + '随后调 `heightlab_task_contract(action="init", template="带货视频", aspect="9:16", ...)` 与 `set_shots` 写入契约并 `confirm_plan`（每镜秒数以契约按台词计算为准）。',
      '2. ⭐**每段必须先调 `heightlab_prompt_compile(target="video", productName=..., physics=[方案中的产品物理机制卡], ...)` 编译 H3 原生提示词**（含参考职责绑定 + De-slop 去塑料感 + 4–15s 实际台词所需整数时长 + 同场景连续镜头 FL2VA 尾帧→首帧接力 + one-take 声明），再原样调 `heightlab_video_generate`。⛔ 禁止自由写散文 prompt，⛔ 禁止 `ceil()` 硬拉 5 秒导致说完干站。产品参考图必须把 `heightlab_product_normalize` 产出的**正面+侧面+背面白底图全部传入 `image_paths`**（⛔ 禁止只传正面单图导致侧背面结构漂移成无孔灰盘）。',
      (cast === 'asset' && characterAsset !== null
        ? `\n   ⭐**用户已选定人物资产「${characterAsset.name}」**：人物与声音统一走该资产单链路（传 \`character_ref_mode="motion"\`、\`video_urls\`/\`image_urls\`/\`audio_urls\`），⛔ 禁止再调 voice_studio 另配 TTS 导致口型脱节。`
            + (characterAsset.videoUrl !== '' ? `\n   - 参考视频：\`${characterAsset.videoUrl}\`` : '')
            + (characterAsset.audioUrl !== '' ? `\n   - 人物原声：\`${characterAsset.audioUrl}\`` : '')
            + (characterAsset.frameUrls.length > 0
              ? `\n   - 参考关键帧：${characterAsset.frameUrls.map(u => `\`${u}\``).join('、')}`
              : '')
        : ''),
      !assetOwnsVoice && cast !== 'none'
        ? '3. 声音用 `voice_studio` 合成整段口播（全程同一 voice，⛔ 禁止系统 TTS）。'
        : assetOwnsVoice ? '3. 声音已由人物资产自带，每段保留原声。' : '3. 本次无人物，用字幕承载信息。',
      '4. 每段生成完调 `workflow_stage`（template=带货视频, status=update, detail="第 N 段完成"）。',
      `5. 全部段落完成后调 \`heightlab_video_assemble\` 合成**无字幕干净母版**（含人声与 BGM；\`voice="${assetOwnsVoice ? 'segment' : cast === 'none' ? 'none' : 'file'}"\`${assetOwnsVoice ? '' : cast === 'none' ? '' : ', audio_path="<voice_studio 音频路径>"'}${bgmArg !== '' ? `, ${bgmArg}` : ''}, bgm_volume=0.15, trim_dead_tail=true, crossfade_ms=80\`），⛔ 不要手工拼 ffmpeg。`,
      `6. ⭐**默认必须带字幕包装**：调 \`heightlab_motion_package(action="render", master_path="<干净母版路径>", quality="final", output_dir=原目录/packaged, script={version:2, duration:<母版实际秒数>, styleId:"${motionStyleId}", aspect:"9:16", captions:[按确认口播稿逐字填写], audio:{bgmTrack:"none", loudnessTargetLufs:-14}}\`) 输出带单行字幕与卖点卡的包装成片。`,
      (userRegenerate
        ? '7. 本次是用户明确点击「重试」要求重做：每段调 `heightlab_video_generate` 时必须传 `user_requested_regenerate: true`（生成守卫按段记账，允许用户要求的一次重做，每段最多 1 次）；⛔ 仍只重做一次、不许多次尝试。'
        : '7. ⛔ 不自动重生成：某段不达标也**如实记录并直接交付**（用户铁律 O508：一次成片、一次 OK），由用户决定是否重做（用户明确说「重做这一段」时才传 `user_requested_regenerate: true`，每段最多 1 次）。'),
      '8. ⭐**交付前自检**：确认包装成片存在、字幕非空、音轨与时长合格（⛔ 禁止把未烧字幕的母版当包装成片交付），然后回传 `workflow_stage(template=带货视频, stage=交付, status=done, deliverable="<带包装成片绝对路径>", clean_master="<无字幕干净母版绝对路径>")`。',
      '9. 任一环节失败：`workflow_stage(template=带货视频, status=blocked, detail="<人话原因+用户该做什么>")`，⛔禁止静默降级。',
    ].filter(Boolean).join('\n')

    try {
      await fetch('/hl/wizard-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: '带货视频 · 开始生成', prompt: text }),
      })
    } catch { /* 宿主不在线 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「带货视频 · 开始生成」继续（任务参数已由右侧创作控制台下发）。' },
    }))
    window.setTimeout(() => setBusy(false), 120_000)
  }

  /* ════════ 三、各屏 ════════ */

  /* ── 第 1 步：要不要放产品 / 上传产品图 ── */
  if (screen === 'product' && useProduct === 'unset') {
    return shell(<>
      <div className={css.wizTitle}>这次要卖什么？</div>
      <div className={css.wizSub}>有产品图会让产品更还原；纯文字介绍卖点也能做。</div>
      <div className={css.wizChoices}>
        <button
          type="button"
          className={css.wizChoice}
          onClick={() => { setUseProduct('yes'); goNext('product') }}
        >
          <div className={css.wizChoiceTitle}>有产品图，我来上传</div>
          <div className={css.wizChoiceDesc}>适合种草/测评/开箱，产品出镜更可信</div>
        </button>
        <button
          type="button"
          className={css.wizChoice}
          onClick={() => { setUseProduct('no'); goNext('selling') }}
        >
          <div className={css.wizChoiceTitle}>没有产品图，讲卖点就行</div>
          <div className={css.wizChoiceDesc}>适合口播推荐/痛点种草，不需要产品出镜</div>
        </button>
      </div>
    </>)
  }

  if (screen === 'product') {
    return shell(<>
      <div className={css.wizTitle}>上传产品图</div>
      <div className={css.wizSub}>最多 6 张。上传后我会先把它清洗成干净白底图，避免把促销字和手画进画面。</div>
      <div className={css.wizImgGrid}>
        {productImgs.map((p, i) => (
          <div key={`${p.name}-${String(i)}`} className={css.wizImgCell}>
            {p.localUrl !== undefined ? <img src={p.localUrl} alt={p.name} /> : null}
            <button
              type="button"
              className={css.wizImgRemove}
              onClick={() => setProductImgs(prev => prev.filter((_, j) => j !== i))}
              aria-label="移除"
            >×</button>
          </div>
        ))}
        {productImgs.length < 6 ? (
          <label className={css.wizDrop}>
            <input
              type="file"
              accept="image/*"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                if (e.target.files !== null) void pickImages(e.target.files)
                e.target.value = ''
              }}
            />
            <span>＋</span>
          </label>
        ) : null}
      </div>
      <div className={css.wizActions}>
        {ghostBtn('上一问', () => { setUseProduct('unset'); goLook('product') })}
        {primaryBtn('下一步', productImgs.length === 0 || productImgs.some(p => p.uploading === true), () => goNext('name'))}
      </div>
    </>)
  }

  /* ── 第 2 步：产品名称（仅当有产品图）── */
  if (screen === 'name') {
    return shell(<>
      <div className={css.wizTitle}>这是什么产品？</div>
      <div className={css.wizSub}>写清产品名，我会据此规划卖点与口播。不填也行，我会从图片里识别。</div>
      <div style={{ border: '1px dashed rgba(0,0,0,0.18)', borderRadius: 14, padding: '12px 14px' }}>
        <div style={{ fontSize: 12, opacity: 0.55, marginBottom: 6 }}>产品名称（选填）</div>
        <input
          value={productName}
          placeholder="例：便携榨汁杯 600ml"
          onChange={e => setProductName(e.target.value)}
          style={{ width: '100%', border: 'none', outline: 'none', background: 'transparent', fontSize: 14 }}
        />
      </div>
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook('product'))}
        {primaryBtn('下一步', false, () => goNext('selling'))}
      </div>
    </>)
  }

  /* ── 第 3 步：卖点与人群 ── */
  if (screen === 'selling') {
    return shell(<>
      <div className={css.wizTitle}>它凭什么值得买？</div>
      <div className={css.wizSub}>一句一条，写最打动人的 2~3 个。不填我会从产品图推断并标注「推断」。</div>
      <div style={{ border: '1px dashed rgba(0,0,0,0.18)', borderRadius: 14, padding: '12px 14px' }}>
        <textarea
          rows={4}
          value={sellingPoints}
          placeholder={'例：\n1. 充满一次能用 7 天\n2. 一键自清洗，不用拆\n3. 比同容量轻 30%'}
          onChange={e => setSellingPoints(e.target.value)}
          style={{ ...{ width: '100%', border: 'none', outline: 'none', background: 'transparent', fontSize: 14 }, resize: 'vertical' }}
        />
      </div>
      <div className={css.wizFieldLabel}>主要卖给谁（可选）</div>
      <div style={{ border: '1px dashed rgba(0,0,0,0.18)', borderRadius: 14, padding: '12px 14px' }}>
        <input
          value={audience}
          placeholder="例：通勤上班族 / 健身人群"
          onChange={e => setAudience(e.target.value)}
          style={{ width: '100%', border: 'none', outline: 'none', background: 'transparent', fontSize: 14 }}
        />
      </div>
      <div className={css.wizActions}>
        {ghostBtn(useProduct === 'yes' ? '上一步' : '上一问', () => goLook(useProduct === 'yes' ? 'name' : 'product'))}
        {primaryBtn('下一步', false, () => goNext('duration'))}
      </div>
    </>)
  }

  /* ── 第 4 步：视频时长 ── */
  if (screen === 'duration') {
    return shell(<>
      <div className={css.wizTitle}>做多长？</div>
      <div className={css.wizSub}>时长决定镜头数。分段会按叙事节拍来，不是平均切。</div>
      <div className={css.wizChoices}>
        {DURATIONS.map(d => (
          <button
            key={d.id}
            type="button"
            className={`${css.wizChoice} ${duration === d.id ? css.wizChoiceOn : ''}`}
            onClick={() => setDuration(d.id)}
          >
            <div className={css.wizChoiceTitle}>{d.name}</div>
            <div className={css.wizChoiceDesc}>{d.desc}</div>
          </button>
        ))}
      </div>
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook('selling'))}
        {primaryBtn('下一步', false, () => goNext('style'))}
      </div>
    </>)
  }

  /* ── 第 5 步：拍摄风格 ── */
  if (screen === 'style') {
    return shell(<>
      <div className={css.wizTitle}>怎么拍？</div>
      <div className={css.wizSub}>真人感的来源是机位与晃动幅度。选定后整片保持一致。</div>
      <div className={css.wizChoices}>
        {STYLES.map(s => (
          <button
            key={s.id}
            type="button"
            className={`${css.wizChoice} ${style === s.id ? css.wizChoiceOn : ''}`}
            onClick={() => setStyle(s.id)}
          >
            <div className={css.wizChoiceTitle}>{s.name}</div>
            <div className={css.wizChoiceDesc}>{s.desc}</div>
          </button>
        ))}
      </div>
      <div className={css.wizFieldLabel} style={{ marginTop: 14 }}>背景音乐（默认智能匹配，人声自动闪避不抢台词）</div>
      <div className={css.wizChoices}>
        {DAOHUO_BGM_OPTIONS.map(b => (
          <button key={b.id} type="button"
            className={`${css.wizChoice} ${bgmTrack === b.id ? css.wizChoiceOn : ''}`}
            onClick={() => setBgmTrack(b.id)}>
            <div className={css.wizChoiceTitle}>{b.name}</div>
            <div className={css.wizChoiceDesc}>{b.desc}</div>
          </button>
        ))}
      </div>
      <input type="file" accept="audio/*" style={{ display: 'none' }} id="daohuo-bgm-upload"
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null
          if (f === null) return
          setBgmUploading(true)
          void uploadAsset('audio', f)
            .then((p) => { setBgmUploadPath(p); setBgmUploadName(f.name); setBgmTrack('upload') })
            .catch(() => { setBgmUploadName('上传失败，请重试') })
            .finally(() => setBgmUploading(false))
        }} />
      {ghostBtn(bgmUploading ? '正在上传…' : bgmUploadName === '' ? '上传自己的音乐（可选）' : `已上传：${bgmUploadName}${bgmTrack === 'upload' ? ' ✓' : ''}`,
        () => { document.getElementById('daohuo-bgm-upload')?.click() })}
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook('duration'))}
        {primaryBtn('下一步', false, () => goNext('cast'))}
      </div>
    </>)
  }

  /* ── 第 6 步：出镜方式 ── */
  if (screen === 'cast') {
    return shell(<>
      <div className={css.wizTitle}>谁来出镜？</div>
      <div className={css.wizSub}>人物一致性是带货最容易翻车的地方。不要人物最稳。</div>
      <div className={css.wizChoices}>
        {CASTS.map(c => (
          <button
            key={c.id}
            type="button"
            className={`${css.wizChoice} ${cast === c.id ? css.wizChoiceOn : ''}`}
            onClick={() => setCast(c.id)}
          >
            <div className={css.wizChoiceTitle}>{c.name}</div>
            <div className={css.wizChoiceDesc}>{c.desc}</div>
          </button>
        ))}
      </div>
      {/* ⭐O227：选了「用我的形象」必须选到具体哪一个 */}
      {cast === 'asset' ? (
        characterList.length === 0 ? (
          <div className={css.wizSub} style={{ color: '#b45309' }}>
            还没有可用的人物资产。去「资产空间 → 形象与声音」上传一段 2~15 秒说话视频即可创建。
          </div>
        ) : (
          <label className={css.field}>
            <span>选择人物资产</span>
            <select
              value={characterAsset?.ref ?? ''}
              onChange={e => setCharacterAsset(characterList.find(c => c.ref === e.target.value) ?? null)}
            >
              <option value="">请选择人物</option>
              {characterList.map(c => <option key={c.ref} value={c.ref}>{c.name}</option>)}
            </select>
          </label>
        )
      ) : null}
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook('style'))}
        {primaryBtn('生成方案', cast === 'asset' && characterAsset === null, () => { void dispatchPlan() })}
      </div>
    </>)
  }

  /* ── 生成方案中（瞬时屏，不占导航）── */
  if (screen === 'planning') {
    return shell(<>
      <div className={css.wizTitle}>正在规划分镜与口播</div>
      <div className={css.wizSub}>
        {wfStage !== '' ? `${wfStage}${wfDetail !== '' ? ` · ${wfDetail}` : ' · 进行中'}` : '已经提交，正在等执行引擎接手…'}
      </div>
      {stalled !== null ? (
        <div className={css.wizSub} style={{ color: '#b45309' }}>
          {stalled === 'idle'
            ? '任务似乎已经结束，但没有收到方案。可以重新生成，或回去改一下卖点。'
            : '任务可能没能启动。可以重新生成，或回去改一下参数再提交。'}
        </div>
      ) : null}
      <div className={css.wizActions}>
        {ghostBtn('回去改参数', () => goLook('cast'))}
        {stalled !== null ? primaryBtn('重新生成方案', false, () => { void dispatchPlan() }) : null}
      </div>
    </>)
  }

  /* ── 第 7 步：确认方案（可编辑口播）── */
  if (screen === 'specs') {
    const canGenerate = copyDraft.trim() !== '' && !busy
    return shell(<>
      <div className={css.wizTitle}>确认一下再生成</div>
      <div className={css.wizSub}>
        {DURATIONS.find(d => d.id === duration)?.name} · {STYLES.find(s => s.id === style)?.name} · {CASTS.find(c => c.id === cast)?.name}
      </div>
      {storyboardNote !== '' ? (
        <div className={css.wizSummary} style={{ fontSize: 13 }}>{storyboardNote}</div>
      ) : null}
      <div className={css.wizFieldLabel}>口播文案（可以直接改，改完按这个念）</div>
      <div style={{ border: '1px dashed rgba(0,0,0,0.18)', borderRadius: 14, padding: '12px 14px' }}>
        <textarea
          rows={8}
          value={copyDraft}
          placeholder={copyDraft === '' ? '方案还没回来。点下方「重新生成方案」再试一次，或直接手写文案。' : ''}
          onChange={e => setCopyDraft(e.target.value)}
          style={{ ...{ width: '100%', border: 'none', outline: 'none', background: 'transparent', fontSize: 14 }, resize: 'vertical', lineHeight: 1.6 }}
        />
      </div>
      <div className={css.wizActions}>
        {ghostBtn('重新生成方案', () => { void dispatchPlan() })}
        {ghostBtn('上一步', () => goLook('cast'))}
        {primaryBtn(busy ? '提交中…' : '开始生成', !canGenerate, () => { void dispatchGenerate() })}
      </div>
    </>)
  }

  /* ── 生成本身（瞬时屏）── */
  if (screen === 'generating') {
    return shell(<>
      <div className={css.wizTitle}>正在生成带货视频</div>
      <div className={css.wizSub}>
        {wfStage !== ''
          ? `${wfStage}${wfDetail !== '' ? ` · ${wfDetail}` : ' · 进行中'}`
          : '已经提交，正在等执行引擎接手…'}
      </div>
      {stalled !== null ? (
        <div className={css.wizSub} style={{ color: '#b45309' }}>
          {stalled === 'idle'
            ? '任务似乎已经结束，但没有收到成片。可以重试，或回去改一下参数。'
            : '任务可能没能启动。可以重试，或回去改一下参数再提交。'}
        </div>
      ) : null}
      <div className={css.wizActions}>
        {ghostBtn('回去改参数', () => goLook('specs'))}
        {stalled !== null ? primaryBtn('重试', false, () => { void dispatchGenerate(true) }) : null}
      </div>
    </>)
  }

  /* ── 失败 ── */
  if (screen === 'failed') {
    const note = safeNote(failureNote) !== '' ? safeNote(failureNote) : userFacingFailureMessage('generate')
    return shell(<>
      <div className={css.wizTitle}>这一步没完成</div>
      <div className={css.wizSub}>{note}</div>
      <div className={css.wizActions}>
        {ghostBtn('回去改参数', () => goLook('specs'))}
        {primaryBtn('重试', false, () => { void dispatchGenerate(true) })}
      </div>
    </>)
  }

  /* ── 结果 ── */
  /* ⭐O175cg/I10eu：**没有成片时不许说「已生成」**。
   * 走到这一屏可能因为：正常 done / 兜底后重试仍无回 / 上报 done 但 deliverable 为空。
   * 后两种情况下假报成功，用户会去左边找一个根本不存在的视频。 */
  const hasVideo = deliverable !== null && deliverable !== ''
  const videoUrl = hasVideo ? `/hl/local-media?path=${encodeURIComponent(deliverable)}` : undefined
  return shell(<>
    <div className={css.wizTitle}>{hasVideo ? '带货视频已生成' : '还没拿到成品'}</div>
    <div className={css.wizSub}>
      {hasVideo
        ? '可以在这里直接预览、下载，也可以去发布。'
        : '这次没有收到成片文件。可以回去改一下参数重试，或到左侧对话里看看执行到了哪一步。'}
    </div>
    {hasVideo && videoUrl !== undefined ? (
      <video
        src={`${videoUrl}#t=0.1`}
        controls
        preload="metadata"
        style={{ width: '100%', borderRadius: 10, marginTop: 8 }}
      />
    ) : null}
    {!hasVideo && copyDraft.trim() !== '' ? (
      <div className={css.wizSummary} style={{ fontSize: 13 }}>口播文案已保留，重试不用重写。</div>
    ) : null}
    <div className={css.wizActions}>
      {hasVideo ? ghostBtn('再做一条', () => goLook('selling')) : ghostBtn('回去改参数', () => goLook('specs'))}
      {hasVideo ? primaryBtn('完成', false, finish) : primaryBtn('重试', false, () => { void dispatchGenerate(true) })}
    </div>
  </>)
}
