/** Shared agent-loop scheduler defaults.
 * @module dsh-agent-loop/constants
 */

/** Default maximum in-flight parallel-safe calls per agent step. */
export const DEFAULT_MAX_PARALLEL_TOOL_CALLS = 10

/**
 * ⭐O175i（1130）：输出触顶（`finish.kind === 'max-tokens'`）后的**自动续写**上限。
 *
 * ## 为什么需要
 * DSH 原实现把 max-tokens 当作 turn 结束原因直接返回——不续写、不重试。
 * 后果：长任务（复刻这类一轮十几个工具调用）一旦单次输出触顶，整轮就断在那里，
 * 用户看到「说到一半没了」，而实际上只差几行就写完了。
 * 实测背景：`maxTokens` 已放开到 262144（O175h），单轮输出更容易触及窗口上限，
 * 没有续写兜底的话「放大能力」反而引入新的中断面。
 *
 * ## 对标 Claude Code
 * `MAX_OUTPUT_TOKENS_RECOVERY_LIMIT=3`：遇 max_output_tokens 注入一条恢复消息
 * 让模型「直接从断点续写」，最多 3 次；3 次仍触顶才把 max-tokens 报给上层。
 *
 * ## 语义边界（重要）
 * · 只对 **max-tokens** 生效，不影响 error/aborted 的既有重试链路（那条走
 *   `agent/request-error` waterfall，语义完全不同）。
 * · 计数器**按 turn 计**（同一轮里连续触顶累计，换轮清零）。
 * · 达到上限后仍返回 `{ kind: 'max-tokens' }`，保持既有上层语义不变
 *   （上层看到 max-tokens 就如实告知用户，不会误判为成功）。
 */
export const MAX_OUTPUT_TOKENS_RECOVERY_LIMIT = 3

/**
 * 续写时注入给模型的话术（对齐 Claude Code 的原文精神）。
 * 要点：①不要道歉 ②不要复述已写内容 ③从断点直接继续 ④把剩余工作拆小。
 */
export const OUTPUT_TOKENS_RECOVERY_MESSAGE =
  '输出触顶了。请**直接从断点继续**，不要道歉、不要复述已经写过的内容、不要重新开头。'
  + '如果正好断在句子或代码中间，就从中断处接着写完；把剩下的工作拆成更小的步骤逐段完成。'
