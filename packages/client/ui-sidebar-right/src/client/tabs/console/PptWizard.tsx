/**
 * PptWizard —— PPT 一键生成模板 Agent 的向导（O175cv，1202）。
 *
 * ## 这是「模板 Agent」的第 8 个（最后一个）样本
 * 复刻 → 海报 → 带货 → 口播 → Vlog → 电商图 → 小红书 → **PPT**。8 个模板全部落地。
 *
 * ## 与其他模板的本质差异（⛔ 不要照抄）
 * | | PPT | 海报 | 小红书 |
 * |---|---|---|---|
 * | 产物 | **多页演示文稿**（有叙事顺序） | 单张 | 文案+配图 |
 * | 关键 | **叙事结构 + 每页只说一件事** | 视觉层级 | 内容有用 |
 * | 阅读场景 | **投影/全屏**（远距离、有时限） | 手机刷到 | 手机滑动 |
 *
 * **关键判断**：PPT 是**有顺序的叙事**。成本主要在「结构错了要重做」——
 * 所以本向导的核心设计是 **大纲必须先行确认**，不像其他模板那样填完就生成。
 *
 * ## 两个产物形态（必须如实告知）
 * · `演示文稿.html` —— 主产物，自包含单文件（离线、全屏播放、可分享）
 * · `*.pptx` —— 可选，需要 python-pptx（用户机器不一定有）
 * ⛔ 不要承诺「能在 PPT 里编辑」而实际只给 HTML。
 */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import css from './console.module.css'
import {
  WizardShell, useWizardSnapshot,
  safeNote, userFacingFailureMessage, isDeliverableReady,
} from './wizardKit.tsx'
import type { TemplateWizardProps } from '../console/ReplicationWizard.tsx'

/* ════════ 一、业务配置 ════════ */

type Screen =
  | 'brief' | 'length' | 'tone' | 'outline'
  | 'planning' | 'generating' | 'failed' | 'result'

const LABELS: Partial<Record<Screen, string>> = {
  brief: '讲给谁听',
  length: '讲多久',
  tone: '什么调性',
  outline: '确认大纲',
  planning: '生成大纲',
  generating: '逐页创作',
  failed: '失败',
  result: '结果',
}

const TRANSIENT: Screen[] = ['planning', 'generating']

/** 时长档位 → 建议页数（页数用来承载信息，不是填充时长）。 */
const LENGTHS = [
  { id: '5', name: '5 分钟', desc: '8~10 页 · 汇报/同步' },
  { id: '15', name: '15 分钟', desc: '12~16 页 · 方案评审' },
  { id: '30', name: '30 分钟', desc: '16~24 页 · 培训/宣讲' },
] as const
type LengthId = (typeof LENGTHS)[number]['id']

/** 调性（决定版式密度与语气）。 */
const TONES = [
  { id: 'business', name: '商务稳重', desc: '低饱和、对齐克制，适合汇报' },
  { id: 'tech', name: '科技简洁', desc: '大留白、单色强调，适合产品' },
  { id: 'teaching', name: '教学清晰', desc: '结构分明、要点编号，适合培训' },
  { id: 'creative', name: '创意活泼', desc: '对比强、图形多，适合宣讲' },
] as const
type ToneId = (typeof TONES)[number]['id']

const SNAP_VERSION = 1

interface PptSnapshot {
  v: number
  screen: Screen
  brief: string
  length: LengthId
  tone: ToneId
  /** 大纲（逐页标题 + 该页要下的判断），用户可编辑并确认。 */
  outlineDraft: string
  /** 大纲是否已被用户确认（确认后才允许创建页面）。 */
  outlineConfirmed: boolean
  /** 交付产物路径（html 或 pptx）。 */
  deliverable: string | null
  /** 是否只拿到 HTML（用于结果页如实说明）。 */
  htmlOnly: boolean
  failureNote: string
  visited: Screen[]
}

/* ════════ 二、组件 ════════ */

