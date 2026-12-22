/**
 * wizardKit —— 模板 Agent 的**通用向导骨架**（O175ax，1201）。
 *
 * ## 为什么要有这个文件
 * 用户拍板：「每一个模板都是一个 Agent」。
 * 但爆款复刻的 `ReplicationWizard.tsx` 有 2100+ 行，其中约 60%-70% 是
 * **与业务无关的通用件**：失败文案脱敏、快照持久化、进度轮询、导航去重、
 * 步骤圆点条、上传卡、图片选择器、失败屏、结果页对比。
 *
 * 如果每个新模板都从零写这些，会：
 *   ① 把已经踩过的坑（blob 失效、进度不同源、回看错位、技术词泄露）再踩一遍
 *   ② 代码量翻 8 倍，维护成本失控
 *
 * 所以把通用件抽到这里，新模板只需提供**业务配置**：
 *   · 阶段表（stage 列表 + 百分比）
 *   · 屏列表（screen 枚举 + 中文标签 + 顺序）
 *   · 每屏的 JSX
 *   · 每个 dispatch 的任务文本
 *
 * ## 使用方式（新模板接入清单）
 * 1. 定义 `Screen` 联合类型 + `SCREEN_LABELS` + `order`
 * 2. 用 `computeNavSeq()` 算导航序列（**去重 + 按 order 排序**，别自己写）
 * 3. 用 `<WizardShell>` 包住每一屏（自带 ‹ › 箭头 + 圆点进度条）
 * 4. 用 `useWizardSnapshot()` 做持久化（自带去抖 + 精确 session）
 * 5. 失败文案一律走 `userFacingFailureMessage()` / `safeNote()`
 *
 * ⛔ 不要另起一套向导（`.agents/skills/heightlab-template-agent/SKILL.md` 四件一体②）。
 */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import css from './console.module.css'
import { canStepForward } from './wizardFlow.ts'

/* ════════════════════════════════════════════════════════════════
 * 一、失败文案脱敏（商业机密红线，所有模板都必须用）
 * ════════════════════════════════════════════════════════════════ */

/**
 * 把可能夹带技术细节的文本做**最后一道过滤**。
 *
 * 规则：命中任一敏感模式就整段丢弃（宁可少说，不可泄露），由调用方补产品化文案。
 * **不做局部替换**——局部替换容易漏（如 `task_xxx` 后跟中文）。
 *
 * 为什么放在通用层：1130 事故里技术词是通过「模型照抄工具返回」泄露的，
 * 而任何模板的工具返回都可能带这些词。放在这里 = 新模板自动获得保护。
 */
export function looksTechnical(text: string): boolean {
  /* 分组书写（避免超长行 + 字符类重复告警）：
   * ① 内部标识符 ② 模型/供应商 ③ 成本与额度 ④ 故障与技术词 */
  const ids = /task_[a-z\d]{8,}|product_refs|scene_manifest|heightlab_[a-z_]+/i
  const vendors = /minimax|gpt-image|deepseek|metaso|new\s*api/i
  const cost = /上游|渠道|额度|余额|欠费|计费|成本/
  const tech = /token|api|端点|超时|json|manifest|门禁|gate|鉴权|enoent|econn|ffmpeg|ffprobe|[45]0[123]\b/i
  return ids.test(text) || vendors.test(text) || cost.test(text) || tech.test(text)
}

/* ⭐O566 修订（1219 用户令「升级画质折叠展开，不能升级的显示已经是这个画质了」）：
 * 结果页只放「升级画质」按钮（默认折叠）；点开后下方列出四档画质：
 *   · 当前画质 → 「已经是这个画质了」
 *   · 可升级（768P → 2K，上游只支持这一条再生成路径）→ 按钮「升级到 2K 超清」
 *   · 低于当前 → 「当前已是更高画质」
 *   · 其它更高但不支持一键升级 → 「暂不支持一键升级」
 */
