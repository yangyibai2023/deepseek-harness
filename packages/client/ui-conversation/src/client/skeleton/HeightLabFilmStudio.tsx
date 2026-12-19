/**
 * HeightLab 剪辑台（2026-10-20，基于 OpenFilm 0.2.0）。
 *
 * 两种入口，两种形态（用户拍板）：
 *
 *   (a) 一级菜单「剪辑台」→ 主区满幅是 Studio，右侧自动开一段**新对话**
 *       （better-sidebar 的侧边对话：独立子会话、有事件日志、从 0 开始）。
 *       调用方传 `opensChat`，组件挂载时派发 `hl:film-open-chat`。
 *
 *   (b) 对话里点「剪辑台」→ Studio 出现在**右侧边栏**，主区仍是当前对话。
 *       这条路径由 `heightlab-film-tab` 插件承载（它把同样的 iframe 放进
 *       better-sidebar 的标签里），不经过本文件。
 *
 * 布局说明（踩过的坑）：Studio 内部有硬性最小宽度（预览 280 / Inspector 240 /
 * 官方 studioMin 640）。**不要用 CSS 去压缩它**——压到 640 以下它会把面板判定
 * "放不下"而隐藏，弹层也会因坐标系被外层裁切而点不到。所以这里只负责
 * 「给它足够的宽度」，可用性判断交给调用方的容器。
 */
import { useEffect, useRef, useState } from 'react'

interface FilmBoot {
  ok: boolean
  url?: string
  editorBase?: string
  editorKey?: string
  message?: string
  error?: string
}

/** Studio 注入脚本回传的选中信息。 */
interface StudioSelection {
  time: number
  refs: Array<{ kind: string; label: string; start?: number; end?: number; track?: number }>
}

