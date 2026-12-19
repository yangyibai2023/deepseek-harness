/**
 * 资产面板（O165，2026-11-29 用户拍板拆分）
 *
 * 用户原话：
 *   「你把它拆成两个：一个叫'声音克隆'，一个叫'形象定制'。那他们每一个都是
 *    独立右侧边栏的创作面板，面板就不会乱了。每一个都足够简单，按钮全是中文，
 *    怎么还有英文呢？并且这个 UI 符合 DSH 原生的状态。」
 *
 * 因此本文件导出**两个独立组件**，各自只做一件事：
 *   - VoiceClonePanel：上传录音克隆声音 + 输入文案朗读 + 我的声音
 *   - FaceClonePanel：上传正面照保存形象 + 我的形象
 *
 * 三条硬约束（逐条对应上面的用户要求）：
 *   ① **两个面板独立**——不共享 state、不互相依赖、可以只用一个
 *   ② **按钮全中文**——原生 `<input type="file">` 会把按钮渲染成英文
 *      「Choose File / no file selected」（浏览器内置文案，无法改），
 *      所以隐藏原生 input，用 DSH 原生 Button 触发（点击后 programmatic click）
 *   ③ **UI 用 DSH 原生组件**——按钮用 ui-primitives 的 Button（primary/outline
 *      variant），输入框用 DSH token 变量，不自己手搓颜色
 *
 * 刻意**不使用** `<input type="file">` 的可见形态：那是英文的来源。
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { RemoteThumb } from './RemoteThumb'

interface VoiceItem {
  voice_reference: string
  name?: string | null
  status: string
  preview_url?: string | null
}

interface FaceItem {
  face_reference: string
  name?: string | null
  status: string
  image_url?: string | null
}

/* ── ⭐O234 配音价格（展示积分口径，⛔ 不写钱）
 *
 * 换算链（全部来自服务端权威定义，不在前端另算）：
 *   `DISPLAY_CREDITS_PER_CNY = 1000`（¥1 = 1000 展示积分）
 *   `UNITS_PER_CNY = 500000/7.03 ≈ 71123.8`
 *   ⇒ 1 积分 = 71.12 units
 *
 * 上游成本（MiniMax 国内站官方价，1 汉字 = 2 字符）：
 *   hd    ¥3.50/万字符 = ¥7.00/万汉字
 *   turbo ¥2.00/万字符 = ¥4.00/万汉字
 * 售价 = 成本 × 3 倍加价（与 New API fork 里的
 *   HEIGHTLAB_MINIMAX_VOICE_QUOTA_PER_KCHAR / _CLONE_QUOTA 同源）：
 *   hd    → 150,000 units/千字符 = 2,109 积分/千字符
 *   turbo →  90,000 units/千字符 = 1,265 积分/千字符
 *   克隆  → 2,250,000 units/个   = 31,635 积分/个（首次合成时一次性）
 *
 * ⛔ 这些数字改动必须同步 `scripts/verify-minimax-voice-pricing.mjs`
 *   （门禁会两路互证 units 与人民币路径）。
 * ⛔ 1 个汉字按 2 字符计 —— 中文用户的真实感受是「每万汉字 x 积分」。 */
const VOICE_PRICE: Record<'speech-2.8-hd' | 'speech-2.8-turbo', { perKChar: number; label: string; desc: string }> = {
  'speech-2.8-hd': { perKChar: 2109, label: '高保真', desc: '音质最好（2,109 积分/千字符）' },
  'speech-2.8-turbo': { perKChar: 1265, label: '快速', desc: '更快更省（1,265 积分/千字符）' },
}

/** 文案 → 计费字符数（与上游同口径：汉字 2、字母/标点/空格各 1）。 */
function billableChars(input: string): number {
  let n = 0
  for (const ch of input) n += /[\u4e00-\u9fff]/.test(ch) ? 2 : 1
  return n
}

/* ⭐O310 二轮（用户令「按运营面板的 UI 规范做，包括间距」）：对齐
 * 一级页设计规范——tab 行贴顶（顶 12px）、tab 与内容 gap ≥ 20px。 */
const panelStyle: React.CSSProperties = {
  padding: '12px 16px 16px',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'stretch',
  gap: '20px',
}

/* ── ⭐O234（2026-12-03 用户）「这个页面的规范也要用无边框的，就像我们刚刚改过
 * 的那种子页面那种感觉，保持无边框、简洁。」
 *
 * ⛔ 原来这里是 `border: 1px solid ...` —— 违反全站「无边框、用灰底色块区分」
 * 规范（用户 2026-11-22 起多次强调，与 O228 的模式切换胶囊同族修正）。
 * ✅ 改成灰底色块：rgba(127,127,127,0.055)（比 0.07 略浅，因为这里卡片较多，
 * 0.07 叠三层会显脏）。
 */
/* ⭐O310 二轮：灰底与内距对齐 opsCard 基准（0.07 + 16px 18px）。
 * O234 当时的 0.055 是「三卡同屏叠灰怕显脏」的权宜；现在拆成两视图、
 * 单屏最多两卡，回到规范值 0.07。 */
const cardStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '10px',
  padding: '16px 18px',
  border: 'none',
  borderRadius: 'var(--dsw-radius-lg, 12px)',
  background: 'rgba(127,127,127,0.07)',
}

/* ⭐O310 二轮：对齐 opsCardTitle（14px/500）——「输入文案朗读」等卡内标题。 */
const labelStyle: React.CSSProperties = {
  fontSize: '14px',
  fontWeight: 500,
  color: 'var(--dsw-alias-label-primary)',
}

const hintStyle: React.CSSProperties = {
  fontSize: '12px',
  lineHeight: 1.5,
  color: 'var(--dsw-alias-label-tertiary)',
  margin: 0,
}

const rowStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  flexWrap: 'wrap',
}

/** 文本输入框：走 DSH token，不手搓颜色。 */
function textFieldStyle(): React.CSSProperties {
  return {
    width: '100%',
    minHeight: '80px',
    padding: '8px 10px',
    fontSize: '13px',
    lineHeight: 1.5,
    resize: 'vertical',
    borderRadius: 'var(--dsw-radius-md, 8px)',
    /* O234：输入控件同样遵守「无边框」规范 —— 用灰底 + 圆角区分，不画线。 */
    border: 'none',
    background: 'transparent',
    color: 'var(--dsw-alias-label-primary)',
    fontFamily: 'inherit',
    boxSizing: 'border-box',
  }
}

/** 单行输入框（起名用）。 */
function singleLineStyle(): React.CSSProperties {
  return { ...textFieldStyle(), minHeight: 'auto', padding: '7px 10px' }
}

/** 统一把接口失败折成一句人话（绝不回显上游原文）。
 * ⭐O496（1215 实测：形象定制上传失败，界面只显示 `CHARACTER_CREATE_FAILED`）：
 * 桥接层失败体是 `{ error: 'CODE_LIKE_THIS', message: '中文原因' }`。
 * 旧实现先取 `error` → 把错误码原样印给用户，真正的原因（如「视频超过 50MB 限制」）被吞。
 * ⇒ **人话 message 优先**；error 只在不像全大写错误码时兜底。 */
