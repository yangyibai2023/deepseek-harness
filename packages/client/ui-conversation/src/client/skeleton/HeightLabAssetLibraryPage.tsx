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
import { createPortal } from 'react-dom'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import { RemoteThumb } from './RemoteThumb'
/* O238：原菜单视图用的 css module 已无引用（三个 Manager 全用内联样式）。 */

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

type View = 'menu' | 'characters' | 'faces' | 'voices'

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
  background: 'var(--dsh-opaque-base, var(--dsw-alias-bg-base))',
}

/* ── 行式卡（与「更多能力」页 studioCard 同值，O168 改齐 DSH 原生形态）──
 * 此前是 minmax(220px) 两列网格，卡片内图标+文字布局与原生行卡不一致且溢出。
 * 以下值逐一照抄 HeightLabHubPage.tsx 的 studioGridStyle / studioCardStyle /
 * studioIconWrapStyle / studioTextStyle / studioNameStyle / studioDescStyle。 */
/* O238：以下样式原属「三张分类入口卡」菜单视图（已改为直接平铺展示），
 * 保留定义供未来回滚，但当前不再引用。 */
// const sectionGridStyle: CSSProperties = {
//   display: 'flex',
//   flexDirection: 'column',
//   gap: 2,
//   maxWidth: 960,
// }

// const cardStyle: CSSProperties = {
//   display: 'flex',
//   alignItems: 'center',
//   gap: 14,
//   padding: 8,
//   margin: '0 -8px',
//   border: 'none',
//   borderRadius: 'var(--dsw-radius-xl, 20px)',
//   background: 'transparent',
//   textAlign: 'left',
//   boxSizing: 'border-box',
//   cursor: 'pointer',
// }

// const iconWrapStyle: CSSProperties = {
//   flex: 'none',
//   display: 'inline-flex',
//   alignItems: 'center',
//   justifyContent: 'center',
//   width: 48,
//   height: 48,
//   borderRadius: 'var(--dsw-radius-lg, 12px)',
//   border: '0.5px solid var(--dsw-alias-border-l3, rgba(0,0,0,0.12))',
//   background: 'transparent',
//   color: 'var(--dsw-alias-label-secondary, #61666B)',
// }

const nameStyle: CSSProperties = {
  fontSize: 14,
  fontWeight: 500,
  lineHeight: '20px',
  color: 'var(--dsw-alias-label-primary)',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
}

// const descStyle: CSSProperties = {
//   fontSize: 13,
//   lineHeight: '18px',
//   color: 'var(--dsw-alias-label-tertiary)',
//   display: '-webkit-box',
//   WebkitBoxOrient: 'vertical',
//   WebkitLineClamp: 1,
//   overflow: 'hidden',
// }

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

// ── 人物（视频创建：形象 + 声音一体）────────────────────────────────────

/* ⭐⭐⭐O176e（1202 用户实测提问 + 查记录后确认）：
 *
 * 用户原话：「我们在创建人物形象资产时，在 H3 里其实是有声音和人物的，对不对？
 *   但声音资产其实是单独的，这两者不一定绑定。比如说我要做东西，选用的人物
 *   既能用我的声音，又能用我的形象。因为 H3 是支持靠视频去做的，我的视频可能是
 *   一个 15 秒左右说话的我，用这个视频去创建人物，就可以实现这个效果。」
 *
 * ## 查文档得到的两个事实（不要凭印象）
 * 1. **后端早就有两套资产，语义不同**（`videoAssets.ts`）：
 *    · `character_meta` —— **人物资产**：一段 2~15s 人物短视频
 *      （`video_path` + 抽出的 `audio_path` + 关键帧 `frame-N.png`）
 *      ⇒ 形象与声音**一次拿到**，正是用户说的「用视频创建人物」
 *    · `face_meta` —— **形象资产**：单张照片，只有外观、没有声音
 *    · `voice_meta` —— **声音资产**：克隆音色，与上面两者都不绑定
 *    ⇒ 所以「人物自带声音」和「声音可单独选」两者可以并存，不冲突。
 * 2. **能力齐全但用户到不了**：`characters` 只有设置页 `HeightLabCharacters`
 *    在用，而设置区被 `HEIGHTLAB_RETIRE_DIGITAL_HUMAN = true` 整块摘除；
 *    输入框里的 `VideoToolbar`（含「人物资产」上传）**全仓没有任何消费者**
 *    —— 一个从未挂载的死组件。⇒ 用户完全无法创建/管理人物资产。
 *
 * ## 本组件的职责
 * 把「人物资产」放进**用户真的会去的地方**（资产空间 → 形象与声音），
 * 与「形象」「声音」并列。创建入口 = 上传一段 2~15s 人物视频。
 * 文案里必须说清「这一段视频同时给出形象与声音」，否则用户会以为只创建了形象。 */