/** 秒 → `m:ss.s`，用于引用标记。 */
function formatTime(seconds: number): string {
  const s = Math.max(0, seconds)
  const m = Math.floor(s / 60)
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`
}

/** ⭐O585：把 Agent 回复里的 dsh-ui 围栏降级成可读文本（与剪辑台主聊天一致）。 */
function formatChatText(text: string): string {
  return text.replace(/```dsh-ui[^\n]*\n([\s\S]*?)```/g, (_whole, body: string) => {
    try {
      const parsed = JSON.parse(body) as { title?: unknown; content?: unknown; items?: Array<Record<string, unknown>> }
      const out: string[] = []
      if (typeof parsed.title === 'string' && parsed.title !== '') out.push(`**${parsed.title}**`)
      if (typeof parsed.content === 'string' && parsed.content !== '') out.push(parsed.content)
      for (const item of Array.isArray(parsed.items) ? parsed.items : []) {
        if (item.type === 'keyvalue' && Array.isArray(item.pairs)) {
          for (const pair of item.pairs as Array<Record<string, unknown>>) out.push(`- ${String(pair.key ?? '')}：${String(pair.value ?? '')}`)
        } else if (typeof item.content === 'string' && item.content !== '') out.push(item.content)
        else if (typeof item.text === 'string' && item.text !== '') out.push(item.text)
      }
      return out.join('\n')
    } catch {
      return body
    }
  })
}

/** 把选中信息转成输入框里的可读标记。 */
function describeSelection(selection: StudioSelection | null): string {
  const time = selection === null ? 0 : selection.time
  const first = selection?.refs[0]
  if (selection === null || first === undefined) return `【剪辑台：当前时间 ${formatTime(time)}】`
  const span = typeof first.start === 'number' && typeof first.end === 'number'
    ? `${formatTime(first.start)}–${formatTime(first.end)}`
    : formatTime(time)
  const where = typeof first.track === 'number' ? `（轨道 ${first.track + 1}）` : ''
  return `【剪辑台：${first.label}${where} · ${span}】`
}

/**
 * 当前 HeightLab 是深色还是浅色。
 * 原生 shell 跑在自己的 origin，读不到我们的 DOM，所以只能在开 iframe 时
 * 把主题塞进 query，由 FILM_SHELL_THEME 在首帧前落到它的 localStorage。
 */
function currentTheme(): 'dark' | 'light' {
  return document.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light'
}

/** ⭐O587（1220 用户令）：剪辑台外观默认跟随 App 主题；设置页可单独改 light/dark。 */
function filmTheme(): 'dark' | 'light' {
  try {
    const mode = window.localStorage.getItem('hl.film.themeMode')
    if (mode === 'light' || mode === 'dark') return mode
  } catch { /* 忽略存储异常 */ }
  return currentTheme()
}

/** 给 0.5.8 编辑器直连 URL 补上首帧主题/语言参数（hl_theme 先于编辑器首帧脚本生效）。 */
function withFilmTheme(url: string): string {
  try {
    const next = new URL(url, window.location.origin)
    next.searchParams.set('hl_theme', filmTheme())
    if (!next.searchParams.has('hl_lang')) next.searchParams.set('hl_lang', 'zh-CN')
    return next.toString()
  } catch {
    return url
  }
}

/**
 * @param onClose - 关闭回调。
 * @param opensChat - true 时挂载后请宿主在右侧开一段新对话（入口 a）。
 */
export function HeightLabFilmStudio({ onClose, opensChat = false }: {
  onClose: () => void
  opensChat?: boolean
}) {
  const [boot, setBoot] = useState<FilmBoot | null>(null)
  const [error, setError] = useState<string | undefined>()
  const [selection, setSelection] = useState<StudioSelection | null>(null)
  const frameRef = useRef<HTMLIFrameElement | null>(null)
  /* ⭐O585（1219 用户令）：剪辑台右侧用我们自己的聊天栏（不复用上游壳）。
   * 快捷项只保留：添加素材 / 模板 / 编辑器；设置收进我们的设置页。 */
  const [projects, setProjects] = useState<Array<{ id: string; name: string; path: string }>>([])
  const [messages, setMessages] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [uploading, setUploading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const chatEndRef = useRef<HTMLDivElement | null>(null)
  const currentProject = projects[0]
  const currentProjectRef = useRef<{ id: string; name: string; path: string } | undefined>(undefined)
  currentProjectRef.current = currentProject

  useEffect(() => {
    if (!opensChat) return
    let alive = true
    void fetch('/hl/film', { cache: 'no-store' })
      .then(r => r.json() as Promise<{ projects?: Array<{ id: string; name: string; path: string }> }>)
      .then((d) => { if (alive && Array.isArray(d.projects)) setProjects(d.projects) })
      .catch(() => { /* 非致命 */ })
    return () => { alive = false }
  }, [opensChat, boot])

  const pollEvents = async (key: string, onDelta: (text: string) => void): Promise<void> => {
    let cursor = 0
    for (let i = 0; i < 900; i += 1) {
      await new Promise((r) => { window.setTimeout(r, 700) })
      try {
        const res = await fetch(`/hl/film/chat/agent/events?key=${encodeURIComponent(key)}&since=${String(cursor)}`, { cache: 'no-store' })
        const data = await res.json() as {
          events?: Array<{ kind?: string; update?: { sessionUpdate?: string; content?: { text?: string } } }>
          done?: boolean
          cursor?: number
        }
        if (typeof data.cursor === 'number') cursor = data.cursor
        let chunk = ''
        for (const ev of data.events ?? []) {
          if (ev.kind === 'update' && ev.update?.sessionUpdate === 'agent_message_chunk') chunk += ev.update.content?.text ?? ''
        }
        if (chunk !== '') onDelta(chunk)
        if (data.done === true) return
      } catch { /* 继续轮询 */ }
    }
  }

  // 入口 (a)：按 OpenFilm 原生桌面版的形态摆位——
  //   ① 左侧主导航折叠（把宽度让给剪辑台）
  //   ② 右侧边栏打开并给到对话列（约 400px，可窄一点）
  //   ③ 里面起一段全新会话（从 0 开始）
  // 三者都是事件驱动的，各自由所属插件处理，这里不直接改别人的 DOM。
  useEffect(() => {
    if (!opensChat) return
    window.dispatchEvent(new CustomEvent('hl:film-enter-native'))
  }, [opensChat])

  // 地址选择（2026-10-20 用户拍板「一模一样还原」）：
  //   · 入口 (a) 一级菜单 → 用 **OpenFilm 原生 shell**（它自己的 Studio +
  //     自己的聊天栏，见 /hl/film/native/），这就是截图里那个样子。
  //   · 否则 → 我们拼装的 Studio（右侧是我们的对话）。
  useEffect(() => {
    let alive = true
    if (opensChat) {
      // 原生 shell 需要 Studio 服务在跑，先预热一下再挂 iframe（失败也让
      // shell 自己显示错误，而不是我们这里白屏）。
      void fetch('/hl/film', { cache: 'no-store' }).catch(() => null)
      // 仍然用 /hl/film/native/：宿主会 302 到 shell 自己的 origin。
      // 对 iframe 来说跳转是透明的，而 shell 需要的是**它自己的源**才能
      // 让 /projects/<id>/assets/*、/api/* 原生生效（见 heightlab-film.ts
      // 的 shell server 注释）。直接写端口会在宿主重启后过期。
      // 主题/语言走 query：shell 跨源读不到我们的 DOM，只能在首帧前传过去。
      //
      // 入口语义（2026-10-20 用户拍板「正常软件的逻辑」）：从一级菜单进来
      // **不自动打开任何项目**，落在项目页自己选「新建」或「打开已有」。
      // 这一点由 shell 侧的补丁 P6 保证（它原本会自动跳最近项目）。
      /* ⭐O581（1219）：不再用旧 OpenFilm 壳（自带 logo/聊天/品牌），改为 0.5.8
       * 编辑器直连 origin；聊天由我们自己的输入框承担。 */
      void fetch('/hl/film', { cache: 'no-store' })
        .then(async (res) => {
          const data = await res.json().catch(() => ({})) as FilmBoot
          if (alive) setBoot(data)
        })
        .catch(() => { if (alive) setError('剪辑运行时无法连接') })
      return () => { alive = false }
    }
    void fetch('/hl/film', { cache: 'no-store' })
      .then(async (res) => {
        const data = await res.json().catch(() => ({})) as FilmBoot
        if (alive) setBoot(data)
      })
      .catch(() => { if (alive) setError('剪辑运行时无法连接') })
    return () => { alive = false }
  }, [opensChat])

  // 接收 Studio 的选中回传（注入脚本 postMessage 上来）。
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const frame = frameRef.current
      if (frame === null || event.source !== frame.contentWindow) return
      const data = event.data as { hl?: string; selection?: StudioSelection } | null
      if (data?.hl === 'film-selection' && data.selection !== undefined) setSelection(data.selection)
    }
    window.addEventListener('message', onMessage)
    return () => { window.removeEventListener('message', onMessage) }
  }, [])

  // 主题实时同步（O587）：编辑器 0.5.8 在独立 origin，通过 postMessage 推主题；
  // 默认跟随 App（body[data-ds-dark-theme]），设置页可单独指定 light/dark。
  useEffect(() => {
    if (boot?.url === undefined) return
    const push = (): void => {
      const frame = frameRef.current
      if (frame?.contentWindow == null) return
      frame.contentWindow.postMessage({ hl: 'film-theme', theme: filmTheme() }, '*')
    }
    const observer = new MutationObserver(push)
    observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
    window.addEventListener('hl:film-theme-mode', push)
    // 编辑器刚加载完时再补一次（首次 postMessage 可能早于它的监听注册）。
    const timer = window.setTimeout(push, 1000)
    return () => {
      observer.disconnect()
      window.removeEventListener('hl:film-theme-mode', push)
      window.clearTimeout(timer)
    }
  }, [boot?.url])

  const referSelection = (): void => {
    window.dispatchEvent(new CustomEvent('hl:insert-reference', { detail: { marker: describeSelection(selection) } }))
  }

  const sendChat = async (textOverride?: string): Promise<void> => {
    const text = (textOverride ?? input).trim()
    if (text === '' || sending) return
    const project = currentProjectRef.current
    setSending(true)
    setInput('')
    setMessages(prev => [...prev, { role: 'user', text }, { role: 'assistant', text: '' }])
    const appendAssistant = (chunk: string): void => {
      setMessages((prev) => {
        const next = [...prev]
        const last = next[next.length - 1]
        if (last?.role === 'assistant') next[next.length - 1] = { role: 'assistant', text: last.text + chunk }
        return next
      })
    }
    try {
      const started = await fetch('/hl/film/chat/agent/start', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ agent: 'heightlab', cwd: project?.path ?? '' }),
      }).then(r => r.json() as Promise<{ ok?: boolean; key?: string; error?: string }>)
      if (started.ok !== true || typeof started.key !== 'string') throw new Error(started.error ?? '无法连接剪辑台助手')
      void pollEvents(started.key, appendAssistant)
      await fetch('/hl/film/chat/agent/prompt', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key: started.key, text }),
      })
    } catch (err) {
      appendAssistant(`（${err instanceof Error ? err.message : '请求失败'}）`)
    } finally {
      setSending(false)
    }
  }

  const onPickFile = async (file: File | undefined): Promise<void> => {
    if (file === undefined) return
    const project = currentProjectRef.current
    if (project === undefined) { setInput(`已选择文件 ${file.name}（请先在剪辑台里打开一个项目）`); return }
    setUploading(true)
    try {
      const res = await fetch(`/hl/film/upload?project=${encodeURIComponent(project.id)}&name=${encodeURIComponent(file.name)}`, {
        method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: await file.arrayBuffer(),
      })
      const data = await res.json() as { ok?: boolean; path?: string; error?: string }
      if (data.ok !== true) throw new Error(data.error ?? '上传失败')
      setInput(`已添加素材：${data.path ?? file.name}（请把它加进时间线）`)
    } catch (err) {
      setInput(`上传失败：${err instanceof Error ? err.message : '未知错误'}`)
    } finally {
      setUploading(false)
    }
  }

  const openFilmSettings = (): void => {
    window.dispatchEvent(new CustomEvent('hl:open-settings-section', { detail: { section: 'heightlab-film' } }))
  }

  const panelStyle: React.CSSProperties = {
    width: 360, minWidth: 300, maxWidth: 420, flex: 'none', display: 'flex', flexDirection: 'column',
    borderLeft: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsh-opaque-base, var(--dsw-alias-bg-base))', minHeight: 0,
  }
  const chipStyle: React.CSSProperties = {
    height: 26, padding: '0 9px', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 999,
    background: 'transparent', color: 'var(--dsw-alias-label-secondary)', fontSize: 11.5, cursor: 'pointer', fontFamily: 'inherit',
  }

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', display: 'flex', background: 'var(--dsh-opaque-base, var(--dsw-alias-bg-base))', minWidth: 0 }}>
      <div style={{ position: 'relative', flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        {error !== undefined && (
          <div style={{ padding: 16, fontSize: 13, color: 'var(--dsw-alias-label-secondary)' }}>{error}</div>
        )}

        {boot === null && error === undefined && (
          <div style={{ padding: 16, fontSize: 13, color: 'var(--dsw-alias-label-tertiary)' }}>正在启动剪辑运行时……（首次约需 30 秒）</div>
        )}

        {boot !== null && !boot.ok && (
          <div style={{ padding: 16, fontSize: 13, lineHeight: '22px', color: 'var(--dsw-alias-label-secondary)' }}>
            {boot.message ?? '剪辑运行时尚未就绪。'}
          </div>
        )}

        {boot?.url !== undefined && (
          <iframe
            ref={frameRef}
            id="hl-film-frame"
            src={withFilmTheme(boot.url)}
            title="智能剪辑台"
            allow="clipboard-read; clipboard-write; fullscreen; autoplay"
            onLoad={() => {
              const frame = frameRef.current
              if (frame?.contentWindow != null) {
                frame.contentWindow.postMessage({ hl: 'film-theme', theme: filmTheme() }, '*')
              }
            }}
            style={{ flex: 1, width: '100%', border: 'none', background: 'transparent' }}
          />
        )}

        <div style={{ position: 'absolute', top: 8, right: 10, zIndex: 2, display: 'flex', gap: 6 }}>
          <button
            type="button"
            onClick={referSelection}
            disabled={boot?.url === undefined}
            style={{
              height: 24, padding: '0 10px',
              border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 999,
              background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)',
              fontFamily: 'inherit', fontSize: 11.5, cursor: 'pointer', opacity: boot?.url === undefined ? 0.5 : 0.92,
            }}
          >
            引用到对话
          </button>
          <button
            type="button"
            aria-label="关闭剪辑台"
            onClick={onClose}
            style={{
              width: 24, height: 24, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 999,
              background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)',
              cursor: 'pointer', opacity: 0.92,
            }}
          >
            <svg viewBox="0 0 16 16" width="12" height="12" fill="none" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </div>

      {opensChat && (
        <div style={panelStyle} data-hl-film-chat="">
          <div style={{ flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px 8px' }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' }}>剪辑台助手</div>
            <button type="button" style={chipStyle} onClick={openFilmSettings}>设置</button>
          </div>
          <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '4px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            {messages.length === 0 && (
              <div style={{ fontSize: 12.5, color: 'var(--dsw-alias-label-tertiary)', lineHeight: '20px' }}>
                一句话告诉我怎么剪：剪辑、字幕、配音、调色都可以。当前项目：{currentProject?.name ?? '（在编辑器里选择项目）'}
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} style={{
                alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
                maxWidth: '88%', padding: '7px 10px', borderRadius: 10, fontSize: 12.5, lineHeight: '19px', whiteSpace: 'pre-wrap',
                background: m.role === 'user' ? 'var(--dsw-alias-bg-layer-3)' : 'transparent',
                color: 'var(--dsw-alias-label-primary)',
              }}>
                {m.text === '' ? (m.role === 'assistant' && sending ? '处理中…' : '') : (m.role === 'assistant' ? formatChatText(m.text) : m.text)}
              </div>
            ))}
            <div ref={chatEndRef} />
          </div>
          <div style={{ flex: 'none', padding: '6px 12px 4px', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <input ref={fileInputRef} type="file" style={{ display: 'none' }} onChange={(e) => { void onPickFile(e.target.files?.[0]); e.target.value = '' }} />
            <button type="button" style={chipStyle} disabled={uploading} onClick={() => { fileInputRef.current?.click() }}>{uploading ? '上传中…' : '添加素材'}</button>
            <button type="button" style={chipStyle} onClick={() => { setInput('使用模板：') }}>模板</button>
            <button type="button" style={chipStyle} onClick={() => { frameRef.current?.focus() }}>编辑器</button>
          </div>
          <div style={{ flex: 'none', padding: '6px 12px 12px' }}>
            <div style={{ border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 12, padding: 8, background: 'var(--dsw-alias-bg-layer-1)' }}>
              <textarea
                rows={2}
                value={input}
                onChange={(e) => { setInput(e.target.value) }}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void sendChat() } }}
                placeholder="描述你想怎么剪，回车发送…"
                style={{ width: '100%', border: 'none', outline: 'none', resize: 'none', background: 'transparent', color: 'var(--dsw-alias-label-primary)', fontSize: 13, lineHeight: '20px', fontFamily: 'inherit' }}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  disabled={sending || input.trim() === ''}
                  onClick={() => { void sendChat() }}
                  style={{ height: 26, padding: '0 12px', border: 'none', borderRadius: 999, background: sending || input.trim() === '' ? 'var(--dsw-alias-bg-layer-3)' : '#0f1115', color: '#fff', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' }}
                >{sending ? '生成中…' : '发送'}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
