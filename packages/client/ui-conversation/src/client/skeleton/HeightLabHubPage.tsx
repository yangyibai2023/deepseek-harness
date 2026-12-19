/**
 * HeightLab：创意灵感 / 自动化页面。
 *
 * 由 ConversationRoot 直接渲染在主内容区（替换聊天页，类似 Z Code 的
 * 页面跳转，侧边栏保留）：标题 + 无边框 × 关闭图标；「创意灵感」按分类
 * 展示输入框下方的模板卡片（推荐/文案/图片/视频/办公），整页可滚动。
 */

import { useEffect, useId, useState, type CSSProperties, type ReactNode } from 'react'
import { VoiceClonePanel, CharacterClonePanel } from './HeightLabAssetPanels.tsx'
import { TEMPLATE_CARDS, TEMPLATE_ORDER, loadTemplateCatalog, templateThumb, type Recommendation, type TemplateCategory } from './HeightLabTemplates.ts'
import { VIDEO_CATALOG } from './HeightLabVideoCatalog.ts'
import { TemplatePreview } from './TemplatePreview.tsx'
import { HeightLabLibraryPage } from './HeightLabLibraryPage.tsx'
import { HeightLabOpsPage } from './HeightLabOpsPage.tsx'
import { HeightLabFilmStudio } from './HeightLabFilmStudio.tsx'
import css from './ConversationRoot.module.css'

/* O44：'automation' 是死值（探索证实无人派发、白名单不收）——从联合类型删除。 */
/* O49（2026-11-10 用户拍板）：新增 'ops'（运营面板）。*/
export type HubPage = 'inspiration' | 'library' | 'video-studio' | 'skill-hub' | 'film-studio' | 'lab' | 'ops' | 'shared-space'

/** HeightLab V24b：视频创作一级页的 8 个模块卡片（第一排流量转化/第二排人设内容）。
 * 0.5.7 模块创作台（2026-11-08 用户拍板「一个功能驾驭多个模板」）：8 模块全部
 * 上线——爆款复刻走专属 FY1 链（hl:start-replication），其余七模块走
 * hl:start-module（新建会话 + 右栏先选模板再进模板工作台）。 */
/* 图标（2026-11-08 第三次校准，用户指出「原生是彩色风格，绝不是线条 SVG」）：
 * 照搬原生 `ui-primitives/plugin-artwork.tsx` 的**固定调色板渐变**体系——
 * 36×36 viewBox、自带品牌色（蓝/紫/绿/青/橙渐变，不跟 currentColor）、
 * useId 生成唯一渐变 id（同一卡片重复渲染不会串色）。这是 DSH 插件页
 * 「子智能体 / Agent 循环 / 网页搜索」那套图标的同款语言。 */
const useArtworkId = (): string => `hl_hub_art_${useId().replaceAll(':', '')}`

const artSvg = { viewBox: '0 0 36 36', fill: 'none', xmlns: 'http://www.w3.org/2000/svg' } as const

/** 爆款复刻：火焰（暖橙→玫红渐变）。 */
const ArtFlame = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <path d="M18 5.5c4.4 5.5 8.6 8.8 8.6 15a8.6 8.6 0 1 1-17.2 0c0-3.3 1.7-5.5 3.3-7.7 1.1 3.3 2.2 4.4 3.8 5C16 13.8 16.5 9.5 18 5.5Z" fill={`url(#${uid}a)`} />
      <path d="M18 27.5a4.4 4.4 0 0 0 4.4-4.4c0-2.2-1.6-3.8-4.4-6.6-2.8 2.8-4.4 4.4-4.4 6.6a4.4 4.4 0 0 0 4.4 4.4Z" fill="#FFD9A0" fillOpacity="0.9" />
      <defs>
        <linearGradient id={`${uid}a`} x1="26.6" y1="5.5" x2="11.8" y2="28.5" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FFB020" />
          <stop offset="0.55" stopColor="#FF6B4A" />
          <stop offset="1" stopColor="#E23AA0" />
        </linearGradient>
      </defs>
    </svg>
  )
}

/** 达人带货：购物袋（紫→蓝渐变）。 */
const ArtBag = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <path d="M7 12.5h22L27 30H9L7 12.5Z" fill={`url(#${uid}a)`} fillOpacity="0.85" />
      <path d="M13.2 13V9.6a4.8 4.8 0 0 1 9.6 0V13" stroke="#7B5BF5" strokeWidth="2.6" strokeLinecap="round" />
      <defs>
        <linearGradient id={`${uid}a`} x1="18" y1="12.5" x2="18" y2="30" gradientUnits="userSpaceOnUse">
          <stop stopColor="#A797FC" />
          <stop offset="1" stopColor="#4561EE" />
        </linearGradient>
      </defs>
    </svg>
  )
}

/** 产品评测：放大镜（青→蓝渐变环）。 */
const ArtSearch = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <circle cx="16" cy="16" r="8.2" stroke={`url(#${uid}a)`} strokeWidth="3.4" />
      <path d="m22.2 22.2 6.6 6.6" stroke="#3B82F6" strokeWidth="3.4" strokeLinecap="round" />
      <defs>
        <linearGradient id={`${uid}a`} x1="8" y1="8" x2="24" y2="24" gradientUnits="userSpaceOnUse">
          <stop stopColor="#41E1AC" />
          <stop offset="1" stopColor="#658EFF" />
        </linearGradient>
      </defs>
    </svg>
  )
}

/** 直播切片：播放器（绿→青渐变）。 */
const ArtLive = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <rect x="5.5" y="10" width="25" height="17" rx="4" fill={`url(#${uid}a)`} fillOpacity="0.9" />
      <path d="M15.5 16.4 22 18.5l-6.5 2.1v-4.2Z" fill="#FFFFFF" />
      <defs>
        <linearGradient id={`${uid}a`} x1="5.5" y1="10" x2="30.5" y2="27" gradientUnits="userSpaceOnUse">
          <stop stopColor="#45E7A4" />
          <stop offset="1" stopColor="#05909D" />
        </linearGradient>
      </defs>
    </svg>
  )
}

/** IP 口播：麦克风（粉→紫渐变）。 */
const ArtMic = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <rect x="14" y="5.5" width="8" height="16" rx="4" fill={`url(#${uid}a)`} />
      <path d="M9.5 19a8.5 8.5 0 0 0 17 0" stroke="#D946A8" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M18 27.5v3.5M13.5 31h9" stroke="#B14BD8" strokeWidth="2.6" strokeLinecap="round" />
      <defs>
        <linearGradient id={`${uid}a`} x1="18" y1="5.5" x2="18" y2="21.5" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FF8FC7" />
          <stop offset="1" stopColor="#B14BD8" />
        </linearGradient>
      </defs>
    </svg>
  )
}

/** 知识讲解：书本（蓝→青渐变）。 */
const ArtBook = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <path d="M6 8.5h8.5a4 4 0 0 1 4 4v17a3.2 3.2 0 0 0-3.2-3.2H6V8.5Z" fill={`url(#${uid}a)`} fillOpacity="0.9" />
      <path d="M30 8.5h-8.5a4 4 0 0 0-4 4v17a3.2 3.2 0 0 1 3.2-3.2H30V8.5Z" fill={`url(#${uid}b)`} fillOpacity="0.9" />
      <defs>
        <linearGradient id={`${uid}a`} x1="6" y1="8.5" x2="18.5" y2="29.5" gradientUnits="userSpaceOnUse">
          <stop stopColor="#69B9FF" />
          <stop offset="1" stopColor="#324DE2" />
        </linearGradient>
        <linearGradient id={`${uid}b`} x1="30" y1="8.5" x2="17.5" y2="29.5" gradientUnits="userSpaceOnUse">
          <stop stopColor="#54ECE7" />
          <stop offset="1" stopColor="#4B8CF7" />
        </linearGradient>
      </defs>
    </svg>
  )
}

/** 情景短剧：胶片（橙→红渐变）。 */
const ArtFilm = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <rect x="4.5" y="9" width="27" height="18" rx="3.4" fill={`url(#${uid}a)`} fillOpacity="0.9" />
      <path d="M11 9v18M25 9v18" stroke="#FFFFFF" strokeOpacity="0.85" strokeWidth="2.2" />
      <path d="M4.5 15.5h27M4.5 20.5h27" stroke="#FFFFFF" strokeOpacity="0.6" strokeWidth="1.6" />
      <defs>
        <linearGradient id={`${uid}a`} x1="4.5" y1="9" x2="31.5" y2="27" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FFC24A" />
          <stop offset="1" stopColor="#F0503C" />
        </linearGradient>
      </defs>
    </svg>
  )
}

