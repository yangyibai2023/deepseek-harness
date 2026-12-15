/** SSE framing delegated to eventsource-parser; JSON errors remain provider failures. */

import { EventSourceParserStream } from 'eventsource-parser/stream'
import { object } from './replay.ts'
import { providerError } from './transport.ts'

/** Decode complete SSE frames without treating an unterminated tail as an event.
 * @param body - provider response bytes.
 * @param activity - pulse the idle watchdog for events and heartbeat comments.
 * @returns JSON events, including message_stop; the translator owns completion.
 */
export async function* parseSse(body: ReadableStream<BufferSource>, activity: () => void): AsyncGenerator<Record<string, unknown>> {
  const events = body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream({ onComment: activity }))
  for await (const frame of events) {
    activity()
    /* ⭐O244（同族第三处）：**可恢复**——单帧 JSON 损坏或非对象（代理/网络
     * 偶发注入垃圾帧）不再判死整轮：跳过该帧继续读流；若流因此没有
     * message_stop，translate 端仍会以 STREAM_CLOSED 报错（不静默成功）。
     * event 类型字段与帧 event 名不一致时以 JSON 里的 type 为准（Anthropic
     * 允许 ping 等 envelope 帧；真正的载荷类型由 type 决定）。 */
    let raw: unknown
    try { raw = JSON.parse(frame.data) } catch (_invalidSseJson) {
      continue
    }
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) continue
    let event: Record<string, unknown>
    try { event = object(raw) } catch { continue }
    if (typeof event.type !== 'string') continue
    if (event.type === 'error') throw providerError(event, undefined)
    yield event
  }
}
