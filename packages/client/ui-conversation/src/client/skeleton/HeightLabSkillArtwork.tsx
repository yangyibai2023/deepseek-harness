/**
 * 技能卡渐变图标（2026-11-09，用户拍板「技能页 UI 必须和场景创作/资产空间统一」）。
 *
 * 与 HeightLabHubPage 的 ArtFlame/ArtBag 系列 **同一套语言**：固定调色板
 * 线性渐变、36×36 viewBox、useId 生成唯一渐变 id（同卡重复渲染不串色）。
 * 这里按技能类别挑款式，未知技能走默认款。
 */
import { useId } from 'react'
import type { ReactNode } from 'react'

const useArtworkId = (): string => `hl_skill_art_${useId().replaceAll(':', '')}`
const artSvg = { viewBox: '0 0 36 36', fill: 'none', xmlns: 'http://www.w3.org/2000/svg' } as const

/** 视频/导演类：火焰（橙→玫红）。 */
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

/** 文案/策略类：书页（紫→蓝）。 */
const ArtBook = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <path d="M6.5 9h9c1.6 0 2.5.9 2.5 2.4V29c0-2-1.1-3-3-3H6.5V9Z" fill={`url(#${uid}a)`} fillOpacity="0.9" />
      <path d="M29.5 9h-9C18.9 9 18 9.9 18 11.4V29c0-2 1.1-3 3-3h8.5V9Z" fill={`url(#${uid}b)`} fillOpacity="0.9" />
      <defs>
        <linearGradient id={`${uid}a`} x1="12" y1="9" x2="12" y2="29" gradientUnits="userSpaceOnUse">
          <stop stopColor="#A797FC" />
          <stop offset="1" stopColor="#5B6CF0" />
        </linearGradient>
        <linearGradient id={`${uid}b`} x1="24" y1="9" x2="24" y2="29" gradientUnits="userSpaceOnUse">
          <stop stopColor="#69B9FF" />
          <stop offset="1" stopColor="#324DE2" />
        </linearGradient>
      </defs>
    </svg>
  )
}

/** 图片/视觉类：调色板（绿→青）。 */
const ArtPalette = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <path d="M18 5.5c7 0 12.5 5.3 12.5 11.9 0 4.3-3.3 6.5-6.6 6.5h-2.6c-1.8 0-3 1.3-3 3 0 .9.4 1.6.9 2.3.4.6.7 1.2.7 2 0 1.3-1 2.3-2.3 2.3C10.2 33.5 5.5 27.5 5.5 20 5.5 12.3 11 5.5 18 5.5Z" fill={`url(#${uid}a)`} />
      <circle cx="12.5" cy="14" r="2.4" fill="#fff" fillOpacity="0.85" />
      <circle cx="20" cy="10.8" r="2.4" fill="#fff" fillOpacity="0.7" />
      <circle cx="26" cy="15.5" r="2.4" fill="#fff" fillOpacity="0.55" />
      <defs>
        <linearGradient id={`${uid}a`} x1="28" y1="6" x2="9" y2="33" gradientUnits="userSpaceOnUse">
          <stop stopColor="#45E7A4" />
          <stop offset="1" stopColor="#05909D" />
        </linearGradient>
      </defs>
    </svg>
  )
}

/** 研究/分析类：放大镜（蓝→紫）。 */
const ArtSearch = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <circle cx="16" cy="16" r="8.6" stroke={`url(#${uid}a)`} strokeWidth="3.4" />
      <path d="M22.4 22.4 29 29" stroke="#5B6CF0" strokeWidth="3.4" strokeLinecap="round" />
      <defs>
        <linearGradient id={`${uid}a`} x1="24.6" y1="7.4" x2="7.4" y2="24.6" gradientUnits="userSpaceOnUse">
          <stop stopColor="#69B9FF" />
          <stop offset="1" stopColor="#A797FC" />
        </linearGradient>
      </defs>
    </svg>
  )
}

/** 增长/投放类：上升箭头（青→绿）。 */
const ArtGrowth = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <path d="M7 26.5 14 19l5 4.5L29 11" stroke={`url(#${uid}a)`} strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M22.5 11H29v6.5" stroke="#05909D" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
      <defs>
        <linearGradient id={`${uid}a`} x1="29" y1="11" x2="7" y2="26.5" gradientUnits="userSpaceOnUse">
          <stop stopColor="#45E7A4" />
          <stop offset="1" stopColor="#2BA3E8" />
        </linearGradient>
      </defs>
    </svg>
  )
}