/** 访谈视频：双对话气泡（紫→粉渐变）。 */
const ArtChat = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <path d="M7.5 9.5h12a3.6 3.6 0 0 1 3.6 3.6v6.4a3.6 3.6 0 0 1-3.6 3.6H12l-4.5 3.6V23a3.6 3.6 0 0 1-3.6-3.6v-6.4A3.6 3.6 0 0 1 7.5 9.5Z" fill={`url(#${uid}a)`} fillOpacity="0.92" />
      <path d="M25 13.5h3.2a3.6 3.6 0 0 1 3.6 3.6v5.2a3.6 3.6 0 0 1-3.6 3.6h-.6v2.8l-3.6-2.8h-1.4" fill={`url(#${uid}b)`} fillOpacity="0.75" />
      <defs>
        <linearGradient id={`${uid}a`} x1="7.5" y1="9.5" x2="23.1" y2="23.1" gradientUnits="userSpaceOnUse">
          <stop stopColor="#A797FC" />
          <stop offset="1" stopColor="#4561EE" />
        </linearGradient>
        <linearGradient id={`${uid}b`} x1="25" y1="13.5" x2="33" y2="24" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FF8FC7" />
          <stop offset="1" stopColor="#A23AE7" />
        </linearGradient>
      </defs>
    </svg>
  )
}

export type StudioCard = { name: string; desc: string; svg: ReactNode; moduleId: string }
export const STUDIO_CARDS: StudioCard[] = [
  { name: '爆款复刻', desc: '上传对标视频，AI 拆脚本、分镜与钩子，换品换人换文案重生成', svg: <ArtFlame />, moduleId: 'replication' },
  { name: '达人带货', desc: '达人形象 + 商品图，按卖点直接生成种草带货视频', svg: <ArtBag />, moduleId: 'influencer-selling' },
  { name: '产品评测', desc: '开箱、对比、试用与参数解读的真实体验向测评', svg: <ArtSearch />, moduleId: 'product-review' },
  { name: '直播切片', desc: '直播回放自动切金句高光，加字幕标题二次创作', svg: <ArtLive />, moduleId: 'live-clip' },
  { name: 'IP 口播', desc: '固定形象 + 文案生成单人主讲，人设统一、不强制挂品', svg: <ArtMic />, moduleId: 'ip-talk' },
  { name: '知识讲解', desc: '文档知识点转图解讲解、配音与字幕的教程科普', svg: <ArtBook />, moduleId: 'knowledge-tutorial' },
  { name: '情景短剧', desc: '从梗概到分镜的剧情带货与品牌短剧', svg: <ArtFilm />, moduleId: 'drama-short' },
  { name: '访谈视频', desc: '双人对谈与圆桌采访，提纲或录音直接转视频', svg: <ArtChat />, moduleId: 'interview-video' },
]

/* 模块 -> 模板目录条目 id 集（2026-11-07 八模块↔120 条目录映射调研落定，家族
 * 依据见 docs/70-PLANS；同族跨模块允许重叠——主播系同时服务带货与口播）。
 * 点击时按 id 从 VIDEO_CATALOG 取全条目（含封面/skill）传给控制台。 */
export const MODULE_TEMPLATE_IDS: Record<string, readonly string[]> = {
  // 达人带货：主播系 + 服装博主/试穿系 + 安利/种草系 + 主理人系
  'influencer-selling': [
    'hl-320-adaptive-scene-host', 'hl-320-car-host', 'hl-320-host-product-showcase', 'hl-320-fashion-store-presenter',
    'hl-320-female-fashion-blogger', 'hl-320-male-fashion-blogger', 'hl-320-male-fashion-first-frame',
    'hl-320-fashion-beat-change', 'hl-320-garment-product-only', 'skill-test-21-nvzhuang-jiefang-shichuan',
    'skill-test-19-nvzhuang-dian-shangshen', 'skill-test-18-nvzhuang-bozhu-chuanda', 'skill-test-20-nanzhuang-xingnan-anli',
    'skill-test-22-chaoliu-nanzhuang-duijing', 'skill-test-31-quanneng-zhongcao-nvzhubo', 'skill-test-14-zhenren-koubei-anli',
    'skill-test-16-jietou-luren-anli', 'skill-test-39-chenei-suishoupai-tongqin-anli', 'skill-test-32-quanpinlei-wanneng-daihuo',
    'hl-320-brand-craftsman', 'hl-320-export-factory-owner', 'hl-320-warehouse-owner', 'hl-320-struggling-creator',
    'hl-320-craftsman-live-clip', 'skill-test-23-pinpai-zhuliren-jiangxin', 'skill-test-09-maican-zhuliren-shuaimai',
  ],
  // 产品评测：开箱/对比实测/横评/痛点/用前用后/证言/探店
  'product-review': [
    'hl-320-unboxing-review', 'skill-test-10-zhenshi-kaixiang-ceping', 'hl-320-comparison-test',
    'skill-test-11-yinghe-hengping-shice', 'hl-320-pain-unbox-review', 'hl-320-pain-first-five-shot',
    'skill-test-35-tongdian-chaixiang-bidan-sanlian', 'skill-test-34-tongdian-baoji-yizhao',
    'skill-test-12-yongqian-yonghou-fanzhuan', 'hl-320-before-after', 'hl-320-testimonial',
    'hl-320-store-reviewer', 'skill-test-03-tandian-daka-zhongcao',
  ],
  // 直播切片：原生/主理人/高光逼单
  'live-clip': [
    'hl-320-live-clip', 'hl-320-craftsman-live-clip', 'skill-test-42-zhibo-qiepian-gaoguang-bidan',
  ],
  // IP 口播：口播系 + 一镜到底 + 主播系（与带货主播系有意重叠）
  'ip-talk': [
    'skill-test-38-jimeng-zixuan-changjing-koubo', 'skill-test-40-jianshenfang-8miao-baofa-koubo',
    'hl-320-gym-one-shot', 'hl-320-warehouse-one-take', 'hl-320-adaptive-scene-host',
    'hl-320-host-product-showcase', 'hl-320-car-host', 'hl-320-fashion-store-presenter',
  ],
  // 知识讲解：沉浸式教程 ×2 + HL-402 图解全家桶（图解=该模块的讲解载体）
  'knowledge-tutorial': [
    'hl-320-tutorial-howto', 'skill-test-17-chenjin-shoubashou-jiaocheng',
    'hl-402-attribute-guide', 'hl-402-benefits-infographic', 'hl-402-brand-closing-banner',
    'hl-402-components-structure', 'hl-402-feature-matrix', 'hl-402-how-to-use',
    'hl-402-lifestyle-scene', 'hl-402-materials-story', 'hl-402-multi-angle-showcase',
    'hl-402-packaging-detail', 'hl-402-routine-context', 'hl-402-white-background-main',
    'hl-402-wide-hero-banner',
  ],
  // 情景短剧：剧情/宫斗/爽剧/微剧场/冲突/抢购/货架
  'drama-short': [
    'hl-320-dramatic-short', 'hl-320-palace-drama', 'skill-test-01-gongdou-daihuo-duanju',
    'skill-test-04-zhongwen-shuangju-daihuo', 'skill-test-05-shenghuo-weijuchang',
    'skill-test-06-zhalie-chongtu-lanjie', 'hl-320-extreme-conflict', 'hl-320-crowd-rush',
    'hl-320-supermarket-rush', 'skill-test-07-chaoshi-hongqiang-jianlou',
    'skill-test-08-hongqiang-jiaqiang-bidan', 'skill-test-37-shangchao-shipai-huojia-qiangjing',
    'skill-test-25-lingshou-caopanshou-huojia',
  ],
  // 访谈视频：街访四条 + 评论区对话体（双人圆桌暂无直接模板，先以模板集上线）
  'interview-video': [
    'hl-320-street-interview', 'interview-dialogue-video', 'hl-320-fashion-street-interview',
    'skill-test-21-nvzhuang-jiefang-shichuan', 'hl-320-comment-reply', 'skill-test-15-pinglunqu-kaigang-huidui',
  ],
}

/* 2026-11-08（UI 统一·第二次校准，用户在浏览器实测原生「插件·技能」页后
 * 逐项量取**计算样式**，不再靠猜）：
 *
 *   页面 SECTION   padding 0 48px 48px      ← 左右 48px（此前 24-28 太少）
 *   标题区 HEADER  padding 28px 0 0         ← 上方 28px
 *   H1            20px / 500 / lh 28        ← 此前 17/700（过小过粗）
 *   描述          13px / lh 20 / #61666B    ← 与标题**分行**（不是同行！）
 *   分组标题 H3   14px / 500 / lh 22        ← 分组内标题
 *   卡片图标      49×49 / 圆角 16 / 0.5px 边框 rgba(0,0,0,.12)
 *                 / 内部矢量 SVG 36×36 / 线条色 #61666B（**不用 emoji**）
 *   卡片标题      14px / 500（与图标同一行，图标在左侧）
 *   卡片描述      13px / lh 20 / #61666B
 *
 * 关键结构差异（用户指出）：原生是「图标+文字**横向**排布」的行式卡片，
 * 不是我们之前的「图标在上、文字在下」的竖向大卡。副标题（一句话介绍）
 * 原生只出现在标题下方**独立一行**且仅部分页面有——本次保留但降为普通
 * 描述行，与标题分行。
 * 颜色一律 --dsw-alias-* token（暗色跟随）。 */