export type QualityTierId = '480P' | '768P' | '1080P' | '2K'
const QUALITY_TIERS: ReadonlyArray<{ id: QualityTierId; title: string; desc: string }> = [
  { id: '480P', title: '480P 快速', desc: '480p' },
  { id: '768P', title: '768P 标清', desc: '768P' },
  { id: '1080P', title: '1080P 高清', desc: '1080p' },
  { id: '2K', title: '2K 超清', desc: '2K' },
]
/** ⭐O568（1219 用户令）：按上游能力——一键升级只支持 768P→2K（video_regeneration）。
 *  其它更高档位明确写「暂不支持一键升级」；当前档写「已经是这个画质了」；更低档写「当前已是更高画质」。 */
export function QualityUpgradePanel(props: {
  open: boolean
  current: QualityTierId
  busy: boolean
  onUpgrade: () => void
}): ReactNode {
  if (!props.open) return null
  const idx = QUALITY_TIERS.findIndex(t => t.id === props.current)
  return (
    <div className={css.wizUpgradePanel} role="region" aria-label="升级更高画质">
      {QUALITY_TIERS.map((t, i) => {
        const isCurrent = t.id === props.current
        const canUpgrade = props.current === '768P' && t.id === '2K'
        let status: ReactNode
        if (isCurrent) {
          status = <span className={css.wizUpgradeStatus}>已经是这个画质了</span>
        } else if (canUpgrade) {
          status = (
            <button type="button" className={css.wizUpgradeGo} disabled={props.busy}
              onClick={() => { props.onUpgrade() }}>
              {props.busy ? '正在升级…' : '升级到 2K 超清'}
            </button>
          )
        } else if (i < idx) {
          status = <span className={css.wizUpgradeStatus}>当前已是更高画质</span>
        } else {
          status = <span className={css.wizUpgradeStatus}>暂不支持一键升级</span>
        }
        return (
          <div key={t.id} className={css.wizUpgradeRow}>
            <span className={css.wizUpgradeName}>{t.title}<span className={css.wizUpgradeDesc}>{t.desc}</span></span>
            {status}
          </div>
        )
      })}
    </div>
  )
}

/** ⭐O570（1219 用户令）：配音语言。默认中文、默认折叠；可选其他语言或自己写。 */
export const VOICE_LANGUAGES: ReadonlyArray<{ id: string; label: string; tag: string }> = [
  { id: 'zh', label: '中文', tag: 'Chinese' },
  { id: 'yue', label: '粤语', tag: 'Cantonese' },
  { id: 'en', label: 'English', tag: 'English' },
  { id: 'ja', label: '日本語', tag: 'Japanese' },
  { id: 'ko', label: '한국어', tag: 'Korean' },
  { id: 'es', label: 'Español', tag: 'Spanish' },
  { id: 'fr', label: 'Français', tag: 'French' },
  { id: 'de', label: 'Deutsch', tag: 'German' },
  { id: 'ru', label: 'Русский', tag: 'Russian' },
]
export function voiceLanguageLabel(id: string): string {
  if (id === '') return '中文'
  const hit = VOICE_LANGUAGES.find(l => l.id === id)
  return hit !== undefined ? hit.label : id
}
export function VoiceLanguagePicker(props: {
  value: string
  onChange: (next: string) => void
}): ReactNode {
  const [open, setOpen] = useState(false)
  const [custom, setCustom] = useState('')
  const isPreset = VOICE_LANGUAGES.some(l => l.id === props.value)
  const current = voiceLanguageLabel(props.value)
  return (
    <div className={css.wizLangBlock}>
      <button
        type="button"
        className={css.wizLangToggle}
        aria-expanded={open}
        onClick={() => { setOpen(v => !v) }}
      >
        <span>配音语言</span>
        <span className={css.wizLangCurrent}>{current} {open ? '▴' : '▾'}</span>
      </button>
      {open ? (
        <div className={css.wizLangBody}>
          <div className={css.wizLangChips}>
            {VOICE_LANGUAGES.map(l => (
              <button
                key={l.id}
                type="button"
                className={`${css.wizLangChip} ${props.value === l.id ? css.wizLangChipOn : ''}`}
                onClick={() => { props.onChange(l.id); setOpen(false) }}
              >
                {l.label}
              </button>
            ))}
          </div>
          <div className={css.wizLangCustomRow}>
            <input
              className={css.wizLangInput}
              type="text"
              maxLength={30}
              placeholder="其他语言（自己填，如 泰语 / Italiano）"
              value={isPreset ? custom : (custom !== '' ? custom : props.value)}
              onChange={(e) => {
                setCustom(e.target.value)
                props.onChange(e.target.value.trim())
              }}
            />
          </div>
          <div className={css.wizLangHint}>默认中文。选其他语言时，台词/口播稿会按该语言生成或翻译，字幕同语言。</div>
        </div>
      ) : null}
    </div>
  )
}

