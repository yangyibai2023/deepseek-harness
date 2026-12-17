/**
 * ⭐O526 I-2d（2026-12-18）：权限引导页（最小版，参照 MiniMax 权限引导结构，自绘 SVG）。
 *
 * 为什么需要：语音克隆要麦克风、剪录取材要屏幕录制、桌面操控要辅助功能——
 * 被系统拒绝后旧体验只有一句「请去系统设置允许」，用户找不到具体开关在哪。
 * 这里把每个权限的「用途 / 系统开关位置 / 去系统设置按钮」集中成一页。
 *
 * 实现：
 *   · 入口 = 设置 → 「权限引导」（settings.section，id=heightlab-permissions）
 *   · 打开系统设置 = POST /hl/open-system-settings { pane }（白名单四档，
 *     仅接受固定枚举，不接受任意 URL/命令）
 *   · 状态 = 浏览器支持时用 navigator.permissions 读麦克风；其余显示"需在系统设置确认"
 *   · 图标全部自绘内联 SVG（不复制竞品素材）
 */
import { useCallback, useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'

type PaneKey = 'microphone' | 'screenCapture' | 'accessibility' | 'notifications'

interface PermissionGuide {
  key: PaneKey
  title: string
  why: string
  where: string
  icon: ReactElement
}

const iconProps = {
  width: 22,
  height: 22,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
}

const GUIDES: PermissionGuide[] = [
  {
    key: 'microphone',
    title: '麦克风',
    why: '录制你的声音，用于声音克隆与口播配音；也可在录音面板直接录一段音频。',
    where: '系统设置 → 隐私与安全性 → 麦克风 → 勾选 HeightLab',
    icon: (
      <svg {...iconProps}>
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" />
        <path d="M12 18v3" />
      </svg>
    ),
  },
  {
    key: 'screenCapture',
    title: '屏幕录制',
    why: '录制屏幕画面作为剪辑素材（录屏、演示、教程片段）。仅在你要录屏时才会用到。',
    where: '系统设置 → 隐私与安全性 → 屏幕录制 → 勾选 HeightLab',
    icon: (
      <svg {...iconProps}>
        <rect x="3" y="4" width="18" height="13" rx="2" />
        <path d="M8 21h8" />
        <path d="M12 17v4" />
        <circle cx="12" cy="10.5" r="2.2" />
      </svg>
    ),
  },
  {
    key: 'accessibility',
    title: '辅助功能',
    why: '桌面操控类任务（自动点击/读取其他应用界面）需要控制电脑的授权；不使用该能力时无需开启。',
    where: '系统设置 → 隐私与安全性 → 辅助功能 → 勾选 HeightLab',
    icon: (
      <svg {...iconProps}>
        <circle cx="12" cy="5" r="2" />
        <path d="M5 9h14" />
        <path d="M12 9v5" />
        <path d="M9 20l3-6 3 6" />
      </svg>
    ),
  },
  {
    key: 'notifications',
    title: '通知',
    why: '长任务完成、定时任务触发时给你系统提醒。',
    where: '系统设置 → 通知 → HeightLab → 允许通知',
    icon: (
      <svg {...iconProps}>
        <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16Z" />
        <path d="M10 20a2 2 0 0 0 4 0" />
      </svg>
    ),
  },
]

const sectionStyle: React.CSSProperties = {
  padding: '16px',
  display: 'flex',
  flexDirection: 'column',
  gap: '12px',
  maxWidth: '560px',
}

const cardStyle: React.CSSProperties = {
  padding: '14px',
  borderRadius: '14px',
  background: 'var(--dsw-alias-bg-layer-2)',
  border: '1px solid var(--dsw-alias-border-l2)',
  display: 'flex',
  gap: '12px',
  alignItems: 'flex-start',
}

const iconBoxStyle: React.CSSProperties = {
  flex: 'none',
  width: 38,
  height: 38,
  borderRadius: 10,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'var(--dsw-alias-bg-layer-1, transparent)',
  border: '1px solid var(--dsw-alias-border-l2)',
  color: 'var(--dsw-alias-label-primary)',
}

const titleStyle: React.CSSProperties = {
  fontSize: 14,
  fontWeight: 600,
  lineHeight: '20px',
  color: 'var(--dsw-alias-label-primary)',
}

const bodyStyle: React.CSSProperties = {
  fontSize: 12,
  lineHeight: '18px',
  color: 'var(--dsw-alias-label-secondary)',
}

const whereStyle: React.CSSProperties = {
  fontSize: 12,
  lineHeight: '18px',
  color: 'var(--dsw-alias-label-tertiary)',
  wordBreak: 'break-all',
}

const btnStyle: React.CSSProperties = {
  marginTop: 6,
  padding: '6px 12px',
  borderRadius: 8,
  border: '1px solid var(--dsw-alias-border-l3)',
  background: 'transparent',
  color: 'var(--dsw-alias-label-primary)',
  fontSize: 12,
  cursor: 'pointer',
}

const statusDot = (state: 'granted' | 'prompt' | 'denied' | 'unknown'): React.CSSProperties => ({
  display: 'inline-block',
  width: 7,
  height: 7,
  borderRadius: 999,
  marginRight: 6,
  background: state === 'granted'
    ? 'var(--dsw-alias-state-success-primary, #22a06b)'
    : state === 'denied'
      ? 'var(--dsw-alias-state-error-primary, #ec1313)'
      : 'var(--dsw-alias-label-tertiary, #999)',
})

export function HeightLabPermissions(_props: PropsRuntime<'settings.section'>) {
  const [note, setNote] = useState<string>('')
  const [micState, setMicState] = useState<'granted' | 'prompt' | 'denied' | 'unknown'>('unknown')

  useEffect(() => {
    try {
      const perms = (navigator as unknown as { permissions?: { query?: (d: { name: string }) => Promise<{ state?: string }> } }).permissions
      void perms?.query?.({ name: 'microphone' }).then((s) => {
        if (s?.state === 'granted' || s?.state === 'denied' || s?.state === 'prompt') setMicState(s.state)
      }).catch(() => { /* 不支持则保持 unknown */ })
    } catch { /* 非致命 */ }
  }, [])

  const openSettings = useCallback(async (pane: PaneKey): Promise<void> => {
    setNote('')
    try {
      const res = await fetch('/hl/open-system-settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pane }),
      })
      const data = (await res.json().catch(() => null)) as { ok?: boolean; message?: string } | null
      if (res.ok && data?.ok === true) setNote('已打开系统设置，请在对应列表里勾选 HeightLab。')
      else setNote(data?.message ?? '未能自动打开系统设置，请按下方路径手动进入。')
    } catch {
      setNote('未能自动打开系统设置，请按下方路径手动进入。')
    }
  }, [])

  return (
    <section style={sectionStyle} data-testid="heightlab-permissions">
      <div style={bodyStyle}>
        以下权限只在你主动使用对应能力时才会请求；我们不会在后台偷偷录屏或录音。
      </div>
      {GUIDES.map(g => (
        <div key={g.key} style={cardStyle}>
          <div style={iconBoxStyle}>{g.icon}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={titleStyle}>
              {g.title}
              {g.key === 'microphone' && (
                <span style={{ ...bodyStyle, marginLeft: 8, fontWeight: 400 }}>
                  <span style={statusDot(micState)} />
                  {micState === 'granted' ? '已授权' : micState === 'denied' ? '已拒绝' : micState === 'prompt' ? '尚未授权' : '以系统设置为准'}
                </span>
              )}
            </div>
            <div style={bodyStyle}>{g.why}</div>
            <div style={whereStyle}>{g.where}</div>
            <button type="button" style={btnStyle} onClick={() => { void openSettings(g.key) }}>
              去系统设置
            </button>
          </div>
        </div>
      ))}
      {note !== '' && <div style={bodyStyle}>{note}</div>}
    </section>
  )
}