/* ⚠️ 不能是 position:absolute + inset:0 —— 实测会锚到**视口**而不是内容区，
 * 标题从 x=48 起被左侧栏遮盖（用户实测「标题溢出屏幕」）。改为普通流式
 * 100%×100% 容器，跟随父级（hubOverlay 内容区）自然定位。 */
const hubRootStyle: CSSProperties = {
  width: '100%',
  height: '100%',
  display: 'flex',
  flexDirection: 'column',
  background: 'var(--dsw-alias-surface-primary, #fff)',
  overflow: 'hidden',
  /* O213：拖拽条改为 position:absolute（不再占布局高度，让分页上移到
   * 与左侧栏折叠按钮同一水平线）——它需要本容器做定位基准。 */
  position: 'relative',
}

/* 原生 .page：gap 32 / padding `0 clamp(24px,4vw,48px) 48px`（**响应式**内距，
 * 不是固定 48）/ overflow auto；.pageHead 自带 padding-top 28。
 * 我们的 header 与内容分属两个容器，故 header 承担 top 28 + 内距，body 承担
 * 剩余内距 + 48px 底部。 */
const hubPageStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  overflowY: 'auto',
  display: 'flex',
  flexDirection: 'column',
  gap: 32,
  /* 2026-11-08（用户实测「标题介绍与第一组挤在一块」）：header 与本容器是
   * 兄弟节点，本容器若无 paddingTop，标题副标与「对标复刻」就贴上了——原生
   * .page 的 gap 32 正好承担这个间距（副标底→组标题顶 = 32）。 */
  padding: '12px clamp(24px, 4vw, 48px) 48px',
  boxSizing: 'border-box',
}

/* ⚠️ 必须带左右内边距！此前只有 paddingTop:28（漏了左右 48），标题直接贴
 * 容器左缘被裁——用户连续两次截图指出「标题溢出」。原生 pageHead 是放在
 * `padding: 0 48px 48px` 的 section 内部的，左右内距由父级提供；我们的
 * header 在 page 容器**之外**，必须自带同样的左右内距。 */
/* 2026-11-08（第四次校准）：原生插件页是**单列垂直列表**（实测 UL:
 * flex column / gap 2px / 每行 65px），不是多列网格。用户质问「布局对吗」
 * ——这里就是没对的地方。列表 maxWidth 与 header 内容盒一致（960）。 */
/* 2026-11-08（美观版分组，用户拍板「不只是对齐要好看」）：8 模块天然两族——
 * 对标复刻 / 流量转化（带货评测短剧切片）/ 人设与知识（口播讲解访谈）。
 * 照原生 .groupHead/.groupTitle（14px/500/22px）加分组标题，与插件页的
 * 「内置插件配置/实验性插件」同一语言。 */
/* ⭐O286（2026-12-04）：模块卡开台的**单一权威实现**——视频创作页与
 * 「灵感与技能」页的灵感货架共用（原实现内联在下方 onClick 里，两处复制
 * 必漂移）。表面差异（关 hub / 关 panel）由调用方自己补。 */
export function dispatchStudioModule(card: StudioCard): void {
  if (card.moduleId === 'replication') {
    /* 爆款复刻：专属 FY1 复刻链（既有通道，0.5.7 已修工作区解析）。 */
    window.dispatchEvent(new CustomEvent('hl:start-replication'))
    return
  }
  /* 0.5.7 模块创作台：把模块元数据 + 按映射取好的模板条目整包
   * 传给 ui-workspace（建新会话）与右栏控制台（模板选择网格）。 */
  const templates = (MODULE_TEMPLATE_IDS[card.moduleId] ?? [])
    .map(id => VIDEO_CATALOG.find(item => item.id === id))
    .filter((item): item is (typeof VIDEO_CATALOG)[number] => item !== undefined)
    .map(item => ({
      id: item.id, name: item.name, tagline: item.tagline,
      cover: item.cover,
      ...(item.coverFallback !== undefined ? { coverFallback: item.coverFallback } : {}),
      skill: item.skill,
    }))
  /* O44 交互重构：模块卡点击=浏览态（右栏换网格，不切会话不关创作中心）；
   * 点右栏模板才开创作会话。双发 open-console 与资产卡同构（O228 竞态说明）。 */
  window.dispatchEvent(new CustomEvent('hl:open-console'))
  window.dispatchEvent(new CustomEvent('hl:open-console'))
  window.dispatchEvent(new CustomEvent('hl:open-module-console', {
    detail: { moduleId: card.moduleId, name: card.name, desc: card.desc, icon: '', templates },
  }))
}

export const STUDIO_GROUPS: ReadonlyArray<{ title: string; modules: readonly string[] }> = [
  /* O175（1130 用户拍板）：「对标复刻」模块入口退场——视频复刻改走 A 傻瓜式
   * 向导 + B 经典控制台，模板工作台 V2 表单（C）停用不删码。恢复=取消注释。
   * { title: '对标复刻', modules: ['replication'] }, */
  { title: '流量转化', modules: ['influencer-selling', 'product-review', 'drama-short', 'live-clip'] },
  { title: '人设与知识', modules: ['ip-talk', 'knowledge-tutorial', 'interview-video'] },
]

const groupTitleStyle: CSSProperties = {
  fontSize: 14,
  fontWeight: 500,
  lineHeight: '22px',
  margin: 0,
  color: 'var(--dsw-alias-label-primary)',
}

/* O211（1203 一级页设计规范 §三.2「灰底圆角区分层次」）：
 * 分组从「裸标题 + 卡片列」改成「一张灰底卡包住标题 + 卡片列」，
 * 与运营面板 `.opsCard` 同一视觉语言。
 * ⛔ 灰底用 rgba(127,127,127,0.07) 叠加，不用 --dsw-alias-bg-l2（≈纯白不可见）。 */
/* ⭐O310（2026-12-07 用户令「直接把灰色的底色去掉，我看一下效果」）：
 * 分组容器**去掉灰底**（透明），只留分组标题与卡片列本身——视觉更轻。
 * 图标块的灰底（studioIconWrapStyle）保留：图标块仍需容器感。 */
const hubGroupCardStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  maxWidth: 960,
  padding: '16px 18px',
  borderRadius: 'var(--dsw-radius-lg, 16px)',
  background: 'transparent',
  boxSizing: 'border-box',
}

const studioGridStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  maxWidth: 960,
}

/* 原生卡片行（实测 PluginManagerPage.module.css）：
 *   .card      margin 0 -8px / radius xl（hover 面超出内容对齐线 8px）
 *   .cardHead  flex row / gap 14 / padding 8px
 *   .cardMain  flex column / gap 4
 *   .cardTitle 14/20/500 单行截断
 *   .cardDesc  13/18 tertiary 单行截断 */
const studioCardStyle: CSSProperties = {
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

const studioIconWrapStyle: CSSProperties = {
  flex: 'none',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 48,
  height: 48,
  borderRadius: 'var(--dsw-radius-lg, 12px)',
  /* O211（1203 一级页设计规范 §三.1「无边框」）：原 0.5px 描边 → 灰底块。
   * 图标块需要一点容器感，用灰底表达层次而不是描边（规范三原则②）。
   * ⛔ 不用 --dsw-alias-bg-l2（浅色主题≈纯白，作灰底不可见，O170 实测）。 */
  border: 'none',
  background: 'rgba(127, 127, 127, 0.07)',
  color: 'var(--dsw-alias-label-secondary, #61666B)',
  boxSizing: 'border-box',
}

const studioTextStyle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
}

const studioNameStyle: CSSProperties = {
  fontSize: 14,
  fontWeight: 500,
  lineHeight: '20px',
  color: 'var(--dsw-alias-label-primary)',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
}

const studioDescStyle: CSSProperties = {
  fontSize: 13,
  lineHeight: '18px',
  color: 'var(--dsw-alias-label-tertiary)',
  display: '-webkit-box',
  WebkitBoxOrient: 'vertical',
  WebkitLineClamp: 1,
  overflow: 'hidden',
}