/**
 * `xxxNote` 类文本**上屏前必须过这一关**。
 *
 * 它的来源是 workflow detail 与磁盘快照 —— 快照可能是**旧构建**写的，
 * 里面存着「第 2 段上游服务异常（task_xxx），第 3-6 段当前余额不足」这类原文。
 * 只在实时写入点脱敏不够：**旧快照回灌照样会泄露**。
 *
 * @returns 通过则原样返回；命中技术词则返回空字符串（调用方补产品化文案）
 */
/* ⭐O573（1219 用户令）：视频模型支持的比例是固定的 6 种（网关 VIDEO_RATIOS / video_generate 枚举），
 * 不支持任意自定义比例。UI 先展示常用 3 种，其余 3 种放「更多比例」里展开。 */
export const VIDEO_RATIOS: readonly string[] = ['9:16', '16:9', '1:1', '3:4', '4:3', '21:9']
export const VIDEO_MORE_RATIOS: ReadonlyArray<{ id: string; title: string; desc: string }> = [
  { id: '3:4', title: '3:4 竖版', desc: '小红书 / 朋友圈' },
  { id: '4:3', title: '4:3 横版', desc: 'B站主封面 / 4:3 投放' },
  { id: '21:9', title: '21:9 宽银幕', desc: '宽画幅 / 电影感' },
]
export function isVideoRatio(v: unknown): v is string {
  return typeof v === 'string' && VIDEO_RATIOS.includes(v)
}
/** 按画幅比例找最接近的模型支持档位（原片宽高 → 比例档）。 */
export function nearestVideoRatio(width: number, height: number): string {
  if (!(width > 0 && height > 0)) return '9:16'
  const target = width / height
  let best = '9:16'
  let bestDiff = Number.POSITIVE_INFINITY
  for (const r of VIDEO_RATIOS) {
    const parts = r.split(':')
    const a = Number(parts[0] ?? '1')
    const b = Number(parts[1] ?? '1')
    const diff = Math.abs(target - a / b)
    if (diff < bestDiff) { bestDiff = diff; best = r }
  }
  return best
}

/* ⭐O573（1219 用户令）：「现在录制」——在向导里直接录一段约 15 秒的音频并克隆音色，
 * 不用再去「资产空间 → 形象与声音」里新建。录音走 /hl/voices（与资产页同一条克隆通道），
 * 状态轮询 /hl/voices/status，ready 后把新声音交给向导选中。 */
