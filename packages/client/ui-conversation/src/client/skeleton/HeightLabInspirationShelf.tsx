/**
 * ⭐O293（2026-12-05 用户拍板「做一下看看效果」）：「灵感」tab 重做为
 * **MiniMax Code 插件·技能页同款行卡布局**（O292 设计语言专项首个落地，
 * 取代 O286 的大卡片货架）。
 *
 * ## 规格来源（app.asar 实拆，非目测）
 * 行卡组件原文：article.flex.items-start.gap-4.rounded-[10px].p-2.5
 *   + hover:bg_interaction_tertiary；图标 40×40 bordered；名称 13px/500/lh20
 *   主色；描述 12px/lh16 次要灰单行截断；右侧「使用」按钮 min-h-30
 *   rounded-lg。页面级：搜索框 → 分类胶囊横排 → 分区块（标题 14px）→
 *   两列行卡网格 → 区块尾「查看全部」。
 *
 * ## 数据源（⭐1205 用户纠正：「不止这 8 个，按分类放上」）
 *   · 精选 = HERO_ALL_ITEMS（首页横排那 8 个产品级入口，含 PPT 等向导卡）；
 *   · 视频创作 = STUDIO_CARDS 8 模块（模块级开台）；
 *   · 其余区块 = **VIDEO_CATALOG 全量 120 条按真实 category 分组**
 *     （视频创意模板 88 / 商品详情页 13 / 电商图片创作 7 / 创意洞察 4 /
 *      品牌与人群 3 / UGC 广告 2 / 文案与 SEO 1 / 广告投放 1）。
 *   ⛔ 不再用 TEMPLATE_CARDS——实测它几乎全空（推荐0/文案0/图片0…），
 *      首版货架「点文案是空白页」就是用了这个过时数据源。
 *
 * ## 图标策略（用户问「有的真实 logo，有的代码画的」）
 *   · 目录条目：**封面图缩略**（item.cover，40px 圆角，onError 回落
 *     coverFallback → 分类渐变图形）——即「真实 logo」档；
 *   · 视频 8 模块：沿用既有彩色渐变 SVG；
 *   · 兜底：分类色渐变方底 + 白色分类图形（代码画，与其自绘图标同做法）。
 *
 * ## 行为（零新链路）
 * 目录条目与精选入口统一走 openCatalogItem（首页横排卡同一条实现，
 * 复刻/向导/chatOnly/旧工作台四分支原样）；模块卡走 dispatchStudioModule；
 * 收尾 hl:close-panel。
 */
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import {
  dispatchStudioModule, STUDIO_CARDS, STUDIO_GROUPS, type StudioCard,
} from './HeightLabHubPage.tsx'
import {
  HERO_ALL_ITEMS, openCatalogItem, resolveHeroItem, type HeroCardItem,
} from './HeroCategoryDock.tsx'
import { VIDEO_CATALOG } from './HeightLabVideoCatalog.ts'

/** 关闭「灵感与技能」原生 panel（O217 事件，由 SidebarRoot 消费）。 */
function closePanel(): void {
  window.dispatchEvent(new CustomEvent('hl:close-panel'))
}

/* ── 设计 token（MiniMax 行卡规格，色值走我们自己的主题变量）────────────── */

/* ⭐布局跳变修复（1205 用户实测「点文案就跳成居中错误布局」）：根容器必须
 * 显式 width:100% + 顶部对齐——空/短内容时父容器会把块垂直水平居中。 */
const shelfRoot: CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: 16,
  width: '100%', maxWidth: 860, alignSelf: 'flex-start',
  margin: 0, padding: '2px 2px 24px',
}

const searchWrap: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 8,
  height: 38, padding: '0 12px', borderRadius: 10,
  background: 'var(--dsw-alias-bg-secondary, rgba(0,0,0,0.035))',
}
const searchInput: CSSProperties = {
  flex: 1, minWidth: 0, border: 'none', outline: 'none', background: 'transparent',
  fontSize: 13, color: 'var(--dsw-alias-label-primary)',
}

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