/* ── O44 创作中心（2026-11-08 用户拍板）：video-studio 页 = 「创作中心」，
 * 内部四个分页（文案/图片/视频/文档）——**纯产出，策略不做 tab**（中美 16 家
 * 对标 0 先例，决策依据 docs/70-PLANS/2026-11-08-创作中心与策略分层调研.md）。
 * 本批启用 视频/图片/文案 三页；文档（PPT）等用户模板到位再启用，不渲染占位。 */
type CreationTabId = 'copy' | 'image' | 'video' | 'docs'
const VIDEO_TEMPLATE_TOTAL = Object.entries(MODULE_TEMPLATE_IDS)
  .filter(([key]) => key !== 'replication')
  .reduce((sum, [, ids]) => sum + ids.length, 0)

/* 2026-11-08 用户拍板：顺序=文案→图片→视频→文档；文档（PPT）tab 本批启用
 * 结构（模板等用户素材，进入后显示优雅空态——非模块空卡，是用户要求的
 * 结构先行）。 */
const CREATION_TABS: ReadonlyArray<{ id: CreationTabId; label: string; count: number; ready: boolean }> = [
  { id: 'copy', label: '文案', count: 8, ready: true },
  { id: 'image', label: '图片', count: 20, ready: true },
  { id: 'video', label: '视频', count: VIDEO_TEMPLATE_TOTAL, ready: true },
  { id: 'docs', label: 'PPT', count: 0, ready: true },
]

/* ── O44 实验室整页（2026-11-08 用户拍板弃 Dock 抽屉）：与插件·技能页完全
 * 同款布局（H1 + 分组标题 + 行式卡片 + 彩色渐变图标）。两区：
 *   生产工具 = 智能剪辑台（hub 页嵌套打开）/ 自动化任务（原生面板，事件桥）；
 *   实验功能 = 数字人/声音克隆/去水印等真实能力到位再加，不放占位空卡。 */
const LabIconEdit = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <rect x="4.5" y="9" width="27" height="18" rx="3.4" fill={`url(#${uid}a)`} fillOpacity="0.9" />
      <path d="m14 14 5 8M19 14l-5 8" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M24.5 11.5v13" stroke="#FFFFFF" strokeOpacity="0.7" strokeWidth="2.2" />
      <defs>
        <linearGradient id={`${uid}a`} x1="4.5" y1="9" x2="31.5" y2="27" gradientUnits="userSpaceOnUse">
          <stop stopColor="#A797FC" />
          <stop offset="1" stopColor="#4561EE" />
        </linearGradient>
      </defs>
    </svg>
  )
}

/* O165（2026-11-29 用户要求「彩色 logo 等 UI 设计的」）：两个独立资产入口图标。
 * 声音 = 麦克风（紫→青）；形象 = 人像轮廓（蓝→紫）。
 * 与创作中心那套彩色渐变图标同族（artSvg + linearGradient），
 * 刻意区别于实验室其他单色线性图标——这两张是「资产」不是「工具」。 */
const LabIconVoice = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <rect x="14" y="5" width="8" height="15" rx="4" stroke={`url(#${uid}a)`} strokeWidth="2.8" />
      <path d="M10.5 16.5a7.5 7.5 0 0 0 15 0" stroke={`url(#${uid}a)`} strokeWidth="2.8" strokeLinecap="round" />
      <path d="M18 24v6M14 30h8" stroke={`url(#${uid}b)`} strokeWidth="2.6" strokeLinecap="round" />
      <defs>
        <linearGradient id={`${uid}a`} x1="11" y1="6" x2="26" y2="24" gradientUnits="userSpaceOnUse">
          <stop stopColor="#7C6BE8" />
          <stop offset="1" stopColor="#324DE2" />
        </linearGradient>
        <linearGradient id={`${uid}b`} x1="14" y1="24" x2="22" y2="30" gradientUnits="userSpaceOnUse">
          <stop stopColor="#54ECE7" />
          <stop offset="1" stopColor="#4B8CF7" />
        </linearGradient>
      </defs>
    </svg>
  )
}

/* O236：`LabIconFace` 已移除 —— 形象定制统一用 LabIconPerson
 * （一个「人物」两种建法，不再区分照片形象/视频人物两个图标）。 */


const LabIconPerson = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <rect x="6" y="10" width="24" height="18" rx="4" stroke={`url(#${uid}a)`} strokeWidth="2.8" />
      <path d="M13 10l2.4-3.4h5.2L23 10" stroke={`url(#${uid}a)`} strokeWidth="2.8" strokeLinejoin="round" />
      <circle cx="18" cy="19" r="4.4" stroke="#41B9A6" strokeWidth="2.6" />
      <defs>
        <linearGradient id={`${uid}a`} x1="8" y1="8" x2="30" y2="30" gradientUnits="userSpaceOnUse">
          <stop stopColor="#54ECE7" />
          <stop offset="0.55" stopColor="#4B8CF7" />
          <stop offset="1" stopColor="#324DE2" />
        </linearGradient>
      </defs>
    </svg>
  )
}

const LabIconAutomation = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <circle cx="18" cy="18" r="6" stroke={`url(#${uid}a)`} strokeWidth="3" />
      <path d="M18 6.5v4M18 25.5v4M6.5 18h4M25.5 18h4M10 10l2.8 2.8M23.2 23.2 26 26M26 10l-2.8 2.8M12.8 23.2 10 26" stroke="#41B9A6" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="18" cy="18" r="2.4" fill="#F0A03C" />
      <defs>
        <linearGradient id={`${uid}a`} x1="12" y1="12" x2="24" y2="24" gradientUnits="userSpaceOnUse">
          <stop stopColor="#54ECE7" />
          <stop offset="1" stopColor="#4B8CF7" />
        </linearGradient>
      </defs>
    </svg>
  )
}

/* 实验室条目两型：hub=嵌套打开另一 hub 页（剪辑台）/ panel=原生面板（自动化）。 */
const LAB_SECTIONS: ReadonlyArray<{
  title: string
  items: ReadonlyArray<{ key: string; name: string; desc: string; svg: ReactNode; target: { kind: 'hub'; page: string } | { kind: 'panel'; panelId: string } | { kind: 'film' } | { kind: 'asset'; moduleId: 'voice-clone' | 'face-clone' | 'character-clone' } }>
}> = [
  {
    title: '生产工具',
    items: [
      /* ⭐O588（1220 用户令）：剪辑台不占中间页，和声音克隆/形象定制一样在右侧边栏打开。 */
      { key: 'film-studio', name: '智能剪辑台', desc: '时间轴剪辑、字幕与多轨合成——影片级的精细剪辑工作台', svg: <LabIconEdit />, target: { kind: 'film' } },
      { key: 'schedules', name: '自动化任务', desc: '定时任务自动执行——到点自动跑内容生产与发布', svg: <LabIconAutomation />, target: { kind: 'panel', panelId: 'schedules' } },
    ],
  },
  {
    /* O165（2026-11-29 用户拍板）：从「形象与声音」一张卡拆成**两张独立卡**。
     * 用户原话：「你把它拆成两个：一个叫'声音克隆'，一个叫'形象定制'。
     * 那他们每一个都是独立右侧边栏的创作面板，面板就不会乱了。」
     *
     * 拆开的理由（用户给的）：两件事本来就独立，挤在一个面板里状态互相干扰、
     * 界面也乱；两个面板各自足够简单。
     *
     * 独立于「生产工具」分组：它们管理的是**自有资产**（我的脸、我的声音），
     * 不是生产流程。 */
    title: '形象与声音',
    items: [
      {
        key: 'voice-clone',
        name: '声音克隆',
        desc: '上传一段录音克隆你的声音，之后输入文案就能用它朗读',
        svg: <LabIconVoice />,
        target: { kind: 'asset', moduleId: 'voice-clone' },
      },
      /* ── ⭐⭐O236（2026-12-03 用户拍板）**合并为 2 个入口** ─────────────
       *
       * 用户原话：「都是属于人物一种是上传有声音的人物参考视频，一种是照片和
       * 录音（可以直接点击录音也可上传声音文件）；所以总计就是 2 个，形象定制
       * 和声音克隆，这样就清晰明了不会乱，用户也不会不清楚咋做。」
       *
       * 改动：原来的三张卡（声音克隆 / 形象定制 / 人物）**去掉「人物」这张**，
       * 把「形象定制」升级为「一个人物的两种创建方式」：
       *   ① 上传一段 2~15s 说话的短视频 → 形象 + 声音一次取到（最省事）
       *   ② 上传照片 + 录音（可直接录或选文件）→ 形象 + 声音自由组合
       * 两者产出的是**同一类资产**（一张脸 + 一个声音），下游用法完全一致，
       * 所以不该让用户面对两个概念。
       *
       * ⛔ 不要再把「人物」单独做回一张卡 —— 用户明确说「2 个就够，不会乱」。
       * ✅ `moduleId` 保持 'face-clone'（面板内部自己提供两种方式），
       *   这样 ConsoleBody / 标题 / 门禁的判定链都不用改。 */
      {
        key: 'face-clone',
        name: '形象定制',
        desc: '创建一个人物：传一段说话视频（形象+声音一次取到），或用照片 + 录音自由组合',
        svg: <LabIconPerson />,
        target: { kind: 'asset', moduleId: 'face-clone' },
      },
    ],
  },
]

