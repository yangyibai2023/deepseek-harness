/**
 * XiaohongshuWizard —— 小红书图文模板 Agent 的向导（O175cu，1202）。
 *
 * ## 这是「模板 Agent」的第 7 个样本（图片类收口）
 * 复刻 → 海报 → 带货 → 口播 → Vlog → 电商图片 → **小红书图文**。
 *
 * ## 与电商图片/海报的本质差异（⛔ 不要照抄）
 * | | 小红书图文 | 电商图片 | 海报 |
 * |---|---|---|---|
 * | 核心产物 | **文案 + 配图**（文案是主角） | 图片（商品主角） | 图片（信息设计） |
 * | 成功指标 | **被收藏/赞** | 点击转化 | 传达信息 |
 * | 首图作用 | **决定点击（80% 胜负）** | 抓列表点击 | 传达主题 |
 * | 语气 | **像真人分享**（第一人称口语） | 商业规范 | 中性设计感 |
 *
 * **关键判断**：小红书是**内容平台**不是货架。所以**先写内容，再想图**。
 *
 * ## 确定性下沉：三个现成工具（⛔ 不要自己写文案）
 * · `xiaohongshu_copy` —— 纯文案（约 10 秒，快）
 * · `xiaohongshu_content` —— 文案 + 封面图（每张 30~45 秒）
 * · `xiaohongshu_extract` —— 提取对标笔记
 * 小红书有平台特定的写法与标签规则，专门工具比通用大模型稳定得多。
 *
 * ## 已内嵌的既有教训
 * 读 deliverable / 结果页分支 / stalled / 重试刷派发时刻 /
 * 每条 workflow_stage 带 template / copy_draft 回传 / 配图张数严格等于用户要的。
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
  | 'topic' | 'style' | 'count' | 'specs'
  | 'planning' | 'generating' | 'failed' | 'result'

const LABELS: Partial<Record<Screen, string>> = {
  topic: '写什么',
  style: '笔记类型',
  count: '配几张图',
  specs: '确认内容',
  planning: '写文案',
  generating: '出图中',
  failed: '失败',
  result: '结果',
}

const TRANSIENT: Screen[] = ['planning', 'generating']

/** 笔记类型（决定语气与结构）。 */
const STYLES = [
  { id: 'zhongcao', name: '种草分享', desc: '「我发现一个好东西」——先讲痛点再讲它' },
  { id: 'gonglue', name: '攻略清单', desc: '干货密度高，适合收藏' },
  { id: 'ceping', name: '真实测评', desc: '有对比有缺点，真实感最强' },
  { id: 'richang', name: '日常分享', desc: '生活流，轻松、碎片化' },
  { id: 'jiaocheng', name: '教程步骤', desc: '一步一步教，配图要能跟上' },
] as const
type StyleId = (typeof STYLES)[number]['id']

/** 配图张数（小红书图文上限 9 张；首图最关键）。 */
const COUNTS = [
  { n: 1, name: '1 张', desc: '纯首图，适合短文案' },
  { n: 3, name: '3 张', desc: '首图 + 2 张展开（推荐）' },
  { n: 6, name: '6 张', desc: '完整叙事' },
  { n: 9, name: '9 张', desc: '干货满载（上限）' },
] as const
/** 配图张数合法值（快照恢复时校验）。 */
const COUNT_VALUES: readonly number[] = COUNTS.map(c => c.n)

const SNAP_VERSION = 1

interface XhsSnapshot {
  v: number
  screen: Screen
  topic: string
  style: StyleId
  count: number
  /** 文案（标题/正文/话题，可编辑）。 */
  copyDraft: string
  imagePaths: string[]
  failureNote: string
  visited: Screen[]
}

/* ════════ 二、组件 ════════ */

