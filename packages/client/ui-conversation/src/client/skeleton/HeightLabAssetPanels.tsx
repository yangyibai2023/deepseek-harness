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
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'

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

const panelStyle: React.CSSProperties = {
  padding: '16px',
  display: 'flex',
  flexDirection: 'column',
  gap: '14px',
}

const cardStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '10px',
  padding: '14px',
  border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.22))',
  borderRadius: 'var(--dsw-radius-lg, 12px)',
  background: 'var(--dsw-alias-bg-l1, transparent)',
}

const labelStyle: React.CSSProperties = {
  fontSize: '13px',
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
    border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.28))',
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

/** 统一把接口失败折成一句人话（绝不回显上游原文）。 */
async function errorText(response: Response): Promise<string> {
  const data = (await response.json().catch(() => ({}))) as { error?: string; message?: string }
  const message = data.error ?? data.message
  return typeof message === 'string' && message !== '' ? message : '操作失败，请稍后重试。'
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
  onPick,
}: {
  accept: string
  disabled: boolean
  label: string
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
    reader.onerror = () => reject(new Error('读取文件失败'))
    reader.readAsDataURL(file)
  })
}

// ── 声音克隆面板 ──────────────────────────────────────────────────────

export function VoiceClonePanel() {
  const [voices, setVoices] = useState<VoiceItem[]>([])
  const [selected, setSelected] = useState('')
  const [text, setText] = useState('')
  const [audioUrl, setAudioUrl] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [cloning, setCloning] = useState(false)
  const [voiceName, setVoiceName] = useState('')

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

  const cloneVoice = async (file: File): Promise<void> => {
    const name = voiceName.trim() || file.name.replace(/\.[^.]+$/, '') || '我的声音'
    setCloning(true)
    setNotice(null)
    try {
      const form = new FormData()
      form.append('title', name)
      form.append('audio', file)
      const response = await fetch('/hl/voices', { method: 'POST', body: form })
      if (!response.ok) { setNotice(await errorText(response)); return }
      const data = (await response.json().catch(() => ({}))) as { voice_reference?: string; price_note?: string }
      if (typeof data.voice_reference !== 'string') {
        setNotice('声音克隆失败，请稍后重试。')
        return
      }
      setSelected(data.voice_reference)
      setVoiceName('')
      setNotice(data.price_note ?? '声音克隆已创建，可以直接用它朗读了。')
      await loadVoices()
    } catch {
      setNotice('网络异常，请稍后重试。')
    } finally {
      setCloning(false)
    }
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
        body: JSON.stringify({ text: body, ...(selected !== '' ? { voice_reference: selected } : {}) }),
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

  return (
    <div style={panelStyle}>
      {/* ① 克隆声音 */}
      <div style={cardStyle}>
        <div style={labelStyle}>克隆我的声音</div>
        <p style={hintStyle}>上传一段 10 秒～5 分钟的录音（mp3 / wav / m4a，不超过 8MB）。克隆免费。</p>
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
            label={cloning ? '正在克隆…' : '选择录音文件'}
            onPick={file => void cloneVoice(file)}
          />
        </div>
      </div>

      {/* ② 朗读 */}
      <div style={cardStyle}>
        <div style={labelStyle}>输入文案朗读</div>
        {readyVoices.length > 0 && (
          <div style={rowStyle}>
            <span style={hintStyle}>使用声音：</span>
            <select
              value={selected}
              onChange={event => setSelected(event.target.value)}
              style={{
                padding: '6px 8px',
                fontSize: '12px',
                borderRadius: 'var(--dsw-radius-md, 8px)',
                border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.28))',
                background: 'var(--dsw-alias-bg-base, transparent)',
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
        <textarea
          style={textFieldStyle()}
          value={text}
          placeholder="粘贴或输入要朗读的文案（最多 4000 字）"
          onChange={event => setText(event.target.value)}
          disabled={busy}
        />
        <div style={rowStyle}>
          <Button variant="primary" size="md" disabled={busy} onClick={() => void speak()}>
            {busy ? '正在合成…' : '开始朗读'}
          </Button>
          {audioUrl !== null && <audio src={audioUrl} controls style={{ height: '32px', flex: 1, minWidth: '180px' }} />}
        </div>
      </div>

      {/* ③ 我的声音 */}
      {voices.length > 0 && (
        <div style={cardStyle}>
          <div style={labelStyle}>
            我的声音
            <span style={{ ...hintStyle, marginLeft: '8px' }}>
              已用 {voices.filter(v => v.status !== 'deleting').length} 个
            </span>
          </div>
          {voices.map(item => (
            <div key={item.voice_reference} style={{ ...rowStyle, justifyContent: 'space-between' }}>
              <span style={{ fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' }}>
                {item.name ?? '未命名声音'}
                {' · '}
                {item.status === 'ready' ? '可用' : item.status === 'training' ? '克隆中' : '不可用'}
              </span>
              <div style={rowStyle}>
                {typeof item.preview_url === 'string' && item.preview_url !== '' && (
                  <audio src={item.preview_url} controls style={{ height: '28px' }} />
                )}
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => void removeVoice(item.voice_reference)}>
                  删除
                </Button>
              </div>
            </div>
          ))}
        </div>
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

  const saveFace = async (file: File): Promise<void> => {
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
          ...(faceName.trim() !== '' ? { name: faceName.trim() } : {}),
        }),
      })
      if (!response.ok) { setNotice(await errorText(response)); return }
      const data = (await response.json().catch(() => ({}))) as { face_reference?: string }
      if (typeof data.face_reference !== 'string') {
        setNotice('形象保存失败，请稍后重试。')
        return
      }
      setFaceName('')
      setNotice('形象已保存，做视频时可以反复使用。')
      await loadFaces()
    } catch {
      setNotice('网络异常，请稍后重试。')
    } finally {
      setBusy(false)
    }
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
      <div style={cardStyle}>
        <div style={labelStyle}>上传我的形象照片</div>
        <p style={hintStyle}>
          一张清晰正面照（jpg / png / webp，不超过 12MB）。保存免费，用它生成视频时才按视频计费。
        </p>
        <input
          style={singleLineStyle()}
          value={faceName}
          placeholder="给这个形象起个名字（可留空）"
          onChange={event => setFaceName(event.target.value)}
          disabled={busy}
        />
        <div style={rowStyle}>
          <HiddenFilePicker
            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            disabled={busy}
            label={busy ? '正在保存…' : '选择照片'}
            onPick={file => void saveFace(file)}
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

      {faces.length > 0 && (
        <div style={cardStyle}>
          <div style={labelStyle}>
            我的形象
            <span style={{ ...hintStyle, marginLeft: '8px' }}>已用 {faces.length} 个</span>
          </div>
          {faces.map(item => (
            <div key={item.face_reference} style={{ ...rowStyle, justifyContent: 'space-between' }}>
              <div style={rowStyle}>
                {typeof item.image_url === 'string' && item.image_url !== '' && (
                  <img
                    src={item.image_url}
                    alt=""
                    style={{ width: '40px', height: '40px', borderRadius: 'var(--dsw-radius-md, 8px)', objectFit: 'cover' }}
                  />
                )}
                <span style={{ fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' }}>
                  {item.name ?? '未命名形象'}
                </span>
              </div>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => void removeFace(item.face_reference)}>
                删除
              </Button>
            </div>
          ))}
        </div>
      )}

      {notice !== null && <p style={hintStyle}>{notice}</p>}
    </div>
  )
}
