/**
 * 资产空间 ·「形象与声音」分栏（O166，2026-11-29 用户需求）
 *
 * 用户原话：
 *   「在资产空间左侧边栏新增一个分栏，叫'形象与声音'。该分栏的页面要和
 *    '更多能力'页面一样，里面新建两个菜单，分别叫'形象'和'声音'。」
 *   「这两个菜单里要存放我们现有的具体形象和声音，并且支持对它们进行
 *    删除、改名等操作。」
 *
 * 结构：两张入口卡（形象 / 声音，与「更多能力」页卡片同款样式）→
 * 点卡进入对应管理列表（带返回钮）。列表支持：
 *   - 形象：缩略图 + 名字 + 改名 + 删除
 *   - 声音：试听 + 名字 + 改名 + 删除
 *
 * 交互约定：
 *   - 全中文（沿用 O165 的结论：原生 file input 的英文内置文案必须隐藏）
 *   - 删除用**两段式按钮**（点一下变「确认删除？」，再点执行，3 秒自动还原）
 *     ——不弹系统 confirm（那是英文且不原生），也没有引入 Modal 的必要
 *   - 改名用**行内编辑**（点「改名」原位变 input，回车或点保存提交）
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './ConversationRoot.module.css'

interface FaceItem {
  face_reference: string
  name?: string | null
  status: string
  image_url?: string | null
}

interface VoiceItem {
  voice_reference: string
  name?: string | null
  status: string
  preview_url?: string | null
}

type View = 'menu' | 'faces' | 'voices'

/* O168（2026-11-29 用户实测「溢出页面了，太丑」）：左右内距必须与
 * HubPage 的 hubPageStyle 同款 clamp(24px,4vw,48px)——此前写的 '8px 0'
 * 左右为 0，卡片图标与文字直接贴边甚至溢出。 */
const pageStyle: CSSProperties = {
  width: '100%',
  flex: 1,
  minHeight: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
  padding: '12px clamp(24px, 4vw, 48px) 48px',
  overflowY: 'auto',
  boxSizing: 'border-box',
  background: 'var(--dsw-alias-bg-base)',
}

/* ── 行式卡（与「更多能力」页 studioCard 同值，O168 改齐 DSH 原生形态）──
 * 此前是 minmax(220px) 两列网格，卡片内图标+文字布局与原生行卡不一致且溢出。
 * 以下值逐一照抄 HeightLabHubPage.tsx 的 studioGridStyle / studioCardStyle /
 * studioIconWrapStyle / studioTextStyle / studioNameStyle / studioDescStyle。 */
const sectionGridStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  maxWidth: 960,
}

const cardStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 14,
  padding: 8,
  margin: '0 -8px',
  border: 'none',
  borderRadius: 'var(--dsw-radius-xl, 20px)',
  background: 'transparent',
  textAlign: 'left',
  boxSizing: 'border-box',
  cursor: 'pointer',
}

const iconWrapStyle: CSSProperties = {
  flex: 'none',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 48,
  height: 48,
  borderRadius: 'var(--dsw-radius-lg, 12px)',
  border: '0.5px solid var(--dsw-alias-border-l3, rgba(0,0,0,0.12))',
  background: 'transparent',
  color: 'var(--dsw-alias-label-secondary, #61666B)',
}

const nameStyle: CSSProperties = {
  fontSize: 14,
  fontWeight: 500,
  lineHeight: '20px',
  color: 'var(--dsw-alias-label-primary)',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
}

const descStyle: CSSProperties = {
  fontSize: 13,
  lineHeight: '18px',
  color: 'var(--dsw-alias-label-tertiary)',
  display: '-webkit-box',
  WebkitBoxOrient: 'vertical',
  WebkitLineClamp: 1,
  overflow: 'hidden',
}

const listStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
  maxWidth: 960,
}

const rowStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  padding: '10px 12px',
  border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.22))',
  borderRadius: 'var(--dsw-radius-lg, 12px)',
  background: 'var(--dsw-alias-bg-l1, transparent)',
}

