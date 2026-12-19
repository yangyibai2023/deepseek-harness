/**
 * ⭐⭐⭐O513（2026-12-16 定档；2026-12-17 按最终定档图逐项还原）：2026 四档订阅页。
 *
 * 唯一内容/版式权威：用户提供的三张最终定档图（定档_个人版 / 定档_企业版 /
 * 定档_套餐对比 1760px）与同源 pricing_v11.html（已入库 O513 交接目录）。
 * 要点：四档四卡；企业三档普通权益 13 条（含团队共享空间协作）＋企业版专属 5 条；
 * 个人版 12 条、无企业专属；对比表四组行；旗舰角标「高频产出业务团队」（1217 用户改）。
 *
 * 额外按用户 1217 口头指定：加油包单独成第 4 个 tab（个人版/企业版/套餐对比/加油包）。
 *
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
  /** ⭐O564：仅新用户限购一次（体验套餐）。 */
  trialOnly?: boolean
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
  /** ⭐O564：当前用户是否有资格购买 ¥9.9 体验套餐（仅新用户限购一次）。 */
  trialEligible?: boolean
  /** ⭐O564：当前用户是否可购买加油包（仅四档付费会员；体验套餐不可）。 */
  boosterEligible?: boolean
}

/* ⭐O564 修订（用户令）：新增「体验套餐」独立标签（在「个人版」左侧）；默认仍停在「个人版」。 */
type Tab = 't' | 'p' | 'e' | 'c' | 'b'

function priceText(t: PlanTier2026View): string {
  return (t.videoCreditsPerSecond / 1000).toFixed(2)
}

/* ⭐O580（1219 用户令「提示太直接了，按市面上通用的视频模型计费规则说明」）：
 * 不说「模板内/模板外」，按视频模型行业通用口径分项说明：
 *   输出视频 = 视频模型输出单价；对话中直接使用即此价；
 *   输入图片前 5 张免费；输入视频按输入秒数计费；其余说明项按通用规则。 */
const VIDEO_PRICE_HINT_HEAD = '采用市面上通用的视频模型计费规则：'
const VIDEO_PRICE_HINT_ITEMS: readonly string[] = [
  '视频模型输出单价：按输出视频秒数 × 当前档位单价（在对话中直接生成视频，也是这个价格）',
  '输入图片：前 5 张免费，超出部分每张按次计费',
  '输入视频：按输入视频秒数 × 同清晰度单价计费（参考视频会作为额外输入计费）',
  '输入音频：免费',
  '提示词优化（Context IR）：按次计费',
  '768P → 2K 超清再生成：按输出秒数计费（模型支持 480P / 768P / 1080P / 2K 四档）',
]

function PriceInfo({ price }: { price?: string }): React.ReactElement {
  const head = price !== undefined
    ? `${VIDEO_PRICE_HINT_HEAD}视频模型输出单价最低 ${price} 元/秒`
    : `${VIDEO_PRICE_HINT_HEAD}视频模型输出单价见下方说明`
  const title = [
    head,
    ...VIDEO_PRICE_HINT_ITEMS,
    '最终以生成时页面显示的积分消耗为准。',
  ].join('\n')
  return (
    <span className={css.priceHintWrap} tabIndex={0} title={title}>
      <span className={css.priceHintIcon} aria-hidden="true">ⓘ</span>
      <span className={css.priceHintPanel} role="tooltip">
        <span className={css.priceHintHead}>{head}</span>
        <ul className={css.priceHintList}>
          {VIDEO_PRICE_HINT_ITEMS.map(item => <li key={item}>{item}</li>)}
        </ul>
        <span className={css.priceHintFoot}>最终以生成时页面显示的积分消耗为准。</span>
      </span>
    </span>
  )
}

/** 对比表「图片额度」行（定档图：约 X 张 / 不限量）。 */
function imageQuotaCell(t: PlanTier2026View): string {
  if (t.id === 'ef' || t.imageQuota.includes('不限量')) return '不限量'
  return t.imageQuota.replace('高清图', '')
}

/** 对比表「账号」行（定档图：1 个 / 多账号不限量）。 */
function accountCell(t: PlanTier2026View): string {
  return t.id === 'solo' ? '1 个' : t.accounts
}

