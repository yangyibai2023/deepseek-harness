/**
 * DianshangWizard —— 电商图片模板 Agent 的向导（O175ct，1202）。
 *
 * ## 这是「模板 Agent」的第 6 个样本（图片类第 2 个）
 * 复刻 → 海报 → 带货 → 口播 → Vlog → **电商图片**。
 *
 * ## 与海报的本质差异（⛔ 不要照抄海报）
 * | | 电商图片 | 海报 |
 * |---|---|---|
 * | 目标 | **主图抓点击 / 详情讲清楚** | 传达一个信息/情绪 |
 * | 商品图 | **几乎必需**（商品是主角） | 可选（品牌宣言可不要） |
 * | 模式 | **七种**（主图/详情/模特/换装/海报/改字/批量） | 一套流程 |
 * | 数量 | 常是**多张成套**（5 主图 + 6~12 详情屏） | 1 张或多画幅 |
 * | 合规 | **⛔ 不许编造价格/认证/销量/功效** | 不许编造品牌 |
 *
 * **关键判断**：电商图的核心风险不是「好不好看」，而是**合规**——
 * 图上每出现一个价格/认证/销量，都可能是平台处罚点。
 *
 * ## 七种模式决定步序（动态）
 * 01 主图+详情 → 需要商品图 + 卖点 + 数量
 * 02 对标复刻 → 额外需要对标图（只迁版式，⛔ 不抄商标）
 * 03 模特图 / 04 换装 → 需要人物或服装图
 * 05 海报 → 复用海报工艺
 * 06 改字 → 需要原图 + 新文案
 * 07 自定义/批量 → 用户说清要求 + 数量
 *
 * ## 已内嵌的既有教训
 * 读 deliverable（多张）/ 结果页分支 / stalled / 重试刷派发时刻 /
 * 每条 workflow_stage 带 template / copy_draft 回传 / 归一化按有无商品图条件化。
 */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import css from './console.module.css'
import {
  WizardShell, useWizardSnapshot,
  safeNote, userFacingFailureMessage, isDeliverableReady,
} from './wizardKit.tsx'
import { uploadAsset, registerAsset } from './ConsoleBody.tsx'
import type { TemplateWizardProps } from '../console/ReplicationWizard.tsx'

/* ════════ 一、业务配置 ════════ */

type Screen =
  | 'mode' | 'product' | 'info' | 'size' | 'specs'
  | 'planning' | 'generating' | 'failed' | 'result'

const LABELS: Partial<Record<Screen, string>> = {
  mode: '做什么图',
  product: '商品素材',
  info: '商品信息',
  size: '尺寸与数量',
  specs: '确认方案',
  planning: '生成方案',
  generating: '生成中',
  failed: '失败',
  result: '结果',
}

const TRANSIENT: Screen[] = ['planning', 'generating']

/**
 * 七种模式（对齐章程 §1 与 `heightlab-studio-ecommerce-images` 的 YJ-401-01~07）。
 * ⛔ 用户没说清就必须先问——不要静默采用 01。
 */
const MODES = [
  { id: '01', name: '原创主图 + 详情图', desc: 'TOP 推荐 · 主图抓点击，详情讲清楚' },
  { id: '02', name: '对标复刻详情图', desc: '迁移版式与信息结构，不抄商标文案' },
  { id: '03', name: '商品模特图', desc: '商品 + 模特使用场景' },
  { id: '04', name: '服装试穿 / 换装', desc: '同一件衣服换人或换人穿' },
  { id: '05', name: '商业广告海报', desc: '促销/品牌视觉' },
  { id: '06', name: '图片改字', desc: '只改文案，不改画面' },
  { id: '07', name: '自定义 / 批量出图', desc: '按你的要求，要几张出几张' },
] as const
type ModeId = (typeof MODES)[number]['id']

/** 需要商品图的模式（02 对标需要对标图，06 改字需要原图——都在 product 屏统一处理）。 */
const NEEDS_IMAGE: Record<ModeId, boolean> = {
  '01': true, '02': true, '03': true, '04': true,
  '05': true, '06': true, '07': false,
}

