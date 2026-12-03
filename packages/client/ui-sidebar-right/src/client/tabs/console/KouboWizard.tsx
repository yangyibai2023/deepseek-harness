/**
 * KouboWizard —— 口播视频模板 Agent 的向导（O175cr，1202）。
 *
 * ## 这是「模板 Agent」的第 4 个样本（视频类第 3 个）
 * 爆款复刻（复刻别人）→ 海报（图片）→ 带货（多镜叙事）→ **口播（一个人讲话）**。
 *
 * ## 与带货的本质差异（**不要照抄**）
 * | 环节 | 带货 | 口播 |
 * |---|---|---|
 * | 画面 | 多镜头叙事（Hook/证明/CTA） | **一个人 + 一个镜头为主** |
 * | 核心难点 | 跨镜连续性 | **口型同步 + 人物/声音一致** |
 * | 段落数 | 2~10 镜 | 1~4 段（切镜就破口型连续性） |
 * | 第一指标 | 被说服下单 | **话说清楚、嘴型对上、人没变** |
 *
 * ⛔ 口播忌讳频繁切镜；⛔ 不要把口播做成多镜头蒙太奇（那是带货）。
 *
 * ## 已内嵌的既有教训（不重复踩）
 * 1. 轮询读 `deliverable`（O175ci）—— 不读永远拿不到成片
 * 2. 结果页按有无产物分支（O175cg/I10eu）
 * 3. 卡死兜底 stalled（O175cg）
 * 4. 重试刷新派发时刻（O175cm）
 * 5. 每条 workflow_stage 带 `template=口播视频`（O175cf）
 * 6. 快照走 `draft:` 包装（O175ce，骨架已修）
 * 7. 文案回传走 `workflow_stage(copy_draft=…)`（O175cl，别只写在对话里）
 *
 * ## 口播专有的三条硬约束
 * A. **字数按时长换算**（5-6s=20-35 字 / 15s=70-100 字 / 30s=140-200 字）
 *    —— 不换算必出现「话没说完画面结束」或「说完还有 5 秒静音」
 * B. **口型与配音只能选一条路**：prompt 要求原生出声，或走后期的同时只要求自然嘴型。
 *    两边同时要求或都不要求 = 对不上。
 * C. **声音一致性**：同一 voice 贯穿全片，⛔ 禁止系统 TTS 冒充。
 *
 * ## 可回滚
 * `AGENT_WIZARDS.koubo` 未登记时不渲染；未登记 `AGENT_BY_TEMPLATE` 时该会话走复刻。
 */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import css from './console.module.css'
import {
  WizardShell, useWizardSnapshot,
  safeNote, userFacingFailureMessage,
} from './wizardKit.tsx'
import type { TemplateWizardProps } from './ReplicationWizard.tsx'

/* ════════ 一、业务配置 ════════ */

type Screen =
  | 'topic' | 'figure' | 'voice' | 'duration' | 'specs'
  | 'planning' | 'generating' | 'failed' | 'result'

const LABELS: Partial<Record<Screen, string>> = {
  topic: '讲什么',
  figure: '谁来讲',
  voice: '用什么声音',
  duration: '视频时长',
  specs: '确认文案',
  planning: '生成文案',
  generating: '生成中',
  failed: '失败',
  result: '结果',
}

/** 瞬时屏：引擎正在跑，不是可停留位置。 */
const TRANSIENT: Screen[] = ['planning', 'generating']

/**
 * 时长档位 + **对应的口播字数区间**。
 *
 * 字数必须按时长换算（章程 §3）：不换算就会「话没说完画面就结束」，
 * 或「说完了还剩 5 秒静音」。这个表是给模型看的硬约束。
 */
const DURATIONS = [
  { id: '15', name: '15 秒', desc: '70–100 字 · 单段说完', words: '70–100' },
  { id: '30', name: '30 秒', desc: '140–200 字 · 建议 2 段', words: '140–200' },
  { id: '60', name: '60 秒', desc: '280–400 字 · 建议 3~4 段', words: '280–400' },
] as const
type DurationId = (typeof DURATIONS)[number]['id']

