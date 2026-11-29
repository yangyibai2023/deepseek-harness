/**
 * 形象与声音面板（O161 声音 / O162 合并形象，2026-11-29）
 *
 * 用户需求演进：
 *   O161「支持声音克隆，例如上传一段音频后，即可将声音克隆并存为资产；
 *        调用时输入文案，它就能将其读出来。」
 *   O162「我需要在'更多功能'里面增加一个'形象与声音'的功能……
 *        这里面可以单独克隆形象，也可以单独克隆声音。」
 *
 * ⇒ 两个分区**互相独立**：只克隆形象、只克隆声音、或两者都做，都成立。
 *   不强制「先有形象才能用声音」，也不把两者绑成一个流程。
 *
 * 本面板必须同时具备两件事，缺一不算完成：
 *   ① 声音资产：上传录音克隆 / 列表 / 试听 / 删除
 *   ② 朗读：选一个声音 + 输入文案 → 出声（旧设置页没有这一条）
 *
 * 为什么自包含而不复用 ui-settings-general 里的 HeightLabVoices：
 * 跨包导入源码会突破各包 tsconfig 的 rootDir 边界（实测 TS6059/TS6307），
 * 而「为复用去放宽 rootDir」会把整个插件的编译边界搞乱。声音面板本身
 * 只有列表 + 两个 fetch，自包含比破坏边界划算。
 *
 * 刻意只放声音，不打包形象/场景/人物：数字人 2026-10-22 已由用户拍板下线
 * （HEIGHTLAB_RETIRE_DIGITAL_HUMAN）。声音是独立复活的新能力，不该连带
 * 把已下线的形象入口一起放出来。
 */
import { useCallback, useEffect, useRef, useState } from 'react'

interface VoiceItem {
  voice_reference: string
  name?: string | null
  status: string
  preview_url?: string | null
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
  gap: '9px',
  padding: '12px',
  border: '1px solid rgba(127,127,127,0.22)',
  borderRadius: '12px',
}

const labelStyle: React.CSSProperties = {
  fontSize: '13px',
  fontWeight: 500,
  color: 'var(--dsw-alias-label-primary)',
}