export interface RecordedVoiceResult { ref: string; name: string }
export function VoiceRecorderPanel(props: { onCreated: (v: RecordedVoiceResult) => void }): ReactNode {
  const [phase, setPhase] = useState<'idle' | 'recording' | 'done' | 'uploading' | 'processing' | 'error'>('idle')
  const [seconds, setSeconds] = useState(0)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [previewUrl, setPreviewUrl] = useState('')
  const blobRef = useRef<Blob | null>(null)
  const mediaRef = useRef<{ stream: MediaStream; recorder: MediaRecorder } | null>(null)
  const timerRef = useRef<number | null>(null)
  const secondsRef = useRef(0)

  const clearTimer = (): void => {
    if (timerRef.current !== null) { window.clearInterval(timerRef.current); timerRef.current = null }
  }
  const stopTracks = (): void => {
    const m = mediaRef.current
    if (m !== null) {
      for (const t of m.stream.getTracks()) t.stop()
      mediaRef.current = null
    }
  }
  useEffect(() => () => {
    clearTimer()
    const m = mediaRef.current
    if (m !== null) {
      try { if (m.recorder.state !== 'inactive') m.recorder.stop() } catch { /* 忽略 */ }
      for (const t of m.stream.getTracks()) t.stop()
      mediaRef.current = null
    }
  }, [])

  const startRecording = async (): Promise<void> => {
    setError(''); setNote(''); setSeconds(0); secondsRef.current = 0
    if (typeof MediaRecorder === 'undefined' || navigator.mediaDevices?.getUserMedia === undefined) {
      setError('当前环境不支持录音，请检查麦克风权限后再试。')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const preferred = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm']
      const mimeType = preferred.find(t => MediaRecorder.isTypeSupported(t)) ?? ''
      let recorder: MediaRecorder
      try {
        recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
      } catch {
        for (const t of stream.getTracks()) t.stop()
        setError('当前环境不支持录音编码，请稍后重试。')
        return
      }
      const chunks: Blob[] = []
      recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data) }
      recorder.onstop = () => {
        clearTimer()
        stopTracks()
        if (chunks.length === 0) { setError('没有录到声音，请重新录制。'); setPhase('error'); return }
        const type = mimeType !== '' ? mimeType : (recorder.mimeType !== '' ? recorder.mimeType : 'audio/webm')
        const blob = new Blob(chunks, { type })
        blobRef.current = blob
        setPreviewUrl((prev) => { if (prev !== '') URL.revokeObjectURL(prev); return URL.createObjectURL(blob) })
        setPhase('done')
        if (secondsRef.current < 5) setNote('录音偏短（建议 10–15 秒），声音会更像你。')
      }
      mediaRef.current = { stream, recorder }
      recorder.start()
      setPhase('recording')
      timerRef.current = window.setInterval(() => {
        secondsRef.current += 1
        setSeconds(secondsRef.current)
        if (secondsRef.current >= 30) {
          const m = mediaRef.current
          if (m !== null && m.recorder.state !== 'inactive') m.recorder.stop()
        }
      }, 1000)
    } catch (err) {
      if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) {
        setError('麦克风权限被拒绝，请在系统设置中允许 HeightLab 访问麦克风。')
      } else {
        setError('无法访问麦克风，请检查系统录音权限。')
      }
    }
  }

  const stopRecording = (): void => {
    const m = mediaRef.current
    if (m !== null && m.recorder.state !== 'inactive') m.recorder.stop()
  }

  const useRecording = async (): Promise<void> => {
    const blob = blobRef.current
    if (blob === null) { setError('还没有录到声音，请先录制。'); return }
    setError(''); setNote(''); setPhase('uploading')
    try {
      const type = blob.type !== '' ? blob.type : 'audio/webm'
      const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm'
      const file = new File([blob], `recording-${String(Date.now())}.${ext}`, { type })
      const form = new FormData()
      form.append('audio', file, file.name)
      form.append('title', '我的声音')
      const res = await fetch('/hl/voices', { method: 'POST', body: form })
      const data = await res.json().catch(() => ({})) as { ok?: boolean; message?: string; voice_reference?: string; name?: string; status?: string }
      if (!res.ok || data.ok !== true || typeof data.voice_reference !== 'string' || data.voice_reference === '') {
        setError(typeof data.message === 'string' && data.message !== '' ? data.message : '声音生成失败，请稍后重试。')
        setPhase('error')
        return
      }
      const ref = data.voice_reference
      const name = typeof data.name === 'string' && data.name !== '' ? data.name : '我的声音'
      setPhase('processing'); setNote('正在生成你的音色（通常几十秒）…')
      let status = typeof data.status === 'string' ? data.status : ''
      for (let i = 0; i < 90; i += 1) {
        if (status === 'ready') { props.onCreated({ ref, name }); setPhase('idle'); return }
        if (status === 'failed') { setError('声音生成失败，请重试。'); setPhase('error'); return }
        await new Promise(r => window.setTimeout(r, 2_000))
        try {
          const sr = await fetch('/hl/voices/status', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ voice_reference: ref }),
          })
          const sd = await sr.json().catch(() => ({})) as { ok?: boolean; status?: string }
          if (typeof sd.status === 'string') status = sd.status
        } catch { /* 继续轮询 */ }
      }
      setError('声音生成还在进行中，请稍后在「资产空间 → 形象与声音」查看，或重试。')
      setPhase('error')
    } catch {
      setError('声音生成失败，请稍后重试。')
      setPhase('error')
    }
  }

  const reset = (): void => { setPhase('idle'); setError(''); setNote(''); setSeconds(0); secondsRef.current = 0 }
  return (
    <div className={css.wizRecBox}>
      <div className={css.wizSub}>请朗读一段话，录制约 15 秒的音频（10–30 秒都可以），直接生成你的专属声音，不用再去资产里克隆。</div>
      {phase === 'idle' ? (
        <div className={css.wizRecRow}>
          <button type="button" className={`${css.wizBtn} ${css.wizBtnPrimary}`} onClick={() => { void startRecording() }}>开始录制</button>
        </div>
      ) : null}
      {phase === 'recording' ? (
        <>
          <div className={css.wizRecTimer}>● 录制中 {String(seconds)}s / 15s（建议至少 10 秒，最长 30 秒）</div>
          <div className={css.wizRecRow}>
            <button type="button" className={`${css.wizBtn} ${css.wizBtnPrimary}`} onClick={stopRecording}>停止录制</button>
          </div>
        </>
      ) : null}
      {phase === 'done' ? (
        <>
          <audio controls src={previewUrl} className={css.wizRecAudio} />
          {note !== '' ? <div className={css.wizSub} style={{ color: '#b45309' }}>{note}</div> : null}
          <div className={css.wizRecRow}>
            <button type="button" className={`${css.wizBtn} ${css.wizBtnGhost}`} onClick={() => { void startRecording() }}>重新录制</button>
            <button type="button" className={`${css.wizBtn} ${css.wizBtnPrimary}`} onClick={() => { void useRecording() }}>使用这个声音</button>
          </div>
        </>
      ) : null}
      {phase === 'uploading' || phase === 'processing' ? (
        <div className={css.wizSub}>{phase === 'uploading' ? '正在上传录音…' : (note !== '' ? note : '正在生成你的音色…')}</div>
      ) : null}
      {phase === 'error' ? (
        <>
          <div className={css.wizSub} style={{ color: '#b45309' }}>{error !== '' ? error : '声音生成失败，请重试。'}</div>
          <div className={css.wizRecRow}>
            <button type="button" className={`${css.wizBtn} ${css.wizBtnGhost}`} onClick={reset}>重新录制</button>
          </div>
        </>
      ) : null}
      {error !== '' && phase !== 'error' ? <div className={css.wizSub} style={{ color: '#b45309' }}>{error}</div> : null}
    </div>
  )
}