interface CharacterItem {
  character_reference: string
  name?: string | null
  video_url?: string | null
  audio_url?: string | null
  frame_urls?: string[] | null
  photo_urls?: string[] | null
  /* ⭐⭐⭐O360（2026-12-11 用户）：「我上传资产时，三视图在 UI 上也要有展示……
   *   它不只是内部生成，而是用户也能看到三视图，就像 libtv 那样」
   *
   * 四个状态都要在 UI 上**看得见**（⛔ 不许静默）：
   *   pending    未生成（老人物默认）→ 按钮「生成三视图」
   *   generating 生成中 → 骨架 + 「生成中…」（禁用按钮）
   *   ready      已生成 → **直接显示三视图缩略图** + 点击放大三格 + 「重新生成」
   *   failed     失败 → ❌ + 人话原因 + 「重试」
   *
   * ## 为什么必须"直接显示"而不是藏在详情里
   * 用户原话「就像 libtv 那样」——LibTV 的人物库里三视图是**卡片主视觉**。
   * 藏起来等于没做（用户不会去点）。 */
  turnaround_status?: 'pending' | 'generating' | 'ready' | 'failed' | null
  turnaround_url?: string | null
  turnaround_error?: string | null
}

/** 三视图的四种状态 → 一句话人话（单一实现，列表卡与放大层共用）。 */
function turnaroundLabel(status: CharacterItem['turnaround_status']): string {
  switch (status) {
    case 'ready': return '三视图已就绪'
    case 'generating': return '三视图生成中…'
    case 'failed': return '三视图没生成出来'
    default: return '还没有三视图'
  }
}

/** 从接口回包合并三视图字段到列表项。
 *  ⚠️ 必须逐字段判 undefined 再写：本项目开着 `exactOptionalPropertyTypes`，
 *  直接 `{...it, ...data}` 会把 `undefined` 塞进可选属性 → tsc 报 TS2345。 */
function mergeTurnaround(
  it: CharacterItem,
  data: {
    turnaround_status?: CharacterItem['turnaround_status']
    turnaround_url?: string | null
    turnaround_error?: string | null
  },
): CharacterItem {
  const next: CharacterItem = { ...it }
  if (data.turnaround_status !== undefined) next.turnaround_status = data.turnaround_status
  if (data.turnaround_url !== undefined) next.turnaround_url = data.turnaround_url
  if (data.turnaround_error !== undefined) next.turnaround_error = data.turnaround_error
  return next
}

/* ⭐⭐⭐O360b-2（2026-12-11 用户实测截图）：「我点击查看时应该支持滑动和缩放就行了」。
 *
 * ## 为什么第一版会被裁掉一半（真 bug）
 * 第一版把 `position: fixed` 直接渲染在资产列表内部。而资产页外层容器带有
 * transform/contain，按 CSS 规范 **`fixed` 会退化成相对该祖先定位**（不再相对视口），
 * 加上 `92vw` 相对视口算宽 → 图片比可视区大、左边被切掉。
 *
 * ## 修法（三条，缺一不可）
 * ① **Portal 挂到 `document.body`**：彻底跳出任何带 transform/contain 的祖先，
 *    `fixed` 真正相对整个视口。
 * ② **默认「适应窗口」**：三格必须一眼看全（用户：「先让我看到 3 个视图」）。
 * ③ **滚轮缩放 + 按住拖动平移**：放大看细节时以鼠标位置为锚点缩放，
 *    拖动位移用 pointer capture；拖完不触发关闭（位移 >4px 不算点击）。
 */
const ZOOM_MIN = 0.5
const ZOOM_MAX = 5