/** 默认款：四叶循环（与插件页 Agent 循环同语义）。 */
const ArtLoop = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <path d="M18.05 28.49C12.09 28.49 7.25 23.66 7.25 17.69c5.96 0 10.8 4.84 10.8 10.8Z" fill="#A797FC" />
      <path d="M18.05 6.9C12.09 6.9 7.25 11.73 7.25 17.69c5.96 0 10.8-4.83 10.8-10.79Z" fill={`url(#${uid}a)`} />
      <path d="M18.05 28.49c5.96 0 10.8-4.83 10.8-10.8-5.97 0-10.8 4.84-10.8 10.8Z" fill="#4561EE" />
      <path d="M18.05 6.9c5.96 0 10.8 4.83 10.8 10.79-5.97 0-10.8-4.83-10.8-10.79Z" fill="#658EFF" />
      <defs>
        <linearGradient id={`${uid}a`} x1="16.79" y1="16.17" x2="8.98" y2="8.74" gradientUnits="userSpaceOnUse">
          <stop stopColor="#A23AE7" />
          <stop offset="1" stopColor="#E2E2E2" />
        </linearGradient>
      </defs>
    </svg>
  )
}

/** 音频/口播类：声波（青→蓝）。 */
const ArtWave = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <rect x="6" y="15" width="3.4" height="6" rx="1.7" fill={`url(#${uid}a)`} />
      <rect x="11.5" y="10" width="3.4" height="16" rx="1.7" fill={`url(#${uid}a)`} />
      <rect x="17" y="6" width="3.4" height="24" rx="1.7" fill={`url(#${uid}a)`} />
      <rect x="22.5" y="11" width="3.4" height="14" rx="1.7" fill={`url(#${uid}a)`} />
      <defs><linearGradient id={`${uid}a`} x1="8" y1="6" x2="26" y2="30" gradientUnits="userSpaceOnUse">
        <stop stopColor="#38D9C0" /><stop offset="1" stopColor="#2C7BE5" />
      </linearGradient></defs>
    </svg>
  )
}

/** 发布/分发类：纸飞机（天蓝→靛）。 */
const ArtSend = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <path d="M30.5 6.5 5.5 16.8l8.6 3.2 3.2 9 4.4-6.3 8.8 3.4-1.1-19.6Z" fill={`url(#${uid}a)`} fillOpacity="0.92" />
      <path d="M14.1 20 30.5 6.5l-12 13.5Z" fill="#FFFFFF" fillOpacity="0.55" />
      <defs><linearGradient id={`${uid}a`} x1="28" y1="6" x2="10" y2="30" gradientUnits="userSpaceOnUse">
        <stop stopColor="#63B3FF" /><stop offset="1" stopColor="#3B4FE0" />
      </linearGradient></defs>
    </svg>
  )
}

/** 图文/排版类：网格（珊瑚→橙）。 */
const ArtGrid = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <rect x="5.5" y="5.5" width="11" height="11" rx="3" fill={`url(#${uid}a)`} />
      <rect x="19.5" y="5.5" width="11" height="11" rx="3" fill={`url(#${uid}a)`} fillOpacity="0.55" />
      <rect x="5.5" y="19.5" width="11" height="11" rx="3" fill={`url(#${uid}a)`} fillOpacity="0.55" />
      <rect x="19.5" y="19.5" width="11" height="11" rx="3" fill={`url(#${uid}a)`} />
      <defs><linearGradient id={`${uid}a`} x1="7" y1="6" x2="29" y2="30" gradientUnits="userSpaceOnUse">
        <stop stopColor="#FF9F6B" /><stop offset="1" stopColor="#F0508A" />
      </linearGradient></defs>
    </svg>
  )
}

/** PPT/演示类：幻灯片（靛→紫）。 */
const ArtSlide = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <rect x="5" y="8" width="26" height="17" rx="3.5" fill={`url(#${uid}a)`} fillOpacity="0.9" />
      <rect x="8.5" y="11.5" width="10.5" height="2.6" rx="1.3" fill="#FFFFFF" fillOpacity="0.85" />
      <rect x="8.5" y="16" width="16" height="2.2" rx="1.1" fill="#FFFFFF" fillOpacity="0.5" />
      <path d="M13 25.5h10M18 25v4" stroke={`url(#${uid}a)`} strokeWidth="2.4" strokeLinecap="round" />
      <defs><linearGradient id={`${uid}a`} x1="7" y1="8" x2="29" y2="29" gradientUnits="userSpaceOnUse">
        <stop stopColor="#8E7BFF" /><stop offset="1" stopColor="#5A3BE0" />
      </linearGradient></defs>
    </svg>
  )
}

/** 人物/形象类：人像（粉→紫）。 */
const ArtPerson = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <circle cx="18" cy="13" r="6" fill={`url(#${uid}a)`} />
      <path d="M6.5 30c0-6.1 5.1-10.5 11.5-10.5S29.5 23.9 29.5 30" fill={`url(#${uid}a)`} fillOpacity="0.75" />
      <defs><linearGradient id={`${uid}a`} x1="12" y1="7" x2="26" y2="30" gradientUnits="userSpaceOnUse">
        <stop stopColor="#FF8FC7" /><stop offset="1" stopColor="#A24BE0" />
      </linearGradient></defs>
    </svg>
  )
}