/** 尺寸档位（带写死像素——只给比例模型会自己猜）。 */
const SIZES = [
  { id: '1:1', name: '1:1 方图', desc: '淘宝/天猫主图（推荐）', size: '1024x1024' },
  { id: '3:4', name: '3:4 竖版', desc: '详情页 / 朋友圈', size: '1024x1360' },
  { id: '9:16', name: '9:16 竖屏', desc: '抖音 / 视频号', size: '1008x1792' },
  { id: '16:9', name: '16:9 宽屏', desc: '官网 / B 站', size: '1792x1008' },
] as const
type SizeId = (typeof SIZES)[number]['id']

interface PickedFile {
  name: string
  size: number
  uploading?: boolean
  path?: string
  localUrl?: string
}

/** 从快照恢复图片——**必须丢弃 blob URL**（O175ah 血泪教训）。 */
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

const SNAP_VERSION = 1

interface DianshangSnapshot {
  v: number
  screen: Screen
  mode: ModeId
  productName: string
  productImgs: PickedFile[]
  sellingPoints: string
  sizes: SizeId[]
  count: number
  planDraft: string
  imagePaths: string[]
  failureNote: string
  visited: Screen[]
}

/* ════════ 二、组件 ════════ */

export function DianshangWizard(props: TemplateWizardProps): ReactNode {
  const { sessionId, onExit, onClose, freshEntry } = props
  const finish = onClose ?? onExit

  const [screen, setScreen] = useState<Screen>('mode')
  const [progressScreen, setProgressScreen] = useState<Screen>('mode')
  const [mode, setMode] = useState<ModeId>('01')
  const [productName, setProductName] = useState('')
  const [productImgs, setProductImgs] = useState<PickedFile[]>([])
  const [sellingPoints, setSellingPoints] = useState('')
  const [sizes, setSizes] = useState<SizeId[]>(['1:1'])
  const [count, setCount] = useState(1)
  const [planDraft, setPlanDraft] = useState('')
  const [imagePaths, setImagePaths] = useState<string[]>([])
  const [failureNote, setFailureNote] = useState('')
  const [visited, setVisited] = useState<Screen[]>(['mode'])
  const [busy, setBusy] = useState(false)
  const [hydrated, setHydrated] = useState(false)
  const [wfStage, setWfStage] = useState('')
  const [wfDetail, setWfDetail] = useState('')

  const dispatchTimeRef = useRef(0)
  const dispatchedRef = useRef<'plan' | 'generate' | null>(null)
  /* ⭐O266（2026-12-04 用户拍板「只是点开没启动对话就不算，点了退出还保存状态是错误的」）：
   * 派发标记的 state 镜像 —— useWizardSnapshot 的落盘门槛要用它，
   * 而 ref 置位不触发重渲染，必须 state。与复刻向导 O265 同构。 */
  const [dispatched, setDispatched] = useState<'plan' | 'generate' | null>(null)
  const restoredRef = useRef(false)

  const goNext = (s: Screen): void => {
    setScreen(s)
    setProgressScreen(s)
    setVisited(v => (v.includes(s) ? v : [...v, s]))
  }
  const goLook = (s: Screen): void => {
    setScreen(s)
  }

  /* 步序：需要图片的模式多一屏「商品素材」；不需要的（07）直接跳过。 */
  const ORDER_BASE: Screen[] = ['info', 'size', 'specs', 'result']
  const activeOrder: Screen[] = NEEDS_IMAGE[mode]
    ? ['mode', 'product', ...ORDER_BASE]
    : ['mode', ...ORDER_BASE]
  const navSeq: Screen[] = [...activeOrder]
  const navIdx = navSeq.indexOf(screen)
  const isLookingBack = screen !== progressScreen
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

  /* 类名已 grep 核对 console.module.css（⛔ 不凭印象写）。 */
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
  const BOX = { border: '1px dashed rgba(0,0,0,0.18)', borderRadius: 14, padding: '12px 14px' } as const
  const INP = { width: '100%', border: 'none', outline: 'none', background: 'transparent', fontSize: 14 } as const

  /* ══ 挂载恢复 ══ */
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
        const snap = ((j.draft ?? {}) as { hlDianshangWizard?: DianshangSnapshot }).hlDianshangWizard
        if (!alive) return
        const wf = j.workflow ?? null
        const wfIsOurs = typeof wf?.template === 'string' && /电商/.test(wf.template)

        if (snap === undefined || snap.v !== SNAP_VERSION) {
          if (wfIsOurs) {
            const stage = typeof wf?.stage === 'string' ? wf.stage : ''
            const status = typeof wf?.status === 'string' ? wf.status : ''
            const d = (wf as { deliverable?: unknown }).deliverable
            if (typeof d === 'string' && d !== '') {
              setImagePaths(d.split(/[,，\n]/).map(x => x.trim()).filter(x => x !== ''))
            }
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
        if (MODES.some(x => x.id === snap.mode)) setMode(snap.mode)
        if (typeof snap.productName === 'string') setProductName(snap.productName)
        if (Array.isArray(snap.productImgs)) setProductImgs(rehydratePicked(snap.productImgs))
        if (typeof snap.sellingPoints === 'string') setSellingPoints(snap.sellingPoints)
        if (Array.isArray(snap.sizes)) {
          setSizes(snap.sizes.filter((x): x is SizeId => SIZES.some(z => z.id === x)))
        }
        if (typeof snap.count === 'number') setCount(snap.count)
        if (typeof snap.planDraft === 'string') setPlanDraft(snap.planDraft)
        if (Array.isArray(snap.imagePaths)) setImagePaths(snap.imagePaths)
        if (typeof snap.failureNote === 'string') setFailureNote(snap.failureNote)
        if (Array.isArray(snap.visited)) {
          setVisited(snap.visited.filter((s): s is Screen => activeOrder.includes(s) || TRANSIENT.includes(s)))
        }
        const restored = TRANSIENT.includes(snap.screen) ? (snap.visited?.at(-1) ?? 'mode') : snap.screen
        setScreen(restored)
        setProgressScreen(restored)
      } catch { /* ignore: 宿主未就绪/无快照（预期路径） */ }
      if (alive) setHydrated(true)
    })()
    return () => { alive = false }
  }, [sessionId, freshEntry])

  /* ══ 快照落盘 ══ */
  const snapshot: Record<string, unknown> = {
    hlDianshangWizard: {
      v: SNAP_VERSION, screen, mode, productName, productImgs, sellingPoints, sizes, count,
      planDraft, imagePaths, failureNote, visited,
    } satisfies DianshangSnapshot,
  }
  useWizardSnapshot(sessionId, snapshot,
    /* O266：派发过（对话真实运行过）才落盘 —— 只点开向导不启动对话不记录，
     * 否则「点了之后退出，它还保存状态」（用户 1204 原话，判定为错误）。 */
    hydrated && dispatched !== null)

  /* ══ 卡死兜底 ══ */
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

  /* ══ 轮询 ══ */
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

        const draft = k('copy_draft')
        if (typeof draft === 'string' && draft.trim() !== '') {
          setPlanDraft(prev => (prev === draft.trim() ? prev : draft.trim()))
        }
        /* 成片/成图路径——必须读（多张用逗号或换行分隔） */
        const d = k('deliverable')
        if (typeof d === 'string' && d.trim() !== '') {
          const paths = d.split(/[,，\n]/).map(x => x.trim()).filter(x => x !== '')
          if (paths.length > 0) setImagePaths(paths)
        }

        if (statusNow === 'blocked' && alive) {
          setBusy(false)
          setFailureNote(userFacingFailureMessage(screen === 'planning' ? 'analyze' : 'generate'))
          goNext('failed')
          return
        }
        if (screen === 'planning' && statusNow === 'done' && draft !== undefined) {
          goNext('specs')
          return
        }
        if (screen === 'generating' && isDeliverableReady({ status: statusNow, deliverable: d })) {
          goNext('result')
        }
      } catch { /* ignore: 下一拍再试 */ }
    }
    void tick()
    const poll = window.setInterval(() => { void tick() }, 3000)
    return () => { alive = false; window.clearInterval(poll) }
  }, [screen, sessionId])

  /* ══ 上传 ══ */
  const pickImages = async (files: FileList): Promise<void> => {
    const list = Array.from(files).slice(0, 8 - productImgs.length)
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

  /* ══ 派发①：出方案（逐张用途+画面任务，不生成图 → 不扣费）══ */
  const dispatchPlan = async (): Promise<void> => {
    setBusy(true)
    setFailureNote('')
    dispatchTimeRef.current = Date.now() - 5000
    dispatchedRef.current = 'plan'
    setDispatched('plan')
    goNext('planning')

    const modeName = MODES.find(m => m.id === mode)?.name ?? mode
    const hasProductImg = productImgs.length > 0
    const pickedSizes = sizes
      .map(s => SIZES.find(z => z.id === s))
      .filter((x): x is typeof SIZES[number] => x !== undefined)
    const sizeText = pickedSizes.map(s => `${s.id}（${s.size}）`).join(' / ')

    const text = [
      '【模板创作任务】电商图片 · 生成方案',
      '（执行前先读章程 skill：`heightlab-agent-dianshang`。读不到就如实说明，不要凭猜测执行）',
      '',
      `模式：**${modeName}**（YJ-401-${mode}）`,
      `商品图（用户上传）：${productImgs.map(p => p.path).filter(Boolean).join('、') || '（未上传）'}`,
      productName !== '' ? `商品名称：${productName}` : '商品名称：（未填，如能从图识别请填，不能则留空）',
      sellingPoints !== '' ? `核心卖点：${sellingPoints}` : '核心卖点：（未填，只能使用图里能直接看到的客观特征，⛔ 不要编造功效/参数）',
      `尺寸：${sizeText || '（未选）'}｜数量：${String(count)} 张`,
      '',
      '执行要求（这一步**只出方案，禁止生成任何图片，禁止扣费调用**）：',
      hasProductImg
        ? '1. ⛔**先调 `heightlab_product_normalize`** 把商品图归一化成纯白底图'
          + '（剥离促销字/水印/手/角标）。直接拿详情页图去生成会把促销字和手画进图（1201 实测实锤）。'
        : '1. 本次**没有商品图**——⛔不要调 `heightlab_product_normalize`；'
          + '方案里必须**先说明风险**：无图只能靠文字生成，结果可能「像但不准」，法务/平台审核要求真实图时不能上架。',
      '2. ⛔**合规红线（最重要）**：绝对不许编造——价格/折扣、认证标志（3C/FDA/有机/专利）、'
        + '销量/排名、功效宣称（治疗/根治/永久）、成分/材质/参数、品牌 Logo/商标、检测报告。'
        + '图上每一个字都必须能回答「这是用户给的，还是图里能直接看到的」。答不出来 = 编造。',
      mode === '02'
        ? '3. **对标复刻只迁移结构**：可以迁移版式骨架、信息层级顺序、留白比例、配色关系；'
          + '⛔**不可以复制**竞品商标/Logo/品牌名/专属文案/认证标识/模特肖像。'
          + '判据：两张图并排看，如果买家能认出「这是同一个牌子」→ 越界了。'
        : mode === '01'
          ? '3. **主图与详情图分工**：主图目标是「抓点击」（商品占面积大、背景干净、文字极简）；'
            + '详情图目标是「讲清楚」（卖点分块、场景演示、参数对比）。'
            + '⛔ 不要把详情图的信息量塞进主图（列表里根本看不清）。'
          : '3. 按所选模式的工艺设计每一张的画面任务。',
      `4. 产出**逐张清单**：共 ${String(count)} 张，每张写清「用途 + 画面任务 + 该张的尺寸」。`
        + '⛔ 数量必须严格等于用户要的张数，不要只给样例。',
      '5. ⭐**必须调 `workflow_stage` 把方案回传**（右侧读取的唯一通道）：'
        + '`workflow_stage(action=update, template=电商图片, stage=方案确认, status=done, '
        + 'copy_draft="<逐张：用途 | 画面任务 | 尺寸>", detail="<N 张 / 模式 XX>")`'
        + '——不调这一步，右侧确认页永远是空的，用户点不了「开始生成」。',
      '6. 对话里只给一句人话摘要（几张、大概做什么），⛔ 不要把清单全文贴进对话。',
    ].filter(Boolean).join('\n')

    try {
      await fetch('/hl/wizard-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: '电商图片 · 生成方案', prompt: text }),
      })
    } catch { /* 宿主不在线 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「电商图片 · 生成方案」继续（任务参数已由右侧创作控制台下发）。' },
    }))
    window.setTimeout(() => setBusy(false), 60_000)
  }

  /* ══ 派发②：开始生成 ══ */
  const dispatchGenerate = async (userRegenerate = false): Promise<void> => {
    setBusy(true)
    setFailureNote('')
    dispatchTimeRef.current = Date.now() - 5000
    dispatchedRef.current = 'generate'
    setDispatched('generate')
    setImagePaths([])
    goNext('generating')

    const modeName = MODES.find(m => m.id === mode)?.name ?? mode
    const hasProductImg = productImgs.length > 0
    const pickedSizes = sizes
      .map(s => SIZES.find(z => z.id === s))
      .filter((x): x is typeof SIZES[number] => x !== undefined)
    const sizeText = pickedSizes.map(s => `${s.id}=${s.size}`).join(' / ')

    const text = [
      '【模板创作任务】电商图片 · 开始生成',
      '（执行前先读章程 skill：`heightlab-agent-dianshang`）',
      '',
      `模式：**${modeName}**（YJ-401-${mode}）｜数量：**${String(count)} 张**｜尺寸：${sizeText}`,
      hasProductImg ? `商品图（已归一化后作为参考）：${productImgs.map(p => p.path).filter(Boolean).join('、')}` : '',
      planDraft.trim() !== '' ? `【已确认的逐张方案】\n${planDraft.trim()}` : '',
      '',
      '执行要求（严格按顺序）：',
      '1. ⭐**第一个动作**先调 `workflow_stage`（template=电商图片, action=update, stage=生成, status=start）'
        + '——右侧靠它判断任务真的启动了；漏调=界面只能等 45 秒兜底。',
      '2. 按方案逐张调 `heightlab_image_generate` 生成。**每张一次独立调用**，'
        + '`size` 必须传上面写死的像素值（⛔ 不要只传比例让模型猜尺寸）。',
      '3. ⛔**合规红线（每张都要守住）**：不许出现任何未提供的价格/折扣/认证标志/销量排名/'
        + '功效宣称/成分参数/品牌商标/检测报告。画面上的字只能来自用户给的文案或图里能直接看到的客观特征。',
      '4. 每张生成完调 `workflow_stage`（template=电商图片, status=update, detail="第 N 张完成"）。',
      '5. 全部通过后调 `heightlab_poster_check` 逐张自检（标题文字准确/无多余文字/产品一致/主体突出/'
        + '无界面残留）。'
        + (userRegenerate
          ? '本次是用户明确点击「重试」要求重做：每张调 `heightlab_image_generate` 时必须传 `user_requested_regenerate: true`（生成守卫按张记账，允许用户要求的一次重做，每张最多 1 次）；⛔ 仍只重做一次、不许多次尝试。'
          : '有 FAIL **如实记录并直接交付**（⛔ 不自动重生成；用户铁律 O508：一次成片、一次 OK）。只有用户明确说「重做那张」时才用返工提示重做并传 `user_requested_regenerate: true`（最多 1 次）。'),
      '6. ⭐**交付必须回传全部图片路径**：`workflow_stage(template=电商图片, stage=交付, status=done, '
        + 'deliverable="<第1张路径>,<第2张路径>,...">` —— 多张用逗号分隔。'
        + '⛔ 不传这一项，右侧结果页永远拿不到图。',
      '7. 任一环节失败：`workflow_stage(template=电商图片, status=blocked, detail="<人话原因+用户该做什么>")`，'
        + '⛔禁止静默降级。',
    ].filter(Boolean).join('\n')

    try {
      await fetch('/hl/wizard-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: '电商图片 · 开始生成', prompt: text }),
      })
    } catch { /* 宿主不在线 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「电商图片 · 开始生成」继续（任务参数已由右侧创作控制台下发）。' },
    }))
    window.setTimeout(() => setBusy(false), 120_000)
  }

  /* ════════ 三、各屏 ════════ */

  /* ── 第 1 步：七种模式 ── */
  if (screen === 'mode') {
    return shell(<>
      <div className={css.wizTitle}>要做哪种图？</div>
      <div className={css.wizSub}>
        不同类型工艺差别很大（主图抓点击、详情讲清楚、模特图要场景）。选一个再往下走。
      </div>
      <div className={css.wizChoices}>
        {MODES.map(m => (
          <button
            key={m.id}
            type="button"
            className={`${css.wizChoice} ${mode === m.id ? css.wizChoiceOn : ''}`}
            onClick={() => setMode(m.id)}
          >
            <div className={css.wizChoiceTitle}>{m.name}</div>
            <div className={css.wizChoiceDesc}>{m.desc}</div>
          </button>
        ))}
      </div>
      <div className={css.wizActions}>
        {primaryBtn('下一步', false, () => goNext(NEEDS_IMAGE[mode] ? 'product' : 'info'))}
      </div>
    </>)
  }

  /* ── 第 2 步：商品素材（仅需要图的模式）── */
  if (screen === 'product') {
    const isMode02 = mode === '02'
    const isMode06 = mode === '06'
    return shell(<>
      <div className={css.wizTitle}>
        {isMode02 ? '上传商品图 + 对标图' : isMode06 ? '上传要改字的原图' : '上传商品图'}
      </div>
      <div className={css.wizSub}>
        {isMode02
          ? '对标图只用来迁移版式与信息结构——我会把它和商品图分开处理。'
          : isMode06
            ? '只改文案，画面其余部分保持不动。'
            : '最多 8 张。我会先清洗成干净白底图，避免把促销字和手画进新图。'}
      </div>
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
        {productImgs.length < 8 ? (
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
      {productImgs.length === 0 ? (
        <div className={css.wizSub} style={{ color: '#b45309' }}>
          没有商品图也能做，但结果可能「像但不准」；平台要求真实图时不能上架。
        </div>
      ) : null}
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook('mode'))}
        {primaryBtn('下一步', productImgs.some(p => p.uploading === true), () => goNext('info'))}
      </div>
    </>)
  }

  /* ── 第 3 步：商品信息（卖点）── */
  if (screen === 'info') {
    return shell(<>
      <div className={css.wizTitle}>商品叫什么，卖点是什么？</div>
      <div className={css.wizSub}>
        卖点写清 2~3 条最有说服力的。⛔ 我不会编造价格/认证/销量/功效——你没给的，我不会加上去。
      </div>
      <div style={BOX}>
        <div style={{ fontSize: 12, opacity: 0.55, marginBottom: 6 }}>商品名称（选填）</div>
        <input
          value={productName}
          placeholder="例：便携榨汁杯 600ml"
          onChange={e => setProductName(e.target.value)}
          style={INP}
        />
      </div>
      <div className={css.wizFieldLabel}>核心卖点（每行一条）</div>
      <div style={BOX}>
        <textarea
          rows={5}
          value={sellingPoints}
          placeholder={'例：\n一杯够两人份\n一键自清洗\n比同容量轻 30%'}
          onChange={e => setSellingPoints(e.target.value)}
          style={{ ...INP, resize: 'vertical', lineHeight: 1.6 }}
        />
      </div>
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook(NEEDS_IMAGE[mode] ? 'product' : 'mode'))}
        {primaryBtn('下一步', false, () => goNext('size'))}
      </div>
    </>)
  }

  /* ── 第 4 步：尺寸与数量 ── */
  if (screen === 'size') {
    return shell(<>
      <div className={css.wizTitle}>尺寸和数量</div>
      <div className={css.wizSub}>尺寸可多选（每档各出一套）。数量是总张数。</div>
      <div className={css.wizChoices}>
        {SIZES.map((s) => {
          const on = sizes.includes(s.id)
          return (
            <button
              key={s.id}
              type="button"
              className={`${css.wizChoice} ${on ? css.wizChoiceOn : ''}`}
              onClick={() => setSizes(prev => (
                prev.includes(s.id)
                  ? (prev.length > 1 ? prev.filter(x => x !== s.id) : prev)
                  : [...prev, s.id]
              ))}
            >
              <div className={css.wizChoiceTitle}>{s.name}</div>
              <div className={css.wizChoiceDesc}>{s.desc} · {s.size}</div>
            </button>
          )
        })}
      </div>
      <div className={css.wizFieldLabel}>总张数</div>
      <div className={css.wizSegCtrl}>
        {[1, 3, 5, 8].map(n => (
          <button
            key={n}
            type="button"
            className={`${css.wizSeg} ${count === n ? css.wizSegOn : ''}`}
            onClick={() => setCount(n)}
          >{String(n)} 张</button>
        ))}
      </div>
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook('info'))}
        {primaryBtn('生成方案', false, () => { void dispatchPlan() })}
      </div>
    </>)
  }

  /* ── 方案中（瞬时屏）── */
  if (screen === 'planning') {
    return shell(<>
      <div className={css.wizTitle}>正在规划每一张</div>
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
        {ghostBtn('回去改参数', () => goLook('size'))}
        {stalled !== null ? primaryBtn('重新生成方案', false, () => { void dispatchPlan() }) : null}
      </div>
    </>)
  }

  /* ── 第 5 步：确认方案 ── */
  if (screen === 'specs') {
    const canGenerate = planDraft.trim() !== '' && !busy
    return shell(<>
      <div className={css.wizTitle}>确认方案</div>
      <div className={css.wizSub}>
        {MODES.find(m => m.id === mode)?.name} · {String(count)} 张 · {sizes.join(' / ')}
      </div>
      {wfDetail !== '' ? (
        <div className={css.wizSummary} style={{ fontSize: 13 }}>{wfDetail}</div>
      ) : null}
      <div className={css.wizFieldLabel}>逐张方案（可直接改）</div>
      <div style={BOX}>
        <textarea
          rows={10}
          value={planDraft}
          placeholder={planDraft === '' ? '方案还没回来。点「重新生成方案」再试一次。' : ''}
          onChange={e => setPlanDraft(e.target.value)}
          style={{ ...INP, resize: 'vertical', lineHeight: 1.6 }}
        />
      </div>
      <div className={css.wizActions}>
        {ghostBtn('重新生成方案', () => { void dispatchPlan() })}
        {ghostBtn('上一步', () => goLook('size'))}
        {primaryBtn(busy ? '提交中…' : '开始生成', !canGenerate, () => { void dispatchGenerate() })}
      </div>
    </>)
  }

  /* ── 生成本身（瞬时屏）── */
  if (screen === 'generating') {
    return shell(<>
      <div className={css.wizTitle}>正在生成图片</div>
      <div className={css.wizSub}>
        {wfStage !== ''
          ? `${wfStage}${wfDetail !== '' ? ` · ${wfDetail}` : ' · 进行中'}`
          : '已经提交，正在等执行引擎接手…'}
      </div>
      {stalled !== null ? (
        <div className={css.wizSub} style={{ color: '#b45309' }}>
          {stalled === 'idle'
            ? '任务似乎已经结束，但没有收到图片。可以重试，或回去改一下参数。'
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
  /* ⭐I10eu：没有图时不许说「已生成」。 */
  const hasImages = imagePaths.length > 0
  return shell(<>
    <div className={css.wizTitle}>{hasImages ? '图片已生成' : '还没拿到成品'}</div>
    <div className={css.wizSub}>
      {hasImages
        ? `共 ${String(imagePaths.length)} 张，可保存到本地。`
        : '这次没有收到图片。可以回去改一下参数重试，或到左侧对话里看看执行到了哪一步。'}
    </div>
    {hasImages ? (
      <div className={css.wizImgGrid}>
        {imagePaths.map(p => (
          <div key={p} className={css.wizImgCell}>
            <img
              src={p.startsWith('http') ? p : `/hl/local-media?path=${encodeURIComponent(p)}`}
              alt="电商图"
            />
          </div>
        ))}
      </div>
    ) : null}
    {!hasImages && planDraft.trim() !== '' ? (
      <div className={css.wizSummary} style={{ fontSize: 13 }}>方案已保留，重试不用重做。</div>
    ) : null}
    <div className={css.wizActions}>
      {hasImages ? ghostBtn('再做一批', () => goLook('mode')) : ghostBtn('回去改参数', () => goLook('specs'))}
      {hasImages ? primaryBtn('完成', false, finish) : primaryBtn('重试', false, () => { void dispatchGenerate(true) })}
    </div>
  </>)
}
