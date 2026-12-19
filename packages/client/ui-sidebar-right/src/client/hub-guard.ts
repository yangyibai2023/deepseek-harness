/**
 * ⭐O549（1219 用户实测「点更多能力时右栏弹了一下爆款复刻」）：
 * hub 页（更多能力/资产空间/共享协作/运营面板/灵感与技能等全屏页）与右侧栏互斥——
 * 进入 hub 时 ConversationRoot 会把 `document.body.dataset.hlHub='1'` 并折叠右栏；
 * 右侧栏的**自动恢复**路径不得在 hub 页把栏顶开，否则用户在 hub 页会看到上一次
 * 会话的「爆款视频复刻」向导闪一下。用户主动点击入口（overHub: true）不受此限。
 */

/** Whether a hub page currently owns the body surface. */
export function isHubPageShowing(): boolean {
  try {
    return document.body.dataset.hlHub === '1'
  } catch {
    return false
  }
}

/**
 * Whether an automatic right-sidebar open may proceed on the current page.
 * @param overHub - true for explicit user-triggered opens that are allowed over a hub page.
 * @returns false when an automatic open must yield to the hub page.
 */
export function autoOpenAllowedOnCurrentPage(overHub = false): boolean {
  return overHub || !isHubPageShowing()
}