async function errorText(response: Response): Promise<string> {
  const data = (await response.json().catch(() => ({}))) as { error?: string; message?: string }
  const msg = typeof data.message === 'string' ? data.message.trim() : ''
  if (msg !== '') return msg
  const err = typeof data.error === 'string' ? data.error.trim() : ''
  if (err !== '' && !/^[A-Z0-9_]+$/.test(err)) return err
  return '操作失败，请稍后重试。'
}

/**
 * ⭐O176f（1202 用户实测「原有的人物/声音/形象必须能真实改名，目前不管用」）
 *
 * 行内改名：点「改名」原位变输入框 + 保存/取消。不用 Modal（DSH 没有原生
 * 中文 Modal，自绘一个反而破坏原生感），也不用 window.prompt（英文且阻塞）。
 *
 * ⛔ 关键：**失败必须显示原因**。用户说「改名不管用」的现场就是
 *    `POST /faces/:ref/rename` 在网关上返回 404（端点未部署），
 *    而旧 UI 只有资产空间那一处有改名，且失败时的提示被吞掉。
 *    这里把失败原因如实回显（errorText 已折成人话）。
 */
function RenameRow({
  currentName,
  disabled,
  onRename,
}: {
  currentName: string
  disabled: boolean
  onRename: (name: string) => Promise<boolean>
}) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(currentName)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (!editing) {
    return (
      <Button
        variant="ghost"
        size="sm"
        disabled={disabled}
        onClick={() => { setValue(currentName); setErr(null); setEditing(true) }}
      >
        改名
      </Button>
    )
  }
  const submit = async (): Promise<void> => {
    const next = value.trim()
    if (next === '' || next === currentName) { setEditing(false); return }
    setSaving(true)
    setErr(null)
    const ok = await onRename(next)
    setSaving(false)
    if (ok) setEditing(false)
    else setErr('改名没成功，请稍后再试。')
  }
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
      <input
        style={{ ...singleLineStyle(), width: '140px' }}
        value={value}
        onChange={e => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') void submit(); if (e.key === 'Escape') setEditing(false) }}
        disabled={saving}
        autoFocus
      />
      <Button variant="primary" size="sm" disabled={saving} onClick={() => void submit()}>
        {saving ? '保存中…' : '保存'}
      </Button>
      <Button variant="ghost" size="sm" disabled={saving} onClick={() => setEditing(false)}>
        取消
      </Button>
      {err !== null && <span style={{ ...hintStyle, width: '100%' }}>{err}</span>}
    </div>
  )
}

/**
 * 隐藏的文件选择器 + 中文触发按钮。
 *
 * 为什么必须这样：浏览器原生 `<input type="file">` 的按钮文案是**浏览器内置**
 * 的（Chrome/WebKit 显示 "Choose File" + "no file selected"），CSS 改不了、
 * 属性改不了。唯一办法是把它 `display:none`，用我们自己的中文按钮
 * programmatic click() 触发。
 */
function HiddenFilePicker({
  accept,
  disabled,
  label,
  hint,
  onPick,
}: {
  accept: string
  disabled: boolean
  label: string
  /* ⭐O310：格式/时长约束从整句灰字压成按钮右侧的小字提示（用户令「简化」）。
   * 保留提示本身是必要的——否则上传失败用户不知道为什么。 */
  hint?: string
  onPick: (file: File) => void
}) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        disabled={disabled}
        style={{ display: 'none' }}
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file !== undefined) onPick(file)
          // 重置，允许连续选同一个文件
          event.target.value = ''
        }}
      />
      <Button
        variant="outline"
        size="md"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
      >
        {label}
      </Button>
      {hint !== undefined && hint !== '' && (
        <span style={{ ...hintStyle, fontSize: 11 }}>{hint}</span>
      )}
    </>
  )
}

/** 读文件为 base64（去掉 data URL 前缀）。 */
function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const raw = String(reader.result ?? '')
      resolve(raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw)
    }
    reader.onerror = () => { reject(new Error('读取文件失败')) }
    reader.readAsDataURL(file)
  })
}

// ── 声音克隆面板 ──────────────────────────────────────────────────────

/* ⭐O310 三轮共享：向导外壳（复刻向导同款视觉——上一步箭头 + 圆点进度 +
 * 「第 N 步 · 共 M 步」）。面板内联实现，不跨包 import WizardShell
 * （rootDir 边界实测会炸，见 WORK-LOG-archive-early M4）。 */
const STEP_TITLE_STYLE: React.CSSProperties = {
  fontSize: 16, fontWeight: 600, color: 'var(--dsw-alias-label-primary)', margin: 0,
}

function WizardChrome(props: {
  step: number
  total: number
  onBack: () => void
  backDisabled?: boolean
}): ReactNode {
  const { step, total, onBack, backDisabled } = props
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <button
        type="button"
        aria-label="上一步"
        disabled={backDisabled === true || step <= 1}
        onClick={onBack}
        style={{
          width: 26, height: 26, borderRadius: 8, border: 'none',
          background: 'rgba(127,127,127,0.07)', color: 'var(--dsw-alias-label-secondary)',
          fontSize: 14, lineHeight: 1, cursor: 'pointer',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontFamily: 'inherit',
          opacity: step <= 1 ? 0.35 : 1,
        }}
      >
        ‹
      </button>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1 }}>
        {Array.from({ length: total }, (_, i) => (
          <span
            key={i}
            aria-hidden="true"
            style={{
              width: i + 1 === step ? 8 : 6,
              height: i + 1 === step ? 8 : 6,
              borderRadius: 999,
              background: i + 1 === step ? 'var(--dsw-alias-label-primary)' : 'rgba(127,127,127,0.35)',
              transition: 'all 0.15s ease',
            }}
          />
        ))}
      </div>
      <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)', whiteSpace: 'nowrap' }}>
        第 {step} 步 · 共 {total} 步
      </span>
    </div>
  )
}

function WizardFooter(props: { label: string; onClick: () => void; disabled?: boolean }): ReactNode {
  return (
    <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 2 }}>
      <Button variant="primary" size="md" disabled={props.disabled === true} onClick={props.onClick}>
        {props.label}
      </Button>
    </div>
  )
}

