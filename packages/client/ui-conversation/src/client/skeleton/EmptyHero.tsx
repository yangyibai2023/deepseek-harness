// The composer remains in ConversationRoot so switching out of the blank-draft
// phase does not remount its textarea.

import type { ReactNode, RefObject } from 'react'
import {
  IconChevronDownOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { IconFolderCloseStroke16, IconFolderOpenStroke16 } from './folder-icons.tsx'
import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import type { ConversationContentProps } from '../contract/slots.ts'
import css from './HeroShell.module.css'

/** The owner's locale seat type, passed to hero chrome as a plain prop. */
type HeroTranslate = ConversationContentProps['t']

/**
 * Basename label for the workspace chip (the shared derivation);
 * separator-only paths echo the raw cwd.
 * @param cwd - workspace directory path (non-empty).
 * @returns chip label.
 */
export function workspaceLabel(cwd: string): string {
  const base = workspaceTitleOf(cwd)
  return base !== '' ? base : cwd
}

/**
 * The workspace chip (folder + label + chevron), always interactive: before
 * the first message the workspace stays switchable — picking another one
 * moves the New Session flow to that workspace's blank session. Without a
 * label the chip renders its placeholder state: closed folder + the
 * "Choose workspace" call to action.
 * @param props.label - chip label (see {@link workspaceLabel}); omitted → placeholder.
 * @param props.menuOpen - menu expansion echo.
 * @param props.onClick - menu toggle.
 * @returns the chip button element.
 */
export function WorkspaceChip({ buttonRef, label, menuOpen = false, onClick, t }: {
  buttonRef?: RefObject<HTMLButtonElement>
  label?: string | undefined
  menuOpen?: boolean
  onClick?: () => void
  t: HeroTranslate
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className={css.workspace}
      aria-label={t('hero.chooseWorkspace')}
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      /* O134 交互 bug 根治（用户实测「点击有时候不弹出来」）：选择器 Menu
       * 的外部关闭挂在 document pointerdown 冒泡上，而 picker 传 anchor=null
       * ——chip 永远算「外部」。菜单开着时点 chip：pointerdown 先触发
       * onClose(关)，click 再 toggle(开)→关了又开/开态闪烁，时序随容器
       * 漂移=间歇性「不弹出」。截停冒泡让 document 监听收不到 chip 的
       * pointerdown，toggle 恢复干净的 开↔关。 */
      onPointerDown={(e) => { e.stopPropagation() }}
      onClick={onClick}
    >
      {label === undefined
        ? <IconFolderCloseStroke16 className={css.folder} size={16} />
        : <IconFolderOpenStroke16 className={css.folder} size={16} />}
      <span className={css.workspaceLabel}>{label ?? t('hero.chooseWorkspace')}</span>
      <IconChevronDownOutlineRegular className={css.chevron} size={12} />
    </button>
  )
}

// HeightLab V24b：复刻模式空状态引导（替代品牌 hero）。数据与 Dock 共用。
import { useEffect, useState } from 'react'
import { REPLICATION_GROUPS } from './HeightLabTemplateDock.tsx'

/** HeightLab 2026-09-19：主页空状态 headline 打字机（官网式，循环播放）。 */
// 与新官网 hero 完全一致的两句轮播（data-hero-typewriter / -secondary）。
/* 2026-11-27（用户拍板）：末尾加品牌句；全部跑完一遍后**永久固定**在
 * 最后一句（不再循环删除）。 */
/* ⭐O300（2026-12-05 用户令）：「只有在打开 APP 的时候才会走一遍，然后停在
 * HeightLab 高能实验室。只要不重启，就一直停在 HeightLab 高能实验室就行了。
 * 这就不用一直动了，不要太乱了。」
 * 原实现只做了「打完不循环」，但 HeroShell 每次导航/切会话都会重挂载 →
 * 动画又从头跑一遍。改为 sessionStorage 记忆「本进程已跑完」：
 *   · 重启 App = 新会话 = sessionStorage 清空 → 再跑一次（符合「打开 APP 时走一遍」）
 *   · 应用内导航/重挂载 → 直接渲染最终句 + done，无动画（符合「不重启就不要动」） */
/* 2026-12-20（用户令）：品牌区两句——开场句 → 品牌句，打完即固定；
 * 仅打开 App 时跑一遍（sessionStorage 记忆），之后始终停在品牌句。 */
const HERO_TYPING_PHRASES = [
  '寻求内容与商业结合的最优解',
  'HeightLab 高能实验室',
]
const TYPED_DONE_KEY = 'hl-hero-typed-done'

function typedAlreadyDone(): boolean {
  try { return sessionStorage.getItem(TYPED_DONE_KEY) === '1' } catch { return false }
}

function useTypewriter(
  phrases: readonly string[], typeMs = 95, holdMs = 2600, deleteMs = 42, gapMs = 600,
): { text: string; done: boolean } {
  const finalText = phrases[phrases.length - 1] ?? ''
  const [text, setText] = useState(() => typedAlreadyDone() ? finalText : '')
  const [done, setDone] = useState<boolean>(typedAlreadyDone)
  useEffect(() => {
    /* 本进程已跑过 → 不再动画（用户令：不重启就一直停住）。 */
    if (typedAlreadyDone()) {
      setText(finalText)
      setDone(true)
      return
    }
    let phrase = 0
    let chars = 0
    let deleting = false
    let timer = 0
    const step = (): void => {
      const current = phrases[phrase] ?? ''
      if (!deleting) {
        chars += 1
        setText(current.slice(0, chars))
        if (chars >= current.length) {
          /* 2026-11-27（用户拍板）：最后一句打完即永久固定（不删除不循环）。 */
          if (phrase === phrases.length - 1) {
            setDone(true)
            try { sessionStorage.setItem(TYPED_DONE_KEY, '1') } catch { /* 非致命 */ }
            return
          }
          deleting = true
          timer = window.setTimeout(step, holdMs)
          return
        }
        timer = window.setTimeout(step, typeMs)
      } else {
        chars -= 1
        setText(current.slice(0, chars))
        if (chars <= 0) {
          deleting = false
          phrase += 1
          timer = window.setTimeout(step, gapMs)
          return
        }
        timer = window.setTimeout(step, deleteMs)
      }
    }
    timer = window.setTimeout(step, 500)
    return () => { window.clearTimeout(timer) }
  }, [phrases, typeMs, holdMs, deleteMs, gapMs, finalText])
  return { text, done }
}

/** Hero chrome props. The workspace row rides the InputBar accessory hole, not here. */
export interface HeroShellProps {
  /** The owner's locale seat, passed down as a plain prop. */
  t: HeroTranslate
  /** Authorized renderer for the hero brand-mark slot. */
  renderSlot: ConversationContentProps['renderSlot']
  /** Overlay content after the stack (modals). */
  children?: ReactNode
}



/**
 * Render the hero chrome (headline only; no composer, no workspace row).
 * @param props - see {@link HeroShellProps}.
 * @returns the centered hero element tree.
 */
export function HeroShell({ t, renderSlot, children }: HeroShellProps) {
  const { text: typed, done: typedDone } = useTypewriter(HERO_TYPING_PHRASES)
  /* ⭐O604（1220 用户令）：首页品牌区（logo + 标题文案 + Beta 徽章）云端热更新。
   * 主题引擎（@heightlab/dsh-client-theme）拉 /hl/theme-config 后写入
   * window.__HL_BRAND_CONFIG__ 并派发 hl:brand-update；本组件订阅后即时替换，
   * 无需发版即可在节日（如平安夜）上线节日 logo（GIF）与「用户名 + 节日祝福」。
   * headline 支持 `{username}` 占位（取 /hl/me 的 username/name）。 */
  interface HotBrandDeco {
    kind: 'image' | 'video'
    src: string
    position?: 'left' | 'right' | 'above' | 'below'
    height?: number
    opacity?: number
  }
  interface HotBrand {
    logo?: { src: string; alt?: string; height?: number; invertInDark?: boolean }
    headline?: string
    badge?: string
    decorations?: HotBrandDeco[]
  }
  const readHotBrand = (): HotBrand | null => {
    try {
      const raw = (window as unknown as { __HL_BRAND_CONFIG__?: unknown }).__HL_BRAND_CONFIG__
      return raw && typeof raw === 'object' ? raw as HotBrand : null
    } catch { return null }
  }
  const [hotBrand, setHotBrand] = useState<HotBrand | null>(() => readHotBrand())
  const [hotLogoBroken, setHotLogoBroken] = useState(false)
  const [hotBrokenDecos, setHotBrokenDecos] = useState<Record<string, boolean>>({})
  const [hotUserName, setHotUserName] = useState('')
  useEffect(() => {
    const sync = (event?: Event): void => {
      const detail = event && 'detail' in event ? (event as CustomEvent).detail as HotBrand | null : undefined
      const next = detail !== undefined ? detail : readHotBrand()
      setHotBrand(prev => JSON.stringify(prev) === JSON.stringify(next) ? prev : next)
    }
    sync()
    const listener = (event: Event): void => sync(event)
    window.addEventListener('hl:brand-update', listener)
    return () => { window.removeEventListener('hl:brand-update', listener) }
  }, [])
  const hotLogoSrc = hotBrand?.logo?.src ?? ''
  useEffect(() => { setHotLogoBroken(false) }, [hotLogoSrc])
  useEffect(() => {
    if (!hotBrand?.headline || !hotBrand.headline.includes('{username}')) return
    let cancelled = false
    fetch('/hl/me')
      .then(r => r.json())
      .then((data: { username?: string; name?: string }) => {
        if (cancelled) return
        setHotUserName(String(data?.username || data?.name || '').trim())
      })
      .catch(() => { /* 文案占位回退为「你」 */ })
    return () => { cancelled = true }
  }, [hotBrand?.headline])
  const hotHeadline = hotBrand?.headline
    ? hotBrand.headline.replace(/\{username\}/g, hotUserName || '你')
    : null
  /* O604：品牌区装饰素材（图片/GIF/视频，如圣诞树）——失败自动隐藏不显示破图。 */
  const hotDecos = (hotBrand?.decorations ?? []).filter(
    d => d && typeof d.src === 'string' && d.src !== '' && !hotBrokenDecos[d.src],
  )
  const renderHotDeco = (deco: HotBrandDeco): ReactNode => {
    const common = {
      style: {
        height: `${deco.height ?? 56}px`,
        width: 'auto',
        maxWidth: 'none',
        opacity: deco.opacity ?? 1,
        userSelect: 'none' as const,
        pointerEvents: 'none' as const,
        display: 'block',
      },
      className: css.hotDeco,
    }
    const onBroken = (): void => {
      setHotBrokenDecos(prev => (prev[deco.src] ? prev : { ...prev, [deco.src]: true }))
    }
    if (deco.kind === 'video') {
      return (
        <video
          key={deco.src}
          {...common}
          src={deco.src}
          autoPlay
          loop
          muted
          playsInline
          onError={onBroken}
        />
      )
    }
    return (
      <img
        key={deco.src}
        {...common}
        src={deco.src}
        alt=""
        draggable={false}
        onError={onBroken}
      />
    )
  }
  const decosLeft = hotDecos.filter(d => (d.position ?? 'right') === 'left').map(renderHotDeco)
  const decosRight = hotDecos.filter(d => (d.position ?? 'right') === 'right').map(renderHotDeco)
  const decosAbove = hotDecos.filter(d => d.position === 'above').map(renderHotDeco)
  const decosBelow = hotDecos.filter(d => d.position === 'below').map(renderHotDeco)
  // HeightLab V24b：视频复刻二级页面的空状态 = 引导选项区（无品牌 logo/品牌语）。
  const [replicationMode, setReplicationMode] = useState(
    () => localStorage.getItem('hl-console-mode') === 'replication',
  )
  /* 0.5.7 模块创作台（用户拍板「中间必须是定制引导页，不放通用模板」）：
   * hl-console-mode='module' 时读 sessionStorage('hl-module-console') 的模块
   * 元数据，渲染模块引导 hero（与复刻工作台引导同构），输入框下方不再出现
   * 通用模板网格（网格在 ConversationContent 里同样按 studioMode 隐藏）。 */
  const [moduleConsole, setModuleConsole] = useState<{ name: string; desc: string; icon: string } | null>(
    () => {
      if (localStorage.getItem('hl-console-mode') !== 'module') return null
      try {
        const parsed = JSON.parse(sessionStorage.getItem('hl-module-console') ?? 'null') as { name?: string; desc?: string; icon?: string } | null
        return parsed ? { name: parsed.name ?? '', desc: parsed.desc ?? '', icon: parsed.icon ?? '🎬' } : null
      } catch { return null }
    },
  )
  useEffect(() => {
    const sync = (): void => {
      const mode = localStorage.getItem('hl-console-mode')
      setReplicationMode(mode === 'replication')
      if (mode === 'module') {
        try {
          const parsed = JSON.parse(sessionStorage.getItem('hl-module-console') ?? 'null') as { name?: string; desc?: string; icon?: string } | null
          setModuleConsole(parsed ? { name: parsed.name ?? '', desc: parsed.desc ?? '', icon: parsed.icon ?? '🎬' } : null)
        } catch { setModuleConsole(null) }
      } else {
        setModuleConsole(null)
      }
    }
    sync()
    window.addEventListener('hl:mode-change', sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener('hl:mode-change', sync)
      window.removeEventListener('storage', sync)
    }
  }, [])
  /* 1117 用户实测抓 bug：css.root 是欢迎大标题的壳（height:100% +
   * margin-bottom:-17px，与 composerSeat 的 hero/active 相位规则配套）。
   * 模块工作台套同一个壳，整页被顶成「hero 100% + seat」溢出布局，
   * 输入框被挤到视口外只露上半。模块工作台是顶对齐内容页，不需要
   * 撑满高度，height 改 auto、吃掉负 margin，seat 回到正常流。 */
  if (!replicationMode && moduleConsole !== null) {
    return (
      <div
        className={css.root}
        data-tauri-drag-region="deep"
        style={{ alignItems: 'flex-start', justifyContent: 'flex-start', paddingTop: 40, height: 'auto', marginBottom: 0, flex: '1 1 auto', minHeight: 0 }}
      >
        <div className={css.stack}>
          <div style={{ maxWidth: 640, margin: '0 auto', width: '100%' }}>
            <div style={{ fontSize: 20, fontWeight: 500, lineHeight: '28px', marginBottom: 4 }}>{moduleConsole.name} · 创作工作台</div>
            <div style={{ fontSize: 12, color: '#999', marginBottom: 14 }}>
              {moduleConsole.desc}。三步出片：① 在右侧控制台选一个模板 → ② 按模板填素材与参数 → ③ 点「生成」，任务进入左侧对话执行。
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {['① 右侧选模板', '② 填素材与参数', '③ 生成进对话'].map(step => (
                <span
                  key={step}
                  style={{
                    padding: '6px 10px',
                    border: '1px solid #d9d9d9',
                    borderRadius: 16,
                    background: '#fff',
                    color: '#1a1a1a',
                    fontSize: 12,
                  }}
                >
                  {step}
                </span>
              ))}
            </div>
          </div>
          <div style={{ flex: 1, minHeight: 24 }} />
        </div>
        {children}
      </div>
    )
  }
  if (replicationMode) {
    const chipClick = (kind: string, value: string): void => {
      if (kind === 'console') {
        window.dispatchEvent(new CustomEvent('hl:open-console'))
        return
      }
      if (kind === 'prefill') {
        window.dispatchEvent(new CustomEvent('hl:fill-draft', { detail: { text: value } }))
        return
      }
      const eventName = kind === 'mode' ? 'hl:rep-mode' : kind === 'voice' ? 'hl:rep-voice' : 'hl:rep-subtitle'
      window.dispatchEvent(new CustomEvent(eventName, { detail: { value } }))
    }
    return (
      <div
        className={css.root}
        data-tauri-drag-region="deep"
        /* HeightLab V24b 用户反馈：复刻模式下引导贴顶、输入框必须贴底
           （与正常聊天一致）。原 root 是垂直居中容器——改为顶部对齐，
           并让 stack 之后的弹性空间把 composer 推到底部。
           1117 F6 同族审计：与模块工作台同款根修——root 壳的 height:100% +
           负 margin 会整页溢出把输入框挤出视口，这里同样吃掉（该分支此前
           只改了对齐没改壳，风险未排除，按模块分支已验证的修法对齐）。 */
        style={{ alignItems: 'flex-start', justifyContent: 'flex-start', paddingTop: 40, height: 'auto', marginBottom: 0, flex: '1 1 auto', minHeight: 0 }}
      >
        <div className={css.stack}>
          <div style={{ maxWidth: 640, margin: '0 auto', width: '100%' }}>
            <div style={{ fontSize: 20, fontWeight: 700, marginBottom: 6 }}>视频复刻工作台</div>
            <div style={{ fontSize: 12, color: '#999', marginBottom: 14 }}>
              在右侧控制台上传原视频并完成配置后点「生成视频」；下方快捷选项可直接切换参数或预填改款需求。
            </div>
            {REPLICATION_GROUPS.map(group => (
              <div key={group.title} style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: '#888', margin: '0 0 5px' }}>{group.title}</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {group.chips.map(chip => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => { chipClick(chip.kind, chip.value) }}
                      style={{
                        padding: '6px 10px',
                        border: '1px solid #d9d9d9',
                        borderRadius: 16,
                        background: '#fff',
                        color: '#1a1a1a',
                        fontSize: 12,
                        cursor: 'pointer',
                      }}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div style={{ flex: 1, minHeight: 24 }} />
        </div>
        {children}
      </div>
    )
  }
  return (
    /* HeightLab：新对话页顶部/空白区域作为透明拖拽区（无可见条、不占布局），
       让覆盖式标题栏下也能拖拽移动窗口；输入卡片位于其上层，不影响交互。 */
    <div className={css.root} data-tauri-drag-region="deep">
      <div className={css.stack}>
        {decosAbove.length > 0 && <div className={css.hotDecoRow}>{decosAbove}</div>}
        <div className={css.headline}>
          {decosLeft.length > 0 && <span className={css.hotDecoRow}>{decosLeft}</span>}
          {/* figma 34:10412: fish 34×25 leading the headline, gap 10. */}
          <span className={css.fishHitbox}>
            {/* HeightLab 2026-08-26：黑色胶囊 PNG（透明底）替代上游鱼形 logo，
                随 build:web 进 public→dist；暗色主题由 CSS invert 转白。 */}
            {/* ⭐O257（2026-12-04 用户「最大化时 logo……整体放大 10~20%」）：
                `size: 34` 是给 slot 渲染方（BrandMarkIcon）的像素提示，走 JS 无法
                感知 CSS 变量。这里改用 `css.fishScaled`（见 HeroShell.module.css），
                由 `--hl-hero-scale` 控制 width/height —— 宽屏 1.15 倍。
                slot 的 size 仍传 34（普通窗口就是 34，宽屏由 CSS 覆盖）。
                回滚：把 className 换回 `css.fish`。 */}
            {hotBrand?.logo?.src && !hotLogoBroken ? (
              <img
                src={hotBrand.logo.src}
                alt={hotBrand.logo.alt ?? ''}
                className={css.fishScaled}
                style={{
                  width: 'auto',
                  height: `${hotBrand.logo.height ?? 68}px`,
                  maxWidth: 'none',
                  filter: hotBrand.logo.invertInDark === true ? undefined : 'none',
                }}
                draggable={false}
                /* O604：云端热更 logo 加载失败（404/断网/失效链接）→ 自动回退默认 logo，
                 * 绝不让首页出现「破图问号」。 */
                onError={() => setHotLogoBroken(true)}
              />
            ) : renderSlot('conversation.hero.brand.mark', { size: 34, className: css.fishScaled }, {
              fallback: <img src="/heightlab-logo.png" alt="" className={css.fishScaled} draggable={false} />,
            })}
          </span>
          <span className={css.titleGroup}>
            {/* Own element: keeps the headline text addressable apart from the badge.
                HeightLab 2026-09-19：headline 打字机循环（官网式动效）。 */}
            <span>
              {hotHeadline !== null ? hotHeadline : typed}
              {/* 2026-11-27：固定后光标隐藏（用户拍板「跑完固定住」）。 */}
              {hotHeadline === null && !typedDone && <span className={css.typingCaret}>▍</span>}
            </span>
            <span className={css.previewBadge}>{hotBrand?.badge ?? t('hero.preview')}</span>
          </span>
          {decosRight.length > 0 && <span className={css.hotDecoRow}>{decosRight}</span>}
        </div>
        {decosBelow.length > 0 && <div className={css.hotDecoRow}>{decosBelow}</div>}
        <div className={css.body}>
          {/* The composer remains mounted outside this component. */}
        </div>
      </div>
      {children}
    </div>
  )
}