export function safeNote(text: string): string {
  return text !== '' && !looksTechnical(text) ? text : ''
}

/**
 * 失败文案（产品化语言，零技术细节）。
 *
 * @param stage 失败发生的阶段
 *   · `'analyze'` —— 取素材 / 解析 / 理解阶段
 *   · `'generate'` —— 生成 / 产出阶段（已做的部分会保留）
 */
export function userFacingFailureMessage(stage: 'analyze' | 'generate'): string {
  /* 一句话只讲「接下来怎么办」，不重复标题、不重复摘要。
   * （1201 用户实测「重复了，提示内容留一个就可以」） */
  return stage === 'generate'
    ? '已经做好的部分都保留着，重试会从这里继续，不用从头再来。'
    : '可以重试再来一次；如果还是不行，把原素材文件直接上传是最稳妥的方式。'
}

/* ════════════════════════════════════════════════════════════════
 * 二、导航序列（原则 7：visited 是流水，不是导航序列）
 * ════════════════════════════════════════════════════════════════ */

/**
 * 把「访问流水」转成**可导航的步骤序列**。
 *
 * 三条铁律（都是 1130 真机事故倒推的）：
 *   ① 必须**去重**——回退几次后 `visited` 里会有重复屏，直接渲染会出一堆重复标签
 *   ② 必须**按 order 排序**——流水顺序 ≠ 业务顺序（用户可能跳过某步）
 *   ③ 必须**过滤掉瞬时屏**（如「分析中/生成中」）——它们不是可停留的位置
 *
 * @param visited 访问过的屏（流水，可含重复）
 * @param order   该模板的业务顺序（权威）
 * @param transient 不属于导航的瞬时屏（可选）
 * @returns 去重且有序的步骤序列
 */
