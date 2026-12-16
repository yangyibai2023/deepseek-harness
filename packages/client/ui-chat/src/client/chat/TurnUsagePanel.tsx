/** Completed-Turn token usage action and its accounting details dialog. */

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconDatabaseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TurnTokenUsage } from '../contract/chat-nodes.ts'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import { formatCacheHitPercent, formatExactTokens, formatTokens } from './token-format.ts'
import { MEASURE_STYLE, useStatDialog } from './stat-dialog.ts'
import css from './TurnUsagePanel.module.css'
import dialogCss from './stat-dialog.module.css'

export interface TurnUsagePanelProps {
  usage: TurnTokenUsage
  /**
   * ⭐⭐O513-D2（2026-12-16）：本轮开始时间（unix 秒）。提供时向 /hl/turn-usage
   * 查询该窗口内 New API 真实扣费（服务端预换算展示积分），拉到后替换
   * token÷1300 的拍脑袋近似；未提供或拉取失败时保留近似值兜底。
   */
  sinceSeconds?: number | undefined
  /** The owning view's locale seat, passed down as a plain prop. */
  t: ChatViewSlotProps['t']
}

function formatCompactCount(value: number, t: ChatViewSlotProps['t']): string {
  return t('message.turnUsage.count', { count: formatTokens(value, t) })
}

function formatExactCount(value: number, t: ChatViewSlotProps['t']): string {
  return t('message.turnUsage.count', { count: formatExactTokens(value, t) })
}

function formatCredits(value: number): string {
  return Number.isInteger(value)
    ? value.toLocaleString('zh-CN')
    : value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/**
 * Turn-usage IconActions pill with a click-open Turn-usage details dialog.
 * @param props - Turn usage buckets and locale seat.
 * @returns The trigger and, while open, its portaled dialog anchored above the trigger.
 */
export function TurnUsagePanel({ usage, sinceSeconds, t }: TurnUsagePanelProps) {
  const { open, setOpen, rootRef, panelRef, pos } = useStatDialog()

  /* O513-D2：真实扣费 = New API usage 窗口合计（since=本轮开始）。
   * fetched 与值分开存——0 是合法真实值（缓存全免），不能与「未拉到」混淆。 */
  const [realCredits, setRealCredits] = useState<{ fetched: boolean; credits: number }>({ fetched: false, credits: 0 })
  const requestSeq = useRef(0)

  const fetchRealCredits = useCallback((): void => {
    if (sinceSeconds === undefined || !Number.isSafeInteger(sinceSeconds) || sinceSeconds < 0) return
    const seq = requestSeq.current + 1
    requestSeq.current = seq
    const apply = (credits: number): void => {
      if (requestSeq.current === seq) setRealCredits({ fetched: true, credits })
    }
    void fetch(`/hl/turn-usage?since=${String(sinceSeconds)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${String(res.status)}`)
        const body = await res.json() as { ok?: boolean; credits?: number }
        if (body.ok !== true || typeof body.credits !== 'number' || !Number.isFinite(body.credits) || body.credits < 0) {
          throw new Error('turn-usage response invalid')
        }
        return body.credits
      })
      .then(apply)
      .catch((err: unknown) => {
        // ⛔ catch 不许空：拉取失败显式回退 token 近似值（离线/服务波动不打断对话）。
        if (requestSeq.current === seq) setRealCredits({ fetched: false, credits: 0 })
        void err
      })
  }, [sinceSeconds])

  // 挂载后 2s 拉一次：记录落账有秒级延迟（结算对账梯 160ms~1s），挂载即拉容易拿到 0。
  useEffect(() => {
    if (sinceSeconds === undefined) return
    const timer = window.setTimeout(fetchRealCredits, 2_000)
    return () => { window.clearTimeout(timer) }
  }, [fetchRealCredits, sinceSeconds])

  // 打开详情面板时再拉一次：轮结束时未落账的记录此时已 settled。
  useEffect(() => {
    if (!open) return
    fetchRealCredits()
  }, [fetchRealCredits, open])

  const cacheHit = usage.cacheReadTokens === undefined
    ? null
    : formatCacheHitPercent(usage.cacheReadTokens, usage.totalTokens - usage.outputTokens, 1)
  // HeightLab：token → 积分近似换算（基准 1.00× = 1 积分/1,300 tokens）。
  // O513-D2：拉到 New API 真实扣费后以真实值展示（同窗口并行活动可能计入，
  // 故真实口径仍保留「本轮用量」语义；标签区分「本轮用量」与近似）。
  void formatCompactCount
  const approximateCredits = Math.max(1, Math.round(usage.totalTokens / 1300))
  const routes = usage.routes?.map(route => `${route.provider}/${route.model}`).join(', ') ?? ''

  return (
    <span ref={rootRef} className={css.root}>
      <button
        type="button"
        className={css.trigger}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => { setOpen(!open) }}
      >
        <IconDatabaseOutlineRegular />
        <span className={css.label}>{realCredits.fetched
          ? `本轮用量 ${formatCredits(realCredits.credits)} 积分`
          : `用量 ≈${approximateCredits.toLocaleString('zh-CN')} 积分`}</span>
      </button>
      {open && createPortal(
        <div
          ref={panelRef}
          className={dialogCss.panel}
          role="dialog"
          aria-label={t('message.turnUsage.title')}
          style={pos ?? MEASURE_STYLE}
        >
          <div className={dialogCss.title}>
            <span className={dialogCss.titleLabel}>
              <IconDatabaseOutlineRegular />
              {t('message.turnUsage.title')}
            </span>
            <span className={dialogCss.titleValue}>{formatExactCount(usage.totalTokens, t)}</span>
          </div>
          <div className={dialogCss.titleRule} aria-hidden />
          <dl className={dialogCss.details} data-turn-usage-details>
            {routes !== '' && (
              <>
                <dt>{t('message.turnUsage.model')}</dt>
                <dd className={dialogCss.route}>{routes}</dd>
              </>
            )}
            {cacheHit !== null && (
              <>
                <dt>{t('message.turnUsage.cacheHit')}</dt>
                <dd>{`${cacheHit}%`}</dd>
              </>
            )}
            <dt>{t('message.turnUsage.input')}</dt>
            <dd>{formatExactCount(usage.uncachedInputTokens, t)}</dd>
            {usage.cacheReadTokens !== undefined && (
              <>
                <dt>{t('message.turnUsage.cacheRead')}</dt>
                <dd>{formatExactCount(usage.cacheReadTokens, t)}</dd>
              </>
            )}
            {usage.cacheWriteTokens !== undefined && (
              <>
                <dt>{t('message.turnUsage.cacheWrite')}</dt>
                <dd>{formatExactCount(usage.cacheWriteTokens, t)}</dd>
              </>
            )}
            <dt>{t('message.turnUsage.output')}</dt>
            <dd>
              {formatExactCount(usage.outputTokens, t)}
              {usage.reasoningTokens !== undefined && (
                <span className={dialogCss.reasoning}>
                  {t('message.turnUsage.reasoning', { tokens: formatExactCount(usage.reasoningTokens, t) })}
                </span>
              )}
            </dd>
          </dl>
        </div>,
        document.body,
      )}
    </span>
  )
}
