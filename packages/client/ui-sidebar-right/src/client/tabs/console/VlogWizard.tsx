/**
 * VlogWizard —— Vlog（Vox 风格信息解说）模板 Agent 的向导（O175cs，1202）。
 *
 * ## 这是「模板 Agent」的第 5 个样本（视频类第 4 个，视频类收口）
 * 复刻 → 海报 → 带货 → 口播 → **Vlog**。
 *
 * ## ⚠️ 先搞清楚「Vlog」在这个模板里指什么
 * 本模板 = **Vox 风格的信息解说视频**（快节奏悬念纪录片式），
 * **不是**「生活记录随手拍」。
 * | | Vlog（本模板） | 口播 | 带货 |
 * |---|---|---|---|
 * | 画面 | 信息图式（时间线/地图/对比/因果机构） | 一个人讲话 | 多镜头演示 |
 * | 素材 | **不需要任何上传** | 人物形象 | 产品图 |
 * | 版式 | **16:9 横屏**（固定） | 竖/横皆可 | 竖屏为主 |
 *
 * ## 三个字段是**派生关系**，不是各写各的
 * ```
 * 原文（逐字）→ 字数（去标点空白）→ 秒数（÷6）
 *   → 镜头（目标终帧规范）
 *     → 动作（**只依据同段镜头**，3~5 个节拍）
 *     → 音频（与关键动作同步）
 * ```
 * ⛔ 动作不得引入镜头里不存在的人物/文字/道具/场景（本模板最容易出的错）。
 *
 * ## 确定性下沉
 * 「字数 → 秒数」是**完全确定的**，交给模型算必出错（把标点算进字数、
 * 除错、分段后总和对不上原文）。所以下沉为工具 `heightlab_vlog_plan`：
 * ①换算 ②校验「各段字数之和 == 全文有效字数」（防漏段/重复归属）。
 * 分段本身是语义判断，仍由模型做。
 *
 * ## 已内嵌的既有教训
 * 读 deliverable / 结果页分支 / stalled 兜底 / 重试刷派发时刻 /
 * 每条 workflow_stage 带 template / copy_draft 回传 / 快照走 draft 包装。
 */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import css from './console.module.css'
import {
  WizardShell, useWizardSnapshot,
  safeNote, userFacingFailureMessage, isDeliverableReady,
} from './wizardKit.tsx'
import type { TemplateWizardProps } from './ReplicationWizard.tsx'

/* ════════ 一、业务配置 ════════ */

type Screen =
  | 'script' | 'style' | 'duration' | 'specs'
  | 'planning' | 'generating' | 'failed' | 'result'

const LABELS: Partial<Record<Screen, string>> = {
  script: '脚本文案',
  style: '画面风格',
  duration: '目标时长',
  specs: '确认分段',
  planning: '拆分与换算',
  generating: '生成中',
  failed: '失败',
  result: '结果',
}

const TRANSIENT: Screen[] = ['planning', 'generating']

/** 画面风格（Vox 系列的几种典型视觉语言）。 */
const STYLES = [
  { id: 'editorial', name: '纪录片编辑感', desc: '档案照片 + 大字标牌，最有 Vox 味' },
  { id: 'data', name: '数据可视化', desc: '图表/计数器/时间线为主' },
  { id: 'metaphor', name: '隐喻装置', desc: '天平/轨道/骨牌等实体化比喻' },
  { id: 'map', name: '地图与空间', desc: '地理视角，适合讲区域/迁移/布局' },
] as const
type StyleId = (typeof STYLES)[number]['id']

/** 目标时长（分段数会围绕它规划，但**以完整视觉单元为准**）。 */
const DURATIONS = [
  { id: '30', name: '30 秒', desc: '约 4~7 镜' },
  { id: '60', name: '60 秒', desc: '约 8~14 镜（默认档）' },
  { id: '90', name: '90 秒', desc: '约 12~20 镜' },
] as const
type DurationId = (typeof DURATIONS)[number]['id']

const SNAP_VERSION = 1

interface VlogSnapshot {
  v: number
  screen: Screen
  script: string
  style: StyleId
  duration: DurationId
  /** AI 产出的分段方案摘要（原文/字数/秒数/镜头），用户可编辑。 */
  planDraft: string
  deliverable: string | null
  failureNote: string
  visited: Screen[]
}