/* ── O44 美观统一（用户拍板）：图片/文案/文档与视频页同款交互——彩色
 * 渐变图标分类卡（点分类→新会话+右栏该组模板网格），行距与视频页完全
 * 统一（studioGridStyle + studioCardStyle）。 */
const ArtCopyStrategy = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <circle cx="18" cy="15" r="8" stroke={`url(#${uid}a)`} strokeWidth="2.6" />
      <path d="M18 7v16M10 15h16" stroke={`url(#${uid}a)`} strokeWidth="2" />
      <path d="m13 26 10 6-4.5-6" fill={`url(#${uid}b)`} />
      <defs>
        <linearGradient id={`${uid}a`} x1="10" y1="7" x2="26" y2="23" gradientUnits="userSpaceOnUse">
          <stop stopColor="#69B9FF" />
          <stop offset="1" stopColor="#324DE2" />
        </linearGradient>
        <linearGradient id={`${uid}b`} x1="13" y1="26" x2="23" y2="32" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FF8FC7" />
          <stop offset="1" stopColor="#B14BD8" />
        </linearGradient>
      </defs>
    </svg>
  )
}

const ArtCopyCreative = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <path d="M18 4.5a9.5 9.5 0 0 1 6 16.9c-1.2 1-2 2.2-2 3.6h-8c0-1.4-.8-2.6-2-3.6A9.5 9.5 0 0 1 18 4.5Z" fill={`url(#${uid}a)`} fillOpacity="0.9" />
      <path d="M14.5 28h7M15.5 31h5" stroke="#B14BD8" strokeWidth="2.2" strokeLinecap="round" />
      <path d="m18 9 1.4 3.2 3.4.3-2.6 2.2.8 3.3-3-1.8-3 1.8.8-3.3-2.6-2.2 3.4-.3L18 9Z" fill="#FFF3C4" />
      <defs>
        <linearGradient id={`${uid}a`} x1="8.5" y1="4.5" x2="24" y2="25" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FFC24A" />
          <stop offset="1" stopColor="#F0503C" />
        </linearGradient>
      </defs>
    </svg>
  )
}

const ArtCopyProduct = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <rect x="6" y="7" width="24" height="22" rx="3" fill={`url(#${uid}a)`} fillOpacity="0.9" />
      <path d="M10 13h10M10 18h16M10 23h13" stroke="#FFFFFF" strokeOpacity="0.85" strokeWidth="2" strokeLinecap="round" />
      <defs>
        <linearGradient id={`${uid}a`} x1="6" y1="7" x2="30" y2="29" gradientUnits="userSpaceOnUse">
          <stop stopColor="#45E7A4" />
          <stop offset="1" stopColor="#0E9888" />
        </linearGradient>
      </defs>
    </svg>
  )
}

const ArtImageEdit = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <rect x="4.5" y="8" width="27" height="20" rx="3" stroke={`url(#${uid}a)`} strokeWidth="2.6" />
      <circle cx="13" cy="15" r="2.6" fill="#FFC24A" />
      <path d="m8 24 7-6 5 4 4-3.5 6.5 5.5" stroke="#658EFF" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <defs>
        <linearGradient id={`${uid}a`} x1="4.5" y1="8" x2="31.5" y2="28" gradientUnits="userSpaceOnUse">
          <stop stopColor="#41E1AC" />
          <stop offset="1" stopColor="#658EFF" />
        </linearGradient>
      </defs>
    </svg>
  )
}

const ArtImageInfographic = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <rect x="6" y="6" width="24" height="24" rx="3.4" fill={`url(#${uid}a)`} fillOpacity="0.9" />
      <path d="M11 24v-6M17 24v-10M23 24v-7" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" />
      <defs>
        <linearGradient id={`${uid}a`} x1="6" y1="6" x2="30" y2="30" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FF8FC7" />
          <stop offset="1" stopColor="#A23AE7" />
        </linearGradient>
      </defs>
    </svg>
  )
}

const ArtDocsPpt = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <rect x="4.5" y="8" width="27" height="17" rx="3" stroke={`url(#${uid}a)`} strokeWidth="2.6" />
      <path d="M18 25v4M13 29h10" stroke="#A23AE7" strokeWidth="2.4" strokeLinecap="round" />
      <path d="m14 13 8 3.5-8 3.5v-7Z" fill={`url(#${uid}b)`} />
      <defs>
        <linearGradient id={`${uid}a`} x1="4.5" y1="8" x2="31.5" y2="25" gradientUnits="userSpaceOnUse">
          <stop stopColor="#A797FC" />
          <stop offset="1" stopColor="#E23AA0" />
        </linearGradient>
        <linearGradient id={`${uid}b`} x1="14" y1="13" x2="22" y2="20" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FFC24A" />
          <stop offset="1" stopColor="#F0503C" />
        </linearGradient>
      </defs>
    </svg>
  )
}

/* 分类卡定义（图片/文案/文档）：点分类卡 → hl:start-module（新会话 +
 * 右栏该组模板网格）。文档（PPT）模板等用户素材，进入后显示整理中空态。 */
const COPY_CARDS: ReadonlyArray<{ key: string; name: string; desc: string; svg: ReactNode; ids: readonly string[] }> = [
  { key: 'copy-baseline', name: '策略基底', desc: '品牌事实、语气与客户画像——一切文案的地基', svg: <ArtCopyStrategy />, ids: ['hl-101-brand-dna', 'hl-102-brand-voice', 'hl-103-icp-persona'] },
  { key: 'copy-strategy', name: '创意策略', desc: '用户之声审计、开场钩子引擎、创意简报与创意解码——洞察到协议', svg: <ArtCopyCreative />, ids: ['hl-201-voc-audit', 'hl-202-hook-engine', 'hl-203-creative-brief', 'hl-204-creative-research'] },
  { key: 'copy-product', name: '商品文案', desc: '商品标题、搜索词与卖点短句——直接可上架', svg: <ArtCopyProduct />, ids: ['hl-320-product-seo-support'] },
]

const IMAGE_CARDS: ReadonlyArray<{ key: string; name: string; desc: string; svg: ReactNode; ids: readonly string[] }> = [
  { key: 'image-edit', name: '商品出图与改图', desc: '对标复刻、海报、试穿换装、改字与批量出图', svg: <ArtImageEdit />, ids: ['hl-401-benchmark-replica', 'hl-401-commercial-poster', 'hl-401-custom-batch-edit', 'hl-401-fashion-tryon', 'hl-401-image-text-edit', 'hl-401-original-main-detail', 'hl-401-product-model'] },
  { key: 'image-infographic', name: '商品信息图', desc: '属性指南、卖点图解、场景图与白底主图——13 式信息图', svg: <ArtImageInfographic />, ids: ['hl-402-attribute-guide', 'hl-402-benefits-infographic', 'hl-402-brand-closing-banner', 'hl-402-components-structure', 'hl-402-feature-matrix', 'hl-402-how-to-use', 'hl-402-lifestyle-scene', 'hl-402-materials-story', 'hl-402-multi-angle-showcase', 'hl-402-packaging-detail', 'hl-402-routine-context', 'hl-402-white-background-main', 'hl-402-wide-hero-banner'] },
]

const DOCS_CARDS: ReadonlyArray<{ key: string; name: string; desc: string; svg: ReactNode; ids: readonly string[] }> = [
  { key: 'docs-ppt', name: '演示文稿 PPT', desc: '营销提案与路演 PPT——模板接入中', svg: <ArtDocsPpt />, ids: [] },
]

/* O44 交互重构（2026-11-08 用户拍板）：点分类卡 → **不切会话**，右栏换该
 * 分类模板网格（浏览态）；真正点右栏模板 → hl:start-module 开创作会话
 * （直达模板工作台）+ 关创作中心。浏览态不写 hl-console-mode（不标记
 * 会话），sessionStorage 不落盘（切走即失，会话语义纯净）。 */
