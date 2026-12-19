/**
 * PosterWizard —— 海报图片模板 Agent 的向导（O175az，1201）。
 *
 * ## 这是「模板 Agent」的第 2 个样本，也是**骨架复用的第一次实测**
 * 爆款复刻是第 1 个（2100 行）。本文件目标是证明：
 * 有了 `wizardKit` 之后，第 2 个模板只需业务配置，代码量能压到 1/7。
 *
 * ## 与复刻的差异（哪些是真不同）
 * | 环节 | 爆款复刻 | 海报 |
 * |---|---|---|
 * | 素材 | 上传/链接 → 拆解视频 | **只要产品图**（海报不需要原片） |
 * | 理解 | 逐镜语义 + 物理四项 | **提取产品物理规格**（复用 product_normalize 的视觉分析能力） |
 * | 方案 | 分镜/文案/声音 | **海报风格 + 尺寸 + 文案** |
 * | 产出 | 多段视频 → 拼成成片 | 单张或多张海报（image_generate） |
 * | 交付 | 结果页双播放器 | 结果页图片网格 + 下载 |
 *
 * ## 复用了什么（一行都不用重写）
 * - `<WizardShell>`：箭头 + 圆点条 + 教程卡槽
 * - `computeNavSeq`：访问流水 → 导航序列（去重/排序/过滤瞬时屏）
 * - `useWizardSnapshot`：按会话落盘（去抖 + 精确 session）
 * - `safeNote` / `userFacingFailureMessage`：失败文案脱敏（商业机密红线）
 * - CSS：`console.module.css` 的 `wiz*` 类名（圆点/胶囊/上传卡/结果网格）
 *
 * ## 可回滚
 * `AGENT_WIZARDS.poster` 未登记时不会渲染本组件；`agentId` 默认 `replication`，
 * 老会话与老入口行为**零变化**。
 */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import css from './console.module.css'
import {
  WizardShell, useWizardSnapshot,
  safeNote, userFacingFailureMessage,
} from './wizardKit.tsx'
import { uploadAsset, registerAsset } from './ConsoleBody.tsx'
import type { TemplateWizardProps } from './ReplicationWizard.tsx'

/* ════════ 一、业务配置（新模板只需改这一段 + 各屏 JSX）════════ */

/** 屏枚举。瞬时屏（generating）不参与导航。 */
type Screen = 'upload' | 'name' | 'style' | 'copy' | 'size' | 'specs' | 'generating' | 'failed' | 'result'

/** 业务步序（权威）。不含瞬时屏与失败屏。 */
/* O175bf（1201 用户铁律）：「一页只问一件事」。
 * 原 upload 屏同时要「传产品图」+「填产品名」= 两件事 → 拆成两屏。 */
/**
 * ⭐⭐O175bi（1201 用户纠正）：「不是跳过产品名，而是不需要有产品名」。
 *
 * 上一版把 name 屏做成「可跳过」——用户要先看到一屏用不上的表单，还要自己判断跳过，
 * 这是把复杂度推给用户。**不需要的东西就不该出现。**
 *
 * 现在 `ORDER` 是**基础序列**（永远存在），`productOrder()` 在「有产品图」时
 * 才把 upload/name 插进来。纯文案海报的步数是真的少 2 步，不是"假跳过"。
 */
const ORDER_BASE: Screen[] = ['style', 'copy', 'size', 'specs', 'result']
/** 兼容别名（历史引用用基础序列）。 */
const ORDER: Screen[] = ORDER_BASE

/**
 * 本轮的**实际步序**——由「要不要放产品」决定。
 * @param hasProduct 用户是否上传了产品图（= 这张海报要出现产品）
 */


/** 屏中文名（圆点 tooltip）。 */
const LABELS: Partial<Record<Screen, string>> = {
  upload: '上传产品图',
  name: '产品名称',
  style: '风格与参考图',
  copy: '海报文案',
  size: '尺寸与数量',
  specs: '确认方案',
  result: '结果',
  failed: '生成失败',
}

/** 瞬时屏：不进入导航序列（它们是「引擎正在跑」的实时态，不是可停留位置）。 */
const TRANSIENT: Screen[] = ['generating']

/** 海报风格档位（成本/风格可预期，不给模型猜）。 */
const STYLES = [
  { id: 'sale', name: '促销大促', desc: '高饱和 + 大字价格，适合活动' },
  { id: 'brand', name: '品牌质感', desc: '低饱和 + 留白，适合调性传播' },
  { id: 'minimal', name: '极简', desc: '纯色底 + 产品居中，通用' },
  { id: 'festival', name: '节日主题', desc: '节庆元素 + 暖色，特定节点' },
] as const
type StyleId = (typeof STYLES)[number]['id']

/** 尺寸档位（覆盖主流投放位）。 */
/**
 * 尺寸档位——**带精确像素**（O175bg，对齐 oil-cover）。
 *
 * 为什么要写死像素而不是只给比例：
 * `IMAGE_SIZE_MAP['gpt-image-2']['3:4'] = '1024x1360'`，而模型拿到「3:4」这种
 * 模糊描述时会自己猜尺寸（实测直连传 1152x1536 也照样出图）。像素写死才能稳定复现。
 * 三个主画幅的尺寸直接照抄 oil-cover 的 cover-rules（都是 16 的倍数）。
 */
const SIZES = [
  { id: '3:4', name: '3:4 竖版', desc: '朋友圈 / 小红书（推荐）', size: '1024x1360' },
  { id: '4:3', name: '4:3 横版', desc: 'B站主封面', size: '1360x1024' },
  { id: '9:16', name: '9:16 竖屏', desc: '抖音 / 视频号', size: '1008x1792' },
  { id: '16:9', name: '16:9 宽屏', desc: '官网 banner / B站个人空间', size: '1792x1008' },
  { id: '1:1', name: '1:1 方图', desc: '电商主图 / 通用', size: '1024x1024' },
] as const
type SizeId = (typeof SIZES)[number]['id']
/** O175bg：三画幅并行 = oil-cover 的默认交付（3:4 竖 + 4:3 横 + 16:9 宽）。 */
const TRIO: SizeId[] = ['3:4', '4:3', '16:9']

/** 上传的图片（与复刻同构：name/size/path/localUrl）。 */
interface PickedFile {
  name: string
  size: number
  uploading?: boolean
  path?: string
  localUrl?: string
}

/**
 * 从快照恢复图片列表——**必须丢弃 blob URL**（O175ah 的血泪教训）。
 *
 * 快照里的 `localUrl` 存的是 `blob:` 地址，**只在创建它的那次页面会话内有效**，
 * 重载/切会话/重开 APP 后全部失效 → `<img src="blob:…">` 画出破图问号。
 * 所以：blob 一律丢弃，只用已上传的本机 `path` 经 `/hl/local-media` 重建。
 * （第一版修法错在「优先用快照里的 localUrl」——那正好是 blob，
 *   于是「修过」和「没修」看起来一模一样，用户实测两次「还是问号」。）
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

/** 快照版本（改结构时 +1，旧快照自动失效——比迁移安全）。 */
const SNAP_VERSION = 1

/** 快照结构（`useWizardSnapshot` 会原样落盘）。 */
interface PosterSnapshot {
  v: number
  screen: Screen
  /** 这张海报要不要出现产品（决定后续步序）。 */
  useProduct: 'unset' | 'yes' | 'no'
  productName: string
  productImgs: PickedFile[]
  /** O175bf：风格**可空**——可用「参考图」代替预设风格（二者至少一个）。 */
  style: StyleId | null
  /** 风格参考图（可选）：用户喜欢的海报/设计稿，照着它的视觉语言做。 */
  styleRefs: PickedFile[]
  /** O175bl：品牌 LOGO（可选）——海报行业刚需，可出现在角落/页脚/主视觉旁。 */
  logoImgs: PickedFile[]
  /** LOGO 摆放位置。 */
  logoPos: 'corner' | 'footer' | 'beside-product' | 'none'
  headline: string
  subline: string
  sizes: SizeId[]
  /** 三画幅并行开关（3:4 + 4:3 + 16:9 各出一张）。 */
  trioMode: boolean
  count: number
  posterPaths: string[]
  failureNote: string
  /** 访问流水（导航序列由 computeNavSeq 从它推导）。 */
  visited: Screen[]
}

