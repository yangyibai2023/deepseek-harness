/**
 * O686（1227）：预热 store.create 的活跃会话守卫（纯函数，零依赖，可直接 vitest）。
 *
 * 背景：后台/预热会话也会触发 store.create。若对非当前激活会话立即做开台、
 * 探针或 adoption，会抢占当前工作台或提前同步它的 tabDomain/inventory。
 * 与 probeGuard（拦迟到探针结果）互补：这里在触发源上只放行当前激活会话。
 */

/**
 * store.create 当下是否允许开台与发起复刻状态探针。
 * 仅限当前已知激活会话；activeSid 未知（undefined/空串）时一律不开台（启动预热期不弹右栏）。
 * @param activeSid - 当前选中的会话 ID（ctx.uiSession.adapter.current.key）。
 * @param sessionId - 本次 store.create 的会话 ID。
 * @returns 是否允许执行开台/探针分支。
 */
export function shouldOpenOnStoreCreate(activeSid: string | undefined, sessionId: string): boolean {
  const active = activeSid?.trim()
  return active !== undefined && active !== '' && active === sessionId
}

/**
 * store.create 当下是否允许立即做 store adoption（绑定 tabDomain/openTabs）。
 * 当 activeSid 明确存在且与 sessionId 不同（典型非活跃预热 store）→ 返回 false，推迟到激活时再补 adoption；
 * 当 activeSid 为 undefined/空串（尚无选中会话，非「另一个会话在激活」）→ 返回 true，保持既有立即 adoption 行为。
 * @param activeSid - 当前选中的会话 ID。
 * @param sessionId - 本次 store.create 的会话 ID。
 * @returns 是否立即 adoption。
 */
export function shouldAdoptReplicationStore(activeSid: string | undefined, sessionId: string): boolean {
  const active = activeSid?.trim()
  return active === undefined || active === '' || active === sessionId
}
