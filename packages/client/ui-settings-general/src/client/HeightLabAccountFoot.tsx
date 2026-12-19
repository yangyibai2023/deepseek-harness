/**
 * HeightLab：侧栏底部账户行（0.4.1 布局，0.2.1 launcher 座位承载）。
 *
 * 账户入口（头像+用户名）点击弹出「账户 / 设置」原生菜单——设置齿轮不再
 * 单独占位（0.3.x 起的产品形态）；右侧为通知铃铛（未读绿点）与连接手机
 * 占位。连接指示与桌面更新指示由 shell 的 triggerRow 原生提供（紧随本行）。
 * 面板打开走 owner 注入的 openSettings；定位分区走 hl:open-settings-section
 * 窗口事件（SettingsRoot 监听）。
 */
import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { PlanUpgrade } from './PlanUpgrade.tsx'
import { TierBadge } from './TierBadge.tsx'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import { IconCloseOutlineRegular, IconSettingsOutlineMedium, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import css from './SettingsRoot.module.css'

/** Launcher seat props: geometry + shell-owned settings actions. */
export type HeightLabAccountFootProps = PropsRuntime<'settings.launcher'>

interface AnnouncementItem {
  id: number
  title: string
  content: string
  published_at: number | null
  read: boolean
}

function formatAnnouncementTime(ts: number | null): string {
  if (!ts) return ''
  return new Date(ts * 1000).toLocaleString('zh-CN', { hour12: false })
}

/**
 * ds-bot 的 surface（`bot` = 团队、`agent` = 个人）存在 localStorage。
 * 插件不在场时按个人模式处理（不显示团队专属入口）。
 */
function readTeamSurface(): boolean {
  try {
    return window.localStorage.getItem('ds-bot:surface') === 'bot'
  } catch {
    return false
  }
}

/** HeightLab：公告通知中心（铃铛绿点 + 原生时间线弹窗）。 */
function AnnouncementCenter({
  open,
  items,
  loading,
  onClose,
}: {
  open: boolean
  items: readonly AnnouncementItem[]
  loading: boolean
  onClose: () => void
}) {
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('keydown', onKeyDown) }
  }, [open, onClose])

  if (!open) return null
  return (
    <div className={css.announceOverlay} role="presentation">
      <div className={css.announceMask} aria-hidden="true" onClick={onClose} />
      <div className={css.announcePanel} role="dialog" aria-modal="true" aria-labelledby="hl-announcement-title">
        <div className={css.announceHeader}>
          <span className={css.announceTitle} id="hl-announcement-title">公告</span>
          <button type="button" className={css.announceClose} onClick={onClose} aria-label="关闭公告">
            <IconCloseOutlineRegular size={14} />
          </button>
        </div>
        <div className={css.announceList}>
          {loading ? (
            <div className={css.announceEmpty}>加载中…</div>
          ) : items.length === 0 ? (
            <div className={css.announceEmpty}>暂无公告</div>
          ) : (
            items.map(item => (
              <div key={item.id} className={css.announceItem}>
                <div className={css.announceItemHead}>
                  <span className={css.announceItemTitle}>{item.title}</span>
                  {!item.read && <span className={css.announceDot} />}
                </div>
                {item.content && <div className={css.announceContent}>{item.content}</div>}
                <div className={css.announceTime}>{formatAnnouncementTime(item.published_at)}</div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * 用户可见积分的换算口径（2026-12-17 O513 收尾）：一律读网关
 * `/api/commercial/credits/overview` 的 `displayTotalUnits`（planCatalog 单一权威，
 * C=1000：¥1=1000 展示积分）。⛔ 客户端不再自带旧换算常数。
 */

/** 2026-10-27（1024-A7 用户拍板）：「更多能力」按钮全部隐藏，暂不启用；
 *  后期可能启用——改回 true 即整体恢复（渲染代码保留在原位）。 */
const SHOW_MORE_PLUGINS = false

/**
 * 2026-11-25（用户澄清后定稿）：**连接手机 = 账户行原生按钮（通知左侧）**，
 * 必须显示。
 *
 * 案情修正：用户报「连接手机按钮那个插件隐藏了又出来了」，指的是
 * dsh-pocket-glide 插件浏览器半区自己注册的侧栏 footer「Pocket」入口
 * （0.5.8 热修随包预置带来的副作用，0.5.7 没有它）；而不是本按钮。
 * 我此前误判成隐藏本按钮 —— 方向反了，已在本日事故日志里复盘。
 *
 * 本按钮派发 hl:open-pocket；插件的模态监听该事件（2026-11-25 补上的
 * 监听，此前事件无人消费、按钮是死键）。插件自己的侧栏入口已在插件
 * client 里 gate 掉（见 verify-pocket-entry 门禁）。
 */
const SHOW_PHONE_BUTTON = true

/** HeightLab：账户余额（/hl/balance 的形状，只取展示需要的字段）。 */
interface BalanceInfo {
  balance: number
  unit?: string | undefined
  creditsPerCny?: number | undefined
}

/**
 * 账户下拉面板（2026-10-20 用户拍板）。
 *
 * 参照 WorkBuddy 的账户弹层，但**只保留必要项**（用户明确「不用多加其他，
 * 点进设置里就全有了」）：
 *   1. 头像 + 用户名
 *   2. 积分余额 + 「充值」
 *   2.5 主题（O603 用户令：打开主题管理弹窗）
 *   3. 设置（进设置页）
 *   4. 退出登录
 *
 * 为什么不用 primitives 的 Menu：它只接受一维 label/icon 条目，放不下
 * 头像行与余额块。这里自绘一个 popover，但沿用站点既有的层级与视觉 token
 * （--dsw-alias-*），所以看起来仍是原生的一部分。
 */
function AccountMenu({
  open,
  account,
  balance,
  balanceLoading,
  creditsInfo,
  onClose,
  onOpenSettings,
  onRecharge, // 2026-11-01：升级套餐入口移至「会员等级」行（跳设置-套餐与积分）

  onSignOut,
  signingOut,
  signOutError,
}: {
  open: boolean
  account: { name?: string; username?: string; email?: string; avatar?: string } | null
  balance: BalanceInfo | null
  balanceLoading: boolean
  creditsInfo: { tierLabel?: string | undefined; canBuyBooster: boolean; totalUnits?: number; displayTotalUnits?: number } | null
  onClose: () => void
  onOpenSettings: () => void
  onRecharge: () => void
  onSignOut: () => void
  signingOut: boolean
  signOutError: string | undefined
}) {
  // 2026-11-01：未购套餐时加油包灰置（悬浮提示），会员可点进设置购买。
  void onRecharge
  void balance
  void balanceLoading
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    const onPointerDown = (e: MouseEvent): void => {
      const target = e.target as HTMLElement | null
      // 点在面板内或触发按钮上都不关闭（按钮自己管开关）。
      if (target?.closest('[data-hl-account-menu]') !== null) return
      if (target?.closest('[data-hl-account-trigger]') !== null) return
      onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('mousedown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('mousedown', onPointerDown)
    }
  }, [open, onClose])

  /* ── 定位：贴在侧栏内，不许超出（2026-10-20 用户实测「溢出了」）──────────
   * 起因：面板原先 `position: absolute` 挂在触发按钮的包层里（包层只有按钮
   * 那么宽），而 `width: 268` 又没算 padding/border → 实际 281px。侧栏内容
   * 右边缘只到 274，于是右侧溢出 21px，压到主区上。
   *
   * 现在改成 `position: fixed` + 打开时实测侧栏矩形：
   *   · 宽度 = min(268, 侧栏可用宽 - 12)，**只缩面板、不动侧栏**
   *   · 水平居中于侧栏（而不是按钮）
   *   · 底边贴触发按钮上沿 8px
   * 折叠成图标轨（宽 < 150）时不居中，改为左贴 8px 并给一个可读宽度。
   * resize 时重量一次；侧栏展开/折叠会触发 resize，因此能跟上。 */
  const [pos, setPos] = useState<{ left: number; bottom: number; width: number } | null>(null)
  useLayoutEffect(() => {
    if (!open) return
    const measure = (): void => {
      const trigger = document.querySelector('[data-hl-account-trigger]')
      if (trigger === null) return
      const tb = trigger.getBoundingClientRect()
      /* 向上找「侧栏级」的祖先：宽度明显大于按钮、又不是整页。 */
      let el: HTMLElement | null = trigger.parentElement
      let anchor = tb
      while (el !== null && el !== document.body) {
        const box = el.getBoundingClientRect()
        if (box.width >= 150 && box.width <= 460) { anchor = box; break }
        el = el.parentElement
      }
      const rail = anchor.width < 150
      /* 两种形态的约束不同：
       *   · 展开态：2026-11-07 用户拍板——面板必须**收在侧栏内**（不越过侧栏
       *     右缘），同时不得挤压行内文字。侧栏默认 280px（ui-layout
       *     SIDEBAR_DEFAULT），面板取「侧栏宽 - 12」= 268，内容区 248px；
       *     而行内固定内容只需 ~198px（图标16+gap30+标签52+数字68+箭头12+
       *     padding20），余量充足 → 单行不折行（nowrap 兜底）。
       *     下限 210 是硬保护：任何窄侧栏下也不低于行内需求。
       *   · 折叠态（图标轨 56）：轨道装不下面板，弹层浮在主区上是正常的，
       *     但必须夹在视口内，且左边不越过轨道。 */
      const width = rail
        ? Math.min(268, window.innerWidth - 24)
        : Math.min(268, Math.max(210, Math.round(anchor.width) - 12))
      const left = rail
        ? Math.round(Math.min(Math.max(8, anchor.left + 4), window.innerWidth - width - 8))
        : Math.round(anchor.left + Math.max(6, (anchor.width - width) / 2))
      setPos({ left, bottom: Math.round(window.innerHeight - tb.top + 8), width })
    }
    measure()
    window.addEventListener('resize', measure)
    return () => { window.removeEventListener('resize', measure) }
  }, [open])

  if (!open) return null

  const displayName = account?.username || account?.name || account?.email || '账户'
  const initial = displayName.charAt(0).toUpperCase() || 'H'
  /* ⚠️ /hl/balance 的 `balance` 是**内部 token 计数**（实测 113,621,497），
   * 不是给用户看的积分。设置页里的换算口径是：
   *   cny = balance / creditsPerCny；displayCredits = cny × DISPLAY_CREDITS_PER_CNY
   * 这里沿用同一口径，否则面板会显示一个七位数的天文数字（实测踩到）。
   * 2026-10-19 上线审计 P1-10：换算率缺失时**不再回退原始值**——那会把
   * 内部单位当人民币，放大 7 万倍且让低余额提醒永不触发。改为显示「—」。 */
  const itemStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    width: '100%',
    height: 36,
    padding: '0 10px',
    border: 0,
    borderRadius: 8,
    background: 'transparent',
    color: 'var(--dsw-alias-label-primary)',
    fontFamily: 'inherit',
    fontSize: 13,
    textAlign: 'left',
    cursor: 'pointer',
  }
  const hoverIn = (e: React.MouseEvent<HTMLButtonElement>): void => {
    e.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover)'
  }
  const hoverOut = (e: React.MouseEvent<HTMLButtonElement>): void => {
    e.currentTarget.style.background = 'transparent'
  }

  return (
    <div
      data-hl-account-menu=""
      role="dialog"
      aria-label="账户"
      style={{
        /* fixed + 打开时实测（见组件顶部 useLayoutEffect）：贴着侧栏内沿，
         * 不越界也不改侧栏宽度。box-sizing 必须 border-box，否则
         * width 不含 padding/border，实测会多出 13px 又溢出。 */
        position: 'fixed',
        boxSizing: 'border-box',
        ...(pos === null
          ? { visibility: 'hidden' as const, left: 8, bottom: 8, width: 260 }
          : { left: pos.left, bottom: pos.bottom, width: pos.width }),
        zIndex: 1200,
        padding: 6,
        borderRadius: 14,
        border: '0.5px solid var(--dsw-alias-border-l2)',
        /* O603：原 --dsw-specific-input-major 在主题皮肤下是 rgba(...,0.075) 近透明，
         * 导致弹框文字叠在侧栏上。改用不透明层底色（主题 token 随皮肤变化）。 */
        background: 'var(--dsw-alias-bg-layer-1, var(--dsw-specific-input-major))',
        boxShadow: '0 12px 34px rgba(0,0,0,0.28)',
      }}
    >
      {/* ① 用户名/头像/邮箱（2026-11-01 复测：整块可点 → 设置-个人资料；原单独「个人资料」行已删） */}
      <button
        type="button"
        onClick={() => { onClose(); window.dispatchEvent(new CustomEvent('hl:open-settings-section', { detail: { section: 'heightlab-account' } })) }}
        style={{
          display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px 10px',
          border: 0, borderRadius: 10, background: 'transparent', cursor: 'pointer',
          width: '100%', textAlign: 'left', fontFamily: 'inherit',
        }}
      >
        {account?.avatar
          ? (
            <img
              src={account.avatar}
              alt=""
              style={{ width: 34, height: 34, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }}
            />
          )
          : (
            <span
              style={{
                width: 34,
                height: 34,
                borderRadius: '50%',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 14,
                fontWeight: 600,
                background: 'var(--dsw-alias-bg-layer-3)',
                color: 'var(--dsw-alias-label-secondary)',
                flexShrink: 0,
              }}
            >
              {initial}
            </span>
          )}
        <div style={{ minWidth: 0, flex: 1 }}>
          <div
            style={{
              fontSize: 14,
              fontWeight: 600,
              color: 'var(--dsw-alias-label-primary)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {displayName}
          </div>
          {account?.email && account.email !== displayName
            ? (
              <div
                style={{
                  fontSize: 11.5,
                  color: 'var(--dsw-alias-label-tertiary)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {account.email}
              </div>
            )
            : null}
        </div>
      </button>

      {/* ② 会员等级 / 积分余额 / 个人资料——三行独立可点（2026-11-01 对标千问办公：
          每行点开设置并定位到对应一级菜单）。 */}
      <button
        type="button"
        style={itemStyle}
        onMouseEnter={hoverIn}
        onMouseLeave={hoverOut}
        onClick={() => { onClose(); window.dispatchEvent(new CustomEvent('hl:open-settings-section', { detail: { section: 'heightlab-plan-credits' } })) }}
      >
        <svg viewBox="0 0 16 16" width={16} height={16} fill="none" aria-hidden>
          <path d="M2.5 11.5 2 5l3.4 2.6L8 3.5l2.6 4.1L14 5l-.5 6.5z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M3.5 13.5h9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
        <span style={{ flex: 1, whiteSpace: 'nowrap' }}>会员等级</span>
        {/* FIX-23（0.5.5）：credits 没拿到时传 undefined → TierBadge 未知态灰「—」，
            不再把「体验版」当兜底（旗舰账号被误显示体验版的事故根因）。 */}
        <TierBadge tierLabel={creditsInfo?.tierLabel} />
        <span style={{ color: 'var(--dsw-alias-label-tertiary)', fontSize: 12 }}>›</span>
      </button>
      <button
        type="button"
        style={itemStyle}
        onMouseEnter={hoverIn}
        onMouseLeave={hoverOut}
        onClick={() => { onClose(); window.dispatchEvent(new CustomEvent('hl:open-settings-section', { detail: { section: 'heightlab-plan-credits' } })) }}
      >
        <svg viewBox="0 0 16 16" width={16} height={16} fill="none" aria-hidden>
          <path d="M8 1.8 9.7 6l4.5.4-3.4 3 1 4.4L8 11.5l-3.8 2.3 1-4.4-3.4-3L6.3 6z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
        </svg>
        {/* 2026-11-07 用户铁令：标签与余额**严禁两行**。nowrap + 面板加宽双保险。 */}
        <span style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>积分余额</span>
        <span style={{ fontSize: 13, fontWeight: 600, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          {balanceLoading || creditsInfo === null ? '—' : creditsInfo.displayTotalUnits !== undefined ? creditsInfo.displayTotalUnits.toLocaleString('zh-CN') : '—'}
        </span>
        <span style={{ color: 'var(--dsw-alias-label-tertiary)', fontSize: 12 }}>›</span>
      </button>
      <div style={{ height: 1, margin: '2px 6px 4px', background: 'var(--dsw-alias-border-l2)' }} />

      {/* ③ 主题（O603，1220 用户令）：在头像弹出框内加「主题」行，打开主题管理弹窗 */}
      <button
        type="button"
        data-hl-theme-row=""
        style={itemStyle}
        onMouseEnter={hoverIn}
        onMouseLeave={hoverOut}
        onClick={() => {
          onClose()
          window.dispatchEvent(new CustomEvent('hl:open-theme-modal'))
        }}
      >
        <svg viewBox="0 0 16 16" width={16} height={16} fill="none" aria-hidden>
          <path d="M8 1.8a6.2 6.2 0 1 0 0 12.4c.9 0 1.5-.7 1.5-1.5 0-.4-.2-.8-.4-1.1-.2-.3-.4-.6-.4-1 0-.8.7-1.4 1.5-1.4h1.3a3.5 3.5 0 0 0 3.5-3.5c0-2.5-2.9-3.9-5.5-3.9Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
          <circle cx="5.2" cy="7.6" r=".9" fill="currentColor" />
          <circle cx="7.2" cy="4.9" r=".9" fill="currentColor" />
          <circle cx="10" cy="5.1" r=".9" fill="currentColor" />
        </svg>
        <span style={{ flex: 1, whiteSpace: 'nowrap' }}>主题</span>
        <span style={{ color: 'var(--dsw-alias-label-tertiary)', fontSize: 12 }}>›</span>
      </button>

      {/* ③ 设置 */}
      <button
        type="button"
        style={itemStyle}
        onMouseEnter={hoverIn}
        onMouseLeave={hoverOut}
        onClick={() => { onClose(); onOpenSettings() }}
      >
        <IconSettingsOutlineMedium size={16} />
        <span>设置</span>
      </button>

      {/* ④ 退出登录 */}
      <button
        type="button"
        style={{ ...itemStyle, color: 'var(--dsw-alias-label-secondary)' }}
        onMouseEnter={hoverIn}
        onMouseLeave={hoverOut}
        disabled={signingOut}
        onClick={onSignOut}
      >
        <svg viewBox="0 0 16 16" width={16} height={16} fill="none" aria-hidden>
          <path d="M6.2 2.6H3.4a1.2 1.2 0 0 0-1.2 1.2v8.4a1.2 1.2 0 0 0 1.2 1.2h2.8" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          <path d="M10.2 5.2 13 8l-2.8 2.8M13 8H6.4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span>{signingOut ? '正在退出…' : '退出登录'}</span>
      </button>
      {/* L4-B7（0.5.7）：退出失败显性化——不再默默跳转导致下次免密进旧账号。 */}
      {signOutError !== undefined && (
        <div role="alert" style={{ margin: '4px 12px 10px', padding: '8px 10px', borderRadius: 8, background: 'rgba(255,77,79,0.08)', color: 'var(--dsw-alias-label-danger, #d4380d)', fontSize: 12, lineHeight: 1.5 }}>
          {signOutError}
        </div>
      )}
    </div>
  )
}

export function HeightLabAccountFoot({ wide, openSettings, statusIndicators }: HeightLabAccountFootProps) {
  // HeightLab：账户入口弹出「账户 / 设置」原生菜单（设置齿轮不再单独占位）。
  const [accountMenuOpen, setAccountMenuOpen] = useState(false)
  const [planUpgradeOpen, setPlanUpgradeOpen] = useState(false)
  const [account, setAccount] = useState<{ name?: string; username?: string; email?: string; avatar?: string } | null>(null)
  const [noticeOpen, setNoticeOpen] = useState(false)
  const [notices, setNotices] = useState<AnnouncementItem[]>([])
  const [noticesLoading, setNoticesLoading] = useState(false)
  // 用户 2026-10-19 拍板：「更多能力」图标只在团队模式出现——个人模式下方的
  // 能力入口用不到（能力/插件都在设置与侧栏面板里）。这里跟随 ds-bot 的
  // surface（它自己切换或我们的「个人|团队」切换都会写这个键）。
  const [teamSurface, setTeamSurface] = useState(readTeamSurface)
  // 套餐与积分（2026-11-01）：/hl/credits 桥代理；弹框展示会员档与总积分。
  // FIX-23（0.5.5）：tierLabel 允许 undefined（未知态），不再强转「体验版」——
  // 404（runtime 过旧）/401（未登录）/网络错一律显示「—」，不冒充真实档位。
  interface CreditsInfo { tierLabel?: string | undefined; canBuyBooster: boolean; totalUnits?: number; displayTotalUnits?: number }
  const [creditsOverview, setCreditsOverview] = useState<CreditsInfo | null>(null)
  useEffect(() => {
    let cancelled = false
    /* P0（2026-11-07 用户实测）：原实现只在弹框开合时拉一次、无轮询——聊天
     * 消耗后数字永远静止，用户误判「积分不扣」。改为：打开期间 15s 轮询 +
     * 监听聊天回合结算事件（hl:credits-dirty）立即刷新。扣费本身经服务器
     * New API used_quota 实证正常（用户账号已消耗 1.27 亿 units）。 */
    const loadCredits = (): void => {
      fetch('/hl/credits')
        .then(r => r.ok ? r.json() : null)
        .then((data: { tierLabel?: string; canBuyBooster?: boolean; totalUnits?: number; displayTotalUnits?: number } | null) => {
          if (cancelled || data === null) return
          const next: { tierLabel?: string | undefined; canBuyBooster: boolean; totalUnits?: number; displayTotalUnits?: number } = {
            tierLabel: typeof data.tierLabel === 'string' ? data.tierLabel : undefined,
            canBuyBooster: data.canBuyBooster === true,
          }
          if (typeof data.totalUnits === 'number') next.totalUnits = data.totalUnits
          if (typeof data.displayTotalUnits === 'number') next.displayTotalUnits = data.displayTotalUnits
          setCreditsOverview(next)
        })
        .catch(() => { /* 弹框回落未知态「—」（FIX-23） */ })
    }
    loadCredits()
    const pollId = window.setInterval(loadCredits, 15_000)
    const onDirty = (): void => { loadCredits() }
    window.addEventListener('hl:credits-dirty', onDirty)
    return () => { cancelled = true; window.clearInterval(pollId); window.removeEventListener('hl:credits-dirty', onDirty) }
  }, [accountMenuOpen])
  useEffect(() => {
    const id = window.setInterval(() => {
      const next = readTeamSurface()
      setTeamSurface(current => current === next ? current : next)
    }, 600)
    return () => { window.clearInterval(id) }
  }, [])

  const loadAccount = (): void => {
    fetch('/hl/me')
      .then(r => r.json().catch(() => ({})))
      .then((data: { name?: string; username?: string; email?: string; avatar?: string }) => {
        const next: { name?: string; username?: string; email?: string; avatar?: string } = {}
        if (typeof data.name === 'string' && data.name.trim() !== '') next.name = data.name.trim()
        if (typeof data.username === 'string' && data.username.trim() !== '') next.username = data.username.trim()
        if (typeof data.email === 'string' && data.email.trim() !== '') next.email = data.email.trim()
        if (typeof data.avatar === 'string' && data.avatar.trim() !== '') next.avatar = data.avatar.trim()
        setAccount(next)
      })
      .catch(() => { /* 保持默认「账户」 */ })
  }

  // 侧边栏账户入口显示当前登录用户（头像 + 用户名，无用户名显示邮箱）。
  useEffect(() => {
    loadAccount()
  }, [])

  // HeightLab：账户页保存资料后，左侧栏账户名立即同步（无需重启）。
  useEffect(() => {
    const refreshAccountName = (): void => {
      loadAccount()
    }
    window.addEventListener('hl:profile-updated', refreshAccountName)
    return () => { window.removeEventListener('hl:profile-updated', refreshAccountName) }
  }, [])

  // 公告：进入页面即拉取，随后每 60 秒轮询一次；切回前台也刷新。
  const refreshNotices = useCallback(async (): Promise<AnnouncementItem[] | null> => {
    try {
      const res = await fetch('/hl/announcements')
      const data = await res.json().catch(() => ({})) as { ok?: boolean; items?: AnnouncementItem[] }
      if (data.ok === true && Array.isArray(data.items)) {
        setNotices(data.items)
        return data.items
      }
    } catch {
      // 公告服务不可用时保持现状，不打扰用户。
    }
    return null
  }, [])

  useEffect(() => {
    void refreshNotices()
    const timer = window.setInterval(() => { void refreshNotices() }, 60_000)
    const onVisibility = (): void => {
      if (!document.hidden) void refreshNotices()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [refreshNotices])

  const openNotices = useCallback((): void => {
    setNoticeOpen(true)
    setNoticesLoading(true)
    void refreshNotices()
      .then((items) => {
        if (!items) return
        const unread = items.filter(item => !item.read)
        if (unread.length > 0) {
          for (const item of unread) {
            void fetch(`/hl/announcements/${item.id}/read`, { method: 'POST' }).catch(() => {})
          }
          setNotices(items.map(item => ({ ...item, read: true })))
        }
      })
      .finally(() => { setNoticesLoading(false) })
  }, [refreshNotices])

  const accountLabel = account?.username || account?.email || account?.name || '账户'
  const accountBadgeChar = ((): string => {
    if (account?.username) return account.username.charAt(0).toUpperCase()
    const email = account?.email || account?.name || ''
    const digits = email.match(/\d+/)
    return (digits ? digits[0] : email).charAt(0).toUpperCase() || 'H'
  })()

  /* ── 账户面板数据（2026-10-20）：余额 + 退出登录 ──────────────────────────
   * 余额只在面板打开时拉（避免侧栏常驻轮询），退出后刷新账户与余额。
   * 401（未登录/过期）不报错，面板显示「—」，避免登录前一片红。 */
  const [balance, setBalance] = useState<BalanceInfo | null>(null)
  const [balanceLoading, setBalanceLoading] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState<string | undefined>(undefined)

  const refreshBalance = useCallback((): void => {
    setBalanceLoading(true)
    fetch('/hl/balance', { cache: 'no-store' })
      .then(async (r) => {
        const data = await r.json().catch(() => ({})) as { ok?: boolean; balance?: number; unit?: string; creditsPerCny?: number }
        if (r.ok && data.ok === true && typeof data.balance === 'number') {
          setBalance({ balance: data.balance, unit: data.unit, creditsPerCny: data.creditsPerCny })
        } else {
          setBalance(null)
        }
      })
      .catch(() => { setBalance(null) })
      .finally(() => { setBalanceLoading(false) })
  }, [])

  useEffect(() => {
    if (!accountMenuOpen) return
    refreshBalance()
  }, [accountMenuOpen, refreshBalance])

  const signOut = useCallback((): void => {
    if (signingOut) return
    setSigningOut(true)
    /* 2026-11-03（0.5.3 批 3，B3+B4 修复）：
     * 必须等待 /hl/signout 响应完成——它会把 pending-logoff-url 落盘，
     * 壳的 wait_logto_signout 依赖这个文件来清除 Logto SSO 会话。
     * 如果立即跳转，/hl/signout 被中断，Logto SSO 会话清除失败，
     * 下次点击登录会免密复用旧账号（用户实测）。
     * 等待 /hl/signout 完成通常很快（<100ms），不阻塞体验。 */
    try {
      window.localStorage.removeItem('heightlab-token')
      window.localStorage.removeItem('heightlab-refresh-token')
      window.localStorage.removeItem('heightlab-account-token')
    } catch { /* 忽略 */ }
    /* 2026-11-05（0.5.5 深查 B7）：/hl/signout 失败被吞仍跳转 = pending-logoff-url
     * 不落盘 = 壳的 wait_logto_signout 无处可去 = Logto SSO 会话没清 =
     * 下次点登录**免密复用旧账号**（本文件上方注释记录过用户实测）。
     * 现在失败重试最多 3 次（间隔递增 0.6/1.2/1.8s，覆盖瞬时抖动与服务重启窗口），
     * 之后再跳转——此时至少给了服务端三次落盘机会。 */
    void (async () => {
      let signoutOk = false
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          const res = await fetch('/hl/signout', { method: 'POST' })
          if (res.ok) { signoutOk = true; break }
        } catch { /* 网络抖动，继续重试 */ }
        await new Promise((resolve) => { setTimeout(resolve, 600 * (attempt + 1)) })
      }
      /* L4-B7（0.5.7）：三次重试全败（如宿主正卡死）时，跳转会因 pending-logoff-url
       * 未落盘而复用旧账号（账号隔离事故）。此时不跳转，显示错误并保留重试入口——
       * 用户至少知道退出没成功，而不是以为已退出结果下次免密进了旧账号。 */
      if (!signoutOk) {
        setSigningOut(false)
        setSignOutError('退出登录失败：服务暂时不可用，账号未退出。请稍后重试；多次失败请重启应用后再试。')
        return
      }
      window.location.href = '/'
    })()
  }, [signingOut])

  // HeightLab：通知（铃铛）/ 连接手机（手机设备）占位图标，16px 与齿轮一致。
  const BellIcon = (): ReactNode => (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden>
      <path d="M8 1.8A5.4 5.4 0 0 1 13.4 7.2v2.6l1.4 2.5H1.2l1.4-2.5V7.2A5.4 5.4 0 0 1 8 1.8Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M5.8 13a2.2 2.2 0 0 0 4.4 0" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
  const PhoneIcon = (): ReactNode => (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden>
      <rect x="3.4" y="1.4" width="9.2" height="13.2" rx="2.2" stroke="currentColor" strokeWidth="1.2" />
      <path d="M6.6 11.9h2.8" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
  // HeightLab（2026-10-19 用户拍板）：ds-bot 底部「Connect plugins」收进这排
  // 图标里，改名「更多能力」，只留图标、无底色，位置在通知左侧，间距与
  // 通知/连接手机一致（由 `.accountActions` 的 gap 统一控制）。
  // 点击打开插件面板：layout 服务不在本组件注入面里，用窗口事件交给
  // SidebarRoot 的监听转给 ctx.layout.selectPanel('plugins')。
  // 图标几何按「与铃铛/手机同视觉尺寸」重画：原插头图形只占 viewBox 的
  // 6.8×11.6（宽 42%），看起来明显比铃铛小；现在铺到 9.2 宽，与手机图标一致。
  const PlugIcon = (): ReactNode => (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden>
      <path d="M5.6 1.7v3.3M10.4 1.7v3.3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M3.4 5h9.2v2.9a4.6 4.6 0 0 1-9.2 0V5Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M8 11.8v2.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )

  return (
    <>
      {/* HeightLab overlay (0.3.0): 账户入口，点击弹出「账户 / 设置」。 */}
      <div className={clsx(css.accountRow, !wide && css.accountRowRail)}>
        {/* 账户面板（自绘，见 AccountMenu）：用户名 / 积分+充值 / 设置 / 退出登录。
            不用 primitives 的 Menu——它只支持一维 label 条目，放不下头像与余额块。
            包一层 relative 容器给面板定位（面板自己 absolute bottom:100%）。 */}
        <div style={{ position: 'relative' }}>
          <AccountMenu
            open={accountMenuOpen}
            account={account}
            balance={balance}
            balanceLoading={balanceLoading}
            creditsInfo={creditsOverview}
            onClose={() => { setAccountMenuOpen(false) }}
            onOpenSettings={() => { openSettings() }}
            onRecharge={() => {
              // 2026-10-30 支付专项：改为打开「升级套餐」页（档位/支付宝收银台）。
              setPlanUpgradeOpen(true)
            }}
            onSignOut={signOut}
            signOutError={signOutError}
            signingOut={signingOut}
          />
          {planUpgradeOpen && <PlanUpgrade close={() => { setPlanUpgradeOpen(false) }} />}
          <button
            type="button"
            data-hl-account-trigger=""
            className={clsx(css.trigger, wide && css.accountWide, !wide && css.rail)}
            aria-haspopup="dialog"
            aria-expanded={accountMenuOpen}
            aria-label={accountLabel}
            onClick={() => { setAccountMenuOpen(value => !value) }}
          >
            {account?.avatar
              ? (
                <span
                  style={{
                    // HeightLab：固定容器与设置按钮同尺寸；2026-08-17
                    // 展开 22→24（+10%），折叠 25（用户确认折叠合适）。
                    width: wide ? 24 : 25,
                    height: wide ? 24 : 25,
                    borderRadius: '50%',
                    overflow: 'hidden',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <img
                    src={account.avatar}
                    alt=""
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                      display: 'block',
                    }}
                  />
                </span>
              )
              : (
                <span
                  style={{
                    width: wide ? 24 : 25,
                    height: wide ? 24 : 25,
                    borderRadius: '50%',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 11,
                    fontWeight: 600,
                    background: 'var(--dsw-alias-bg-layer-3)',
                    color: 'var(--dsw-alias-label-secondary)',
                    flexShrink: 0,
                  }}
                >
                  {accountBadgeChar}
                </span>
              )}
            {wide && <span className={css.triggerLabel}>{accountLabel}</span>}
          </button>
        </div>
        {/* ⭐O578b（1219 用户令）：连接/更新状态固定放在头像右侧、通知按钮左侧的
            中间空位（没有状态时不渲染，不挤压/覆盖图标）。 */}
        {wide && statusIndicators !== undefined && statusIndicators !== null && (
          <div className={css.accountIndicators} data-hl-account-indicators="">{statusIndicators}</div>
        )}
        {wide && (
          <div className={css.accountActions}>
            {/* HeightLab（2026-10-19）：更多能力（原 ds-bot 的 Connect plugins），
                在通知左侧，同尺寸同间距的纯图标按钮。
                2026-10-27（1024-A7，用户拍板）：**全部隐藏**（含团队模式），
                暂不启用、后期可能启用。回滚：把 SHOW_MORE_PLUGINS 改回 true，
                或直接还原 {teamSurface && …} 条件渲染即可，代码保留。 */}
            {SHOW_MORE_PLUGINS && teamSurface && (
              <Tooltip label="更多能力" side="top" delayMs={300}>
                <button
                  type="button"
                  className={css.sideAction}
                  aria-label="更多能力"
                  onClick={() => { window.dispatchEvent(new CustomEvent('hl:open-panel', { detail: { panel: 'plugins' } })) }}
                >
                  <PlugIcon />
                </button>
              </Tooltip>
            )}
            {/* 2026-11-25 用户定稿：连接手机在通知按钮**左侧** */}
            {SHOW_PHONE_BUTTON && (
              <button
                type="button"
                className={css.sideAction}
                aria-label="连接手机"
                onClick={() => { window.dispatchEvent(new CustomEvent('hl:open-pocket')) }}
              >
                <PhoneIcon />
              </button>
            )}
            <button
              type="button"
              className={css.sideAction}
              aria-label="通知"
              onClick={openNotices}
            >
              <BellIcon />
              {notices.some(item => !item.read) && <span className={css.bellDot} />}
            </button>
          </div>
        )}
      </div>
      <AnnouncementCenter
        open={noticeOpen}
        items={notices}
        loading={noticesLoading}
        onClose={() => { setNoticeOpen(false) }}
      />
    </>
  )
}
