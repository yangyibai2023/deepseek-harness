/** Translate Messages events while preserving block order and cumulative usage. */

import { LlmError, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, FinishReason, StreamChunk, TokenUsage } from '@deepseek-ai/dsh-llm'
import { object, replayState } from './replay.ts'
import type { ReplayBlock } from './replay.ts'

interface Block {
  index: number
  content: Extract<ContentBlock, { type: ReplayBlock['type'] }>
  replay: ReplayBlock
  closed: boolean
  json: string
}

/** Decode a required string from provider JSON.
 * @param value - provider field.
 * @returns the validated string.
 */
export function string(value: unknown): string {
  if (typeof value !== 'string') throw new LlmError('DeepSeek Messages expected a string field', 'MALFORMED_RESPONSE')
  return value
}

function malformed(detail: string): never {
  throw new LlmError(`DeepSeek Messages stream: ${detail}`, 'MALFORMED_RESPONSE')
}

function indexOf(event: Record<string, unknown>): number {
  if (!Number.isSafeInteger(event.index) || (event.index as number) < 0) return malformed('invalid block index')
  return event.index as number
}

function updateUsage(usage: TokenUsage, raw: unknown): void {
  const fields = object(raw)
  const keys = { input_tokens: 'inputTokens', output_tokens: 'outputTokens', cache_read_input_tokens: 'cacheReadTokens', cache_creation_input_tokens: 'cacheWriteTokens' } as const
  for (const [wire, local] of Object.entries(keys)) {
    const value = fields[wire]
    if (value === undefined) continue
    if (!Number.isSafeInteger(value) || (value as number) < 0) return malformed(`invalid ${wire}`)
    usage[local] = value as number
  }
}

function startBlock(event: Record<string, unknown>, index: number): Block {
  const native = object(event.content_block)
  let content: Block['content']
  let replay: ReplayBlock
  switch (native.type) {
    case 'text': content = { type: 'text', text: string(native.text) }; replay = { type: 'text' }; break
    case 'thinking':
      content = { type: 'reasoning', text: string(native.thinking) }
      replay = { type: 'reasoning', ...native.signature === undefined ? {} : { signature: string(native.signature) } }
      break
    case 'tool_use':
      content = { type: 'tool-call', id: ToolCallId(string(native.id)), name: string(native.name), arguments: JSON.stringify(object(native.input)) }
      if (!content.id || !content.name) return malformed('empty tool identity')
      replay = { type: 'tool-call' }
      break
    default: throw new LlmError(`DeepSeek Messages does not support response block ${String(native.type)}`, 'UNSUPPORTED_CONTENT')
  }
  return { index, content, replay, closed: false, json: '' }
}

function deltaChunk(block: Block, raw: unknown): StreamChunk | undefined {
  const delta = object(raw)
  const content = block.content
  if (delta.type === 'text_delta' && content.type === 'text') {
    const text = string(delta.text)
    content.text += text
    return { type: 'text-delta', index: block.index, text }
  }
  if (delta.type === 'thinking_delta' && content.type === 'reasoning') {
    const text = string(delta.thinking)
    content.text += text
    return { type: 'reasoning-delta', index: block.index, text }
  }
  if (delta.type === 'signature_delta' && content.type === 'reasoning') {
    block.replay.signature = (block.replay.signature ?? '') + string(delta.signature)
    return undefined
  }
  if (delta.type === 'input_json_delta' && content.type === 'tool-call') {
    const argumentsDelta = string(delta.partial_json)
    block.json += argumentsDelta
    return { type: 'tool-call-delta', index: block.index, id: content.id, argumentsDelta }
  }
  return malformed(`unsupported delta ${String(delta.type)} for ${content.type}`)
}

function stopReason(raw: unknown): FinishReason {
  switch (raw) {
    case 'end_turn': case 'stop_sequence': return { kind: 'stop' }
    case 'tool_use': return { kind: 'tool-calls' }
    case 'max_tokens': return { kind: 'max-tokens' }
    default: return malformed(`unsupported stop reason ${String(raw)}`)
  }
}

/** Translate decoded SSE data into the Harness stream protocol.
 * @param events - framed, decoded provider events in arrival order.
 * @param model - requested model id stored in durable replay state.
 * @returns blocks, one final usage value, and exactly one terminal finish.
 */
