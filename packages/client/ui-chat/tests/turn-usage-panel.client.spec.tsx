// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { TurnUsagePanel } from '../src/client/chat/TurnUsagePanel.tsx'
import type { TurnTokenUsage } from '../src/client/contract/chat-nodes.ts'
import { en } from '../src/client/locale.ts'

const t = makeTranslate(en, commonEn)

afterEach(cleanup)

describe('TurnUsagePanel', () => {
  it('shows an icon-and-total pill and opens the usage dialog on click', () => {
    const usage: TurnTokenUsage = {
      uncachedInputTokens: 5_060,
      cacheReadTokens: 4_940,
      cacheWriteTokens: 0,
      outputTokens: 5_800,
      reasoningTokens: 42,
      totalTokens: 15_800,
      routes: [{ provider: 'deepseek', model: 'deepseek-chat' }],
    }
    const view = render(<TurnUsagePanel usage={usage} t={t} />)

    const trigger = view.getByRole('button')
    // O513-D2 前置口径：未拉到真实扣费时显示 token÷1300 近似积分（15,800 → ≈12）。
    expect(trigger.textContent).toBe('用量 ≈12 积分')
    expect(trigger.querySelector('svg')).not.toBeNull()
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(view.queryByRole('dialog')).toBeNull()

    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const dialog = view.getByRole('dialog')
    expect(dialog.getAttribute('aria-label')).toBe('Turn usage')
    // Portaled out of the trigger's row, with a heading row carrying the total.
    expect(dialog.parentElement).toBe(document.body)
    expect(dialog.firstChild?.textContent).toBe('Turn usage15,800 tok')
    const details = dialog.querySelector('[data-turn-usage-details]') as HTMLElement
    expect(details).toBeTruthy()
    expect(details.textContent).toContain('Provider / modeldeepseek/deepseek-chat')
    expect(details.textContent).toContain('Cache hit49.4%')
    expect(details.textContent).toContain('Uncached input5,060 tok')
    expect(details.textContent).toContain('Cached input4,940 tok')
    expect(details.textContent).toContain('Cache write0 tok')
    expect(details.textContent).toContain('Output5,800 tok (42 tok reasoning)')
    expect(details.textContent).not.toContain('Total')
  })

  it('omits unavailable optional facts instead of inventing values', () => {
    const usage: TurnTokenUsage = {
      uncachedInputTokens: 120,
      outputTokens: 30,
      totalTokens: 150,
    }
    const view = render(<TurnUsagePanel usage={usage} t={t} />)

    const trigger = view.getByRole('button')
    expect(trigger.textContent).toBe('用量 ≈1 积分')
    fireEvent.click(trigger)
    expect(view.queryByText('Provider / model')).toBeNull()
    expect(view.queryByText('Cache hit')).toBeNull()
    expect(view.queryByText('Cached input')).toBeNull()
    expect(view.queryByText('Cache write')).toBeNull()
    expect(view.queryByText(/reasoning/)).toBeNull()
  })

  it('keeps a partial cache hit below 100 in the dialog and closes on Escape or outside pointerdown', () => {
    const usage: TurnTokenUsage = {
      uncachedInputTokens: 1,
      cacheReadTokens: 999,
      outputTokens: 100,
      totalTokens: 1_100,
    }
    const view = render(<TurnUsagePanel usage={usage} t={t} />)
    const trigger = view.getByRole('button')
    // The pill carries the credits approximation (1,100 tok → ≈1 积分);
    // cache-hit rate and exact token counts stay in the dialog.
    expect(trigger.textContent).toBe('用量 ≈1 积分')

    fireEvent.click(trigger)
    const dialog = view.getByRole('dialog')
    expect(dialog.textContent).toContain('Cache hit99.9%')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(view.queryByRole('dialog')).toBeNull()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    fireEvent.click(trigger)
    // A pointerdown inside the panel keeps it open; one outside closes it.
    fireEvent.pointerDown(view.getByRole('dialog'))
    expect(view.queryByRole('dialog')).toBeTruthy()
    fireEvent.pointerDown(document.body)
    expect(view.queryByRole('dialog')).toBeNull()
  })

  it('closes on an outside click without pointerdown, as keyboard activation elsewhere fires', () => {
    const view = render(<TurnUsagePanel usage={{ uncachedInputTokens: 1, outputTokens: 1, totalTokens: 2 }} t={t} />)
    fireEvent.click(view.getByRole('button'))
    fireEvent.click(view.getByRole('dialog'))
    expect(view.queryByRole('dialog')).toBeTruthy()
    fireEvent.click(document.body)
    expect(view.queryByRole('dialog')).toBeNull()
  })

  describe('O513-D2 真实扣费口径', () => {
    const usage: TurnTokenUsage = { uncachedInputTokens: 100, outputTokens: 50, totalTokens: 1_300_000 }

    afterEach(() => { vi.unstubAllGlobals() })

    it('未提供 sinceSeconds 时保持近似标签（历史会话无 turn/start 兜底）', () => {
      const view = render(<TurnUsagePanel usage={usage} t={t} />)
      expect(view.getByRole('button').textContent).toBe('用量 ≈1,000 积分')
    })

    it('拉到 /hl/turn-usage 真实扣费后标签替换为「本轮用量 N 积分」（挂载 2s 延迟落账窗口）', async () => {
      const fetchMock = vi.fn(async (_request: RequestInfo) => ({
        ok: true,
        json: async () => ({ ok: true, units: 833_300, credits: 2.5, creditsPerCny: 1000 }),
      }))
      vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch)
      vi.useFakeTimers()
      try {
        const view = render(<TurnUsagePanel usage={usage} sinceSeconds={1_766_000_000} t={t} />)
        expect(fetchMock).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(2_000)
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock.mock.calls[0]?.[0]).toBe('/hl/turn-usage?since=1766000000')
        expect(view.getByRole('button').textContent).toBe('本轮用量 2.50 积分')
        // 打开详情面板立即重拉一次（轮结束时未落账的记录此时已 settled）。
        fireEvent.click(view.getByRole('button'))
        expect(fetchMock).toHaveBeenCalledTimes(2)
      } finally {
        vi.useRealTimers()
      }
    })

    it('拉取失败显式回退近似值，不静默假装真实口径', async () => {
      const fetchMock = vi.fn(async (_request: RequestInfo) => ({ ok: false, status: 503 }))
      vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch)
      vi.useFakeTimers()
      try {
        const view = render(<TurnUsagePanel usage={usage} sinceSeconds={1_766_000_000} t={t} />)
        await vi.advanceTimersByTimeAsync(2_000)
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(view.getByRole('button').textContent).toBe('用量 ≈1,000 积分')
      } finally {
        vi.useRealTimers()
      }
    })
  })
})
