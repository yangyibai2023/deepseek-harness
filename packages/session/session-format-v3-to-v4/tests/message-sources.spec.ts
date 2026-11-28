import { describe, expect, it } from 'vitest'
import { SessionFormatEventCollector } from '@deepseek-ai/dsh-session-format'
import type { SessionFormatEvent, SessionFormatJsonObject } from '@deepseek-ai/dsh-session-format'
import { createSessionFormatCatalogWithChildren, sessionFormatCatalog } from '@deepseek-ai/dsh-session-format-catalog'
import { assertV4MessageSources, assertV4SourceRowAdmission } from '../src/message-sources.ts'
import { releasedV4SessionFormatCodec } from '../src/codec.ts'

const header = { type: 'session', version: 4, id: 'sources', createdAt: 1, delegationDepth: 0, isSeeded: false }
function event(source: unknown): SessionFormatEvent {
  return { type: 'user/message', seq: 0, time: 1, surfaceOp: 'append', data: { id: 'u', role: 'user', source, content: [{ type: 'text', text: 'hello' }] } } as SessionFormatEvent
}

function restore(source: unknown, version: 3 | 4 = 4) {
  const reader = createSessionFormatCatalogWithChildren([]).createRestore({ ...header, version }, { recovery: 'strict', validation: 'current' })
  reader.decodeRow(JSON.parse(JSON.stringify(event(source))))
  return reader.finish()
}

describe('V4 source admission', () => {
  it.each(['constructor', 'toString', '__proto__'])('migrates external producer %s without interpreting inherited object keys', (plugin) => {
    const before = JSON.parse(`{"kind":"plugin","plugin":"${plugin}","__proto__":{"tag":"metadata"},"nested":{"kind":"plugin","plugin":"opaque"}}`) as SessionFormatJsonObject
    const expected = JSON.parse(`{"kind":"plugin:${plugin}","__proto__":{"tag":"metadata"},"nested":{"kind":"plugin","plugin":"opaque"}}`) as SessionFormatJsonObject
    const migrated = restore(before, 3)
    expect(migrated.events[0]?.data).toMatchObject({ source: expected })
    expect(Object.hasOwn((migrated.events[0]?.data as { source: object }).source, '__proto__')).toBe(true)
    expect(JSON.stringify(restore(expected))).toBe(JSON.stringify(migrated))
    expect(before['kind']).toBe('plugin')
  })

  it.each(['acme', 'plugin:acme', 'source:acme', '__proto__'])('retains direct source kind %s through migration and native restore', (kind) => {
    const source = { kind, extra: { kind: 'plugin', plugin: 'opaque' } }
    const migrated = restore(source, 3)
    expect(migrated.events[0]?.data).toMatchObject({ source })
    expect(restore(source)).toEqual(migrated)
  })

  /* HeightLab O157（2026-11-29 用户实测，0.5.12 发布阻断）：**语义从「拒绝」
   * 改为「按条降级修复」**。
   * 事故：共享对话「接入本机」导入的 assistant 消息缺 source → 原实现抛
   * SessionFormatError → **整条会话判 corrupt、用户历史全废**（报错原文
   * `stored session is corrupt: format v4 message requires a producer-owned
   * source kind`，真实用户另一台机器）。
   * 参照 O101 backup-and-skip「坏一条不废整会话」：缺/非法/退役 kind
   * → 补默认 attribution（按 role 推断）并继续加载。
   * 上游原语义（拒绝退役 plugin 包装）在纯上游链路仍由 restore 的 strict
   * 校验保留；此处只放宽「消息级 source 缺失」这一档产权归属问题。 */
  it('repairs missing, malformed, empty, and retired source kinds (HeightLab O157)', () => {
    for (const source of [null, [], {}, { kind: '' }, { kind: 1 }, { kind: 'plugin', plugin: 'compact' }]) {
      const repaired = assertV4MessageSources(event(source))
      const repairedSource = (repaired.data as { source?: { kind?: unknown } }).source
      expect(typeof repairedSource?.kind).toBe('string')
      expect(repairedSource?.kind).not.toBe('plugin')
    }
  })

  it('preserves already-valid source attribution untouched (no-op for healthy data)', () => {
    const valid = { kind: 'user' }
    const original = event(valid)
    expect(assertV4MessageSources(original)).toBe(original)
  })

  /* O157：本用例原断言「每个消息槽里的 plugin 退役值都抛错」，现改为
   * 「source 不再成为拒绝理由」。注意：某些槽（system/message 等）自身还有
   * turn/step 等结构要求，与 source 无关——因此逐槽只断言**错误信息里不再
   * 出现 producer-owned source kind**（即 source 层已放行），其余结构校验
   * 按上游原样保留（不掩盖真实结构损坏）。 */
  it('no longer rejects retired wrappers for source reasons in any declared message slot', () => {
    const message = event({ kind: 'plugin', plugin: 'compact' }).data
    const rows = [
      event({ kind: 'plugin', plugin: 'compact' }),
      ...['system/message', 'assistant/message', 'tool/result'].map(type => ({ type, seq: 0, time: 1, data: { message } })),
      { type: 'agent/inbox/spliced', seq: 0, time: 1, data: { inserted: [message] } },
      { type: 'session/title-llm-request', seq: 0, time: 1, data: { messages: [message] } },
    ]
    for (const row of rows) {
      const decoder = releasedV4SessionFormatCodec.createDecoder(header, 'recoverable')
      const output = new SessionFormatEventCollector()
      decoder.decodeRow(null, output)
      try {
        decoder.decodeRow(row, output)
      } catch (error) {
        expect(String(error)).not.toMatch(/producer-owned source kind/)
      }
    }
  })

  it('leaves malformed incomplete rows for normal scanner corruption handling', () => {
    for (const row of [null, { type: 'user/message', data: null }, { type: 'system/message', data: {} }, { type: 'agent/inbox/spliced', data: { inserted: false } }, { type: 'agent/inbox/spliced', data: { inserted: [null] } }, { type: 'session/title-llm-request', data: { messages: [event({ kind: 'user' }).data] } }, { type: 'external/event', data: { source: { kind: 'plugin' } } }]) {
      expect(() => { assertV4SourceRowAdmission(row) }).not.toThrow()
    }
  })
})