/** 权益行：把「爆款视频 1:1 复刻 · …」这种「主标题 · 说明」的主标题加粗（定档图样式）。 */
function FeatureLine({ text }: { text: string }): React.ReactElement {
  const idx = text.indexOf(' · ')
  if (idx > 0 && idx <= 16) {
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
  const [tab, setTab] = useState<Tab>('p') /* 默认「个人版」，不默认体验套餐 */
  const [busyKey, setBusyKey] = useState<string>()
  const [error, setError] = useState<string>()
  const [agreementAccepted, setAgreementAccepted] = useState(true)
  const [agreementOpen, setAgreementOpen] = useState(false)
  const [pendingAction, setPendingAction] = useState<(() => void) | undefined>()
  const [customAmount, setCustomAmount] = useState('')
  const [customError, setCustomError] = useState<string>()
  /* 1217 用户令：无默认选中（旗舰不再默认蓝框），用户点哪张选哪张。 */
  const [selectedId, setSelectedId] = useState<string | undefined>()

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
      // 2026-12-17：微信收款通道未开通（无可用微信收款账号），只走支付宝。
      const methods: Array<'alipay' | 'wxpay'> = ['alipay']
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
    if (data?.boosterEligible === false) {
      setError('加油包仅对四档会员开放；体验套餐不支持购买加油包。')
      return
    }
    withAgreement(() => { void startCheckout(amount, 'booster-custom', 'booster2026') })
  }, [startCheckout, withAgreement, data])

  const submitCustom = useCallback(() => {
    if (data?.boosterEligible === false) {
      setError('加油包仅对四档会员开放；体验套餐不支持购买加油包。')
      return
    }
    const n = Number(customAmount)
    if (!Number.isInteger(n) || n < 100 || n % 100 !== 0) {
      setCustomError('自定义金额须 ≥100 且为 100 的整数倍')
      return
    }
    setCustomError(undefined)
    buyBooster(n)
  }, [buyBooster, customAmount, data])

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
  const trial = tiers.find(t => t.id === 'trial')
  const solo = tiers.find(t => t.id === 'solo')
  const enterprise = tiers.filter(t => t.id !== 'trial' && t.id !== 'solo')
  /* ⭐O564 修订（用户截屏/二次纠正）：体验套餐是独立 tab（位于「个人版」左侧），默认仍显示「个人版」；「套餐对比」保持原四档四列。 */
  const compareTiers = tiers.filter(t => t.id !== 'trial')
  /* ⭐O564：体验套餐不可购买加油包（仅四档付费会员可购）。 */
  const boosterBlocked = data.boosterEligible === false

  const renderCard = (t: PlanTier2026View, isHot: boolean): React.ReactNode => {
    const busy = busyKey === `${t.id}:${String(t.amount)}`
    const trialBlocked = t.trialOnly === true && data.trialEligible === false
    return (
      <div
        key={t.id}
        className={isHot ? `${css.card} ${css.cardHot}` : css.card}
        onClick={() => { setSelectedId(t.id) }}
      >
        <div className={css.tagRow}>
          <span className={css.badge}>{t.badge}</span>
        </div>
        <div className={css.nameRow}>
          <span className={css.name}>{t.name}</span>
          <span className={css.nameEn}>{t.nameEn}</span>
        </div>
        <div className={css.positioning}>{t.positioning}</div>
        <div className={css.priceRow}>
          <span className={css.cur}>¥</span>
          <span className={css.price}>{t.amount.toLocaleString('zh-CN')}</span>
          <span className={css.per}>{t.trialOnly === true ? '／新用户专享' : '／永久使用'}</span>
        </div>
        <button
          type="button"
          className={isHot ? `${css.cta} ${css.ctaHot}` : css.cta}
          disabled={busyKey !== undefined || trialBlocked}
          onClick={() => { if (!trialBlocked) buyTier(t.id, t.amount) }}
        >{busy ? '正在创建订单…' : trialBlocked ? '仅新用户可购' : '立即开通'}</button>
        <div className={css.line} />
        <div className={css.metrics}>
          <div className={css.metricItem}>
            <span className={css.metricLabel}>套餐积分</span>
            <span className={css.metricValue}>{t.credits.toLocaleString('zh-CN')} 积分</span>
          </div>
          <div className={css.metricItem}>
            <span className={css.metricLabel}>视频单价</span>
            <span className={css.metricValue}>
              最低 <span className={css.metricNum}>{priceText(t)}</span> 元/秒<PriceInfo price={priceText(t)} />
            </span>
          </div>
          <div className={css.metricItem}>
            <span className={css.metricLabel}>图片额度</span>
            <span className={css.metricValue}>{t.imageQuota}</span>
          </div>
          <div className={css.metricItem}>
            <span className={css.metricLabel}>账号</span>
            <span className={css.metricValue}>{t.accounts}</span>
          </div>
        </div>
        <div className={css.line} />
        <div className={css.core}>
          <div className={css.coreTitle}>8 大核心功能</div>
          <div className={css.capsules}>
            {data.coreCapsules2026.map(text => (
              <span key={text} className={css.capsule}>{text}</span>
            ))}
          </div>
        </div>
        <ul className={css.features}>
          {t.features.map(f => (
            <li key={f} className={css.feature}><FeatureLine text={f} /></li>
          ))}
        </ul>
        {t.enterpriseExclusive.length > 0 && (
          <div className={css.duoBox}>
            <div className={css.duoTitle}>企业版专属</div>
            {t.enterpriseExclusive.map(f => (
              <div key={f} className={css.duoItem}>{f}</div>
            ))}
          </div>
        )}
        <div className={css.fitRow}>适合<span className={css.fitValue}>{t.badge}</span></div>
        {t.trialOnly === true ? (
          <div className={css.topup}>
            <div className={css.topupTitle}>加油包 · 不可购买</div>
            <div className={css.topupDesc}>体验套餐不支持购买加油包；仅付费四档会员可购。</div>
          </div>
        ) : (
          <div className={css.topup}>
            <div className={css.topupTitle}>加油包 · 随用随充</div>
            <div className={css.topupDesc}>额度用完随时加，100 元起充；加多少，还是你的会员单价。</div>
          </div>
        )}
      </div>
    )
  }

  const compareRow = (label: React.ReactNode, cells: React.ReactNode[]): React.ReactNode => (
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
      <div className={css.hero}>
        <h2 className={css.heroTitle}>订阅会员</h2>
        <p className={css.heroSub}>
          买一次，永久用。<span className={css.heroSubEm}>四个版本，功能全开</span>，按你的用量选一档。
        </p>
        <p className={css.heroNote}>APP 永久使用 ｜ 算力自购买之日起 365 天有效</p>
      </div>

      <div className={css.tabs}>
        <div className={css.tabBox} role="tablist" aria-label="套餐分类">
          {(trial !== undefined
            ? ([['t', '体验套餐'], ['p', '个人版'], ['e', '企业版'], ['c', '套餐对比'], ['b', '加油包']] as const)
            : ([['p', '个人版'], ['e', '企业版'], ['c', '套餐对比'], ['b', '加油包']] as const)
          ).map(([key, label]) => (
            <button
              key={key} type="button" role="tab" aria-selected={tab === key}
              className={tab === key ? `${css.tab} ${css.tabOn}` : css.tab}
              onClick={() => { setTab(key) }}
            >{label}</button>
          ))}
        </div>
      </div>

      {error !== undefined && <div className={css.error} role="alert">下单失败：{error}</div>}

      {tab === 't' && trial !== undefined && (
        <div className={css.cardsRow}>{renderCard(trial, selectedId === trial.id)}</div>
      )}

      {tab === 'p' && (
        <div className={css.cardsRow}>
          {solo !== undefined && renderCard(solo, selectedId === solo.id)}
        </div>
      )}

      {tab === 'e' && (
        <div className={css.cardsRow}>
          {enterprise.map(t => renderCard(t, selectedId === t.id))}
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
                {compareRow('价格', compareTiers.map(t => <span key={t.id}>¥{t.amount.toLocaleString('zh-CN')}</span>))}
                {compareRow('使用期', compareTiers.map(t => <span key={t.id}>永久使用</span>))}
                {compareRow('视频单价', compareTiers.map(t => <span key={t.id}>最低 {priceText(t)} 元/秒<PriceInfo /></span>))}
                {compareRow('图片额度', compareTiers.map(t => <span key={t.id}>{imageQuotaCell(t)}</span>))}
                {groupRow('账号与模型')}
                {compareRow('账号', compareTiers.map(t => <span key={t.id}>{accountCell(t)}</span>))}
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
          {boosterBlocked && (
            <div className={css.boosterDesc}>加油包仅对四档会员开放；体验套餐不支持购买加油包。</div>
          )}
          <div className={css.boosterRow}>
            {data.boosters2026.map(b => (
              <button
                key={b.id} type="button" className={css.boosterBtn}
                disabled={busyKey !== undefined || boosterBlocked}
                onClick={() => { buyBooster(b.amount) }}
              >¥{b.amount} · {b.displayCredits.toLocaleString('zh-CN')} 积分</button>
            ))}
            <input
              className={css.boosterInput}
              value={customAmount}
              placeholder="自定义（100 的整数倍）"
              inputMode="numeric"
              aria-label="自定义加油包金额"
              disabled={boosterBlocked}
              onChange={(e) => { setCustomAmount(e.target.value.replace(/[^\d]/g, '')); setCustomError(undefined) }}
            />
            <button
              type="button" className={css.boosterBtn}
              disabled={busyKey !== undefined || boosterBlocked || customAmount === ''}
              onClick={submitCustom}
            >充值</button>
          </div>
          {customError !== undefined && <div className={css.error}>{customError}</div>}
          <div className={css.boosterNote}>加油包积分有效期：自购买起 365 天 ｜ 虚拟产品，一旦购买不支持退换。</div>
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
        <AgreementModal
          close={() => {
            if (pendingAction !== undefined) acceptAgreement()
            else setAgreementOpen(false)
          }}
          onAccept={() => {
            /* ⭐1217 用户令：按钮叫「我已阅读并同意」→ 点击即自动勾选同意（并执行待购买）。 */
            setAgreementAccepted(true)
            if (pendingAction !== undefined) acceptAgreement()
            else setAgreementOpen(false)
          }}
        />
      )}
      <div className={css.foot}>HEIGHTLAB 高能实验室 · 从想法到成品，一条龙</div>
    </div>
  )
}
