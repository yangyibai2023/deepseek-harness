/**
 * ⭐O286（2026-12-04 用户拍板）：「灵感与技能」页的**灵感货架**。
 *
 * ## 定位（与首页模板网格的差异化，用户明确担心过「两个入口重合」）
 *   · 首页 hero 网格 = **推荐位**：少量精选大卡，回答「我现在想快速做一个东西」；
 *   · 本货架 = **完整目录**：全量模板分区分组、带说明，回答「这个 App 到底能干什么」。
 * 微信「聊天里选小程序 + 小程序中心」同款动线：推荐位给诱惑，货架给全量。
 *
 * ## 内容（两个分区，全部复用既有数据与开台协议，零新链路）
 *   ① 视频创作：STUDIO_CARDS（8 模块，含爆款复刻）——开台走 dispatchStudioModule
 *      （与视频创作页**同一份实现**，从 HeightLabHubPage 导入）；
 *   ② 灵感模板：TEMPLATE_CARDS（轻模板，按分类分组）——点击行为与首页 Dock
 *      的「做同款」逐字一致（hl:use-template + hl:send-template + hl:open-console）。
 *
 * ## 表面差异
 * 本组件挂在「灵感与技能」原生 panel 里（不是 hub 覆盖层），所以点卡后的收尾
 * 是 `hl:close-panel`（O217 事件），不是 hub 页的 `hl:close-hub`。
 */
import type { CSSProperties, ReactNode } from 'react'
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

/* ── 样式（与视频创作页同一设计语言：分组卡 + 行式条目）────────────────── */

const shelfRootStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 20,
  padding: '4px 2px 24px',
  maxWidth: 960,
}

const sectionCardStyle: CSSProperties = {
  background: 'var(--dsw-alias-bg-secondary, rgba(0,0,0,0.03))',
  borderRadius: 16,
  padding: '16px 18px 18px',
}

const groupTitleStyle: CSSProperties = {
  fontSize: 14,
  fontWeight: 500,
  lineHeight: '22px',
  margin: '0 0 10px',
  color: 'var(--dsw-alias-label-primary)',
}

const gridStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
  gap: 10,
}

const rowCardStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  padding: '10px 12px',
  border: 'none',
  borderRadius: 12,
  background: 'var(--dsw-alias-bg-primary, #fff)',
  textAlign: 'left',
  cursor: 'pointer',
  minWidth: 0,
}

const iconWrapStyle: CSSProperties = {
  flex: '0 0 auto',
  width: 36,
  height: 36,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
}

const cardTextStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  minWidth: 0,
}

const cardNameStyle: CSSProperties = {
  fontSize: 14,
  fontWeight: 500,
  color: 'var(--dsw-alias-label-primary)',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
}

const cardDescStyle: CSSProperties = {
  fontSize: 12,
  lineHeight: '18px',
  color: 'var(--dsw-alias-label-secondary)',
  display: '-webkit-box',
  WebkitLineClamp: 2,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
}

/* 轻模板色块（无 SVG，用模板自带的浅色渐变占位，与首页 Dock 同源） */
const colorThumbStyle = (color: string): CSSProperties => ({
  flex: '0 0 auto',
  width: 36,
  height: 36,
  borderRadius: 10,
  background: color,
})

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

function StudioCardButton({ card }: { card: StudioCard }): ReactNode {
  return (
    <button
      type="button"
      style={rowCardStyle}
      onClick={() => { dispatchStudioModule(card); closePanel() }}
    >
      <span style={iconWrapStyle} aria-hidden="true">{card.svg}</span>
      <span style={cardTextStyle}>
        <span style={cardNameStyle}>{card.name}</span>
        <span style={cardDescStyle}>{card.desc}</span>
      </span>
    </button>
  )
}

export function HeightLabInspirationShelf(): ReactNode {
  const replication = STUDIO_CARDS.find(card => card.moduleId === 'replication')
  /* 轻模板分区：跳过「推荐」（那是首页推荐位的精选混排，货架给全量分类）。 */
  const categories = TEMPLATE_ORDER.filter(c => c !== '推荐')
  return (
    <div style={shelfRootStyle}>
      <section style={sectionCardStyle}>
        <h3 style={groupTitleStyle}>视频创作</h3>
        <div style={gridStyle}>
          {replication !== undefined ? <StudioCardButton card={replication} /> : null}
          {STUDIO_GROUPS.map(group => group.modules.map((id) => {
            const card = STUDIO_CARDS.find(c => c.moduleId === id)
            return card === undefined ? null : <StudioCardButton key={id} card={card} />
          }))}
        </div>
      </section>
      {categories.map((cat) => {
        const items = TEMPLATE_CARDS[cat] ?? []
        if (items.length === 0) return null
        return (
          <section key={cat} style={sectionCardStyle}>
            <h3 style={groupTitleStyle}>{cat}</h3>
            <div style={gridStyle}>
              {items.map(item => (
                <button
                  key={`${cat}-${item.title}`}
                  type="button"
                  style={rowCardStyle}
                  onClick={() => { useRecommendation(item, cat) }}
                >
                  <span style={colorThumbStyle(item.color)} aria-hidden="true" />
                  <span style={cardTextStyle}>
                    <span style={cardNameStyle}>{item.title}</span>
                    <span style={cardDescStyle}>{item.desc}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}
