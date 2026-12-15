/**
 * ⭐⭐O244 回归：`MALFORMED_RESPONSE` 同族三处「小流异常 → 整轮失败」→ 可恢复。
 *
 * O243 修掉了「坏工具参数 JSON 判死整轮」。同族还有三处（1201 盘点登记）：
 *   ① `delta/stop without an open block` —— 重复 stop / 已关闭块迟到 delta
 *   ② `message_stop without settled blocks and stop reason` —— 块没关 / 缺 stop_reason
 *   ③ SSE 单帧坏 JSON / 类型不匹配 —— 代理或网络偶发注入垃圾帧
 *
 * 判断标准（与 O243 一致）：**能恢复就恢复**，不让概率事件变稳定死锁。
 * ⛔ 但「不静默成功」：如果流没有 message_stop，仍以 STREAM_CLOSED 报错；
 *    空响应（0 块 + stop）仍 EMPTY_RESPONSE；非法非对象形状（[]）仍拒收。
 */
import { describe, expect, it } from 'vitest'
import { translate } from '../src/translate.ts'
import { parseSse } from '../src/sse.ts'

const MODEL = 'deepseek-chat'

async function collect(events: AsyncIterable<Record<string, unknown>>, model = MODEL): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = []
  for await (const chunk of translate(events, model)) out.push(chunk as Record<string, unknown>)
  return out
}

async function* ofEvents(values: Array<Record<string, unknown>>): AsyncGenerator<Record<string, unknown>> {
  yield* values
}

const start = { type: 'message_start', message: { id: 'msg_1', role: 'assistant', usage: { input_tokens: 10, output_tokens: 0 } } }
const textStart = { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }
const textDelta = (text: string): Record<string, unknown> => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })
const textStop = { type: 'content_block_stop', index: 0 }
const mkEnd = (reason = 'end_turn'): Array<Record<string, unknown>> => [
  { type: 'message_delta', delta: { stop_reason: reason }, usage: { output_tokens: 5 } },
  { type: 'message_stop' },
]

describe('O244 同族三处可恢复', () => {
  it('① 重复 content_block_stop 被幂等跳过，整轮正常完成', async () => {
    const chunks = await collect(ofEvents([start, textStart, textDelta('hi'), textStop, textStop, ...mkEnd()]))
    expect(chunks.filter(c => c.type === 'text-delta')).toEqual([{ type: 'text-delta', index: 0, text: 'hi' }])
    expect(chunks.map(c => String(c.type))).toContain('finish')
  })

  it('① 孤立 content_block_stop（无对应 start）被跳过，不判死', async () => {
    const chunks = await collect(ofEvents([start, { type: 'content_block_stop', index: 7 }, textStart, textDelta('ok'), textStop, ...mkEnd()]))
    expect(chunks.map(c => String(c.type))).toContain('finish')
    expect(JSON.stringify(chunks)).toContain('ok')
  })

  it('① 已关闭块迟到的 delta 被丢弃（不覆盖已产出内容），整轮正常完成', async () => {
    const chunks = await collect(ofEvents([start, textStart, textDelta('done'), textStop, textDelta('late'), ...mkEnd()]))
    expect(chunks.filter(c => c.type === 'text-delta')).toEqual([{ type: 'text-delta', index: 0, text: 'done' }])
    expect(chunks.map(c => String(c.type))).toContain('finish')
  })

  it('② message_stop 时块没关 → 自动收口（emit block-end）并完成', async () => {
    const chunks = await collect(ofEvents([start, textStart, textDelta('unsettled'), ...mkEnd()]))
    const ends = chunks.filter(c => c.type === 'block-end')
    expect(ends.length).toBe(1)
    expect(JSON.stringify(ends)).toContain('unsettled')
    expect(chunks.map(c => String(c.type))).toContain('finish')
  })

  it('② message_stop 缺 stop_reason → 按内容推断（文本=stop / tool= tool-calls）', async () => {
    const textChunks = await collect(ofEvents([start, textStart, textDelta('x'), textStop, { type: 'message_stop' }]))
    const textFinish = textChunks.find(c => c.type === 'finish') as { reason?: { kind?: string } } | undefined
    expect(textFinish?.reason?.kind).toBe('stop')

    const toolChunks = await collect(ofEvents([start,
      { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'a', name: 'read', input: {} } },
      { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"path":"a"}' } },
      textStop, { type: 'message_stop' }]))
    const toolFinish = toolChunks.find(c => c.type === 'finish') as { reason?: { kind?: string } } | undefined
    expect(toolFinish?.reason?.kind).toBe('tool-calls')
  })

  it('③ SSE 坏 JSON 帧 / 非对象帧 / 无 type 帧被跳过，后续完整流仍可完成', async () => {
    const valid = [
      start, textStart, textDelta('Hello O244'), textStop, ...mkEnd(),
    ].map(e => `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`).join('')
    const body = new TextEncoder().encode(`data: not-json\n\ndata: []\n\ndata: {}\n\nevent: ping\ndata: {"type":"ping"}\n\n${valid}`)
    const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(controller) { controller.enqueue(body); controller.close() },
    })
    const chunks: Array<Record<string, unknown>> = []
    for await (const c of translate(parseSse(stream, () => {}), MODEL)) chunks.push(c as Record<string, unknown>)
    expect(chunks.filter(c => c.type === 'text-delta')).toEqual([{ type: 'text-delta', index: 0, text: 'Hello O244' }])
    expect(chunks.map(c => String(c.type))).toContain('finish')
  })

  it('⛔ 不静默成功：没有 message_stop 仍 STREAM_CLOSED；空响应仍 EMPTY_RESPONSE；[] 仍拒收', async () => {
    await expect(collect(ofEvents([start, textStart, textDelta('x'), textStop]))).rejects.toMatchObject({ code: 'STREAM_CLOSED' })
    await expect(collect(ofEvents([start, ...mkEnd()]))).rejects.toMatchObject({ code: 'EMPTY_RESPONSE' })
    await expect(collect(ofEvents([start,
      { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'a', name: 'read', input: {} } },
      { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '[]' } },
      textStop, ...mkEnd('tool_use')]))).rejects.toMatchObject({ code: 'MALFORMED_RESPONSE' })
  })
})