function TurnaroundLightbox({ url, name, onClose }: { url: string; name: string; onClose: () => void }) {
  const [scale, setScale] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const backdropRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<{ px: number; py: number; ox: number; oy: number; moved: boolean } | null>(null)

  const clamp = (v: number): number => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v))
  const reset = useCallback((): void => { setScale(1); setOffset({ x: 0, y: 0 }) }, [])
  const zoomAt = useCallback((nextScale: number, cx?: number, cy?: number): void => {
    setScale((prev) => {
      const s2 = clamp(nextScale)
      if (cx === undefined || cy === undefined) return s2
      /* 以指针为中心缩放：指针下的像素点在缩放前后保持在同一位置 */
      const k = s2 / prev
      setOffset(o => ({ x: cx - (cx - o.x) * k, y: cy - (cy - o.y) * k }))
      return s2
    })
  }, [])

  /* 原生 wheel 监听（passive: false）—— React 合成 onWheel 在部分版本是 passive，
   * preventDefault 会失效导致背后页面滚动。这里必须原生挂。 */
  useEffect(() => {
    const el = backdropRef.current
    if (el === null) return
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      const cx = e.clientX - (rect.left + rect.width / 2)
      const cy = e.clientY - (rect.top + rect.height / 2)
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15
      setScale((prev) => {
        const s2 = clamp(prev * factor)
        const k = s2 / prev
        setOffset(o => ({ x: cx - (cx - o.x) * k, y: cy - (cy - o.y) * k }))
        return s2
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => { el.removeEventListener('wheel', onWheel) }
  }, [])

  /* Esc 关闭；+/- 缩放；0 复位 */
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
      else if (e.key === '+' || e.key === '=') zoomAt(scale * 1.25)
      else if (e.key === '-') zoomAt(scale / 1.25)
      else if (e.key === '0') reset()
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  }, [onClose, scale, zoomAt, reset])

  return createPortal(
    <div
      ref={backdropRef}
      role="dialog"
      aria-label="三视图预览（可缩放拖动）"
      onClick={(e) => {
        /* 只在点到遮罩本身、且没有发生拖动时关闭 */
        if (e.target === backdropRef.current && dragRef.current?.moved !== true) onClose()
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        dragRef.current = { px: e.clientX, py: e.clientY, ox: offset.x, oy: offset.y, moved: false }
        e.currentTarget.setPointerCapture(e.pointerId)
        setDragging(true)
      }}
      onPointerMove={(e) => {
        const d = dragRef.current
        if (d === null) return
        const dx = e.clientX - d.px
        const dy = e.clientY - d.py
        if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true
        setOffset({ x: d.ox + dx, y: d.oy + dy })
      }}
      onPointerUp={(e) => {
        dragRef.current = null
        setDragging(false)
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
      }}
      onPointerCancel={() => { dragRef.current = null; setDragging(false) }}
      style={{
        position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,.82)',
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        overflow: 'hidden', cursor: dragging ? 'grabbing' : 'grab', touchAction: 'none',
        userSelect: 'none',
      }}
    >
      {/* 顶部工具条：缩放控件 + 关闭（阻止冒泡，避免误触拖动/关闭） */}
      <div
        onPointerDown={e => e.stopPropagation()}
        onClick={e => e.stopPropagation()}
        style={{
          position: 'absolute', top: 14, left: '50%', transform: 'translateX(-50%)',
          display: 'flex', alignItems: 'center', gap: 6, zIndex: 2,
          background: 'rgba(28,28,30,.92)', borderRadius: 10, padding: '6px 10px',
          color: '#fff', fontSize: 12, boxShadow: '0 4px 16px rgba(0,0,0,.3)',
        }}
      >
        <button type="button" aria-label="缩小" onClick={() => zoomAt(scale / 1.25)}
          style={lightboxBtn}>−</button>
        <span style={{ minWidth: 44, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
          {Math.round(scale * 100)}%
        </span>
        <button type="button" aria-label="放大" onClick={() => zoomAt(scale * 1.25)}
          style={lightboxBtn}>＋</button>
        <button type="button" onClick={reset} style={{ ...lightboxBtn, width: 'auto', padding: '0 10px' }}>
          适应窗口
        </button>
        <span style={{ width: 1, height: 16, background: 'rgba(255,255,255,.2)', margin: '0 4px' }} />
        <button type="button" onClick={onClose} style={{ ...lightboxBtn, width: 'auto', padding: '0 10px' }}>
          关闭 ✕
        </button>
      </div>

      {/* 图片本体：transform 缩放/平移（不引发布局重排，拖动丝滑） */}
      <div
        style={{
          transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
          transformOrigin: 'center center',
          transition: dragging ? 'none' : 'transform .12s ease-out',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}
      >
        <img
          src={url}
          alt={`${name}三视图`}
          draggable={false}
          style={{
            maxWidth: 'calc(100vw - 64px)',
            maxHeight: 'calc(100vh - 128px)',
            width: 'auto', height: 'auto',
            objectFit: 'contain', borderRadius: 8, background: '#fff',
            display: 'block', pointerEvents: 'none',
          }}
        />
      </div>

      <div style={{ position: 'absolute', bottom: 18, left: 0, right: 0, textAlign: 'center', color: '#fff', fontSize: 12, opacity: 0.85, pointerEvents: 'none' }}>
        {name} · 左＝正面　中＝3-4 侧　右＝侧面　｜　滚轮缩放 · 按住拖动 · Esc 关闭
      </div>
    </div>,
    document.body,
  )
}

const lightboxBtn: CSSProperties = {
  height: 26, minWidth: 26, padding: 0, border: 'none', borderRadius: 6,
  background: 'rgba(255,255,255,.1)', color: '#fff', fontSize: 13,
  cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
}

function CharactersManager({ onBack }: { onBack: () => void }) {
  const [items, setItems] = useState<CharacterItem[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [charName, setCharName] = useState('')
  const [picked, setPicked] = useState<File | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const load = useCallback(async (): Promise<void> => {
    try {
      const response = await fetch('/hl/characters')
      if (!response.ok) { setNotice('人物资产服务暂时不可用，请稍后重试。'); return }
      const data = (await response.json().catch(() => ({}))) as { items?: CharacterItem[] }
      if (Array.isArray(data.items)) setItems(data.items)
    } catch { /* 静默 */ }
  }, [])

  useEffect(() => { void load() }, [load])

  const upload = async (): Promise<void> => {
    if (charName.trim() === '') { setNotice('请先给这个人物写个名字。'); return }
    if (picked === null) { setNotice('请先选择一段人物视频。'); return }
    setBusy(true)
    setNotice(null)
    try {
      const base64 = await readAsBase64(picked)
      const response = await fetch('/hl/characters', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          video_base64: base64,
          filename: picked.name,
          name: charName.trim(),
        }),
      })
      if (!response.ok) { setNotice(await errorText(response)); return }
      const data = (await response.json().catch(() => ({}))) as { character_reference?: string }
      if (typeof data.character_reference !== 'string') { setNotice('人物保存失败，请稍后重试。'); return }
      setCharName('')
      setPicked(null)
      setNotice('人物已保存（形象与声音都已从这段视频里取到）。')
      window.dispatchEvent(new CustomEvent('hl:characters-changed'))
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
      const response = await fetch(`/hl/characters/${encodeURIComponent(reference)}`, { method: 'DELETE' })
      if (!response.ok) { setNotice(await errorText(response)); return }
      window.dispatchEvent(new CustomEvent('hl:characters-changed'))
      await load()
    } finally {
      setBusy(false)
    }
  }

  const rename = async (reference: string, name: string): Promise<boolean> => {
    const response = await fetch(`/hl/characters/${encodeURIComponent(reference)}/rename`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
    })
    if (!response.ok) { setNotice(await errorText(response)); return false }
    await load()
    return true
  }

  /* ⭐⭐⭐O360：三视图生成 / 轮询 / 放大。
   *
   * ## 为什么生成要单独一个函数（而不是在 upload 里一把做完）
   * 创建人物时后端**已经**自动生成了一版；这里的按钮是给两种情况用：
   *   ① 老人物（三视图上线前创建的）—— 默认 pending，需要补一次
   *   ② 用户不满意 —— 显式「重新生成」（force）
   * ⇒ 「创建即生成」与「手动补/重出」共用同一个后端端点，只是 force 不同。
   *
   * ## 轮询（⛔ 不许无限轮）
   * `generating` 状态下每 2.5s 拉一次，最多 40 次（≈100s，覆盖上游 20-60s）。
   * 超时后**如实**提示"还没好，稍后刷新看看"，不假装成功。 */
  const [turnaroundBusy, setTurnaroundBusy] = useState<string | null>(null)
  const [zoomed, setZoomed] = useState<{ url: string; name: string } | null>(null)
  /* ⭐O550 F1：重新生成三视图的二次确认走原生 Modal（替代 window.confirm）。 */
  const [confirmTurnaround, setConfirmTurnaround] = useState<string | null>(null)

  const pollTurnaround = useCallback(async (reference: string): Promise<void> => {
    for (let i = 0; i < 40; i += 1) {
      await new Promise<void>((resolve) => { window.setTimeout(resolve, 2500) })
      try {
        const res = await fetch(`/hl/characters/${encodeURIComponent(reference)}/turnaround`)
        if (!res.ok) continue
        const data = (await res.json().catch(() => ({}))) as {
          turnaround_status?: CharacterItem['turnaround_status']
          turnaround_url?: string | null
          turnaround_error?: string | null
        }
        setItems(prev => prev.map(it => it.character_reference === reference
          ? mergeTurnaround(it, data)
          : it))
        if (data.turnaround_status !== 'generating') return
      } catch { /* 单拍失败继续下一拍 */ }
    }
    setNotice('三视图还在生成，稍后刷新看看。')
  }, [])

  const makeTurnaround = useCallback(async (reference: string, force: boolean): Promise<void> => {
    setTurnaroundBusy(reference)
    setNotice(null)
    /* 乐观置为生成中，让卡片立即显示状态（避免用户以为没点上）。 */
    setItems(prev => prev.map(it => it.character_reference === reference
      ? { ...it, turnaround_status: 'generating', turnaround_error: null }
      : it))
    /* ⭐⭐O360（1211 实锤）：POST **不 await**（fire-and-forget），只靠轮询拿结果。
     *
     * 为什么：三视图要串行生成 3 张单视角图再拼接，总耗时 3~6 分钟。
     * 如果 await POST，浏览器/代理任何一个先超时，用户就看到"失败"，
     * 但服务端其实还在跑（钱已花、图可能已生成好）。
     * ⇒ 派发出去立刻进入轮询；**真正的结论只从 GET 状态拿（单一真相源）**。
     * ⚠️ fetch 必须 catch（否则未处理的 rejection 会进 console 噪音）。 */
    void fetch(`/hl/characters/${encodeURIComponent(reference)}/turnaround`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(force ? { force: true } : {}),
    }).then(async (res) => {
      /* 409 = 正在生成 / 已有三视图：都不是错误，交给轮询。 */
      if (res.status === 409 || res.ok) return
      const msg = await errorText(res).catch(() => '三视图生成失败，请稍后重试。')
      setNotice(msg)
    }).catch(() => {
      setNotice('网络异常，三视图没生成成功。')
    })

    try {
      await pollTurnaround(reference)
    } finally {
      setTurnaroundBusy(null)
    }
  }, [pollTurnaround])

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Button variant="ghost" size="sm" onClick={onBack}>← 返回</Button>
        <span style={nameStyle}>我的人物（{items.length}）</span>
      </div>
      <p style={hintText}>
        上传一段 2~15 秒、正脸看镜头、自然说话的短视频——形象与声音会一起取到，
        做视频时可整套复用；也可以只借用它的形象，另配单独的声音资产。
        保存时会自动生成人物三视图（正面 / 3-4 侧 / 侧面），
        之后换角度、换场景、换服装都靠它锁住同一张脸。
      </p>
      <div style={rowStyle}>
        <input
          ref={fileInputRef}
          type="file"
          accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
          style={{ display: 'none' }}
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file !== undefined) setPicked(file)
            event.target.value = ''
          }}
        />
        <Button variant="outline" size="md" disabled={busy} onClick={() => fileInputRef.current?.click()}>
          选择视频
        </Button>
        <input
          style={{ ...textInputStyle, width: 180 }}
          value={charName}
          placeholder="给这个人物起个名字（必填）"
          onChange={event => setCharName(event.target.value)}
          disabled={busy}
        />
        {picked !== null && <span style={hintText}>已选：{picked.name}</span>}
        <Button variant="primary" size="md" disabled={busy || picked === null || charName.trim() === ''} onClick={() => void upload()}>
          {busy ? '保存中…' : '保存人物'}
        </Button>
      </div>
      {notice !== null && <p style={hintText}>{notice}</p>}
      <div style={listStyle}>
        {items.map((item) => {
          const poster = (item.frame_urls ?? [])[0]
          const ta = item.turnaround_status ?? 'pending'
          const taUrl = typeof item.turnaround_url === 'string' && item.turnaround_url !== ''
            ? item.turnaround_url
            : null
          const taWorking = ta === 'generating' || turnaroundBusy === item.character_reference
          return (
            <div key={item.character_reference} style={rowStyle}>
              {/* ⭐O360：三视图缩略图是**卡片主视觉**（用户「就像 libtv 那样」）。
                  有图就显示图（点开看三格）；没图退回抽帧；都没图则留一个明确占位。 */}
              {taUrl !== null ? (
                <button
                  type="button"
                  title="查看三视图（正面 / 3-4 侧 / 侧面）"
                  onClick={() => setZoomed({ url: taUrl, name: item.name ?? '未命名人物' })}
                  style={{
                    width: 92, height: 34, padding: 0, border: 'none', background: 'transparent',
                    cursor: 'zoom-in', flexShrink: 0, borderRadius: 'var(--dsw-radius-md, 8px)',
                    overflow: 'hidden', display: 'block',
                  }}
                >
                  <img
                    src={taUrl}
                    alt={`${item.name ?? '人物'}三视图`}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                </button>
              ) : typeof poster === 'string' && poster !== '' ? (
                <img
                  src={poster}
                  alt=""
                  style={{ width: 44, height: 44, borderRadius: 'var(--dsw-radius-md, 8px)', objectFit: 'cover', flexShrink: 0, opacity: 0.55 }}
                />
              ) : (
                <div style={{
                  width: 44, height: 44, borderRadius: 'var(--dsw-radius-md, 8px)', flexShrink: 0,
                  background: 'rgba(127,127,127,.12)', display: 'flex', alignItems: 'center',
                  justifyContent: 'center', fontSize: 10, opacity: 0.6,
                }}>无图</div>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1 }}>
                <span style={{ ...nameStyle, fontSize: 13 }}>{item.name ?? '未命名人物'}</span>
                <span style={hintText}>
                  {item.audio_url != null ? '形象 + 声音 · 做视频时可整套复用' : '形象 · 未取到声音（可另配声音资产）'}
                </span>
                {/* 三视图四态（⛔ 不许静默）：状态行 + 对应动作按钮 */}
                <span style={{
                  fontSize: 11,
                  color: ta === 'failed' ? '#c0392b' : ta === 'ready' ? '#2fbf71' : undefined,
                  opacity: ta === 'pending' ? 0.7 : 1,
                }}>
                  {ta === 'ready' ? '✓ ' : ta === 'failed' ? '✕ ' : ta === 'generating' ? '⏳ ' : '· '}
                  {turnaroundLabel(ta)}
                  {ta === 'failed' && typeof item.turnaround_error === 'string' && item.turnaround_error !== ''
                    ? ` — ${item.turnaround_error}`
                    : ''}
                  {ta === 'pending' && item.video_url == null && (item.photo_urls ?? []).length === 0
                    ? '（这张是照片型人物，也能生成）'
                    : ''}
                </span>
              </div>
              {item.audio_url != null && (
                <audio src={item.audio_url} controls style={{ height: 30 }} />
              )}
              {/* 三视图动作：pending/failed → 生成/重试；ready → 重新生成（会扣一次图费，需用户显式点） */}
              {ta === 'ready' && taUrl !== null ? (
                <Button
                  variant="ghost" size="sm" disabled={taWorking}
                  onClick={() => { setConfirmTurnaround(item.character_reference) }}
                >
                  {taWorking ? '生成中…' : '重新生成'}
                </Button>
              ) : (
                <Button
                  variant="outline" size="sm" disabled={taWorking}
                  onClick={() => { void makeTurnaround(item.character_reference, false) }}
                >
                  {taWorking ? '生成中…' : ta === 'failed' ? '重试三视图' : '生成三视图'}
                </Button>
              )}
              <RenameInline currentName={item.name ?? ''} disabled={busy} onSave={name => rename(item.character_reference, name)} />
              <DeleteButton disabled={busy} onDelete={() => void remove(item.character_reference)} />
            </div>
          )
        })}
        {items.length === 0 && <p style={hintText}>还没有人物。上传一段 15 秒左右说话的自己的视频就能创建。</p>}
      </div>

      {/* ⭐O360：三视图放大层（点缩略图打开）。
          为什么不做成"打开详情页"：用户要的是"随手看一眼对不对"，
          跳页会打断资产管理流程；浮层看完即走。 */}
      {zoomed !== null && (
        <TurnaroundLightbox
          url={zoomed.url}
          name={zoomed.name}
          onClose={() => setZoomed(null)}
        />
      )}
      <Modal
        open={confirmTurnaround !== null}
        onClose={() => { setConfirmTurnaround(null) }}
        title="重新生成三视图"
        closeLabel="关闭"
        footer={(
          <>
            <Button variant="outline" onClick={() => { setConfirmTurnaround(null) }}>取消</Button>
            <Button
              variant="primary"
              onClick={() => {
                if (confirmTurnaround !== null) void makeTurnaround(confirmTurnaround, true)
                setConfirmTurnaround(null)
              }}
            >
              重新生成
            </Button>
          </>
        )}
      >
        <div style={{ fontSize: 13, lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' }}>
          重新生成三视图会再扣一次生图费用，确定吗？
        </div>
      </Modal>
    </>
  )
}

