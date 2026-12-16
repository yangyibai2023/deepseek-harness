/**
 * ⭐⭐⭐O513（2026-12-16 用户定档，2026-12-17 按 HeightLab UI 规范重做）：2026 四档订阅页。
 *
 * 内容/文案/结构以定档包 pricing_v11.html + HANDOVER_2026_pricing.md 为准：
 *   · 三 tab：个人版（单卡）/ 企业版（三卡并排，旗舰主推）/ 套餐对比（全字段表）；
 *   · APP 永久使用 ｜ 算力自购买之日起 365 天有效；加油包 100 元起充；
 *   · 视频只讲「最低 X 元/秒」+「最低 5 秒起」，不写积分/折扣；
 *   · 企业版专属（API Key/SOTA/服务群/客服/上手指导）只出现在企业版卡片与对比表；
 *     个人版无「团队共享空间协作」。
 *
 * 视觉遵循 HeightLab UI 规范（docs/70-PLANS/2026-11-29-HeightLab一级页设计规范.md）：
 *   无边框、灰底圆角、主数据大字号、黑白灰为主 + 克莱因蓝强调（暗色自动跟随变量）。
 *   ⛔ 全部样式在 PlanUpgrade2026.module.css，不在本文件写内联样式。
 *
 * 数据源：/hl/plans 的 plans.tiers2026（服务端 PLANS_2026_ENABLED 下发）。
 * 结账：POST /hl/checkout（amount + planTier + planCycle）。
 */
import { useCallback, useEffect, useState } from 'react'
import css from './PlanUpgrade2026.module.css'
import { AgreementModal } from './AgreementModal.tsx'
import { MEMBER_AGREEMENT_TITLE } from './MemberAgreement.ts'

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

type Tab = 'p' | 'e' | 'c' | 'b'

function videoPriceText(t: PlanTier2026View): string {
  return `最低 ${(t.videoCreditsPerSecond / 1000).toFixed(2)} 元/秒`
}

/** 对比表「图片额度」行（与定档表一致：约 X 张 / 不限量）。 */
function imageQuotaCell(t: PlanTier2026View): string {
  if (t.id === 'ef' || t.imageQuota.includes('不限量')) return '不限量'
  return t.imageQuota.replace('高清图', '')
}

/** 对比表「账号」行（定档表：个人版 1 个 / 企业版多账号不限量）。 */
function accountCell(t: PlanTier2026View): string {
  return t.id === 'solo' ? '1 个' : t.accounts
}

/** 权益行：把「爆款视频 1:1 复刻 · …」这种「主标题 · 说明」的主标题加粗。 */
function FeatureLine({ text }: { text: string }): React.ReactElement {
  const idx = text.indexOf(' · ')
  if (idx > 0 && idx <= 14) {
    return (
      <span>
        <span className={css.featureBold}>{text.slice(0, idx)}</span>
        {text.slice(idx)}
      </span>
    )
  }
  return <span>{text}</span>
}