const grid: CSSProperties = {
  display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '2px 16px',
}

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
const coverImg: CSSProperties = {
  width: 40, height: 40, objectFit: 'cover', display: 'block',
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

/* ── 代码画的分类渐变图标（封面缺失时的兜底）────────────────────────────── */

const CATEGORY_GRADIENT: Record<string, [string, string]> = {
  视频创意模板: ['#FB7185', '#E8455E'],
  商品详情页: ['#60A5FA', '#3B62E0'],
  电商图片创作: ['#38BDF8', '#2563EB'],
  创意洞察: ['#FBBF24', '#E8930C'],
  品牌与人群: ['#A78BFA', '#7C5CE0'],
  'UGC 广告': ['#F472B6', '#DB2777'],
  '文案与 SEO': ['#2DD4BF', '#0D9488'],
  广告投放: ['#FB923C', '#EA580C'],
  fallback: ['#94A3B8', '#64748B'],
}

function categoryGlyph(): ReactNode {
  return (
    <svg width={17} height={17} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="m10.5 9.5 4.5 2.5-4.5 2.5Z" fill="#fff" stroke="none" />
    </svg>
  )
}

function GradientIcon({ cat }: { cat: string }): ReactNode {
  const pair = CATEGORY_GRADIENT[cat] ?? CATEGORY_GRADIENT.fallback ?? ['#94A3B8', '#64748B']
  return (
    <span style={{ ...iconBox, border: 'none', background: `linear-gradient(135deg, ${pair[0]}, ${pair[1]})` }} aria-hidden="true">
      {categoryGlyph()}
    </span>
  )
}

/** 目录条目图标：封面缩略（真实 logo 档）→ 失败回落渐变图形。 */
function CoverIcon({ item }: { item: { cover?: string; coverFallback?: string; category?: string } }): ReactNode {
  const [failed, setFailed] = useState(false)
  const src = failed ? item.coverFallback : item.cover
  if (src === undefined || src === '') return <GradientIcon cat={item.category ?? ''} />
  return (
    <span style={iconBox} aria-hidden="true">
      <img
        src={src}
        alt=""
        loading="lazy"
        style={coverImg}
        onError={() => { if (!failed) setFailed(true) }}
      />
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

function catalogRow(item: HeroCardItem, section: string): ShelfRow {
  return {
    key: `${section}-${item.id}-${item.displayName ?? item.name}`,
    name: item.displayName ?? item.name,
    desc: item.displayTagline ?? item.tagline,
    icon: <CoverIcon item={item} />,
    onUse: () => { openCatalogItem(item); closePanel() },
  }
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

  /* 精选 = 首页横排 8 个产品级入口（含 PPT 等向导卡，openCatalogItem 内
   * AGENT_READY 判定原样生效）。 */
  const featuredRows = useMemo<ShelfRow[]>(() =>
    HERO_ALL_ITEMS.map(entry => catalogRow(resolveHeroItem(entry), 'featured')), [])
  /* 视频创作 = 8 模块（模块级开台）。 */
  const videoRows = useMemo<ShelfRow[]>(() => {
    const replication = STUDIO_CARDS.find(c => c.moduleId === 'replication')
    const rest = STUDIO_GROUPS.flatMap(g => g.modules)
      .map(id => STUDIO_CARDS.find(c => c.moduleId === id))
      .filter((c): c is StudioCard => c !== undefined)
    return [...(replication !== undefined ? [studioRow(replication)] : []), ...rest.map(studioRow)]
  }, [])
  /* 目录区块 = VIDEO_CATALOG 按真实 category 分组（数量降序）。 */
  const catalogSections = useMemo<Array<{ cat: string; rows: ShelfRow[] }>>(() => {
    const byCat = new Map<string, HeroCardItem[]>()
    for (const item of VIDEO_CATALOG) {
      const list = byCat.get(item.category) ?? []
      list.push(item)
      byCat.set(item.category, list)
    }
    return [...byCat.entries()]
      .sort((a, b) => b[1].length - a[1].length)
      .map(([cat, items]) => ({ cat, rows: items.map(item => catalogRow(item, cat)) }))
  }, [])

  const q = query.trim().toLowerCase()
  const match = (r: ShelfRow): boolean =>
    q === '' || r.name.toLowerCase().includes(q) || r.desc.toLowerCase().includes(q)

  const pills = ['精选', '视频创作', ...catalogSections.map(s => s.cat)]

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
      {(category === '精选') && <Section title="精选" rows={featuredRows.filter(match)} />}
      {(category === '精选' || category === '视频创作') && (
        <Section title="视频创作" rows={videoRows.filter(match)} />
      )}
      {catalogSections
        .filter(sec => category === '精选' || category === sec.cat)
        .map(sec => (
          <Section key={sec.cat} title={sec.cat} rows={sec.rows.filter(match)} />
        ))}
    </div>
  )
}