export function XiaohongshuWizard(props: TemplateWizardProps): ReactNode {
  const { sessionId, onExit, onClose, freshEntry } = props
  const finish = onClose ?? onExit

  const [screen, setScreen] = useState<Screen>('topic')
  const [progressScreen, setProgressScreen] = useState<Screen>('topic')
  const [topic, setTopic] = useState('')
  const [style, setStyle] = useState<StyleId>('zhongcao')
  const [count, setCount] = useState(3)
  const [copyDraft, setCopyDraft] = useState('')
  const [imagePaths, setImagePaths] = useState<string[]>([])
  const [failureNote, setFailureNote] = useState('')
  const [visited, setVisited] = useState<Screen[]>(['topic'])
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

  const ORDER: Screen[] = ['topic', 'style', 'count', 'specs', 'result']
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
        const snap = ((j.draft ?? {}) as { hlXhsWizard?: XhsSnapshot }).hlXhsWizard
        if (!alive) return
        const wf = j.workflow ?? null
        const wfIsOurs = typeof wf?.template === 'string' && /小红书/.test(wf.template)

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
        if (typeof snap.topic === 'string') setTopic(snap.topic)
        if (STYLES.some(x => x.id === snap.style)) setStyle(snap.style)
        if (COUNT_VALUES.includes(snap.count)) setCount(snap.count)
        if (typeof snap.copyDraft === 'string') setCopyDraft(snap.copyDraft)
        if (Array.isArray(snap.imagePaths)) setImagePaths(snap.imagePaths)
        if (typeof snap.failureNote === 'string') setFailureNote(snap.failureNote)
        if (Array.isArray(snap.visited)) {
          setVisited(snap.visited.filter((s): s is Screen => ORDER.includes(s) || TRANSIENT.includes(s)))
        }
        const restored = TRANSIENT.includes(snap.screen) ? (snap.visited?.at(-1) ?? 'topic') : snap.screen
        setScreen(restored)
        setProgressScreen(restored)
      } catch { /* ignore: 宿主未就绪/无快照（预期路径） */ }
      if (alive) setHydrated(true)
    })()
    return () => { alive = false }
  }, [sessionId, freshEntry])

  /* ══ 快照落盘 ══ */
  const snapshot: Record<string, unknown> = {
    hlXhsWizard: {
      v: SNAP_VERSION, screen, topic, style, count, copyDraft, imagePaths, failureNote, visited,
    } satisfies XhsSnapshot,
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
          setCopyDraft(prev => (prev === draft.trim() ? prev : draft.trim()))
        }
        /* 配图路径——必须读（O175ci 教训） */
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

  /* ══ 派发①：写文案（只出文案，不出图 → 不扣生图费）══ */
  const dispatchPlan = async (): Promise<void> => {
    setBusy(true)
    setFailureNote('')
    dispatchTimeRef.current = Date.now() - 5000
    dispatchedRef.current = 'plan'
    setDispatched('plan')
    goNext('planning')

    const styleName = STYLES.find(s => s.id === style)?.name ?? style

    const text = [
      '【模板创作任务】小红书图文 · 写文案',
      '（执行前先读章程 skill：`heightlab-agent-xiaohongshu`。读不到就如实说明，不要凭猜测执行）',
      '',
      `主题：${topic.trim()}`,
      `笔记类型：**${styleName}**｜配图张数：**${String(count)} 张**（这一步先只出文案）`,
      '',
      '执行要求（这一步**只出文案，禁止生成任何图片，禁止扣费调用**）：',
      '1. ⭐**必须调 `xiaohongshu_copy`（action=generate）**拿到标题+正文+话题标签——'
        + '小红书有平台特定写法与标签规则，该工具比你自己写稳定得多。⛔ 不要跳过它自己写。',
      '2. **标题必须 ≤20 字且含一个具体信息**（数字/时间/身份/场景）。'
        + '⛔ 不要「好物分享」这种空话；⛔ 不用「！！！」堆砌；⛔ 不用「绝绝子/yyds」这类过期词。',
      '3. **正文像真人分享**：第一人称、有具体细节（是什么/怎么用/什么感受）、分段（每段 1~3 行）、'
        + '**有缺点**（「唯一不好的是……」真实感来自不完美）。'
        + '⛔ 禁止品牌宣传腔（「本产品采用先进技术」「赋能」）；⛔ 禁止纯罗列卖点；'
        + '⛔ 禁止编造使用体验（没用过就写「看测评总结」）。长度 300~800 字。',
      '4. **话题标签 3~6 个**：1~2 个大词（流量池）+ 2~3 个精准词（找同好）+ 1 个产品词（如有）。'
        + '⛔ 不要堆 10+ 个（平台判定营销号）；⛔ 不蹭无关热门标签（会限流）。',
      `5. **配图任务规划 ${String(count)} 张**（只写任务，不出图）：`
        + '第 1 张是首图（决定点击）——大标题 3~8 字 + 主体清晰 + 高对比，手机小图也要看得清，'
        + '⛔ 首图文字不超过 12 字，⛔ 不放二维码/联系方式；'
        + '第 2~3 张展开讲（步骤/对比/细节）；其余补充证明（场景/前后对比/参数/清单）。'
        + '⛔ 不要 9 张全是产品图（要有信息层次）。',
      '6. ⭐**必须调 `workflow_stage` 把文案回传**（右侧读取的唯一通道）：'
        + '`workflow_stage(action=update, template=小红书图文, stage=文案, status=done, '
        + 'copy_draft="<标题\\n\\n正文\\n\\n#标签1 #标签2>", detail="<字数 + 标签数 + N 张配图任务>")`'
        + '——不调这一步，右侧确认页永远是空的，用户点不了「开始出图」。',
      '7. 对话里只给一句人话摘要，⛔ 不要把文案全文贴进对话。',
    ].filter(Boolean).join('\n')

    try {
      await fetch('/hl/wizard-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: '小红书 · 写文案', prompt: text }),
      })
    } catch { /* 宿主不在线 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「小红书 · 写文案」继续（任务参数已由右侧创作控制台下发）。' },
    }))
    window.setTimeout(() => setBusy(false), 60_000)
  }

  /* ══ 派发②：出配图 ══ */
  const dispatchGenerate = async (userRegenerate = false): Promise<void> => {
    setBusy(true)
    setFailureNote('')
    dispatchTimeRef.current = Date.now() - 5000
    dispatchedRef.current = 'generate'
    setDispatched('generate')
    setImagePaths([])
    goNext('generating')

    const styleName = STYLES.find(s => s.id === style)?.name ?? style

    const text = [
      '【模板创作任务】小红书图文 · 出配图',
      '（执行前先读章程 skill：`heightlab-agent-xiaohongshu`）',
      '',
      `笔记类型：**${styleName}**｜配图张数：**${String(count)} 张**｜版式：**3:4 竖版（1080x1440）**`,
      copyDraft.trim() !== '' ? `【已确认的文案（标题/正文/话题，逐字使用）】\n${copyDraft.trim()}` : '',
      '',
      '执行要求（严格按顺序）：',
      '1. ⭐**第一个动作**先调 `workflow_stage`（template=小红书图文, action=update, stage=配图, status=start）'
        + '——右侧靠它判断任务真的启动了；漏调=界面只能等 45 秒兜底。',
      `2. 按方案逐张调 \`heightlab_image_generate\` 出图，**共 ${String(count)} 张，严格等于用户要的张数**。`
        + '每张一次独立调用，`size` 传写死的像素值 **1080x1440**（3:4 竖版，⛔ 不要只传比例）。',
      '3. **首图（第 1 张）是重点**：大标题 3~8 字 + 主体清晰 + 高对比，手机小图也能看清；'
        + '⛔ 首图文字不超过 12 字；⛔ 不放二维码/联系方式（违规）。',
      '4. 其余图要有**信息层次**：展开讲（步骤/对比/细节）→ 补充证明（场景/前后/参数/清单）。'
        + '⛔ 不要所有图都是产品图摆拍。',
      '5. ⛔**合规**：不许出现未提供的价格/认证/销量/功效宣称；不许编造品牌与数据。'
        + (userRegenerate
          ? '本次是用户明确点击「重试」要求重做：每张调 `heightlab_image_generate` 时必须传 `user_requested_regenerate: true`（生成守卫按张记账，允许用户要求的一次重做，每张最多 1 次）；⛔ 仍只重做一次、不许多次尝试。'
          : ''),
      '6. 每张出完调 `workflow_stage`（template=小红书图文, status=update, detail="第 N 张完成"）。',
      '7. ⭐**交付必须回传全部配图路径**：`workflow_stage(template=小红书图文, stage=交付, status=done, '
        + 'deliverable="<第1张路径>,<第2张路径>,...">` —— 多张用逗号分隔。'
        + '⛔ 不传这一项，右侧结果页永远拿不到图。',
      '8. 任一环节失败：`workflow_stage(template=小红书图文, status=blocked, detail="<人话原因+用户该做什么>")`，'
        + '⛔禁止静默降级。',
    ].filter(Boolean).join('\n')

    try {
      await fetch('/hl/wizard-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: '小红书 · 出配图', prompt: text }),
      })
    } catch { /* 宿主不在线 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「小红书 · 出配图」继续（任务参数已由右侧创作控制台下发）。' },
    }))
    window.setTimeout(() => setBusy(false), 150_000)
  }

  /* ════════ 三、各屏 ════════ */

  /* ── 第 1 步：写什么 ── */
  if (screen === 'topic') {
    return shell(<>
      <div className={css.wizTitle}>这篇笔记写什么？</div>
      <div className={css.wizSub}>
        写清主题就够。小红书是内容平台——先有值得看的内容，图才有人点。
      </div>
      <div style={BOX}>
        <textarea
          rows={5}
          value={topic}
          placeholder={'例：\n租房厨房太小，我用三个收纳件把台面腾空了'}
          onChange={e => setTopic(e.target.value)}
          style={{ ...INP, resize: 'vertical', lineHeight: 1.6 }}
        />
      </div>
      <div className={css.wizActions}>
        {primaryBtn('下一步', topic.trim().length < 6, () => goNext('style'))}
      </div>
      {topic.trim().length > 0 && topic.trim().length < 6 ? (
        <div className={css.wizSub} style={{ color: '#b45309' }}>太短了，再具体一点（至少 6 个字）。</div>
      ) : null}
    </>)
  }

  /* ── 第 2 步：笔记类型 ── */
  if (screen === 'style') {
    return shell(<>
      <div className={css.wizTitle}>是哪一种笔记？</div>
      <div className={css.wizSub}>类型决定语气与结构——种草和测评的写法完全不同。</div>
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
        {ghostBtn('上一步', () => goLook('topic'))}
        {primaryBtn('下一步', false, () => goNext('count'))}
      </div>
    </>)
  }

  /* ── 第 3 步：配几张图 ── */
  if (screen === 'count') {
    return shell(<>
      <div className={css.wizTitle}>配几张图？</div>
      <div className={css.wizSub}>首图决定点击，其余负责留人。1 张也能发，但信息层次会少。</div>
      <div className={css.wizChoices}>
        {COUNTS.map(c => (
          <button
            key={c.n}
            type="button"
            className={`${css.wizChoice} ${count === c.n ? css.wizChoiceOn : ''}`}
            onClick={() => setCount(c.n)}
          >
            <div className={css.wizChoiceTitle}>{c.name}</div>
            <div className={css.wizChoiceDesc}>{c.desc}</div>
          </button>
        ))}
      </div>
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook('style'))}
        {primaryBtn('写文案', false, () => { void dispatchPlan() })}
      </div>
    </>)
  }

  /* ── 写文案中（瞬时屏）── */
  if (screen === 'planning') {
    return shell(<>
      <div className={css.wizTitle}>正在写文案</div>
      <div className={css.wizSub}>
        {wfStage !== '' ? `${wfStage}${wfDetail !== '' ? ` · ${wfDetail}` : ' · 进行中'}` : '已经提交，正在等执行引擎接手…'}
      </div>
      {stalled !== null ? (
        <div className={css.wizSub} style={{ color: '#b45309' }}>
          {stalled === 'idle'
            ? '任务似乎已经结束，但没有收到文案。可以重新生成，或回去改一下主题。'
            : '任务可能没能启动。可以重新生成，或回去改一下参数再提交。'}
        </div>
      ) : null}
      <div className={css.wizActions}>
        {ghostBtn('回去改参数', () => goLook('count'))}
        {stalled !== null ? primaryBtn('重新生成', false, () => { void dispatchPlan() }) : null}
      </div>
    </>)
  }

  /* ── 第 4 步：确认内容（可编辑）── */
  if (screen === 'specs') {
    const canGenerate = copyDraft.trim() !== '' && !busy
    const chars = copyDraft.replace(/[\s\p{P}]/gu, '').length
    return shell(<>
      <div className={css.wizTitle}>确认笔记内容</div>
      <div className={css.wizSub}>
        {STYLES.find(s => s.id === style)?.name} · {String(count)} 张配图 · 3:4 竖版
      </div>
      {wfDetail !== '' ? (
        <div className={css.wizSummary} style={{ fontSize: 13 }}>{wfDetail}</div>
      ) : null}
      <div className={css.wizFieldLabel}>标题 / 正文 / 话题（可直接改）</div>
      <div style={BOX}>
        <textarea
          rows={12}
          value={copyDraft}
          placeholder={copyDraft === '' ? '文案还没回来。点「重新生成」再试一次，或直接手写。' : ''}
          onChange={e => setCopyDraft(e.target.value)}
          style={{ ...INP, resize: 'vertical', lineHeight: 1.7 }}
        />
      </div>
      <div className={css.wizSub} style={{ color: chars === 0 ? undefined : '#0f766e' }}>
        当前 {String(chars)} 字（正文建议 300~800 字）
      </div>
      <div className={css.wizActions}>
        {ghostBtn('重新生成', () => { void dispatchPlan() })}
        {ghostBtn('上一步', () => goLook('count'))}
        {primaryBtn(busy ? '提交中…' : '开始出图', !canGenerate, () => { void dispatchGenerate() })}
      </div>
    </>)
  }

  /* ── 出图中（瞬时屏）── */
  if (screen === 'generating') {
    return shell(<>
      <div className={css.wizTitle}>正在出配图</div>
      <div className={css.wizSub}>
        {wfStage !== ''
          ? `${wfStage}${wfDetail !== '' ? ` · ${wfDetail}` : ' · 进行中'}`
          : '已经提交，正在等执行引擎接手…'}
      </div>
      {stalled !== null ? (
        <div className={css.wizSub} style={{ color: '#b45309' }}>
          {stalled === 'idle'
            ? '任务似乎已经结束，但没有收到配图。可以重试，或回去改一下参数。'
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
  /* ⭐I10eu：没有配图时不许说「已完成」。文案在 copy_draft 里，也要能单独看到。 */
  const hasImages = imagePaths.length > 0
  return shell(<>
    <div className={css.wizTitle}>{hasImages ? '图文已生成' : copyDraft.trim() !== '' ? '文案已生成' : '还没拿到成品'}</div>
    <div className={css.wizSub}>
      {hasImages
        ? `共 ${String(imagePaths.length)} 张配图，可保存到本地；文案可在左侧复制。`
        : copyDraft.trim() !== ''
          ? '配图没拿到，但文案已经好了——可以只用文案发，或重试出图。'
          : '这次没有收到成品。可以回去改一下参数重试，或到左侧对话里看看执行到了哪一步。'}
    </div>
    {hasImages ? (
      <div className={css.wizImgGrid}>
        {imagePaths.map(p => (
          <div key={p} className={css.wizImgCell}>
            <img
              src={p.startsWith('http') ? p : `/hl/local-media?path=${encodeURIComponent(p)}`}
              alt="配图"
            />
          </div>
        ))}
      </div>
    ) : null}
    {copyDraft.trim() !== '' ? (
      <div className={css.wizSummary} style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>
        {copyDraft.trim()}
      </div>
    ) : null}
    <div className={css.wizActions}>
      {hasImages ? ghostBtn('再写一篇', () => goLook('topic')) : ghostBtn('回去改参数', () => goLook('specs'))}
      {hasImages || copyDraft.trim() !== ''
        ? primaryBtn('完成', false, finish)
        : primaryBtn('重试', false, () => { void dispatchGenerate(true) })}
    </div>
  </>)
}
