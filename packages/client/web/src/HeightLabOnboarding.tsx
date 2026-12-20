/**
 * ⭐⭐O291（1216）：注册/首次登录后的三步 onboarding（对标 MiniMax Code 的
 * 「认识你 → 多了解一点 → 外观」引导，问题换成营销垂直语境）。
 *
 * ## 为什么做
 * 1205 用户：「新用户点注册的时候，强制要有用户名和偏好等选择。我们也要做
 * 这个优化，加到计划里。」——首登即收齐：称呼、获客渠道归因、行业/品类、
 * 主营平台、团队规模、外观偏好。答案落 localStorage（`hl-onboarding-v1`），
 * 后续可直接喂给默认模板排序与个性化开局。
 *
 * ## 交互
 * - 3 步步进（右上角 跳过 —— 对标 MiniMax 同样有跳过）；
 * - 第 1 步「认识你」：称呼（input）+ 从哪知道我们（渠道胶囊多选）；
 * - 第 2 步「多了解一点」：行业/品类 + 主营平台 + 团队规模（胶囊单选/多选）；
 * - 第 3 步「外观」：浅色 / 深色 / 跟随系统 三卡；
 * - 视觉严格黑白灰（与 O511 同风格：胶囊选中黑底白字，无绿色/彩色）。
 *
 * ## 接入
 * AppRoot：登录通过且插件树 settled 后，若 `readOnboarding().done !== true`
 * 则先渲染本组件；完成后调用 `markOnboardingDone()` 再 `mountRealUI()`。
 */

import { useState, type CSSProperties, type ReactNode } from 'react'

const STORAGE_KEY = 'hl-onboarding-v1'

export interface OnboardingAnswers {
  done: boolean
  skipped?: boolean
  name?: string
  source?: string[]
  industry?: string[]
  platform?: string[]
  teamSize?: string
  appearance?: 'light' | 'dark' | 'system'
  at?: string
}

export function readOnboarding(): OnboardingAnswers {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === null) return { done: false }
    const j = JSON.parse(raw) as OnboardingAnswers
    if (typeof j !== 'object' || j === null) return { done: false }
    return j.done === true ? j : { done: false }
  } catch {
    return { done: false }
  }
}

export function markOnboardingDone(answers: Omit<OnboardingAnswers, 'done'>): void {
  try {
    const next: OnboardingAnswers = { ...answers, done: true, at: new Date().toISOString() }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch { /* 隐私模式等存储不可用时忽略 */ }
}

const SOURCES = ['小红书', '抖音', 'B站', '公众号', '视频号', '知乎', 'X', '朋友推荐', '其他']
const INDUSTRIES = ['美妆个护', '服饰鞋包', '食品饮料', '日用百货', '数码 3C', '母婴', '家居', '知识付费', '其他']
const PLATFORMS = ['抖音', '小红书', '视频号', 'B站', '快手', '淘宝天猫', '独立站']
const TEAM_SIZES = ['个人', '2–5 人', '6–20 人', '20 人以上']
const APPEARANCES: ReadonlyArray<{ id: 'light' | 'dark' | 'system'; title: string; desc: string }> = [
  { id: 'light', title: '浅色', desc: '白底黑字，明亮清爽' },
  { id: 'dark', title: '深色', desc: '暗色界面，夜间舒适' },
  { id: 'system', title: '跟随系统', desc: '随 macOS 外观自动切换' },
]

/** 按外观选项应用到页面（与 ui-theme 的 body[data-ds-dark-theme] 同口径）。
 * ⭐O607：优先走主题引擎 API（持久化到宿主设置，重启保持）；不可用时退回
 * 直接切换 DOM 属性（至少当前会话一致）。 */
export function applyOnboardingAppearance(choice: 'light' | 'dark' | 'system'): void {
  try {
    const api = (window as unknown as {
      __HL_THEME_API__?: { selectTemplate?: (id: string) => boolean }
    }).__HL_THEME_API__
    if (api && typeof api.selectTemplate === 'function') {
      api.selectTemplate(`mode-${choice}`)
      return
    }
  } catch { /* 退回 DOM */ }
  try {
    const systemDark = choice === 'system'
      && typeof matchMedia !== 'undefined'
      && matchMedia('(prefers-color-scheme: dark)').matches
    const dark = choice === 'dark' || systemDark
    document.body.toggleAttribute('data-ds-dark-theme', dark)
    document.documentElement.dataset.dsThemeSource = choice
  } catch { /* 非浏览器环境忽略 */ }
}

/* ── 样式（黑白灰，与 O511 规范同族）────────────────────────────────── */

const root: CSSProperties = {
  position: 'fixed', inset: 0, zIndex: 9999,
  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
  /* O607：统一消费主题 token（浅色默认白 / 暗色自动跟随），不再硬编码黑白。 */
  background: 'var(--dsw-alias-bg-base, var(--dsh-boot-bg, #fff))',
  color: 'var(--dsw-alias-label-primary, #111)',
  padding: '32px 24px',
  boxSizing: 'border-box',
  fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", Arial, sans-serif',
}

const card: CSSProperties = {
  width: '100%', maxWidth: 560,
  display: 'flex', flexDirection: 'column', gap: 20,
  minWidth: 0,
}

const topRow: CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
  fontSize: 13, color: 'var(--dsw-alias-label-tertiary, #8a9097)',
}