const textareaStyle: React.CSSProperties = {
  width: '100%',
  minHeight: '88px',
  padding: '8px 10px',
  fontSize: '13px',
  lineHeight: 1.5,
  resize: 'vertical',
  borderRadius: '8px',
  border: '1px solid rgba(127,127,127,0.28)',
  background: 'transparent',
  color: 'var(--dsw-alias-label-primary)',
  fontFamily: 'inherit',
  boxSizing: 'border-box',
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

function primaryButtonStyle(disabled: boolean): React.CSSProperties {
  return {
    padding: '7px 16px',
    fontSize: '13px',
    borderRadius: '8px',
    border: 'none',
    cursor: disabled ? 'default' : 'pointer',
    background: disabled ? 'rgba(127,127,127,0.3)' : '#000',
    color: '#fff',
  }
}

function quietButtonStyle(disabled: boolean): React.CSSProperties {
  return {
    padding: '5px 10px',
    fontSize: '12px',
    borderRadius: '7px',
    cursor: disabled ? 'default' : 'pointer',
    border: '1px solid rgba(127,127,127,0.3)',
    background: 'transparent',
    color: 'var(--dsw-alias-label-secondary)',
  }
}

/** 统一把接口失败折成一句人话（绝不回显上游原文）。 */
async function errorText(response: Response): Promise<string> {
  const data = (await response.json().catch(() => ({}))) as { error?: string; message?: string }
  const message = data.error ?? data.message
  return typeof message === 'string' && message !== '' ? message : '操作失败，请稍后重试。'
}

interface AvatarItem {
  avatar_reference: string
  name?: string | null
  status: string
  preview_url?: string | null
}

export function HeightLabVoicePanel() {
  const [avatars, setAvatars] = useState<AvatarItem[]>([])
  const [avatarName, setAvatarName] = useState('')
  const [avatarBusy, setAvatarBusy] = useState(false)
  const avatarFileRef = useRef<HTMLInputElement | null>(null)
  const [voices, setVoices] = useState<VoiceItem[]>([])
  const [selected, setSelected] = useState<string>('')
  const [text, setText] = useState('')
  const [audioUrl, setAudioUrl] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [cloning, setCloning] = useState(false)
  const [voiceName, setVoiceName] = useState('')
  const fileRef = useRef<HTMLInputElement | null>(null)

  const loadVoices = useCallback(async (): Promise<void> => {
    try {
      const response = await fetch('/hl/voices')
      if (!response.ok) return
      const data = (await response.json().catch(() => ({}))) as { items?: VoiceItem[] }
      const items = Array.isArray(data.items) ? data.items : []
      setVoices(items)
      // 默认选中第一个可用声音，省掉用户多点一次。
      const firstReady = items.find(item => item.status === 'ready')
      setSelected(prev => (prev !== '' && items.some(i => i.voice_reference === prev) ? prev : firstReady?.voice_reference ?? ''))
    } catch { /* 列表失败不打扰用户 */ }
  }, [])

  const loadAvatars = useCallback(async (): Promise<void> => {
    try {
      const response = await fetch('/hl/avatars')
      if (!response.ok) return
      const data = (await response.json().catch(() => ({}))) as { items?: AvatarItem[] }
      if (Array.isArray(data.items)) setAvatars(data.items)
    } catch { /* 列表失败不打扰用户 */ }
  }, [])

  useEffect(() => { void loadVoices(); void loadAvatars() }, [loadVoices, loadAvatars])

  /* O162：克隆形象。走既有 /hl/avatars（HeyGen 标准照片形象），
   * 与声音**完全独立**——不共享任何状态或前置条件。 */
  const cloneAvatar = async (file: File): Promise<void> => {
    setAvatarBusy(true)
    setNotice(null)
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result ?? ''))
        reader.onerror = () => reject(new Error('read-failed'))
        reader.readAsDataURL(file)
      })
      const response = await fetch('/hl/avatars', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          image_base64: base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64,
          image_filename: file.name,
          ...(avatarName.trim() !== '' ? { name: avatarName.trim() } : {}),
        }),
      })
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean
        message?: string
        avatar_reference?: string
        operation_reference?: string
      }
      if (!response.ok || data.ok !== true || typeof data.avatar_reference !== 'string') {
        setNotice(typeof data.message === 'string' && data.message !== '' ? data.message : '形象创建失败，请稍后重试。')
        return
      }
      // 照片形象生成是异步的：轮询到 ready/failed（与设置页同一节奏）。
      const reference = data.avatar_reference
      setNotice('形象正在生成中，通常需要 1–2 分钟…')
      for (let i = 0; i < 60; i += 1) {
        await new Promise(r => window.setTimeout(r, 5_000))
        try {
          const statusResponse = await fetch('/hl/avatars/status', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ avatar_reference: reference, operation_reference: data.operation_reference }),
          })
          const statusData = (await statusResponse.json().catch(() => ({}))) as { ok?: boolean; status?: string }
          if (statusData.status === 'ready' || statusData.status === 'failed') break
        } catch { /* 继续轮询 */ }
      }
      setAvatarName('')
      setNotice('形象已保存，可以反复使用。')
      await loadAvatars()
    } catch {
      setNotice('网络异常，请稍后重试。')
    } finally {
      setAvatarBusy(false)
      if (avatarFileRef.current !== null) avatarFileRef.current.value = ''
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
        body: JSON.stringify({
          text: body,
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
      // 首合成会顺带收一次克隆费——如实告知，避免用户以为被重复扣费。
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
      const data = (await response.json().catch(() => ({}))) as {
        voice_reference?: string
        price_note?: string
      }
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
      if (fileRef.current !== null) fileRef.current.value = ''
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

  const readyVoices = voices.filter(item => item.status === 'ready')

  return (
    <div style={panelStyle}>
      <p style={hintStyle}>
        形象与声音各自独立：可以只克隆形象，也可以只克隆声音，或两者都做。
        声音克隆免费，用它配音时按字符计费。
      </p>

      {/* ⓪ 形象（O162）——与声音完全独立的分区 */}
      <div style={cardStyle}>
        <div style={labelStyle}>克隆我的形象</div>
        <p style={hintStyle}>上传一张清晰正面照（jpg / png）。生成需要 1–2 分钟。</p>
        <input
          style={{ ...textareaStyle, minHeight: 'auto', padding: '6px 10px', fontSize: '12px' }}
          value={avatarName}
          placeholder="给这个形象起个名字（可留空）"
          onChange={event => setAvatarName(event.target.value)}
          disabled={avatarBusy}
        />
        <div style={rowStyle}>
          <input
            ref={avatarFileRef}
            type="file"
            accept="image/jpeg,image/png,.jpg,.jpeg,.png"
            disabled={avatarBusy}
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file !== undefined) void cloneAvatar(file)
            }}
            style={{ fontSize: '12px' }}
          />
          {avatarBusy && <span style={hintStyle}>生成中…</span>}
        </div>
        {avatars.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {avatars.map(item => (
              <div key={item.avatar_reference} style={{ ...rowStyle, justifyContent: 'space-between' }}>
                <span style={{ fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' }}>
                  {item.name ?? item.avatar_reference}
                  {' · '}
                  {item.status === 'ready' ? '可用' : item.status === 'failed' ? '生成失败' : '生成中'}
                </span>
                {typeof item.preview_url === 'string' && item.preview_url !== '' && (
                  <img
                    src={item.preview_url}
                    alt=""
                    style={{ width: '32px', height: '32px', borderRadius: '8px', objectFit: 'cover' }}
                  />
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ① 克隆 */}
      <div style={cardStyle}>
        <div style={labelStyle}>克隆我的声音（独立于形象）</div>
        <p style={hintStyle}>上传一段 10 秒～5 分钟的录音（mp3 / wav / m4a，不超过 8MB）。</p>
        <input
          style={{ ...textareaStyle, minHeight: 'auto', padding: '6px 10px', fontSize: '12px' }}
          value={voiceName}
          placeholder="给这个声音起个名字（可留空）"
          onChange={event => setVoiceName(event.target.value)}
          disabled={cloning}
        />
        <div style={rowStyle}>
          <input
            ref={fileRef}
            type="file"
            accept="audio/mpeg,audio/wav,audio/mp4,.mp3,.wav,.m4a"
            disabled={cloning}
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file !== undefined) void cloneVoice(file)
            }}
            style={{ fontSize: '12px' }}
          />
          {cloning && <span style={hintStyle}>克隆中…</span>}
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
                padding: '5px 8px',
                fontSize: '12px',
                borderRadius: '7px',
                border: '1px solid rgba(127,127,127,0.28)',
                background: 'transparent',
                color: 'var(--dsw-alias-label-primary)',
              }}
            >
              <option value="">默认合成音</option>
              {readyVoices.map(item => (
                <option key={item.voice_reference} value={item.voice_reference}>
                  {item.name ?? item.voice_reference}
                </option>
              ))}
            </select>
          </div>
        )}
        <textarea
          style={textareaStyle}
          value={text}
          placeholder="粘贴或输入要朗读的文案（最多 4000 字）"
          onChange={event => setText(event.target.value)}
          disabled={busy}
        />
        <div style={rowStyle}>
          <button type="button" onClick={() => void speak()} disabled={busy} style={primaryButtonStyle(busy)}>
            {busy ? '合成中…' : '朗读'}
          </button>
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
                {item.name ?? item.voice_reference}
                {' · '}
                {item.status === 'ready' ? '可用' : item.status === 'training' ? '克隆中' : item.status}
              </span>
              <div style={rowStyle}>
                {typeof item.preview_url === 'string' && item.preview_url !== '' && (
                  <audio src={item.preview_url} controls style={{ height: '28px' }} />
                )}
                <button
                  type="button"
                  onClick={() => void removeVoice(item.voice_reference)}
                  disabled={busy}
                  style={quietButtonStyle(busy)}
                >
                  删除
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {notice !== null && <p style={hintStyle}>{notice}</p>}
    </div>
  )
}
