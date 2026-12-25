/**
 * O673 工程修复（1226）：异步探针结果过期守卫纯函数（零依赖，可直接 vitest）。
 * 判据：仅当探针发起之后出现了针对**另一个会话**的更新用户选择意图时丢弃旧探针结果，
 * 防止慢探针在用户在途切换会话后迟到并抢占当前工作台。
 */
export function shouldApplyProbeResult(
  source: string,
  probeSid: string,
  intentRawAtStart: string | null,
  intentRawNow: string | null,
): boolean {
  if (source !== 'session-switched' && source !== 'store-create') return true
  try {
    const now = intentRawNow === null ? null : JSON.parse(intentRawNow) as { sessionId?: unknown; at?: unknown }
    if (now === null || typeof now.sessionId !== 'string' || typeof now.at !== 'number' || !Number.isFinite(now.at)) return true
    if (now.sessionId === probeSid) return true
    let atStart = 0
    if (intentRawAtStart !== null) {
      const start = JSON.parse(intentRawAtStart) as { at?: unknown }
      if (typeof start.at === 'number' && Number.isFinite(start.at)) atStart = start.at
    }
    return now.at <= atStart
  } catch {
    return true
  }
}
