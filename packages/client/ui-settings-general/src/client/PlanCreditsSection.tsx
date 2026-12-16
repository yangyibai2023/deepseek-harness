/**
 * HeightLab「套餐与积分」section（2026-11-01，对标 WorkBuddy 信息结构）：
 * 当前套餐卡 → 积分总览（套餐基础/加油包与奖励）→ 积分明细（概览/消耗）→ 加油包购买。
 * 数据源：/hl/credits 桥代理（= 网关 /api/commercial/credits/overview，单一事实源）。
 *
 * ⭐⭐⭐O513-D1（2026-12-16 用户令「积分消耗显示明细以及真实消耗非常重要」）：
 * 消耗明细改接 New API usage 真源（桥代理透传服务端 /credits/consumptions）。
 * 旧实现读 commercialLedgerEntries——聊天/媒体扣费都发生在 New API 侧，
 * ledger 生产从不写消耗行 ⇒ 明细永远空白（两账号实测「从未显示消耗」根因）。
 * 展示积分一律消费服务端预换算字段（displayCredits/displayTotalUnits），⛔ 本地换算。
 */
import { useCallback, useEffect, useState } from 'react'
import { PlanUpgrade } from './PlanUpgrade.tsx'
import { TierBadge } from './TierBadge.tsx'
import { AgreementModal } from './AgreementModal.tsx'
import { MEMBER_AGREEMENT_TITLE } from './MemberAgreement.ts'

interface CreditBucketView {
  kind: 'plan' | 'booster' | 'reward'
  units: number
  unitsInitial: number
  expiresAt: number
  displayUnits?: number
}

/** O513-D1：消耗明细行（New API usage 真源；displayCredits 服务端预换算）。 */
interface ConsumptionRow {
  completedAt: number
  model: string
  inputTokens: number
  outputTokens: number
  units: number
  displayCredits: number
}

interface ConsumptionSummary {
  days: number
  units: number
  displayCredits: number
  truncated: boolean
}

interface ConsumptionPage {
  items: ConsumptionRow[]
  pagination: { page: number; pageSize: number; total: number }
  summary: ConsumptionSummary | null
}

interface BoosterSkuView {
  id: string
  name: string
  amount: number
  credits: number
  displayCredits?: number
  tagline: string
}

interface CreditsOverview {
  tier: string
  tierLabel: string
  canBuyBooster: boolean
  plan: { name?: string; cycle?: string; periodEnd?: number; remainingMs?: number } | null
  totalUnits?: number
  displayTotalUnits?: number
  planUnits?: number
  displayPlanUnits?: number
  boosterUnits?: number
  displayBoosterUnits?: number
  rewardUnits?: number
  displayRewardUnits?: number
  buckets: CreditBucketView[]
  latestExpiry: number | null
  boosters: BoosterSkuView[]
}

const cardStyle: React.CSSProperties = {
  padding: '16px',
  borderRadius: 14,
  background: 'var(--dsw-alias-bg-layer-2)',
  border: '1px solid var(--dsw-alias-border-l2)',
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
}

const bigNumberStyle: React.CSSProperties = {
  fontSize: 34,
  fontWeight: 700,
  lineHeight: 1.1,
}

function formatUnits(value: number): string {
  return Number.isFinite(value) ? value.toLocaleString('zh-CN') : '—'
}