const browseCreationCategory = (tab: 'image' | 'copy' | 'docs', card: { key: string; name: string; desc: string; svg: ReactNode; ids: readonly string[] }): void => {
  const names: Record<'image' | 'copy' | 'docs', string> = {
    image: '图片创作', copy: '文案创作', docs: 'PPT 创作模板',
  }
  const templates = card.ids
    .map(id => VIDEO_CATALOG.find(item => item.id === id))
    .filter((item): item is (typeof VIDEO_CATALOG)[number] => item !== undefined)
    .map(item => ({
      id: item.id, name: item.name, tagline: item.tagline,
      cover: item.cover,
      ...(item.coverFallback !== undefined ? { coverFallback: item.coverFallback } : {}),
      skill: item.skill,
    }))
  /* 浏览态落盘（分类卡点击时 ConsoleBody 可能未挂载——open-module-console
   * 事件无监听者会丢模块态；此处直接写 storage，挂载恢复凭 browse flag
   * + module-console 双凭据恢复）。hl-console-mode 不写（浏览态不标记会话）。 */
  try {
    sessionStorage.setItem('hl-module-console', JSON.stringify({
      moduleId: card.key, name: names[tab], desc: card.desc, icon: '', templates,
    }))
    sessionStorage.setItem('hl-module-console-browse', '1')
  } catch { /* 非致命 */ }
  window.dispatchEvent(new CustomEvent('hl:open-console'))
  window.dispatchEvent(new CustomEvent('hl:open-module-console', {
    detail: { moduleId: card.key, name: names[tab], desc: card.desc, icon: '', templates },
  }))
}

const creationTabsStyle: CSSProperties = {
  display: 'flex',
  gap: 28,
  borderBottom: '1px solid var(--dsw-alias-border-l2)',
  /* O44（2026-11-09 用户拍板）：页签行冻结——创作中心内容滚动时吸顶。 */
  position: 'sticky',
  top: 0,
  zIndex: 2,
  background: 'var(--dsh-opaque-base, var(--dsw-alias-bg-base, #fff))',
}

/* O44：'automation'（死值）与 'skill-hub'（ConversationRoot 在到达本组件前
 * 就分流到 HeightLabSkillHub，永远渲染不到）两个键删除；video-studio 页即
 * 「创作中心」四分页容器；library 一级名 2026-11-09 用户拍板改「资产空间」。 */
/* O165：把两个资产面板注册到全局，供右栏 ConsoleBody 按 moduleId 取用
 * （'voice-clone' / 'face-clone'）。为什么不直接放 ui-sidebar-right：
 * 面板依赖本包已有的 fetch 约定与 token 变量，放这里加载即注册，
 * 少一层跨包依赖与激活顺序风险。 */
try {
  ;(globalThis as {
    __hlAssetPanels?: Record<string, () => JSX.Element>
  }).__hlAssetPanels = {
    'voice-clone': VoiceClonePanel,
    /* ⭐⭐O236（2026-12-03 用户拍板）「形象定制」由 CharacterClonePanel 承担 ——
     * 一个面板内提供**两种建法**（上传视频 / 照片+录音），产出的都是
     * 「一张脸 + 一个声音」。
     *
     * ⛔ `face-clone` 不再指向旧的 FaceClonePanel（那个只有单张照片、没有声音，
     *   正是用户说的「不清晰、不知道咋做」的来源）。
     * ⛔ `character-clone` 保留同一个组件（老入口/老快照仍指向它，不能断）。
     * ⇒ 两个 moduleId 指向同一组件 = 一个面板、两个历史入口，语义统一。 */
    'face-clone': CharacterClonePanel,
    'character-clone': CharacterClonePanel,
  }
} catch { /* 非致命：右栏会显示「面板正在加载」占位 */ }

/* 仅在有明确说明价值时给一行副标题（原生页多数没有；用户已指出「一句话
 * 介绍多余」——此处从六页全给缩减为两页，且与标题分行小字）。 */
/* O169（2026-11-29 用户拍板）：一级页大标题全部去掉，以下标题/副标题文案
 * 注释保史（侧栏高亮已表明当前位置，大标题是重复信息）：
 *   标题：film-studio='智能剪辑台' inspiration='创意灵感' lab='更多能力'
 *         library='资产空间' ops='运营面板' video-studio='场景创作'
 *   副标：lab='更多生产与实验能力——持续扩充中'
 *         video-studio='文案、图片、视频——选类型，挑模板，一次做齐'
 */
const sectionTitleStyle: CSSProperties = {
  fontSize: 14,
  fontWeight: 500,
  lineHeight: '22px',
  color: 'var(--dsw-alias-label-primary)',
  margin: '0 0 8px',
}

/* 创意灵感页：模板网格（横向行式，与上面统一） */
const gridStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
  gap: '16px 16px',
  maxWidth: 960,
}

const cardStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  minWidth: 0,
  padding: 0,
  border: 'none',
  borderRadius: 12,
  background: 'transparent',
  textAlign: 'left',
  cursor: 'pointer',
}

const thumbStyle: CSSProperties = {
  display: 'block',
  width: '100%',
  aspectRatio: '16 / 10',
  borderRadius: 12,
  objectFit: 'cover',
}

const cardTitleStyle: CSSProperties = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontSize: 14,
  fontWeight: 500,
  lineHeight: '22px',
  color: 'var(--dsw-alias-label-primary)',
}

const cardDescStyle: CSSProperties = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontSize: 13,
  lineHeight: '20px',
  color: 'var(--dsw-alias-label-secondary)',
}

/** Render the page in the main content area (replaces chat view). */
/* ── 聊天启动创作执行器（2026-11-17 O49 万能操控）────────────────────
 * MCP heightlab_start_module(action=start) → app-command start_module →
 * hl:ops-start-module → 这里组装 templates（MODULE_TEMPLATE_IDS×VIDEO_CATALOG，
 * 与分类卡点击同一份目录）→ 派生原生 hl:start-module（ui-workspace 消费）。
 *
 * 1117 用户实测抓 bug：module 传了页面级 id（video-studio）而非模块 id，
 * MODULE_TEMPLATE_IDS 查空 → 右侧控制台模板网格全空（「模板集整理中」）
 * + 中间标题降级显示原始 id。现在：STUDIO_CARDS 权威注册表做 id/中文名
 * 双向匹配；查不到拒绝执行（不再静默开出空控制台）；爆款复刻走原生
 * hl:start-replication（与分类卡同链路）。 */
if (typeof window !== 'undefined') {
  window.addEventListener('hl:ops-start-module', ((e: Event) => {
    const params = (e as CustomEvent<Record<string, unknown>>).detail ?? {}
    const raw = String(params.module ?? '').trim()
    if (raw === '') return
    const card = STUDIO_CARDS.find(c =>
      c.moduleId === raw || c.name === raw || c.name.includes(raw) || c.moduleId.includes(raw.toLowerCase()))
    if (card === undefined) {
      console.warn(`[ops] 未知创作模块「${raw}」（可用：${STUDIO_CARDS.map(c => `${c.name}(${c.moduleId})`).join(' / ')}）`)
      return
    }
    /* 爆款复刻：原生走复刻链路（与分类卡点击一致），不经模块网格 */
    if (card.moduleId === 'replication') {
      window.dispatchEvent(new CustomEvent('hl:start-replication'))
      return
    }
    const templateName = String(params.template_name ?? '').trim()
    const templates = (MODULE_TEMPLATE_IDS[card.moduleId] ?? [])
      .map(id => VIDEO_CATALOG.find(item => item.id === id))
      .filter((item): item is (typeof VIDEO_CATALOG)[number] => item !== undefined)
      .map(item => ({ id: item.id, name: item.name, tagline: item.tagline ?? '', cover: item.cover ?? '', skill: item.skill }))
    if (templates.length === 0) {
      console.warn(`[ops] 模块「${card.name}」模板目录为空，拒绝开出空控制台`)
      return
    }
    const target = templateName === '' ? undefined : templates.find(t => t.name.includes(templateName) || t.id.includes(templateName))
    window.dispatchEvent(new CustomEvent('hl:start-module', {
      detail: {
        moduleId: card.moduleId,
        name: card.name,
        desc: card.desc,
        templates,
        ...(target !== undefined ? { template: { id: target.id, name: target.name, skill: target.skill } } : {}),
      },
    }))
  }) as EventListener)
}

/* 共享空间主区壳：挂载点 + 生命周期广播（插件接管渲染，与侧栏版同协议）。 */
function SharedSpaceShell() {
  const ref = { current: null as HTMLDivElement | null }
  const setRef = (el: HTMLDivElement | null): void => {
    if (ref.current === el) return
    /* 插件接管渲染可能在 ref 回调里抛错——React 会把它当渲染错误整树崩
     * （2026-11-22 实测白屏根因）。壳只传播挂载点，业务异常不该炸 hub。 */
    if (ref.current !== null) {
      try { window.dispatchEvent(new CustomEvent('hl:spaces-page-unmount', { detail: { container: ref.current } })) } catch { /* 插件清理异常忽略 */ }
    }
    ref.current = el
    if (el !== null) {
      try { window.dispatchEvent(new CustomEvent('hl:spaces-page-mount', { detail: { container: el } })) } catch { /* 插件初始化异常忽略 */ }
    }
  }
  return (
    <div
      ref={setRef}
      data-hl-spaces-page='1'
      style={{ flex: 1, minHeight: 0, overflowY: 'auto', position: 'relative' }}
    />
  )
}