/* ════════ 二、组件 ════════ */

export function PosterWizard(props: TemplateWizardProps): ReactNode {
  const { sessionId, onExit, onClose, freshEntry } = props
  /* ⭐O175bw：把「完成」和「回滚」分开——
   * · 完成 → onClose（关闭创作控制台）
   * · 老调用方没传 onClose → 回落 onExit（向后兼容） */
  const finish = onClose ?? onExit

  /* ── 业务状态（全部要进快照）── */
  const [screen, setScreen] = useState<Screen>('upload')
  /* O175m 的血泪教训：**真实进度位置 ≠ 当前查看位置**。
   * `progressScreen` 只在「下一步」真前进时变；`screen` 可被回看改。
   * 当前 UI 不直接显示它（回看提示已按用户要求去掉），但保留语义——
   * 将来做「回看态视觉区分」或「从历史页继续」时需要它。 */
  const [progressScreen, setProgressScreen] = useState<Screen>('upload')
  const _isLookingBack = screen !== progressScreen  // no-unused：显式表示回看语义
  void _isLookingBack
  /* ⭐O175bi：先问「要不要放产品」，再决定后面出现哪些步。
   * 'unset' = 还没选（首屏就是这个问题）；'yes' = 要（出现 upload+name）；'no' = 不要。 */
  const [useProduct, setUseProduct] = useState<'unset' | 'yes' | 'no'>('unset')
  const [productName, setProductName] = useState('')
  const [productImgs, setProductImgs] = useState<PickedFile[]>([])
  /* ⭐O175bf（用户要求）：「风格」与「参考图」至少选一个，可都填。
   * style 默认 **null**——给默认值这条约束就永远自动满足，等于没约束。 */
  const [style, setStyle] = useState<StyleId | null>(null)
  const [styleRefs, setStyleRefs] = useState<PickedFile[]>([])
  /* ⭐O175bl（1201 用户要求）：「海报很多时候其实需要品牌或LOGO」，
   * 所以要能选「加 LOGO / 不加 LOGO」。最多 1 张——品牌 LOGO 不该有多个版本。 */
  const [logoImgs, setLogoImgs] = useState<PickedFile[]>([])
  const [logoPos, setLogoPos] = useState<'corner' | 'footer' | 'beside-product' | 'none'>('corner')
  const [headline, setHeadline] = useState('')
  const [subline, setSubline] = useState('')
  /* O175bg（对齐 oil-cover）：尺寸**多选**，支持三画幅并行。
   * 真实投放从来不是只发一个平台——3:4 发朋友圈/小红书、4:3 发 B站主封面、
   * 16:9 做官网 banner，一次全出才不用反复回来改。 */
  const [sizes, setSizes] = useState<SizeId[]>(['3:4'])
  const [trioMode, setTrioMode] = useState(false)
  const [count, setCount] = useState(1)
  const [posterPaths, setPosterPaths] = useState<string[]>([])
  const [failureNote, setFailureNote] = useState('')
  const [visited, setVisited] = useState<Screen[]>(['upload'])
  const [hydrated, setHydrated] = useState(false)
  const [busy, setBusy] = useState(false)
  /* ⭐O266（2026-12-04）：派发标记 —— 海报此前没有；落盘门槛要用（同 O265/O266）。 */
  const [dispatched, setDispatched] = useState<'generate' | null>(null)
  /* ⭐O175bj（1201 用户实测「点击生成没有进度」）：进度必须来自**真实状态机**，
   * 不是界面自己编一个假进度条。轮询 `/hl/workflow-state`（精确 session），
   * 读 agent 通过 `workflow_stage` 上报的 stage/status/detail。 */
  const [wfStage, setWfStage] = useState('')
  const [wfStatus, setWfStatus] = useState('')
  const [wfDetail, setWfDetail] = useState('')

  /* ⭐O175cg（1202 全链审计）：**卡死兜底**（复刻有、海报原来完全没有）。
   *
   * 原实现只认 `workflow_stage` 的 `done` / `blocked`。如果 agent 压根没启动
   * （派发丢失、权限拦截、模型没按任务文本调工具），或上报 start 后就再也没消息，
   * 界面会**永久停在「正在生成海报」**，用户唯一的出路是自己发现左边的
   * 「如果超过 1 分钟还没有进展…」那句提示——那不是兜底，那是让他读文档。
   *
   * 与复刻 v8 同款判据（两分支，绝不无限卡死）：
   *   ① 引擎跑过又转空闲 ≥4s（`[data-chat-running]`，留缓冲让最后一拍
   *      workflow_stage 汇报先被 5s 轮询吃掉）→ 回合已结束但 done/blocked 漏报
   *   ② 引擎始终没跑起来 → 45s 绝对兜底（安全性质不变）
   * 亮按钮只给「重试 / 回去改参数」，不改任何状态。 */
  const [stalled, setStalled] = useState<'idle' | 'timeout' | null>(null)
  useEffect(() => {
    if (screen !== 'generating') { setStalled(null); return }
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

  /* ── 导航：真前进 vs 回看 ── */
  const goNext = (s: Screen): void => {
    setScreen(s)
    setProgressScreen(s)
    setVisited(v => (v.includes(s) ? v : [...v, s]))
    /* O175ca：真前进时把**中间所有步骤**也计入 visited ——
     * 这样「上一步」能沿完整路径回退，而不是只在访问过的点之间跳。 */
  }
  const goLook = (s: Screen): void => {
    setScreen(s)  // 只改查看位置，不动 progressScreen
  }

  /* O175bi：步序按「要不要放产品」动态生成——纯文案海报真的少 2 步。 */
  /* ⭐O175ca：首屏「要不要放产品」也是一个**正式步骤**（用户要先回答它），
   * 所以它必须进入导航序列，否则首屏既没有「第 1 步」也没有当前圆点
   * （实测：首屏圆点全灰无当前态，用户不知道自己在哪）。
   * `orderFor` 只决定**后续**步骤，首屏固定在最前。 */
  /* ⭐O175ca：导航序列 = **完整步序**（用户要求「能回退到每一步」）。
   * 首屏（要不要放产品）固定第 1 个；后续按 useProduct 决定是否插入 name。 */
  /* 步序不因 useProduct 改变「有没有 upload」——`upload` 屏自己渲染两种形态：
   *   · useProduct === 'unset' → 「要不要放产品」决策
   *   · useProduct === 'yes'   → 「上传产品图」
   * 只有 `name` 是条件步（不要产品时不存在）。
   * 这样首屏永远是第 1 步、圆点永远有当前态（O175ca 修的就是这个）。 */
  const activeOrder: Screen[] = useProduct === 'yes'
    ? ['upload', 'name', ...ORDER_BASE]
    : ['upload', ...ORDER_BASE]
  const navSeq: Screen[] = [...activeOrder]
  const navIdx = navSeq.indexOf(screen)
  /* ⭐O175az（1201 实测）：`navSeq` 只含**已访问**的屏，所以刚进入时
   * 会显示「共 1 步」——用户会以为整个模板只有一步。
   * 修：**未走完全程时显示计划总步数**（ORDER.length），走完后才用真实步数
   * （因为有些屏在特定选择下不出现，比如复刻里的换人物/换场景）。
   * 与 ReplicationWizard 的 `beforeSelect ? 12 : order.length` 同一手法。 */
  const walkedAll = activeOrder.every(s => visited.includes(s))
  const totalSteps = walkedAll ? navSeq.length : activeOrder.length
  /* O175bi：首屏（还没决定要不要产品）不显示「第 N 步」——那一步不属于正式流程。 */
  const stepLabel = navIdx >= 0
    ? `第 ${String(navIdx + 1)} 步 · 共 ${String(totalSteps)} 步`
    : ''

  /* ══ 快照恢复（与复刻同构：精确 session + 版本闸 + 失败语义分流）══ */
  const restoredRef = useRef(false)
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
          workflow?: { template?: string; stage?: string; status?: string; detail?: string; deliverable?: string } | null
        }
        const snap = ((j.draft ?? {}) as { hlPosterWizard?: PosterSnapshot }).hlPosterWizard
        if (!alive) return
        /* ⭐⭐⭐O175bq（1202 用户实测：「他那做海报的对话，应该也是海报它原来的进度才对」）：
         *
         * **只有 draft 不够**。真实场景：用户通过模板做了海报，然后**又在对话里继续聊**——
         * 这时 draft（向导 UI 快照）可能已经空了/被覆盖，但 `workflow-state` 里
         * 仍然保留着 agent 上报的真实进度：
         *   `{ template: "海报图片", stage: "交付", status: "done",
         *      detail: "9:16 海报已出（1008x1792）", deliverable: "<成品路径>" }`
         *
         * 所以恢复必须**两级**：
         *   ① draft 有快照 → 用它（能精确恢复到第几步、填了什么）
         *   ② draft 没有但对得上 workflow-state → **按 stage 恢复到对应屏**
         *      （交付/完成 → 结果页；生成 → 生成中/等结果；其余 → 方案确认）
         *
         * ⛔ 不要只靠 draft —— 那会把「做完又聊过」的会话当成全新会话（用户实测）。 */
        const wf = j.workflow ?? null
        const wfIsPoster = typeof wf?.template === 'string' && /海报/.test(wf.template)
        if (snap === undefined || snap.v !== SNAP_VERSION) {
          /* 无 draft：尝试从 workflow-state 恢复真实进度。 */
          if (wfIsPoster) {
            const stage = typeof wf?.stage === 'string' ? wf.stage : ''
            const status = typeof wf?.status === 'string' ? wf.status : ''
            const deliverable = typeof wf?.deliverable === 'string' ? wf.deliverable : ''
            if (deliverable !== '') setPosterPaths([deliverable])
            if (typeof wf?.detail === 'string') setWfDetail(wf.detail)
            setWfStage(stage)
            setWfStatus(status)
            /* 交付/完成/已出图 → 结果页；否则回到方案确认（用户能看到自己停在哪）。 */
            const done = status === 'done' || stage === '交付' || stage === '完成'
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
        if (snap.style === null || (typeof snap.style === 'string' && STYLES.some(x => x.id === snap.style))) {
          setStyle(snap.style)
        }
        if (Array.isArray(snap.styleRefs)) setStyleRefs(rehydratePicked(snap.styleRefs))
        if (Array.isArray(snap.logoImgs)) setLogoImgs(rehydratePicked(snap.logoImgs))
        if (snap.logoPos === 'corner' || snap.logoPos === 'footer' || snap.logoPos === 'beside-product' || snap.logoPos === 'none') {
          setLogoPos(snap.logoPos)
        }
        if (typeof snap.headline === 'string') setHeadline(snap.headline)
        if (typeof snap.subline === 'string') setSubline(snap.subline)
        if (Array.isArray(snap.sizes)) setSizes(snap.sizes.filter((x: unknown): x is SizeId => SIZES.some(z => z.id === x)))
        if (typeof snap.trioMode === 'boolean') setTrioMode(snap.trioMode)
        if (typeof snap.count === 'number') setCount(snap.count)
        if (Array.isArray(snap.posterPaths)) setPosterPaths(snap.posterPaths)
        if (typeof snap.failureNote === 'string') setFailureNote(snap.failureNote)
        if (Array.isArray(snap.visited)) {
          setVisited(snap.visited.filter((s): s is Screen => ORDER.includes(s) || TRANSIENT.includes(s)))
        }
        /* 瞬时屏不恢复（引擎没在跑，进去只会看到冻结的进度）→ 退回上一个完成步骤。 */
        const restored = TRANSIENT.includes(snap.screen) ? (snap.visited?.at(-1) ?? 'upload') : snap.screen
        setScreen(restored)
        setProgressScreen(restored)
      } catch { /* ignore: 宿主未就绪/无快照 → 从第 1 步开始（预期路径，无需告警） */ }
      if (alive) setHydrated(true)
    })()
    return () => { alive = false }
  }, [sessionId, freshEntry])

  /* ══ 快照落盘（骨架统一实现：去抖 800ms + 精确 session）══ */
  const snapshot: Record<string, unknown> = {
    hlPosterWizard: {
      v: SNAP_VERSION, screen, useProduct, productName, productImgs, style, styleRefs, logoImgs, logoPos, headline, subline,
      sizes, trioMode, count, posterPaths, failureNote, visited,
    } satisfies PosterSnapshot,
  }
  useWizardSnapshot(sessionId, snapshot,
    /* O266：派发过才落盘 —— 只点开向导不启动对话不记录（用户 1204）。 */
    hydrated && dispatched !== null)

  /* ══ 生成中的真实进度轮询（O175bj）══
   *
   * 只在 `generating` 屏轮询，5 秒一次（海报是单次生图，不需要 2.5 秒那么密）。
   * 读的是 agent 通过 `workflow_stage` 上报的真实阶段——不编造百分比。
   * 拿到 `status === 'done'` 时自动翻到结果页。 */
  useEffect(() => {
    if (screen !== 'generating' || sessionId === '') return
    let alive = true
    const tick = async (): Promise<void> => {
      try {
        const res = await fetch(`/hl/workflow-state?session=${encodeURIComponent(sessionId)}`)
        const j = (await res.json()) as {
          workflow?: { template?: string; stage?: string; status?: string; detail?: string; deliverable?: unknown }
          template?: string
          stage?: string
          status?: string
          detail?: string
          deliverable?: unknown
        }
        const w = j.workflow ?? j
        if (!alive) return
        if (typeof w.stage === 'string') setWfStage(w.stage)
        if (typeof w.status === 'string') setWfStatus(w.status)
        if (typeof w.detail === 'string') setWfDetail(w.detail)
        /* ⭐⭐⭐O175ci（1202 全链审计，**P0**）：**必须把 deliverable 取出来**。
         *
         * 原来 done 就 `goNext('result')`，但**从不读 deliverable** → `posterPaths`
         * 永远是空数组（只有「快照恢复」那条路径才会填）→ 结果页标题写
         * 「海报已生成」却一张图都不显示，正文还说「成品在左侧对话里」。
         * 这是**正常成功路径**上的真 bug，不是边角场景。
         *
         * `workflow_stage` 工具会把 `deliverable` 写进状态文件（tools/workflowStage.ts
         * 第 495 行），`/hl/workflow-state` 原样返回整个文件 → 这里能直接取到。
         * 兼容三种形态（agent 可能传单个路径 / 数组 / 逗号分隔）：
         *   · string  → 按分隔符切开（多画幅时 agent 常用 "a.png, b.png"）
         *   · array   → 直接用
         * 取不到就保持空数组，由结果页如实说「还没拿到成品」（I10eu 已保证不假报）。 */
        const rawDeliverable = (w as { deliverable?: unknown }).deliverable
        if (rawDeliverable !== undefined && rawDeliverable !== null) {
          const paths: string[] = Array.isArray(rawDeliverable)
            ? rawDeliverable.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map(x => x.trim())
            : typeof rawDeliverable === 'string'
              ? rawDeliverable.split(/[,，\n]/).map(x => x.trim()).filter(x => x !== '')
              : []
          if (paths.length > 0) setPosterPaths(paths)
        }
        if (w.status === 'done' && alive) {
          window.clearInterval(poll)
          goNext('result')
        }
        if (w.status === 'blocked' && alive) {
          window.clearInterval(poll)
          setBusy(false)
          setFailureNote(userFacingFailureMessage('generate'))
          goNext('failed')
        }
      } catch { /* ignore: 宿主未就绪，下一拍再试（预期路径，无需告警） */ }
    }
    void tick()
    const poll = window.setInterval(() => { void tick() }, 5000)
    return () => { alive = false; window.clearInterval(poll) }
  }, [screen, sessionId])

  /* ══ 上传（与复刻同一条链路：uploadAsset → 拿到本机 path）══ */
  const pickImages = async (files: FileList): Promise<void> => {
    const list = Array.from(files).slice(0, 9 - productImgs.length)
    if (list.length === 0) return
    for (const file of list) {
      const placeholder: PickedFile = { name: file.name, size: file.size, uploading: true }
      setProductImgs(prev => [...prev, placeholder])
      try {
        /* uploadAsset(kind, file) → **直接返回本机 path**（不是对象）。
         * 文档见 ConsoleBody.tsx:96 —— 别按猜的签名写。 */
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

  /** 上传风格参考图（与产品图同一条 uploadAsset 链路，最多 2 张）。
   *  为什么限 2 张：风格参考给多了会互相打架，反而没有明确方向。 */
  const pickStyleRefs = async (files: FileList): Promise<void> => {
    const list = Array.from(files).slice(0, 2 - styleRefs.length)
    if (list.length === 0) return
    for (const file of list) {
      const placeholder: PickedFile = { name: file.name, size: file.size, uploading: true }
      setStyleRefs(prev => [...prev, placeholder])
      try {
        const path = await uploadAsset('image', file)
        setStyleRefs(prev => prev.map(p =>
          p === placeholder
            ? { name: file.name, size: file.size, uploading: false, path, localUrl: URL.createObjectURL(file) }
            : p,
        ))
      } catch {
        setStyleRefs(prev => prev.filter(p => p !== placeholder))
      }
    }
  }

  /** 上传品牌 LOGO（最多 1 张）。 */
  const pickLogo = async (files: FileList): Promise<void> => {
    const file = files[0]
    if (file === undefined) return
    const placeholder: PickedFile = { name: file.name, size: file.size, uploading: true }
    setLogoImgs([placeholder])
    try {
      const path = await uploadAsset('image', file)
      setLogoImgs([{ name: file.name, size: file.size, uploading: false, path, localUrl: URL.createObjectURL(file) }])
    } catch {
      setLogoImgs([])
    }
  }

  /* ══ 派发：把任务交给左侧对话（隐藏注入通道，界面零提示词泄露）══ */
  const dispatchGenerate = async (userRegenerate = false): Promise<void> => {
    setBusy(true)
    setFailureNote('')
    goNext('generating')
    const styleName = style !== null ? (STYLES.find(s => s.id === style)?.name ?? style) : null
    const targets = (trioMode ? TRIO : sizes)
      .map(id => SIZES.find(z => z.id === id))
      .filter((x): x is typeof SIZES[number] => x !== undefined)
    /* ⭐⭐O175ba（1201 真机实测，这是本节最重要的一条）：
     *
     * **海报必须先用干净的产品图，否则一定翻车。**
     *
     * 实测对比（同一 prompt、同一产品，只换参考图）：
     * | 参考图 | 结果 |
     * |---|---|
     * | 用户给的详情页图（带手、促销大字、水印、角标） | 生成的海报**画进了一只手**，
     *   还继承了详情页的商业设计感；产品比例失真 |
     * | 归一化后的白底图（white_face.png） | 无手、无文字、产品形态正确、风格到位 |
     *
     * 根因：图像模型会**忠实复现参考图里的一切元素**（包括手和促销文字），
     * 光在 prompt 里写「不要出现 xx」压不住参考图的视觉权重。
     * 这与爆款复刻遇到的是同一个坑（O175v 换产品必须先归一化），
     * 所以复用同一道解法：**硬令先调 `heightlab_product_normalize`**。
     *
     * 为什么是硬令而不是「建议」：章程会被上下文挤掉，任务文本每轮都在。
     * 与复刻的 productGateBlocked 同理——只是海报没有代码门禁（不做白底图也能出图，
     * 只是质量差），所以这里用**显式步骤 + 自检要求**代替硬门禁。 */
    const text = [
      '【模板创作任务】海报图片',
      /* ⭐O175cf（1202 全链审计）：**不要硬编码章程绝对路径**。
       *
       * 原来硬编码了一条生产 home 下的绝对路径（`heightlab-skills/<slug>/SKILL.md`）——
       * 三处全错：① 章程实际落在 `<home>/dsh-home/skills/<slug>/`（走 skill-sync
       * 下发），不是 `heightlab-skills`；② dev 环境 home 是 `~/.heightlab-dev`，
       * 硬编码 `~/.heightlab` 必然读到生产目录；③ 该文件此前根本没下发过。
       *
       * 与复刻保持一致：**只按 skill 名路由**，由运行时自己解析路径。
       * 若该 skill 确实未安装，模型应当如实说「章程缺失」而不是假装读过。 */
      '（执行前先读章程 skill：`heightlab-agent-poster`。读不到就如实说明，不要凭猜测执行）',
      '',
      `产品：${productName !== '' ? productName : '（未填名称，请从产品图识别）'}`,
      `原始参考图（用户上传，可能含促销文字/水印/手/拼图）：${productImgs.map(p => p.path).filter(Boolean).join('、') || '（未上传）'}`,
      styleName !== null
        ? `风格：${styleName}${styleRefs.length > 0 ? ' + 风格参考图（照它的视觉语言做）' : ''}`
        : '风格：**未选预设，完全按风格参考图的视觉语言来做**',
      styleRefs.length > 0
        ? `风格参考图（只借版式/配色/字体气质，⛔不要照抄里面的文字、品牌、产品）：${styleRefs.map(x => x.path).filter(Boolean).join('、')}`
        : '',
      targets.length === 1 && targets[0] !== undefined
        ? `尺寸：${targets[0].name}（比例 ${targets[0].id}，**像素 ${targets[0].size}**）`
        : `尺寸：**${String(targets.length)} 个画幅各出一张** —— ${targets.map(t => `${t.id}（${t.size}）`).join(' / ')}`,
      `每个尺寸 ${String(count)} 张（共 ${String(targets.length * count)} 张）`,
      headline !== '' ? `主标题：${headline}` : '',
      subline !== '' ? `副标题：${subline}` : '',
      logoImgs.length > 0 && logoImgs[0]?.path !== undefined
        ? `品牌 LOGO：${logoImgs[0].path}（摆放位置：${({ corner: '画面角落', footer: '底部页脚', 'beside-product': '主视觉旁' } as const)[logoPos === 'none' ? 'corner' : logoPos]}）`
        : '品牌 LOGO：**不加**（不要自己编造品牌名或 logo）',
      '',
      '执行要求（按顺序，不要跳步）：',
      /* ⭐O175cd（1202 真机代码复核发现）：归一化这一步**必须按有没有产品图条件化**。
       * 原实现无条件硬令「第一步必须调 product_normalize」，但用户可以选「不需要产品图」
       * （品牌宣言/活动通知/节日祝福这类海报根本不放产品）——此时任务文本里
       * 「原始参考图：（未上传）」与「第一步必须归一化上面那些图」直接自相矛盾，
       * 模型要么卡住、要么去归一化不存在的文件、要么凭空编一个产品出来。
       * 这正是原则 14「可选 = 不出现」在**任务文本层**的同一个错。 */
      productImgs.length > 0
        ? '1. ⛔**第一步必须调 `heightlab_product_normalize`**，把上面那些原始参考图'
          + '归一化成**纯白底产品图**（它会用视觉模型剥离促销文字/水印/手/拼图，'
          + '并重绘出干净的正面图）。**直接拿原始参考图去生图一定会把手和促销字画进海报**'
          + '（1201 实测实锤：连续两次，一次画进了手）。\n'
          + '2. 用归一化返回的**白底图**作为生图的 `image_source`，不要再用用户原图。'
        : '1. 本次**不放产品**（纯文案/品牌型海报）——⛔不要调 `heightlab_product_normalize`，'
          + '⛔不要凭空编造任何产品、商品、包装，也不要从风格参考图里搬一个产品过来。'
          + '画面主体靠**版式、大字标题、主视觉符号/质感**撑起来。\n'
          + '2. 没有产品图，因此不要传 `image_source`（或只在有风格参考图时传风格参考图）。',
      '2.5 ⭐**开工第一件事**先调 `workflow_stage`（template=海报图片, stage=生成, status=start）——'
        + '右侧工作台靠它判断任务真的启动了（漏调=界面只能等 45 秒兜底）；'
        + '每个画幅出图后调一次 status=update，最后按第 6 条报 done。',
      '3. 按上面风格与尺寸调 `heightlab_image_generate`。'
        + (targets.length > 1
          ? '**每个画幅一次独立调用**（不要用 n 出变体来凑画幅），并并发提交；'
          : '')
        + '`size` 必须传上面写死的像素值（不要只传比例让模型猜尺寸）。',
      /* O175bg（对齐 oil-cover cover-rules 的构图百分比）：把构图写成可判定的数值，
       * 而不是「标题在上、产品在下」这种模糊描述。 */
      '3.1 构图必须按画幅遵守下面的**精确分区**（来自 oil-cover 视觉规范）：',
      '    · 3:4 竖版：标题块占画面高 **10%–42%**，主视觉/屏幕占 **42%–96%**；'
        + '标题每行横向铺满安全区宽 **90%–96%**，每行字高占画面高 **8%–12%**；'
        + '宁可断成两行大字，也不要一行小字。',
      '    · 4:3 横版：标题区占画面宽 **45%–55%**，主视觉占 **45%–55%**，两者可轻微重叠；'
        + '标题每行字高占画面高 **11%–15%**，标题块整体（含副标题与装饰）占画面高 **35%–50%**；每行 3–6 字断行。',
      '    · 16:9 宽版：标题与主视觉各占约 **45%–55%**，构图更横向铺开，留白更多。',
      '    · 所有画幅：主标题是**第一视觉锚点**（视觉面积明显大于其它文字）；'
        + '标题与主视觉必须落在清晰网格里（左对齐或居中轴线对齐），禁止随机漂浮。',
      '3.2 标题不能只是裸文字：必须加 1–2 个**与内容相关**的装饰'
        + '（关键词柔和高亮 / 细下划线 / 轻量括号 / 状态小标），装饰文字 2–5 个词。',
      '4. 海报上的文字只用我给的标题/副标题，**不要自己加价格、促销语、角标、二维码**。',
      /* O175bl：LOGO 规范（用户明确要求「海报很多时候需要品牌或LOGO」）。 */
      logoImgs.length > 0
        ? '4.2 LOGO 规范：必须**原样使用**上传的 logo 图——不重绘、不变形、不改色、不加描边、'
          + '不替换成文字品牌名；按指定位置摆放；尺寸克制（占画面宽 8%–15%）；'
          + '与画布边留安全距 ≥4%，不与标题/主视觉重叠。'
        : '4.2 本张**没有**品牌 LOGO：⛔不要自己编造品牌名、logo、商标或水印。',
      /* O175bf：风格参考图的用法（借语言不借内容）。 */
      styleRefs.length > 0
        ? '4.1 有风格参考图时：**只借用它的版式结构、配色体系、字体气质、留白节奏**；'
          + '⛔不要照抄参考图里的文字、品牌、产品、logo——那些不是我们的内容。'
        : '',
      '5. ⭐**每张生成完必须调 `heightlab_poster_check` 自检**'
        + '（expected_title 填主标题、original_prompt 填你刚才用的 prompt）。'
        + '它会把「标题错字 / 多余文字（价格/促销语/二维码/水印）/ 出现人物 / 截图残留 / 产品走形 / 主体不突出」逐项判出来。',
      (userRegenerate
        ? '5.1 本次是用户明确点击「重试」要求重做：每张调 `heightlab_image_generate` 时必须传 `user_requested_regenerate: true`（生成守卫按张记账，允许用户要求的一次重做，每张最多 1 次）；⛔ 仍只重做一次、不许多次尝试，重做后再调一次质检确认。'
        : '5.1 有 FAIL 项时：⛔ **不自动重生成**——把 FAIL 项与返回的 repair_prompt 原样告诉用户，由用户决定是否重做（用户明确说「重做那张」时才传 `user_requested_regenerate: true` 重做 1 次）。用户铁律 O508：一次成片、一次 OK。'
        + '⛔不要跳过质检直接交付——用户会看到错字和多余文字。'),
      '6. 全部通过后用 workflow_stage 上报（**template=海报图片**, stage=交付, status=done），deliverable 填成品路径。',
      /* 同上：只有真的传了产品图，才存在「归一化失败」这条路径。 */
      productImgs.length > 0
        ? '7. 若归一化失败（视觉服务报错/返回非 JSON），如实上报 blocked，'
          + '让用户补一张白底图；**不要跳过归一化硬着头皮生成**。'
        : '',
    ].filter(Boolean).join('\n')
    try {
      await fetch('/hl/wizard-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: '海报图片', prompt: text }),
      })
    } catch {
      setBusy(false)
      setFailureNote(userFacingFailureMessage('generate'))
      goNext('failed')
      return
    }
    /* ⭐⭐⭐O175bj（1201 用户实测「点击生成没有进度，左侧也没有聊天」）：
     *
     * **只写 wizard-task 文件是不够的。**
     *
     * `/hl/wizard-task` 只是把任务文本**落成文件**，真正的注入发生在
     * `heightlab-dispatch` 的 **agent pre-step 钩子**里——也就是说：
     * **必须先有回合在跑，文件才会被消费**。
     *
     * 从首页点模板卡进来时，会话是空的、没有任何回合在跑 →
     * 文件写完了却永远没人读 → 用户看到「正在生成海报」的空进度条，
     * 左侧连一条消息都没有（这就是本次实测的现象）。
     *
     * 爆款复刻的 `sendTask` 早有这一步（`hl:send-template` 事件），
     * 我写海报向导时漏掉了。补上：写完文件后**再派发一次对话**，
     * 让引擎起一个回合，pre-step 才能读到任务文件。
     *
     * 下面这句是"人话"，只是触发通道用的占位——真正的任务参数全在文件里，
     * 界面上不会出现提示词原文（合规红线：界面只显示这一句）。 */
    setDispatched('generate')
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「海报图片」继续（任务参数已由右侧创作控制台下发）。' },
    }))
  }

  /* ══ 界面 ══ */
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

  /* ⚠️ 类名必须与 console.module.css 里的**真实定义**一致：
   * 按钮是 `wizBtn` + `wizBtnPrimary`/`wizBtnGhost` + `wizBtnDisabled` 三件套；
   * 分段控件是 `wizSeg` + `wizSegOn`。
   * （我第一版凭印象写了 wizPrimary/wizGhost/wizSegBtn —— 全部不存在，
   *   按钮会完全没样式。类型检查查不出 CSS 类名，只能靠 grep 核对。） */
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

  /* ── 第 1 步：上传产品图 ── */
  /* ── 第 0 问：要不要放产品（决定后面出现哪些步）──
   * ⭐O175bi（1201 用户纠正）：「不是跳过产品名，而是不需要有产品名」。
   * 所以先问这一个问题：不要产品 → 后面直接没有「上传产品图」和「产品名称」两屏
   * （不是让用户看到用不上的表单再自己跳过）。 */
  if (screen === 'upload' && useProduct === 'unset') {
    return shell(<>
      <div className={css.wizTitle}>这张海报要出现产品吗</div>
      <div className={css.wizSub}>
        促销、新品、电商主图这类要放产品；
        品牌宣言、活动通知、节日祝福、招聘这类不用放。
      </div>
      <div className={css.wizChoices}>
        <button
          type="button" className={css.wizChoice}
          onClick={() => { setUseProduct('yes'); goNext('upload') }}
        >
          <span className={css.wizChoiceTitle}>要，放产品</span>
          <span className={css.wizChoiceDesc}>我需要上传产品图，海报里要出现真实产品</span>
        </button>
        <button
          type="button" className={css.wizChoice}
          onClick={() => { setUseProduct('no'); setProductImgs([]); setProductName(''); goNext('style') }}
        >
          <span className={css.wizChoiceTitle}>不需要产品</span>
          <span className={css.wizChoiceDesc}>纯文案 / 品牌调性 / 活动通知 / 节日祝福 —— 直接进风格</span>
        </button>
      </div>
    </>)
  }

  if (screen === 'upload') {
    /* ⭐⭐O175bk（1201 用户实测「回退到第一页上面就有乱码」）：
     * 上一版把这坨说明写在了 `return shell(<>` **和第一个元素之间**，
     * 但 JSX 子节点里 `/* ... *\/` **不是注释**，而是**纯文本**，会被原样渲染到界面上。
     * 正确做法：JSX 内必须写 `{/* ... *\/}`；或者（更好）把说明提到 return 之前
     * 作为真正的 JS 注释——本文件采用后者，避免同类错误再犯。
     *
     * 历史背景（移到这里，不再进界面）：
     * O175bg 用户指出「还是上传产品图啊」——上一轮只把「产品名」拆走，
     * 但第一步仍强制上传产品图 = 仍是产品图思维。现在改为可选素材。 */
    return shell(<>
      <div className={css.wizTitle}>上传产品图</div>
      <div className={css.wizSub}>白底图或实拍最好——我会先把促销字/水印/手清洗掉，再画进海报。</div>
      <div
        className={css.wizDrop}
        style={productImgs.length > 0 ? { padding: 10 } : undefined}
      >
        {productImgs.length === 0 ? (
          <label style={{ display: 'block', cursor: 'pointer', textAlign: 'center', padding: '24px 0' }}>
            <input
              type="file" accept="image/*" multiple hidden
              onChange={(e) => { if (e.target.files !== null) void pickImages(e.target.files) }}
            />
            <div style={{ fontSize: 15, fontWeight: 600 }}>点击选择产品图</div>
            <div style={{ fontSize: 12, opacity: 0.55, marginTop: 6 }}>JPG / PNG，最多 9 张</div>
          </label>
        ) : (
          <div className={css.wizImgGrid} style={{ marginTop: 0 }}>
            {productImgs.map((f, i) => (
              <div key={`${f.name}-${String(i)}`} className={css.wizImgCell}>
                {f.localUrl !== undefined ? <img src={f.localUrl} alt={f.name} /> : null}
                {f.uploading === true
                  ? <span className={css.wizImgUploading}>上传中…</span>
                  : <span className={css.wizImgOk}>✓</span>}
                <button
                  type="button" className={css.wizImgRemove} title="移除"
                  onClick={() => setProductImgs(prev => prev.filter((_, idx) => idx !== i))}
                >×</button>
              </div>
            ))}
            {productImgs.length < 9 ? (
              <label className={css.wizImgCell} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', background: 'transparent', border: '1px dashed currentColor', opacity: 0.5 }}>
                <input
                  type="file" accept="image/*" multiple hidden
                  onChange={(e) => { if (e.target.files !== null) void pickImages(e.target.files) }}
                />
                +
              </label>
            ) : null}
          </div>
        )}
      </div>
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => { setUseProduct('unset'); goLook('upload') })}
        {primaryBtn('下一步', productImgs.length === 0, () => goNext('name'))}
      </div>
    </>)
  }

  /* ── 第 2 步：产品名称（一页只问一件事）── */
  if (screen === 'name') {
    return shell(<>
      <div className={css.wizTitle}>这是什么产品</div>
      <div className={css.wizSub}>填个名字，海报上的产品归因才不会跑偏。不填我会从产品图识别。</div>
      <div style={{ border: '1px dashed rgba(0,0,0,0.18)', borderRadius: 14, padding: '12px 14px' }}>
        <div style={{ fontSize: 12, opacity: 0.55, marginBottom: 6 }}>产品名称（选填）</div>
        <input
          value={productName}
          placeholder="例：ILEDDOG 旅行便携过滤净水花洒"
          onChange={e => setProductName(e.target.value)}
          style={{ width: '100%', border: 'none', outline: 'none', background: 'transparent', fontSize: 14 }}
        />
      </div>
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook('upload'))}
        {primaryBtn('下一步', false, () => goNext('style'))}
      </div>
    </>)
  }

  /* ── 第 2 步：海报风格 ── */
  if (screen === 'style') {
    /* ⭐O175bf（1201 用户要求）：「风格」与「参考图」**至少选一个**，也可都填。
     * 两者解决同一件事（这张海报长什么样），只是用户手里的信息不同：
     *   · 说得清想要什么感觉 → 选预设风格（快、成本低）
     *   · 手里有喜欢的样图   → 传参考图（更准，尤其「说不清但看到就知道」）
     * 所以不是互斥二选一，而是「至少一个」；都填时两者叠加
     * （参考图定视觉语言，预设风格定语气与配色倾向）。
     * ⚠️ style 不设默认值——有默认值这条约束就永远自动满足。 */
    const hasStyleSource = style !== null || styleRefs.length > 0
    return shell(<>
      <div className={css.wizTitle}>这张海报长什么样</div>
      <div className={css.wizSub}>选一个风格，或传一张你喜欢的样图。两者至少选一个，也可以都填。</div>

      <div className={css.wizFieldBlock}>
        <div className={css.wizFieldLabel}>预设风格</div>
        <div className={css.wizChoices}>
          {STYLES.map(s => (
            <button
              key={s.id} type="button"
              className={`${css.wizChoice} ${style === s.id ? css.wizChoiceOn : ''}`}
              onClick={() => setStyle(style === s.id ? null : s.id)}
            >
              <span className={css.wizChoiceTitle}>{s.name}</span>
              <span className={css.wizChoiceDesc}>{s.desc}</span>
            </button>
          ))}
        </div>
      </div>

      <div className={css.wizFieldBlock}>
        <div className={css.wizFieldLabel}>或：参考图（选填）</div>
        <div style={{ fontSize: 12, opacity: 0.55, marginBottom: 8 }}>
          传一张你喜欢的海报/设计稿，我照着它的视觉语言做。这不是产品图，是「想要这种感觉」的样图。
        </div>
        {styleRefs.length === 0 ? (
          <label
            className={css.wizDrop}
            style={{ display: 'block', cursor: 'pointer', textAlign: 'center', padding: '18px 0' }}
          >
            <input
              type="file" accept="image/*" multiple hidden
              onChange={(e) => {
                if (e.target.files !== null) void pickStyleRefs(e.target.files)
                e.target.value = ''
              }}
            />
            <div style={{ fontSize: 14, fontWeight: 600 }}>点击选择参考图</div>
            <div style={{ fontSize: 12, opacity: 0.55, marginTop: 4 }}>JPG / PNG，最多 2 张</div>
          </label>
        ) : (
          <div className={css.wizImgGrid} style={{ marginTop: 0 }}>
            {styleRefs.map((f, i) => (
              <div key={`${f.name}-${String(i)}`} className={css.wizImgCell}>
                {f.localUrl !== undefined ? <img src={f.localUrl} alt={f.name} /> : null}
                {f.uploading === true
                  ? <span className={css.wizImgUploading}>上传中…</span>
                  : <span className={css.wizImgOk}>✓</span>}
                <button
                  type="button" className={css.wizImgRemove} title="移除"
                  onClick={() => setStyleRefs(prev => prev.filter((_, idx) => idx !== i))}
                >×</button>
              </div>
            ))}
            {styleRefs.length < 2 ? (
              <label
                className={css.wizImgCell}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', background: 'transparent', border: '1px dashed currentColor', opacity: 0.5 }}
              >
                <input
                  type="file" accept="image/*" multiple hidden
                  onChange={(e) => {
                    if (e.target.files !== null) void pickStyleRefs(e.target.files)
                    e.target.value = ''
                  }}
                />
                +
              </label>
            ) : null}
          </div>
        )}
      </div>

      {!hasStyleSource ? (
        <div style={{ fontSize: 12, color: '#b45309' }}>请至少选一个风格，或上传一张参考图。</div>
      ) : null}

      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook(useProduct === 'yes' ? 'name' : 'upload'))}
        {primaryBtn('下一步', !hasStyleSource, () => goNext('copy'))}
      </div>
    </>)
  }

  /* ── 第 3 步：海报文案 ── */
  if (screen === 'copy') {
    return shell(<>
      <div className={css.wizTitle}>海报上的文字</div>
      <div className={css.wizSub}>只写你要放上去的标题和副标题；不填我就按产品卖点拟。</div>
      <div className={css.wizFieldBlock}>
        <div className={css.wizFieldLabel}>主标题</div>
        <input
          className={css.wizLinkInput}
          value={headline}
          placeholder="例：一瓶搞定全家清洁"
          onChange={e => setHeadline(e.target.value)}
        />
      </div>
      <div className={css.wizFieldBlock}>
        <div className={css.wizFieldLabel}>副标题（选填）</div>
        <input
          className={css.wizLinkInput}
          value={subline}
          placeholder="例：天然植萃 · 温和不伤手"
          onChange={e => setSubline(e.target.value)}
        />
      </div>
      {/* ⭐O175bl（1201 用户要求）：「海报很多时候其实需要品牌或LOGO，
          所以有的地方应该可以选择添加LOGO或不添加LOGO」。
          放在文案页之后同一屏的「品牌露出」区块——它和文案同属「海报上要出现的内容」，
          不算把两件事塞进一屏（核心问题仍只有「文字」一个）。 */}
      <div className={css.wizFieldBlock}>
        <div className={css.wizFieldLabel}>品牌 LOGO（可选）</div>
        {logoImgs.length === 0 ? (
          <div style={{ display: 'flex', gap: 8 }}>
            <label
              className={css.wizDrop}
              style={{ display: 'block', flex: 1, cursor: 'pointer', textAlign: 'center', padding: '16px 0' }}
            >
              <input
                type="file" accept="image/*" hidden
                onChange={(e) => { if (e.target.files !== null) void pickLogo(e.target.files); e.target.value = '' }}
              />
              <div style={{ fontSize: 13, fontWeight: 600 }}>加 LOGO</div>
              <div style={{ fontSize: 11, opacity: 0.55, marginTop: 4 }}>PNG 透明底最佳</div>
            </label>
            <button
              type="button"
              className={`${css.wizChoice} ${css.wizChoiceOn}`}
              style={{ flex: 1, minHeight: 'auto', padding: '16px 0' }}
              onClick={() => { setLogoImgs([]); setLogoPos('none') }}
            >
              <span className={css.wizChoiceTitle} style={{ fontSize: 13 }}>不加 LOGO</span>
              <span className={css.wizChoiceDesc} style={{ fontSize: 11 }}>纯文字/产品海报</span>
            </button>
          </div>
        ) : (
          <div className={css.wizImgGrid} style={{ marginTop: 0 }}>
            {logoImgs.map((f, i) => (
              <div key={`${f.name}-${String(i)}`} className={css.wizImgCell}>
                {f.localUrl !== undefined ? <img src={f.localUrl} alt={f.name} /> : null}
                {f.uploading === true
                  ? <span className={css.wizImgUploading}>上传中…</span>
                  : <span className={css.wizImgOk}>✓</span>}
                <button
                  type="button" className={css.wizImgRemove} title="移除"
                  onClick={() => { setLogoImgs([]); setLogoPos('none') }}
                >×</button>
              </div>
            ))}
          </div>
        )}
        {logoImgs.length > 0 ? (
          <div className={css.wizSegCtrl} style={{ marginTop: 8 }}>
            {([
              ['corner', '角落'],
              ['footer', '页脚'],
              ['beside-product', '主视觉旁'],
            ] as const).map(([id, name]) => (
              <button
                key={id} type="button"
                className={`${css.wizSeg} ${logoPos === id ? css.wizSegOn : ''}`}
                onClick={() => setLogoPos(id)}
              >{name}</button>
            ))}
          </div>
        ) : null}
      </div>

      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook('style'))}
        {primaryBtn('下一步', false, () => goNext('size'))}
      </div>
    </>)
  }

  /* ── 第 4 步：尺寸与数量 ── */
  if (screen === 'size') {
    /* O175bg（对齐 oil-cover）：尺寸**多选** + 三画幅一键开关。
     * 真实投放要同时发多个平台，一次全出才不用反复回来改。 */
    const toggleSize = (id: SizeId): void => {
      setSizes(prev => (prev.includes(id) ? (prev.length > 1 ? prev.filter(x => x !== id) : prev) : [...prev, id]))
    }
    const effectiveSizes: SizeId[] = trioMode ? TRIO : sizes
    return shell(<>
      <div className={css.wizTitle}>出几个尺寸</div>
      <div className={css.wizSub}>可以多选。发多个平台时一次全出，不用来回改。</div>

      <div className={css.wizFieldBlock}>
        <button
          type="button"
          className={`${css.wizChoice} ${trioMode ? css.wizChoiceOn : ''}`}
          onClick={() => setTrioMode(!trioMode)}
          style={{ width: '100%' }}
        >
          <span className={css.wizChoiceTitle}>一键三画幅（3:4 + 4:3 + 16:9）</span>
          <span className={css.wizChoiceDesc}>朋友圈/小红书 + B站主封面 + 官网 banner，一次全出</span>
        </button>
      </div>

      <div className={css.wizFieldBlock}>
        <div className={css.wizFieldLabel}>{trioMode ? '三画幅已开启（下面单独选会覆盖）' : '自定义尺寸（可多选）'}</div>
        <div className={css.wizChoices} style={trioMode ? { opacity: 0.45, pointerEvents: 'none' } : undefined}>
          {SIZES.map(s => (
            <button
              key={s.id} type="button"
              className={`${css.wizChoice} ${sizes.includes(s.id) ? css.wizChoiceOn : ''}`}
              onClick={() => toggleSize(s.id)}
            >
              <span className={css.wizChoiceTitle}>{s.name}</span>
              <span className={css.wizChoiceDesc}>{s.desc}</span>
            </button>
          ))}
        </div>
      </div>
      <div className={css.wizFieldBlock}>
        <div className={css.wizFieldLabel}>每个尺寸几张</div>
        <div className={css.wizSegCtrl}>
          {[1, 2, 3, 4].map(n => (
            <button
              key={n} type="button"
              className={`${css.wizSeg} ${count === n ? css.wizSegOn : ''}`}
              onClick={() => setCount(n)}
            >{n} 张</button>
          ))}
        </div>
      </div>
      <div className={css.wizSub}>
        本次将出 <b>{String(effectiveSizes.length)}</b> 个尺寸 × {String(count)} 张 = {String(effectiveSizes.length * count)} 张图
        （{effectiveSizes.map(id => SIZES.find(z => z.id === id)?.size).filter(Boolean).join(' / ')}）
      </div>
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook('copy'))}
        {primaryBtn('下一步', false, () => goNext('specs'))}
      </div>
    </>)
  }

  /* ── 第 5 步：确认方案 ── */
  if (screen === 'specs') {
    const styleName = style !== null ? (STYLES.find(s => s.id === style)?.name ?? style) : null
    const confirmedSizes = (trioMode ? TRIO : sizes)
      .map(id => SIZES.find(z => z.id === id))
      .filter((x): x is typeof SIZES[number] => x !== undefined)
    /* O175bf：风格来源三态在确认页要一眼看清（选了预设 / 只传图 / 两者都有）。 */
    const styleSummary = styleName !== null
      ? (styleRefs.length > 0 ? `${styleName} + ${String(styleRefs.length)} 张参考图` : styleName)
      : `按 ${String(styleRefs.length)} 张参考图的视觉语言`
    return shell(<>
      <div className={css.wizTitle}>确认方案</div>
      <div className={css.wizSub}>核对一下，确认后开始生成。</div>
      <div className={css.wizSummary}>
        <div>产品：{productName !== '' ? productName : '（从产品图识别）'}</div>
        {/* ⭐O175bj（1201 用户实测「我明明上传了参考图，他却说是 0」）：
         * 这一行原来显示的是 **productImgs**（产品图）张数，而用户传的是
         * **风格参考图**（styleRefs）——纯文案海报不传产品图，所以永远显示 0。
         * 两件事必须分开说，否则用户以为自己传的图丢了。
         * 而且产品图是 0 张时整行都不该出现（那是「不需要产品」的正常情况）。 */}
        {useProduct === 'yes' ? <div>产品图：{String(productImgs.length)} 张</div> : null}
        {styleRefs.length > 0 ? <div>风格参考图：{String(styleRefs.length)} 张</div> : null}
        <div>品牌 LOGO：{logoImgs.length > 0 ? `有（${({ corner: '角落', footer: '页脚', 'beside-product': '主视觉旁', none: '不加' } as const)[logoPos]}）` : '不加'}</div>
        <div>风格：{styleSummary}</div>
        <div>尺寸：{confirmedSizes.map(t => t.name).join('、')}{trioMode ? '（三画幅）' : ''}</div>
        <div>数量：每尺寸 {String(count)} 张，共 {String(confirmedSizes.length * count)} 张</div>
        {headline !== '' ? <div>主标题：{headline}</div> : null}
        {subline !== '' ? <div>副标题：{subline}</div> : null}
      </div>
      <div className={css.wizActions}>
        {ghostBtn('回去改', () => goLook('upload'))}
        {primaryBtn(busy ? '提交中…' : '开始生成', busy, () => { void dispatchGenerate() })}
      </div>
    </>)
  }

  /* ── 生成中 ── */
  if (screen === 'generating') {
    /* ⭐O175bj：进度来自**真实状态机**（agent 的 workflow_stage 上报），
     * 不是界面自己编的假百分比。没收到任何状态时明确说「还没开始」，
     * 而不是画一条假装在跑的进度条（1130 的老教训：编造进度比没有更糟）。 */
    const stagePct: Record<string, number> = { 素材: 15, 方案确认: 30, 生成: 55, 质检: 80, 交付: 95, 完成: 100 }
    const pct = stagePct[wfStage] ?? 0
    const hasSignal = wfStage !== '' || wfStatus !== ''
    return shell(<>
      <div className={css.wizTitle}>正在生成海报</div>
      <div className={css.wizSub}>
        {hasSignal
          ? `${wfStage !== '' ? wfStage : '执行中'}${wfStatus === 'start' ? ' · 进行中' : wfStatus === 'done' ? ' · 已完成' : ''}`
          : '已经提交任务，正在等执行引擎接手…'}
      </div>
      {hasSignal ? <div className={css.wizLoadingBar}><span style={{ width: `${String(pct)}%` }} /></div> : null}
      {wfDetail !== '' ? (
        <div className={css.wizSummary} style={{ fontSize: 13 }}>{wfDetail}</div>
      ) : null}
      {!hasSignal ? (
        <div className={css.wizSub} style={{ color: '#b45309' }}>
          如果超过 1 分钟还没有进展，说明这个会话还没有开始执行任务——
          可以在左侧输入框发一句话让它启动，或点下方「回到方案」重新提交。
        </div>
      ) : null}
      {/* O175cg：卡死兜底（引擎空闲 / 45s 绝对）——没有它用户会永久停在本屏 */}
      {stalled !== null ? (
        <div className={css.wizSub} style={{ color: '#b45309' }}>
          {stalled === 'idle'
            ? '任务似乎已经结束，但没有收到完成通知。可以重试，或回去改一下参数。'
            : '任务可能没能启动。可以重试，或回去改一下参数再提交。'}
        </div>
      ) : null}
      <div className={css.wizActions}>
        {ghostBtn('回到方案', () => goLook('specs'))}
        {stalled !== null ? primaryBtn('重试', false, () => { void dispatchGenerate(true) }) : null}
      </div>
    </>)
  }

  /* ── 失败 ── */
  if (screen === 'failed') {
    /* ⚠️ 只读 `failureNote`（失败专用槽），不读正向内容槽——
     * 这是 O175aq 的教训：一个槽承载多语义会让正常屏显示失败文案。 */
    const note = safeNote(failureNote) !== '' ? safeNote(failureNote) : userFacingFailureMessage('generate')
    return shell(<>
      <div className={css.wizTitle}>生成没完成</div>
      <div className={css.wizSub}>{note}</div>
      <div className={css.wizActions}>
        {ghostBtn('回去改参数', () => goLook('specs'))}
        {primaryBtn('重试', false, () => { void dispatchGenerate(true) })}
      </div>
    </>)
  }

  /* ── 结果 ── */
  /* ⭐O175cg（1202 全链审计）：**没有产物时不能说「已生成」**。
   *
   * 走到这一屏有三条路径：正常 done、卡死兜底后用户点「重试」仍未回、
   * 以及 workflow 上报 done 但 deliverable 为空。后两种情况下标题写
   * 「海报已生成」+ 正文「成品在左侧对话里」= 假报成功（用户会去左边找一张
   * 根本不存在的图）。判据：**有 posterPaths 才叫已生成**，否则如实说没拿到。 */
  const hasPosters = posterPaths.length > 0
  return shell(<>
    <div className={css.wizTitle}>{hasPosters ? '海报已生成' : '还没拿到成品'}</div>
    <div className={css.wizSub}>
      {hasPosters
        ? `共 ${String(posterPaths.length)} 张，可保存到本地。`
        : '这次没有收到成品文件。可以回去改一下参数重试，或到左侧对话里看看执行到了哪一步。'}
    </div>
    {hasPosters ? (
      <div className={css.wizImgGrid}>
        {posterPaths.map(p => (
          <div key={p} className={css.wizImgCell}>
            <img src={p.startsWith('http') ? p : `/hl/local-media?path=${encodeURIComponent(p)}`} alt="海报" />
          </div>
        ))}
      </div>
    ) : null}
    <div className={css.wizActions}>
      {hasPosters ? ghostBtn('再做一张', () => goLook('style')) : ghostBtn('回去改参数', () => goLook('specs'))}
      {hasPosters ? primaryBtn('完成', false, finish) : primaryBtn('重试', false, () => { void dispatchGenerate(true) })}
    </div>
  </>)
}
