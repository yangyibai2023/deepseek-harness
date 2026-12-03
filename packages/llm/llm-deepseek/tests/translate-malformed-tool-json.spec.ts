/**
 * ⭐⭐O243 回归：单个工具参数 JSON 损坏 **不许**判死整轮。
 *
 * 真实事故（1201）：Windows 客户「舞蹈招生海报制作」长会话连续 3 轮全部失败，
 * 重试无效。根因是 `translate()` 在 `message_stop` 处对每个 tool-call 做
 * `JSON.parse(content.arguments)`，失败就 `return malformed('tool input is invalid JSON')`
 * → 整个流函数返回 → **整轮失败**。
 *
 * 为什么必须修：长上下文/复杂任务下模型输出工具参数被截断是概率事件，一旦稳定
 * 触发，重试无意义（上下文不变、模型倾向不变）→ 用户彻底卡死，且这是**全用户共性**。
 *
 * 为什么直接放行是安全的：下游 `packages/core/agent-loop/src/tool-calls.ts`
 * 的 `parseArguments()` 本就是 `try { JSON.parse } catch { return raw }` ——
 * 把非法 JSON **原文当文本保留**，交给工具处理或让模型看到错误后自我修正。
 * 这层校验没带来保护，只把可恢复的小异常升级成了稳定死锁。
 *
 * ⛔ 反向断言：不许退回 `return malformed('tool input is invalid JSON')`。
 */
import { describe, expect, it } from 'vitest'
import { translate } from '../src/translate.ts'

const MODEL = 'deepseek-chat'

/** 构造一个「含坏 JSON 工具调用」的最小 SSE 事件流（形态对齐上游 message_* 事件）。 */
async function* streamWithMalformedToolJson(): AsyncGenerator<Record<string, unknown>> {
  yield { type: 'message_start', message: { id: 'msg_1', role: 'assistant', usage: { input_tokens: 10, output_tokens: 0 } } }
  yield { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'call_1', name: 'heightlab_image_generate', input: {} } }
  /* 关键：**截断的** JSON —— 真实事故里模型输出到一半就停了。 */
  yield { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"prompt":"一只猫' } }
  yield { type: 'content_block_stop', index: 0 }
  yield { type: 'message_delta', delta: { stop_reason: 'tool_use', usage: { output_tokens: 5 } } }
  yield { type: 'message_stop' }
}

/** 收集整个流（若中途抛错则测试直接失败）。 */
async function collect(): Promise<Array<Record<string, unknown>>> {
  const chunks: Array<Record<string, unknown>> = []
  for await (const chunk of translate(streamWithMalformedToolJson(), MODEL)) chunks.push(chunk as Record<string, unknown>)
  return chunks
}

describe('O243 坏工具参数 JSON 不判死整轮', () => {
  it('含截断 JSON 的流能正常结束（不抛 MALFORMED_RESPONSE）', async () => {
    const chunks = await collect()
    const types = chunks.map(c => String(c.type))
    /* 必须跑到 finish —— 旧实现在这里就 return malformed 了，根本不会有 finish。 */
    expect(types).toContain('finish')
  })

  it('坏掉的 tool-call 仍然被产出（交给下游 parseArguments 当文本保留）', async () => {
    const chunks = await collect()
    const ends = chunks.filter(c => String(c.type) === 'block-end')
    expect(ends.length).toBeGreaterThan(0)
    /* 参数原样保留成文本，不因解析失败而丢弃 —— 丢了模型就看不到自己错在哪。 */
    const raw = JSON.stringify(ends)
    expect(raw).toContain('一只猫')
  })

  it('正常 JSON 仍被校验为对象（保护没被一起删掉）', async () => {
    async function* good(): AsyncGenerator<Record<string, unknown>> {
      yield { type: 'message_start', message: { id: 'msg_2', role: 'assistant', usage: { input_tokens: 3, output_tokens: 0 } } }
      yield { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'call_2', name: 'read', input: {} } }
      yield { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"path":"a"}' } }
      yield { type: 'content_block_stop', index: 0 }
      yield { type: 'message_delta', delta: { stop_reason: 'tool_use', usage: { output_tokens: 2 } } }
      yield { type: 'message_stop' }
    }
    const chunks: Array<Record<string, unknown>> = []
    for await (const chunk of translate(good(), MODEL)) chunks.push(chunk as Record<string, unknown>)
    expect(chunks.map(c => String(c.type))).toContain('finish')
  })
})