export function computeNavSeq<S extends string>(
  visited: readonly S[],
  order: readonly S[],
  transient: readonly S[] = [],
): S[] {
  const skip = new Set<string>(transient)
  const seen = new Set<S>()
  for (const s of visited) {
    if (skip.has(s)) continue
    seen.add(s)
  }
  const ordered = order.filter(s => seen.has(s))
  const extra = [...seen].filter(s => !order.includes(s))
  return [...ordered, ...extra]
}

/* ════════════════════════════════════════════════════════════════
 * 三、快照持久化（按会话落盘，精确 session）
 * ════════════════════════════════════════════════════════════════ */

/** 快照写盘的默认去抖（ms）。太短会和轮询抢 IO，太长会丢最后一次修改。 */
const SNAPSHOT_DEBOUNCE_MS = 800

/**
 * 把向导快照按会话落盘到 `/hl/console-draft`。
 *
 * ## 为什么不能用 latest
 * `?latest=1` 取目录里 mtime 最新的文件——**可能是别的会话的**。
 * 1130 实测：第二支视频拿到第一支视频的文案稿。因此读写都只认**精确 session**。
 *
 * ## 为什么去抖
 * 向导每次输入都会变，但没必要每次都打网络。800ms 内的连续变化合并成一次写。
 *
 * @param sessionId 当前会话 id（空则不写——宁可丢快照也不写错会话）
 * @param snapshot  要持久化的内容（= **draft 文件的完整内容**，形如
 *                  `{ hlPosterWizard: {...} }`；一个会话只归属一个模板，
 *                  所以这里就是该模板的 key → 数据）
 * @param enabled   条件开关（如「还没有真实产出时不写」，避免脏快照）
 */
