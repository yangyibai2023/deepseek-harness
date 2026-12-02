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

export type HeroCategory = 'all' | 'copy' | 'image' | 'video' | 'ops' | 'marketing'

/* 2026-11-28（用户六次修正）：去彩色 logo（太抢眼）——六个单色线性图标
 * （currentColor，与 DSH 原生 Outline 图标同视觉语言）。 */
const artSvg = { fill: 'none', viewBox: '0 0 36 36' } as const
const S = { stroke: 'currentColor', strokeWidth: 2.4, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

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

const CATEGORIES: Array<{ id: HeroCategory; label: string; short: string; Art: () => ReactNode }> = [
  { id: 'all', label: '全能创作', short: '全能', Art: ArtAll },
  { id: 'copy', label: '文案编写', short: '文案', Art: ArtCopy },
  { id: 'image', label: '图片生成', short: '图片', Art: ArtImage },
  { id: 'video', label: '视频创作', short: '视频', Art: ArtVideo },
  { id: 'ops', label: '账号运营', short: '账号', Art: ArtOps },
  { id: 'marketing', label: '营销策略', short: '营销', Art: ArtMarketing },
]

const CATEGORY_SOURCES: Record<Exclude<HeroCategory, 'all' | 'ops'>, string[]> = {
  copy: ['文案与 SEO', '品牌与人群'],
  image: ['电商图片创作', '商品详情页'],
  video: ['UGC 广告', '视频创意模板'],
  marketing: ['创意洞察', '广告投放'],
}

/* 2026-11-28（用户定稿）：全能创作=八个产品级入口（自定义名称/简介），
 * refId 指向目录里最接近的模板——取封面（叠图装饰）与 skill（点击打开
 * 对应工作台）；PPT 暂无模板，点击走插入指令（chatOnly）。 */
/* O134 十五轮（用户拍板）：压缩态（创作工作台打开）卡名=两字缩写+图。 */
const HERO_ALL_ITEMS: Array<{ name: string; short: string; tagline: string; refId: string; chatOnly?: boolean }> = [
  { name: '爆款视频复刻', short: '爆款', tagline: '对标爆款，逐镜复刻', refId: 'skill-test-41-baokuan-1bi1-duibiao-fuke' },
  { name: '口播视频制作', short: '口播', tagline: '真人感口播，一键成片', refId: 'skill-test-38-jimeng-zixuan-changjing-koubo' },
  { name: '带货视频制作', short: '带货', tagline: 'UGC 带货，脚本到成片', refId: 'yj-301-original-ugc' },
  { name: 'Vlog 视频制作', short: 'Vlog', tagline: '生活记录，电影感剪辑', refId: 'skill-test-05-shenghuo-weijuchang' },
  { name: '小红书图文生成', short: '小红', tagline: '种草图文，爆款排版', refId: 'skill-test-03-tandian-daka-zhongcao' },
  { name: '电商图片制作', short: '电商', tagline: '主图详情，整套出图', refId: 'yj-401-original-main-detail' },
  { name: '海报图片制作', short: '海报', tagline: '营销海报，品牌质感', refId: 'yj-401-commercial-poster' },
  { name: 'PPT 一键生成', short: 'PPT', tagline: '一句话生成演示文稿', refId: 'yj-402-white-background-main', chatOnly: true },
]

type ResolvedHeroItem = typeof VIDEO_CATALOG[number] & {
  displayName: string
  shortName: string
  displayTagline: string
  chatOnly?: boolean
}

function resolveHeroItem(entry: typeof HERO_ALL_ITEMS[number]): ResolvedHeroItem {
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

type HeroCardItem = typeof VIDEO_CATALOG[number] & { displayName?: string; shortName?: string; displayTagline?: string; chatOnly?: boolean }

/* ⭐O207（2026-12-03）：卡片 displayName → agentId 的**模块级唯一表**。
 *
 * 原先这张表在 `openTemplatePanel` 里内联定义；O207 加选中态时又要用一次，
 * 若各写一份就会出现「点了是海报、高亮在别处」的不一致。提到模块级后：
 *   · 点卡路径（openTemplatePanel）与选中态判定（isCardActive）共用同一口径
 *   · 新增模板只改这里一处
 *
 * key 必须是 `HERO_ALL_ITEMS[].name` / resolveHeroItem 赋的 displayName **原文**
 * （⛔ 不用 item.id —— 它来自 VIDEO_CATALOG 解析结果，实测与 refId 不一致；
 *  Vlog 那条连空格都不能少，见下方注释）。爆款卡不在此表：它由 id 含 baokuan
 * 单独判定，同样见下。 */
const AGENT_READY_BY_CARD: Readonly<Record<string, string>> = {
  海报图片制作: 'poster',
  /* O175cn：带货视频（第 3 个模板 Agent，视频类第 2 个）。 */
  带货视频制作: 'daohuo',
  /* O175cr：口播视频（第 4 个模板）。 */
  口播视频制作: 'koubo',
  /* O175cs：Vlog（Vox 风格信息解说）。
   * ⚠️O176d（1202 真机实测）：key 必须与 `HERO_ALL_ITEMS[].name` **逐字符**
   * 相同——原来写的 `Vlog视频制作`（无空格），而卡片 name 是 `Vlog 视频制作`
   * （**带空格**）→ 查表落空 → 落到「旧模板工作台」分支 → 点 Vlog 卡打开的是
   * 「生活微剧场」经典表单，不是 VlogWizard。 */
  'Vlog 视频制作': 'vlog',
  /* O175ct：电商图片（七种模式）。 */
  电商图片制作: 'dianshang',
  /* O175cu：小红书图文（文案是主角）。 */
  小红书图文生成: 'xiaohongshu',
  /* O175cv：PPT 一键生成（大纲先行确认）。 */
  'PPT 一键生成': 'ppt',
}

function itemsFor(category: HeroCategory): HeroCardItem[] {
  if (category === 'all') return mixedSelection()
  if (category === 'ops') return []
  const sources = CATEGORY_SOURCES[category]
  return VIDEO_CATALOG.filter(item => sources.includes(item.category)).slice(0, 8)
}

/* ── 按钮条（输入框上方，小灰条横排） ─────────────────────────────────── */

/* 2026-11-28（用户六次修正）：整体收进一个大胶囊容器（WorkBuddy 形态）——
 * 灰底长胶囊内嵌选项，选中项=白底小胶囊浮起+微阴影。 */
const barStyle: CSSProperties = {
  /* O134 十七轮（用户拍板）：胶囊 width=输入框宽后药丸**分布两端顶满**——
   * 首末贴胶囊内缘、中间等距（space-between），不再两侧留白。gap 仅作
   * 换行兜底的最小间距。 */
  display: 'inline-flex', gap: 2, flexWrap: 'wrap', justifyContent: 'space-between',
  margin: '14px auto 10px',
  /* O134（2026-11-28 用户六次拍板）：全页灰色统一——胶囊底/托盘底/侧栏底
   * 同一个 token（--dsw-specific-sidebar-fill），不再各调各的 rgba。 */
  background: 'var(--dsw-specific-sidebar-fill, #f9fafb)',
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
        {CATEGORIES.map(({ id, label, short, Art }) => {
          const active = selected === id
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => { onSelect(id) }}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 6,
                border: 'none',
                background: active ? 'var(--dsw-alias-bg-layer-1, #fff)' : 'transparent',
                color: active ? 'var(--dsw-alias-label-primary, #1a1a1a)' : 'var(--dsw-alias-label-secondary, #666)',
                /* O134 十六轮：压缩态药丸收窄（6/9 vs 完整态 8/13）——挤压态
                 * 一排 6 颗正好放下（16 轮实锤：8/13 在 413px 里换行）。 */
                borderRadius: 999, padding: compact ? '6px 9px' : '8px 13px', fontSize: 13, cursor: 'pointer',
                transition: 'background 0.15s ease, box-shadow 0.15s ease, color 0.15s ease',
                boxShadow: active ? '0 1px 4px rgba(0,0,0,0.10)' : 'none',
              }}
              onMouseEnter={(e) => { if (!active) e.currentTarget.style.color = 'var(--dsw-alias-label-primary, #1a1a1a)' }}
              onMouseLeave={(e) => { if (!active) e.currentTarget.style.color = 'var(--dsw-alias-label-secondary, #666)' }}
            >
              <Art />
              <span style={{ fontWeight: active ? 600 : 400 }}>{compact ? short : label}</span>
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

  /* ⭐O207（2026-12-03 用户令）：模板卡选中态。
   *
   * 用户原话：「当我点击某一个模板时，会打开右侧的创作工作台。我希望在聊天框
   * 下方的模板区域，点击时应该有一个选中态，这样才能知道我选中了哪个。……
   * 不希望这个设计太复杂……我希望它是悬浮起来的效果。不用太突出，但一定要
   * 能看出来是选中了它。」
   *
   * ⭐用户补充（同日）：「只有当前我选中的时候是这样重启。比如说你关掉再重启，
   * 不需要看选中啊。」→ **不跨重启持久化**，纯当前页面生命周期状态。
   * 因此初始值固定为空串，**不读 sessionStorage**；组件重挂载自然清空。
   *
   * ## 为什么用 agentId 而不是卡自己的 id
   * 「选中」的语义是「右侧工作台此刻在用这个模板」。权威信号是 ConsoleBody
   * 广播的 agentId（O206 建立），它已包含「打开/切换/关闭」全部状态。
   * 若用卡片 id，则点完再关掉右栏，卡片仍是选中态 —— 与实际不符。
   *
   * ## 悬浮效果的克制参数（用户要求「不用太突出」）
   * 底色保持卡片原色（不动）、仅加：上移 1px + 阴影 + 1px 描边。
   * 不放大、不变色 —— 与 hover（底色加深 + scale 1.02）能区分但同级强度。 */
  const [activeAgent, setActiveAgent] = useState<string>('')
  useEffect(() => {
    const onChanged = (e: Event): void => {
      const id = (e as CustomEvent<{ agentId?: unknown }>).detail?.agentId
      setActiveAgent(typeof id === 'string' ? id : '')
    }
    const onClosed = (): void => { setActiveAgent('') }
    window.addEventListener('hl:console-agent-changed', onChanged)
    /* 右栏关闭/收起时清掉选中态 —— 否则「工作台已关」与「卡还高亮」自相矛盾。 */
    window.addEventListener('hl:close-console', onClosed)
    window.addEventListener('hl:collapse-console', onClosed)
    return () => {
      window.removeEventListener('hl:console-agent-changed', onChanged)
      window.removeEventListener('hl:close-console', onClosed)
      window.removeEventListener('hl:collapse-console', onClosed)
    }
  }, [])

  /** 该卡片是否对应 activeAgent（与 openTemplatePanel 的匹配口径一致）。 */
  const isCardActive = (item: HeroCardItem): boolean => {
    if (activeAgent === '') return false
    if (String(item.id ?? '').includes('baokuan') || item.name === '爆款视频复刻') {
      return activeAgent === 'replication'
    }
    const key = item.displayName ?? item.name ?? ''
    return AGENT_READY_BY_CARD[key] === activeAgent
  }

  const openTemplatePanel = (item: HeroCardItem): void => {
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
    if (String(item.id ?? '').includes('baokuan') || item.name === '爆款视频复刻') {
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
     * （点「海报图片制作」时拿到的是 yj-401-original-main-detail 的 schema）。
     * displayName 是 resolveHeroItem 直接赋的 `entry.name`，是唯一稳定锚点。 */
    const AGENT_READY = AGENT_READY_BY_CARD
    const agentKey = item.displayName ?? item.name ?? ''
    const agentId = AGENT_READY[agentKey]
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

  if (category === 'ops') {
    return (
      <div style={{
        display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, padding: '8px 0 2px',
        width: 'min(var(--dsh-composer-card-max-width, 100%), 100%)', margin: '0 auto',
      }}>
        {['对标监控', '选题池', '发布排期'].map(label => (
          <div key={label} style={{
            height: 88, borderRadius: 12, border: '1px dashed var(--dsw-alias-border-l1, #ddd)',
            padding: '0 14px', color: 'var(--dsw-alias-label-tertiary, #999)', fontSize: 12,
            display: 'flex', flexDirection: 'column', gap: 2, justifyContent: 'center',
          }}>
            <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--dsw-alias-label-secondary, #666)' }}>{label}</span>
            <span>内容筹备中——先在「运营面板」使用</span>
          </div>
        ))}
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
      display: 'grid', gridTemplateColumns: compact ? 'repeat(2, 1fr)' : 'repeat(4, 1fr)', gap: 10,
      padding: '0 0 2px',
      width: 'min(var(--dsh-composer-card-max-width, 100%), calc(100% - 32px))',
      /* O149（2026-11-29 用户：「模板和输入框下方没有缝，被灰条挡住融合到
       * 一块儿了，需要分开」）：压缩态上间距 18→32——托盘灰与卡片浅灰同为
       * 低对比灰，18px 在视觉上糊成一片；32px 才读得出"两层分开"。
       * 完整态保持 56（用户已验收形态不动）。 */
      margin: compact ? '20px auto 0' : '56px auto 0',
      /* O151（1129 用户：「不要融合就行」）：压缩态模板区**自身可滚 + 限高**——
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
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => { openTemplatePanel(item) }}
            /* O207：选中态。语义=「右侧工作台此刻在用这个模板」，
             * 由 ConsoleBody 广播的 agentId 驱动（不跨重启持久化）。 */
            data-hl-template-active={isCardActive(item) ? '1' : undefined}
            aria-pressed={isCardActive(item)}
            style={{
              /* O138：压缩态（2 列×4 排）卡高 76→64——4 排共省 48px，
               * 让第 4 排与下边缘留出边距；完整态保持 76。 */
              height: compact ? 64 : 76, borderRadius: 14,
              /* O134（2026-11-28 用户拍板）：模板卡底色与全页灰统一
               * （--dsw-specific-sidebar-fill，同胶囊/托盘/侧栏）。 */
              background: 'var(--dsw-specific-sidebar-fill, #f9fafb)', cursor: 'pointer',
              padding: '0 10px 0 14px', textAlign: 'left', color: 'inherit',
              display: 'flex', alignItems: 'center', gap: 8, overflow: 'hidden',
              /* O134 十二轮（用户拍板）：悬浮除底色加深外**轻微放大**
               * （scale 1.02，动态交互感）；transform+底色同一过渡节拍。
               * O207：box-shadow / border-color 一并纳入过渡，选中态才不跳。 */
              transition: 'background 0.15s ease, transform 0.18s ease, box-shadow 0.18s ease, border-color 0.18s ease',
              willChange: 'transform',
              /* ⭐O207 选中态（用户：「悬浮起来的效果，不用太突出，但一定要能
               * 看出来」）：上移 1px + 柔和阴影 + 1px 描边。
               * ⛔ 不放大、不改底色 —— 与 hover（底色加深 + scale 1.02）
               *    强度同级但形态不同，两者叠加也不会糊成一片。 */
              ...(isCardActive(item)
                ? {
                    border: '1px solid var(--dsw-alias-interactive-border, rgba(0, 0, 0, 0.12))',
                    transform: 'translateY(-1px)',
                    boxShadow: '0 4px 12px rgba(0, 0, 0, 0.10)',
                  }
                : { border: '1px solid transparent' }),
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06))'
              e.currentTarget.style.transform = 'scale(1.02) translateY(-1px)'
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'var(--dsw-specific-sidebar-fill, #f9fafb)'
              /* ⭐O207 关键：离开时恢复到「选中态」而不是「默认态」——
               * 否则鼠标划过选中卡再移开，卡就掉回未选中的平板样子。 */
              e.currentTarget.style.transform = isCardActive(item) ? 'translateY(-1px)' : 'scale(1)'
            }}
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
