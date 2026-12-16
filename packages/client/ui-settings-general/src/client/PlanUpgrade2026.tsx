/**
 * ⭐⭐⭐O513（2026-12-16 用户定档）：2026 四档订阅页（1 个人版 + 3 企业版）。
 *
 * 版式与文案口径逐字遵循定档包 pricing_v11.html / HANDOVER_2026_pricing.md：
 *   · 三 tab：个人版（单卡）/ 企业版（三卡并排，旗舰主推）/ 套餐对比（全字段表）；
 *   · APP 永久使用 ｜ 算力自购买之日起 365 天有效；加油包 100 元起充；
 *   · 视频只讲「最低 X 元/秒」+「最低 5 秒起」，不写积分/折扣；
 *   · 视觉：黑白灰规范 + 克莱因蓝 #002FA7 主强调（用户 1216 拍板采用 v11 主色）。
 *
 * 数据源：/hl/plans 的 plans.tiers2026（服务端 PLANS_2026_ENABLED 下发；
 * 不存在时由 PlanUpgrade 走旧三档渲染——本组件只在 2026 态挂载）。
 * 结账：POST /hl/checkout（amount + planTier + planCycle），服务端按金额反查档位。
 */
import { useCallback, useEffect, useState } from 'react'
import { AgreementModal } from './AgreementModal.tsx'

export interface PlanTier2026View {
  id: string
  name: string
  nameEn: string
  badge: string
  positioning: string
  amount: number
  credits: number
  imageQuota: string
  imageCreditsPerPiece: number
  videoCreditsPerSecond: number
  accounts: string
  teamCollab: boolean
  features: readonly string[]
  enterpriseExclusive: readonly string[]
  capacity: { images: number | 'unlimited'; videoSeconds: number }
}

export interface BoosterSku2026View {
  id: string
  name: string
  amount: number
  displayCredits: number
  custom: boolean
}

export interface PlanCatalog2026 {
  tiers2026: readonly PlanTier2026View[]
  boosters2026: readonly BoosterSku2026View[]
  coreCapsules2026: readonly string[]
}

const KB = '#002FA7'
const KB_TINT = '#EEF2FB'
const INK = '#0B1220'