export function HeightLabHubPage({ page, onClose }: { page: HubPage; onClose: () => void }) {
  const [preview, setPreview] = useState<{ item: Recommendation; category: TemplateCategory } | null>(null)
  const [cards, setCards] = useState<Record<TemplateCategory, Recommendation[]>>(TEMPLATE_CARDS)

  // HeightLab：模板热更新——进入页面时拉取服务器目录，失败回退包内默认。
  useEffect(() => {
    let cancelled = false
    void loadTemplateCatalog().then((catalog) => {
      if (!cancelled && catalog !== null) setCards(catalog)
    })
    return () => { cancelled = true }
  }, [])
  const [creationTab, setCreationTab] = useState<CreationTabId>('copy')
  const sameOf = (item: Recommendation, category: TemplateCategory): void => {
    // 做同款：关闭预览回聊天，切换对应专家，并把模板名以胶囊形式插入
    // 输入框文字区（Manus 式）；不发送，用户可继续输入。
    setPreview(null)
    window.dispatchEvent(new CustomEvent('hl:close-hub'))
    window.dispatchEvent(new CustomEvent('hl:use-template', {
      detail: {
        agentPreset: item.agent ?? (category === '图片'
          ? 'image-generator'
          : category === '视频' ? 'video-producer' : 'content-creator'),
        title: item.title,
      },
    }))
  }


  return (
    <div style={hubRootStyle}>
      {/* 2026-10-20 用户要求：一级菜单「剪辑台」以 OpenFilm 原生布局为准——
          它的顶栏就是整个工作区的顶栏，我们不再叠一条自己的标题栏。
          关闭入口挪进 Studio 右上角的浮层里（HeightLabFilmStudio native）。
          其他 hub 页（灵感/资产）保持原样。 */}
      {/* 2026-11-08 用户要求（UI 统一）：删除右上角关闭钮——原生一级页
          （插件·技能 / 自动化 / 设置）都没有，自建页带一个是割裂感来源。
          关闭走侧栏切换或 Esc 即可（原生行为）。 */}
      {/* O169（2026-11-29 用户拍板）：一级页大标题全部去掉——
       * 「已经进入这个页面，就不需要标题了……包括'运营面板''资产空间''共享协作'
       *  '专家与技能''更多能力'等都要全部去掉」。侧栏高亮已表明当前位置，
       *  大标题是重复信息。
       *
       * 保留一条 **28px 透明拖拽条**：Tauri 窗口拖拽依赖 data-tauri-drag-region
       * 元素，tab 行（素材/形象与声音/知识库、运营面板）自带拖拽区，但
       * 「更多能力」「创意灵感」等无 tab 页去掉 header 后整个顶部就没有
       * 拖拽落点了——视觉不可见，不违背「去掉标题」。
       *
       * O213（2026-12-03 用户令「所有页面的分页都上移，与左侧边栏折叠按钮在
       * 一个水平线，就能够为页面留出更多高度空间」）：
       *   折叠按钮实测 centerY=22px；分页首 tab 原来是 centerY=57px（差 35px）。
       *   ⛔ 不能简单把拖拽条高度改成 0（那样就没拖拽落点了），也不能只减
       *   padding（28px 拖拽条还占着）。
       *   正解：拖拽条改 **绝对定位**（height 28 保持可拖，但**不占布局高度**），
       *   分页行再吃掉自己的 padding-top → tab 上移到与折叠按钮同一水平线。
       *   `position: relative` 的祖先是 hubRootStyle（flex column），拖拽条绝对定位
       *   会覆盖在内容上方 28px 区域——那里正好是各页 tabs 行/首个标题的留白，
       *   视觉上不可见（透明），点击落到 tabs 时由 tabs 自己的 data-tauri-drag-region
       *   与按钮原生行为接管。 */}
      {page === 'film-studio' ? null : (
        <div
          data-tauri-drag-region="deep"
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: 28,
            zIndex: 1,
            /* ── ⭐⭐⭐O237（2026-12-03 用户实测）「我点击各个分页，有的时候
             * 没有任何反应」——**我在 O213 引入的回归**。
             *
             * ## 我原来的错误假设（就写在这行注释里，现在推翻了）
             * 「⛔ 不加 pointer-events:none —— 那会让拖拽条失去拖拽能力。
             *   拖拽条本身在 Tauri 里只在空白处生效，有按钮/输入框的地方
             *   子元素会先拿到事件（原生行为）。」
             *
             * **这是错的。** `data-tauri-drag-region` 只影响**拖动**行为的
             * 判定，**不影响 Web 的点击命中**。一个
             * `position:absolute; z-index:1` 的透明 DIV 在命中测试里就是
             * 最上层元素，会吞掉下面所有点击。
             *
             * ## 实测证据（`elementsFromPoint` 逐层打印）
             *   分页按钮 BUTTON.libraryTab  rect = {x:421, y:12, w:103, h:34}
             *   遮挡层 DIV[drag=deep]        rect = {x:292, y:8,  w:980, h:28}
             *   ⇒ 按钮的 **y=12~36 上半部分被完全盖住**，只有 y=36~46
             *     那一小条能点中 —— 这正是「有时候有反应、有时候没有」。
             *
             * ## 修法
             * 拖拽条 `pointer-events: none`：点击穿透到下面的真实控件。
             * 拖拽能力不受影响 —— 因为**分页行自己就带
             * `data-tauri-drag-region="deep"`**（见 HeightLabLibraryPage 的
             * `libraryTabs`），窗口顶部整片区域仍是有效拖动把手。
             * 对「更多能力」「创意灵感」这类无 tabs 的页：它们的内容根
             * 也可以拖（EmptyHero 的 root 就带 drag region）。
             *
             * ⛔ 不要改回 `pointer-events: auto` —— 那会再次吞掉分页点击。
             * ⛔ 也不要删掉这个 DIV —— 它给无 tabs 页保留拖拽落点。
             * 🔑 教训：**透明 ≠ 可点击穿透**。绝对定位覆盖层必须显式
             *   `pointer-events:none`，否则它就是一块吞事件的玻璃板。 */
            pointerEvents: 'none',
          }}
        />
      )}
      {page === 'video-studio' ? (
        <div style={hubPageStyle}>
          {/* O44 创作中心分页栏（原生下划线 tab，同素材/知识库同款）。 */}
          <div style={creationTabsStyle} role="tablist" aria-label="场景类型">
            {CREATION_TABS.filter(tab => tab.ready).map(tab => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={creationTab === tab.id}
                className={creationTab === tab.id ? `${css.libraryTab} ${css.libraryTabActive}` : css.libraryTab}
                onClick={() => { setCreationTab(tab.id) }}
              >
                {tab.label}（{tab.count}）
              </button>
            ))}
          </div>
          {creationTab === 'image' ? (
            /* O44 美观统一（用户拍板）：图片/文案页与视频页同款彩色分类卡
             * （行式 + 渐变图标），点分类 → 新会话 + 右栏该组模板网格。 */
            <>
              {IMAGE_CARDS.map(card => (
                <button
                  key={card.key}
                  type="button"
                  className={css.studioCard}
                  style={studioCardStyle}
                  onClick={() => browseCreationCategory('image', card)}
                >
                  <span style={studioIconWrapStyle} aria-hidden="true">{card.svg}</span>
                  <span style={studioTextStyle}>
                    <span style={studioNameStyle}>{card.name}</span>
                    <span style={studioDescStyle}>{card.desc}</span>
                  </span>
                </button>
              ))}
            </>
          ) : creationTab === 'copy' ? (
            <>
              {COPY_CARDS.map(card => (
                <button
                  key={card.key}
                  type="button"
                  className={css.studioCard}
                  style={studioCardStyle}
                  onClick={() => browseCreationCategory('copy', card)}
                >
                  <span style={studioIconWrapStyle} aria-hidden="true">{card.svg}</span>
                  <span style={studioTextStyle}>
                    <span style={studioNameStyle}>{card.name}</span>
                    <span style={studioDescStyle}>{card.desc}</span>
                  </span>
                </button>
              ))}
            </>
          ) : creationTab === 'docs' ? (
            <>
              {DOCS_CARDS.map(card => (
                <button
                  key={card.key}
                  type="button"
                  className={css.studioCard}
                  style={studioCardStyle}
                  onClick={() => browseCreationCategory('docs', card)}
                >
                  <span style={studioIconWrapStyle} aria-hidden="true">{card.svg}</span>
                  <span style={studioTextStyle}>
                    <span style={studioNameStyle}>{card.name}</span>
                    <span style={studioDescStyle}>{card.desc}</span>
                  </span>
                </button>
              ))}
            </>
          ) : creationTab === 'video' ? (
            <>
              {STUDIO_GROUPS.map(group => (
                <section key={group.title} style={hubGroupCardStyle}>
                  <h3 style={groupTitleStyle}>{group.title}</h3>
                  <div style={studioGridStyle}>
                    {STUDIO_CARDS.filter(card => group.modules.includes(card.moduleId)).map(card => (
                      <button
                        key={card.name}
                        type="button"
                        className={css.studioCard}
                        style={studioCardStyle}
                        onClick={() => {
                          /* O286：开台逻辑收敛到 dispatchStudioModule（与灵感货架共用）；
                           * 本页特有的收尾=复刻卡关掉 hub 覆盖层。 */
                          dispatchStudioModule(card)
                          if (card.moduleId === 'replication') {
                            window.dispatchEvent(new CustomEvent('hl:close-hub'))
                          }
                        }}
                      >
                        <span style={studioIconWrapStyle} aria-hidden="true">{card.svg}</span>
                        <span style={studioTextStyle}>
                          <span style={studioNameStyle}>{card.name}</span>
                          <span style={studioDescStyle}>{card.desc}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              ))}
            </>
          ) : null}
        </div>
      ) : page === 'inspiration' ? (
        <div style={hubPageStyle}>
          {/* HeightLab：术语分类暂不更新，创意灵感页先隐藏（数据保留）。 */}
          {TEMPLATE_ORDER.filter(category => category !== '术语').map(category => (
            <section key={category}>
              <div style={sectionTitleStyle}>{category}</div>
              <div style={gridStyle}>
                {cards[category].map(item => (
                  <button key={item.title} type="button" style={cardStyle} onClick={() => setPreview({ item, category })}>
                    <img style={thumbStyle} src={templateThumb(item)} alt="" draggable={false} />
                    <span style={cardTitleStyle}>{item.title}</span>
                    <span style={cardDescStyle}>{item.desc}</span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : page === 'lab' ? (
        <div style={hubPageStyle}>
          {LAB_SECTIONS.map(section => (
            <section key={section.title} style={hubGroupCardStyle}>
              <h3 style={groupTitleStyle}>{section.title}</h3>
              <div style={studioGridStyle}>
                {section.items.map(item => (
                  <button
                    key={item.key}
                    type="button"
                    className={css.studioCard}
                    style={studioCardStyle}
                    onClick={() => {
                      if (item.target.kind === 'asset') {
                        /* O165（2026-11-29 用户拍板）：
                         * 「点击'声音克隆'或'形象克隆'之后，它不用和主页的模板一样，
                         *  中间变成聊天框，中间更多能力面板以及左侧边栏都不用变，
                         *  只弹右侧面板就行。因为它不是从模板里面进的，这不属于模板。」
                         *
                         * ⇒ **不发 hl:close-hub**（那正是让中间变回聊天框的原因），
                         *   也不建新会话、不切 mode。只做两件事：
                         *   ①落 storage 双凭据（右栏打开是异步的，事件可能丢）
                         *   ②发事件打开右栏
                         *
                         * 与模板链路的本质区别：模板会进会话（中间变聊天），
                         * 资产面板只是右栏工具，中间页原地不动。 */
                        try {
                          sessionStorage.setItem('hl-module-console', JSON.stringify({
                            moduleId: item.target.moduleId,
                            name: item.name,
                            desc: item.desc,
                            icon: '',
                            templates: [],
                          }))
                          sessionStorage.setItem('hl-module-console-browse', '1')
                          // 清掉模板工作台凭据，否则恢复时优先走模板面板。
                          sessionStorage.removeItem('hl-template-console')
                        } catch { /* 非致命 */ }
                        /* ⭐⭐O228（2026-12-03 用户实测）**必须先开右栏，再派发模块态**。
                         *
                         * 用户原话：「在'更多能力'里面，我点'声音克隆'或'形象克隆'，
                         * 它对应的是'爆款复刻'的工作台名字。那个名字不对，应该是
                         * 一一对应的名字才对，对不对？」
                         *
                         * ## 根因（事件竞态，与 O175az 同族）
                         * 这条分支原来**只**派发 `hl:open-module-console`：
                         *   ① 右栏 tab 是异步打开的 → 派发时没有监听者 → **事件丢失**
                         *   ② ConsoleBody 随后挂载 → 本应读 sessionStorage 恢复
                         *   ③ 但同一 tick 里 `hl:open-console` 先到，其 `onClear`
                         *      会 `sessionStorage.removeItem('hl-module-console')`
                         *      → 刚写的模块态被**清掉**
                         *   ④ `moduleConsole === null` → 渲染优先级落到**向导分支**
                         *   ⑤ `agentId` 默认 `'replication'` → **显示「爆款视频复刻」**
                         *
                         * ## 修法
                         * 与分类卡完全同构：**先 `hl:open-console`**（确保右栏打开、
                         * 监听器就绪）**再 `hl:open-module-console`**（带 moduleId+name）。
                         * ⛔ 顺序不能反 —— 反了就是本例的 bug。
                         * ⛔ 也不能省掉第一条 —— 事件在无监听者时会静默丢失。
                         *
                         * ⚠️ 我第一版把这段误加到了**上面分类卡**分支（`card.moduleId`），
                         *    而资产卡用的是 `item.target.moduleId`，两个分支不是同一个。
                         *    门禁的「自证找到分支」判据当场抓出来了 —— 已归位。 */
                        window.dispatchEvent(new CustomEvent('hl:open-console'))
                        window.dispatchEvent(new CustomEvent('hl:open-module-console', {
                          detail: {
                            moduleId: item.target.moduleId,
                            name: item.name,
                            desc: item.desc,
                            templates: [],
                          },
                        }))
                        return
                      }
                      if (item.target.kind === 'panel') {
                        /* 原生面板（自动化任务）：事件桥由 SidebarRoot 转发
                         * selectPanel（面板页拿不到 layout 服务），先关本页。 */
                        window.dispatchEvent(new CustomEvent('hl:close-hub'))
                        window.dispatchEvent(new CustomEvent('hl:open-panel', { detail: { panelId: item.target.panelId } }))
                        return
                      }
                      if (item.target.kind === 'film') {
                        /* ⭐O588：与声音克隆/形象定制同形态——中间页不动，只在右侧边栏
                         * 打开智能剪辑台（标签 + 可拖拽宽度 + 可弹出独立窗口）。 */
                        window.dispatchEvent(new CustomEvent('hl:film-open-sidebar'))
                        return
                      }
                      /* hub 页（智能剪辑台）：hub 状态替换 lab→film-studio，
                       * 无竞态（hl:close-hub 链路既有）。 */
                      ;(window as unknown as { __hlPendingHub?: string | null }).__hlPendingHub = item.target.page
                      window.dispatchEvent(new CustomEvent('hl:open-hub', { detail: { page: item.target.page } }))
                    }}
                  >
                    <span style={studioIconWrapStyle} aria-hidden="true">{item.svg}</span>
                    <span style={studioTextStyle}>
                      <span style={studioNameStyle}>{item.name}</span>
                      <span style={studioDescStyle}>{item.desc}</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : page === 'film-studio' ? (
        // 入口 (a)：一级菜单「剪辑台」= 主区满幅 Studio + 右侧开一段全新对话。
        // 这就是 OpenFilm 原生的「左影片、右侧边对话」，只是对话从 0 开始。
        <HeightLabFilmStudio onClose={onClose} opensChat />
      ) : page === 'ops' ? (
        <HeightLabOpsPage />
      ) : page === 'shared-space' ? (
        /* O81 R3（2026-11-22 用户拍板修正）：共享空间=主区独立面板（像运营
           面板），不是侧栏 tab。壳只给挂载容器，业务全在 space-collab 插件
           （hl:spaces-page-mount 协议复用，宽容器下插件自适应限宽布局）。 */
        <SharedSpaceShell />
      ) : page === 'library' ? (
        <HeightLabLibraryPage />
      ) : (
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--dsw-alias-label-tertiary)',
            fontSize: 13,
          }}
        >
          页面建设中…
        </div>
      )}
      {preview !== null && (
        <TemplatePreview
          item={preview.item}
          onClose={() => setPreview(null)}
          onSame={() => sameOf(preview.item, preview.category)}
        />
      )}
    </div>
  )
}