export function PlanUpgrade2026({ close: _close }: { close: () => void }): React.ReactElement {
  const [data, setData] = useState<PlanCatalog2026 | null>(null)
  const [loadError, setLoadError] = useState<string>()
  const [tab, setTab] = useState<Tab>('p')
  const [busyKey, setBusyKey] = useState<string>()
  const [error, setError] = useState<string>()
  const [agreementAccepted, setAgreementAccepted] = useState(true)
  const [agreementOpen, setAgreementOpen] = useState(false)
  const [pendingAction, setPendingAction] = useState<(() => void) | undefined>()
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
        if (!controller.signal.aborted) setLoadError(err instanceof Error ? err.message : String(err))
      }
    })()
    return () => { controller.abort() }
  }, [])

  const startCheckout = useCallback(async (amount: number, planTier: string, planCycle: string) => {
    setBusyKey(`${planTier}:${String(amount)}`)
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
      setBusyKey(undefined)
    }
  }, [])

  const withAgreement = useCallback((action: () => void) => {
    if (!agreementAccepted) {
      setPendingAction(() => action)
      setAgreementOpen(true)
      return
    }
    action()
  }, [agreementAccepted])

  const buyTier = useCallback((tierId: string, amount: number) => {
    withAgreement(() => { void startCheckout(amount, tierId, 'permanent') })
  }, [startCheckout, withAgreement])

  const buyBooster = useCallback((amount: number) => {
    withAgreement(() => { void startCheckout(amount, 'booster-custom', 'booster2026') })
  }, [startCheckout, withAgreement])

  const submitCustom = useCallback(() => {
    const n = Number(customAmount)
    if (!Number.isInteger(n) || n < 100 || n % 100 !== 0) {
      setCustomError('自定义金额须 ≥100 且为 100 的整数倍')
      return
    }
    setCustomError(undefined)
    buyBooster(n)
  }, [buyBooster, customAmount])

  const acceptAgreement = useCallback(() => {
    setAgreementAccepted(true)
    setAgreementOpen(false)
    const action = pendingAction
    setPendingAction(undefined)
    action?.()
  }, [pendingAction])

  /* ⚠️ 所有 hooks 都在上面；以下才允许条件 return（hooks 顺序铁律，1216 踩过 #300 空白）。 */
  if (loadError !== undefined) {
    return (
      <div className={css.loadError}>
        <span>套餐目录加载失败：{loadError}</span>
        <button type="button" className={css.boosterBtn} onClick={() => { window.location.reload() }}>重试</button>
      </div>
    )
  }
  if (data === null) {
    return <div className={css.loading}>加载中…</div>
  }

  const tiers = data.tiers2026
  const solo = tiers.find(t => t.id === 'solo')
  const enterprise = tiers.filter(t => t.id !== 'solo')
  const hotId = 'ef'

  const renderCard = (t: PlanTier2026View, isHot: boolean): React.ReactNode => {
    const busy = busyKey === `${t.id}:${String(t.amount)}`
    return (
      <div key={t.id} className={isHot ? `${css.card} ${css.cardHot}` : css.card}>
        <span className={isHot ? `${css.badge} ${css.badgeHot}` : css.badge}>{t.badge}</span>
        <div className={css.nameRow}>
          <span className={css.name}>{t.name}</span>
          <span className={isHot ? `${css.nameEn} ${css.nameEnHot}` : css.nameEn}>{t.nameEn}</span>
        </div>
        <div className={css.positioning}>{t.positioning}</div>
        <div className={css.priceRow}>
          <span className={isHot ? `${css.price} ${css.priceHot}` : css.price}>¥{t.amount.toLocaleString('zh-CN')}</span>
          <span className={css.per}>／永久使用</span>
        </div>
        <button
          type="button"
          className={isHot ? `${css.cta} ${css.ctaHot}` : css.cta}
          disabled={busyKey !== undefined}
          onClick={() => { buyTier(t.id, t.amount) }}
        >{busy ? '正在创建订单…' : '立即开通'}</button>

        <div className={css.metrics}>
          <div className={css.metricRow}>
            <span className={css.metricLabel}>视频单价</span>
            <span className={css.metricValue}>
              {videoPriceText(t)}
              <span className={css.metricSub}>最低 5 秒起</span>
            </span>
          </div>
          <div className={css.metricRow}>
            <span className={css.metricLabel}>图片额度</span>
            <span className={css.metricValue}>{t.imageQuota}</span>
          </div>
          <div className={css.metricRow}>
            <span className={css.metricLabel}>账号</span>
            <span className={css.metricValue}>{t.accounts}</span>
          </div>
        </div>

        <div className={css.coreBox}>
          <span className={css.coreTitle}>8 大核心功能</span>
          <div className={css.capsules}>
            {data.coreCapsules2026.map(text => (
              <span key={text} className={css.capsule}>{text}</span>
            ))}
          </div>
        </div>

        <ul className={css.features}>
          {t.features.map(f => (
            <li key={f} className={css.feature}>
              <span className={css.featureDot} aria-hidden />
              <FeatureLine text={f} />
            </li>
          ))}
        </ul>

        {t.enterpriseExclusive.length > 0 && (
          <div className={css.duoBox}>
            <span className={css.duoTitle}>企业版专属</span>
            {t.enterpriseExclusive.map(f => (
              <span key={f} className={css.duoItem}>
                <span className={css.featureDot} aria-hidden />
                <span>{f}</span>
              </span>
            ))}
          </div>
        )}

        <div className={css.fitRow}>
          <span>适合</span>
          <span className={css.fitValue}>{t.badge}</span>
        </div>
        <div className={css.topupNote}>
          <span className={css.topupTitle}>加油包 · 随用随充</span>
          额度用完随时加，100 元起充；加多少，还是你的会员单价。
        </div>
      </div>
    )
  }

  const compareRow = (label: string, cells: React.ReactNode[]): React.ReactNode => (
    <tr>
      <td className={`${css.cell} ${css.cellLabel}`}>{label}</td>
      {cells.map((cell, i) => <td key={String(i)} className={css.cell}>{cell}</td>)}
    </tr>
  )
  const groupRow = (label: string): React.ReactNode => (
    <tr className={css.groupRow}><td colSpan={5}>{label}</td></tr>
  )

  const yes = <span className={css.cellYes}>✓</span>
  const no = <span className={css.cellNo}>—</span>
  const allIncluded = <span className={css.cellYes}>✓ 全含</span>

  return (
    <div className={css.root}>
      <div className={css.metaLine}>APP 永久使用 ｜ 算力自购买之日起 365 天有效</div>

      <div className={css.tabs}>
        <div className={css.tabBox} role="tablist" aria-label="套餐分类">
          {([['p', '个人版'], ['e', '企业版'], ['c', '套餐对比'], ['b', '加油包']] as const).map(([key, label]) => (
            <button
              key={key} type="button" role="tab" aria-selected={tab === key}
              className={tab === key ? `${css.tab} ${css.tabOn}` : css.tab}
              onClick={() => { setTab(key) }}
            >{label}</button>
          ))}
        </div>
      </div>

      {error !== undefined && <div className={css.error} role="alert">下单失败：{error}</div>}

      {tab === 'p' && solo !== undefined && (
        <div className={css.cardsRow}>{renderCard(solo, false)}</div>
      )}

      {tab === 'e' && (
        <div className={css.cardsRow}>
          {enterprise.map(t => renderCard(t, t.id === hotId))}
        </div>
      )}

      {tab === 'c' && (
        <div className={css.compareCard}>
          <div className={css.compareHead}>
            <span className={css.compareTitle}>套餐对比</span>
            <span className={css.compareNote}>四档功能一致，差异在用量、账号与服务</span>
          </div>
          <div className={css.compareScroll}>
            <table className={css.table}>
              <thead>
                <tr>
                  <th className={`${css.th} ${css.thLabel}`} aria-label="对比项" />
                  <th className={css.th}>个人版 SOLO</th>
                  <th className={css.th}>企业轻量版</th>
                  <th className={css.th}>企业标准版</th>
                  <th className={`${css.th} ${css.thHot}`}>企业旗舰版</th>
                </tr>
              </thead>
              <tbody>
                {groupRow('额度')}
                {compareRow('价格', tiers.map(t => <span key={t.id}>¥{t.amount.toLocaleString('zh-CN')}</span>))}
                {compareRow('使用期', tiers.map(t => <span key={t.id}>永久使用</span>))}
                {compareRow('视频单价', tiers.map(t => <span key={t.id}>{videoPriceText(t)}</span>))}
                {compareRow('计费起点', tiers.map(t => <span key={t.id}>最低 5 秒起</span>))}
                {compareRow('图片额度', tiers.map(t => <span key={t.id}>{imageQuotaCell(t)}</span>))}
                {groupRow('账号与模型')}
                {compareRow('账号', tiers.map(t => <span key={t.id}>{accountCell(t)}</span>))}
                {compareRow('全球全模型畅用', [yes, yes, yes, yes])}
                {compareRow('自定义 API 接入', [no, yes, yes, yes])}
                {compareRow('SOTA 级模型优先使用 · 免排队', [no, yes, yes, yes])}
                {compareRow('多智能体分工干活', [yes, yes, yes, yes])}
                {compareRow('团队共享空间协作', [no, yes, yes, yes])}
                {groupRow('服务')}
                {compareRow('专属线上服务群', [no, yes, yes, yes])}
                {compareRow('专属人工客服', [no, yes, yes, yes])}
                {compareRow('项目级上手指导', [no, yes, yes, yes])}
                {groupRow('功能')}
                {compareRow('全部功能（含 8 大核心功能、4K 无水印导出、本地知识库、声音 / 形象克隆）',
                  [allIncluded, allIncluded, allIncluded, allIncluded])}
              </tbody>
            </table>
          </div>
          <div className={css.compareFoot}>
            算力自购买之日起 365 天有效 ｜ 个人版 1 个账号，企业版多账号不限量 ｜ 虚拟产品，一旦购买不支持退换。
          </div>
        </div>
      )}

      {tab === 'b' && (
        <div className={css.boosterCard}>
          <div>
            <div className={css.boosterTitle}>加油包 · 随用随充</div>
            <div className={css.boosterDesc}>额度用完随时加，100 元起充；加多少，还是你的会员单价。</div>
          </div>
          <div className={css.boosterRow}>
            {data.boosters2026.map(b => (
              <button
                key={b.id} type="button" className={css.boosterBtn}
                disabled={busyKey !== undefined}
                onClick={() => { buyBooster(b.amount) }}
              >¥{b.amount} · {b.displayCredits.toLocaleString('zh-CN')} 积分</button>
            ))}
            <input
              className={css.boosterInput}
              value={customAmount}
              placeholder="自定义（100 的整数倍）"
              inputMode="numeric"
              aria-label="自定义加油包金额"
              onChange={(e) => { setCustomAmount(e.target.value.replace(/[^\d]/g, '')); setCustomError(undefined) }}
            />
            <button
              type="button" className={css.boosterBtn}
              disabled={busyKey !== undefined || customAmount === ''}
              onClick={submitCustom}
            >充值</button>
          </div>
          {customError !== undefined && <div className={css.error}>{customError}</div>}
          <div className={css.compareFoot}>加油包积分有效期：自购买起 365 天 ｜ 虚拟产品，一旦购买不支持退换。</div>
        </div>
      )}
      <label className={css.agreementRow}>
        <input
          type="checkbox" checked={agreementAccepted}
          onChange={(e) => { setAgreementAccepted(e.target.checked) }}
        />
        <span>
          我已阅读并同意
          <a
            role="button" tabIndex={0}
            className={css.agreementLink}
            onClick={(e) => { e.preventDefault(); setAgreementOpen(true) }}
            onKeyDown={(e) => { if (e.key === 'Enter') setAgreementOpen(true) }}
          >《{MEMBER_AGREEMENT_TITLE}》</a>
        </span>
      </label>
      {agreementOpen && (
        <AgreementModal close={() => {
          if (pendingAction !== undefined) acceptAgreement()
          else setAgreementOpen(false)
        }} />
      )}
    </div>
  )
}
