/**
 * 启动加载动画（A 版：以 HeightLab logo 为主体，O606+ 重做）。
 *
 * 与首帧 splashscreen.html 同一套视觉：
 *   定格（实心 logo + 克莱因蓝细脉冲环）→ burst 时粒子散开 + logo 淡出 +
 *   品牌字「HeightLab 高能实验室」浮现 → onBurstComplete → 进入页面。
 * 首帧 splash 负责「蓝图描边 → 扫描充能」的起手式，本组件接住「定格」，所以
 * 用户在宿主页看到的不是第二个动画，而是同一个动画的后半段。
 *
 * 保留接口 `progress` / `burst` / `onBurstComplete`：
 *   - progress 0..1 画成 logo 外围一圈极细的进度弧（真实 boot 进度）；
 *   - burst=true 且进度允许时开始散开；
 *   - wall-clock 兜底保证 rAF 被暂停（窗口被遮挡）时状态机也一定前进。
 */
import { useEffect, useRef } from 'react'
import css from './capsule-loader.module.css'

/** HeightLab 胶囊 logo 矢量路径（potrace 自 heightlab-logo.png，viewBox 2000×2000）。 */
const LOGO_PATH = 'M1308 1573 c-21 -6 -53 -18 -71 -26 -27 -13 -70 -33 -261 -121 -25 -12 -34 -11 -70 4 -203 90 -416 95 -459 10 -126 -246 599 -834 1025 -832 162 1 206 88 127 247 -16 33 -25 61 -20 63 5 2 26 16 45 31 262 208 132 625 -199 634 -43 1 -95 -3 -117 -10z m11 -90 c0 -5 -3 -9 -9 -11 -5 -2 -10 4 -10 13 0 16 16 14 19 -2z m-39 -16 c0 -12 -146 -87 -170 -87 -33 0 1 31 68 63 84 39 102 44 102 24z m-550 -26 c25 -7 71 -21 104 -33 l58 -21 -88 -42 c-49 -22 -122 -56 -161 -75 -81 -37 -80 -36 -55 -67 l17 -22 40 20 c35 18 174 79 179 79 1 0 0 -18 -2 -40 -8 -76 89 -319 150 -379 35 -34 162 -100 208 -107 35 -6 45 -2 289 113 l54 26 18 -24 c24 -32 49 -105 49 -144 0 -123 -262 -91 -551 66 -314 170 -604 492 -558 617 18 48 131 63 249 33z M424 1156 c-194 -131 -219 -382 -55 -545 80 -80 134 -103 245 -103 99 0 94 -2 421 151 l59 28 -31 17 c-43 22 -37 23 -155 -33 -212 -100 -242 -110 -308 -104 -227 20 -346 261 -224 454 25 40 108 109 130 109 18 0 18 10 -2 38 -20 28 -20 28 -80 -12z'

/* ⭐O607（2026-12-20）：动画配色不再由 JS 读主题分支——四个颜色全部来自
 * CSS 自定义属性（`capsule-loader.module.css` 在 `.root` 上按
 * `body[data-ds-dark-theme]` 定义明暗两套；正式 token 插件加载后自然接管）。
 * 画布每帧从计算样式取色，会话内切换主题即时跟随，组件内无 isDark 分支。 */
const COLOR_VARS = {
  fg: '--hl-loader-fg',
  klein: '--hl-loader-klein',
  mid: '--hl-loader-mid',
  hi: '--hl-loader-hi',
} as const

function readColors(root: HTMLElement | null): { fg: string; klein: string; mid: string; hi: string } {
  const fallback = { fg: '#0b0b0e', klein: '#002FA7', mid: '#3551C4', hi: '#679EFE' }
  if (root === null) return fallback
  try {
    const cs = getComputedStyle(root)
    const read = (name: string, fb: string): string => {
      const v = cs.getPropertyValue(name).trim()
      return v === '' ? fb : v
    }
    return {
      fg: read(COLOR_VARS.fg, fallback.fg),
      klein: read(COLOR_VARS.klein, fallback.klein),
      mid: read(COLOR_VARS.mid, fallback.mid),
      hi: read(COLOR_VARS.hi, fallback.hi),
    }
  } catch {
    return fallback
  }
}