export function useWizardSnapshot(
  sessionId: string,
  snapshot: Record<string, unknown>,
  enabled = true,
): void {
  const lastSavedRef = useRef('')
  const timerRef = useRef<number | null>(null)
  const body = JSON.stringify(snapshot)
  useEffect(() => {
    if (!enabled || sessionId === '') return
    if (body === lastSavedRef.current) return
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      lastSavedRef.current = body
      void fetch('/hl/console-draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        /* ⭐O175ce（1202 全链审计，**骨架级重大 bug**）：
         *
         * 原写法是 `{ session, hlWizard: snapshot }` —— **漏了 `draft` 包装**。
         * 而宿主 `/hl/console-draft` 只读 `body.draft`：
         *     writeFileSync(file, JSON.stringify(data.draft ?? null))
         * 于是 `data.draft` 永远是 `undefined` → **每次写都把 draft 文件清成 `null`**。
         *
         * 后果（海报是当时唯一调用方，所以只有它中招）：
         *   · 向导快照**从未真正落盘过**；
         *   · 「回到第几步、填了什么」永远恢复不了，只能靠 `workflow-state`
         *     做粗粒度二级恢复（交付/生成/确认 三档）；
         *   · 更糟：这个覆盖写会**清掉同会话里别的 key**（等第二模板共用骨架时必炸）。
         *
         * 修正：把 snapshot 作为 `draft` 的**完整内容**发送，与宿主的读法对齐
         * （`draft: { hlPosterWizard: {...} }`）。同时宿主端改为 **merge 写**，
         * 双保险：任何模板写入都不会清掉别的模板的 key。 */
        body: JSON.stringify({ session: sessionId, draft: snapshot }),
      }).catch(() => { /* 快照写失败不阻塞用户操作 */ })
    }, SNAPSHOT_DEBOUNCE_MS)
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [body, enabled, sessionId, snapshot])
}

/* ════════════════════════════════════════════════════════════════
 * 四、通用组件
 * ════════════════════════════════════════════════════════════════ */

/** 文件大小格式化（上传进度、产物信息都要用）。 */
/* ⭐⭐⭐O344（2026-12-11 真机事故）：**交付就绪的单一判定**。
 *
 * ## 事故
 * 模型生成完 70 秒成片，已回传 `deliverable` 路径，但有一件事等用户定
 * → 回传 `status = 'wait_user'`。而右栏轮询只认 `status === 'done'`
 * → **永远不推进到结果页**，用户只看到「正在生成」和两个按钮，
 * 视频预览 / 做封面 / 去发布全部消失。
 * 全仓 8 个模板向导 `grep wait_user` = 0 —— 这是骨架级缺陷。
 *
 * ## 规则
 * 有非空 `deliverable` 且 `status ∈ {'done', 'wait_user'}` = **已有成片可看**。
 * `blocked` / `start` 即使有旧路径也不算本次交付完成。
 * ⛔ 各向导必须调本函数，不许再各写一份 `=== 'done'`（两份必然漂移）。
 */
