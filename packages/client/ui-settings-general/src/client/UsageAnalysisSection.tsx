/**
 * ⭐O590（1220 用户令）：用量分析 → 真实「积分走势」（按模型 / 按对话）。
 *
 * 数据全部来自宿主 `/hl/usage-analysis`（本机 dsh-home/bot/usage.sqlite 的
 * 会话调用 token 记录 × 云端公开价目倍率 × 云端下发的展示积分换算率），
 * ⛔ 前端不做任何价格/换算硬编码；ds-bot 已随团队模式下线，不再依赖它。
 */
import { useEffect, useState } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import css from './TeamSettingsSection.module.css'

type RangeId = '24h' | '7d' | '30d' | '12w' | '12m'
type GroupBy = 'model' | 'session'

interface UsageAnalysis {
  ok?: boolean
  empty?: boolean
  range?: RangeId
  group?: GroupBy
  totals?: { credits: number; tokens: number; calls: number; cacheHitRate: number }
  series?: Array<{ start: number; credits: number; tokens: number; calls: number }>
  groups?: Array<{ key: string; label: string; credits: number; tokens: number; calls: number }>
  missingModels?: string[]
  message?: string
}

const RANGES: Array<{ id: RangeId; label: string; unit: string }> = [
  { id: '24h', label: '24 小时', unit: '按小时' },
  { id: '7d', label: '7 天', unit: '按天' },
  { id: '30d', label: '30 天', unit: '按天' },
  { id: '12w', label: '12 周', unit: '按周' },
  { id: '12m', label: '12 个月', unit: '按月' },
]

function fmtCredits(n: number): string {
  if (!Number.isFinite(n)) return '0'
  if (Math.abs(n) >= 1e8) return `${(n / 1e8).toFixed(2)} 亿`
  if (Math.abs(n) >= 1e4) return `${(n / 1e4).toFixed(1)} 万`
  return n >= 100 ? String(Math.round(n)) : n.toFixed(1)
}

/* ⭐O593-F（1220 用户令）：恢复彩色像素图谱（热力图）——通用日历格，按积分强度着色。 */
const HEAT_COLORS = [
  'var(--dsw-alias-bg-layer-3)',
  '#d8f3dc',
  '#95d5b2',
  '#52b788',
  '#2d6a4f',
]
const BAR_COLORS = ['#4c8bf5', '#7c5cff', '#19a974', '#f59e0b', '#ef4444', '#ec4899', '#06b6d4', '#8b5cf6']
function heatLevel(value: number, max: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  if (max <= 0) return 1
  const r = value / max
  if (r < 0.25) return 1
  if (r < 0.5) return 2
  if (r < 0.75) return 3
  return 4
}