const card: React.CSSProperties = {
  flex: '1 1 340px', maxWidth: 520, minWidth: 0,
  padding: '22px 22px 18px', borderRadius: 16,
  background: 'var(--dsw-alias-bg-layer-1, #fff)',
  border: '1.5px solid var(--dsw-alias-border-l2, #E5E7EB)',
  display: 'flex', flexDirection: 'column', gap: 12,
  position: 'relative', boxSizing: 'border-box',
}
const cardHot: React.CSSProperties = {
  ...card, borderColor: KB, borderWidth: 2,
  boxShadow: '0 6px 24px rgba(0,47,167,0.12)',
}
const badge = (hot: boolean): React.CSSProperties => ({
  position: 'absolute', top: 14, right: 14,
  padding: '4px 12px', borderRadius: 999, fontSize: 12, fontWeight: 600,
  background: hot ? KB : KB_TINT, color: hot ? '#fff' : KB,
})
const nameRow: React.CSSProperties = { display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 4 }
const posStyle: React.CSSProperties = { fontSize: 13, color: 'var(--dsw-alias-label-tertiary, #6b7280)', minHeight: 18 }
const priceRow: React.CSSProperties = { display: 'flex', alignItems: 'baseline', gap: 8 }
const priceNum: React.CSSProperties = { fontSize: 44, fontWeight: 900, letterSpacing: '-0.02em', color: INK }
const pricePer: React.CSSProperties = { fontSize: 13, color: 'var(--dsw-alias-label-tertiary, #6b7280)', fontWeight: 600 }
const ctaBtn = (hot: boolean, disabled: boolean): React.CSSProperties => ({
  width: '100%', padding: '12px 0', borderRadius: 8, fontSize: 14, fontWeight: 700,
  cursor: disabled ? 'not-allowed' : 'pointer', border: 'none',
  background: disabled ? 'rgba(127,127,127,0.25)' : (hot ? KB : INK),
  color: '#fff', opacity: disabled ? 0.5 : 1,
})
const line: React.CSSProperties = { height: 1, background: 'var(--dsw-alias-border-l2, #E5E7EB)', margin: '4px 0' }
const kRow: React.CSSProperties = { display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13 }
const kLabel: React.CSSProperties = { color: 'var(--dsw-alias-label-tertiary, #6b7280)', flexShrink: 0 }
const kValue: React.CSSProperties = { fontWeight: 700, color: INK, textAlign: 'right' }
const kSub: React.CSSProperties = { fontSize: 11, color: 'var(--dsw-alias-label-tertiary, #9CA3AF)', fontWeight: 400, display: 'block' }
const coreBox: React.CSSProperties = {
  border: `1px solid ${KB}`, borderRadius: 10, padding: '10px 12px',
  display: 'flex', flexDirection: 'column', gap: 8,
}
const coreTitle: React.CSSProperties = { fontSize: 12, fontWeight: 700, color: KB }
const capsuleWrap: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 6 }
const capsule: React.CSSProperties = {
  padding: '4px 10px', borderRadius: 999, fontSize: 12,
  background: KB_TINT, color: INK,
}
const featureList: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 7, margin: 0, padding: 0, listStyle: 'none' }
const featureItem: React.CSSProperties = { display: 'flex', gap: 8, fontSize: 13, lineHeight: '19px', color: INK }
const dot: React.CSSProperties = {
  width: 6, height: 6, borderRadius: 999, background: KB, flexShrink: 0, marginTop: 6,
}
const duoBox: React.CSSProperties = {
  border: `1px solid ${KB}`, borderRadius: 10, padding: '10px 12px',
  background: KB_TINT, display: 'flex', flexDirection: 'column', gap: 6,
}
const duoTitle: React.CSSProperties = { fontSize: 12, fontWeight: 700, color: KB }
const topupNote: React.CSSProperties = { fontSize: 12, color: 'var(--dsw-alias-label-tertiary, #9CA3AF)', lineHeight: '18px' }
const tabWrap: React.CSSProperties = { display: 'flex', justifyContent: 'center', gap: 8, margin: '6px 0 14px' }
const tabBtn = (on: boolean): React.CSSProperties => ({
  padding: '8px 22px', borderRadius: 999, fontSize: 14, cursor: 'pointer', border: 'none',
  background: on ? INK : 'var(--dsw-alias-bg-layer-2, #E9ECF2)',
  color: on ? '#fff' : INK, fontWeight: on ? 700 : 500,
})
const check = (on: boolean): React.CSSProperties => ({ color: on ? KB : '#C4C9D4', fontWeight: 900, textAlign: 'center' })
const tbl: React.CSSProperties = { width: '100%', borderCollapse: 'collapse', fontSize: 13 }
const th: React.CSSProperties = { padding: '10px 12px', textAlign: 'center', fontWeight: 700, color: INK, borderBottom: '1.5px solid var(--dsw-alias-border-l2, #E5E7EB)' }
const td: React.CSSProperties = { padding: '9px 12px', textAlign: 'center', color: INK, borderBottom: '1px solid var(--dsw-alias-border-l2, #E5E7EB)' }
const grpTd: React.CSSProperties = { padding: '8px 12px', fontWeight: 700, color: 'var(--dsw-alias-label-tertiary, #6b7280)', background: 'var(--dsw-alias-bg-layer-2, #F3F4F6)', fontSize: 12 }

function yuan(secondsCredits: number): string {
  return (secondsCredits / 1000).toFixed(2)
}

function videoMetric(t: PlanTier2026View): React.ReactNode {
  return (
    <>
      最低 {yuan(t.videoCreditsPerSecond)} 元/秒
      <span style={kSub}>最低 5 秒起</span>
    </>
  )
}