export function isDeliverableReady(input: {
  status?: unknown
  deliverable?: unknown
}): boolean {
  const d = typeof input.deliverable === 'string' ? input.deliverable.trim() : ''
  if (d === '') return false
  return input.status === 'done' || input.status === 'wait_user'
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/**
 * 向导外壳：**自带导航箭头 + 步骤圆点条 + 教程卡槽位**。
 *
 * 新模板的每一屏都这样包：
 * ```tsx
 * return <WizardShell {...nav} tutorial={tutorialCard}>
 *   <div className={css.wizTitle}>…</div>
 *   …
 * </WizardShell>
 * ```
 *
 * ⛔ 不要在模板里自己写 ‹ › 箭头和圆点条——那会导致 8 个模板 8 套交互。
 */
export function WizardShell<S extends string>(props: {
  /** 顶部教程卡（可空） */
  tutorial?: ReactNode
  /** 去重后的步骤序列（用 `computeNavSeq` 算） */
  navSeq: readonly S[]
  /** 当前所在步骤的下标（-1 = 不在序列里） */
  navIdx: number
  /** 每步的中文名（圆点 tooltip 用） */
  labels: Readonly<Partial<Record<S, string>>>
  /** 右上角的「第 N 步 · 共 M 步」文案 */
  stepLabel: string
  /** 点箭头/圆点时跳到某步（回看，不改真实进度） */
  onLook: (s: S) => void
  /**
   * ⭐O175ca：**已到达的步骤集合**（可选）。
   * 传了它 → 未到达的圆点渲染为禁用（浅灰、不可点）。
   * 不传 → 全部可点（老行为，向后兼容）。
   *
   * 为什么需要：圆点条现在渲染**完整步序**（用户要求「能回退到每一步」），
   * 但「前进到还没填过的步骤」会让用户看到空表单 + 校验失败。
   * 所以：**可以往回看任何已走过的步，但不能跳到还没走到的步**。
   */
  reached?: readonly S[] | undefined
  /** 样式类名（不同模板的 CSS module 不同，由调用方传入）。
   *  ⚠️ 必须是 `string | undefined`：CSS module 类型是
   *  `Record<string, string | undefined>`（key 不存在时 undefined）。 */
  classNames: {
    shell: string | undefined
    top: string | undefined
    navGroup: string | undefined
    navArrow: string | undefined
    navArrowOff: string | undefined
    stepLabel: string | undefined
    stepDots: string | undefined
    stepDot: string | undefined
    stepDotDone: string | undefined
    stepDotOn: string | undefined
  }
  children: ReactNode
}): ReactNode {
  const { tutorial, navSeq, navIdx, labels, stepLabel, onLook, reached, classNames: c, children } = props
  const canGoBack = navIdx > 0
  /* ⭐O614：目标步未到达禁止前进（与圆点 reached 口径一致，防顶部箭头绕过选片保存校验）。 */
  const canGoForward = canStepForward(navSeq, navIdx, reached)
  /* ⚠️ 用下标而不是 lastIndexOf——后者在多步回退后会落到「最后一个同名项」，
   * 导致 navIdx-1 仍是同一屏（1130 实测「点上一步没反应」）。 */
  const goBack = (): void => {
    const prev = navIdx > 0 ? navSeq[navIdx - 1] : undefined
    if (prev !== undefined) onLook(prev)
  }
  const goForward = (): void => {
    if (!canGoForward) return
    const next = navSeq[navIdx + 1]
    if (next !== undefined) onLook(next)
  }
  return (
    <div className={c.shell}>
      {tutorial}
      <div className={c.top}>
        {/* ‹ › 并列在左（浏览器前进/后退习惯，1201 用户要求） */}
        <span className={c.navGroup}>
          <button
            type="button"
            className={`${c.navArrow} ${canGoBack ? '' : c.navArrowOff}`}
            onClick={goBack}
            disabled={!canGoBack}
            title="查看上一步（不影响已填写的内容）"
            aria-label="上一步"
          >
            ‹
          </button>
          <button
            type="button"
            className={`${c.navArrow} ${canGoForward ? '' : c.navArrowOff}`}
            onClick={goForward}
            disabled={!canGoForward}
            title="查看下一步"
            aria-label="下一步"
          >
            ›
          </button>
        </span>
        <span className={c.stepLabel}>{stepLabel}</span>
      </div>
      {/* 一物三用的分步圆点条：已完成=实心 / 当前=放大外环 / 未到达=浅灰；
       * 点任意点直达该步。⛔ 不要恢复底部「访问流水」chip 那一排。 */}
      <div className={c.stepDots} role="group" aria-label="步骤进度">
        {navSeq.map((s, i) => {
          const done = i < navIdx
          const active = i === navIdx
          const name = labels[s] ?? '其他步骤'
          /* O175ca：传了 reached 就禁用「还没走到」的点（防跳到空表单）。 */
          const unreached = reached !== undefined && !reached.includes(s)
          return (
            <button
              key={`${String(s)}-${String(i)}`}
              type="button"
              className={`${c.stepDot} ${done ? c.stepDotDone : ''} ${active ? c.stepDotOn : ''} ${unreached ? c.navArrowOff : ''}`}
              disabled={unreached}
              onClick={() => onLook(s)}
              title={name}
              aria-label={`${name}${active ? '（当前）' : ''}`}
              aria-current={active ? 'step' : undefined}
            />
          )
        })}
      </div>
      {children}
    </div>
  )
}
