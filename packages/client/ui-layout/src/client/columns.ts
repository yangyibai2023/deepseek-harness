/**
 * Normal column geometry: the right column shrinks, then loses its track,
 * before the center drops below its minimum. The sidebar never concedes here;
 * AppFrame supplies its effective preference after responsive collapse.
 */

/** Resolved widths for one frame. */
export interface Columns { sidebar: number; center: number; rightbar: number }

/** Center width protected while the normal right column is open. */
export const CENTER_MIN = 400
/** Sidebar drag clamp floor. */
export const SIDEBAR_MIN = 264
/** Sidebar drag clamp ceiling. */
export const SIDEBAR_MAX = 420
/** Sidebar width before any user drag. */
export const SIDEBAR_DEFAULT = 280
/** Closed-sidebar rail width.
 *
 * ── ⭐⭐O231（2026-12-03 用户）「折叠之后左侧没有任何东西，展开之后才有。
 * 同时，如果鼠标移动到左侧这一列的位置，它就会悬浮出来——目前先进的软件
 * 就是这么做的。当鼠标离开面板，它就不再悬浮了。它继续保持折叠状态，
 * 直到用户点击折叠按钮。」
 *
 * 历史：56px（24px 图标 + 16px×2 内边距的图标 rail）→ **0**。
 * 那 56px rail 原本存在的**唯一理由**是「折叠后没有重开控件」
 * （见 AppFrame.tsx 里 2026-10-24 的注释：Tauri 壳不承接 shell.leading 座，
 * Windows 自绘标题栏只有窗口三键）。
 *
 * 现在用**悬浮唤出**替代它：折叠后左边缘有一条不可见的感应带，
 * 鼠标移入即浮出完整侧栏（overlay，不挤压中间区），移开自动收回；
 * 点浮层里的折叠按钮才真正钉住（变成常驻展开）。
 * ⇒ rail 没有存在必要，归零后折叠态左侧**完全无内容**。 */
export const SIDEBAR_COLLAPSED = 0
/** Viewport width below which the sidebar auto-collapses to the rail (deepsuite
 * LG breakpoint); a manual toggle below it re-expands over the squeezed center
 * (stores.ts narrowExpanded). */
export const SIDEBAR_AUTO_COLLAPSE = 1024
/** Right column drag clamp floor. */
export const RIGHTBAR_MIN = 300
/** Maximum normal right panel width as a fraction of the frame. */
export const RIGHTBAR_MAX_RATIO = 0.7
/** First-open right panel preference as a fraction of the frame.
 *
 * 历史（四次拍板，每次都有实测依据）：
 *   0.45 → **0.38**（2026-11-08 用户「创作工作台用不了那么宽」）
 *        → **0.32**（2026-12-03 用户「右栏太宽把中间区挤窄了」）
 *        → **0.38**（2026-12-08 上午 用户「我觉得现在有点窄了……统一都要这个宽度」）
 *        → **0.36**（2026-12-08 下午 用户「右侧边栏的宽度太宽了，应该再窄一点点」）
 *
 * ⭐ 0.38 → 0.36 的判据（这次不是凭感觉，是**像素级对齐用户截图**）：
 * 用户截图窗口 2390×1554（retina 2x → 逻辑 1195×777），三列实测
 *   左栏 287pt / 中间区 **461pt** / 右栏 **435pt = 36.4%**（8px gutter）。
 * 我们改前是 280 / 437 / 454（38%）。用户给的验收标准是
 *   「『爆款视频复刻』『口播视频制作』下面那句介绍（如『对标爆款，逐镜复刻』
 *     『真人感口播，一键成片』）**正好不会被压缩**，包括『精选』这个页面，
 *     正好一个字都不被压缩」。
 * ⇒ 0.36 在 1195 视口下 = 430px，中间列回到 461px，与截图一致；
 *    卡片文案不折行（O325 门禁在三档视口上钉住）。
 *
 * ⛔ 不要低于 RIGHTBAR_MIN(300)，否则 clamp 会吃掉这个值。
 * ⛔ **本常量只管「首次打开」**。用户拖拽后 `layoutInfo.rightbar` 存的是
 *    绝对像素（`setRightbar`），窗口变大变小不会自动回缩——这是刻意的
 *    （用户手动定的宽度应当被尊重，直到他再拖一次）。
 * ⚠️ 旧注释曾声称拖拽宽度会被浏览器持久化记住 —— **那是错的**：
 *    ui-layout 全包**没有任何持久化**（已 grep 确认）。刷新页面即回到本默认值。
 *    1208 修正。 */
export const RIGHTBAR_DEFAULT_RATIO = 0.36

/**
 * Clamp a panel width into its contract range.
 * @param px - requested width.
 * @param min - range lower bound.
 * @param max - range upper bound.
 * @returns the clamped width.
 */
export function clampWidth(px: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(px)))
}

/**
 * Solve the three column widths for one viewport frame.
 * @param viewport - available frame width in px.
 * @param sidebar - sidebar width preference in px (0 = closed).
 * @param rightbar - requested right panel width in px (0 = no track).
 * @param collapsedWidth - track width of the closed sidebar; the default keeps
 *   the icon rail, 0 hides the column entirely (macOS desktop).
 * @returns actual widths after shrinking or removing the right track; only
 *   without that track may the center fall below its minimum, down to zero.
 */
export function computeColumns(viewport: number, sidebar: number, rightbar: number, collapsedWidth = SIDEBAR_COLLAPSED): Columns {
  const s = sidebar === 0 ? collapsedWidth : clampWidth(sidebar, SIDEBAR_MIN, SIDEBAR_MAX)
  const available = viewport - s - CENTER_MIN
  const r = rightbar === 0 || available < RIGHTBAR_MIN
    ? 0
    : Math.min(available, clampWidth(rightbar, RIGHTBAR_MIN, viewport * RIGHTBAR_MAX_RATIO))
  return { sidebar: s, center: Math.max(0, viewport - s - r), rightbar: r }
}