/** 谁来出镜（决定是否需要形象资产 + 口型处理方式）。 */
const FIGURES = [
  { id: 'asset', name: '用我的形象', desc: '资产库里的真人形象，一致性最好' },
  { id: 'ai', name: 'AI 生成人物', desc: '不用出镜，AI 造一个真人感主角' },
  { id: 'none', name: '不要人物', desc: '纯产品画面 + 字幕配音（口型要求最低）' },
] as const
type FigureId = (typeof FIGURES)[number]['id']

/** 声音来源（一致性最关键的一环）。 */
const VOICES = [
  { id: 'asset', name: '用我的音色', desc: '资产库里的音色，最像本人' },
  { id: 'ai', name: 'AI 音色', desc: '自动挑一个自然的（可换）' },
  { id: 'none', name: '不要配音', desc: '只保留现场声/环境音，靠字幕' },
] as const
type VoiceId = (typeof VOICES)[number]['id']

const SNAP_VERSION = 1

/* ── ⭐⭐O227（2026-12-03 用户实测）「用我的形象 / 用我的音色」原来是**悬空档位** ──
 *
 * 现象：口播向导的 `FIGURES` / `VOICES` 里有 `id: 'asset'`（用我的形象/音色），
 * 但全文件 `hl/characters`、`hl/voices` 引用都是 **0 次** —— 用户选了这一档，
 * 任务文本里只有一句「优先使用资产库里的那个形象作为参考」（见下方 figure==='asset'
 * 分支），**没有任何具体资产信息**，模型只能猜或走默认音色。
 *
 * 修法：选中 asset 档时**必须再选到具体那一个**（下拉），并把它的引用/URL
 * 写进任务文本 —— 与爆款复刻的做法保持一致（ReplicationWizard 就是这么做的）。
 *
 * 数据源与合法性：
 *  · 人物 `/hl/characters`（`character_meta`）→ 自带 video_url/audio_url/frame_urls
 *    （都是公网 URL，H3 能直接吃）
 *  · 声音 `/hl/voices`（`voice_meta`）→ id 必须是 `hlvoice-` 前缀
 *    （云端 VOICE_REF_PATTERN），并且只收 status=ready
 */
interface CharacterPick {
  ref: string
  name: string
  videoUrl: string
  audioUrl: string
  frameUrls: string[]
}

interface VoicePick {
  ref: string
  name: string
}

interface KouboSnapshot {
  v: number
  screen: Screen
  topic: string
  figure: FigureId
  voice: VoiceId
  /** ⭐O227：用户在「用我的形象」下选中的具体人物资产（null=还没选）。 */
  characterAsset?: CharacterPick | null
  /** ⭐O227：用户在「用我的音色」下选中的具体声音资产（null=还没选）。 */
  voiceAsset?: VoicePick | null
  duration: DurationId
  /** AI 产出的口播稿（用户可编辑）。 */
  copyDraft: string
  deliverable: string | null
  failureNote: string
  visited: Screen[]
}

/* ════════ 二、组件 ════════ */

