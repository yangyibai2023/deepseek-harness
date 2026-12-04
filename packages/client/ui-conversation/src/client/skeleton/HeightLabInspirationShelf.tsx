/**
 * ⭐O293（2026-12-05 用户拍板「做一下看看效果」）：「灵感」tab 重做为
 * **MiniMax Code 插件·技能页同款行卡布局**（O292 设计语言专项首个落地，
 * 取代 O286 的大卡片货架）。
 *
 * ## 规格来源（app.asar 实拆，非目测）
 * 行卡组件原文：article.flex.items-start.gap-4.rounded-[10px].p-2.5
 *   + hover:bg_interaction_tertiary；图标 40×40 bordered；名称 13px/500/lh20
 *   主色；描述 12px/lh16 次要灰单行截断；右侧「使用/安装」按钮 min-h-30
 *   rounded-lg。页面级：搜索框 → 分类胶囊横排 → 分区块（标题 14px）→
 *   两列行卡网格 → 区块尾「查看全部」。
 *
 * ## 图标策略（用户问「有的真实 logo，有的代码画的」）
 *   · 视频创作 8 模块：沿用既有彩色渐变 SVG（STUDIO_CARDS 自带，同一语言）；
 *   · 轻模板：无真实 logo 可用 → **代码画**——分类色渐变圆角方底 + 白色
 *     分类图形（图片=山、文案=笔、视频=播放、办公=文档、术语=书），
 *     与 MiniMax「图片生成/电脑操控」那类自绘图标同做法。
 *
 * ## 行为（与 O286 完全一致，零链路改动）
 * 点行卡/「使用」= 开做：视频模块走 dispatchStudioModule（与视频创作页
 * 同一权威实现）；轻模板走首页 Dock sameOf 同序列；收尾 hl:close-panel。
 */
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import {
  dispatchStudioModule, STUDIO_CARDS, STUDIO_GROUPS, type StudioCard,
} from './HeightLabHubPage.tsx'
import {
  sameTemplateText, TEMPLATE_CARDS, TEMPLATE_ORDER,
  type Recommendation, type TemplateCategory,
} from './HeightLabTemplates.ts'

/** 关闭「灵感与技能」原生 panel（O217 事件，由 SidebarRoot 消费）。 */
function closePanel(): void {
  window.dispatchEvent(new CustomEvent('hl:close-panel'))
}

/* ── 设计 token（MiniMax 行卡规格，色值走我们自己的主题变量）────────────── */

const shelfRoot: CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: 16,
  padding: '2px 2px 24px', maxWidth: 860,
}

/* 搜索框：高 38、圆角 10、浅灰底（其搜索框形态）。 */
const searchWrap: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 8,
  height: 38, padding: '0 12px', borderRadius: 10,
  background: 'var(--dsw-alias-bg-secondary, rgba(0,0,0,0.035))',
}
const searchInput: CSSProperties = {
  flex: 1, minWidth: 0, border: 'none', outline: 'none', background: 'transparent',
  fontSize: 13, color: 'var(--dsw-alias-label-primary)',
}

/* 分类胶囊：min-h 30、px 10、圆角 8、14px；激活=灰底（其「精选」态同款）。 */
const pillRow: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 6 }
const pill = (active: boolean): CSSProperties => ({
  minHeight: 30, padding: '0 10px', border: 'none', borderRadius: 8,
  fontSize: 14, cursor: 'pointer',
  fontWeight: active ? 500 : 400,
  background: active ? 'var(--dsw-alias-bg-secondary, rgba(0,0,0,0.06))' : 'transparent',
  color: active ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
})

const sectionTitle: CSSProperties = {
  fontSize: 14, fontWeight: 500, lineHeight: '22px', margin: '10px 0 6px',
  color: 'var(--dsw-alias-label-primary)',
}

/* 两列行卡网格（其插件页同款密度：行间紧凑、列间 16）。 */
const grid: CSSProperties = {
  display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '2px 16px',
}

