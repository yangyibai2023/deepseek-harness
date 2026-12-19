/**
 * O131（2026-11-27，用户拍板）：主页分类按钮条 + 类目模板大卡区。
 *
 * 结构（用户定稿）：
 *   轮播标题（跑完固定「HeightLab 高能实验室」）
 *   [全能创作|文案编写|图片生成|视频创作|账号运营|营销策略]  ← HeroCategoryBar
 *   （小灰条样式，参考用户截图①的横条卡形式，内容为我们自己的六类）
 *   输入框
 *   HeroCategoryCards ← 点按钮后展开该类目的大卡片横排
 *   （参考用户截图②「你想做什么？」大卡样式：缩略图+图标+名称+一句话；
 *    封面用我们自己的模板封面，不搬第三方素材）
 *
 * 类目→目录映射（VIDEO_CATALOG.category）：
 *   全能创作=全目录混排精选；文案编写=文案与SEO+品牌与人群；
 *   图片生成=电商图片创作+商品详情页；视频创作=UGC广告+视频创意模板；
 *   营销策略=创意洞察+广告投放；账号运营=占位（内容后续由用户补）。
 * 点击卡片=打开模板工作台（与场景创作整卡同款 hl:open-template-console）。
 */
import type { CSSProperties, ReactNode } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { VIDEO_CATALOG } from './HeightLabVideoCatalog.ts'

/* ⭐O300（2026-12-05 用户令「输入框上方这个横排按钮应该和灵感中心保持统一」）：
 * 分类键与灵感中心胶囊一一对应（文字也必须一致，两者共用 INSPIRATION_PILLS）。
 * 旧的 copy/image/video/ops/marketing 五类已废弃——那是另一套分法，
 * 与灵感中心对不上，用户实测判定「两者应该完全统一」。 */
export type HeroCategory =
  | 'featured' | 'copy' | 'image' | 'video' | 'brand' | 'publish' | 'global'

/* 2026-11-28（用户六次修正）：去彩色 logo（太抢眼）——六个单色线性图标
 * （currentColor，与 DSH 原生 Outline 图标同视觉语言）。
 * ⭐O309（2026-12-07 用户实测「SVG 图标偏上一点点」）：SVG 默认
 * vertical-align:baseline 会导致图标比文字偏上（flex 容器内基线≠居中线）——
 * 加 display:block 消除基线参与，flexShrink:0 防挤压变形。
 * ⛔O309（2026-12-07 用户再令「我不需要你改，我只需要让 SVG 图标和文字对齐」）：
 * 本组 36 网格图标的**大小与风格保持原样，不许重绘/统一成别的家族**——
 * 用户只要求对齐；对齐由 flex 容器（display:inline-flex+alignItems:center）
 * 与 display:block 共同保证，实测 0.3px。 */
const artSvg = { fill: 'none', viewBox: '0 0 36 36', style: { display: 'block', flexShrink: 0 } }
/* O562（1219）：图标线条收细到 2.1（36 网格 → 16px 渲染约 0.93px），更接近原生
 * Outline 图标集；对齐由统一的 18px 图标槽 + 18px 行高的文字槽保证。 */
