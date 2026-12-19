/**
 * HeightLab：资料库页面（素材管理 / 知识库 双标签）。
 *
 * 由 HubPage 渲染（标题由外层 header 提供，右上角关闭钮已按用户要求删除）。
 * 页内左右切换两个标签：tab 行水平内距与外层 header 一致（clamp 24-48），
 * 内容区分栏（左侧 112px 分类 + 右侧素材网格）自带 8px 内距。
 * 后续「素材管理」接入 dsh-artifact-library、「知识库」接入 dsh-knowledge
 * 的官方预装隐藏能力。
 */

import { useState, type CSSProperties, type ReactNode } from 'react'
import clsx from 'clsx'
import css from './ConversationRoot.module.css'
import { HeightLabKnowledgePanel } from './HeightLabKnowledgePanel.tsx'
import { HeightLabMaterialPanel } from './HeightLabMaterialPanel.tsx'
import { HeightLabAssetLibraryPage } from './HeightLabAssetLibraryPage.tsx'

/* 2026-11-08 用户拍板：素材放左侧且为默认页（知识库退居第二标签）；同日
 * 一级名「资产中心」→「资料与知识」→ 2026-11-09 用户拍板改「资产空间」，
 * tab「素材管理」简化为「素材」呼应。
 * 顺序即视觉顺序，默认值必须同步改。 */
/* O166（2026-11-29 用户需求）：新增「形象与声音」分栏——管理形象照片与克隆声音
 * （列表/改名/删除）。排在素材之后、知识库之前：它是最常用的自有资产。 */
const LIBRARY_TABS = ['素材', '形象与声音', '知识库'] as const
type LibraryTab = typeof LIBRARY_TABS[number]

/* ── O212（2026-12-03 用户指出）分页图标 ────────────────────────────────
 *
 * 用户原话：「每个一级菜单（资产空间、专家与技能等）的分页标题你都没改成
 * 运营面板的 UI 样式」—— 运营面板每个分页左侧都有 SVG 图标
 * （除「当前概况」外），而资产空间/专家页的 tab 纯文字。
 *
 * 参数口径严格照规范 §二.3：16px 单色线性、strokeWidth 1.3–1.4、
 * 与文字间距 6px、color: inherit（跟随 active/非 active 状态色）。
 * ⛔ 与运营面板 OpsIcon* 同一套参数 —— 两处都按规范取值，不靠共享代码
 *   （跨包 import 运行时组件会引入新的依赖方向，这里各自内联）。 */
const TabIconWrap = ({ children }: { children: ReactNode }): ReactNode => (
  /* ⭐O309（2026-12-07 用户实测「SVG 图标和文字没有在一个水平线上」）：外层
   * button 不是 flex，inline-flex span 参与行内排版时基线 = svg 底边 → 图标整体
   * 被抬到文字基线上方。verticalAlign:middle 让图标盒中点对齐文字 x 高中点。 */
  <span style={{ display: 'inline-flex', alignItems: 'center', marginRight: 6, color: 'inherit', verticalAlign: 'middle' }}>
    {children}
  </span>
)

const IconMaterial = (): ReactNode => (
  <TabIconWrap>
    <svg width={16} height={16} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2.5 4.5c0-1.1.9-2 2-2h2l1.5 2h4a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5h-8a1.5 1.5 0 0 1-1.5-1.5v-6.5Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  </TabIconWrap>
)

const IconVoices = (): ReactNode => (
  <TabIconWrap>
    <svg width={16} height={16} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 2.5a2 2 0 0 0-2 2v3a2 2 0 0 0 4 0v-3a2 2 0 0 0-2-2Z" stroke="currentColor" strokeWidth="1.4" />
      <path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  </TabIconWrap>
)

const IconKnowledge = (): ReactNode => (
  <TabIconWrap>
    <svg width={16} height={16} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2.5 3.5h4a1.5 1.5 0 0 1 1.5 1.5v8a1.2 1.2 0 0 0-1.2-1.2H2.5v-8.3Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      <path d="M13.5 3.5h-4A1.5 1.5 0 0 0 8 5v8a1.2 1.2 0 0 1 1.2-1.2h4.3V3.5Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  </TabIconWrap>
)

const TAB_ICON: Record<LibraryTab, () => ReactNode> = {
  素材: IconMaterial,
  形象与声音: IconVoices,
  知识库: IconKnowledge,
}

const bodyStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  display: 'flex',
  flexDirection: 'column',
  color: 'var(--dsw-alias-label-tertiary)',
  fontSize: 13,
}

/** Render the resource library page (素材管理 / 知识库). */
export function HeightLabLibraryPage() {
  const [tab, setTab] = useState<LibraryTab>('素材')

  return (
    <div
      style={{
        width: '100%',
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--dsh-opaque-base, var(--dsw-alias-bg-base))',
      }}
    >
      <div className={css.libraryTabs} role="tablist" data-tauri-drag-region="deep">
        {LIBRARY_TABS.map((name) => {
          const Icon = TAB_ICON[name]
          return (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={tab === name}
              className={clsx(css.libraryTab, tab === name && css.libraryTabActive)}
              onClick={() => {
                setTab(name)
              }}
            >
              <Icon />{name}
            </button>
          )
        })}
      </div>
      <div style={bodyStyle}>
        {tab === '素材' ? (
          <HeightLabMaterialPanel />
        ) : tab === '形象与声音' ? (
          <HeightLabAssetLibraryPage />
        ) : (
          <HeightLabKnowledgePanel />
        )}
      </div>
    </div>
  )
}