/* 行卡：flex items-start gap 16、rounded 10、p 10、hover 浅灰（其 article 原样）。 */
const rowCard: CSSProperties = {
  display: 'flex', alignItems: 'flex-start', gap: 16, minWidth: 0,
  padding: 10, border: 'none', borderRadius: 10, background: 'transparent',
  textAlign: 'left', cursor: 'pointer', transition: 'background 0.15s',
}
const iconBox: CSSProperties = {
  flex: '0 0 auto', width: 40, height: 40, borderRadius: 9,
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  border: '0.5px solid var(--dsw-alias-stroke-primary, rgba(0,0,0,0.08))',
  overflow: 'hidden',
}
const nameText: CSSProperties = {
  display: 'block',
  fontSize: 13, fontWeight: 500, lineHeight: '20px',
  color: 'var(--dsw-alias-label-primary)',
  whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
}
const descText: CSSProperties = {
  display: 'block', fontSize: 12, lineHeight: '16px', marginTop: 1,
  color: 'var(--dsw-alias-label-secondary)',
  whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
}
/* 「使用」按钮：min-h 30、px 10、rounded 8、灰底（其 secondary 档）。 */
const useBtn: CSSProperties = {
  flex: '0 0 auto', alignSelf: 'center', minHeight: 30, padding: '0 10px',
  display: 'inline-flex', alignItems: 'center',
  borderRadius: 8, fontSize: 13, fontWeight: 500,
  background: 'var(--dsw-alias-bg-secondary, rgba(0,0,0,0.05))',
  color: 'var(--dsw-alias-label-primary)',
}
const moreBtn: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 4,
  padding: '4px 10px', border: 'none', borderRadius: 8, background: 'transparent',
  fontSize: 13, color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer',
}

/* ── 代码画的分类渐变图标（其自绘图标同做法：渐变方底 + 白色图形）───────── */

const CATEGORY_GRADIENT: Record<string, [string, string]> = {
  文案: ['#A78BFA', '#7C5CE0'],
  图片: ['#60A5FA', '#3B62E0'],
  视频: ['#FB7185', '#E8455E'],
  办公: ['#2DD4BF', '#0D9488'],
  术语: ['#FBBF24', '#E8930C'],
  fallback: ['#94A3B8', '#64748B'],
}

/** 白色分类图形（17×17 线性 glyph，配渐变底）。 */
function categoryGlyph(cat: string): ReactNode {
  const common = { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: '#fff', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
  switch (cat) {
    case '文案':
      return <svg {...common}><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
    case '图片':
      return <svg {...common}><rect x="3" y="4" width="18" height="16" rx="2.5" /><circle cx="9" cy="10" r="1.6" /><path d="m4.5 18 5-5 3 3 3.5-3.5 3.5 3.5" /></svg>
    case '视频':
      return <svg {...common}><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m10.5 9.5 4.5 2.5-4.5 2.5Z" fill="#fff" stroke="none" /></svg>
    case '办公':
      return <svg {...common}><path d="M7 3h7l5 5v12a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20V4.5A1.5 1.5 0 0 1 6.5 3Z" /><path d="M14 3v5h5" /><path d="M9 13h6M9 17h6" /></svg>
    case '术语':
      return <svg {...common}><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15.5H6.5A2.5 2.5 0 0 0 4 21Z" /><path d="M4 18.5V5.5" /><path d="M9 8h7M9 12h5" /></svg>
    default:
      return <svg {...common}><circle cx="12" cy="12" r="8" /><path d="M12 8v4l2.5 2.5" /></svg>
  }
}

function TemplateIcon({ cat }: { cat: string }): ReactNode {
  const pair = CATEGORY_GRADIENT[cat] ?? CATEGORY_GRADIENT.fallback ?? ['#94A3B8', '#64748B']
  return (
    <span style={{ ...iconBox, border: 'none', background: `linear-gradient(135deg, ${pair[0]}, ${pair[1]})` }} aria-hidden="true">
      {categoryGlyph(cat)}
    </span>
  )
}

/* ── 数据组装 ─────────────────────────────────────────────────────────── */

interface ShelfRow {
  key: string
  name: string
  desc: string
  icon: ReactNode
  onUse: () => void
}

/** 轻模板点击 = 首页 Dock「做同款」同款序列（HeightLabTemplateDock.sameOf）。 */
function useRecommendation(item: Recommendation, tag: TemplateCategory): void {
  window.dispatchEvent(new CustomEvent('hl:use-template', {
    detail: {
      agentPreset: item.agent ?? (tag === '图片'
        ? 'image-generator'
        : tag === '视频' ? 'video-producer' : 'content-creator'),
      title: item.title,
    },
  }))
  window.dispatchEvent(new CustomEvent('hl:send-template', {
    detail: { text: sameTemplateText(item) },
  }))
  window.dispatchEvent(new CustomEvent('hl:open-console'))
  closePanel()
}

function studioRow(card: StudioCard): ShelfRow {
  return {
    key: `studio-${card.moduleId}`,
    name: card.name,
    desc: card.desc,
    icon: <span style={iconBox} aria-hidden="true">{card.svg}</span>,
    onUse: () => { dispatchStudioModule(card); closePanel() },
  }
}

function templateRow(item: Recommendation, cat: TemplateCategory): ShelfRow {
  return {
    key: `${cat}-${item.title}`,
    name: item.title,
    desc: item.desc,
    icon: <TemplateIcon cat={cat} />,
    onUse: () => { useRecommendation(item, cat) },
  }
}

/** 每个区块默认展示行数（2 列 × 5 行），超出折叠为「查看全部」。 */
const PREVIEW_COUNT = 10

function Section({ title, rows }: { title: string; rows: ShelfRow[] }): ReactNode {
  const [expanded, setExpanded] = useState(false)
  if (rows.length === 0) return null
  const shown = expanded ? rows : rows.slice(0, PREVIEW_COUNT)
  return (
    <section>
      <h3 style={sectionTitle}>{title}</h3>
      <div style={grid}>
        {shown.map(row => (
          <button
            key={row.key}
            type="button"
            style={rowCard}
            onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--dsw-alias-bg-secondary, rgba(0,0,0,0.04))' }}
            onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent' }}
            onClick={row.onUse}
          >
            {row.icon}
            <span style={{ minWidth: 0, flex: 1 }}>
              <span style={nameText}>{row.name}</span>
              <span style={descText}>{row.desc}</span>
            </span>
            <span style={useBtn} aria-hidden="true">使用</span>
          </button>
        ))}
      </div>
      {rows.length > PREVIEW_COUNT ? (
        <button type="button" style={moreBtn} onClick={() => { setExpanded(v => !v) }}>
          {expanded ? '收起' : `查看全部 ${rows.length} 个`}
        </button>
      ) : null}
    </section>
  )
}