/** 电商/商品类：购物袋（绿→青）。 */
const ArtBag = (): ReactNode => {
  const uid = useArtworkId()
  return (
    <svg {...artSvg} width={36} height={36} aria-hidden="true">
      <path d="M8 12h20l-1.8 16.5a2.6 2.6 0 0 1-2.6 2.3H12.4a2.6 2.6 0 0 1-2.6-2.3L8 12Z" fill={`url(#${uid}a)`} fillOpacity="0.92" />
      <path d="M13.6 14.5V11a4.4 4.4 0 0 1 8.8 0v3.5" stroke="#FFFFFF" strokeOpacity="0.75" strokeWidth="2" strokeLinecap="round" />
      <defs><linearGradient id={`${uid}a`} x1="10" y1="12" x2="26" y2="31" gradientUnits="userSpaceOnUse">
        <stop stopColor="#4ADE80" /><stop offset="1" stopColor="#0EA5A5" />
      </linearGradient></defs>
    </svg>
  )
}

/* 按技能名/描述挑款式。名字来自官方 13 个 + 用户自建，未知一律走默认款。 */
/** 全部可用图标（12 套）。顺序即哈希分配池。 */
const ARTWORK_POOL: ReadonlyArray<() => ReactNode> = [
  ArtFlame, ArtPalette, ArtSearch, ArtGrowth, ArtBook, ArtLoop,
  ArtWave, ArtSend, ArtGrid, ArtSlide, ArtPerson, ArtBag,
]

/**
 * 名字 → 稳定哈希（FNV-1a 32 位）。
 * 同一名字永远得到同一 index；不同名字分布均匀。
 */
function hashName(key: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h
}

/**
 * 按技能名挑图标（O216）。
 *
 * ⛔ 旧实现是**按关键词正则**分类：
 *   `/video|prompt-director|replication|ugc|sd2|motion|视频/` → ArtFlame
 * 而官方 13 个技能的名字几乎都带 `heightlab-agent-*`、描述里又常出现
 * 「视频」→ **全部命中第一条规则 → 13 个火焰图标**（用户实测反馈
 * 「怎么这么多火的图标？都是重复的」）。
 *
 * 现改为两层：
 *   ① **强语义关键词**优先（仅少量高置信词，避免再出现「全都命中一条」）；
 *   ② 其余一律走**名字稳定哈希**分到 12 套图标池 —— 保证不同技能图标不同，
 *      且同一技能每次渲染图标不变（哈希是纯函数）。
 *
 * 用户自建的技能也走同一套，因此「自动生成图标」天然满足。
 */
export function skillArtwork(name: string, description = ''): ReactNode {
  const key = `${name} ${description}`.toLowerCase()
  /* ① 只保留含义极明确、命中概率低的关键词。
   * 每条都必须足够具体，否则又会退化成「全都命中第一条」。 */
  if (/ppt|slide|演示文?稿/.test(key)) return <ArtSlide aria-hidden="true" />
  if (/voice|audio|口播|voice-clone|tts/.test(key)) return <ArtWave />
  if (/publish|发布|multi-platform/.test(key)) return <ArtSend />
  if (/face|character|人物|形象|avatar/.test(key)) return <ArtPerson />
  if (/ecommerce|product|电商|商品|detail-page/.test(key)) return <ArtBag />
  if (/xiaohongshu|note|图文|小红书/.test(key)) return <ArtGrid />
  if (/research|insight|customer|analyz|洞察|研究/.test(key)) return <ArtSearch />
  if (/brand|strategy|品牌|策略/.test(key)) return <ArtBook />
  if (/optimiz|growth|投放|增长|ads|meta/.test(key)) return <ArtGrowth />
  /* ② 兜底：名字稳定哈希（同一技能永远同一图标，不同技能尽量不同） */
  const Art = ARTWORK_POOL[hashName(name.trim().toLowerCase()) % ARTWORK_POOL.length] ?? ArtLoop
  return <Art />
}

/** 卡内图标容器：与场景创作/资产空间卡同款 44px 描边圆角方框。 */
export const skillArtStyle: React.CSSProperties = {
  width: 44,
  height: 44,
  flexShrink: 0,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: 12,
  /* O214（规范 §三.1「无边框」）：1px 描边 → 灰底块。
   * 与「更多能力」图标框、专家卡图标同一手法（灰底表达容器感，不用描边）。 */
  border: 'none',
  background: 'rgba(127, 127, 127, 0.07)',
}