const skipBtn: CSSProperties = {
  border: 'none', background: 'transparent', cursor: 'pointer',
  fontSize: 13, color: 'var(--dsw-alias-label-tertiary, #8a9097)', padding: '4px 2px',
}

const dots: CSSProperties = { display: 'flex', gap: 6, alignItems: 'center' }

const dot = (active: boolean, done: boolean): CSSProperties => ({
  width: active ? 12 : 8, height: active ? 12 : 8, borderRadius: 999,
  background: active || done ? 'var(--dsw-alias-label-primary, #111)' : 'var(--dsw-alias-border-l2, rgba(127,127,127,0.28))',
  boxShadow: active ? '0 0 0 3px color-mix(in srgb, var(--dsw-alias-label-primary, #111) 14%, transparent)' : undefined,
  transition: 'all 0.2s ease',
})

const title: CSSProperties = {
  fontSize: 22, lineHeight: '30px', fontWeight: 700, margin: 0, letterSpacing: '-0.01em',
}

const sub: CSSProperties = {
  fontSize: 13, lineHeight: '20px', color: 'var(--dsw-alias-label-tertiary, #8a9097)', margin: '-12px 0 0',
}

const fieldLabel: CSSProperties = {
  fontSize: 13, fontWeight: 600, color: 'var(--dsw-alias-label-secondary, #595959)', marginBottom: 8, display: 'block',
}

const input: CSSProperties = {
  width: '100%', height: 40, borderRadius: 10,
  background: 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.06))', padding: '0 12px', fontSize: 14,
  color: 'var(--dsw-alias-label-primary, #111)', outline: 'none', boxSizing: 'border-box',
  border: '1px solid var(--dsw-alias-border-l2, transparent)',
}

const pillWrap: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8 }

const pill = (on: boolean): CSSProperties => ({
  border: 'none', borderRadius: 999, padding: '8px 14px', fontSize: 13,
  cursor: 'pointer', fontWeight: on ? 600 : 400,
  background: on ? 'var(--dsw-alias-label-primary, #111)' : 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.08))',
  color: on ? 'var(--dsw-alias-bg-base, #fff)' : 'var(--dsw-alias-label-secondary, #595959)',
  transition: 'background 0.15s ease, color 0.15s ease',
})

const choices: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 8 }

const choice = (on: boolean): CSSProperties => ({
  display: 'flex', flexDirection: 'column', gap: 2, alignItems: 'flex-start',
  padding: '12px 14px', border: 'none', borderRadius: 12, cursor: 'pointer',
  background: on ? 'var(--dsw-alias-label-primary, #111)' : 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.06))', textAlign: 'left',
})

const choiceTitle = (on: boolean): CSSProperties => ({
  fontSize: 14, fontWeight: 600, color: on ? 'var(--dsw-alias-bg-base, #fff)' : 'var(--dsw-alias-label-primary, #111)',
})
const choiceDesc = (on: boolean): CSSProperties => ({
  fontSize: 12, color: on ? 'color-mix(in srgb, var(--dsw-alias-bg-base, #fff) 62%, transparent)' : 'var(--dsw-alias-label-tertiary, #8a9097)',
})

const actions: CSSProperties = {
  display: 'flex', justifyContent: 'center', gap: 10, marginTop: 4,
}

const btn = (primary: boolean, disabled: boolean): CSSProperties => ({
  border: 'none', borderRadius: 999, padding: '11px 30px', fontSize: 14, fontWeight: 600,
  cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.4 : 1,
  background: primary ? 'var(--dsw-alias-label-primary, #111)' : 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.10))',
  color: primary ? 'var(--dsw-alias-bg-base, #fff)' : 'var(--dsw-alias-label-primary, #1f1f1f)',
})

