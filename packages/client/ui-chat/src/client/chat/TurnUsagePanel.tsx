/** Completed-Turn token usage action.

 * O655（1223 用户反馈）：每轮用量去掉「≈」直接显示积分；本轮 token 详情弹窗隐藏（不展示、点击不展开）。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { IconDatabaseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TurnTokenUsage } from '../contract/chat-nodes.ts'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import css from './TurnUsagePanel.module.css'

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

function formatCredits(value: number): string {
  return Number.isInteger(value)
    ? value.toLocaleString('zh-CN')
    : value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/**
 * Turn-usage pill（只读展示，不再展开 token 明细弹窗——O655 用户令）。
 * @param props - Turn usage buckets.
 * @returns The read-only usage pill.
 */
export function TurnUsagePanel({ usage, sinceSeconds }: TurnUsagePanelProps) {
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

  // HeightLab：token → 积分近似换算（基准 1.00× = 1 积分/1,300 tokens）。
  // O513-D2：拉到 New API 真实扣费后以真实值展示。
  // O655：去掉「≈」直接显示积分。
  const approximateCredits = Math.max(1, Math.round(usage.totalTokens / 1300))
  const credits = realCredits.fetched ? realCredits.credits : approximateCredits

  return (
    <span className={css.root}>
      <span className={css.trigger} data-readonly="true">
        <IconDatabaseOutlineRegular />
        <span className={css.label}>{`本轮用量 ${formatCredits(credits)} 积分`}</span>
      </span>
    </span>
  )
}