const S = { stroke: 'currentColor', strokeWidth: 2.1, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

const ArtAll = (): ReactNode => (
  <svg {...artSvg} width={16} height={16} aria-hidden="true">
    <path d="M18 6l2.4 6.8L27 15.2l-6.6 2.4L18 24.4l-2.4-6.8L9 15.2l6.6-2.4L18 6Z" {...S} />
  </svg>
)
const ArtCopy = (): ReactNode => (
  <svg {...artSvg} width={16} height={16} aria-hidden="true">
    <rect x="8" y="5" width="20" height="26" rx="3" {...S} />
    <path d="M13 12h10M13 17h10M13 22h7" {...S} />
  </svg>
)
const ArtImage = (): ReactNode => (
  <svg {...artSvg} width={16} height={16} aria-hidden="true">
    <rect x="5" y="8" width="26" height="20" rx="3" {...S} />
    <circle cx="13" cy="15" r="2.4" {...S} />
    <path d="m9 24 6-5 5 4 4-3.5 6 5" {...S} />
  </svg>
)
const ArtVideo = (): ReactNode => (
  <svg {...artSvg} width={16} height={16} aria-hidden="true">
    <rect x="5" y="8" width="26" height="20" rx="4" {...S} />
    <path d="m15 13.5 8 4.5-8 4.5v-9Z" {...S} />
  </svg>
)
const ArtOps = (): ReactNode => (
  <svg {...artSvg} width={16} height={16} aria-hidden="true">
    <circle cx="18" cy="18" r="12" {...S} />
    <circle cx="18" cy="18" r="6" {...S} />
    <circle cx="18" cy="18" r="1.6" fill="currentColor" />
  </svg>
)
const ArtMarketing = (): ReactNode => (
  <svg {...artSvg} width={16} height={16} aria-hidden="true">
    <path d="M8 27V17M15 27V11M22 27v-9M29 27V15" {...S} />
  </svg>
)

/* ⭐O300（2026-12-05 用户令）：「输入框上方这个横排按钮应该和灵感中心保持统一」
 * ——**唯一权威表**，横排按钮与灵感中心胶囊同用这一份（文字+顺序+内容集合）。
 *   ① 文字统一：去掉「与」→ 精选/文案洞察/图片详情/视频创意/品牌投放/发布复盘/出海扩张
 *   ② 内容统一：点某一类 = 灵感中心该类页的同一批模板（itemsFor 同口径过滤）
 * 定位差异（用户拍板）：「横排=方便用户快速使用；灵感中心=一次性查看」。 */
export const INSPIRATION_PILLS: Array<{ id: HeroCategory; label: string; Art: () => ReactNode }> = [
  { id: 'featured', label: '精选', Art: ArtAll },
  { id: 'copy', label: '文案洞察', Art: ArtCopy },
  { id: 'image', label: '图片详情', Art: ArtImage },
  { id: 'video', label: '视频创意', Art: ArtVideo },
  { id: 'brand', label: '品牌投放', Art: ArtMarketing },
  { id: 'publish', label: '发布复盘', Art: ArtOps },
  { id: 'global', label: '出海扩张', Art: ArtAll },
]

/* ⭐⭐⭐O309（2026-12-07 用户令「把『发布复盘』和『出海扩张』这两个先隐藏，
 * 不下线，并注释清楚。因为现在没有时间做了，会在后续版本中再上线」）：
 * 横排胶囊渲染时过滤掉这两个——数据保留（INSPIRATION_PILLS 完整不动），
 * 只是渲染层不展示。后续版本移除此过滤即恢复。 */
const HIDDEN_PILLS: ReadonlySet<string> = new Set(['publish', 'global'])

/* ⭐O309（2026-12-07 用户令「也要把对应『灵感与技能』里面的这两个也隐藏，
 * 因为它们是相通的」）：渲染层统一走这一份**可见集**——输入框上方横排按钮
 * 与灵感中心货架共用，两处永远不会再分叉。数据（INSPIRATION_PILLS）完整
 * 不动，后续版本从本集移除过滤即恢复。 */
export const VISIBLE_INSPIRATION_PILLS: Array<{ id: HeroCategory; label: string; Art: () => ReactNode }> =
  INSPIRATION_PILLS.filter(({ id }) => !HIDDEN_PILLS.has(id))

/* 横排按钮在挤压态用的两字缩写（只在创作台挤压时显示，完整态用全名）。 */
const PILL_SHORT: Record<HeroCategory, string> = {
  featured: '精选', copy: '文案', image: '图片', video: '视频',
  brand: '品牌', publish: '发布', global: '出海',
}

/* 分类 → 目录 category（与灵感中心 HeightLabInspirationShelf 的 typePages 同口径）。 */
const CATEGORY_SOURCES: Partial<Record<HeroCategory, string[]>> = {
  copy: ['文案与 SEO', '创意洞察'],
  image: ['电商图片创作', '商品详情页'],
  brand: ['品牌与人群', '广告投放'],
  publish: [],
  global: [],
}

/** 卡片 displayName → agentId（7 个已接入向导的模板）。
 *  与 openTemplatePanel 内的判定**同一口径**。
 *  ⛔ key 必须是卡片 displayName 原文（含空格），见 O176d 的 Vlog 事故。
 *  ⭐O318（2026-12-08）：提升为**模块级常量**——它不依赖任何 props/state，
 *  留在组件内会让 `useMemo(activeIds)` 触发 exhaustive-deps 警告。 */
const AGENT_BY_CARD_NAME: Readonly<Record<string, string>> = {
  海报图片制作: 'poster',
  带货视频制作: 'daohuo',
  口播视频制作: 'koubo',
  'Vlog 视频制作': 'vlog',
  电商图片制作: 'dianshang',
  小红书图文生成: 'xiaohongshu',
  'PPT 一键生成': 'ppt',
}

/* 2026-11-28（用户定稿）：全能创作=八个产品级入口（自定义名称/简介），
 * refId 指向目录里最接近的模板——取封面（叠图装饰）与 skill（点击打开
 * 对应工作台）；PPT 暂无模板，点击走插入指令（chatOnly）。 */
/* O134 十五轮（用户拍板）：压缩态（创作工作台打开）卡名=两字缩写+图。 */
export const HERO_ALL_ITEMS: Array<{ name: string; short: string; tagline: string; refId: string; chatOnly?: boolean }> = [
  { name: '爆款视频复刻', short: '爆款', tagline: '对标爆款，逐镜复刻', refId: 'skill-test-41-baokuan-1bi1-duibiao-fuke' },
  { name: '口播视频制作', short: '口播', tagline: '真人感口播，一键成片', refId: 'skill-test-38-jimeng-zixuan-changjing-koubo' },
  { name: '带货视频制作', short: '带货', tagline: 'UGC 带货，脚本到成片', refId: 'hl-301-original-ugc' },
  { name: 'Vlog 视频制作', short: 'Vlog', tagline: '生活记录，电影感剪辑', refId: 'skill-test-05-shenghuo-weijuchang' },
  { name: '小红书图文生成', short: '小红', tagline: '种草图文，爆款排版', refId: 'skill-test-03-tandian-daka-zhongcao' },
  { name: '电商图片制作', short: '电商', tagline: '主图详情，整套出图', refId: 'hl-401-original-main-detail' },
  { name: '海报图片制作', short: '海报', tagline: '营销海报，品牌质感', refId: 'hl-401-commercial-poster' },
  { name: 'PPT 一键生成', short: 'PPT', tagline: '一句话生成演示文稿', refId: 'hl-402-white-background-main', chatOnly: true },
]

type ResolvedHeroItem = typeof VIDEO_CATALOG[number] & {
  displayName: string
  shortName: string
  displayTagline: string
  chatOnly?: boolean
}

export function resolveHeroItem(entry: typeof HERO_ALL_ITEMS[number]): ResolvedHeroItem {
  const ref = VIDEO_CATALOG.find(item => item.id === entry.refId)
  const base = ref ?? VIDEO_CATALOG[0]
  if (base === undefined) throw new Error('VIDEO_CATALOG is empty')
  return entry.chatOnly === true
    ? { ...base, displayName: entry.name, shortName: entry.short, displayTagline: entry.tagline, chatOnly: true }
    : { ...base, displayName: entry.name, shortName: entry.short, displayTagline: entry.tagline }
}

function mixedSelection(): Array<ReturnType<typeof resolveHeroItem>> {
  return HERO_ALL_ITEMS.map(resolveHeroItem)
}

export type HeroCardItem = typeof VIDEO_CATALOG[number] & {
  displayName?: string
  shortName?: string
  displayTagline?: string
  chatOnly?: boolean
}

/* ⭐O293（2026-12-05）：从组件内提升为模块级并导出——首页横排卡与
 * 「灵感」货架行卡**共用同一条开做链路**（复刻/AGENT_READY 向导/chatOnly/旧模板
 * 工作台四分支全部原样，行为零改动；提升原因=货架复用时闭包不可达）。 */
export function openCatalogItem(item: HeroCardItem): void {
  /* ⭐O175cv（1202 修正）：**chatOnly 的判定必须放在 AGENT_READY 之后**。
   *
   * 原实现把 `chatOnly === true` 放在函数最前面并直接 return，
   * 而 PPT 卡正是 `chatOnly: true`（历史原因：PPT 那时没有模板）。
   * 现在 PPT 已经有真正的向导了，若仍先走 chatOnly 分支 →
   * **点 PPT 卡只会往输入框插一句指令，永远打不开向导**（注册形同虚设）。
   *
   * 修法：先查 AGENT_READY——已接入向导的卡片优先走向导；
   * 只有「chatOnly 且没有对应 agent」的卡片才回落插入指令。 */
  /* O172（2026-11-29 用户拍板）：中间开始页（高能实验室/输入框/八卡）保持
   * 原样——「爆款复刻」卡点击**不建会话、不切模式**（hl:start-replication
   * 会新建会话导致中间被切走，用户实测否决两次），只派发 hl:open-console
   * 弹右侧傻瓜式 7 步向导（ConsoleBody 向导分支：wizardOn 且无模块/模板态），
   * 任务走当前会话。其余七卡维持原模板工作台。
   * ⭐判定用目录 id 含 baokuan——运行时 item.name 是目录名
   * 「爆款1比1对标复刻」，展示名匹配永不命中（实测踩过）。 */
  if (item.id.includes('baokuan') || item.name === '爆款视频复刻') {
    /* ⭐⭐⭐O175bn（1202 定案）：**agent 归属是会话属性，不是全局状态**。
     * 入口只声明「这次要开哪个 agent」，不写任何全局存储。
     * 归属由 ConsoleBody 按**该会话的快照**判定（hlWizard→复刻 / hlPosterWizard→海报）：
     *   · 做海报的会话永远开海报并恢复它的进度
     *   · 做复刻的会话永远开复刻
     *   · 已归属的会话拒绝被别的 agent 抢占（要换模板请开新会话）
     * ⛔ 不要再往 localStorage 写 agentId —— 那是串台的根源。
     *
     * 以下是 O175bm 的历史记录（同一个根因的第一次错误尝试，保留供后人看）：
     * ⭐⭐O175bm（1202 用户实测「点爆款视频复刻，右侧却是海报生成」）：
     *
     * **每条入口都必须显式声明自己的 agent。**
     *
     * 事故：复刻卡只派发 `hl:open-console`（不带 agent），而 ConsoleBody 的
     * `onClear` 会「补读 localStorage 的 hl-agent-console」——那是**上一次**
     * 用过的 agent（用户先试了海报 → localStorage 里是 'poster'）→
     * 点复刻却打开了海报向导。
     *
     * 我上一轮加「onClear 补读 localStorage」是为了修「第一次点海报卡打开复刻」
     * （agent 事件可能因 ConsoleBody 刚挂载而丢失）。但那个补读**必须只对
     * 「确实指定了 agent 的入口」生效**——复刻这种老入口没有指定，就不该继承残留。
     *
     * 现在复刻卡也走同一条显式通道：写 'replication' + 派发 agent 事件。
     * 这样 8 张卡的行为都由自己声明，不再互相污染。 */
    /* ⭐⭐⭐O176k（1202 真机实测）：**复刻卡必须和其他卡一样写 sessionStorage**。
     *
     * 它原来只派发两个事件、**不写 `hl-pending-agent`**。
     * 而右栏 tab 是**异步打开**的，事件常在 ConsoleBody 挂载前就派发完了 → 丢失。
     * ConsoleBody 挂载时读 sessionStorage，读到的是**上一次点别的模板留下的残值**
     * （实测：点复刻卡打开的是 Vlog 面板「脚本文案 / 共 5 步」）。
     *
     * 修法：与下面 AGENT_READY 分支完全同一条通道（写 pending + 切 mode + 派发）。
     * ⛔ 不要再有「特殊入口少写一个凭据」的写法——8 张卡必须是同一套。 */
    try {
      sessionStorage.setItem('hl-pending-agent', 'replication')
      /* ⭐O547（1218 用户实测：O539 改成"新建会话"后，点模板要重新弹右栏、反应极慢）：
       * 恢复「同会话无缝切换」——只写全新入口凭据（fresh-entry），向导在当前会话内以全新状态挂载
       * （freshEntry 跳过旧快照恢复）；⛔ 不新建会话、不切走中间页。 */
      sessionStorage.setItem('hl-fresh-entry', '1')
      localStorage.setItem('hl-console-mode', 'agent')
    } catch { /* 非致命 */ }
    window.dispatchEvent(new CustomEvent('hl:mode-change', { detail: { mode: 'agent' } }))
    window.dispatchEvent(new CustomEvent('hl:open-agent-console', { detail: { agent: 'replication' } }))
    window.dispatchEvent(new CustomEvent('hl:open-console'))
    return
  }
  /* ⭐O175az（1201）：**已接入 Agent 向导的模板**在这里登记。
   *
   * 与复刻同一条通道：先切 console-mode=agent（让右栏自动弹）+ 派发 agentId，
   * 再派发 hl:open-console 触发打开。中间页不建会话、不切走（O172 用户铁律）。
   *
   * ⛔ 尚未接的模板**不要**加进来——它们继续走下方模板工作台（旧路径），
   *    否则会从「表单」变成「没有对应向导」的空面板。
   * 接入顺序建议：一个模板的向导真机验证通过后，才加一行。 */
  /* key 用 **displayName**（HERO_ALL_ITEMS 里我们自己写的固定展示名），
   * 不用 item.id——id 来自 VIDEO_CATALOG 的解析结果，实测与 refId 不一致
   * （点「海报图片制作」时拿到的是 hl-401-original-main-detail 的 schema）。
   * displayName 是 resolveHeroItem 直接赋的 `entry.name`，是唯一稳定锚点。 */
  const AGENT_READY: Record<string, string> = {
    海报图片制作: 'poster',   // O175az 打样
    /* O175cn：带货视频（第 3 个模板 Agent，视频类第 2 个）。
     * key 必须是 HERO_ALL_ITEMS 里的 name **原文**——displayName 是唯一稳定锚点，
     * ⛔ 不用 item.id（它来自 VIDEO_CATALOG 解析结果，实测与 refId 不一致）。 */
    带货视频制作: 'daohuo',
    /* O175cr：口播视频（第 4 个模板）。 */
    口播视频制作: 'koubo',
    /* O175cs：Vlog（Vox 风格信息解说）。
     * ⚠️O176d（1202 真机实测）：key 必须与 `HERO_ALL_ITEMS[].name` **逐字符**
     * 相同——这里原来写的 `Vlog视频制作`（无空格），而卡片 name 是
     * `Vlog 视频制作`（**带空格**）→ 查表落空 → 落到「旧模板工作台」分支
     * → 点 Vlog 卡打开的是「生活微剧场」经典表单，不是 VlogWizard。 */
    'Vlog 视频制作': 'vlog',
    /* O175ct：电商图片（七种模式）。 */
    电商图片制作: 'dianshang',
    /* O175cu：小红书图文（文案是主角）。 */
    小红书图文生成: 'xiaohongshu',
    /* O175cv：PPT 一键生成（大纲先行确认）。 */
    'PPT 一键生成': 'ppt',
  }
  /* ⭐⭐⭐O321 期0（2026-12-08 用户令「现在就要做」+ 盘点发现）：
   * **目录 id → agentId 的第二条通道**。
   *
   * ## 为什么必须有（否则同一个「口播」打开两个不同的东西）
   * `AGENT_READY` 的 key 是 **displayName**（`HERO_ALL_ITEMS` 的展示名，如「口播视频制作」）。
   * 但只有**首页 8 卡**会经过 `resolveHeroItem` 拿到 displayName；
   * 「视频」分类 / 灵感与技能页 / ip-talk 模块网格 直接渲染 `VIDEO_CATALOG` 原始项
   * ——原始项**没有 displayName**，`item.name` 是目录名（如「即梦自选场景口播」）
   * → `AGENT_READY[目录名]` 查不到 → 落到下面的 `hl-template-console` 旧工作台分支。
   *
   * 后果（实测）：旧工作台按 `skill` 取 schema，而目录项 skill 是
   * `heightlab-studio-router` → `SKILL_ALIASES` 别名到 `heightlab-studio-original-ugc`
   * （16 字段）→ 再叠 4 个口播扩展 = **20 字段 / 标准模式 21 步**，
   * 标题还显示「原创 UGC 1.0 · 经典广告」。**名实完全不符**。
   *
   * ## 为什么用 id 而不是补 displayName
   * 补 displayName 会吞掉目录里的细分模板名（「即梦自选场景口播」「健身房8秒爆发口播」
   * 本身是有意义的独立模板），且会污染 `VIDEO_CATALOG` 这份纯数据。
   * 用 id 映射只影响**点击行为**，不动数据。
   *
   * ## ⛔ 边界（必须守住）
   * · 只登记**确实已接入向导**的目录 id；其余 41 条 router 模板行为**不变**
   *   （仍走旧工作台——它们没有对应 Wizard）。
   * · 本表在 `AGENT_READY` 之后查：displayName 命中优先，此处只做兜底。 */
  const AGENT_BY_CATALOG_ID: Record<string, string> = {
    /* 口播（O321）：两条「口播」目录项都归到 koubo 向导。
     * - skill-test-38 即梦自选场景口播 → 首页 8 卡的 refId
     * - skill-test-40 健身房8秒爆发口播 → ip-talk 模块成员 */
    'skill-test-38-jimeng-zixuan-changjing-koubo': 'koubo',
    'skill-test-40-jianshenfang-8miao-baofa-koubo': 'koubo',
  }
  const agentKey = item.displayName ?? item.name
  const agentId = AGENT_READY[agentKey] ?? AGENT_BY_CATALOG_ID[item.id]
  if (agentId !== undefined) {
    /* ⭐⭐⭐O175bt（1202 真机确诊）：**只靠事件不可靠**。
     *
     * 实测：点海报卡后 ConsoleBody 的 agentId 仍是 'none'，说明
     * `hl:open-agent-console` 事件在 ConsoleBody 挂载前就派发了 → 丢失。
     * （右侧 tab 是异步打开的，事件比组件先到。）
     *
     * 改成**确定性双通道**：
     *   ① sessionStorage 写「待打开 agent」（sessionStorage 跨组件可读、同标签页共享）
     *   ② 仍派发事件（若组件已挂载则即时生效）
     * ConsoleBody 在「挂载」和「会话变化」两个时机都会读这个标记，
     * 读到就消费掉（删除），因此**不会串到别的会话**。
     * ⛔ 不要用 localStorage —— 那是跨会话/跨窗口的，必然串台。 */
    try {
      sessionStorage.setItem('hl-pending-agent', agentId)
      /* ⭐O547：同会话无缝切换（不新建会话）——只写全新入口凭据，向导全新挂载。 */
      sessionStorage.setItem('hl-fresh-entry', '1')
      localStorage.setItem('hl-console-mode', 'agent')
    } catch { /* 非致命 */ }
    window.dispatchEvent(new CustomEvent('hl:mode-change', { detail: { mode: 'agent' } }))
    window.dispatchEvent(new CustomEvent('hl:open-agent-console', { detail: { agent: agentId } }))
    window.dispatchEvent(new CustomEvent('hl:open-console'))
    return
  }
  /* 没有对应向导的 chatOnly 卡片（当前为空集）：回落插入通用指令。
   * ⚠️ 这个分支必须在 AGENT_READY 之后，否则会把已接入向导的卡片拦掉。 */
  if (item.chatOnly === true) {
    window.dispatchEvent(new CustomEvent('hl:insert-template-chip', {
      detail: { label: item.displayName ?? item.name, prompt: `请帮我${item.displayName ?? item.name}：` },
    }))
    return
  }
  try {
    sessionStorage.setItem('hl-template-console', JSON.stringify({ id: item.id, template: item.name, skill: item.skill }))
  } catch { /* 非致命 */ }
  window.dispatchEvent(new CustomEvent('hl:open-template-console', { detail: { id: item.id, template: item.name, skill: item.skill } }))
}


/* ⭐O300：选中某一类 → 与灵感中心该页**完全一致的内容集合**
 * （精选=8 个产品级入口；文案洞察/图片详情/品牌投放=对应目录分类；
 *  视频创意=视频类全集；发布复盘/出海扩张暂无模板，返回空 → 显示筹备中）。 */
function itemsFor(category: HeroCategory): HeroCardItem[] {
  if (category === 'featured') return mixedSelection()
  if (category === 'video') {
    return VIDEO_CATALOG.filter(item => item.category === '视频创意模板' || item.category === 'UGC 广告')
  }
  const sources = CATEGORY_SOURCES[category]
  if (sources === undefined || sources.length === 0) return []
  return VIDEO_CATALOG.filter(item => sources.includes(item.category))
}

/* ── 按钮条（输入框上方，小灰条横排） ─────────────────────────────────── */

/* 2026-11-28（用户六次修正）：整体收进一个大胶囊容器（WorkBuddy 形态）——
 * 灰底长胶囊内嵌选项，选中项=白底小胶囊浮起+微阴影。 */
const barStyle: CSSProperties = {
  /* O134 十七轮（用户拍板）：胶囊 width=输入框宽后药丸**分布两端顶满**——
   * 首末贴胶囊内缘、中间等距（space-between），不再两侧留白。gap 仅作
   * 换行兜底的最小间距。 */
  /* ⭐O307：`flexWrap: 'wrap'` → `'nowrap'`。品牌层收窄到与卡片同宽后（防四角漏），
   * 7 个胶囊在 712px 里放不下就换行了——「出海扩张」掉到第二行，很难看。
   * 改为 nowrap + 每项 flex-shrink 允许压缩（文字 13px，实测 7 项可放下）。
   * 若未来再加分类，应改为「两侧留白随宽度收缩」而不是换行。 */
  display: 'inline-flex', gap: 2, flexWrap: 'nowrap', justifyContent: 'space-between',
  /* ⭐⭐⭐O303（2026-12-05 用户第三次反馈「横排按钮和输入框上边缘也不能挤一块儿」）：
   * 胶囊底留白 16 → 32px。
   *
   * ## 为什么 16px 实测还有 24px 间距，用户仍然觉得"挤一块儿"
   * 实测量过（浏览器 getBoundingClientRect）：静止态胶囊底 248 → 卡片顶 272
   * = 24px 间距，几何上是分开的。**但视觉上不是**，两个原因叠加：
   *   ① 输入卡的阴影是 `0 4px 16px rgba(0,0,0,0.1)` —— 16px 模糊向上蔓延
   *      约 12px，把这 24px 缝隙从顶部吃掉了近一半；
   *   ② 胶囊底色 #f9fafb 本身接近白色，与白底、白卡的对比极低。
   * → 剩余真正「露白」的净空只有十来像素，肉眼读作粘连。
   *
   * ## 判据（以后调这个值按此计算，不要凭感觉）
   * 净空 = margin + 栈 gap(8) − 卡片阴影上溢(≈12) ，需 ≥ 20px 才读得出分层。
   * 32 + 8 − 12 = 28px 净空。
   * ⛔ 不要再回到 16 及以下——那是 O302 的失败值。 */
  margin: '14px auto 32px',
  /* O134（2026-11-28 用户六次拍板）：全页灰色统一——胶囊底/托盘底/侧栏底
   * 同一个 token（--dsw-specific-sidebar-fill），不再各调各的 rgba。 */
  background: 'var(--dsh-opaque-sidebar, var(--dsw-specific-sidebar-fill, #f9fafb))',
  /* ⭐O565（1219 用户令）：去掉外圈 1px 内描边——与输入框下方无边框灰色托盘一致的无边框风格；
   * 选中药丸自身轻投影保留（在 button 的 boxShadow 上）。 */
  boxShadow: 'none',
  /* 九轮拍板（2026-11-28）：容器内边距还原 4（七轮 3 把整条压矮了）；
   * 窄边框观感改由**加高白色药丸**实现（按钮上下 5→8px）——灰环占比
   * 变小=窄边框，且横排整体高度不缩。 */
  borderRadius: 999, padding: 4,
}

export function HeroCategoryBar({ selected, onSelect, compact = false }: {
  selected: HeroCategory
  onSelect: (category: HeroCategory) => void
  /* O134 十五轮：创作工作台打开（右栏挤压）→ 两字缩写单排。 */
  compact?: boolean
}) {
  /* 2026-11-27（用户三次修正）：横排**胶囊**——彩色 logo 在左、文字在右
   * （第一版灰条胶囊形状 + 场景创作渐变 SVG 图标）。 */
  return (
    /* O134 十六轮（用户拍板）：横排与**输入框同宽**——挤压态下输入框比 stack
     * 窄 32px（root 自带 16px 侧距），横排/卡片不收这 32px 就会「挤到边缘
     * 没有边距」。公式=min(卡宽, 100%-32px)，宽屏时卡宽仍胜出。 */
    <div style={{
      display: 'flex', justifyContent: 'center',
      width: 'min(var(--dsh-composer-card-max-width, 100%), calc(100% - 32px))',
      /* O152（1129 用户：「整体折叠往上移动一下把模板露出来，间距压缩」）：
       * 压缩态把横排条上方留白收掉（负 margin 吃掉 barStyle 的 14px），
       * 为下面 8 张卡全排腾高度；完整态保持原样。 */
      margin: compact ? '-14px auto 0' : '0 auto',
    }}>
      <div style={{ ...barStyle, width: '100%' }} role="tablist" aria-label="创作分类">
        {VISIBLE_INSPIRATION_PILLS.map(({ id, label, Art }) => {
          const active = selected === id
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => { onSelect(id) }}
              style={{
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                gap: 6, height: compact ? 30 : 34,
                border: 'none',
                background: active ? 'var(--dsw-alias-bg-layer-1, #fff)' : 'transparent',
                color: active ? 'var(--dsw-alias-label-primary, #1a1a1a)' : 'var(--dsw-alias-label-secondary, #666)',
                /* O134 十六轮：压缩态药丸收窄（6/9 vs 完整态 8/13）——挤压态
                 * 一排 6 颗正好放下（16 轮实锤：8/13 在 413px 里换行）。 */
                borderRadius: 999, flexShrink: 1, minWidth: 0,
                padding: compact ? '0 9px' : '0 13px', fontSize: 13, lineHeight: 1, cursor: 'pointer',
                transition: 'background 0.15s ease, box-shadow 0.15s ease, color 0.15s ease',
                boxShadow: active
                  ? '0 1px 2px rgba(0,0,0,0.06), 0 0 0 0.5px rgba(0,0,0,0.04)'
                  : 'none',
                whiteSpace: 'nowrap',
              }}
              onMouseEnter={(e) => { if (!active) e.currentTarget.style.color = 'var(--dsw-alias-label-primary, #1a1a1a)' }}
              onMouseLeave={(e) => { if (!active) e.currentTarget.style.color = 'var(--dsw-alias-label-secondary, #666)' }}
            >
              {/* O562：图标与文字各占固定 18px 行高槽（alignItems:center + lineHeight:18），
               * 消除 svg 基线与文字字框高度差导致的「图标略高/不齐」。 */}
              <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 18, height: 18, flexShrink: 0 }}>
                <Art />
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', height: 18, lineHeight: '18px', fontWeight: active ? 600 : 400, letterSpacing: '0.01em' }}>
                {compact ? PILL_SHORT[id] : label}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/* ── 类目大卡区（输入框下方） ─────────────────────────────────────────── */

export function HeroCategoryCards({ category, compact = false }: {
  category: HeroCategory
  /* O134 十五轮：创作工作台打开 → 两字+图窄卡（图左字右）。 */
  compact?: boolean
}) {
  const items = useMemo(() => itemsFor(category), [category])

  /* ⭐O207（2026-12-03 用户第四轮定稿）：模板卡选中态。
   *
   * ## 用户三条硬要求（原话）
   *   1.「关掉的时候，选中态消失」
   *   2.「重启的时候，选中态也是消失」
   *   3.「选中态只接受阴影和悬浮，不接受任何描边」
   *
   * ## 前两轮失败教训（都已实测复现，写在这里防再犯）
   *   ① **删掉 `border: 'none'` 导致 8 张卡全部露出浏览器默认边框** ——
   *      用户看到「每一个都多了黑色的」。`border: 'none'` 是按钮的**基础
   *      复位**，与「选中态不要描边」毫无关系，⛔ 绝不可动。
   *   ② **hover 里写了 `translateY(-3px)`** —— 鼠标扫过每张卡都浮起，
   *      看起来像「每一个都选中」。hover 与选中必须是不同形态：
   *        hover = 只放大（scale 1.02，O134 既有行为）
   *        选中  = 只上浮（+ 阴影）
   *   ③ **用 `e.currentTarget.style.xxx = ...` 手改 inline style** ——
   *      会与 React 的 style 更新互相覆盖，鼠标离开后浮起状态残留。
   *      → hover 也走 React state，渲染结果永远可预测。
   *
   * ## 三条要求的实现
   *   要求 2（重启消失）：**不写 localStorage / sessionStorage**，
   *     state 初始值固定空串，组件重挂载自然归零。
   *   要求 1（关掉消失）：`panelOpen` 由 MutationObserver 观察右栏根节点的
   *     `data-sidebar-right-open`（SidebarRight.tsx 的唯一事实来源）同步；
   *     面板收起/卸载 → panelOpen=false → 选中态立即失效。
   *     同时 `isCardActive` 要求 panelOpen 为真（双条件），任何收起路径都覆盖。
   *   要求 3（只有阴影+悬浮）：选中态只写 `boxShadow` + `translateY`，
   *     ⛔ 不碰 border、不加 outline。 */
  const [activeAgent, setActiveAgent] = useState<string>('')
  const [panelOpen, setPanelOpen] = useState<boolean>(false)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  /* ⭐⭐⭐O318（2026-12-08 用户令）：「以精选分类和爆款复刻模板的逻辑为准，
   * 全部复用到所有分类和所有模板」——**选中态对所有模板统一生效**。
   *
   * ## 旧实现（O298）及其局限
   * 原来只有一个布尔态：只要有模板打开就把**所有卡**都不高亮。
   * 目的是修「车内主播打开时复刻卡假高亮」（agentId 残留 replication）。
   * 但它同时把「**该亮的卡也不亮**」——111 个模板里除 7 个 AGENT_READY 之外
   * 全都没有选中态（用户 5 张截图实测）。
   *
   * ## 新实现：从「布尔」升级为「**模板名**」
   * `activeTemplate` = 当前打开的模板名（'' = 未打开）。
   * 判据变成「这张卡的模板名 === 当前打开的模板名」→ 精确命中，不再一律黑。
   * 同时 O298 的原目标依然满足：车内主播打开时，复刻卡名不符 → 不亮。
   * ⛔ 不要退回布尔「一律不高亮」——那正是全分类无选中态的根因。 */
  const [activeTemplate, setActiveTemplate] = useState<string>(() => {
    try { return sessionStorage.getItem('hl-console-template') ?? '' } catch { return '' }
  })

  useEffect(() => {
    const onAgentChanged = (e: Event): void => {
      const id = (e as CustomEvent<{ agentId?: unknown }>).detail.agentId
      setActiveAgent(typeof id === 'string' ? id : '')
    }
    window.addEventListener('hl:console-agent-changed', onAgentChanged)
    const onTemplateChanged = (e: Event): void => {
      const name = (e as CustomEvent<{ name?: unknown }>).detail?.name
      setActiveTemplate(typeof name === 'string' ? name : '')
    }
    window.addEventListener('hl:console-template-changed', onTemplateChanged)

    /* 观测右栏展开态：属性增删（展开↔收起）+ 结构变化（面板整体挂载/卸载，
     * 例如无会话时面板根本不渲染）—— 两个维度都要看，只看属性会漏后者。 */
    const syncPanelState = (): void => {
      let open = false
      try { open = document.querySelector('[data-sidebar-right-open]') !== null } catch { open = false }
      setPanelOpen(open)
      if (!open) { setActiveAgent(''); setActiveTemplate('') }
    }
    syncPanelState()
    const observer = new MutationObserver(syncPanelState)
    try {
      observer.observe(document.body, {
        attributes: true,
        attributeFilter: ['data-sidebar-right-open'],
        childList: true,
        subtree: true,
      })
    } catch { /* 非致命：极端环境下 observer 不可用时仅退化为「不自动清空」 */ }

    return () => {
      window.removeEventListener('hl:console-agent-changed', onAgentChanged)
      window.removeEventListener('hl:console-template-changed', onTemplateChanged)
      observer.disconnect()
    }
  }, [])

  /** 卡片 displayName → agentId（模块级常量，见文件上方 AGENT_BY_CARD_NAME）。 */

  /** 该卡片是否为当前选中（右栏开着 + 身份命中）。
   *
   * ⭐⭐⭐O318（2026-12-08 用户令：「以精选分类和爆款复刻的逻辑为准，全部复用到
   * 所有分类和所有模板」）。
   *
   * ## ⛔ 为什么必须「精确优先 + 子串兜底」，而不是「三条通道各自 return true」
   * 第一版写成「任一通道命中即 true」，实测立刻暴露**双亮**：
   * 视频分类点「原创种草视频 1.0」→ 种草卡亮 + **爆款卡也亮**。
   * 根因：爆款那条特例排在模板名通道之前，而 `activeAgent` 里残留 `replication`
   * （上一次开复刻留下的）→ 两条通道各自命中 → 2 张亮。
   * 这正是 O298 当初要消灭的「假高亮」，只是换了个形态。
   *
   * ## 单值仲裁（任何时刻最多一张亮）
   *   · **模板名有值** → 只用模板名通道（覆盖全部 111 个模板），
   *     agentId / 爆款特例**一律不参与**（它们正是残留污染的来源）。
   *   · **模板名为空** → 才退回 agentId 通道（7 个向导模板 + 爆款 replication）。
   * 通道之间互斥、不叠加，所以不可能双亮。
   *
   * ## 精确优先（防「1.0 亮 2.0 也亮」）
   * 先找**完全相等**的卡；只有当没有任何完全相等时，才退回「互为子串」
   * （解决目录名「原创种草视频 1.0」vs 展示名「原创种草视频1.0」的历史写法差异）。
   *
   * ## ⛔ O207 三条硬要求原样保留（用户已验收，不得破坏）
   *   1「关掉的时候，选中态消失」→ panelOpen 变 false 时直接 return false
   *   2「重启的时候，选中态也是消失」→ 不写 localStorage，state 初始值来自
   *     sessionStorage（重启即清空）
   *   3「只接受阴影和悬浮，不接受任何描边」→ 视觉在渲染处，本函数只判布尔
   *
   * ## ⛔ O298 的原目标依然满足
   * 「车内主播打开时复刻卡不能假高亮」：模板名「车内主播」≠「爆款视频复刻」
   * 且模板名通道下 agentId 不参与 → 复刻卡不亮。
   * **从「一律不亮」升级为「只亮对的那张」。** */
  const normName = (v: string): string =>
    v.replace(/[\s\u3000]+/g, '').replace(/[·・]/g, '').toLowerCase()

  const isBaokuanCard = (item: HeroCardItem): boolean => {
    const cardName = item.displayName ?? item.name
    return item.id.includes('baokuan') || item.name === '爆款视频复刻' || cardName === '爆款视频复刻'
  }

  /** 当前选中集合（用 useMemo 一次算完，避免逐卡重复归一化）。 */
  const activeIds = useMemo<Set<string>>(() => {
    const none = new Set<string>()
    /* O207 要求 1：面板收起 → 一律不亮 */
    if (!panelOpen) return none

    /* ── 通道 A：模板名（精确优先，子串兜底）────────────────────────── */
    if (activeTemplate !== '') {
      const opened = normName(activeTemplate)
      /* ① 完全相等优先 */
      const exact = items.filter(it => normName(it.displayName ?? it.name) === opened)
      if (exact.length > 0) return new Set(exact.map(it => it.id))
      /* ② 没有任何精确命中 → 互为子串兜底 */
      const loose = items.filter((it) => {
        const card = normName(it.displayName ?? it.name)
        return card !== '' && opened !== '' && (opened.includes(card) || card.includes(opened))
      })
      return new Set(loose.map(it => it.id))
    }

    /* ── 通道 B：agentId（仅当没有模板名时启用，防止残留污染）────────── */
    if (activeAgent === '') return none
    const hit = items.filter(it => isBaokuanCard(it)
      ? activeAgent === 'replication'
      : AGENT_BY_CARD_NAME[it.displayName ?? it.name] === activeAgent)
    return new Set(hit.map(it => it.id))
  }, [panelOpen, activeTemplate, activeAgent, items])

  const isCardActive = (item: HeroCardItem): boolean => activeIds.has(item.id)

  /* O293：实现已提升到模块级 openCatalogItem（与灵感货架共用），此处仅别名。 */
  const openTemplatePanel = openCatalogItem

  /* ⭐O300：暂无模板的类（发布复盘 / 出海扩张）= 与灵感中心同一句「内容筹备中」。 */
  if (items.length === 0) {
    return (
      <div style={{
        width: 'min(var(--dsh-composer-card-max-width, 100%), calc(100% - 32px))',
        margin: '24px auto 0', padding: '8px 2px',
        fontSize: 13, color: 'var(--dsw-alias-label-tertiary, rgba(0,0,0,0.4))',
      }}>
        内容筹备中
      </div>
    )
  }

  /* 2026-11-27（用户三次修正）：竖版卡=参考站「你想做什么」样式（上图片、
   * 底部一行：图标+标题粗+简介灰截断），比第一版缩小——宽 218px，容器
   * 960px 一排 4 个。 */
  return (
  /* 2026-11-27（用户五次修正）：容器宽=输入框卡片宽（--dsh-composer-card-
       * max-width，stack 全宽比它每侧宽 16px 实锤超出）；grid 3 列×3 排，
       * 卡片压矮（图 56px+底行）保证 3 排在输入框下方一屏内直出。 */
  /* 2026-11-28（用户定稿）：卡片区整体下移——离输入框远一些，居中于
       * 输入框与窗口底之间（不贴输入框也不贴底）。 */
    <div style={{
      /* O137 v2 修正（用户澄清）：压缩=**只调位置不改形态**——创作台打开
       * 时 4 列→2 列（一排两张、共 4 排，正好 8 张卡），卡片文字与不压缩
       * 完全一致（全名+简介+叠图）。回滚=checkout o135-compact-baseline。 */
      display: 'grid', gridTemplateColumns: compact ? 'repeat(2, 1fr)' : 'repeat(4, 1fr)',
      /* ⭐O301（2026-12-05 用户令「让他们每一个中间都不要紧靠上，最起码留一条缝」）：
       * 行间距 10→14——多列分类页（90 个视频模板）滚动时行与行会视觉粘连，
       * 14px 才读得出两排分开。列间距保持 10（横向有文字留白，不拥挤）。 */
      rowGap: 14, columnGap: 10,
      /* ⭐O207 三轮修正（2026-12-03 用户：「最下面那一行…好像有白色的内边距，
       * 它把卡片给挡住了。这个内边距可以调小或者调低，往更靠下的边缘方向调」）：
       *
       * 上一版我为「容纳阴影」把底部 padding 加到 30px —— 结果是卡片被顶上去，
       * 底部露出一条更宽的白带，反而像是被挡住了。**这是方向性错误**：
       * 用户要的是卡片更贴近底边，不是给阴影让位。
       *
       * 正确做法：底部 padding 收到 0，同时把选中阴影改成**向上扩散为主**
       * （`0 -1px 14px`，向下只有 2px+5px=7px），这样既不需要底部留白，
       * 阴影也不会撞上 composerSeat 底部那条 36px 白色渐变带。
       * 左右 6px 仅用于容纳 hover 的 scale(1.02) 横向溢出。
       * ⛔ 不动列数/卡高/宽度 —— 卡片视觉与排布不变。 */
      /* ⭐⭐O302（2026-12-05 用户实测截图退回 O301）：「我要的『缝』是指：输入框、
       * 下方模板的灰色底色，以及上方的横排标题，它们之间不能接触在一块儿，
       * 必须留一点边距。你现在都完全挤一块儿了。」
       *
       * 上一版我把缝「补成同色」= 视觉上仍然粘连，方向错了。真正的缝隙必须
       * 是**空白**：模板网格顶边与灰托盘之间露出页面底色。
       * 这里 padding-top 只留 2px（卡内呼吸），真正的 20px 缝由
       * margin-top 提供（见下一行）——两者都能被页面底色透出。 */
      padding: '2px 6px 0',
      width: 'min(var(--dsh-composer-card-max-width, 100%), calc(100% - 32px))',
      /* O149（2026-11-29 用户：「模板和输入框下方没有缝，被灰条挡住融合到
       * 一块儿了，需要分开」）：压缩态上间距 18→32——托盘灰与卡片浅灰同为
       * 低对比灰，18px 在视觉上糊成一片；32px 才读得出"两层分开"。
       * 完整态保持 56（用户已验收形态不动）。 */
      /* ⭐⭐O307（2026-12-05 用户：「内容离输入框都有点远，可以整体再上移一点点，
       * 相当于展示 3 排就行了」）——实测卡片底→网格顶 108px 太远。
       * 完整态 56→**20**、压缩态 28→**14**：缝隙仍清晰可见（托盘灰底在卡片下方
       * 露出约 20px 白），但内容整体上移约 36px，一屏可见 3 排卡。
       * ⛔ 完整态不得低于 16px（低于则与托盘灰糊成一片，O149 实测结论）。 */
      margin: compact ? '14px auto 0' : '20px auto 0',
      /* ⭐⭐⭐O318（2026-12-08 用户令「以精选分类和爆款复刻的逻辑为准，全部复用到
       * 所有分类——无非就是它们离输入框的距离要一致」）：
       * 本行是**右栏关闭态**的固定值。右栏打开态由 ConversationRoot.module.css
       * 的 `[data-hl-template-grid] { margin-top: 20px !important }` 覆盖
       * （原值是 `auto`，会让卡片越少缝越宽）。两态都固定后，
       * 「输入卡底 → 网格顶」对所有分类恒为 74px（实测值）。
       * ⛔ 任何一侧都不要再改回 `auto`——那正是分类间距离不一致的根因。 */      /* O151（1129 用户：「不要融合就行」）：压缩态模板区**自身可滚 + 限高**——
       * 外层栈滚动时它整体上移到"贴住托盘下方"为止，之后只剩它自己内滚，
       * 因此永远钻不到托盘底下（不靠 JS clamp，无回弹/抖动）。 */
      /* O152（1129 用户：「这样只能显示 3 排…只要能把整个页面排出来就很好」）：
       * **去掉限高与内滚**——8 张卡必须自然排开（2 列×4 排）。空间由
       * 「整体上移 + 压缩间距」在 CSS 里腾出（见 ConversationRoot 的
       * .composerHeroReplication 压缩组），不再牺牲可见排数。 */
    }} data-hl-template-grid>
      {items.map((item, index) => {
        /* 2026-11-28（用户六次修正，参考截图②）：横条卡——左侧文字为主，
         * 右侧 2 张同类目封面错落叠放（纯装饰，突出文字）。 */
        const stackMate = items[(index + 1) % items.length] ?? item
        /* O207：hover 与选中都走 React state（⛔ 不手改 inline style）。 */
        const active = isCardActive(item)
        const hovered = hoveredId === item.id
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => { openTemplatePanel(item) }}
            /* O207：选中态标记（仅供调试/断言，视觉由 style 计算）。 */
            data-hl-template-active={active ? '1' : undefined}
            aria-pressed={active}
            style={{
              /* O138：压缩态（2 列×4 排）卡高 76→64——4 排共省 48px，
               * 让第 4 排与下边缘留出边距；完整态保持 76。
               * ⛔⛔ border: 'none' 是按钮的**基础复位**，必须保留 ——
               * 2026-12-03 实测：删掉它会让 8 张卡全部露出浏览器默认边框，
               * 用户看到「每一个都多了黑色的」。它与「选中态不要描边」无关。 */
              height: compact ? 64 : 76, border: 'none', borderRadius: 14,
              /* O134（2026-11-28 用户拍板）：模板卡底色与全页灰统一
               * （--dsw-specific-sidebar-fill，同胶囊/托盘/侧栏）。 */
              background: hovered
                ? 'var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06))'
                : 'var(--dsh-opaque-sidebar, var(--dsw-specific-sidebar-fill, #f9fafb))',
              cursor: 'pointer',
              padding: '0 10px 0 14px', textAlign: 'left', color: 'inherit',
              display: 'flex', alignItems: 'center', gap: 8, overflow: 'hidden',
              /* O134 十二轮（用户拍板）：hover 底色加深 + 轻微放大；
               * O207：transform/box-shadow 一并纳入过渡，态切换不跳。 */
              transition: 'background 0.15s ease, transform 0.18s ease, box-shadow 0.18s ease',
              willChange: 'transform',
              /* ⭐O207 选中态（用户第四轮三条要求）：
               *   ③「只接受阴影和悬浮，不接受任何描边」
               * → **只写 transform（上浮）+ boxShadow（柔和阴影）**。
               *   ⛔ 不碰 border / outline（border 永久保持 'none'）。
               * 形态区分（第二轮事故的教训）：
               *   未选中 + hover → 只放大 scale(1.02)     （O134 既有行为）
               *   选中          → 只上浮 translateY(-3px) + 阴影
               *   选中 + hover  → 放大 + 上浮（叠加，仍可区分）
               * 全部由 React 计算，⛔ 不再 onMouseEnter 手改 style（会残留）。 */
              transform: active
                ? (hovered ? 'scale(1.02) translateY(-3px)' : 'translateY(-3px)')
                : (hovered ? 'scale(1.02)' : 'none'),
              /* 选中阴影：**向上扩散为主**（`0 -1px 14px`），向下只有 2px+5px≈7px。
               * 这样卡片可以贴住底边（网格底部 padding=0），阴影也不会伸进
               * composerSeat 底部那条 36px 白色渐变带里被盖住。 */
              boxShadow: active
                ? '0 -1px 14px rgba(0, 0, 0, 0.12), 0 2px 5px rgba(0, 0, 0, 0.07)'
                : 'none',
            }}
            onMouseEnter={() => { setHoveredId(item.id) }}
            onMouseLeave={() => { setHoveredId(null) }}
          >
            <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
              <span style={{ fontWeight: 600, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.displayName ?? item.name}</span>
              <span style={{
                fontSize: 11, color: 'var(--dsw-alias-label-tertiary, #999)',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>{item.displayTagline ?? item.tagline}</span>
            </span>
            <span style={{ position: 'relative', width: 58, height: 52, flexShrink: 0 }} aria-hidden="true">
              <img
                src={stackMate.cover}
                alt=""
                loading="lazy"
                style={{
                  position: 'absolute', right: 0, top: 4, width: 40, height: 44,
                  borderRadius: 8, objectFit: 'cover', objectPosition: stackMate.pos,
                  transform: 'rotate(6deg)', border: '2px solid var(--dsw-alias-bg-layer-1, #fff)',
                }}
                onError={(event) => {
                  const fallback = (stackMate as { coverFallback?: string }).coverFallback
                  if (fallback !== undefined && event.currentTarget.src !== fallback) event.currentTarget.src = fallback
                }}
              />
              <img
                src={item.cover}
                alt=""
                loading="lazy"
                style={{
                  position: 'absolute', left: 0, top: 0, width: 40, height: 44,
                  borderRadius: 8, objectFit: 'cover', objectPosition: item.pos,
                  border: '2px solid var(--dsw-alias-bg-layer-1, #fff)',
                  boxShadow: '0 2px 6px rgba(0,0,0,0.10)',
                }}
                onError={(event) => {
                  const fallback = (item as { coverFallback?: string }).coverFallback
                  if (fallback !== undefined && event.currentTarget.src !== fallback) event.currentTarget.src = fallback
                }}
              />
            </span>
          </button>
        )
      })}
    </div>
  )
}
