/**
 * ⭐⭐⭐O465（2026-12-14 用户实测「文案与声音是灰的，直接跳过了」+「应该先确认文案再选声音」）：
 * **复刻向导的步序与前进导航，唯一判据**。
 *
 * ## 事故（两个症状，同一个根因）
 * 用户只勾「换产品」、没勾「换文案」（这是常态：换产品必然重写文案，没人会再单独勾一次）。
 * 1. **灰点**：进度条上「文案与声音」那颗点一直是灰的、点不动；
 * 2. **被跳过**：点下一步从「换产品」直接跳到「文案预览」，那一屏永远进不去。
 *
 * 根因 = **同一件事在两处各写一套条件，两套不一致**：
 * ```
 * 步序：if (changes.copy || changes.product) order.push('copyVoice')       // 认 product
 * 前进：const selKey = s === 'copyVoice' ? 'copy' : s                     // 只认 copy
 * ```
 * ⇒ 这一屏「在步序里存在、但永远走不到」。
 * 而进度点只允许点 `reached`（到达过）的屏 ⇒ 永远灰、永远点不动。
 * 回退走的是完整步序、不看 reached ⇒ 所以「只有回退才看见」。
 *
 * ## 第二个错：顺序反了
 * 用户原话：「它应该是在确认文案之后再选声音，不能在文案之前选啊」。
 * 原顺序是 `文案与声音 → 文案预览`；正确的是 `文案预览(确认文案) → 文案与声音(选声音)`。
 * 理由很直接：**没定稿的文案，没法决定谁来念**。
 *
 * ## 本文件的职责
 * 「哪些屏出现、按什么顺序、下一步去哪」**只在这里回答一次**。
 * 步序、前进导航、进度点三处全部从 `buildWizardOrder()` / `nextNavigable()` 派生，
 * ⛔ 不许在组件里另写 if 条件——那正是本次 bug 的形态。
 *
 * 纯函数、无副作用、无 React 依赖 ⇒ 门禁 `scripts/verify-replication-wizard-flow.mjs`
 * 可以直接 import 做 16 组合穷举 + 变异验证。
 */

/** 复刻向导的全部屏（含瞬时态）。 */
export type FlowScreen =
  | 'upload' | 'analyzing' | 'analyzeResult' | 'select'
  | 'product' | 'character' | 'scene'
  | 'copyPreview' | 'copyVoice'
  | 'specs' | 'generating' | 'result' | 'cover' | 'analyzeFailed'

/** 用户的四个改造勾选项。 */
export interface WizardChanges {
  product: boolean
  character: boolean
  scene: boolean
  copy: boolean
}

/** 实时态：可以出现在步序里（用于显示进度），但**不可回看**、不作为导航落点。 */
export const TRANSIENT_SCREENS: readonly FlowScreen[] = ['analyzing', 'generating']

/** 有没有任何改造项被勾选。 */
export function hasAnyChange(c: WizardChanges): boolean {
  return c.product || c.character || c.scene || c.copy
}

/**
 * 换产品 = 文案必变（原片台词说的是原产品的卖点）⇒ 原片原声念不了新文案。
 * 所以「换产品」必须经过「选声音」这一屏，哪怕用户没勾「换文案」。
 */
export function copyMustChange(c: WizardChanges, copyEdited = false): boolean {
  return c.product || copyEdited
}

/**
 * 是否出现「文案确认」屏。
 *
 * ⭐2026-12-14：**只要出声音屏，就必须先出文案确认屏**。
 * 理由：替换音色的前提是"念哪段文字"已定稿 —— 先让用户确认文案，再决定谁念。
 * 所以这里与 `needsCopyVoice` 同口径（无条件）。
 * ⛔ 不许只改一个不改另一个：那会让「先文案后声音」的顺序契约失效。
 */
export function needsCopyPreview(c: WizardChanges): boolean {
  return needsCopyVoice(c)
}

/**
 * 是否出现「选声音」屏。
 *
 * ⭐⭐⭐2026-12-14 用户最终拍板（原话）：
 * > 「我觉得不管换什么都得有声音，它就是必须得有的，这是一个用户自由选择的选项。」
 *
 * ⇒ **无条件出现。没有例外。**
 *
 * ## 为什么连「什么都不改」也要出
 * 「只换声音、画面完全不动」是真实且常见的需求：
 * 用户觉得原片画面好，只想换个人声念一遍。
 * 把这一屏绑在"有没有改造项"上，这种需求就永远做不到。
 *
 * ## 成本
 * 默认已选「保留原片原声」，不想换的用户直接点下一步，**零额外操作**。
 *
 * ⛔ 别再收紧回 `hasAnyChange(c)` 或 `c.copy || c.product` ——
 *    那正是用户 1214 连续两次抱怨的形态。
 * 门禁 `verify-replication-wizard-flow.mjs` 断言已同步为「16 种组合全部有声音屏」。
 */
export function needsCopyVoice(_c: WizardChanges): boolean {
  /* 无条件 true。参数保留是为了调用点签名稳定（将来若真要做开关，改这一行即可）。 */
  return true
}

/**
 * 生成完整步序。
 *
 * ⚠️ **顺序是契约**：`copyPreview` 必须在 `copyVoice` 之前
 * （先确认文案，再决定谁念）。改动这里会让用户的截图重新出现，门禁会拦。
 */
export function buildWizardOrder(c: WizardChanges): FlowScreen[] {
  const order: FlowScreen[] = ['upload', 'analyzing', 'analyzeResult', 'select']
  if (c.product) order.push('product')
  if (c.character) order.push('character')
  if (c.scene) order.push('scene')
  /* ⭐先确认文案（O175 v12 用户要求），再选声音（1214 O465 用户纠正顺序）。 */
  if (needsCopyPreview(c)) order.push('copyPreview')
  if (needsCopyVoice(c)) order.push('copyVoice')
  order.push('specs', 'generating', 'result', 'cover')
  return order
}

/**
 * 从 `cur` 出发，**沿步序**找下一个可落点的屏。
 *
 * 与旧实现的关键差别：旧实现自己维护一份 `seq = ['product','character','scene','copyVoice']`
 * 并用 `changes[selKey]` 逐项判断——那份 seq 与 `buildWizardOrder` 是**两份独立条件**，
 * 只要两边不一致就会出现「步序有、导航不认」的灰点。
 * 现在只有一个来源：`order` 本身。
 */
export function nextNavigable(order: readonly FlowScreen[], cur: FlowScreen): FlowScreen {
  const i = order.indexOf(cur)
  if (i < 0) {
    /* cur 不在步序里（例如用户在回看态点了别处）→ 落到第一个非瞬时屏之后的安全位置。 */
    return order.find(s => s === 'copyPreview') ?? order[order.length - 1] ?? 'specs'
  }
  for (const s of order.slice(i + 1)) {
    if (TRANSIENT_SCREENS.includes(s)) continue
    return s
  }
  return 'specs'
}

/**
 * 从步序起点（`select`）一路走下去，能到达的屏（不含瞬时态）。
 * 门禁用它断言「步序里的每一屏都真的能走到」。
 */
export function reachableFromSelect(c: WizardChanges): FlowScreen[] {
  const order = buildWizardOrder(c)
  const seen: FlowScreen[] = []
  let cur: FlowScreen = 'select'
  for (let guard = 0; guard < 32; guard++) {
    const next = nextNavigable(order, cur)
    if (next === cur) break
    if (seen.includes(next)) break
    seen.push(next)
    cur = next
  }
  return seen
}