function formatDate(ms: number | null | undefined): string {
  if (ms === undefined || ms === null || !Number.isFinite(ms)) return '—'
  const date = new Date(ms)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const KIND_LABEL: Record<CreditBucketView['kind'], string> = {
  plan: '套餐基础积分',
  booster: '加油包积分',
  reward: '平台奖励积分',
}

/* ── O513-D1：消耗明细（New API usage 真源）───────────────────────────── */

const CONSUMPTION_PAGE_SIZE = 50

function formatConsumedCredits(value: number): string {
  if (!Number.isFinite(value)) return '—'
  // 整数不带小数点，小额保留 2 位；负数（回冲）保留正负号语义由调用方处理。
  return Number.isInteger(value) ? value.toLocaleString('zh-CN') : value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function formatConsumptionTime(completedAtSeconds: number): string {
  if (!Number.isSafeInteger(completedAtSeconds) || completedAtSeconds <= 0) return '—'
  return formatDate(completedAtSeconds * 1000)
}

/** 「套餐与积分」设置页：单一数据源 /hl/credits。 */
export function PlanCreditsSection(): React.ReactElement {
  const [data, setData] = useState<CreditsOverview | null>(null)
  const [loadError, setLoadError] = useState<string>()
  const [tab, setTab] = useState<'overview' | 'consumptions'>('overview')
  const [planUpgradeOpen, setPlanUpgradeOpen] = useState(false)
  const [agreementOpen, setAgreementOpen] = useState(false)
  const [agreementAccepted, setAgreementAccepted] = useState(true)
  const [selectedSku, setSelectedSku] = useState<string | null>(null)
  const [busySku, setBusySku] = useState<string | null>(null)
  const [buyError, setBuyError] = useState<string>()

  /* O513-D1 消耗明细状态：真源分页 + 近 N 天合计。加载失败不拖垮整页
   *（明细区独立提示），与 FIX-23「不显示误导信息」同一哲学。 */
  const [consumptionRows, setConsumptionRows] = useState<ConsumptionRow[]>([])
  const [consumptionSummary, setConsumptionSummary] = useState<ConsumptionSummary | null>(null)
  const [consumptionPage, setConsumptionPage] = useState(1)
  const [consumptionTotal, setConsumptionTotal] = useState(0)
  const [consumptionLoading, setConsumptionLoading] = useState(false)
  const [consumptionError, setConsumptionError] = useState<string>()

  /* FIX-23（0.5.5）：失败原因分因提示——与 FIX-7a「不显示误导信息」同一哲学。
   * 404 = 本地桥无 /hl/credits 路由 → runtime 过旧（混装/升级未完成），引导更新；
   * 401/403 = 登录态失效，引导重新登录；其余 HTTP / 网络错 = 服务暂不可用可重试。 */
  const reload = useCallback((): void => {
    setLoadError(undefined)
    void fetch('/hl/credits').then((res) => {
      if (res.ok) return res.json()
      if (res.status === 404) {
        return Promise.reject(new Error('当前应用版本过旧，会员服务不可用；请把 HeightLab 更新到最新版本。'))
      }
      if (res.status === 401 || res.status === 403) {
        return Promise.reject(new Error('登录状态已失效，请重新登录后再查看会员信息。'))
      }
      return Promise.reject(new Error(`会员服务暂时不可用（HTTP ${res.status}），请稍后重试。`))
    })
      .then((json) => { setData(json as CreditsOverview); setLoadError(undefined) })
      .catch((err) => {
        const message = err instanceof Error ? err.message : String(err)
        setLoadError(/failed to fetch|networkerror|load failed/i.test(message)
          ? '网络连接不可用，请检查网络后重试。'
          : message)
      })
  }, [])
  useEffect(() => { reload() }, [reload])

  /* O513-D1：消耗明细加载（New API usage 真源，服务端预换算 displayCredits）。
   * append=true 时为「加载更多」翻页；404 与 /hl/credits 同因（runtime 过旧）。 */
  const loadConsumptions = useCallback((page: number, append: boolean): void => {
    setConsumptionLoading(true)
    setConsumptionError(undefined)
    const withSummary = page === 1 ? '&withSummary=1' : ''
    void fetch(`/hl/credits-consumptions?page=${String(page)}&pageSize=${String(CONSUMPTION_PAGE_SIZE)}${withSummary}`)
      .then((res) => {
        if (res.ok) return res.json() as Promise<ConsumptionPage>
        if (res.status === 404) {
          return Promise.reject(new Error('当前应用版本过旧，消耗明细不可用；请把 HeightLab 更新到最新版本。'))
        }
        if (res.status === 401 || res.status === 403) {
          return Promise.reject(new Error('登录状态已失效，请重新登录后再查看消耗明细。'))
        }
        return Promise.reject(new Error(`消耗明细暂时不可用（HTTP ${res.status}），请稍后重试。`))
      })
      .then((json) => {
        setConsumptionRows(prev => append ? [...prev, ...json.items] : json.items)
        setConsumptionPage(page)
        setConsumptionTotal(json.pagination?.total ?? 0)
        if (json.summary !== null && json.summary !== undefined) setConsumptionSummary(json.summary)
        setConsumptionError(undefined)
      })
      .catch((err) => {
        const message = err instanceof Error ? err.message : String(err)
        setConsumptionError(/failed to fetch|networkerror|load failed/i.test(message)
          ? '网络连接不可用，请检查网络后重试。'
          : message)
      })
      .finally(() => setConsumptionLoading(false))
  }, [])
  useEffect(() => { loadConsumptions(1, false) }, [loadConsumptions])

  const buyBooster = useCallback(async (skuId: string, amount: number) => {
    setBusySku(skuId)
    setBuyError(undefined)
    try {
      const res = await fetch('/hl/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount, paymentMethod: 'alipay', planTier: skuId }),
      })
      const body = await res.json().catch(() => ({}) as { checkout?: { checkoutUrl?: string } }) as { checkout?: { checkoutUrl?: string } }
      if (res.ok && body.checkout?.checkoutUrl !== undefined && body.checkout.checkoutUrl !== '') {
        const tauri = (globalThis as { __TAURI__?: { core?: { invoke?: (cmd: string, args?: unknown) => Promise<unknown> } } }).__TAURI__
        if (typeof tauri?.core?.invoke === 'function') {
          try {
            await tauri.core.invoke('open_payment', { url: body.checkout.checkoutUrl })
          } catch {
            /* 2026-11-05（0.5.5 深查 B6）：壳开窗失败不再吞掉——退回系统浏览器。
             * L3-B6（0.5.7）：退回仍可能被弹窗拦截（window.open 返回 null），
             * 必须显性报错，不能让用户以为点了没反应。 */
            const fallback = window.open(body.checkout.checkoutUrl, '_blank', 'noopener')
            if (fallback === null) {
              setBuyError('支付页面未能打开（可能被浏览器拦截）。请允许弹窗后重试；若已扣款请勿重复支付。')
            }
          }
        } else {
          const fallback = window.open(body.checkout.checkoutUrl, '_blank', 'noopener')
          if (fallback === null) {
            setBuyError('支付页面未能打开（可能被浏览器拦截）。请允许弹窗后重试；若已扣款请勿重复支付。')
          }
        }
      } else {
        setBuyError('下单失败，请稍后重试或联系客服。')
      }
    } catch (error) {
      setBuyError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusySku(null)
      reload()
    }
  }, [reload])

  const canBuyBooster = data?.canBuyBooster === true
  const boosters = data?.boosters ?? []

  return (
    <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 620 }}>
      {/* 当前套餐卡 */}
      <div style={{ ...cardStyle, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {/* FIX-23（0.5.5）：tierLabel 未知时传 undefined → TierBadge 灰「—」，不冒充真实档位。 */}
          <TierBadge tierLabel={data?.tierLabel} />
          {data?.plan?.name !== undefined && data.plan.name !== ''
            ? <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }}>{data.plan.name}</span>
            : null}
        </div>
        <button
          type="button"
          onClick={() => { setPlanUpgradeOpen(true) }}
          style={{
            padding: '8px 18px', borderRadius: 10, border: 'none', cursor: 'pointer',
            background: 'var(--dsw-alias-button-primary-fill, #111)',
            color: 'var(--dsw-alias-label-primary-foreground, #fff)', fontSize: 13, fontWeight: 600,
          }}
        >升级套餐</button>
      </div>

      {/* 积分总览 */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <span style={bigNumberStyle}>{formatUnits(data?.displayTotalUnits ?? data?.totalUnits ?? 0)}</span>
          <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }}>总剩余积分</span>
        </div>
        <div style={{ display: 'flex', gap: 24, marginTop: 6 }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }}>套餐基础积分</div>
            <div style={{ fontSize: 16, fontWeight: 600, marginTop: 2 }}>{formatUnits(data?.displayPlanUnits ?? 0)}</div>
          </div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }}>{canBuyBooster ? '加油包与奖励积分' : '奖励积分'}</div>
            <div style={{ fontSize: 16, fontWeight: 600, marginTop: 2 }}>
              {formatUnits((data?.displayBoosterUnits ?? 0) + (data?.displayRewardUnits ?? 0))}
            </div>
          </div>
          {/* O513-D4：已消耗直接给数，不让用户做减法。口径 = 近 30 天 New API
           * usage 合计（服务端预换算），与消耗明细 tab 同一真源。 */}
          {consumptionSummary !== null && (
            <div>
              <div style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }}>近 {consumptionSummary.days} 天已消耗</div>
              <div style={{ fontSize: 16, fontWeight: 600, marginTop: 2 }}>
                {formatConsumedCredits(consumptionSummary.displayCredits)}
                {consumptionSummary.truncated ? '+' : ''} 积分
              </div>
            </div>
          )}
        </div>
        {data?.latestExpiry !== null && data?.latestExpiry !== undefined
          ? <div style={{ fontSize: 11, color: 'var(--dsw-alias-label-tertiary)' }}>最近一批积分到期：{formatDate(data.latestExpiry)}</div>
          : null}
        {loadError !== undefined && (
          <div style={{ fontSize: 12, color: 'var(--dsw-alias-danger, #c0392b)', display: 'flex', alignItems: 'center', gap: 10 }}>
            <span>{loadError}</span>
            <button
              type="button"
              onClick={reload}
              style={{
                padding: '3px 12px', borderRadius: 8, fontSize: 12, cursor: 'pointer',
                border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent',
                color: 'var(--dsw-alias-label-primary, #111)',
              }}
            >重试</button>
          </div>
        )}
      </div>

      {/* 积分明细（概览 / 消耗） */}
      <div style={{ ...cardStyle, gap: 12 }}>
        <div style={{ display: 'flex', gap: 6 }}>
          {(['overview', 'consumptions'] as const).map(key => (
            <button
              key={key}
              type="button"
              onClick={() => { setTab(key) }}
              style={{
                padding: '6px 14px', borderRadius: 999, fontSize: 13, cursor: 'pointer',
                border: tab === key ? 'none' : '1px solid var(--dsw-alias-border-l2)',
                background: tab === key ? 'var(--dsw-alias-button-primary-fill, #111)' : 'transparent',
                color: tab === key ? 'var(--dsw-alias-label-primary-foreground, #fff)' : 'var(--dsw-alias-label-primary, #111)',
                fontWeight: tab === key ? 600 : 400,
              }}
            >{key === 'overview' ? '积分概览' : '消耗明细'}</button>
          ))}
        </div>

        {tab === 'overview' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {(data?.buckets ?? []).length === 0
              ? <div style={{ fontSize: 13, color: 'var(--dsw-alias-label-tertiary)' }}>暂无可用积分。升级套餐后，积分会在这里按来源与有效期展示。</div>
              : (data?.buckets ?? []).map(bucket => (
                <div key={`${bucket.kind}-${bucket.expiresAt}-${bucket.units}`}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                    <span style={{ fontWeight: 600 }}>{KIND_LABEL[bucket.kind]}</span>
                    <span>剩余 {formatUnits(bucket.displayUnits ?? bucket.units)}</span>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--dsw-alias-label-tertiary)', margin: '2px 0 6px' }}>
                    到期 {formatDate(bucket.expiresAt)}
                    · 已消耗 {bucket.unitsInitial > 0 ? Math.round((1 - bucket.units / bucket.unitsInitial) * 100) : 0}%
                    · 剩余 {bucket.unitsInitial > 0 ? Math.round(bucket.units / bucket.unitsInitial * 100) : 0}%
                  </div>
                  <div style={{ height: 6, borderRadius: 3, background: 'var(--dsw-alias-bg-layer-2, rgba(0,0,0,0.05))' }}>
                    <div style={{
                      height: 6, borderRadius: 3,
                      width: `${bucket.unitsInitial > 0 ? Math.min(100, Math.max(0, Math.round(bucket.units / bucket.unitsInitial * 100))) : 0}%`,
                      background: 'var(--dsw-alias-button-primary-fill, #111)',
                    }} />
                  </div>
                </div>
              ))}
          </div>
        )}

        {tab === 'consumptions' && (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {/* O513-D1：明细 = New API usage 真源（每条 = 一次真实扣费）。
             * 口径说明固定在列头，负数（回冲）如实显示 +。 */}
            {consumptionSummary !== null && (
              <div style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)', paddingBottom: 6 }}>
                近 {consumptionSummary.days} 天已消耗 {formatConsumedCredits(consumptionSummary.displayCredits)}{consumptionSummary.truncated ? '+' : ''} 积分
              </div>
            )}
            {consumptionError !== undefined
              ? (
                <div style={{ fontSize: 13, color: 'var(--dsw-alias-danger, #c0392b)', display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span>{consumptionError}</span>
                  <button
                    type="button"
                    onClick={() => { loadConsumptions(1, false) }}
                    style={{
                      padding: '3px 12px', borderRadius: 8, fontSize: 12, cursor: 'pointer',
                      border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent',
                      color: 'var(--dsw-alias-label-primary, #111)',
                    }}
                  >重试</button>
                </div>
              )
              : consumptionRows.length === 0 && !consumptionLoading
                ? <div style={{ fontSize: 13, color: 'var(--dsw-alias-label-tertiary)' }}>暂无消耗记录。</div>
                : consumptionRows.map((row, index) => (
                  <div
                    key={`${String(row.completedAt)}-${row.model}-${String(index)}`}
                    style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '8px 0', borderBottom: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,0.05))', fontSize: 13 }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div>{row.model !== '' ? row.model : '模型调用'}</div>
                      {/* O513-D1 追加拍板（1216 用户）：明细行 ⛔ 显示 token 数——
                          用户只关心积分（「只显示积分就行了，把 Token 隐藏」）。 */}
                      <div style={{ fontSize: 11, color: 'var(--dsw-alias-label-tertiary)' }}>
                        {formatConsumptionTime(row.completedAt)}
                      </div>
                    </div>
                    <div style={{ fontWeight: 600, flexShrink: 0 }}>
                      {row.units < 0 ? '+' : '−'}{formatConsumedCredits(Math.abs(row.displayCredits))} 积分
                    </div>
                  </div>
                ))}
            {consumptionRows.length > 0 && consumptionRows.length < consumptionTotal && (
              <button
                type="button"
                disabled={consumptionLoading}
                onClick={() => { loadConsumptions(consumptionPage + 1, true) }}
                style={{
                  marginTop: 8, padding: '6px 14px', borderRadius: 999, fontSize: 12, cursor: consumptionLoading ? 'wait' : 'pointer',
                  border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent',
                  color: 'var(--dsw-alias-label-primary, #111)', alignSelf: 'center',
                  opacity: consumptionLoading ? 0.5 : 1,
                }}
              >{consumptionLoading ? '加载中…' : `加载更多（共 ${formatUnits(consumptionTotal)} 条）`}</button>
            )}
          </div>
        )}
      </div>

      {/* 加油包（未购套餐 → 整区灰置 + 悬浮提示）
       * 2026-11-25（用户拍板「加油包那些 UI 取消掉，隐藏掉后面再说」）：
       * 整个区块按 canBuyBooster 隐藏，而 canBuyBooster 由服务端
       * BOOSTER_ENABLED 单点控制（当前 false）。恢复销售只需把服务端
       * 开关改 true——前端无需再改，也不需要发版。 */}
      {canBuyBooster && (
        <div style={{ ...cardStyle }} title={undefined}>
          <div style={{ fontSize: 14, fontWeight: 600 }}>加油包</div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {boosters.map((sku) => {
              const selected = selectedSku === sku.id
              const disabled = !canBuyBooster || busySku !== null
              return (
                <div
                  key={sku.id}
                  onClick={() => { if (!disabled) setSelectedSku(sku.id) }}
                  style={{
                    flex: '1 1 160px', padding: '12px 14px', borderRadius: 12, cursor: disabled ? 'not-allowed' : 'pointer',
                    border: selected ? '2px solid var(--dsw-alias-button-primary-fill, #111)' : '1px solid var(--dsw-alias-border-l2)',
                    background: disabled ? 'var(--dsw-alias-bg-layer-2, rgba(0,0,0,0.03))' : selected ? 'rgba(0,0,0,0.03)' : 'transparent',
                    opacity: disabled ? 0.55 : 1,
                    display: 'flex', flexDirection: 'column', gap: 4,
                  }}
                >
                  <div style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }}>{sku.tagline}</div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{sku.name}</div>
                  <div style={{ fontSize: 15, fontWeight: 700 }}>¥{sku.amount}</div>
                  <div style={{ fontSize: 11, color: 'var(--dsw-alias-label-tertiary)' }}>{formatUnits(sku.displayCredits ?? sku.credits)} 积分 · 12 个月有效</div>
                </div>
              )
            })}
          </div>
          {canBuyBooster && boosters.length > 0 && (
            <>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer', userSelect: 'none' }}>
                <input type="checkbox" checked={agreementAccepted} onChange={(event) => { setAgreementAccepted(event.target.checked) }} style={{ margin: 0, cursor: 'pointer' }} />
                <span>
                  我已阅读并同意
                  <a
                    role="button"
                    tabIndex={0}
                    onClick={(event) => { event.preventDefault(); setAgreementOpen(true) }}
                    onKeyDown={(event) => { if (event.key === 'Enter') setAgreementOpen(true) }}
                    style={{ color: 'var(--dsw-alias-label-primary, #111)', textDecoration: 'underline', cursor: 'pointer', marginLeft: 2 }}
                  >《{MEMBER_AGREEMENT_TITLE}》</a>
                </span>
              </label>
              <button
                type="button"
                disabled={selectedSku === null || !agreementAccepted || busySku !== null}
                onClick={() => {
                  const sku = boosters.find(item => item.id === selectedSku)
                  if (sku !== undefined) void buyBooster(sku.id, sku.amount)
                }}
                style={{
                  alignSelf: 'flex-start', padding: '9px 26px', borderRadius: 10, border: 'none', cursor: 'pointer',
                  background: 'var(--dsw-alias-button-primary-fill, #111)',
                  color: 'var(--dsw-alias-label-primary-foreground, #fff)', fontSize: 13, fontWeight: 600,
                  opacity: selectedSku === null || !agreementAccepted || busySku !== null ? 0.5 : 1,
                }}
              >{busySku !== null ? '正在下单…' : '购买加油包'}</button>
              {buyError !== undefined && <div style={{ fontSize: 12, color: 'var(--dsw-alias-danger, #c0392b)' }}>{buyError}</div>}
            </>
          )}
        </div>
      )}

      {planUpgradeOpen && <PlanUpgrade close={() => { setPlanUpgradeOpen(false) }} />}
      {agreementOpen && <AgreementModal close={() => { setAgreementOpen(false) }} onAccept={() => { setAgreementAccepted(true); setAgreementOpen(false) }} />}
    </div>
  )
}