export function VoiceClonePanel() {
  const [voices, setVoices] = useState<VoiceItem[]>([])
  const [selected, setSelected] = useState('')
  const [text, setText] = useState('')
  const [audioUrl, setAudioUrl] = useState<string | null>(null)
  /* ⭐O310：克隆时上游同步合成的试听音频（克隆卡内就地播放）。 */
  const [demoAudio, setDemoAudio] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [cloning, setCloning] = useState(false)
  const [voiceName, setVoiceName] = useState('')
  /* ⭐O234（2026-12-03 用户）音质档位：高保真 / 快速（价格不同，必须让用户选）。
   * 默认 hd —— 与后端 voice_studio 工具的默认一致。 */
  const [ttsModel, setTtsModel] = useState<'speech-2.8-hd' | 'speech-2.8-turbo'>('speech-2.8-hd')
  /* ⭐O573 修订（1219 用户令）：声音克隆两种使用方式——「配音使用」暂未支持（灰显），
   * 「在视频中使用」可用（克隆音色在爆款复刻 / 口播向导里选中后交给视频模型）。 */
  const [usageMode, setUsageMode] = useState<'video' | 'tts'>('video')

  const loadVoices = useCallback(async (): Promise<void> => {
    try {
      const response = await fetch('/hl/voices')
      if (!response.ok) return
      const data = (await response.json().catch(() => ({}))) as { items?: VoiceItem[] }
      const items = Array.isArray(data.items) ? data.items : []
      setVoices(items)
      const firstReady = items.find(item => item.status === 'ready')
      setSelected(prev => (prev !== '' && items.some(i => i.voice_reference === prev) ? prev : firstReady?.voice_reference ?? ''))
    } catch { /* 列表失败不打扰用户 */ }
  }, [])

  useEffect(() => { void loadVoices() }, [loadVoices])

  const cloneVoice = async (file: File): Promise<boolean> => {
    const name = voiceName.trim() || file.name.replace(/\.[^.]+$/, '') || '我的声音'
    setCloning(true)
    setNotice(null)
    try {
      const form = new FormData()
      form.append('title', name)
      form.append('audio', file)
      const response = await fetch('/hl/voices', { method: 'POST', body: form })
      if (!response.ok) { setNotice(await errorText(response)); return false }
      const data = (await response.json().catch(() => ({}))) as {
        voice_reference?: string
        price_note?: string
        /* ⭐O310：克隆时上游同步合成的试听音频 —— 拿到就播，让用户当场
         * 听到自己克隆的声音（同时证明音色已被激活，不会 7 天失效）。 */
        demo_audio?: string
        activated_at?: number
      }
      if (typeof data.voice_reference !== 'string') {
        setNotice('声音克隆失败，请稍后重试。')
        return false
      }
      setSelected(data.voice_reference)
      setVoiceName('')
      /* ⭐O310 克隆即激活：demo_audio 是上游在克隆时同步合成的试听。
       * 拿到它 = 音色已被「使用」= 不会被 7 天规则回收。 */
      if (typeof data.demo_audio === 'string' && data.demo_audio !== '') {
        setDemoAudio(data.demo_audio)
        setNotice('声音克隆成功，请试听确认音色。')
      } else {
        setNotice(data.price_note ?? '声音克隆已创建，可以直接用它朗读了。')
      }
      await loadVoices()
      return true
    } catch {
      setNotice('网络异常，请稍后重试。')
      return false
    } finally {
      setCloning(false)
    }
  }

  /* O176f：改名 → /hl/voices/:ref/rename（桥已转发 talking-head/voices/:ref/rename） */
  const renameVoice = async (reference: string, next: string): Promise<boolean> => {
    try {
      const response = await fetch(`/hl/voices/${encodeURIComponent(reference)}/rename`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: next }),
      })
      if (!response.ok) { setNotice(await errorText(response)); return false }
      await loadVoices()
      setNotice('已改名。')
      return true
    } catch { setNotice('网络异常，请稍后重试。'); return false }
  }

  const removeVoice = async (reference: string): Promise<void> => {
    setBusy(true)
    try {
      const response = await fetch(`/hl/voices/${encodeURIComponent(reference)}`, { method: 'DELETE' })
      if (!response.ok) { setNotice(await errorText(response)); return }
      if (selected === reference) setSelected('')
      await loadVoices()
    } catch {
      setNotice('网络异常，请稍后重试。')
    } finally {
      setBusy(false)
    }
  }

  const speak = async (): Promise<void> => {
    const body = text.trim()
    if (body === '') { setNotice('请先输入要朗读的文案。'); return }
    if ([...body].length > 4000) { setNotice('文案过长（最多 4000 字），请分段朗读。'); return }
    setBusy(true)
    setNotice(null)
    try {
      const response = await fetch('/api/content-tools/audio/tts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        /* O232：把用户选的音质档位真正传给后端（不传=网关卡死在 hd，等于没选）。 */
        body: JSON.stringify({
          text: body,
          model: ttsModel,
          ...(selected !== '' ? { voice_reference: selected } : {}),
        }),
      })
      if (!response.ok) { setNotice(await errorText(response)); return }
      const data = (await response.json().catch(() => ({}))) as {
        success?: boolean
        data?: { audio_url?: string; price_note?: string; clone_fee_charged?: number }
      }
      if (data.success !== true || typeof data.data?.audio_url !== 'string') {
        setNotice('配音失败，请稍后重试。')
        return
      }
      setAudioUrl(data.data.audio_url)
      if (typeof data.data.clone_fee_charged === 'number' && data.data.clone_fee_charged > 0) {
        setNotice('本次为这个声音的首次配音，已按官方口径收取一次声音克隆费，之后不再收。')
      } else {
        setNotice(data.data.price_note ?? null)
      }
    } catch {
      setNotice('网络异常，请稍后重试。')
    } finally {
      setBusy(false)
    }
  }

  const readyVoices = voices.filter(item => item.status === 'ready')
  /* ⭐⭐⭐O310 三轮（2026-12-07 用户令）：面板必须遵循右侧控制台的
   * 「下一步、下一步」向导逻辑——不能两屏平铺。
   * 三步：① 克隆我的声音 → ② 试听确认 → ③ 朗读与声音库。
   * 交互规格对齐复刻向导（O172/O295/O297）：圆点进度 + 上一步箭头 +
   * 「第 N 步 · 共 3 步」 + 底部主按钮「下一步」。O297 标准模式：一屏一个主输入。 */
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1)
  const [pendingFile, setPendingFile] = useState<File | null>(null)

  return (
    <div style={panelStyle}>
      <WizardChrome
        step={wizardStep}
        total={3}
        onBack={() => setWizardStep(wizardStep === 3 ? 2 : 1)}
        backDisabled={wizardStep === 1 || cloning || busy}
      />

      {/* ⭐O573 修订（1219 用户令）：使用方式二选一——配音使用灰显（暂未支持），在视频中使用可用。 */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={labelStyle}>使用方式</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <button
            type="button"
            disabled
            aria-disabled="true"
            style={{
              display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 3,
              padding: '10px 12px', border: 'none', borderRadius: 12,
              background: 'rgba(127,127,127,0.05)', opacity: 0.5,
              cursor: 'not-allowed', textAlign: 'left', fontFamily: 'inherit',
              color: 'var(--dsw-alias-label-tertiary)',
            }}
          >
            <span style={{ fontSize: 13, fontWeight: 600 }}>配音使用</span>
            <span style={{ fontSize: 11 }}>暂未支持</span>
          </button>
          <button
            type="button"
            onClick={() => setUsageMode('video')}
            aria-pressed={usageMode === 'video'}
            style={{
              display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 3,
              padding: '10px 12px', border: 'none', borderRadius: 12,
              background: usageMode === 'video' ? 'rgba(17,17,17,0.9)' : 'rgba(127,127,127,0.07)',
              cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit',
              color: usageMode === 'video' ? '#fff' : 'var(--dsw-alias-label-primary)',
            }}
          >
            <span style={{ fontSize: 13, fontWeight: 600 }}>在视频中使用</span>
            <span style={{ fontSize: 11, color: usageMode === 'video' ? 'rgba(255,255,255,0.65)' : 'var(--dsw-alias-label-tertiary)' }}>
              在爆款复刻 / 口播向导里选这条声音，生成时直接交给模型
            </span>
          </button>
        </div>
      </div>

      {/* ═══ 第 1 步 · 克隆我的声音（O297 标准模式：一屏一个主输入=上传录音） ═══ */}
      {wizardStep === 1 && (
        <>
          <h3 style={STEP_TITLE_STYLE}>克隆我的声音</h3>
          <div style={cardStyle}>
            <input
              style={singleLineStyle()}
              value={voiceName}
              placeholder="给这个声音起个名字（可留空）"
              onChange={event => setVoiceName(event.target.value)}
              disabled={cloning}
            />
            <div style={rowStyle}>
              <HiddenFilePicker
                accept="audio/mpeg,audio/wav,audio/mp4,.mp3,.wav,.m4a"
                disabled={cloning}
                label={pendingFile === null ? '上传录音' : `已选：${pendingFile.name.length > 16 ? pendingFile.name.slice(0, 16) + '…' : pendingFile.name}`}
                hint="mp3 / wav / m4a · 10 秒～5 分钟"
                onPick={file => setPendingFile(file)}
              />
            </div>
            <p style={{ ...hintStyle, fontSize: 11 }}>
              首次朗读时一次性扣 31,635 积分
            </p>
          </div>
          <WizardFooter
            label={cloning ? '正在克隆…' : '下一步'}
            onClick={() => {
              void (async () => {
                if (pendingFile === null) return
                const okFlag = await cloneVoice(pendingFile)
                if (okFlag) setWizardStep(2)
              })()
            }}
            disabled={pendingFile === null || cloning}
          />
        </>
      )}

      {/* ═══ 第 2 步 · 试听确认（克隆即激活：demo 在克隆时已合成） ═══ */}
      {wizardStep === 2 && (
        <>
          <h3 style={STEP_TITLE_STYLE}>试听你的声音</h3>
          <div style={cardStyle}>
            {demoAudio !== null ? (
              <audio src={demoAudio} controls autoPlay style={{ width: '100%', height: 34 }} />
            ) : (
              <p style={hintStyle}>未取得试听音频，可直接进入下一步朗读。</p>
            )}
            <p style={{ ...hintStyle, fontSize: 11 }}>
              该音色已激活：可长期复用，不会因闲置被上游回收。
            </p>
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 10 }}>
            <Button
              variant="ghost" size="md"
              onClick={() => { setDemoAudio(null); setPendingFile(null); setWizardStep(1) }}
            >
              重新克隆
            </Button>
            <Button variant="primary" size="md" onClick={() => setWizardStep(3)}>
              下一步
            </Button>
          </div>
        </>
      )}

      {/* ═══ 第 3 步 · 声音库 + 朗读 ═══ */}
      {wizardStep === 3 && (
        <>
          <div style={cardStyle}>
            <div style={labelStyle}>我的声音</div>
            {voices.length === 0 && (
              <p style={hintStyle}>还没有声音。点上方 ‹ 回到第 1 步克隆。</p>
            )}
            {voices.map((item) => {
              const usable = item.status === 'ready'
              return (
                <div
                  key={item.voice_reference}
                  style={{
                    display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, rowGap: 4,
                    padding: '8px 10px', borderRadius: 'var(--dsw-radius-md, 8px)',
                    background: selected === item.voice_reference
                      ? 'var(--dsw-alias-bg-layer-1, #fff)'
                      : 'rgba(127,127,127,0.07)',
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{ display: 'flex', flexShrink: 0, color: 'var(--dsw-alias-label-tertiary)' }}
                  >
                    <svg width={16} height={16} viewBox="0 0 16 16" fill="none" style={{ display: 'block' }}>
                      <path
                        d="M8 2.5a2 2 0 0 0-2 2v3a2 2 0 0 0 4 0v-3a2 2 0 0 0-2-2Z"
                        stroke="currentColor" strokeWidth="1.4"
                      />
                      <path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                    </svg>
                  </span>
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0, flex: '1 1 auto' }}>
                    <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.name ?? '未命名声音'}
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--dsw-alias-label-tertiary)', whiteSpace: 'nowrap' }}>
                      {item.status === 'ready' ? '可用' : item.status === 'training' ? '克隆中' : '不可用'}
                    </span>
                  </span>
                  <Button
                    variant={usable && selected === item.voice_reference ? 'primary' : 'ghost'}
                    size="sm"
                    disabled={!usable || busy}
                    onClick={() => setSelected(item.voice_reference)}
                  >
                    {selected === item.voice_reference ? '已选' : '用'}
                  </Button>
                  {typeof item.preview_url === 'string' && item.preview_url !== '' && (
                    <audio src={item.preview_url} controls style={{ height: 26, width: 88, flexShrink: 0 }} />
                  )}
                  <span style={{ display: 'flex', gap: 2, flexShrink: 0 }}>
                    <RenameRow
                      currentName={item.name ?? ''}
                      disabled={busy}
                      onRename={next => renameVoice(item.voice_reference, next)}
                    />
                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => void removeVoice(item.voice_reference)}>
                      删除
                    </Button>
                  </span>
                </div>
              )
            })}
          </div>

          {/* ⭐O573 修订（1219 用户令）：配音使用暂未支持——整卡灰显、控件禁用（保留结构可回滚）。 */}
          <div style={{ ...cardStyle, opacity: 0.55 }}>
            <div style={labelStyle}>输入文案朗读 · 配音使用（暂未支持）</div>
            {readyVoices.length > 0 && (
              <div style={rowStyle}>
                <span style={hintStyle}>使用声音：</span>
                <select
                  value={selected}
                  disabled
                  onChange={event => setSelected(event.target.value)}
                  style={{
                    padding: '6px 8px', fontSize: '12px',
                    borderRadius: 'var(--dsw-radius-md, 8px)',
                    border: 'none',
                    background: 'var(--dsh-opaque-base, var(--dsw-alias-bg-base, transparent))',
                    color: 'var(--dsw-alias-label-primary)',
                  }}
                >
                  <option value="">默认合成音</option>
                  {readyVoices.map(item => (
                    <option key={item.voice_reference} value={item.voice_reference}>
                      {item.name ?? '未命名声音'}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {(Object.keys(VOICE_PRICE) as Array<keyof typeof VOICE_PRICE>).map((key) => {
                const active = ttsModel === key
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTtsModel(key)}
                    aria-pressed={active}
                    style={{
                      padding: '5px 12px', border: 'none', borderRadius: 999,
                      background: active ? 'var(--dsw-alias-bg-layer-1, #fff)' : 'rgba(127,127,127,0.07)',
                      boxShadow: active ? '0 1px 3px rgba(0,0,0,0.07)' : 'none',
                      color: active ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
                      fontSize: 12, fontWeight: active ? 600 : 400,
                      cursor: 'pointer', fontFamily: 'inherit',
                    }}
                  >
                    {VOICE_PRICE[key].label}
                  </button>
                )
              })}
            </div>
            <textarea
              style={textFieldStyle()}
              value={text}
              placeholder="配音使用暂未支持"
              onChange={event => setText(event.target.value)}
              disabled
            />
            {(() => {
              const chars = billableChars(text)
              const credits = Math.ceil((chars / 1000) * VOICE_PRICE[ttsModel].perKChar)
              return (
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <span style={hintStyle}>{chars.toLocaleString()} 字符</span>
                  <span style={{ ...hintStyle, color: 'var(--dsw-alias-label-secondary)' }}>
                    预计 <strong>{credits.toLocaleString()} 积分</strong>
                  </span>
                </div>
              )
            })()}
            <div style={rowStyle}>
              <Button variant="primary" size="md" disabled onClick={() => void speak()}>
                {busy ? '正在合成…' : '开始朗读'}
              </Button>
              {audioUrl !== null && <audio src={audioUrl} controls style={{ height: '32px', flex: 1, minWidth: '180px' }} />}
            </div>
          </div>
          {/* ⭐O573 修订（1219 用户令）：「在视频中使用」说明——当前可直接使用的路径。 */}
          <div style={{ ...cardStyle, background: 'rgba(127,127,127,0.05)' }}>
            <div style={labelStyle}>在视频中使用</div>
            <p style={hintStyle}>
              在「爆款复刻」或「口播视频」向导的声音页选「用我的资产声音」，挑中这条声音后，生成视频时会直接交给模型使用，无需另外配音。
            </p>
          </div>
        </>
      )}

      {notice !== null && <p style={hintStyle}>{notice}</p>}
    </div>
  )
}