const textInputStyle: CSSProperties = {
  minHeight: 'auto',
  padding: '6px 10px',
  fontSize: 13,
  borderRadius: 'var(--dsw-radius-md, 8px)',
  border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.28))',
  background: 'transparent',
  color: 'var(--dsw-alias-label-primary)',
  fontFamily: 'inherit',
  boxSizing: 'border-box',
}

const hintText: CSSProperties = { fontSize: 12, color: 'var(--dsw-alias-label-tertiary)', margin: 0 }

/** 统一把接口失败折成一句人话（绝不回显上游原文）。 */
async function errorText(response: Response): Promise<string> {
  const data = (await response.json().catch(() => ({}))) as { error?: string; message?: string }
  const message = data.error ?? data.message
  return typeof message === 'string' && message !== '' ? message : '操作失败，请稍后重试。'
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

/** 两段式删除按钮：点一下变「确认删除？」，再点执行；3 秒不点自动还原。 */
function DeleteButton({ disabled, onDelete }: { disabled: boolean; onDelete: () => void }) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const timer = window.setTimeout(() => setArmed(false), 3000)
    return () => window.clearTimeout(timer)
  }, [armed])
  return (
    <Button
      variant={armed ? 'primary' : 'ghost'}
      size="sm"
      disabled={disabled}
      onClick={() => {
        if (armed) {
          setArmed(false)
          onDelete()
        } else {
          setArmed(true)
        }
      }}
    >
      {armed ? '确认删除？' : '删除'}
    </Button>
  )
}

/** 行内改名：点「改名」原位变输入框，回车或点「保存」提交。 */
function RenameInline({
  currentName,
  disabled,
  onSave,
}: {
  currentName: string
  disabled: boolean
  onSave: (name: string) => Promise<boolean>
}) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(currentName)
  const [saving, setSaving] = useState(false)
  if (!editing) {
    return (
      <Button
        variant="ghost"
        size="sm"
        disabled={disabled}
        onClick={() => {
          setValue(currentName)
          setEditing(true)
        }}
      >
        改名
      </Button>
    )
  }
  const submit = async (): Promise<void> => {
    const name = value.trim()
    if (name === '' || name === currentName) {
      setEditing(false)
      return
    }
    setSaving(true)
    const ok = await onSave(name)
    setSaving(false)
    if (ok) setEditing(false)
  }
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <input
        style={{ ...textInputStyle, width: 140 }}
        value={value}
        autoFocus
        disabled={saving}
        onChange={event => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') void submit()
          if (event.key === 'Escape') setEditing(false)
        }}
      />
      <Button variant="primary" size="sm" disabled={saving} onClick={() => void submit()}>
        {saving ? '保存中…' : '保存'}
      </Button>
      <Button variant="ghost" size="sm" disabled={saving} onClick={() => setEditing(false)}>
        取消
      </Button>
    </span>
  )
}

// ── 形象管理 ──────────────────────────────────────────────────────────

