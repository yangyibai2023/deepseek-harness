/** Native source admission preserves unknown attribution; HeightLab O157 repairs missing/invalid kinds in place instead of rejecting the whole session. */

import { isSessionFormatJsonObject } from '@deepseek-ai/dsh-session-format'
import type { SessionFormatEvent } from '@deepseek-ai/dsh-session-format'
import { mapEventMessages } from './sources.ts'

/**
 * HeightLab O157（2026-11-29）**按条降级**：原实现缺 source / kind='plugin'
 * 直接 throw，导致**整条会话被判 corrupt**（用户实测报错原文：
 * `stored session is corrupt: format v4 message requires a producer-owned
 * source kind`）。触发场景=共享对话「接入本机」导入的 assistant 消息没有
 * source（claim-fill 老实现漏写，桥扩展 4 处已修）。
 *
 * 语义调整（参照 O101 backup-and-skip「坏一条不废整会话」）：
 *   · 合法 → 一动不动（零开销，引用相等）
 *   · 缺 source / 非法 kind / 退役 'plugin' → **补默认 attribution**，
 *     记 warn 留痕，继续加载。「丢 attribution」远好于「整个会话打不开」。
 *
 * ⚠️ **必须原地写回 message['source']**，不能只返回新对象：本函数有两个调用点
 * （`validation.ts` 的关系校验、`codec.ts` 的行准入），它们**都丢弃返回值**
 * （上游原签名是 `void` 的纯校验）。只返回新对象 = 修复不落地 = 下游
 * `@deepseek-ai/dsh-session` 的 `assertMessageEventShape` 照样抛
 * `message has invalid source`。此处的原地修改作用在 JSON.parse 产出的
 * 独占事件树上，早于 `adoptSessionEvent`/`freezeStoredEvents`，故安全。
 */
function repairSource(message: Record<string, unknown>): void {
  const value = message['source']
  const valid = isSessionFormatJsonObject(value)
    && typeof value['kind'] === 'string'
    && value['kind'].length > 0
    && value['kind'] !== 'plugin'
  if (valid) return

  const role = typeof message['role'] === 'string' ? message['role'] : ''
  const callId = typeof message['toolCallId'] === 'string' && message['toolCallId'] !== ''
    ? message['toolCallId'] : undefined
  const repaired = role === 'assistant'
    ? { kind: 'model', provider: 'heightlab-repair', model: 'unknown' }
    : role === 'system'
      ? { kind: 'system-prompt' }
      /* tool/result 缺 callId 无法自证归属，只能补哨兵值；
       * 这类数据属真实损坏（非本次事故形态），下游仍会如实报错。 */
      : role === 'tool' ? { kind: 'tool', callId: callId ?? 'heightlab-repair' }
        : { kind: 'user' }

  message['source'] = repaired
  try {
    console.warn('[session-format] repaired missing/invalid message source', {
      kind: repaired.kind, role, hadSource: value !== undefined,
    })
  } catch { /* 日志失败不影响修复 */ }
}

/**
 * Repair producer attribution in every declared durable message slot, in place.
 * @param event - complete native V4 event before Session adoption.
 * @returns the same event (mutation is in place; return kept for callers that want it).
 */
export function assertV4MessageSources(event: SessionFormatEvent): SessionFormatEvent {
  return mapEventMessages(event, (message) => {
    repairSource(message as Record<string, unknown>)
    return message
  })
}

/**
 * Repair retired source syntax even after a malformed recoverable row; leave incomplete messages to decoding.
 * Runs on the freshly parsed physical row, before event construction.
 * @param row - parsed row whose incomplete values have not been classified by the scanner.
 */
export function assertV4SourceRowAdmission(row: unknown): void {
  if (!isSessionFormatJsonObject(row) || !isSessionFormatJsonObject(row['data'])) return
  const data = row['data']
  const messages = row['type'] === 'user/message' ? [data]
    : row['type'] === 'system/message' || row['type'] === 'assistant/message' || row['type'] === 'tool/result' ? [data['message']]
      : row['type'] === 'agent/inbox/spliced' ? data['inserted']
        : row['type'] === 'session/title-llm-request' ? data['messages'] : []
  if (!Array.isArray(messages)) return
  for (const message of messages) {
    if (!isSessionFormatJsonObject(message)) continue
    repairSource(message as Record<string, unknown>)
  }
}