export function PlanUpgrade2026({ close }: { close: () => void }): React.ReactElement {
  const [data, setData] = useState<PlanCatalog2026 | null>(null)
  const [loadError] = useState<string>()
  const [tab, setTab] = useState<'p' | 'e' | 'c'>('p')
  const [busyTier, setBusyTier] = useState<string>()
  const [error, setError] = useState<string>()
  const [agreementAccepted, setAgreementAccepted] = useState(true)
  const [agreementOpen, setAgreementOpen] = useState(false)
  const [pendingTier, setPendingTier] = useState<string>()
  const [customAmount, setCustomAmount] = useState('')
  const [customError, setCustomError] = useState<string>()

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        const res = await fetch('/hl/plans', { signal: controller.signal })
        if (!res.ok) throw new Error(`HTTP ${String(res.status)}`)
        const body = (await res.json()) as { plans?: PlanCatalog2026 }
        if (body.plans?.tiers2026 === undefined) throw new Error('2026 目录未启用')
        setData(body.plans)
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : String(err))
      }
    })()
    return () => { controller.abort() }
  }, [])

  const startCheckout = useCallback(async (amount: number, planTier: string, planCycle: string) => {
    setBusyTier(planTier + String(amount))
    setError(undefined)
    try {
      const methods: Array<'alipay' | 'wxpay'> = ['alipay', 'wxpay']
      let result: { checkout?: { checkoutUrl?: string; checkout_url?: string }; error?: string } = {}
      let lastError = ''
      for (const paymentMethod of methods) {
        const res = await fetch('/hl/checkout', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ amount, paymentMethod, planTier, planCycle }),
        })
        result = (await res.json().catch(() => ({}))) as typeof result
        if (res.ok) break
        lastError = result.error ?? `HTTP ${String(res.status)}`
        result = {}
      }
      if (result.checkout === undefined && lastError !== '') throw new Error(lastError)
      const url = result.checkout?.checkoutUrl ?? result.checkout?.checkout_url
      if (url !== undefined && url !== '') {
        const tauri = (globalThis as { __TAURI__?: { core?: { invoke?: (cmd: string, args?: unknown) => Promise<unknown> } } }).__TAURI__
        if (typeof tauri?.core?.invoke === 'function') {
          try {
            await tauri.core.invoke('open_payment', { url })
          } catch {
            window.open(url, '_blank', 'noopener')
          }
        } else {
          window.open(url, '_blank', 'noopener')
        }
      } else if (result.checkout === undefined) {
        throw new Error(lastError !== '' ? lastError : '收银台暂不可用，请稍后重试')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyTier(undefined)
    }
  }, [])

  const buy = useCallback((tierId: string, amount: number) => {
    if (!agreementAccepted) { setAgreementOpen(true); return }
    void startCheckout(amount, tierId, 'permanent')
  }, [agreementAccepted, startCheckout])

  const buyBooster = useCallback((amount: number) => {
    if (!agreementAccepted) { setAgreementOpen(true); return }
    const n = Number(customAmount === '' ? amount : customAmount)
    void startCheckout(n, 'booster-custom', 'booster2026')
  }, [agreementAccepted, customAmount, startCheckout])

  const submitCustom = useCallback(() => {
    const n = Number(customAmount)
    if (!Number.isInteger(n) || n < 100 || n % 100 !== 0) {
      setCustomError('自定义金额须 ≥100 且为 100 的整数倍')
      return
    }
    setCustomError(undefined)
    if (!agreementAccepted) { setAgreementOpen(true); return }
    void startCheckout(n, 'booster-custom', 'booster2026')
  }, [agreementAccepted, customAmount, startCheckout])

  if (loadError !== undefined) {
    return (
      <div style={{ padding: 24, fontSize: 13, color: 'var(--dsw-alias-danger, #c0392b)' }}>
        套餐目录加载失败：{loadError}
        <button type="button" onClick={() => window.location.reload()} style={{ marginLeft: 10, padding: '3px 12px', borderRadius: 8, border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent', cursor: 'pointer' }}>重试</button>
      </div>
    )
  }
  if (data === null) {
    return <div style={{ padding: 24, fontSize: 13, color: 'var(--dsw-alias-label-tertiary)' }}>加载中…</div>
  }

  const tiers = data.tiers2026
  const solo = tiers.find(t => t.id === 'solo')
  const enterprise = tiers.filter(t => t.id !== 'solo')
  const hot = enterprise.find(t => t.id === 'ef')

  const renderCard = (t: PlanTier2026View, isHot: boolean): React.ReactNode => (
    <div key={t.id} style={isHot ? cardHot : card}>
      <span style={badge(isHot)}>{t.badge}</span>
      <div style={nameRow}>
        <span style={{ fontSize: 20, fontWeight: 900, color: INK }}>{t.name}</span>
        <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.18em', color: isHot ? KB : 'var(--dsw-alias-label-tertiary, #9CA3AF)' }}>{t.nameEn}</span>
      </div>
      <div style={posStyle}>{t.positioning}</div>
      <div style={priceRow}>
        <span style={{ ...priceNum, color: isHot ? KB : INK }}>¥{t.amount.toLocaleString('zh-CN')}</span>
        <span style={pricePer}>/ 永久使用</span>
      </div>
      <button
        type="button" style={ctaBtn(isHot, busyTier !== undefined)}
        disabled={busyTier !== undefined}
        onClick={() => {
          if (!agreementAccepted) { setAgreementOpen(true); setPendingTier(t.id); return }
          buy(t.id, t.amount)
        }}
      >{busyTier === t.id + String(t.amount) ? '正在创建订单…' : '立即开通'}</button>
      <div style={line} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={kRow}><span style={kLabel}>视频单价</span><span style={kValue}>{videoMetric(t)}</span></div>
        <div style={kRow}><span style={kLabel}>图片额度</span><span style={kValue}>{t.imageQuota}</span></div>
        <div style={kRow}><span style={kLabel}>账号</span><span style={kValue}>{t.accounts}</span></div>
      </div>
      <div style={line} />
      <div style={coreBox}>
        <span style={coreTitle}>8 大核心功能</span>
        <div style={capsuleWrap}>
          {data.coreCapsules2026.map(capsuleText => (
            <span key={capsuleText} style={capsule}>{capsuleText}</span>
          ))}
        </div>
      </div>
      <ul style={featureList}>
        {t.features.map(f => (
          <li key={f} style={featureItem}><span style={dot} aria-hidden /><span>{f}</span></li>
        ))}
      </ul>
      {t.enterpriseExclusive.length > 0 && (
        <div style={duoBox}>
          <span style={duoTitle}>企业版专属</span>
          {t.enterpriseExclusive.map(f => (
            <span key={f} style={{ ...featureItem, fontSize: 12 }}><span style={dot} aria-hidden /><span>{f}</span></span>
          ))}
        </div>
      )}
      <div style={{ ...kRow, fontSize: 12 }}><span style={kLabel}>适合</span><span style={{ fontWeight: 600 }}>{t.badge}</span></div>
      <div style={topupNote}>加油包 · 随用随充<br />额度用完随时加，100 元起充；加多少，还是你的会员单价。</div>
    </div>
  )

  const cmpRow = (grp: string, label: string, cells: React.ReactNode[]): React.ReactNode => (
    <>
      {grp !== '' && <tr><td colSpan={5} style={grpTd}>{grp}</td></tr>}
      <tr>
        <td style={{ ...td, textAlign: 'left', fontWeight: 600 }}>{label}</td>
        {cells.map((cell, i) => <td key={String(i)} style={td}>{cell}</td>)}
      </tr>
    </>
  )

  const yes = <span style={check(true)}>✓</span>
  const no = <span style={check(false)}>—</span>

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
      {/* 口径行 */}
      <div style={{ fontSize: 13, color: 'var(--dsw-alias-label-tertiary)', textAlign: 'center', padding: '2px 0 6px' }}>
        APP 永久使用 ｜ 算力自购买之日起 365 天有效
      </div>
      <div style={tabWrap}>
        <button type="button" style={tabBtn(tab === 'p')} onClick={() => { setTab('p') }}>个人版</button>
        <button type="button" style={tabBtn(tab === 'e')} onClick={() => { setTab('e') }}>企业版</button>
        <button type="button" style={tabBtn(tab === 'c')} onClick={() => { setTab('c') }}>套餐对比</button>
      </div>

      {error !== undefined && (
        <div style={{ fontSize: 13, color: 'var(--dsw-alias-danger, #c0392b)', textAlign: 'center' }}>{error}</div>
      )}

      {/* 个人版 */}
      {tab === 'p' && solo !== undefined && (
        <div style={{ display: 'flex', justifyContent: 'center' }}>{renderCard(solo, false)}</div>
      )}

      {/* 企业版三卡 */}
      {tab === 'e' && (
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'stretch' }}>
          {enterprise.map(t => renderCard(t, t.id === hot?.id))}
        </div>
      )}

      {/* 套餐对比 */}
      {tab === 'c' && (
        <div style={{ ...card, maxWidth: 'none' }}>
          <table style={tbl}>
            <thead>
              <tr>
                <th style={{ ...th, textAlign: 'left' }}>套餐对比</th>
                <th style={th}>个人版 SOLO</th>
                <th style={th}>企业轻量版</th>
                <th style={th}>企业标准版</th>
                <th style={{ ...th, color: KB }}>企业旗舰版</th>
              </tr>
            </thead>
            <tbody>
              {cmpRow('额度', '价格', [<>¥899</>, <>¥3,980</>, <>¥8,800</>, <>¥16,800</>])}
              {cmpRow('', '使用期', ['永久使用', '永久使用', '永久使用', '永久使用'])}
              {cmpRow('', '视频单价', enterprise.map(t => <>最低 {yuan(t.videoCreditsPerSecond)} 元/秒</>).concat([]))}
              {cmpRow('', '计费起点', ['最低 5 秒起', '最低 5 秒起', '最低 5 秒起', '最低 5 秒起'])}
              {cmpRow('', '图片额度', tiers.map(t => <span key={t.id}>{t.id === 'ef' ? '不限量' : t.imageQuota.replace('约 ', '').replace('高清图', '')}</span>))}
              {cmpRow('账号与模型', '账号', tiers.map(t => <span key={t.id}>{t.accounts}</span>))}
              {cmpRow('', '全球全模型畅用', [yes, yes, yes, yes])}
              {cmpRow('', '自定义 API 接入', [no, yes, yes, yes])}
              {cmpRow('', 'SOTA 级模型优先使用 · 免排队', [no, yes, yes, yes])}
              {cmpRow('', '多智能体分工干活', [yes, yes, yes, yes])}
              {cmpRow('', '团队共享空间协作', [no, yes, yes, yes])}
              {cmpRow('服务', '专属线上服务群', [no, yes, yes, yes])}
              {cmpRow('', '专属人工客服', [no, yes, yes, yes])}
              {cmpRow('', '项目级上手指导', [no, yes, yes, yes])}
              {cmpRow('功能', '全部功能（8 大核心功能 · 4K 无水印 · 本地知识库 · 声音/形象克隆）',
                [<span key="a" style={check(true)}>✓ 全含</span>, <span key="b" style={check(true)}>✓ 全含</span>, <span key="cc" style={check(true)}>✓ 全含</span>, <span key="dd" style={check(true)}>✓ 全含</span>])}
            </tbody>
          </table>
          <div style={{ ...topupNote, paddingTop: 8 }}>
            算力自购买之日起 365 天有效 ｜ 个人版 1 个账号，企业版多账号不限量 ｜ 虚拟产品，一旦购买不支持退换。
          </div>
        </div>
      )}

      {/* 加油包（四档均可充） */}
      <div style={{ ...card, maxWidth: 'none' }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: INK }}>加油包 · 随用随充</div>
        <div style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }}>
          额度用完随时加，100 元起充；加多少，还是你的会员单价。
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {data.boosters2026.map(b => (
            <button
              key={b.id} type="button"
              style={{ ...ctaBtn(false, busyTier !== undefined), width: 'auto', padding: '10px 22px' }}
              disabled={busyTier !== undefined}
              onClick={() => { setCustomAmount(String(b.amount)); buyBooster(b.amount) }}
            >
              ¥{b.amount} · {b.displayCredits.toLocaleString('zh-CN')} 积分
            </button>
          ))}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              value={customAmount}
              placeholder="自定义（100 的整数倍）"
              inputMode="numeric"
              onChange={(e) => { setCustomAmount(e.target.value.replace(/[^\d]/g, '')); setCustomError(undefined) }}
              style={{ width: 180, height: 38, borderRadius: 8, border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-2)', padding: '0 12px', fontSize: 13, color: INK, boxSizing: 'border-box', outline: 'none' }}
            />
            <button
              type="button" style={{ ...ctaBtn(false, busyTier !== undefined || customAmount === ''), width: 'auto', padding: '10px 18px' }}
              disabled={busyTier !== undefined || customAmount === ''}
              onClick={submitCustom}
            >充值</button>
          </div>
        </div>
        {customError !== undefined && <div style={{ fontSize: 12, color: 'var(--dsw-alias-danger, #c0392b)' }}>{customError}</div>}
        <div style={{ fontSize: 11, color: 'var(--dsw-alias-label-tertiary)' }}>加油包积分有效期：自购买起 365 天 ｜ 虚拟产品，一旦购买不支持退换。</div>
      </div>

      {agreementOpen && (
        <AgreementModal close={() => {
          setAgreementAccepted(true)
          setAgreementOpen(false)
          if (pendingTier !== undefined) {
            const t = tiers.find(x => x.id === pendingTier)
            if (t !== undefined) buy(t.id, t.amount)
            setPendingTier(undefined)
          }
        }} />
      )}
      <button
        type="button" onClick={close}
        style={{ alignSelf: 'center', marginTop: 8, padding: '6px 18px', borderRadius: 999, fontSize: 12, cursor: 'pointer', border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'var(--dsw-alias-label-primary, #111)' }}
      >收起</button>
    </div>
  )
}