function FacesManager({ onBack }: { onBack: () => void }) {
  const [faces, setFaces] = useState<FaceItem[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [faceName, setFaceName] = useState('')
  const [picked, setPicked] = useState<File | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const load = useCallback(async (): Promise<void> => {
    try {
      const response = await fetch('/hl/faces')
      if (!response.ok) { setNotice('形象服务暂时不可用，请稍后重试。'); return }
      const data = (await response.json().catch(() => ({}))) as { items?: FaceItem[] }
      if (Array.isArray(data.items)) setFaces(data.items)
    } catch { /* 静默 */ }
  }, [])

  useEffect(() => { void load() }, [load])

  const upload = async (): Promise<void> => {
    if (picked === null) { setNotice('请先选择一张照片。'); return }
    setBusy(true)
    setNotice(null)
    try {
      const base64 = await readAsBase64(picked)
      const response = await fetch('/hl/faces', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          image_base64: base64,
          image_filename: picked.name,
          ...(faceName.trim() !== '' ? { name: faceName.trim() } : {}),
        }),
      })
      if (!response.ok) { setNotice(await errorText(response)); return }
      const data = (await response.json().catch(() => ({}))) as { face_reference?: string }
      if (typeof data.face_reference !== 'string') { setNotice('形象保存失败，请稍后重试。'); return }
      setFaceName('')
      setPicked(null)
      setNotice('形象已保存。')
      await load()
    } catch {
      setNotice('网络异常，请稍后重试。')
    } finally {
      setBusy(false)
    }
  }

  const remove = async (reference: string): Promise<void> => {
    setBusy(true)
    try {
      const response = await fetch(`/hl/faces/${encodeURIComponent(reference)}`, { method: 'DELETE' })
      if (!response.ok) { setNotice(await errorText(response)); return }
      await load()
    } finally {
      setBusy(false)
    }
  }

  const rename = async (reference: string, name: string): Promise<boolean> => {
    const response = await fetch(`/hl/faces/${encodeURIComponent(reference)}/rename`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
    })
    if (!response.ok) { setNotice(await errorText(response)); return false }
    await load()
    return true
  }

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Button variant="ghost" size="sm" onClick={onBack}>← 返回</Button>
        <span style={nameStyle}>我的形象（{faces.length}）</span>
      </div>
      <div style={rowStyle}>
        {/* 原生 file input 的按钮是浏览器内置英文文案，隐藏之，用中文按钮触发 */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
          style={{ display: 'none' }}
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file !== undefined) setPicked(file)
            event.target.value = ''
          }}
        />
        <Button variant="outline" size="md" disabled={busy} onClick={() => fileInputRef.current?.click()}>
          选择照片
        </Button>
        <input
          style={{ ...textInputStyle, width: 180 }}
          value={faceName}
          placeholder="给这个形象起个名字（可留空）"
          onChange={event => setFaceName(event.target.value)}
          disabled={busy}
        />
        {picked !== null && <span style={hintText}>已选：{picked.name}</span>}
        <Button variant="primary" size="md" disabled={busy || picked === null} onClick={() => void upload()}>
          {busy ? '保存中…' : '保存形象'}
        </Button>
      </div>
      {notice !== null && <p style={hintText}>{notice}</p>}
      <div style={listStyle}>
        {faces.map(item => (
          <div key={item.face_reference} style={rowStyle}>
            {typeof item.image_url === 'string' && item.image_url !== '' && (
              <img
                src={item.image_url}
                alt=""
                style={{ width: 44, height: 44, borderRadius: 'var(--dsw-radius-md, 8px)', objectFit: 'cover', flexShrink: 0 }}
              />
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1 }}>
              <span style={{ ...nameStyle, fontSize: 13 }}>{item.name ?? '未命名形象'}</span>
              <span style={hintText}>可用 · 做视频时可反复使用</span>
            </div>
            <RenameInline currentName={item.name ?? ''} disabled={busy} onSave={name => rename(item.face_reference, name)} />
            <DeleteButton disabled={busy} onDelete={() => void remove(item.face_reference)} />
          </div>
        ))}
        {faces.length === 0 && <p style={hintText}>还没有保存过形象。上传一张正面照开始。</p>}
      </div>
    </>
  )
}

// ── 声音管理 ──────────────────────────────────────────────────────────