export function HeightLabOnboarding(props: { onDone: (answers: OnboardingAnswers) => void }): ReactNode {
  const [step, setStep] = useState<0 | 1 | 2>(0)
  const [name, setName] = useState('')
  const [source, setSource] = useState<string[]>([])
  const [industry, setIndustry] = useState<string[]>([])
  const [platform, setPlatform] = useState<string[]>([])
  const [teamSize, setTeamSize] = useState('')
  const [appearance, setAppearance] = useState<'light' | 'dark' | 'system'>('light')
  const [appearanceTouched, setAppearanceTouched] = useState(false)

  const toggle = (setter: (fn: (prev: string[]) => string[]) => void, v: string): void => {
    setter(prev => (prev.includes(v) ? prev.filter(x => x !== v) : [...prev, v]))
  }
  const finish = (skipped: boolean): void => {
    const answers: OnboardingAnswers = {
      done: true, skipped, name: name.trim(), source, industry, platform,
      teamSize, appearance, at: new Date().toISOString(),
    }
    if (!skipped && appearanceTouched) applyOnboardingAppearance(appearance)
    markOnboardingDone(answers)
    props.onDone(answers)
  }
  const pickAppearance = (id: 'light' | 'dark' | 'system'): void => {
    setAppearance(id)
    setAppearanceTouched(true)
    applyOnboardingAppearance(id)
  }

  return (
    <div style={root} data-hl-onboarding="" role="dialog" aria-modal="true" aria-label="新手引导">
      <div style={card}>
        <div style={topRow}>
          <div style={dots} aria-label={`第 ${step + 1} 步，共 3 步`}>
            {[0, 1, 2].map(i => <span key={i} style={dot(i === step, i < step)} />)}
          </div>
          <span>第 {step + 1} 步 · 共 3 步</span>
          <button type="button" style={skipBtn} onClick={() => finish(true)}>跳过</button>
        </div>

        {step === 0 && (
          <>
            <h1 style={title}>先认识一下你</h1>
            <p style={sub}>我们会用它来称呼你，并让首页更懂你的行业。</p>
            <div>
              <label style={fieldLabel} htmlFor="hl-onb-name">怎么称呼你</label>
              <input
                id="hl-onb-name" style={input} value={name} maxLength={24}
                placeholder="例如：小林 / 南风工作室"
                onChange={e => setName(e.target.value)}
              />
            </div>
            <div>
              <span style={fieldLabel}>你从哪里知道我们（可多选）</span>
              <div style={pillWrap}>
                {SOURCES.map((s) => {
                  const on = source.includes(s)
                  return (
                    <button key={s} type="button" style={pill(on)} aria-pressed={on}
                      onClick={() => toggle(setSource, s)}>{s}</button>
                  )
                })}
              </div>
            </div>
          </>
        )}

        {step === 1 && (
          <>
            <h1 style={title}>多了解一点</h1>
            <p style={sub}>选几项你常做的事——我们会据此调整模板推荐顺序。</p>
            <div>
              <span style={fieldLabel}>你的行业 / 品类（可多选）</span>
              <div style={pillWrap}>
                {INDUSTRIES.map((s) => {
                  const on = industry.includes(s)
                  return (
                    <button key={s} type="button" style={pill(on)} aria-pressed={on}
                      onClick={() => toggle(setIndustry, s)}>{s}</button>
                  )
                })}
              </div>
            </div>
            <div>
              <span style={fieldLabel}>你主要在哪些平台做内容（可多选）</span>
              <div style={pillWrap}>
                {PLATFORMS.map((s) => {
                  const on = platform.includes(s)
                  return (
                    <button key={s} type="button" style={pill(on)} aria-pressed={on}
                      onClick={() => toggle(setPlatform, s)}>{s}</button>
                  )
                })}
              </div>
            </div>
            <div>
              <span style={fieldLabel}>团队规模</span>
              <div style={pillWrap}>
                {TEAM_SIZES.map((s) => {
                  const on = teamSize === s
                  return (
                    <button key={s} type="button" style={pill(on)} aria-pressed={on}
                      onClick={() => setTeamSize(prev => (prev === s ? '' : s))}>{s}</button>
                  )
                })}
              </div>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <h1 style={title}>选一个喜欢的外观</h1>
            <p style={sub}>随时可以在「设置」里更改。</p>
            <div style={choices}>
              {APPEARANCES.map((a) => {
                const on = appearance === a.id
                return (
                  <button key={a.id} type="button" style={choice(on)} aria-pressed={on}
                    onClick={() => pickAppearance(a.id)}>
                    <span style={choiceTitle(on)}>{on ? '✓ ' : ''}{a.title}</span>
                    <span style={choiceDesc(on)}>{a.desc}</span>
                  </button>
                )
              })}
            </div>
          </>
        )}

        <div style={actions}>
          {step > 0 && (
            <button type="button" style={btn(false, false)} onClick={() => setStep(prev => (prev - 1) as 0 | 1 | 2)}>上一步</button>
          )}
          {step < 2 ? (
            <button type="button" style={btn(true, false)} onClick={() => setStep(prev => (prev + 1) as 0 | 1 | 2)}>下一步</button>
          ) : (
            <button type="button" style={btn(true, false)} onClick={() => finish(false)}>完成，开始创作</button>
          )}
        </div>
      </div>
    </div>
  )
}