export function KouboWizard(props: TemplateWizardProps): ReactNode {
  const { sessionId, onExit, onClose } = props
  const finish = onClose ?? onExit

  const [screen, setScreen] = useState<Screen>('topic')
  const [progressScreen, setProgressScreen] = useState<Screen>('topic')
  const [topic, setTopic] = useState('')
  const [figure, setFigure] = useState<FigureId>('ai')
  const [voice, setVoice] = useState<VoiceId>('ai')
  /* O227：asset 档下的具体资产选择（选不到具体那一个 = 选了等于没选）。 */
  const [characterAsset, setCharacterAsset] = useState<CharacterPick | null>(null)
  const [voiceAsset, setVoiceAsset] = useState<VoicePick | null>(null)
  const [characterList, setCharacterList] = useState<CharacterPick[]>([])
  const [voiceList, setVoiceList] = useState<VoicePick[]>([])
  const [duration, setDuration] = useState<DurationId>('15')
  const [copyDraft, setCopyDraft] = useState('')
  const [deliverable, setDeliverable] = useState<string | null>(null)
  const [failureNote, setFailureNote] = useState('')
  const [visited, setVisited] = useState<Screen[]>(['topic'])
  const [busy, setBusy] = useState(false)
  const [hydrated, setHydrated] = useState(false)
  const [wfStage, setWfStage] = useState('')
  const [wfDetail, setWfDetail] = useState('')

  /** 派发时刻（轮询时间窗；重试必须刷新——O175cm）。 */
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

  const ORDER: Screen[] = ['topic', 'figure', 'voice', 'duration', 'specs', 'result']
  const navSeq: Screen[] = [...ORDER]
  const navIdx = navSeq.indexOf(screen)
  /* 回看时在步数旁标出来（真实进度没倒退）。 */
  const isLookingBack = screen !== progressScreen
  const walkedAll = ORDER.every(s => visited.includes(s))
  const totalSteps = walkedAll ? navSeq.length : ORDER.length
  const stepLabel = navIdx >= 0
    ? `第 ${String(navIdx + 1)} 步 · 共 ${String(totalSteps)} 步${isLookingBack ? ' · 回看中' : ''}`
    : ''

  /* ── O227：进入 asset 档时按需加载资产清单（只加载一次，且只收形状正确的） ── */
  useEffect(() => {
    if (figure !== 'asset' || characterList.length > 0) return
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
          /* 一条都没有 = 对生成没用，列出来只会让用户选到空项 */
          if (frames.length === 0 && videoUrl === '') continue
          rows.push({ ref, name: String(it.name ?? '') || '未命名人物', videoUrl, audioUrl, frameUrls: frames.slice(0, 3) })
        }
        setCharacterList(rows)
      } catch { /* 静默：清单拿不到不影响「AI 生成人物 / 不要人物」这两档 */ }
    })()
  }, [figure, characterList.length])

  useEffect(() => {
    if (voice !== 'asset' || voiceList.length > 0) return
    void (async () => {
      try {
        const res = await fetch('/hl/voices')
        if (!res.ok) return
        const j = (await res.json()) as {
          items?: Array<Record<string, unknown>>
          data?: { items?: Array<Record<string, unknown>> }
        }
        const rows: VoicePick[] = []
        for (const it of j.data?.items ?? j.items ?? []) {
          const ref = String(it.voice_reference ?? it.id ?? '')
          /* 云端只认 hlvoice- 前缀（audio.ts:64），不合规的传下去只会 400 */
          if (!/^hlvoice-[A-Za-z0-9_-]+$/.test(ref)) continue
          const status = String(it.status ?? '')
          if (status !== '' && status !== 'ready') continue
          rows.push({ ref, name: String(it.title ?? it.name ?? ref) })
        }
        setVoiceList(rows)
      } catch { /* 静默 */ }
    })()
  }, [voice, voiceList.length])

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

  /* 类名已 grep 核对 console.module.css 真实存在（⛔ 不许凭印象写）。 */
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

  /* ══ 挂载恢复（快照 → workflow-state 二级兜底）══ */
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        if (sessionId === '') { setHydrated(true); return }
        const res = await fetch(`/hl/console-state?session=${encodeURIComponent(sessionId)}`)
        const j = (await res.json()) as {
          draft?: Record<string, unknown> | null
          workflow?: { template?: string; stage?: string; status?: string; detail?: string; deliverable?: unknown } | null
        }
        const snap = ((j.draft ?? {}) as { hlKouboWizard?: KouboSnapshot }).hlKouboWizard
        if (!alive) return
        const wf = j.workflow ?? null
        const wfIsOurs = typeof wf?.template === 'string' && /口播/.test(wf.template)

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
        if (typeof snap.topic === 'string') setTopic(snap.topic)
        if (FIGURES.some(x => x.id === snap.figure)) setFigure(snap.figure)
        if (VOICES.some(x => x.id === snap.voice)) setVoice(snap.voice)
        /* O227：资产选择也要跟着快照走，否则刷新/回退一步就丢了，
         * 用户得重选，而"下一步"又会被拦住 → 看起来像卡死。 */
        if (snap.characterAsset !== undefined && snap.characterAsset !== null) setCharacterAsset(snap.characterAsset)
        if (snap.voiceAsset !== undefined && snap.voiceAsset !== null) setVoiceAsset(snap.voiceAsset)
        if (DURATIONS.some(x => x.id === snap.duration)) setDuration(snap.duration)
        if (typeof snap.copyDraft === 'string') setCopyDraft(snap.copyDraft)
        if (typeof snap.deliverable === 'string') setDeliverable(snap.deliverable)
        if (typeof snap.failureNote === 'string') setFailureNote(snap.failureNote)
        if (Array.isArray(snap.visited)) {
          setVisited(snap.visited.filter((s): s is Screen => ORDER.includes(s) || TRANSIENT.includes(s)))
        }
        const restored = TRANSIENT.includes(snap.screen) ? (snap.visited?.at(-1) ?? 'topic') : snap.screen
        setScreen(restored)
        setProgressScreen(restored)
      } catch { /* ignore: 宿主未就绪/无快照 → 从第 1 步开始（预期路径） */ }
      if (alive) setHydrated(true)
    })()
    return () => { alive = false }
  }, [sessionId])

  /* ══ 快照落盘（骨架统一实现：去抖 + 精确 session + draft 包装）══ */
  const snapshot: Record<string, unknown> = {
    hlKouboWizard: {
      v: SNAP_VERSION, screen, topic, figure, voice, characterAsset, voiceAsset, duration, copyDraft, deliverable, failureNote, visited,
    } satisfies KouboSnapshot,
  }
  useWizardSnapshot(sessionId, snapshot,
    /* O266：派发过（对话真实运行过）才落盘 —— 只点开向导不启动对话不记录，
     * 否则「点了之后退出，它还保存状态」（用户 1204 原话，判定为错误）。 */
    hydrated && dispatched !== null)

  /* ══ 卡死兜底（双分支，绝不永久卡死）══ */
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

  /* ══ 轮询（planning 读 copy_draft；generating 读 deliverable）══ */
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
        /* 成片路径——**必须读**，否则结果页永远空（O175ci 教训） */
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
        if (screen === 'generating' && statusNow === 'done' && typeof d === 'string' && d.trim() !== '') {
          goNext('result')
        }
      } catch { /* ignore: 宿主未就绪，下一拍再试 */ }
    }
    void tick()
    const poll = window.setInterval(() => { void tick() }, 3000)
    return () => { alive = false; window.clearInterval(poll) }
  }, [screen, sessionId])

  /* ══ 派发①：生成口播稿（只出文案，不生成画面 → 不扣视频费）══ */
  const dispatchPlan = async (): Promise<void> => {
    setBusy(true)
    setFailureNote('')
    dispatchTimeRef.current = Date.now() - 5000
    dispatchedRef.current = 'plan'
    setDispatched('plan')
    goNext('planning')

    const dur = DURATIONS.find(d => d.id === duration)
    const durName = dur?.name ?? `${duration} 秒`
    const words = dur?.words ?? '按时长换算'
    const figName = FIGURES.find(f => f.id === figure)?.name ?? figure
    const vcName = VOICES.find(v => v.id === voice)?.name ?? voice

    const text = [
      '【模板创作任务】口播视频 · 生成口播稿',
      '（执行前先读章程 skill：`heightlab-agent-koubo`。读不到就如实说明，不要凭猜测执行）',
      '',
      `讲什么：${topic.trim() !== '' ? topic.trim() : '（未填，请按产品/主题推断）'}`,
      `出镜：**${figName}**｜声音：**${vcName}**｜总时长：**${durName}**`,
      '',
      '执行要求（这一步**只出口播稿，禁止生成任何画面/视频，禁止扣费调用**）：',
      /* 口播专有硬约束 A：字数按时长换算 */
      `1. ⛔**必须先算字数再写**：${durName} 的口播稿必须落在 **${words} 字**（中文字符，不含标点）。`
        + '写多了会出现「话没说完画面就结束」，写少了会「说完还剩几秒静音」。',
      '2. 口播要**像人说话，不像广告词**：可以有停顿、轻微犹豫、'
        + '「说实话」「我一开始也不信」「结果还真有点意外」。'
        + '⛔ 禁止「本产品采用先进技术」「赋能」「打造极致体验」这类品牌宣传腔；'
        + '⛔ 不要每句字数一样（那是念稿不是说话）。',
      '3. 产出 **3 个版本**：① 短版（按单段时长）② 完整版（按总时长）③ 更像素人的口语版。'
        + '三个版本都要标出字数。',
      '4. 每句控制在 **15 字以内**——长句口型对不准（这是实测边界，不是风格偏好）。',
      '5. ⭐**必须调 `workflow_stage` 把口播稿回传**（这是右侧读取的唯一通道）：'
        + '`workflow_stage(action=update, template=口播视频, stage=文案, status=done, '
        + 'copy_draft="<推荐版本的口播稿，逐行>", detail="<三个版本各多少字>")`'
        + '——不调这一步，右侧确认页永远是空的，用户点不了「开始生成」。',
      '6. 对话里只给一句人话摘要（多少字、大概讲什么），⛔ 不要把三版全文都贴进对话。',
    ].filter(Boolean).join('\n')

    try {
      await fetch('/hl/wizard-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: '口播视频 · 生成口播稿', prompt: text }),
      })
    } catch { /* 宿主不在线：仍发人话，模型会缺上下文 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「口播视频 · 生成口播稿」继续（任务参数已由右侧创作控制台下发）。' },
    }))
    window.setTimeout(() => setBusy(false), 60_000)
  }

  /* ══ 派发②：开始生成（含用户改过的稿）══ */
  const dispatchGenerate = async (): Promise<void> => {
    setBusy(true)
    setFailureNote('')
    dispatchTimeRef.current = Date.now() - 5000
    dispatchedRef.current = 'generate'
    setDispatched('generate')
    setDeliverable(null)
    goNext('generating')

    const dur = DURATIONS.find(d => d.id === duration)
    const durName = dur?.name ?? `${duration} 秒`
    const figName = FIGURES.find(f => f.id === figure)?.name ?? figure
    const vcName = VOICES.find(v => v.id === voice)?.name ?? voice

    /* 口型与配音只能选一条路（口播专有硬约束 B）：
     * 不要人物 / 不要配音 → 画面只做动作与字幕；
     * 有人物且有配音 → 明确走「后期配音 + 自然嘴型」，不让模型生成原生对白。 */
    const lipSyncRule = figure === 'none'
      ? '本次**没有人物**：画面只做产品展示与动作，口播全部走后期配音 + 字幕。'
        + '⛔ 不要生成任何人物面部，也不要让画面出现「有人在说话」的暗示。'
      : voice === 'none'
        ? '本次**不要配音**：画面人物可以有自然说话动作，但⛔不要生成可辨识的对白音频；信息靠字幕承载。'
        : '本次**有人物且有配音**：画面人物**嘴部随台词自然开合**（说话状态），'
          + '声音**全部走后期合成**（`voice_studio`），⛔ 不要让模型生成原生对白音频。'
          + 'prompt 里写「mouth moves naturally as if speaking; audio added in post」。'

    const text = [
      '【模板创作任务】口播视频 · 开始生成',
      '（执行前先读章程 skill：`heightlab-agent-koubo`）',
      '',
      `总时长：**${durName}**｜出镜：**${figName}**｜声音：**${vcName}**`,
      copyDraft.trim() !== '' ? `【确认的口播稿（逐行，必须逐句说出，不改字）】\n${copyDraft.trim()}` : '',
      '',
      '执行要求（严格按顺序）：',
      '1. ⭐**第一个动作**先调 `workflow_stage`（template=口播视频, action=update, stage=生成, status=start）'
        + '——右侧靠它判断任务真的启动了；漏调=界面只能等 45 秒兜底。',
      /* 口播专有硬约束 B：口型与配音的关系必须一次说清 */
      `2. **口型与配音的关系（口播的核心，别搞错）**：${lipSyncRule}`,
      voice !== 'none'
        ? '3. 声音必须用 `voice_studio` 合成，**全程同一个 voice**（⛔ 一段一个声会被立刻听出来）。'
          + '⛔**禁止用系统 TTS 冒充人声**（macOS say / 系统朗读）。'
          /* ⭐⭐O227：同上——「用我的音色」原来没有 voice_reference，
           * 模型只能走默认音色（用户听出来「不是我的声音」）。 */
          + (voice === 'asset' && voiceAsset !== null
            ? `\n   ⭐**用户已选定音色「${voiceAsset.name}」**：调 \`voice_studio\` 时`
              + `\`action="synthesize"\` 且 **\`voice_reference="${voiceAsset.ref}"\`**（原样传入，⛔ 不要换成默认音色）。`
            : '')
        : '3. 本次不合成配音，只保留现场声/环境音。',
      figure !== 'none'
        ? '4. **人物一致性**：所有段落的 prompt 必须**重复同一段人物描述**'
          + '（脸型/发型/肤色/年龄段/服装），⛔ 换段不许换人。'
          /* ⭐⭐O227（1203 用户实测）：原来这里只写「优先使用资产库里的那个形象
           * 作为参考」——**没有任何具体资产信息**，模型只能猜，等于选了没用。
           * 现在把用户选中的那条人物资产的**公网 URL 显式写出来**，
           * 并明确告诉模型往哪个参数塞（与爆款复刻的逐参数硬令同构）。 */
          + (figure === 'asset' && characterAsset !== null
            ? `\n\n   ⭐**用户已选定人物资产「${characterAsset.name}」**，必须原样使用，⛔ 不要自己造人：`
              + (characterAsset.videoUrl !== ''
                ? `\n   - 参考视频（人物外观+动作+口型来源）：\`${characterAsset.videoUrl}\``
                : '')
              + (characterAsset.audioUrl !== ''
                ? `\n   - 人物原声（若要沿用其音色可作参考）：\`${characterAsset.audioUrl}\``
                : '')
              + (characterAsset.frameUrls.length > 0
                ? `\n   - 参考关键帧（可作 image_urls）：${characterAsset.frameUrls.map(u => `\`${u}\``).join('、')}`
                : '')
              + '\n   - 用法：把这些**公网 URL** 直接传进 `heightlab_video_generate` 的 '
              + '`video_urls` / `image_urls` / `audio_urls`（⛔ 不要放进 `*_paths`，那是本地路径参数）。'
            : '')
        : '4. 本次无人物，画面只做产品与场景。',
      '5. **少切镜**：口播忌讳频繁换机位——切镜就破口型的连续性。'
        + '尽量用**一个机位说完**；确实需要分段时，段与段之间保持同一机位与光线。',
      '6. 每段生成完调 `workflow_stage`（template=口播视频, status=update, detail="第 N 段完成"）。',
      '7. 全部段落完成后调 `heightlab_video_assemble` 一次性拼接→混音→烧字幕→自检（不要手工拼 ffmpeg）。',
      '8. ⭐**交付必须回传成片路径**：`workflow_stage(template=口播视频, stage=交付, status=done, '
        + 'deliverable="<成片绝对路径>")` —— 不传这一项，右侧结果页永远拿不到视频。',
      '9. 生成完必须自检五项：口型同步 / 人物一致 / 声音一致 / 文案每句都说出 / 音频与画面长度差 < 0.5 秒。'
        + '有 FAIL 就**只重生成失败那一段**，不要重跑全部。',
      '10. 任一环节失败：`workflow_stage(template=口播视频, status=blocked, detail="<人话原因+用户该做什么>")`，'
        + '⛔禁止静默降级。',
    ].filter(Boolean).join('\n')

    try {
      await fetch('/hl/wizard-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: '口播视频 · 开始生成', prompt: text }),
      })
    } catch { /* 宿主不在线 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「口播视频 · 开始生成」继续（任务参数已由右侧创作控制台下发）。' },
    }))
    window.setTimeout(() => setBusy(false), 120_000)
  }

  /* ════════ 三、各屏 ════════ */

  /* ── 第 1 步：讲什么 ── */
  if (screen === 'topic') {
    return shell(<>
      <div className={css.wizTitle}>这条口播讲什么？</div>
      <div className={css.wizSub}>写清主题或观点就够。我会据此写一版像人说话的口播稿，你可以再改。</div>
      <div style={BOX}>
        <textarea
          rows={5}
          value={topic}
          placeholder={'例：\n这个榨汁杯我用了三个月，最想说的是它真的不用拆洗'}
          onChange={e => setTopic(e.target.value)}
          style={{ ...INP, resize: 'vertical', lineHeight: 1.6 }}
        />
      </div>
      <div className={css.wizActions}>
        {primaryBtn('下一步', topic.trim() === '', () => goNext('figure'))}
      </div>
    </>)
  }

  /* ── 第 2 步：谁来讲 ── */
  if (screen === 'figure') {
    return shell(<>
      <div className={css.wizTitle}>谁来讲？</div>
      <div className={css.wizSub}>人物的稳定性是口播最容易翻车的地方。用资产里的真人形象最稳。</div>
      <div className={css.wizChoices}>
        {FIGURES.map(f => (
          <button
            key={f.id}
            type="button"
            className={`${css.wizChoice} ${figure === f.id ? css.wizChoiceOn : ''}`}
            onClick={() => setFigure(f.id)}
          >
            <div className={css.wizChoiceTitle}>{f.name}</div>
            <div className={css.wizChoiceDesc}>{f.desc}</div>
          </button>
        ))}
      </div>
      {/* ⭐O227：选了「用我的形象」就必须选到**具体哪一个**，否则等于没选 */}
      {figure === 'asset' ? (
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
        {ghostBtn('上一步', () => goLook('topic'))}
        {primaryBtn('下一步', figure === 'asset' && characterAsset === null, () => goNext('voice'))}
      </div>
    </>)
  }

  /* ── 第 3 步：用什么声音 ── */
  if (screen === 'voice') {
    return shell(<>
      <div className={css.wizTitle}>用什么声音？</div>
      <div className={css.wizSub}>全程会保持同一个音色。换声比换人更容易被听出来。</div>
      <div className={css.wizChoices}>
        {VOICES.map(v => (
          <button
            key={v.id}
            type="button"
            className={`${css.wizChoice} ${voice === v.id ? css.wizChoiceOn : ''}`}
            onClick={() => setVoice(v.id)}
          >
            <div className={css.wizChoiceTitle}>{v.name}</div>
            <div className={css.wizChoiceDesc}>{v.desc}</div>
          </button>
        ))}
      </div>
      {/* ⭐O227：选了「用我的音色」就必须选到**具体哪一个**（与人物同理） */}
      {voice === 'asset' ? (
        voiceList.length === 0 ? (
          <div className={css.wizSub} style={{ color: '#b45309' }}>
            还没有可用的克隆音色。去「资产空间 → 形象与声音」录一段 10 秒以上的音即可创建。
          </div>
        ) : (
          <label className={css.field}>
            <span>选择音色</span>
            <select
              value={voiceAsset?.ref ?? ''}
              onChange={e => setVoiceAsset(voiceList.find(v => v.ref === e.target.value) ?? null)}
            >
              <option value="">请选择音色</option>
              {voiceList.map(v => <option key={v.ref} value={v.ref}>{v.name}</option>)}
            </select>
          </label>
        )
      ) : null}
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook('figure'))}
        {primaryBtn('下一步', voice === 'asset' && voiceAsset === null, () => goNext('duration'))}
      </div>
      {figure === 'none' && voice === 'none' ? (
        <div className={css.wizSub} style={{ color: '#b45309' }}>
          没有人物也没有配音，这条视频只能靠字幕传达信息。建议至少选一个。
        </div>
      ) : null}
    </>)
  }

  /* ── 第 4 步：多长 ── */
  if (screen === 'duration') {
    return shell(<>
      <div className={css.wizTitle}>做多长？</div>
      <div className={css.wizSub}>时长直接决定口播稿的字数——我会按这个字数写，不多不少。</div>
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
        {ghostBtn('上一步', () => goLook('voice'))}
        {primaryBtn('生成口播稿', false, () => { void dispatchPlan() })}
      </div>
    </>)
  }

  /* ── 生成口播稿中（瞬时屏）── */
  if (screen === 'planning') {
    return shell(<>
      <div className={css.wizTitle}>正在写口播稿</div>
      <div className={css.wizSub}>
        {wfStage !== '' ? `${wfStage}${wfDetail !== '' ? ` · ${wfDetail}` : ' · 进行中'}` : '已经提交，正在等执行引擎接手…'}
      </div>
      {stalled !== null ? (
        <div className={css.wizSub} style={{ color: '#b45309' }}>
          {stalled === 'idle'
            ? '任务似乎已经结束，但没有收到口播稿。可以重新生成，或回去改一下主题。'
            : '任务可能没能启动。可以重新生成，或回去改一下参数再提交。'}
        </div>
      ) : null}
      <div className={css.wizActions}>
        {ghostBtn('回去改参数', () => goLook('duration'))}
        {stalled !== null ? primaryBtn('重新生成', false, () => { void dispatchPlan() }) : null}
      </div>
    </>)
  }

  /* ── 第 5 步：确认文案（可编辑）── */
  if (screen === 'specs') {
    const canGenerate = copyDraft.trim() !== '' && !busy
    const chars = copyDraft.replace(/[\s\p{P}]/gu, '').length
    const dur = DURATIONS.find(d => d.id === duration)
    return shell(<>
      <div className={css.wizTitle}>确认口播稿</div>
      <div className={css.wizSub}>
        {dur?.name} · {FIGURES.find(f => f.id === figure)?.name} · {VOICES.find(v => v.id === voice)?.name}
      </div>
      {wfDetail !== '' ? (
        <div className={css.wizSummary} style={{ fontSize: 13 }}>{wfDetail}</div>
      ) : null}
      <div className={css.wizFieldLabel}>口播稿（可以直接改，改完按这个念）</div>
      <div style={BOX}>
        <textarea
          rows={9}
          value={copyDraft}
          placeholder={copyDraft === '' ? '稿子还没回来。点「重新生成」再试一次，或直接手写。' : ''}
          onChange={e => setCopyDraft(e.target.value)}
          style={{ ...INP, resize: 'vertical', lineHeight: 1.7 }}
        />
      </div>
      {/* 字数实时核对：这是口播最容易翻车的量化指标 */}
      <div className={css.wizSub} style={{ color: chars === 0 ? undefined : '#b45309' }}>
        当前 {String(chars)} 字 · 建议 {dur?.words ?? '按'} 字
        {chars > 0 && dur !== undefined && /^\d+/.test(dur.words) ? (() => {
          const hi = Number(dur.words.split(/[–-]/)[1] ?? '0')
          return hi > 0 && chars > hi ? '（偏多，念不完会赶）' : ''
        })() : ''}
      </div>
      <div className={css.wizActions}>
        {ghostBtn('重新生成', () => { void dispatchPlan() })}
        {ghostBtn('上一步', () => goLook('duration'))}
        {primaryBtn(busy ? '提交中…' : '开始生成', !canGenerate, () => { void dispatchGenerate() })}
      </div>
    </>)
  }

  /* ── 生成本身（瞬时屏）── */
  if (screen === 'generating') {
    return shell(<>
      <div className={css.wizTitle}>正在生成口播视频</div>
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
        {stalled !== null ? primaryBtn('重试', false, () => { void dispatchGenerate() }) : null}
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
        {primaryBtn('重试', false, () => { void dispatchGenerate() })}
      </div>
    </>)
  }

  /* ── 结果 ── */
  /* ⭐O175cg/I10eu：**没有成片时不许说「已生成」**（假报成功会导致用户去左边找不存在的视频）。 */
  const hasVideo = deliverable !== null && deliverable !== ''
  const videoUrl = hasVideo ? `/hl/local-media?path=${encodeURIComponent(deliverable)}` : undefined
  return shell(<>
    <div className={css.wizTitle}>{hasVideo ? '口播视频已生成' : '还没拿到成品'}</div>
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
      <div className={css.wizSummary} style={{ fontSize: 13 }}>口播稿已保留，重试不用重写。</div>
    ) : null}
    <div className={css.wizActions}>
      {hasVideo ? ghostBtn('再做一条', () => goLook('topic')) : ghostBtn('回去改参数', () => goLook('specs'))}
      {hasVideo ? primaryBtn('完成', false, finish) : primaryBtn('重试', false, () => { void dispatchGenerate() })}
    </div>
  </>)
}