function VoicesManager({ onBack }: { onBack: () => void }) {
  const [voices, setVoices] = useState<VoiceItem[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (): Promise<void> => {
    try {
      const response = await fetch('/hl/voices')
      if (!response.ok) { setNotice('声音服务暂时不可用，请稍后重试。'); return }
      const data = (await response.json().catch(() => ({}))) as { items?: VoiceItem[] }
      if (Array.isArray(data.items)) setVoices(data.items)
    } catch { /* 静默 */ }
  }, [])

  useEffect(() => { void load() }, [load])

  const remove = async (reference: string): Promise<void> => {
    setBusy(true)
    try {
      const response = await fetch(`/hl/voices/${encodeURIComponent(reference)}`, { method: 'DELETE' })
      if (!response.ok) { setNotice(await errorText(response)); return }
      await load()
    } finally {
      setBusy(false)
    }
  }

  const rename = async (reference: string, name: string): Promise<boolean> => {
    const response = await fetch(`/hl/voices/${encodeURIComponent(reference)}/rename`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
    })
    if (!response.ok) { setNotice(await errorText(response)); return false }
    await load()
    return true
  }

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Button variant="ghost" size="sm" onClick={onBack}>← 返回</Button>
        <span style={nameStyle}>我的声音（{voices.filter(v => v.status !== 'deleting').length}）</span>
      </div>
      <p style={hintText}>克隆新声音请到「更多能力 → 声音克隆」。这里管理已有的声音。</p>
      {notice !== null && <p style={hintText}>{notice}</p>}
      <div style={listStyle}>
        {voices.map(item => (
          <div key={item.voice_reference} style={rowStyle}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1 }}>
              <span style={{ ...nameStyle, fontSize: 13 }}>{item.name ?? '未命名声音'}</span>
              <span style={hintText}>
                {item.status === 'ready' ? '可用' : item.status === 'training' ? '克隆中' : '不可用'}
              </span>
            </div>
            {typeof item.preview_url === 'string' && item.preview_url !== '' && (
              <audio src={item.preview_url} controls style={{ height: 30 }} />
            )}
            <RenameInline currentName={item.name ?? ''} disabled={busy} onSave={name => rename(item.voice_reference, name)} />
            <DeleteButton disabled={busy} onDelete={() => void remove(item.voice_reference)} />
          </div>
        ))}
        {voices.length === 0 && <p style={hintText}>还没有克隆过声音。到「更多能力 → 声音克隆」上传一段录音开始。</p>}
      </div>
    </>
  )
}

// ── 分栏入口（两张卡 + 两个菜单视图）──────────────────────────────────

/** Render the 形象与声音 section of the asset library page. */
export function HeightLabAssetLibraryPage() {
  const [view, setView] = useState<View>('menu')

  if (view === 'faces') return <div style={pageStyle}><FacesManager onBack={() => setView('menu')} /></div>
  if (view === 'voices') return <div style={pageStyle}><VoicesManager onBack={() => setView('menu')} /></div>

  return (
    <div style={pageStyle}>
      <div style={sectionGridStyle}>
        <button
          type="button"
          className={css.studioCard}
          style={cardStyle}
          onClick={() => setView('voices')}
        >
          <span style={iconWrapStyle} aria-hidden="true">
            {/* 麦克风（紫→青渐变），与「更多能力」页声音克隆卡同族 */}
            <svg width={26} height={26} viewBox="0 0 36 36" fill="none" aria-hidden="true">
              <rect x="14" y="5" width="8" height="15" rx="4" stroke="#7C6BE8" strokeWidth="2.8" />
              <path d="M10.5 16.5a7.5 7.5 0 0 0 15 0" stroke="#4B8CF7" strokeWidth="2.8" strokeLinecap="round" />
              <path d="M18 24v6M14 30h8" stroke="#54ECE7" strokeWidth="2.6" strokeLinecap="round" />
            </svg>
          </span>
          <span style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minWidth: 0 }}>
            <span style={nameStyle}>声音</span>
            <span style={descStyle}>已有的克隆声音——试听、改名、删除</span>
          </span>
        </button>
        <button
          type="button"
          className={css.studioCard}
          style={cardStyle}
          onClick={() => setView('faces')}
        >
          <span style={iconWrapStyle} aria-hidden="true">
            {/* 人像（蓝→紫渐变），与「更多能力」页形象定制卡同族 */}
            <svg width={26} height={26} viewBox="0 0 36 36" fill="none" aria-hidden="true">
              <circle cx="18" cy="12.8" r="6.2" stroke="#69B9FF" strokeWidth="2.8" />
              <path d="M7 31c0-5.7 4.9-10.3 11-10.3S29 25.3 29 31" stroke="#B14BD8" strokeWidth="2.8" strokeLinecap="round" />
            </svg>
          </span>
          <span style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minWidth: 0 }}>
            <span style={nameStyle}>形象</span>
            <span style={descStyle}>已保存的形象照片——预览、改名、删除</span>
          </span>
        </button>
      </div>
    </div>
  )
}