function fmtTokens(n: number): string {
  if (!Number.isFinite(n)) return '0'
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`
  return String(n)
}

export function UsageAnalysisSection(_props: PropsRuntime<'settings.section'>) {
  const [range, setRange] = useState<RangeId>('24h')
  const [group, setGroup] = useState<GroupBy>('model')
  const [data, setData] = useState<UsageAnalysis | null>(null)
  const [error, setError] = useState('')
  const [hover, setHover] = useState<number | null>(null)

  useEffect(() => {
    let alive = true
    setError('')
    void fetch(`/hl/usage-analysis?range=${range}&group=${group}`, { cache: 'no-store' })
      .then(r => r.json() as Promise<UsageAnalysis>)
      .then((d) => { if (alive) setData(d) })
      .catch(() => { if (alive) setError('用量数据暂时不可用，请稍后重试') })
    return () => { alive = false }
  }, [range, group])

  const totals = data?.totals ?? { credits: 0, tokens: 0, calls: 0, cacheHitRate: 0 }
  const series = data?.series ?? []
  const groups = data?.groups ?? []
  const maxCredits = Math.max(1e-6, ...series.map(b => b.credits))
  const maxGroup = Math.max(1e-6, ...groups.map(g => g.credits))
  const unitLabel = RANGES.find(r => r.id === range)?.unit ?? ''

  const card: React.CSSProperties = {
    border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 12, background: 'var(--dsw-alias-bg-layer-1)',
  }
  const pill = (active: boolean): React.CSSProperties => ({
    height: 26, padding: '0 12px', borderRadius: 999, border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: 12.5,
    background: active ? 'var(--dsw-alias-label-primary)' : 'transparent',
    color: active ? 'var(--dsh-opaque-base, var(--dsw-alias-bg-base))' : 'var(--dsw-alias-label-secondary)',
  })

  return (
    <div className={css.root} style={{ maxWidth: 860 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
        <div style={{ display: 'inline-flex', gap: 2, padding: 3, borderRadius: 999, background: 'var(--dsw-alias-bg-layer-3)' }}>
          {RANGES.map(r => (
            <button key={r.id} type="button" style={pill(range === r.id)} onClick={() => { setRange(r.id) }}>{r.label}</button>
          ))}
        </div>
        <div style={{ display: 'inline-flex', gap: 2, padding: 3, borderRadius: 999, background: 'var(--dsw-alias-bg-layer-3)' }}>
          {([['model', '按模型'], ['session', '按对话']] as Array<[GroupBy, string]>).map(([id, label]) => (
            <button key={id} type="button" style={pill(group === id)} onClick={() => { setGroup(id) }}>{label}</button>
          ))}
        </div>
      </div>
      {error !== '' && <div className={css.failure} role="alert" style={{ marginBottom: 12 }}>{error}</div>}

      <div style={{ ...card, display: 'grid', gridTemplateColumns: '1.45fr 1fr 1fr 1fr', marginBottom: 14 }}>
        <div style={{ padding: '16px 18px', borderRight: '1px solid var(--dsw-alias-border-l2)' }}>
          <div style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }}>最近 {RANGES.find(r => r.id === range)?.label}</div>
          <div style={{ marginTop: 6, fontSize: 28, fontWeight: 700, letterSpacing: '-0.01em', color: 'var(--dsw-alias-label-primary)' }}>
            {fmtCredits(totals.credits)}<span style={{ fontSize: 12, fontWeight: 500, color: 'var(--dsw-alias-label-tertiary)', marginLeft: 5 }}>积分</span>
          </div>
        </div>
        <div style={{ padding: '16px 18px', borderRight: '1px solid var(--dsw-alias-border-l2)' }}>
          <div style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }}>缓存命中率</div>
          <div style={{ marginTop: 6, fontSize: 24, fontWeight: 650, color: 'var(--dsw-alias-label-primary)' }}>{totals.cacheHitRate}%</div>
        </div>
        <div style={{ padding: '16px 18px', borderRight: '1px solid var(--dsw-alias-border-l2)' }}>
          <div style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }}>Token</div>
          <div style={{ marginTop: 6, fontSize: 24, fontWeight: 650, color: 'var(--dsw-alias-label-primary)' }}>{fmtTokens(totals.tokens)}</div>
        </div>
        <div style={{ padding: '16px 18px' }}>
          <div style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }}>调用次数</div>
          <div style={{ marginTop: 6, fontSize: 24, fontWeight: 650, color: 'var(--dsw-alias-label-primary)' }}>{totals.calls}</div>
        </div>
      </div>

      <div style={{ ...card, padding: '16px 18px', marginBottom: 14 }} data-hl-usage-heatmap="">
        <div style={{ fontSize: 14, fontWeight: 650, color: 'var(--dsw-alias-label-primary)', marginBottom: 12 }}>用量图谱</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {series.map((b, i) => {
            const lv = heatLevel(b.credits, maxCredits)
            const date = new Date(b.start)
            const label = range === '24h'
              ? `${String(date.getHours()).padStart(2, '0')}:00`
              : `${date.getMonth() + 1}/${date.getDate()}`
            return (
              <div
                key={`heat-${String(b.start)}-${String(i)}`}
                title={`${label} · ${fmtCredits(b.credits)} 积分 · ${b.calls} 次`}
                style={{
                  width: 16, height: 16, borderRadius: 4,
                  background: HEAT_COLORS[lv],
                  opacity: lv === 0 ? 0.6 : 1,
                }}
              />
            )
          })}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 10, fontSize: 11, color: 'var(--dsw-alias-label-tertiary)' }}>
          <span>少</span>
          {HEAT_COLORS.map((c, i) => (
            <span key={c + String(i)} style={{ width: 12, height: 12, borderRadius: 3, background: c, display: 'inline-block' }} />
          ))}
          <span>多</span>
        </div>
      </div>

      <div style={{ ...card, padding: '16px 18px', marginBottom: 14 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 12 }}>
          <div style={{ fontSize: 14, fontWeight: 650, color: 'var(--dsw-alias-label-primary)' }}>积分走势</div>
          <div style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }}>{unitLabel}</div>
        </div>
        <div style={{ position: 'relative', height: 180, display: 'flex', alignItems: 'flex-end', gap: series.length > 30 ? 2 : 6 }}>
          {series.map((b, i) => {
            const h = b.credits <= 0 ? 0 : Math.max(2, Math.round((b.credits / maxCredits) * 100))
            const date = new Date(b.start)
            const label = range === '24h'
              ? `${String(date.getHours()).padStart(2, '0')}:00`
              : `${date.getMonth() + 1}/${date.getDate()}`
            return (
              <div
                key={String(b.start)}
                onMouseEnter={() => { setHover(i) }}
                onMouseLeave={() => { setHover(null) }}
                style={{ flex: '1 1 0', minWidth: 2, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center', position: 'relative' }}
              >
                {hover === i && (
                  <div style={{
                    position: 'absolute', bottom: '100%', marginBottom: 6, padding: '5px 8px', borderRadius: 8,
                    background: '#0f1115', color: '#fff', fontSize: 11, whiteSpace: 'nowrap', zIndex: 2,
                  }}>{label} · {fmtCredits(b.credits)} 积分 · {b.calls} 次</div>
                )}
                <div style={{
                  width: '100%', maxWidth: 22, height: `${String(h)}%`, borderRadius: '4px 4px 1px 1px',
                  background: b.credits > 0 ? BAR_COLORS[i % BAR_COLORS.length] : 'var(--dsw-alias-bg-layer-3)',
                  opacity: hover === i ? 1 : 0.85, transition: 'opacity 0.12s ease',
                }} />
              </div>
            )
          })}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, fontSize: 11, color: 'var(--dsw-alias-label-tertiary)' }}>
          {series.length > 0 && (() => {
            const firstStart = series[0]?.start ?? 0
            const lastStart = series[series.length - 1]?.start ?? 0
            const labelOf = (ms: number): string => range === '24h'
              ? `${String(new Date(ms).getHours()).padStart(2, '0')}:00`
              : `${new Date(ms).getMonth() + 1}/${new Date(ms).getDate()}`
            return (
              <>
                <span>{labelOf(firstStart)}</span>
                <span>{range === '24h' ? '现在' : labelOf(lastStart)}</span>
              </>
            )
          })()}
        </div>
      </div>

      <div style={{ ...card, padding: '16px 18px' }}>
        <div style={{ fontSize: 14, fontWeight: 650, color: 'var(--dsw-alias-label-primary)', marginBottom: 10 }}>{group === 'model' ? '按模型' : '按对话'}</div>
        {groups.length === 0
          ? <div style={{ fontSize: 12.5, color: 'var(--dsw-alias-label-tertiary)', padding: '10px 0' }}>这段时间还没有用量。</div>
          : groups.map((g, gi) => (
            <div key={g.key} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0' }}>
              <div style={{ width: 200, minWidth: 0, fontSize: 12.5, color: 'var(--dsw-alias-label-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={g.label}>{g.label}</div>
              <div style={{ flex: 1, height: 8, borderRadius: 999, background: 'var(--dsw-alias-bg-layer-3)', overflow: 'hidden' }}>
                <div style={{ width: `${String(Math.max(1, (g.credits / maxGroup) * 100))}%`, height: '100%', borderRadius: 999, background: BAR_COLORS[gi % BAR_COLORS.length], opacity: 0.85 }} />
              </div>
              <div style={{ width: 110, textAlign: 'right', fontSize: 12, color: 'var(--dsw-alias-label-secondary)', flex: 'none' }}>
                {fmtCredits(g.credits)} 积分 · {g.calls} 次
              </div>
            </div>
          ))}
      </div>
    </div>
  )
}
