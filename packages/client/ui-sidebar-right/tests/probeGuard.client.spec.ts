import { describe, expect, it } from 'vitest'
import { shouldApplyProbeResult } from '../src/client/probeGuard.ts'

describe('O673 异步探针过期守卫（防旧会话慢探针抢占新会话工作台）', () => {
  it('探针期间无更新意图或仍是同一会话 → 正常应用', () => {
    const s = JSON.stringify({ sessionId: 's1', at: 1000 })
    expect(shouldApplyProbeResult('session-switched', 's1', s, s)).toBe(true)
    expect(shouldApplyProbeResult('store-create', 's1', null, s)).toBe(true)
  })
  it('探针在途期间用户切到了另一个会话（at 更晚）→ 丢弃旧探针结果', () => {
    const before = JSON.stringify({ sessionId: 's1', at: 1000 })
    const after = JSON.stringify({ sessionId: 's2', at: 2500 })
    expect(shouldApplyProbeResult('session-switched', 's1', before, after)).toBe(false)
    expect(shouldApplyProbeResult('store-create', 's1', before, after)).toBe(false)
  })
  it('非自动探针来源或损坏 JSON 或更早意图 → 不拦截原行为', () => {
    const after = JSON.stringify({ sessionId: 's2', at: 2500 })
    expect(shouldApplyProbeResult('manual-open', 's1', null, after)).toBe(true)
    expect(shouldApplyProbeResult('session-switched', 's1', '{bad', '{bad')).toBe(true)
    const oldBefore = JSON.stringify({ sessionId: 's2', at: 3000 })
    expect(shouldApplyProbeResult('session-switched', 's1', oldBefore, after)).toBe(true)
  })
})