// ── 分栏入口（两张卡 + 两个菜单视图）──────────────────────────────────

/* ── ⭐⭐O238（2026-12-03 用户）「形象与声音」改为**直接展示**已有资产 ──────
 *
 * 用户原话：「素材库里面的人物形象与声音，不应该是以这种形式展示，而是应该
 * 展示出我们已经具备了哪些声音和形象。这应该和素材页面类似，但不一定完全一样。
 * 比如在展示形象时，点击使用可以直接跳到输入框；如果有录音的话，也可以直接
 * 点击朗读使用。就是不用再多一级菜单点进去什么的，直接展示出来。」
 *
 * ## 改前 vs 改后
 * 改前：三张「分类入口卡」（声音 / 形象 / 人物）→ 点进去才看到列表
 *       ⇒ 用户必须点两次才能看到/使用自己的资产。
 * 改后：**三组直接平铺**所有资产，每张卡带「使用」入口
 *       ⇒ 一眼看到有什么、一键就能用。
 *
 * ## 每组卡片的「使用」动作（全部走既有通道，不新增路径）
 *   · 声音「使用」→ 派发 `hl:fill-draft`（InputBar 监听）注入
 *     「用 voice_studio 以 voice_reference=<ref> 朗读 …」→ 跳到输入框
 *   · 声音「朗读」→ 若已有文案则直接合成（复用配音面板的 tts 端点）
 *   · 形象「使用」→ 派发 `hl:fill-draft` 注入「用这个形象生成视频」
 *   · 人物「使用」→ 注入「用这个人物（含形象+声音）生成视频」
 * ⛔ 不新建事件名 —— `hl:fill-draft` 是仓库既有的统一注入口
 *   （模板/技能中心/定时任务都用它），多了只会分裂。
 * ⛔ 保留原有 Manager 组件（改名/删除/详情仍需二级页），只是**不再作为
 *   唯一入口** —— 主视图直接展示，管理动作在卡片内的「管理」里。 */