/** 诊断属性用：只读 body[data-ds-dark-theme]（主题 presenter 写入），不参与取色。 */
function isDarkAttr(): boolean {
  try {
    return document.body.hasAttribute('data-ds-dark-theme')
  } catch {
    return false
  }
}

interface Dot {
  nx: number
  ny: number
  vx: number
  vy: number
  size: number
  delay: number
  kind: number
  rot: number
}

interface CapsuleLoaderProps {
  /** 真实进度 0..1（boot entry 加权投影） */
  progress?: number
  /** 进度已满且允许散开时置 true */
  burst?: boolean
  /** 散开动画结束后回调 */
  onBurstComplete?: () => void
}

function clamp(v: number, a = 0, b = 1): number {
  return Math.max(a, Math.min(b, v))
}

function easeOutCubic(x: number): number {
  return 1 - Math.pow(1 - x, 3)
}

function hexA(hex: string, a: number): string {
  const h = hex.replace('#', '')
  const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h
  const r = parseInt(full.slice(0, 2), 16)
  const g = parseInt(full.slice(2, 4), 16)
  const b = parseInt(full.slice(4, 6), 16)
  return `rgba(${r},${g},${b},${a})`
}

/** 离屏采样 logo 填充区生成散开粒子；不可用（无 2d 上下文/像素读取受限）时回退圆形分布。 */
function sampleDots(): Dot[] {
  const dots: Dot[] = []
  try {
    const SAMPLE = 1600
    const off = document.createElement('canvas')
    off.width = SAMPLE
    off.height = SAMPLE
    const octx = off.getContext('2d')
    if (octx !== null) {
      octx.translate(0, SAMPLE)
      octx.scale(SAMPLE / 2000, -SAMPLE / 2000)
      octx.fillStyle = '#000'
      octx.fill(new Path2D(LOGO_PATH))
      const img = octx.getImageData(0, 0, SAMPLE, SAMPLE).data
      const step = 6
      const pts: Array<[number, number]> = []
      for (let y = 0; y < SAMPLE; y += step) {
        for (let x = 0; x < SAMPLE; x += step) {
          if ((img[(y * SAMPLE + x) * 4 + 3] ?? 0) > 140) pts.push([x / SAMPLE - 0.5, y / SAMPLE - 0.5])
        }
      }
      for (let i = pts.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        const ai = pts[i]
        const aj = pts[j]
        if (ai === undefined || aj === undefined) continue
        pts[i] = aj
        pts[j] = ai
      }
      const chosen = pts.slice(0, Math.min(560, pts.length))
      for (const [nx, ny] of chosen) {
        const ang = Math.atan2(ny, nx) + (Math.random() - 0.5) * 1.0
        const dist = 0.05 + Math.random() * 0.17
        dots.push({
          nx, ny,
          vx: Math.cos(ang) * dist,
          vy: Math.sin(ang) * dist - 0.08,
          size: 1.2 + Math.random() * 3.0,
          delay: Math.random() * 0.25,
          kind: Math.random(),
          rot: Math.random() * Math.PI,
        })
      }
      return dots
    }
  } catch { /* fall through to fallback */ }
  for (let i = 0; i < 420; i++) {
    const r = Math.sqrt(Math.random()) * 0.42
    const a = Math.random() * Math.PI * 2
    const nx = Math.cos(a) * r
    const ny = Math.sin(a) * r * 0.72
    const ang = Math.atan2(ny, nx) + (Math.random() - 0.5) * 1.0
    const dist = 0.05 + Math.random() * 0.17
    dots.push({
      nx, ny,
      vx: Math.cos(ang) * dist,
      vy: Math.sin(ang) * dist - 0.08,
      size: 1.2 + Math.random() * 3.0,
      delay: Math.random() * 0.25,
      kind: Math.random(),
      rot: Math.random() * Math.PI,
    })
  }
  return dots
}

