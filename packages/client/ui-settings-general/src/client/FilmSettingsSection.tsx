/**
 * ⭐O585（1219 用户令）：「智能剪辑台」设置分区（收进我们设置页）。
 * 数据来自宿主 /hl/film/prefs 与 /hl/film/status（openfilm 自身设置只留必要项，
 * 上游账号/更新/社区/云服务入口一律不在这里暴露）。
 */
import { useEffect, useState } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import css from './TeamSettingsSection.module.css'

interface FilmPrefs {
  proxies?: { on?: boolean; height?: number } | null
  autoVersions?: boolean
  showAutoVersions?: boolean
}

/** ⭐O587（1220 用户令）：剪辑台外观默认跟随 App；可在此单独指定。 */
type FilmThemeMode = 'system' | 'light' | 'dark'
const FILM_THEME_KEY = 'hl.film.themeMode'
function readThemeMode(): FilmThemeMode {
  try {
    const v = window.localStorage.getItem(FILM_THEME_KEY)
    if (v === 'light' || v === 'dark') return v
  } catch { /* 忽略 */ }
  return 'system'
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '10px 0' }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 13.5, color: 'var(--dsw-alias-label-primary)' }}>{label}</div>
        {hint !== undefined && <div style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)', marginTop: 2 }}>{hint}</div>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => { onChange(!checked) }}
        style={{
          flex: 'none', width: 38, height: 22, borderRadius: 999, border: 'none', cursor: 'pointer',
          background: checked ? 'var(--dsw-alias-brand-primary-new-colorprimary-new-color)' : 'var(--dsw-alias-bg-layer-3)',
          position: 'relative', transition: 'background 0.15s ease',
        }}
      >
        <span style={{
          position: 'absolute', top: 2, left: checked ? 18 : 2, width: 18, height: 18, borderRadius: '50%',
          background: '#fff', boxShadow: '0 1px 2px rgba(0,0,0,0.2)', transition: 'left 0.15s ease',
        }} />
      </button>
    </div>
  )
}

export function FilmSettingsSection(_props: PropsRuntime<'settings.section'>) {
  const [prefs, setPrefs] = useState<FilmPrefs | null>(null)
  const [canvasOn, setCanvasOn] = useState(false)
  const [error, setError] = useState('')
  const [themeMode, setThemeMode] = useState<FilmThemeMode>(() => readThemeMode())

  const changeThemeMode = (next: FilmThemeMode): void => {
    setThemeMode(next)
    try {
      if (next === 'system') window.localStorage.removeItem(FILM_THEME_KEY)
      else window.localStorage.setItem(FILM_THEME_KEY, next)
    } catch { /* 忽略 */ }
    window.dispatchEvent(new CustomEvent('hl:film-theme-mode'))
  }

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const r = await fetch('/hl/film/prefs', { cache: 'no-store' })
        const data = await r.json() as FilmPrefs
        if (alive) setPrefs(data)
      } catch { if (alive) setError('读取剪辑台设置失败') }
      try {
        const r = await fetch('/hl/film/features', { cache: 'no-store' })
        const data = await r.json() as { features?: { canvas?: boolean } }
        if (alive && data.features !== undefined) setCanvasOn(data.features.canvas === true)
      } catch { /* 非致命 */ }
    })()
    return () => { alive = false }
  }, [])

  const patch = async (next: Partial<FilmPrefs>): Promise<void> => {
    setError('')
    try {
      const r = await fetch('/hl/film/prefs', {
        method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(next),
      })
      const data = await r.json() as FilmPrefs
      setPrefs(data)
    } catch { setError('保存剪辑台设置失败') }
  }

  /** ⭐O599（1220）：画布模式一键开关（默认关闭；下个版本内部服务化后再默认打开）。 */
  const patchFeatures = async (next: { canvas: boolean }): Promise<void> => {
    setError('')
    setCanvasOn(next.canvas)
    try {
      await fetch('/hl/film/features', {
        method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(next),
      })
    } catch { setError('保存剪辑台功能设置失败') }
  }

  if (prefs === null) {
    return <div className={css.placeholder} style={{ padding: 16 }}>{error !== '' ? error : '加载中…'}</div>
  }
  const proxiesOn = prefs.proxies?.on !== false
  const autoVersions = prefs.autoVersions !== false
  return (
    <div style={{ padding: '4px 0 24px', maxWidth: 640 }}>
      <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--dsw-alias-label-primary)', marginBottom: 4 }}>智能剪辑台</div>
      <div style={{ fontSize: 12.5, color: 'var(--dsw-alias-label-tertiary)', marginBottom: 16 }}>
        剪辑台外观、预览与功能
      </div>
      {error !== '' && <div style={{ color: '#e05252', fontSize: 12.5, marginBottom: 8 }}>{error}</div>}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '10px 0' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 13.5, color: 'var(--dsw-alias-label-primary)' }}>剪辑台外观</div>
          <div style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)', marginTop: 2 }}>
            默认跟随应用主题（应用切浅色/深色时剪辑台同步变化），也可单独固定。
          </div>
        </div>
        <div style={{ display: 'flex', flex: 'none', gap: 4 }}>
          {([['system', '跟随应用'], ['light', '浅色'], ['dark', '深色']] as Array<[FilmThemeMode, string]>).map(([value, label]) => {
            const active = themeMode === value
            return (
              <button
                key={value}
                type="button"
                onClick={() => { changeThemeMode(value) }}
                style={{
                  height: 26, padding: '0 10px', borderRadius: 999, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12,
                  border: active ? '1px solid transparent' : '1px solid var(--dsw-alias-border-l2)',
                  background: active ? 'var(--dsw-alias-label-primary)' : 'transparent',
                  color: active ? 'var(--dsh-opaque-base, var(--dsw-alias-bg-base))' : 'var(--dsw-alias-label-secondary)',
                }}
              >{label}</button>
            )
          })}
        </div>
      </div>
      <div style={{ borderTop: '1px solid var(--dsw-alias-border-l2)' }}>
        <Toggle
          checked={proxiesOn}
          onChange={(v) => { void patch({ proxies: { on: v, height: prefs.proxies?.height ?? 720 } }) }}
          label="流畅预览（低分辨率代理）"
          hint="开启后剪辑时使用 720P 代理预览，导出仍用原始清晰度。"
        />
        <Toggle
          checked={autoVersions}
          onChange={(v) => { void patch({ autoVersions: v }) }}
          label="自动保存编辑版本"
          hint="每次修改自动留一个可回滚的版本（占用少量磁盘）。"
        />
        <Toggle
          checked={canvasOn}
          onChange={(v) => { void patchFeatures({ canvas: v }) }}
          label="画布模式（实验）"
          hint="默认关闭。开启后在剪辑台左上角可切换到画布；画布内部分模型服务尚未接入内部配置，可能弹出外部账号登录。"
        />
      </div>
    </div>
  )
}