/* ════════ 二、组件 ════════ */

export function VlogWizard(props: TemplateWizardProps): ReactNode {
  const { sessionId, onExit, onClose, freshEntry } = props
  const finish = onClose ?? onExit

  const [screen, setScreen] = useState<Screen>('script')
  const [progressScreen, setProgressScreen] = useState<Screen>('script')
  const [script, setScript] = useState('')
  const [style, setStyle] = useState<StyleId>('editorial')
  const [duration, setDuration] = useState<DurationId>('60')
  const [planDraft, setPlanDraft] = useState('')
  const [deliverable, setDeliverable] = useState<string | null>(null)
  const [failureNote, setFailureNote] = useState('')
  const [visited, setVisited] = useState<Screen[]>(['script'])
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

  const ORDER: Screen[] = ['script', 'style', 'duration', 'specs', 'result']
  const navSeq: Screen[] = [...ORDER]
  const navIdx = navSeq.indexOf(screen)
  const isLookingBack = screen !== progressScreen
  const walkedAll = ORDER.every(s => visited.includes(s))
  const totalSteps = walkedAll ? navSeq.length : ORDER.length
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
        const snap = ((j.draft ?? {}) as { hlVlogWizard?: VlogSnapshot }).hlVlogWizard
        if (!alive) return
        const wf = j.workflow ?? null
        const wfIsOurs = typeof wf?.template === 'string' && /Vlog/i.test(wf.template)

        if (snap === undefined || snap.v !== SNAP_VERSION) {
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
        if (typeof snap.script === 'string') setScript(snap.script)
        if (STYLES.some(x => x.id === snap.style)) setStyle(snap.style)
        if (DURATIONS.some(x => x.id === snap.duration)) setDuration(snap.duration)
        if (typeof snap.planDraft === 'string') setPlanDraft(snap.planDraft)
        if (typeof snap.deliverable === 'string') setDeliverable(snap.deliverable)
        if (typeof snap.failureNote === 'string') setFailureNote(snap.failureNote)
        if (Array.isArray(snap.visited)) {
          setVisited(snap.visited.filter((s): s is Screen => ORDER.includes(s) || TRANSIENT.includes(s)))
        }
        const restored = TRANSIENT.includes(snap.screen) ? (snap.visited?.at(-1) ?? 'script') : snap.screen
        setScreen(restored)
        setProgressScreen(restored)
      } catch { /* ignore: 宿主未就绪/无快照（预期路径） */ }
      if (alive) setHydrated(true)
    })()
    return () => { alive = false }
  }, [sessionId, freshEntry])

  /* ══ 快照落盘 ══ */
  const snapshot: Record<string, unknown> = {
    hlVlogWizard: {
      v: SNAP_VERSION, screen, script, style, duration, planDraft, deliverable, failureNote, visited,
    } satisfies VlogSnapshot,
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
        /* 成片路径——必须读（O175ci 教训） */
        const d = k('deliverable')
        if (typeof d === 'string' && d.trim() !== '') setDeliverable(d.trim())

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

  /* ══ 派发①：拆分脚本 + 换算时长 + 出三段式提示词（只出方案，不生成画面）══ */
  const dispatchPlan = async (): Promise<void> => {
    setBusy(true)
    setFailureNote('')
    dispatchTimeRef.current = Date.now() - 5000
    dispatchedRef.current = 'plan'
    setDispatched('plan')
    goNext('planning')

    const styleName = STYLES.find(s => s.id === style)?.name ?? style
    const durName = DURATIONS.find(d => d.id === duration)?.name ?? `${duration} 秒`

    const text = [
      '【模板创作任务】Vlog 视频 · 拆分与换算（Vox 风格信息解说）',
      '（执行前先读章程 skill：`heightlab-agent-vlog`。读不到就如实说明，不要凭猜测执行）',
      '',
      `画面风格：**${styleName}**｜目标时长：**${durName}**｜版式：**16:9 横屏（固定）**`,
      '',
      '【完整脚本（原文，逐字保留，⛔ 不许改写不概括）】',
      script.trim(),
      '',
      '执行要求（这一步**只出分段方案与三段式提示词，禁止生成任何画面/视频，禁止扣费调用**）：',
      '1. **按「完整视觉单元」分段，⛔ 不要按句子机械切**：',
      + '优先合并同一人物/地点/时间段连续动作、同一结论的背景原因结果、能放进同一时间轴/地图/对比的多个阶段；',
      + '只在人物/地点/时代/论证方向真正变化、或关键元素超过约 5 个导致画面读不懂时才切镜。',
      '2. ⭐**必须先调 `heightlab_vlog_plan`**（工具，不是你自己算）：把完整脚本与分段原文交给它，',
      + '它会按每秒 6 个中文字符（不计空白与标点）算出每段字数与秒数，',
      + '并**校验各段字数之和是否等于全文有效字数**——不等就是漏段或重复归属，必须修到它报「覆盖完整」。',
      + '⛔ 不要自己心算字数与秒数（实测会错：把标点算进去、除错、总和对不上）。',
      '3. 每段产出**三个字段**（严格派生，不是各写各的）：',
      + '① `镜头:` —— 目标终帧规范：背景环境与核心道具 → 核心主体的位置/比例/朝向 → '
        + '辅助元素在前中后景（或时间线）的关系 → 可供动作依次揭示的顺序 → 一种主导机位路径与最终落点；'
        + '16:9 居中安全区。写完必须能用一句话说明元素之间的关系，说明不了就拆段。',
      + '② `动作:` —— **只依据同段镜头**，一镜到底，按秒数安排 3~5 个节拍'
        + '（<5s→3 个 / 5~8s→3~4 个 / >8s→最多 5 个）。'
        + '⛔**动作里出现的人物、文字、道具、场景必须能在同段镜头里逐一找到**——不许凭空加。',
      + '③ `音频:` —— 与关键动作同步的配乐/音效氛围（元素落位时给重音），快节奏悬念纪录片气质。',
      '4. **文字与事实只能来自脚本**：只有脚本确实需要名称/年份/数字/标题时才放文字，'
        + '用中文引号标明必须准确出现的内容（如「一块写着"2026"的标牌」）；'
        + '⛔ 不许臆造 Logo、机构标识、新闻标题、统计数字、人物身份。',
      '5. **一次只突出一个关键信息**：信息密度靠多分几镜解决，⛔ 不靠一镜塞满。',
      '6. ⭐**必须调 `workflow_stage` 把分段方案回传**（右侧读取的唯一通道）：'
        + '`workflow_stage(action=update, template=Vlog视频, stage=分镜, status=done, '
        + 'copy_draft="<逐段：原文 | 字数 | 秒数 | 镜头 | 动作 | 音频>", detail="<N 镜 / 共 M 秒>")`'
        + '——不调这一步，右侧确认页永远是空的，用户点不了「开始生成」。',
      '7. 对话里只给一句人话摘要（几镜、多少秒、讲了什么），⛔ 不要把分段全文贴进对话。',
    ].filter(Boolean).join('\n')

    try {
      await fetch('/hl/wizard-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: 'Vlog · 拆分与换算', prompt: text }),
      })
    } catch { /* 宿主不在线 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「Vlog · 拆分与换算」继续（任务参数已由右侧创作控制台下发）。' },
    }))
    window.setTimeout(() => setBusy(false), 90_000)
  }

  /* ══ 派发②：开始生成 ══ */
  const dispatchGenerate = async (userRegenerate = false): Promise<void> => {
    setBusy(true)
    setFailureNote('')
    dispatchTimeRef.current = Date.now() - 5000
    dispatchedRef.current = 'generate'
    setDispatched('generate')
    setDeliverable(null)
    goNext('generating')

    const styleName = STYLES.find(s => s.id === style)?.name ?? style

    const text = [
      '【模板创作任务】Vlog 视频 · 开始生成',
      '（执行前先读章程 skill：`heightlab-agent-vlog`）',
      '',
      `画面风格：**${styleName}**｜版式：**16:9 横屏**`,
      planDraft.trim() !== '' ? `【已确认的分段方案（逐段：原文/字数/秒数/镜头/动作/音频）】\n${planDraft.trim()}` : '',
      '',
      '执行要求（严格按顺序）：',
      '1. ⭐**第一个动作**先调 `workflow_stage`（template=Vlog视频, action=update, stage=生成, status=start）'
        + '——右侧靠它判断任务真的启动了；漏调=界面只能等 45 秒兜底。',
      '2. 按方案逐段调 `heightlab_video_generate` 生成画面。每段一次独立调用，'
        + '**每段 prompt 必须是该段自己的「镜头 + 动作」**，⛔ 不要把所有段塞进一个 prompt。',
      '3. ⛔**动作不许越界**：该段动作里出现的人物/文字/道具必须能在同段镜头里找到；'
        + '如果发现动作引入了镜头没有的元素，先改动作而不是改镜头。',
      '4. 配音（有口播时）：声音必须用 `voice_studio`，⛔**禁止系统 TTS 冒充人声**。',
      '5. 每段生成完调 `workflow_stage`（template=Vlog视频, status=update, detail="第 N 段完成"）。',
      '6. 全部段落完成后调 `heightlab_video_assemble` 一次性拼接→混音→烧字幕→自检（不要手工拼 ffmpeg）。',
      '7. ⭐**交付必须回传成片路径**：`workflow_stage(template=Vlog视频, stage=交付, status=done, '
        + 'deliverable="<成片绝对路径>")` —— 不传这一项，右侧结果页永远拿不到视频。',
      '8. 生成完必须自检五项：字段对应（原文/字数/时长/镜头/动作无遗漏）／动作不越界／'
        + '画面可读（≤5 个关键元素）／文字准确无臆造／音频与画面长度差 < 0.5 秒。'
        + (userRegenerate
          ? '本次是用户明确点击「重试」要求重做：每段调 `heightlab_video_generate` 时必须传 `user_requested_regenerate: true`（生成守卫按段记账，允许用户要求的一次重做，每段最多 1 次）；⛔ 仍只重做一次、不许多次尝试。'
          : '有 FAIL **如实记录并直接交付**（⛔ 不自动重生成；用户铁律 O508：一次成片、一次 OK）。只有用户明确说「重做这一段」时才重做并传 `user_requested_regenerate: true`（每段最多 1 次）。'),
      '9. 任一环节失败：`workflow_stage(template=Vlog视频, status=blocked, detail="<人话原因+用户该做什么>")`，'
        + '⛔禁止静默降级。',
    ].filter(Boolean).join('\n')

    try {
      await fetch('/hl/wizard-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: 'Vlog · 开始生成', prompt: text }),
      })
    } catch { /* 宿主不在线 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「Vlog · 开始生成」继续（任务参数已由右侧创作控制台下发）。' },
    }))
    window.setTimeout(() => setBusy(false), 120_000)
  }

  /* ════════ 三、各屏 ════════ */

  /* ── 第 1 步：脚本文案 ── */
  if (screen === 'script') {
    const chars = script.replace(/[\s\p{P}]/gu, '').length
    const sec = Math.round((chars / 6) * 10) / 10
    return shell(<>
      <div className={css.wizTitle}>把要讲的内容贴进来</div>
      <div className={css.wizSub}>
        Vlog 是信息解说型视频：我会把这段文字拆成若干「看得见的画面」。
        不需要上传任何素材。
      </div>
      <div style={BOX}>
        <textarea
          rows={10}
          value={script}
          placeholder={'例：\n中国的光伏装机量在十年里涨了三十倍。这个速度背后，是成本下降了九成……'}
          onChange={e => setScript(e.target.value)}
          style={{ ...INP, resize: 'vertical', lineHeight: 1.7 }}
        />
      </div>
      {/* 实时字数与秒数（与工具同一算法：不计空白与标点，每秒 6 字） */}
      <div className={css.wizSub} style={{ color: chars === 0 ? undefined : '#0f766e' }}>
        {chars === 0
          ? '按每秒 6 个字估算时长'
          : `${String(chars)} 字 · 约 ${Number.isInteger(sec) ? String(sec) : sec.toFixed(1)} 秒（不含标点与空白）`}
      </div>
      <div className={css.wizActions}>
        {primaryBtn('下一步', chars < 20, () => goNext('style'))}
      </div>
      {chars > 0 && chars < 20 ? (
        <div className={css.wizSub} style={{ color: '#b45309' }}>太短了，至少写两句话（20 字以上）。</div>
      ) : null}
    </>)
  }

  /* ── 第 2 步：画面风格 ── */
  if (screen === 'style') {
    return shell(<>
      <div className={css.wizTitle}>画面往哪个方向做？</div>
      <div className={css.wizSub}>风格决定「用什么视觉系统承载信息」——这是 Vlog 最影响观感的一步。</div>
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
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook('script'))}
        {primaryBtn('下一步', false, () => goNext('duration'))}
      </div>
    </>)
  }

  /* ── 第 3 步：目标时长 ── */
  if (screen === 'duration') {
    return shell(<>
      <div className={css.wizTitle}>做多长？</div>
      <div className={css.wizSub}>
        时长只是轮廓——实际分段以「完整视觉单元」为准，我不会为了凑秒数硬切。
      </div>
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
        {ghostBtn('上一步', () => goLook('style'))}
        {primaryBtn('拆分并换算', false, () => { void dispatchPlan() })}
      </div>
    </>)
  }

  /* ── 拆分中（瞬时屏）── */
  if (screen === 'planning') {
    return shell(<>
      <div className={css.wizTitle}>正在拆分与换算</div>
      <div className={css.wizSub}>
        {wfStage !== '' ? `${wfStage}${wfDetail !== '' ? ` · ${wfDetail}` : ' · 进行中'}` : '已经提交，正在等执行引擎接手…'}
      </div>
      {stalled !== null ? (
        <div className={css.wizSub} style={{ color: '#b45309' }}>
          {stalled === 'idle'
            ? '任务似乎已经结束，但没有收到分段方案。可以重新拆分，或回去改一下脚本。'
            : '任务可能没能启动。可以重新拆分，或回去改一下参数再提交。'}
        </div>
      ) : null}
      <div className={css.wizActions}>
        {ghostBtn('回去改参数', () => goLook('duration'))}
        {stalled !== null ? primaryBtn('重新拆分', false, () => { void dispatchPlan() }) : null}
      </div>
    </>)
  }

  /* ── 第 4 步：确认分段（可编辑）── */
  if (screen === 'specs') {
    const canGenerate = planDraft.trim() !== '' && !busy
    return shell(<>
      <div className={css.wizTitle}>确认分段方案</div>
      <div className={css.wizSub}>
        {STYLES.find(s => s.id === style)?.name} · {DURATIONS.find(d => d.id === duration)?.name} · 16:9
      </div>
      {wfDetail !== '' ? (
        <div className={css.wizSummary} style={{ fontSize: 13 }}>{wfDetail}</div>
      ) : null}
      <div className={css.wizFieldLabel}>分段方案（可直接改）</div>
      <div style={BOX}>
        <textarea
          rows={10}
          value={planDraft}
          placeholder={planDraft === '' ? '方案还没回来。点「重新拆分」再试一次。' : ''}
          onChange={e => setPlanDraft(e.target.value)}
          style={{ ...INP, resize: 'vertical', lineHeight: 1.6 }}
        />
      </div>
      <div className={css.wizActions}>
        {ghostBtn('重新拆分', () => { void dispatchPlan() })}
        {ghostBtn('上一步', () => goLook('duration'))}
        {primaryBtn(busy ? '提交中…' : '开始生成', !canGenerate, () => { void dispatchGenerate() })}
      </div>
    </>)
  }

  /* ── 生成本身（瞬时屏）── */
  if (screen === 'generating') {
    return shell(<>
      <div className={css.wizTitle}>正在生成 Vlog</div>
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
  /* ⭐I10eu：没有成片时不许说「已生成」。 */
  const hasVideo = deliverable !== null && deliverable !== ''
  const videoUrl = hasVideo ? `/hl/local-media?path=${encodeURIComponent(deliverable)}` : undefined
  return shell(<>
    <div className={css.wizTitle}>{hasVideo ? 'Vlog 已生成' : '还没拿到成品'}</div>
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
    {!hasVideo && planDraft.trim() !== '' ? (
      <div className={css.wizSummary} style={{ fontSize: 13 }}>分段方案已保留，重试不用重拆。</div>
    ) : null}
    <div className={css.wizActions}>
      {hasVideo ? ghostBtn('再做一条', () => goLook('script')) : ghostBtn('回去改参数', () => goLook('specs'))}
      {hasVideo ? primaryBtn('完成', false, finish) : primaryBtn('重试', false, () => { void dispatchGenerate(true) })}
    </div>
  </>)
}