export function HeightLabInspirationShelf(): ReactNode {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<string>('精选')

  /* 区块数据：视频创作（含爆款复刻）+ 轻模板各分类。 */
  const videoRows = useMemo<ShelfRow[]>(() => {
    const replication = STUDIO_CARDS.find(c => c.moduleId === 'replication')
    const rest = STUDIO_GROUPS.flatMap(g => g.modules)
      .map(id => STUDIO_CARDS.find(c => c.moduleId === id))
      .filter((c): c is StudioCard => c !== undefined)
    return [...(replication !== undefined ? [studioRow(replication)] : []), ...rest.map(studioRow)]
  }, [])
  const templateSections = useMemo<Array<{ cat: TemplateCategory; rows: ShelfRow[] }>>(() =>
    TEMPLATE_ORDER.filter(c => c !== '推荐').map(cat => ({
      cat,
      rows: (TEMPLATE_CARDS[cat] ?? []).map(item => templateRow(item, cat)),
    })), [])

  /* 搜索：跨全部区块按名称/描述过滤（其搜索框语义）。 */
  const q = query.trim().toLowerCase()
  const match = (r: ShelfRow): boolean =>
    q === '' || r.name.toLowerCase().includes(q) || r.desc.toLowerCase().includes(q)

  const pills = ['精选', '视频创作', ...templateSections.map(s => s.cat)]

  return (
    <div style={shelfRoot}>
      <div style={searchWrap}>
        <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true" style={{ color: 'var(--dsw-alias-label-tertiary, rgba(0,0,0,0.4))' }}>
          <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
        </svg>
        <input
          style={searchInput}
          value={query}
          onChange={(e) => { setQuery(e.target.value) }}
          placeholder="搜索灵感、模板或关键词…"
        />
      </div>
      <div style={pillRow} role="tablist" aria-label="灵感分类">
        {pills.map(p => (
          <button
            key={p}
            type="button"
            role="tab"
            aria-selected={category === p}
            style={pill(category === p)}
            onClick={() => { setCategory(p) }}
          >{p}</button>
        ))}
      </div>
      {(category === '精选' || category === '视频创作') && (
        <Section title="视频创作" rows={videoRows.filter(match)} />
      )}
      {templateSections
        .filter(sec => category === '精选' || category === sec.cat)
        .map(sec => (
          <Section key={sec.cat} title={sec.cat} rows={sec.rows.filter(match)} />
        ))}
    </div>
  )
}