export async function* translate(events: AsyncIterable<Record<string, unknown>>, model: string): AsyncGenerator<StreamChunk> {
  const blocks = new Map<number, Block>()
  const usage: TokenUsage = { inputTokens: 0, outputTokens: 0 }
  let started = false
  let reason: FinishReason | undefined
  for await (const event of events) {
    if (event.type === 'message_start') {
      if (started) return malformed('duplicate message_start')
      updateUsage(usage, object(event.message).usage)
      started = true
      continue
    }
    if (!['content_block_start', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop'].includes(String(event.type))) {
      // Anthropic permits additional event types; content-bearing events remain validated below.
      continue
    }
    if (!started) return malformed('event precedes message_start')
    if (event.type === 'content_block_start') {
      const wireIndex = indexOf(event)
      if (blocks.has(wireIndex) || reason !== undefined) return malformed('block starts after settlement or repeats an index')
      const block = startBlock(event, blocks.size)
      blocks.set(wireIndex, block)
      yield { type: 'block-start', index: block.index, blockType: block.content.type }
      if (block.content.type === 'text' || block.content.type === 'reasoning') {
        if (block.content.text) yield { type: block.content.type === 'text' ? 'text-delta' : 'reasoning-delta', index: block.index, text: block.content.text }
      } else {
        yield { type: 'tool-call-delta', index: block.index, id: block.content.id, name: block.content.name, argumentsDelta: '' }
      }
    } else if (event.type === 'content_block_delta' || event.type === 'content_block_stop') {
      const block = blocks.get(indexOf(event))
      /* ⭐O244（1216「小流异常→整轮失败」同族三处之一）：**可恢复**——
       * 上游偶发「重复 content_block_stop」或「块已关闭后迟到的 delta」时，
       * 旧实现直接判死（malformed）→
       * 整轮失败、重试同样失败。现在丢弃该孤儿事件并继续读流（已关闭块的内容
       * 已经 emit 过，丢掉迟到 delta 不丢已产出内容；重复 stop 是幂等的）。 */
      if (block === undefined || block.closed) continue
      if (event.type === 'content_block_delta') {
        const chunk = deltaChunk(block, event.delta)
        if (chunk !== undefined) yield chunk
      } else {
        block.closed = true
        if (block.content.type === 'tool-call' && block.json.length > 0) block.content.arguments = block.json
        yield { type: 'block-end', index: block.index, block: { ...block.content } }
      }
    } else if (event.type === 'message_delta') {
      const delta = object(event.delta)
      if (delta.stop_reason != null) reason = stopReason(delta.stop_reason)
      if (event.usage !== undefined) updateUsage(usage, event.usage)
    } else {
      /* ⭐O244（同族第二处）：**可恢复**——
       * 上游未发 content_block_stop 就 message_stop（块仍开着）、或没发
       * message_delta 导致 stop_reason 缺失时，旧实现判死整轮。现在：
       *   ① 把还开着的块自动收口（emit block-end，内容已累积在 block.content 上）；
       *   ② stop_reason 缺失 → 按已产出内容推断（有 tool-call=tool-calls，否则 stop）；
       *   ③ 真正的空响应（0 块 + stop）仍按原样 EMPTY_RESPONSE，不静默成功。 */
      if (reason === undefined) {
        const hasToolCall = [...blocks.values()].some(block => block.content.type === 'tool-call')
        reason = hasToolCall ? { kind: 'tool-calls' } : { kind: 'stop' }
      }
      for (const block of blocks.values()) {
        if (block.closed) continue
        block.closed = true
        if (block.content.type === 'tool-call' && block.json.length > 0) block.content.arguments = block.json
        yield { type: 'block-end', index: block.index, block: { ...block.content } }
      }
      if (blocks.size === 0 && reason.kind === 'stop') throw new LlmError('DeepSeek Messages returned no content', 'EMPTY_RESPONSE')
      /* ⭐⭐O243（1201 真实客户实证）—— 不再因单个工具参数 JSON 坏掉就判死整轮。
       *
       * 旧实现在这里 `return malformed('tool input is invalid JSON')`：任何**非
       * max-tokens** 的 stop_reason 下，只要有一个 tool-call 的 arguments 不是
       * 合法 JSON，整个流函数就返回 → **整轮失败**，重试也一样（上下文不变、模型
       * 倾向不变）→ 用户彻底卡死。真实案例：Windows 客户「舞蹈招生海报制作」连续
       * 3 轮全失败。
       *
       * 为什么可以直接放行（不是绕过保护）：
       *   `packages/core/agent-loop/src/tool-calls.ts:122 parseArguments()` 本来就是
       *   `try { JSON.parse } catch { return raw }` —— 把非法 JSON **原文当文本保留**，
       *   交给工具自己处理/让模型看到错误后自我修正。上游契约本就容忍。
       *   ⇒ 这层 JSON.parse 校验既没带来保护，又把可恢复的小异常升级成整轮判死。
       *
       * 保留的合法校验：arguments 必须是字符串、且能是对象（`object()` 检查）。
       * 非法 JSON 一律**放行**，由下游 parseArguments 兜。
       * ⛔ 不要再退回 `return malformed(...)` —— 那是把概率事件变成稳定死锁。 */
      if (reason.kind !== 'max-tokens') {
        for (const { content } of blocks.values()) {
          if (content.type !== 'tool-call') continue
          /* 只在**能解析**时校验形状；坏 JSON 交给下游 parseArguments 当文本保留。 */
          let parsed: unknown
          try { parsed = content.arguments ? JSON.parse(content.arguments) : {} } catch {
            /* 非法 JSON：放行（下游 parseArguments 会原样保留给工具）。 */
            continue
          }
          object(parsed)
        }
      }
      usage.totalTokens = usage.inputTokens + usage.outputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0)
      yield { type: 'usage', usage }
      yield { type: 'finish', reason, replayState: replayState(model, [...blocks.values()].map(block => block.replay)) }
      return
    }
  }
  throw new LlmError('DeepSeek Messages stream ended before message_stop', 'STREAM_CLOSED')
}