export function PptWizard(props: TemplateWizardProps): ReactNode {
  const { sessionId, onExit, onClose, freshEntry } = props
  const finish = onClose ?? onExit

  const [screen, setScreen] = useState<Screen>('brief')
  const [progressScreen, setProgressScreen] = useState<Screen>('brief')
  const [brief, setBrief] = useState('')
  const [length, setLength] = useState<LengthId>('15')
  const [tone, setTone] = useState<ToneId>('business')
  const [outlineDraft, setOutlineDraft] = useState('')
  const [outlineConfirmed, setOutlineConfirmed] = useState(false)
  const [deliverable, setDeliverable] = useState<string | null>(null)
  const [htmlOnly, setHtmlOnly] = useState(false)
  const [failureNote, setFailureNote] = useState('')
  const [visited, setVisited] = useState<Screen[]>(['brief'])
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

  const ORDER: Screen[] = ['brief', 'length', 'tone', 'outline', 'result']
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
        const snap = ((j.draft ?? {}) as { hlPptWizard?: PptSnapshot }).hlPptWizard
        if (!alive) return
        const wf = j.workflow ?? null
        const wfIsOurs = typeof wf?.template === 'string' && /PPT/i.test(wf.template)

        if (snap === undefined || snap.v !== SNAP_VERSION) {
          if (wfIsOurs) {
            const stage = typeof wf?.stage === 'string' ? wf.stage : ''
            const status = typeof wf?.status === 'string' ? wf.status : ''
            const d = (wf as { deliverable?: unknown }).deliverable
            if (typeof d === 'string' && d !== '') {
              setDeliverable(d)
              setHtmlOnly(/\.html?$/i.test(d))
            }
            if (typeof wf?.detail === 'string') setWfDetail(wf.detail)
            setWfStage(stage)
            const done = status === 'done' && stage === '交付'
            const target: Screen = done ? 'result' : 'outline'
            setScreen(target)
            setProgressScreen(target)
            setVisited(v => (v.includes(target) ? v : [...v, target]))
          }
          setHydrated(true)
          return
        }

        restoredRef.current = true
        if (typeof snap.brief === 'string') setBrief(snap.brief)
        if (LENGTHS.some(x => x.id === snap.length)) setLength(snap.length)
        if (TONES.some(x => x.id === snap.tone)) setTone(snap.tone)
        if (typeof snap.outlineDraft === 'string') setOutlineDraft(snap.outlineDraft)
        if (snap.outlineConfirmed === true) setOutlineConfirmed(true)
        if (typeof snap.deliverable === 'string') setDeliverable(snap.deliverable)
        if (snap.htmlOnly === true) setHtmlOnly(true)
        if (typeof snap.failureNote === 'string') setFailureNote(snap.failureNote)
        if (Array.isArray(snap.visited)) {
          setVisited(snap.visited.filter((s): s is Screen => ORDER.includes(s) || TRANSIENT.includes(s)))
        }
        const restored = TRANSIENT.includes(snap.screen) ? (snap.visited?.at(-1) ?? 'outline') : snap.screen
        setScreen(restored)
        setProgressScreen(restored)
      } catch { /* ignore: 宿主未就绪/无快照（预期路径） */ }
      if (alive) setHydrated(true)
    })()
    return () => { alive = false }
  }, [sessionId, freshEntry])

  /* ══ 快照落盘 ══ */
  const snapshot: Record<string, unknown> = {
    hlPptWizard: {
      v: SNAP_VERSION, screen, brief, length, tone, outlineDraft, outlineConfirmed,
      deliverable, htmlOnly, failureNote, visited,
    } satisfies PptSnapshot,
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
      if (Date.now() - t0 > 60_000) setStalled('timeout')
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
          setOutlineDraft(prev => (prev === draft.trim() ? prev : draft.trim()))
        }
        /* 产物路径——必须读（O175ci 教训） */
        const d = k('deliverable')
        if (typeof d === 'string' && d.trim() !== '') {
          setDeliverable(d.trim())
          setHtmlOnly(/\.html?$/i.test(d.trim()))
        }

        if (statusNow === 'blocked' && alive) {
          setBusy(false)
          setFailureNote(userFacingFailureMessage(screen === 'planning' ? 'analyze' : 'generate'))
          goNext('failed')
          return
        }
        /* 大纲就绪 → 落到确认屏（**必须用户确认才允许创建页面**） */
        if (screen === 'planning' && statusNow === 'done' && draft !== undefined) {
          goNext('outline')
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

  /* ══ 派发①：出大纲（只出结构，不创建页面）══ */
  const dispatchPlan = async (): Promise<void> => {
    setBusy(true)
    setFailureNote('')
    dispatchTimeRef.current = Date.now() - 5000
    dispatchedRef.current = 'plan'
    setDispatched('plan')
    goNext('planning')

    const lenName = LENGTHS.find(l => l.id === length)?.name ?? `${length} 分钟`
    const lenDesc = LENGTHS.find(l => l.id === length)?.desc ?? ''
    const toneName = TONES.find(t => t.id === tone)?.name ?? tone

    const text = [
      '【模板创作任务】PPT · 出大纲',
      '（执行前先读章程 skill：`heightlab-agent-ppt`。读不到就如实说明，不要凭猜测执行）',
      '',
      '【受众与核心主张】',
      brief.trim(),
      '',
      `时长：**${lenName}**（${lenDesc}）｜调性：**${toneName}**｜版式：**16:9 固定**`,
      '',
      '执行要求（这一步**只出大纲，禁止创建任何页面**）：',
      '1. ⛔**不许跳过确认直接做页面**——PPT 的成本主要在「结构错了要重做」，'
        + '所以必须先出大纲让用户确认。',
      '2. **每页只承担一个判断**：写出「这一页要观众记住的那一句话」。'
        + '说得出来 → 这页成立；说不出 / 说出了两句 → 拆成两页。',
      '3. ⛔ 不要用「目录页/过渡页」堆页数——页数应该承载信息，不是填充时长。',
      '4. ⛔**事实只能来自材料**：不许编造数据/统计/引用/报告名/案例/客户名/产品参数/价格。'
        + '材料没有的，标注「待补充」或明确问用户。⛔ 不要为了完整自己补一个看起来合理的数字。',
      '5. **输出格式**：逐页一行，形如',
      '   `第 1 页｜<标题>｜<这一页要下的判断>`',
      `   ${lenDesc} 为参考，实际页数以「每页一个判断」为准。`,
      '6. ⭐**必须调 `workflow_stage` 把大纲回传**（右侧读取的唯一通道）：'
        + '`workflow_stage(action=update, template=PPT生成, stage=大纲, status=done, '
        + 'copy_draft="<逐页标题+判断>", detail="<N 页 / ${lenName}>")`'
        + '——不调这一步，右侧确认页永远是空的。',
      '7. 对话里只给一句人话摘要（几页、讲什么结构），⛔ 不要把大纲全文贴进对话。',
    ].filter(Boolean).join('\n')

    try {
      await fetch('/hl/wizard-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: 'PPT · 出大纲', prompt: text }),
      })
    } catch { /* 宿主不在线 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「PPT · 出大纲」继续（任务参数已由右侧创作控制台下发）。' },
    }))
    window.setTimeout(() => setBusy(false), 90_000)
  }

  /* ══ 派发②：逐页创作 + 交付 ══ */
  const dispatchGenerate = async (userRegenerate = false): Promise<void> => {
    setBusy(true)
    setFailureNote('')
    dispatchTimeRef.current = Date.now() - 5000
    dispatchedRef.current = 'generate'
    setDispatched('generate')
    setDeliverable(null)
    setHtmlOnly(false)
    setOutlineConfirmed(true)
    goNext('generating')

    const toneName = TONES.find(t => t.id === tone)?.name ?? tone

    const text = [
      '【模板创作任务】PPT · 逐页创作',
      '（执行前先读章程 skill：`heightlab-agent-ppt`）',
      '',
      `调性：**${toneName}**｜版式：**16:9 固定**`,
      outlineDraft.trim() !== '' ? `【已确认的大纲（逐页标题 + 判断，按此创作）】\n${outlineDraft.trim()}` : '',
      '',
      '执行要求（严格按顺序）：',
      '1. ⭐**第一个动作**先调 `workflow_stage`（template=PPT生成, action=update, stage=逐页内容, status=start）'
        + '——右侧靠它判断任务真的启动了；漏调=界面只能等 60 秒兜底。',
      '2. 用 `scripts/oil-ppt` 工具链（⛔ 不要自己写 HTML）：用 `bash scripts/oil-ppt <子命令>` 或直接执行状态机给的 `next.command`；',
      '`init <项目>` → `status <项目> --json` → 按它返回的**顶层 `next`** 执行。',
      '3. ⛔**三条硬规则**：'
        + '① 只处理 `status` 返回的顶层 `next`，不要自己决定下一步（状态机在保护你）；'
        + '② 不要直接改 `预览.html` / `演示文稿.html`（构建产物会被覆盖），要改就改 `slides/<id>.html` 或 `deck.json`；'
        + '③ **每次只做一页**——做完检查当前页，再下一页。',
      '4. ⛔**不许跳过确认**：出大纲后确认 `confirm <项目> outline`；出预览后确认 `confirm <项目> preview`；'
        + '随后依次执行 `build` 与 `export-pptx`。',
      '5. **版式硬要求**：正文 ≥24pt、标题 ≥40pt、每页尽量 ≤60 字；'
        + '⛔ 不要把要讲的整段话放到页面上（那是讲稿不是幻灯片）；'
        + '⛔ 不要小字号密集表格（投影后看不清）。',
      '6. **事实只能来自材料**：⛔ 不许编造数据/引用/案例；材料没有的标「待补充」。'
        + (userRegenerate
          ? '本次是用户明确点击「重试」要求重做：过程中如需配图调 `heightlab_image_generate` 时必须传 `user_requested_regenerate: true`（每张最多重做 1 次）；⛔ 仍只重做一次、不许多次尝试。'
          : ''),
      '7. 每页完成后调 `workflow_stage`（template=PPT生成, status=update, detail="第 N 页完成"）。',
      '8. **默认必交付可编辑 PPTX**：主交付物是 `演示文稿.pptx`（可用 WPS 演示 / PowerPoint 打开编辑文字），'
        + '`演示文稿.html` 只是附赠的离线预览。`build` 之后**必须执行 `export-pptx`**（工具链会自动准备所需运行库）。',
      '9. ⛔**禁止静默降级**：若 `export-pptx` 失败，不许只交 HTML 或 PDF 就宣称完成；如实说明原因并走失败分支。'
        + '只有磁盘上 `演示文稿.pptx` 已生成才算成功。',
      '10. ⭐**交付必须回传产物路径**：`workflow_stage(template=PPT生成, stage=交付, status=done, '
        + 'deliverable="<演示文稿.pptx 的绝对路径>")` —— deliverable 必须传 .pptx 路径，HTML 预览可在对话里附带。',
      '11. 任一环节失败：`workflow_stage(template=PPT生成, status=blocked, detail="<人话原因+用户该做什么>")`，'
        + '⛔禁止静默降级。',
        ].filter(Boolean).join('\n')

    try {
      await fetch('/hl/wizard-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: 'PPT · 逐页创作', prompt: text }),
      })
    } catch { /* 宿主不在线 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「PPT · 逐页创作」继续（任务参数已由右侧创作控制台下发）。' },
    }))
    window.setTimeout(() => setBusy(false), 180_000)
  }

  /* ════════ 三、各屏 ════════ */

  /* ── 第 1 步：讲给谁听、讲什么 ── */
  if (screen === 'brief') {
    return shell(<>
      <div className={css.wizTitle}>讲给谁听，讲什么？</div>
      <div className={css.wizSub}>
        写清受众和核心主张就够。有多少材料就贴多少——我不会替你编数据。
      </div>
      <div style={BOX}>
        <textarea
          rows={7}
          value={brief}
          placeholder={'例：\n受众：产品团队内部评审\n核心主张：模板 Agent 化能把内容生产从每次重新摸索变成一次做对\n材料：7 个模板已落地；共享骨架复用；三类确定性工具下沉'}
          onChange={e => setBrief(e.target.value)}
          style={{ ...INP, resize: 'vertical', lineHeight: 1.6 }}
        />
      </div>
      <div className={css.wizActions}>
        {primaryBtn('下一步', brief.trim().length < 10, () => goNext('length'))}
      </div>
      {brief.trim().length > 0 && brief.trim().length < 10 ? (
        <div className={css.wizSub} style={{ color: '#b45309' }}>再说具体一点（至少 10 个字）。</div>
      ) : null}
    </>)
  }

  /* ── 第 2 步：讲多久 ── */
  if (screen === 'length') {
    return shell(<>
      <div className={css.wizTitle}>讲多久？</div>
      <div className={css.wizSub}>页数只是轮廓——实际按「每页一个判断」定，不为了凑时长堆页。</div>
      <div className={css.wizChoices}>
        {LENGTHS.map(l => (
          <button
            key={l.id}
            type="button"
            className={`${css.wizChoice} ${length === l.id ? css.wizChoiceOn : ''}`}
            onClick={() => setLength(l.id)}
          >
            <div className={css.wizChoiceTitle}>{l.name}</div>
            <div className={css.wizChoiceDesc}>{l.desc}</div>
          </button>
        ))}
      </div>
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook('brief'))}
        {primaryBtn('下一步', false, () => goNext('tone'))}
      </div>
    </>)
  }

  /* ── 第 3 步：调性 ── */
  if (screen === 'tone') {
    return shell(<>
      <div className={css.wizTitle}>什么调性？</div>
      <div className={css.wizSub}>调性决定版式密度与语气。选定后整份一致。</div>
      <div className={css.wizChoices}>
        {TONES.map(t => (
          <button
            key={t.id}
            type="button"
            className={`${css.wizChoice} ${tone === t.id ? css.wizChoiceOn : ''}`}
            onClick={() => setTone(t.id)}
          >
            <div className={css.wizChoiceTitle}>{t.name}</div>
            <div className={css.wizChoiceDesc}>{t.desc}</div>
          </button>
        ))}
      </div>
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook('length'))}
        {primaryBtn('生成大纲', false, () => { void dispatchPlan() })}
      </div>
    </>)
  }

  /* ── 出大纲中（瞬时屏）── */
  if (screen === 'planning') {
    return shell(<>
      <div className={css.wizTitle}>正在理顺结构</div>
      <div className={css.wizSub}>
        {wfStage !== '' ? `${wfStage}${wfDetail !== '' ? ` · ${wfDetail}` : ' · 进行中'}` : '已经提交，正在等执行引擎接手…'}
      </div>
      {stalled !== null ? (
        <div className={css.wizSub} style={{ color: '#b45309' }}>
          {stalled === 'idle'
            ? '任务似乎已经结束，但没有收到大纲。可以重新生成，或回去改一下材料。'
            : '任务可能没能启动。可以重新生成，或回去改一下参数再提交。'}
        </div>
      ) : null}
      <div className={css.wizActions}>
        {ghostBtn('回去改参数', () => goLook('tone'))}
        {stalled !== null ? primaryBtn('重新生成大纲', false, () => { void dispatchPlan() }) : null}
      </div>
    </>)
  }

  /* ── 第 4 步：确认大纲（**本模板的核心环节**）── */
  if (screen === 'outline') {
    const canGenerate = outlineDraft.trim() !== '' && !busy
    return shell(<>
      <div className={css.wizTitle}>确认大纲</div>
      <div className={css.wizSub}>
        {LENGTHS.find(l => l.id === length)?.name} · {TONES.find(t => t.id === tone)?.name} · 16:9
      </div>
      {wfDetail !== '' ? (
        <div className={css.wizSummary} style={{ fontSize: 13 }}>{wfDetail}</div>
      ) : null}
      <div className={css.wizFieldLabel}>逐页大纲（每行：标题 ｜ 这页要下的判断）</div>
      <div style={BOX}>
        <textarea
          rows={12}
          value={outlineDraft}
          placeholder={outlineDraft === '' ? '大纲还没回来。点「重新生成大纲」再试一次。' : ''}
          onChange={(e) => {
            setOutlineDraft(e.target.value)
            /* 用户改了内容 → 之前的确认作废（避免「确认了 A，生成的是 B」） */
            if (outlineConfirmed) setOutlineConfirmed(false)
          }}
          style={{ ...INP, resize: 'vertical', lineHeight: 1.7 }}
        />
      </div>
      {/* 本模板的核心约束：必须先确认大纲，才能开始做页面 */}
      <div className={css.wizSub} style={{ color: outlineConfirmed ? '#0f766e' : '#b45309' }}>
        {outlineConfirmed
          ? '✓ 大纲已确认，可以开始逐页创作'
          : '结构对不对，定了再往下做——改了内容需要重新确认'}
      </div>
      <div className={css.wizActions}>
        {ghostBtn('重新生成大纲', () => { void dispatchPlan() })}
        {ghostBtn('上一步', () => goLook('tone'))}
        {outlineConfirmed
          ? primaryBtn(busy ? '提交中…' : '开始逐页创作', !canGenerate, () => { void dispatchGenerate() })
          : primaryBtn('确认大纲，开始创作', !canGenerate, () => {
            setOutlineConfirmed(true)
            void dispatchGenerate()
          })}
      </div>
    </>)
  }

  /* ── 逐页创作中（瞬时屏）── */
  if (screen === 'generating') {
    return shell(<>
      <div className={css.wizTitle}>正在逐页创作</div>
      <div className={css.wizSub}>
        {wfStage !== ''
          ? `${wfStage}${wfDetail !== '' ? ` · ${wfDetail}` : ' · 进行中'}`
          : '已经提交，正在等执行引擎接手…'}
      </div>
      {stalled !== null ? (
        <div className={css.wizSub} style={{ color: '#b45309' }}>
          {stalled === 'idle'
            ? '任务似乎已经结束，但没有收到演示文稿。可以重试，或回去改一下大纲。'
            : '任务可能没能启动。可以重试，或回去改一下参数再提交。'}
        </div>
      ) : null}
      <div className={css.wizActions}>
        {ghostBtn('回去看大纲', () => goLook('outline'))}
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
        {ghostBtn('回去看大纲', () => goLook('outline'))}
        {primaryBtn('重试', false, () => { void dispatchGenerate(true) })}
      </div>
    </>)
  }

  /* ── 结果 ── */
  /* ⭐I10eu：没有产物时不许说「已生成」。
   * ⭐ 本模板特有：必须如实区分「HTML（可播放，不可编辑）」与「pptx（可编辑）」。 */
  const hasFile = deliverable !== null && deliverable !== ''
  const fileUrl = hasFile ? `/hl/local-media?path=${encodeURIComponent(deliverable)}` : undefined
  const fileName = hasFile ? deliverable.split('/').pop() ?? '' : ''
  return shell(<>
    <div className={css.wizTitle}>{hasFile ? '演示文稿已生成' : '还没拿到成品'}</div>
    <div className={css.wizSub}>
      {hasFile
        ? htmlOnly
          ? '只拿到了预览文件，还没导出可编辑的 PPTX。可以到左侧对话里查看原因后重试。'
          : '可直接下载，用 WPS 演示或 PowerPoint 打开编辑文字。'
        : '这次没有收到演示文稿文件。可以回去改一下大纲重试，或到左侧对话里看看执行到了哪一步。'}
    </div>
    {hasFile && fileName !== '' ? (
      <div className={css.wizSummary} style={{ fontSize: 13 }}>{fileName}</div>
    ) : null}
    {hasFile && fileUrl !== undefined ? (
      <div className={css.wizActions}>
        <a
          className={`${css.wizBtn} ${css.wizBtnPrimary}`}
          href={fileUrl}
          download={fileName}
        >下载演示文稿</a>
      </div>
    ) : null}
    <div className={css.wizActions}>
      {hasFile ? ghostBtn('再做一份', () => goLook('brief')) : ghostBtn('回去改大纲', () => goLook('outline'))}
      {hasFile ? primaryBtn('完成', false, finish) : primaryBtn('重试', false, () => { void dispatchGenerate(true) })}
    </div>
  </>)
}