// ── 形象定制面板 ──────────────────────────────────────────────────────

export function FaceClonePanel() {
  const [faces, setFaces] = useState<FaceItem[]>([])
  const [faceName, setFaceName] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  /* ⭐O310 三轮共享：形象定制同样走「下一步」向导（用户令「把这个效果也应用到
   * 形象定制」，含进度效果）。两步：① 上传照片保存 → ② 我的形象。 */
  const [wizardStep, setWizardStep] = useState<1 | 2>(1)
  const [pendingPhoto, setPendingPhoto] = useState<File | null>(null)

  const loadFaces = useCallback(async (): Promise<void> => {
    try {
      const response = await fetch('/hl/faces')
      if (!response.ok) {
        // 云端网关还没部署 /faces 时给出可读提示，不静默失败
        setNotice('形象服务暂时不可用，请稍后重试。')
        return
      }
      const data = (await response.json().catch(() => ({}))) as { items?: FaceItem[] }
      if (Array.isArray(data.items)) setFaces(data.items)
    } catch { /* 列表失败不打扰用户 */ }
  }, [])

  useEffect(() => { void loadFaces() }, [loadFaces])

  const saveFace = async (file: File): Promise<boolean> => {
    if (faceName.trim() === '') { setNotice('请先给这个形象写个名字。'); return false }
    // 本地先预览，用户能立刻看到选对了图
    const localUrl = URL.createObjectURL(file)
    setPreview((prev) => {
      if (prev !== null) URL.revokeObjectURL(prev)
      return localUrl
    })
    setBusy(true)
    setNotice(null)
    try {
      const base64 = await readAsBase64(file)
      const response = await fetch('/hl/faces', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          image_base64: base64,
          image_filename: file.name,
          name: faceName.trim(),
        }),
      })
      if (!response.ok) { setNotice(await errorText(response)); return false }
      const data = (await response.json().catch(() => ({}))) as { face_reference?: string }
      if (typeof data.face_reference !== 'string') {
        setNotice('形象保存失败，请稍后重试。')
        return false
      }
      setFaceName('')
      setNotice('形象已保存，做视频时可以反复使用。')
      await loadFaces()
      return true
    } catch {
      setNotice('网络异常，请稍后重试。')
      return false
    } finally {
      setBusy(false)
    }
  }

  /* O176f：改名 → /hl/faces/:ref/rename */
  const renameFace = async (reference: string, next: string): Promise<boolean> => {
    try {
      const response = await fetch(`/hl/faces/${encodeURIComponent(reference)}/rename`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: next }),
      })
      if (!response.ok) { setNotice(await errorText(response)); return false }
      await loadFaces()
      setNotice('已改名。')
      return true
    } catch { setNotice('网络异常，请稍后重试。'); return false }
  }

  const removeFace = async (reference: string): Promise<void> => {
    setBusy(true)
    try {
      const response = await fetch(`/hl/faces/${encodeURIComponent(reference)}`, { method: 'DELETE' })
      if (!response.ok) { setNotice(await errorText(response)); return }
      await loadFaces()
    } catch {
      setNotice('网络异常，请稍后重试。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={panelStyle}>
      <WizardChrome
        step={wizardStep}
        total={2}
        onBack={() => setWizardStep(1)}
        backDisabled={wizardStep === 1 || busy}
      />

      {/* ═══ 第 1 步 · 上传形象照片（O297 标准模式：一屏一个主输入） ═══ */}
      {wizardStep === 1 && (
        <>
          <h3 style={STEP_TITLE_STYLE}>上传我的形象照片</h3>
          <div style={cardStyle}>
            <p style={hintStyle}>
              一张清晰正面照（jpg / png / webp）。保存免费，用它生成视频时才按视频计费。
            </p>
            <input
              style={singleLineStyle()}
              value={faceName}
              placeholder="给这个形象起个名字（必填）"
              onChange={event => setFaceName(event.target.value)}
              disabled={busy}
            />
            <div style={rowStyle}>
              <HiddenFilePicker
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                disabled={busy}
                label={pendingPhoto === null ? '选择照片' : `已选：${pendingPhoto.name.length > 14 ? pendingPhoto.name.slice(0, 14) + '…' : pendingPhoto.name}`}
                onPick={file => setPendingPhoto(file)}
              />
              {preview !== null && (
                <img
                  src={preview}
                  alt=""
                  style={{ width: '48px', height: '48px', borderRadius: 'var(--dsw-radius-md, 8px)', objectFit: 'cover' }}
                />
              )}
            </div>
          </div>
          <WizardFooter
            label={busy ? '正在保存…' : '保存并下一步'}
            onClick={() => {
              void (async () => {
                if (pendingPhoto === null) return
                const okFlag = await saveFace(pendingPhoto)
                if (okFlag) setWizardStep(2)
              })()
            }}
            disabled={pendingPhoto === null || busy || faceName.trim() === ''}
          />
          {faceName.trim() === '' ? (
            <p style={{ ...hintStyle, color: '#b45309' }}>请先给这个形象写个名字（必填，避免和其他形象混淆）。</p>
          ) : null}
        </>
      )}

      {/* ═══ 第 2 步 · 我的形象 ═══ */}
      {wizardStep === 2 && (
        <>
          <div style={cardStyle}>
            <div style={labelStyle}>我的形象</div>
            {faces.map(item => (
              <div key={item.face_reference} style={{ ...rowStyle, justifyContent: 'space-between' }}>
                <div style={rowStyle}>
                  {typeof item.image_url === 'string' && item.image_url !== '' && (
                    <RemoteThumb
                      src={item.image_url}
                      style={{ width: '40px', height: '40px', borderRadius: 'var(--dsw-radius-md, 8px)', objectFit: 'cover' }}
                      emptyText="无图"
                    />
                  )}
                  <span style={{ fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' }}>
                    {item.name ?? '未命名形象'}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <RenameRow
                    currentName={item.name ?? ''}
                    disabled={busy}
                    onRename={next => renameFace(item.face_reference, next)}
                  />
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => void removeFace(item.face_reference)}>
                    删除
                  </Button>
                </div>
              </div>
            ))}
          </div>
          <WizardFooter
            label="再创建一个"
            onClick={() => setWizardStep(1)}
            disabled={busy}
          />
        </>
      )}

      {notice !== null && <p style={hintStyle}>{notice}</p>}
    </div>
  )
}

// ── 人物（视频创建：形象 + 声音一体）──────────────────────────────────

// ── 人物（视频创建：形象 + 声音一体）──────────────────────────────────

/* ⭐⭐⭐O176f（1202 用户实测三条要求）
 *
 * 用户原话：
 *   ①「在'更多能力'里面创建人物、形象或声音，都必须能真实创建并保存；
 *     同时，原来已存在的人物、声音或形象，也必须能真实改名（我刚才发现
 *     目前不管用）。」
 *   ②「当我上传视频来创建人物时，如果上传的视频超过 15 秒，系统需要能够
 *     自动截取 15 秒。」
 *   ③「视频上传后，系统需要调用后台去生成人物资产。这个过程是否需要增加
 *     一个进度条，来显示'正在保存'、'正在生成'、'成功'等状态？」
 *
 * ## 三个设计判断（都要能被用户看出来）
 * 1. **进度必须分阶段且真实**：上传大视频的 base64 传输、服务端 ffmpeg
 *    截取/抽音/抽帧都要时间（几十秒级别的视频可能就是 20~40s）。
 *    一个假转圈会让用户以为卡死 → 必须给「正在上传 → 正在处理 → 已完成」
 *    这种**有语义**的阶段，且阶段推进要基于真实完成的事件，不是定时器。
 * 2. **截取必须告知**：服务端会自动截前 15 秒（用户要求②），
 *    但**不能静默**——完成后必须显示「已自动截取前 15 秒」，
 *    否则用户会以为自己存的是完整视频。
 * 3. **改名必须真的写进去**：走 `/hl/characters/:ref/rename`。
 *    ⚠️ 该端点必须已部署到网关；404 时给出明确提示而不是静默失败
 *    （见下方 rename 的错误分流）——这正是用户「改名不管用」的现场。
 */
interface CharacterPanelItem {
  character_reference: string
  name?: string | null
  video_url?: string | null
  audio_url?: string | null
  frame_urls?: string[] | null
}

/** 进度阶段：只用于展示，推进由真实事件驱动。 */
type CharPhase = 'idle' | 'reading' | 'uploading' | 'processing' | 'done' | 'error'

const CHAR_PHASE_TEXT: Record<CharPhase, string> = {
  idle: '',
  reading: '正在读取视频…',
  uploading: '正在上传…',
  processing: '正在生成人物（截取、提取声音、抓取画面）…',
  done: '已完成',
  error: '未完成',
}

export function CharacterClonePanel() {
  const [items, setItems] = useState<CharacterPanelItem[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [phase, setPhase] = useState<CharPhase>('idle')
  /** 本次是否发生过自动截取（服务端回报的 truncated）。 */
  const [truncatedNote, setTruncatedNote] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)

  /* ── ⭐⭐O236（2026-12-03 用户拍板）同一张脸 + 同一个声音，两种建法 ────────
   *   mode='video' → 一段说话视频（形象+声音一次取到，最省事）
   *   mode='photo' → 照片 + 录音（可直接录，也可选音频文件）
   * ⛔ 不做成两个入口：用户明确「总计就是 2 个（形象定制 + 声音克隆），
   *   不会乱」。所以这里是**一个面板内的两个 tab**。 */
  const [mode, setMode] = useState<'video' | 'photo'>('video')
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [photoPreview, setPhotoPreview] = useState<string | null>(null)
  const [audioFile, setAudioFile] = useState<File | null>(null)
  const [audioPreview, setAudioPreview] = useState<string | null>(null)
  /** MediaRecorder 状态：null=未录，'recording'=录制中，'done'=已录好 */
  const [recState, setRecState] = useState<null | 'recording' | 'done'>(null)
  const [recError, setRecError] = useState<string | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const recChunksRef = useRef<Blob[]>([])
  const recTimerRef = useRef<number | null>(null)
  const [recSeconds, setRecSeconds] = useState(0)
  const photoInputRef = useRef<HTMLInputElement | null>(null)
  const audioInputRef = useRef<HTMLInputElement | null>(null)
  /* ⭐O310 三轮共享：形象定制同样套「下一步」向导（用户令「把这个效果也应用到
   * 形象定制，包括进度的效果」）。两步：① 创建人物（建法选择+上传/录制，
   * 创建逻辑零改动）→ ② 我的人物。phase='done'（创建成功）自动翻页。 */
  const [wizardStep, setWizardStep] = useState<1 | 2>(1)
  useEffect(() => {
    if (phase === 'done') setWizardStep(2)
  }, [phase])

  const load = useCallback(async (): Promise<void> => {
    try {
      const response = await fetch('/hl/characters')
      if (!response.ok) {
        setNotice('人物资产服务暂时不可用，请稍后重试。')
        return
      }
      const data = (await response.json().catch(() => ({}))) as { items?: CharacterPanelItem[] }
      if (Array.isArray(data.items)) setItems(data.items)
    } catch { /* 列表失败不打扰用户 */ }
  }, [])

  useEffect(() => { void load() }, [load])

  const upload = async (file: File): Promise<void> => {
    if (name.trim() === '') { setNotice('请先给这个人物写个名字。'); return }
    setNotice(null)
    setTruncatedNote(null)
    setPhase('reading')
    try {
      /* ① 读文件 → base64（大文件这一步就要几秒，必须给反馈） */
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result ?? ''))
        reader.onerror = () => { reject(new Error('read failed')) }
        reader.readAsDataURL(file)
      })
      setPhase('uploading')
      /* ② 上传 + 服务端处理（截取/抽音/抽帧都在服务端，可能 20~60s） */
      const response = await fetch('/hl/characters', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          video_base64: base64,
          filename: file.name,
          name: name.trim(),
        }),
      })
      setPhase('processing')
      if (!response.ok) {
        setNotice(await errorText(response))
        setPhase('error')
        return
      }
      const data = (await response.json().catch(() => ({}))) as {
        character_reference?: string
        truncated?: boolean
        duration_seconds?: number
      }
      if (typeof data.character_reference !== 'string') {
        setNotice('人物保存失败，请稍后重试。')
        setPhase('error')
        return
      }
      setPhase('done')
      setNotice('人物已保存，做视频时可以整套复用（形象 + 声音）。')
      /* ⭐O497：通知右侧向导等其它面板刷新人物清单（它们原先只在进屏时拉一次） */
      window.dispatchEvent(new CustomEvent('hl:characters-changed'))
      if (data.truncated === true) {
        setTruncatedNote(
          `原视频超过 15 秒，已自动截取前 15 秒${typeof data.duration_seconds === 'number' ? `（${data.duration_seconds} 秒）` : ''}。`,
        )
      }
      setName('')
      await load()
      /* 完成态保留 3 秒再归位，让用户看清「已完成」；不用定时器推进阶段，
       * 只用于收尾视觉。 */
      window.setTimeout(() => { setPhase('idle') }, 3000)
    } catch {
      setNotice('网络异常，请稍后重试。')
      setPhase('error')
    } finally {
      if (fileRef.current !== null) fileRef.current.value = ''
    }
  }

  /* O176f：改名 → /hl/characters/:ref/rename */
  const rename = async (reference: string, next: string): Promise<boolean> => {
    try {
      const response = await fetch(`/hl/characters/${encodeURIComponent(reference)}/rename`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: next }),
      })
      if (!response.ok) { setNotice(await errorText(response)); return false }
      await load()
      setNotice('已改名。')
      return true
    } catch { setNotice('网络异常，请稍后重试。'); return false }
  }

  const remove = async (reference: string): Promise<void> => {
    try {
      const response = await fetch(`/hl/characters/${encodeURIComponent(reference)}`, { method: 'DELETE' })
      if (!response.ok) { setNotice(await errorText(response)); return }
      await load()
      window.dispatchEvent(new CustomEvent('hl:characters-changed'))
    } catch { setNotice('网络异常，请稍后重试。') }
  }

  /* ── O236 照片 + 录音：创建 ────────────────────────────────────────────
   * 两者都必填 —— 有脸没声音、有声音没脸都不构成「人物」。
   * 服务端会校验并返回明确缺哪一半，这里也先做一次前置拦截（省一次往返）。 */
  const createFromPhoto = async (): Promise<void> => {
    if (name.trim() === '') { setNotice('请先给这个人物写个名字。'); return }
    if (photoFile === null) { setNotice('请先选择一张正面照。'); return }
    if (audioFile === null) { setNotice('请先录一段音或选择音频文件。'); return }
    if (photoFile.size > 12 * 1024 * 1024) { setNotice('照片超过 12MB，换一张试试。'); return }
    if (audioFile.size > 20 * 1024 * 1024) { setNotice('录音超过 20MB，换一段试试。'); return }
    setNotice(null)
    setPhase('reading')
    try {
      const toB64 = (f: File): Promise<string> => new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result ?? ''))
        reader.onerror = () => reject(new Error('read-failed'))
        reader.readAsDataURL(f)
      })
      const [imgB64, audB64] = await Promise.all([toB64(photoFile), toB64(audioFile)])
      setPhase('uploading')
      const response = await fetch('/hl/characters', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          image_base64: imgB64, image_filename: photoFile.name,
          audio_base64: audB64, audio_filename: audioFile.name,
          name: name.trim(),
        }),
      })
      setPhase('processing')
      if (!response.ok) { setNotice(await errorText(response)); setPhase('idle'); return }
      const data = (await response.json().catch(() => ({}))) as { success?: boolean; error?: string }
      if (data.success !== true) { setNotice(data.error ?? '创建失败，请稍后重试。'); setPhase('idle'); return }
      /* 成功后清空表单，让用户看到「东西真的进去了」。 */
      setPhotoFile(null); setAudioFile(null)
      setPhotoPreview(null); setAudioPreview(null)
      setRecState(null); setRecSeconds(0)
      setName('')
      await load()
      setPhase('idle')
      setNotice('形象已创建（照片 + 录音）。')
      window.dispatchEvent(new CustomEvent('hl:characters-changed'))
    } catch {
      setPhase('idle')
      setNotice('创建失败，请稍后重试。')
    }
  }

  /* ── O236 直接录音（MediaRecorder）───────────────────────────────────
   * 用户要求「可以直接点击录音也可上传声音文件」。
   * 产物是 webm/opus（mac/win 默认），服务端统一转 mp3 —— 这里不做客户端转码。 */
  const startRecording = async (): Promise<void> => {
    setRecError(null)
    if (typeof navigator === 'undefined' || navigator.mediaDevices === undefined) {
      setRecError('这个环境不支持录音，请改用「选择音频文件」。')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const chunks: Blob[] = []
      recChunksRef.current = chunks
      const rec = new MediaRecorder(stream)
      recorderRef.current = rec
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data) }
      rec.onstop = () => {
        stream.getTracks().forEach(t => t.stop())
        if (recTimerRef.current !== null) { window.clearInterval(recTimerRef.current); recTimerRef.current = null }
        if (chunks.length === 0) { setRecError('没有录到声音，再试一次。'); setRecState(null); return }
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' })
        const ext = blob.type.includes('mp4') ? 'm4a' : 'webm'
        const file = new File([blob], `recording.${ext}`, { type: blob.type })
        setAudioFile(file)
        setAudioPreview(URL.createObjectURL(blob))
        setRecState('done')
      }
      rec.start()
      setRecState('recording')
      setRecSeconds(0)
      recTimerRef.current = window.setInterval(() => { setRecSeconds(v => v + 1) }, 1000)
    } catch {
      setRecError('拿不到麦克风权限，请在系统设置里允许后再试，或改用「选择音频文件」。')
    }
  }
  const stopRecording = (): void => {
    const rec = recorderRef.current
    if (rec !== null && rec.state !== 'inactive') rec.stop()
  }

  const busy = phase === 'reading' || phase === 'uploading' || phase === 'processing'

  return (
    <div style={panelStyle}>
      <WizardChrome
        step={wizardStep}
        total={2}
        onBack={() => setWizardStep(1)}
        backDisabled={wizardStep === 1 || busy}
      />

      {/* ═══ 第 1 步 · 创建人物（建法选择 + 上传/录制 + 真实进度条） ═══ */}
      {wizardStep === 1 && (
        <div style={cardStyle}>
          {/* ⭐O310 二轮：卡内标题「形象定制」删——tab 即名字（与声音面板同规则）。
         * ⭐O236 建法二选一（无边框灰底胶囊，与全站规范一致） */}
          <div style={{ display: 'flex', gap: 8 }}>
            {([
              { id: 'video' as const, label: '上传视频', desc: '形象+声音一次取到' },
              { id: 'photo' as const, label: '照片 + 录音', desc: '自由组合' },
            ]).map((opt) => {
              const active = mode === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={busy}
                  onClick={() => { setMode(opt.id); setNotice(null) }}
                  style={{
                    flex: '1 1 0',
                    textAlign: 'left',
                    padding: '8px 10px',
                    border: 'none',
                    borderRadius: 'var(--dsw-radius-md, 8px)',
                    background: active ? 'var(--dsw-alias-bg-layer-1, #fff)' : 'rgba(127,127,127,0.055)',
                    boxShadow: active ? '0 1px 3px rgba(0,0,0,0.07)' : 'none',
                    color: active ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
                    cursor: busy ? 'not-allowed' : 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: active ? 600 : 500 }}>{opt.label}</div>
                  <div style={{ fontSize: 11, marginTop: 2, opacity: 0.75 }}>{opt.desc}</div>
                </button>
              )
            })}
          </div>

          {mode === 'video' ? (
            <>
              <p style={hintStyle}>
                上传一段正脸看镜头、自然说话的短视频（2~15 秒）。形象与声音会一起取到；
                超过 15 秒会自动截取前 15 秒。
              </p>
              <input
                ref={fileRef}
                type="file"
                accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
                style={{ display: 'none' }}
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (file !== undefined) void upload(file)
                }}
              />
              <div style={rowStyle}>
                <input
                  style={{ ...singleLineStyle(), flex: '1 1 160px' }}
                  value={name}
                  placeholder="给它起个名字（必填）"
                  onChange={event => setName(event.target.value)}
                  disabled={busy}
                />
                <Button variant="primary" size="md" disabled={busy || name.trim() === ''} onClick={() => fileRef.current?.click()}>
                  {busy ? '处理中…' : '选择视频'}
                </Button>
              </div>
              {name.trim() === '' ? (
                <p style={{ ...hintStyle, color: '#b45309' }}>请先给这个人物写个名字（必填，避免和其他人物混淆）。</p>
              ) : null}
            </>
          ) : (
            <>
              <p style={hintStyle}>
                一张正面照 + 一段录音（10 秒以上）。有脸有声音才算一个完整形象；
                录音可直接录，也可选音频文件。
              </p>
              {/* ① 照片 */}
              <input
                ref={photoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                style={{ display: 'none' }}
                onChange={(event) => {
                  const f = event.target.files?.[0]
                  if (f === undefined) return
                  setPhotoFile(f)
                  if (photoPreview !== null) URL.revokeObjectURL(photoPreview)
                  setPhotoPreview(URL.createObjectURL(f))
                }}
              />
              <div style={rowStyle}>
                {photoPreview !== null && (
                  <img src={photoPreview} alt="" style={{ width: 44, height: 44, borderRadius: 8, objectFit: 'cover' }} />
                )}
                <Button variant="ghost" size="md" disabled={busy} onClick={() => photoInputRef.current?.click()}>
                  {photoFile === null ? '选择正面照' : '换一张'}
                </Button>
                {photoFile !== null && <span style={hintStyle}>{photoFile.name}</span>}
              </div>
              {/* ② 录音：录制 or 选文件 */}
              <input
                ref={audioInputRef}
                type="file"
                accept="audio/mpeg,audio/wav,audio/mp4,audio/webm,.mp3,.wav,.m4a,.webm,.ogg"
                style={{ display: 'none' }}
                onChange={(event) => {
                  const f = event.target.files?.[0]
                  if (f === undefined) return
                  setAudioFile(f)
                  if (audioPreview !== null) URL.revokeObjectURL(audioPreview)
                  setAudioPreview(URL.createObjectURL(f))
                  setRecState(null)
                }}
              />
              <div style={rowStyle}>
                {recState === 'recording' ? (
                  <Button variant="primary" size="md" onClick={stopRecording}>
                    停止录音（{recSeconds}s）
                  </Button>
                ) : (
                  <Button variant="ghost" size="md" disabled={busy} onClick={() => void startRecording()}>
                    {recState === 'done' ? '重新录制' : '点击录音'}
                  </Button>
                )}
                <Button variant="ghost" size="md" disabled={busy} onClick={() => audioInputRef.current?.click()}>
                  选择音频文件
                </Button>
                {audioFile !== null && <span style={hintStyle}>{audioFile.name}</span>}
              </div>
              {audioPreview !== null && <audio src={audioPreview} controls style={{ height: 32 }} />}
              {recError !== null && <p style={{ ...hintStyle, color: '#b45309' }}>{recError}</p>}
              {/* ③ 名字 + 提交 */}
              <div style={rowStyle}>
                <input
                  style={{ ...singleLineStyle(), flex: '1 1 160px' }}
                  value={name}
                  placeholder="给它起个名字（必填）"
                  onChange={event => setName(event.target.value)}
                  disabled={busy}
                />
                <Button
                  variant="primary"
                  size="md"
                  disabled={busy || photoFile === null || audioFile === null || name.trim() === ''}
                  onClick={() => void createFromPhoto()}
                >
                  {busy ? '创建中…' : '创建形象'}
                </Button>
              </div>
              {name.trim() === '' ? (
                <p style={{ ...hintStyle, color: '#b45309' }}>请先给这个人物写个名字（必填，避免和其他人物混淆）。</p>
              ) : null}
            </>
          )}
          {/* ⭐进度条：阶段文字由真实事件驱动（reading→uploading→processing→done） */}
          {phase !== 'idle' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div
                style={{
                  height: 4,
                  borderRadius: 999,
                  background: 'var(--dsw-alias-border-l2, rgba(127,127,127,0.22))',
                  overflow: 'hidden',
                }}
                role="progressbar"
                aria-valuetext={CHAR_PHASE_TEXT[phase]}
              >
                <div
                  style={{
                    height: '100%',
                    width: phase === 'done' ? '100%' : phase === 'error' ? '100%' : phase === 'processing' ? '78%' : phase === 'uploading' ? '45%' : '12%',
                    background: phase === 'error'
                      ? 'var(--dsw-alias-label-tertiary, #999)'
                      : 'var(--dsw-alias-brand-primary, #1f6feb)',
                    transition: 'width 400ms ease',
                    borderRadius: 999,
                  }}
                />
              </div>
              <span style={{ ...hintStyle, color: phase === 'error' ? 'var(--dsw-alias-label-tertiary)' : 'var(--dsw-alias-label-secondary)' }}>
                {CHAR_PHASE_TEXT[phase]}
              </span>
            </div>
          )}
        </div>
      )}

      {truncatedNote !== null && (
        <p style={{ ...hintStyle, color: 'var(--dsw-alias-label-secondary)' }}>{truncatedNote}</p>
      )}
      {notice !== null && <p style={hintStyle}>{notice}</p>}

      {/* ═══ 第 2 步 · 我的人物 ═══ */}
      {wizardStep === 2 && items.length > 0 && (
        <div style={cardStyle}>
          <div style={labelStyle}>
            我的人物
            <span style={{ ...hintStyle, marginLeft: '8px' }}>已用 {items.length} 个</span>
          </div>
          <div style={{ ...rowStyle, marginBottom: 4 }}>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => setWizardStep(1)}>
              再创建一个
            </Button>
          </div>
          {items.map((item) => {
            const poster = (item.frame_urls ?? [])[0]
            return (
              <div key={item.character_reference} style={{ ...rowStyle, justifyContent: 'space-between' }}>
                <div style={rowStyle}>
                  {typeof poster === 'string' && poster !== '' && (
                    <RemoteThumb
                      src={poster}
                      style={{ width: '40px', height: '40px', borderRadius: 'var(--dsw-radius-md, 8px)', objectFit: 'cover' }}
                      emptyText="无图"
                    />
                  )}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span style={{ fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' }}>
                      {item.name ?? '未命名人物'}
                    </span>
                    <span style={hintStyle}>
                      {item.audio_url != null ? '形象 + 声音' : '只有形象'}
                    </span>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <RenameRow
                    currentName={item.name ?? ''}
                    disabled={busy}
                    onRename={next => rename(item.character_reference, next)}
                  />
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => void remove(item.character_reference)}>
                    删除
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