/** 发一条注入指令到输入框，并**关掉当前页回到对话**。
 *
 * ── ⭐⭐O238（2026-12-03 用户）「点击使用可以直接跳到输入框…不用再多一级菜单」
 *
 * ⚠️ 这里**照搬 HeightLabSkillHub 的 useInChat**（O215→O217 两轮修复的成果），
 * 不要再自己发明时序 —— 那个坑已经被踩过两次：
 *
 * ## 坑（O215 实测）
 * 本页是 hub 覆盖层，盖住下面的聊天页；而 `hl:fill-draft` 的唯一监听者是
 * `InputBar`（在聊天页里）。**同一帧里先 close 再 fill** 时 React 还没重渲染，
 * InputBar 尚未挂载 → 事件派发出去**没有接收者** → 静默丢失。
 *
 * ## 坑（O217 实测）
 * 只派发 `hl:close-hub` 不够 —— 有的页面（技能中心）挂在**原生 panel** 里，
 * 对它无效。必须**两个都派发**（幂等）：close-hub 关覆盖层、close-panel 关原生 tab。
 *
 * ## 正解
 * 两个 close 都派发 → 用 rAF 轮询 `[data-composer-seat]`（InputBar 的稳定容器标记）
 * → 挂载后才 fill；2500ms 超时兜底（保证不会永久静默）。
 * ⛔ 判据必须是「InputBar 已挂载」而不是「contenteditable 存在」：
 *   fill 走 `inputActions.setDraft()`（Lexical 内部状态，不碰 DOM）。
 * ⛔ 不要用固定 setTimeout 猜时序。 */