export function CapsuleLoader({ progress = 0, burst = false, onBurstComplete }: CapsuleLoaderProps) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const logoRef = useRef<SVGSVGElement | null>(null)
  const wordRef = useRef<HTMLDivElement | null>(null)
  const colorsRef = useRef(readColors(null))
  const progressRef = useRef(progress)
  const burstRef = useRef(false)
  const completeRef = useRef(false)
  const callbackRef = useRef(onBurstComplete)
  const rafRef = useRef(0)

  progressRef.current = progress
  burstRef.current = burst
  callbackRef.current = onBurstComplete

  // 诊断属性：body[data-ds-dark-theme] 变化时同步 data-hl-loader-scheme（供测试/门禁）。
  useEffect(() => {
    const root = rootRef.current
    const sync = (): void => {
      colorsRef.current = readColors(root)
      if (root) root.dataset.hlLoaderScheme = isDarkAttr() ? 'dark' : 'light'
    }
    sync()
    let mo: MutationObserver | undefined
    try {
      mo = new MutationObserver(sync)
      mo.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
    } catch { /* ignore */ }
    return () => { mo?.disconnect() }
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    const logo = logoRef.current
    const word = wordRef.current
    if (!canvas || !logo || !word) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reduced = typeof matchMedia !== 'undefined'
      && matchMedia('(prefers-reduced-motion: reduce)').matches
    const dots = reduced ? [] : sampleDots()
    let burstStartedAt = 0
    const holdStartedAt = performance.now()

    const draw = (now: number) => {
      rafRef.current = requestAnimationFrame(draw)
      const COLORS = colorsRef.current
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const cw = canvas.clientWidth
      const ch = canvas.clientHeight
      if (cw === 0 || ch === 0) return
      if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
        canvas.width = Math.round(cw * dpr)
        canvas.height = Math.round(ch * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, cw, ch)

      const cx = cw / 2
      const cy = ch / 2
      const base = Math.min(cw, ch)
      const logoCenterY = cy - 34
      const logoVisual = Math.min(280, cw * 0.4) * 0.72
      const holdT = (now - holdStartedAt) / 1000
      const p = clamp(progressRef.current)

      const shouldBurst = burstRef.current && !reduced
      if (shouldBurst && burstStartedAt === 0) burstStartedAt = now
      const burstT = burstStartedAt > 0 ? clamp((now - burstStartedAt) / 950) : 0

      // 柔光晕（呼吸）
      const breath = reduced ? 0.75 : 0.75 + 0.25 * Math.sin(holdT * 1.6)
      const glowIn = burstT > 0 ? clamp(1 - burstT * 1.6) : 1
      if (glowIn > 0.001) {
        const g = ctx.createRadialGradient(cx, logoCenterY, 0, cx, logoCenterY, base * 0.52)
        g.addColorStop(0, hexA(COLORS.mid, 0.15 * glowIn * breath))
        g.addColorStop(0.5, hexA(COLORS.klein, 0.06 * glowIn * breath))
        g.addColorStop(1, hexA(COLORS.klein, 0))
        ctx.fillStyle = g
        ctx.fillRect(0, 0, cw, ch)
      }

      // 定格脉冲环：进入后 1.2s 一次扩散（每 2.4s 循环，保持“活着”）
      if (!reduced && burstT === 0) {
        const cycle = (holdT % 2.4) / 1.2
        if (cycle <= 1) {
          const rp = cycle
          const re = easeOutCubic(rp)
          const r0 = base * (0.115 + 0.20 * re)
          ctx.save()
          ctx.beginPath(); ctx.arc(cx, logoCenterY, r0, 0, Math.PI * 2)
          ctx.strokeStyle = hexA(COLORS.hi, 0.30 * (1 - rp)); ctx.lineWidth = 1.2; ctx.lineCap = 'round'; ctx.stroke()
          ctx.beginPath(); ctx.arc(cx, logoCenterY, r0 * 0.86, 0, Math.PI * 2)
          ctx.strokeStyle = hexA(COLORS.mid, 0.14 * (1 - rp)); ctx.lineWidth = 0.8; ctx.stroke()
          const a0 = -0.5 + rp * 2.2
          ctx.beginPath(); ctx.arc(cx, logoCenterY, r0, a0, a0 + Math.PI / 3)
          ctx.strokeStyle = hexA(COLORS.hi, 0.55 * (1 - rp)); ctx.lineWidth = 1.8; ctx.stroke()
          ctx.restore()
        }
      }

      // 真实 boot 进度：logo 外围极细进度弧（满或散开时淡出）
      if (!reduced && p > 0.02 && burstT === 0) {
        const r = base * 0.185
        ctx.save()
        ctx.beginPath()
        ctx.arc(cx, logoCenterY, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p)
        ctx.strokeStyle = hexA(COLORS.hi, 0.34)
        ctx.lineWidth = 1.4
        ctx.lineCap = 'round'
        ctx.stroke()
        ctx.restore()
      }

      // Logo 淡出 + 散开
      const logoFade = reduced ? (burstRef.current ? 0 : 1) : 1 - clamp(burstT / 0.55)
      logo.style.opacity = String(logoFade)
      const wordIn = reduced ? (burstRef.current ? 1 : 0) : clamp((burstT - 0.3) / 0.55)
      word.style.opacity = String(wordIn)
      word.style.transform = `translateX(-50%) translateY(${(1 - easeOutCubic(wordIn)) * 10}px)`

      if (burstT > 0 && !reduced) {
        for (const d of dots) {
          const local = clamp((burstT * 0.95 - d.delay) / 0.75)
          if (local <= 0) continue
          const e = easeOutCubic(local)
          const sx = cx + d.nx * logoVisual + d.vx * base * e
          const sy = logoCenterY + d.ny * logoVisual + d.vy * base * e + 0.03 * base * local * local
          const alpha = (1 - local) * 0.92
          ctx.save()
          ctx.translate(sx, sy)
          ctx.rotate(d.rot + local * 3)
          ctx.globalAlpha = alpha
          ctx.fillStyle = d.kind < 0.38 ? COLORS.fg : (d.kind < 0.68 ? COLORS.klein : (d.kind < 0.88 ? COLORS.mid : COLORS.hi))
          const sz = d.size * (1 - local * 0.3)
          ctx.beginPath()
          if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(-sz / 2, -sz / 2, sz, sz * (0.75 + 0.5 * Math.abs(Math.sin(local * 7))), sz * 0.3)
          } else {
            ctx.rect(-sz / 2, -sz / 2, sz, sz)
          }
          ctx.fill()
          ctx.restore()
        }
      }

      const finished = reduced
        ? burstRef.current
        : (burstStartedAt > 0 && burstT >= 1)
      if (finished && !completeRef.current) {
        completeRef.current = true
        callbackRef.current?.()
      }
    }

    rafRef.current = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(rafRef.current)
  }, [])

  /* 2026-10-19 干净机器实测（0.4.4）：爆发完成回调原本**只挂在 rAF 循环**里。
   * WKWebView / Chromium 在窗口被遮挡、最小化或省电模式下会**暂停 rAF**
   * （实测 1 秒 0 帧），phase 永久停在 'bursting'，用户只能强退。
   * 修法：burst 开始时挂 wall-clock 兜底，1200ms 后无论如何都完成。 */
  useEffect(() => {
    if (!burst || completeRef.current) return
    const timer = window.setTimeout(() => {
      if (completeRef.current) return
      completeRef.current = true
      callbackRef.current?.()
    }, 1200)
    return () => window.clearTimeout(timer)
  }, [burst])

  return (
    <div ref={rootRef} className={css.root} data-hl-loader="a">
      <svg
        ref={logoRef}
        className={css.logo}
        viewBox="0 0 2000 2000"
        aria-label="HeightLab"
      >
        <defs>
          <clipPath id="hl-loader-logo-clip"><path d={LOGO_PATH} /></clipPath>
        </defs>
        <g transform="translate(0,2000) scale(1,-1)">
          <path d={LOGO_PATH} fill="currentColor" />
        </g>
      </svg>
      <canvas ref={canvasRef} className={css.canvas} />
      <div ref={wordRef} className={css.brandWord}>
        HeightLab<small>高能实验室</small>
      </div>
    </div>
  )
}