function injectToComposer(text: string): void {
  const dispatch = (): void => {
    try {
      window.dispatchEvent(new CustomEvent('hl:fill-draft', { detail: { text } }))
    } catch { /* 非致命 */ }
  }
  try {
    window.dispatchEvent(new CustomEvent('hl:close-hub'))
    window.dispatchEvent(new CustomEvent('hl:close-panel'))
  } catch { /* 非致命 */ }
  const deadline = Date.now() + 2500
  const waitForInputBar = (): void => {
    if (document.querySelector('[data-composer-seat]') !== null) { dispatch(); return }
    if (Date.now() > deadline) { dispatch(); return }
    window.requestAnimationFrame(waitForInputBar)
  }
  window.requestAnimationFrame(waitForInputBar)
}

/** 三组资产平铺视图（替代原来的三张分类入口卡）。 */
function AssetOverview({ onManage }: { onManage: (view: View) => void }) {
  const [voices, setVoices] = useState<VoiceItem[]>([])
  const [faces, setFaces] = useState<FaceItem[]>([])
  const [characters, setCharacters] = useState<CharacterItem[]>([])
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    const load = async (): Promise<void> => {
      const grab = async (path: string): Promise<Array<Record<string, unknown>>> => {
        try {
          const r = await fetch(path)
          if (!r.ok) return []
          const j = (await r.json().catch(() => ({}))) as { items?: Array<Record<string, unknown>> }
          return Array.isArray(j.items) ? j.items : []
        } catch { return [] }
      }
      const [v, f, c] = await Promise.all([
        grab('/hl/voices'), grab('/hl/faces'), grab('/hl/characters'),
      ])
      if (!alive) return
      setVoices(v as unknown as VoiceItem[])
      setFaces(f as unknown as FaceItem[])
      setCharacters(c as unknown as CharacterItem[])
      if (v.length === 0 && f.length === 0 && c.length === 0) {
        setNotice('还没有任何形象或声音。到「更多能力」创建，或用下面的「管理」入口新建。')
      }
    }
    void load()
    return () => { alive = false }
  }, [])

  const groupTitleStyle: CSSProperties = {
    fontSize: 12, fontWeight: 600, color: 'var(--dsw-alias-label-secondary)',
    margin: '14px 0 8px', display: 'flex', alignItems: 'center', gap: 8,
  }
  const gridStyle: CSSProperties = {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))',
    gap: 10,
  }
  const tileStyle: CSSProperties = {
    display: 'flex', flexDirection: 'column', gap: 8, padding: 10,
    border: 'none', borderRadius: 12,
    background: 'rgba(127,127,127,0.07)',
  }
  const thumbStyle: CSSProperties = {
    width: '100%', aspectRatio: '16 / 10', borderRadius: 8, objectFit: 'cover',
    background: 'rgba(127,127,127,0.10)', display: 'block',
  }
  const actionRowStyle: CSSProperties = { display: 'flex', gap: 6, flexWrap: 'wrap' }
  const smallBtn: CSSProperties = {
    border: 'none', borderRadius: 8, padding: '4px 10px', fontSize: 12, cursor: 'pointer',
    background: 'var(--dsw-alias-bg-layer-1, #fff)', color: 'var(--dsw-alias-label-primary)',
    fontFamily: 'inherit',
  }

  const readyVoices = voices.filter(v => v.status === '' || v.status === 'ready')

  return (
    <div style={pageStyle}>
      {notice !== null && <p style={hintText}>{notice}</p>}

      {/* ── 声音 ── */}
      <div style={groupTitleStyle}>
        <span>声音（{readyVoices.length}）</span>
        <button type="button" style={{ ...smallBtn, marginLeft: 'auto' }} onClick={() => onManage('voices')}>管理</button>
      </div>
      <div style={gridStyle}>
        {readyVoices.map(v => (
          <div key={v.voice_reference} style={tileStyle}>
            <div style={{ fontSize: 13, fontWeight: 500 }}>{v.name ?? '未命名声音'}</div>
            {typeof v.preview_url === 'string' && v.preview_url !== ''
              ? <audio src={v.preview_url} controls style={{ height: 30, width: '100%' }} />
              : <span style={hintText}>无试听</span>}
            <div style={actionRowStyle}>
              <button
                type="button"
                style={{ ...smallBtn, background: 'var(--dsw-alias-label-primary)', color: 'var(--dsh-opaque-base, var(--dsw-alias-bg-base))' }}
                onClick={() => injectToComposer(
                  `用 voice_studio 工具朗读下面的文案，voice_reference 必须是 ${v.voice_reference}（声音「${v.name ?? ''}」）：\n\n`,
                )}
              >
                使用
              </button>
            </div>
          </div>
        ))}
        {readyVoices.length === 0 && <p style={hintText}>还没有可用的克隆声音。</p>}
      </div>

      {/* ── 人物（形象 + 声音，优先展示：更完整）── */}
      {characters.length > 0 && (
        <>
          <div style={groupTitleStyle}>
            <span>人物（{characters.length}）</span>
            <button type="button" style={{ ...smallBtn, marginLeft: 'auto' }} onClick={() => onManage('characters')}>管理</button>
          </div>
          <div style={gridStyle}>
            {characters.map((c) => {
              const frames = Array.isArray(c.frame_urls) ? c.frame_urls : []
              const photo = typeof c.video_url === 'string' ? null : (frames[0] ?? null)
              const cover = photo ?? frames[0] ?? null
              const hasVoice = typeof c.audio_url === 'string' && c.audio_url !== ''
              return (
                <div key={c.character_reference} style={tileStyle}>
                  <RemoteThumb src={cover} style={thumbStyle} emptyText="无图" />
                  <div style={{ fontSize: 13, fontWeight: 500 }}>{c.name ?? '未命名人物'}</div>
                  <span style={hintText}>{hasVoice ? '形象 + 声音' : '仅形象'}</span>
                  <div style={actionRowStyle}>
                    <button
                      type="button"
                      style={{ ...smallBtn, background: 'var(--dsw-alias-label-primary)', color: 'var(--dsh-opaque-base, var(--dsw-alias-bg-base))' }}
                      onClick={() => injectToComposer(
                        '用下面这个人物生成视频（形象参考与声音参考都来自它）：\n'
                        + `character_reference=${c.character_reference}\n`
                        + (typeof c.video_url === 'string' && c.video_url !== '' ? `参考视频=${c.video_url}\n` : '')
                        + (frames.length > 0 ? `参考关键帧=${frames.join('、')}\n` : '')
                        + (hasVoice ? `声音参考=${c.audio_url}\n` : '')
                        + '\n请把这些公网 URL 传进 heightlab_video_generate 的 video_urls / image_urls / audio_urls。',
                      )}
                    >
                      使用
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}

      {/* ── 形象照片 ── */}
      {faces.length > 0 && (
        <>
          <div style={groupTitleStyle}>
            <span>形象照片（{faces.length}）</span>
            <button type="button" style={{ ...smallBtn, marginLeft: 'auto' }} onClick={() => onManage('faces')}>管理</button>
          </div>
          <div style={gridStyle}>
            {faces.map(f => (
              <div key={f.face_reference} style={tileStyle}>
                <RemoteThumb src={typeof f.image_url === 'string' ? f.image_url : null} style={thumbStyle} emptyText="无图" />
                <div style={{ fontSize: 13, fontWeight: 500 }}>{f.name ?? '未命名形象'}</div>
                <span style={hintText}>仅外观（无声音）</span>
                <div style={actionRowStyle}>
                  <button
                    type="button"
                    style={{ ...smallBtn, background: 'var(--dsw-alias-label-primary)', color: 'var(--dsh-opaque-base, var(--dsw-alias-bg-base))' }}
                    onClick={() => injectToComposer(
                      '用下面这个形象生成视频（只有外观，声音另行指定）：\n'
                      + `face_reference=${f.face_reference}\n`
                      + (typeof f.image_url === 'string' && f.image_url !== '' ? `参考照片=${f.image_url}\n` : '')
                      + '\n请把图片 URL 传进 heightlab_video_generate 的 image_urls。',
                    )}
                  >
                    使用
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

/** Render the 形象与声音 section of the asset library page. */
export function HeightLabAssetLibraryPage() {
  const [view, setView] = useState<View>('menu')

  if (view === 'characters') return <div style={pageStyle}><CharactersManager onBack={() => setView('menu')} /></div>
  if (view === 'faces') return <div style={pageStyle}><FacesManager onBack={() => setView('menu')} /></div>
  if (view === 'voices') return <div style={pageStyle}><VoicesManager onBack={() => setView('menu')} /></div>

  /* ⭐⭐O238（2026-12-03 用户）：主视图**直接展示**已有资产，
   * 不再先给三张分类入口卡（用户要求「不用再多一级菜单点进去」）。
   * 改名/删除等管理动作仍在二级页，通过每组右上角的「管理」进入。 */
  return <AssetOverview onManage={setView} />
}

