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
 * ## ⭐O498（1215）：按「原片事实」分屏（无口播原片不出现文案/声音屏）
 * 用户 1215 实测「只换人物 + 保留原片声音 + 无文案」：原片是纯 BGM（media_profile
 * `audioKind=bgm_only`）、无字幕、无台词，但向导仍强制走「文案确认 → 选声音」，
 * 文案框空 ⇒「下一步」永远灰死。根因是分屏条件只看「用户勾了什么」，不看
 * 「原片有没有口播」。
 * 现在由 `SourceFacts`（media_profile 的事实）参与分屏：
 *   · 原片无口播（bgm_only / silent）→ **不出现** copyPreview / copyVoice 两屏，
 *     声音固定保留原片音轨（BGM），选人物资产也不会把声音改成人物自带声音；
 *   · 原片有口播（speech / mixed / unknown）→ 仍走文案确认 → 选声音；
 *   · 换人物本身不改声音（1215 事故：选人物资产时代码无条件 setVoiceMode('asset')）。
 *
 * ⛔ 与 `services/mcp-tools/src/tools/changeContract.ts` 必须逐项一致（不能跨仓库
 *    import）——门禁 `scripts/verify-replication-wizard-flow.mjs` 穷举矩阵对比两侧。
 *
 * 纯函数、无副作用、无 React 依赖 ⇒ 门禁可以直接 import 做穷举 + 变异验证。
 */

/** 复刻向导的全部屏（含瞬时态）。 */
export type FlowScreen =
  | 'upload' | 'analyzing' | 'analyzeResult' | 'trim' | 'select'
  | 'product' | 'character' | 'scene' | 'semantic'
  | 'accessory' | 'props' | 'light' | 'audio' | 'text' | 'effect' | 'action' | 'camera'
  | 'copyPreview' | 'copyChoice' | 'copyVoice'
  | 'specs' | 'generating' | 'result' | 'cover' | 'analyzeFailed'

/**
 * 「换人物」下的 4 种子模式（O501，1215 用户拍板）：
 *   face_only 只换脸 / wardrobe_only 只换服装 / face_wardrobe 换脸+换服装 / full_person 换整个人
 * 缺省 face_only（旧快照/旧调用保持 O498 只换脸行为）。
 */
export type CharacterMode = 'face_only' | 'wardrobe_only' | 'face_wardrobe' | 'full_person'
export const CHARACTER_MODES: readonly CharacterMode[] = ['face_only', 'wardrobe_only', 'face_wardrobe', 'full_person']
/** ⭐O504：换脸类模式 UI 已隐藏，缺省改为换整个人（与 mcp changeContract 同步）。 */
export const DEFAULT_CHARACTER_MODE: CharacterMode = 'full_person'

export function normalizeCharacterMode(v: unknown): CharacterMode {
  return v === 'wardrobe_only' || v === 'face_wardrobe' || v === 'full_person' || v === 'face_only'
    ? v
    : DEFAULT_CHARACTER_MODE
}

/** 用户的四个改造勾选项 + 「换人物」子模式 + ⭐O557 更多可换元素。 */
export interface WizardChanges {
  product: boolean
  character: boolean
  scene: boolean
  copy: boolean
  characterMode?: CharacterMode
  /* ⭐O557（1219）：更多可换元素（默认折叠/默认不选；不勾 = 保持原片） */
  accessory?: boolean
  props?: boolean
  light?: boolean
  audio?: boolean
  text?: boolean
  effect?: boolean
  action?: boolean
  camera?: boolean
  /* ⭐O571（1219 用户令）：智能改造（用一句话描述想改成什么，Agent 语义理解换什么） */
  semantic?: boolean
}

/** 原片事实（来自 media_profile.json；缺档案时用保守默认）。 */
export interface SourceFacts {
  audioKind: 'speech' | 'bgm_only' | 'silent' | 'mixed' | 'unknown'
  hasSubtitle: boolean
  hasFace: boolean | null
  durationSec: number
  known: boolean
}

/** 缺档案默认：按「有口播」走（保留文案/声音屏，不静默跳过）。 */
export const DEFAULT_SOURCE_FACTS: SourceFacts = {
  audioKind: 'speech',
  hasSubtitle: false,
  hasFace: null,
  durationSec: 0,
  known: false,
}

export type VoiceChoice = 'keep' | 'ai' | 'asset'
export type CopyChoice = 'keep' | 'rewrite' | 'keep_product' | 'full'
export type VoiceLayer = 'keep_original' | 'character_voice' | 'tts'
/** 用户从「我的资产」里选的声音资产类型：character=人物原声（H3 原生 audio_urls）/ clone=独立克隆音色（voice_studio） */
export type VoiceAssetKind = 'character' | 'clone'

/** 原片有没有口播：明确没有（bgm_only/silent）才判 false；unknown 保守按有口播。 */
export function sourceHasSpeech(audioKind: SourceFacts['audioKind']): boolean {
  if (audioKind === 'bgm_only' || audioKind === 'silent') return false
  return true
}

export interface WizardContractView {
  hasSpeech: boolean
  copy: 'none' | 'keep' | 'rewrite'
  voice: VoiceLayer
  copyPreview: boolean
  copyChoice: boolean
  copyVoice: boolean
  /** ⭐O501：人物/服装层（与 mcp changeContract 逐项一致） */
  product: 'keep' | 'replace'
  character: 'keep' | 'replace'
  scene: 'keep' | 'replace'
  wardrobe: 'keep' | 'replace'
  characterMode: CharacterMode | 'none'
  faceSwapOnly: boolean
  wardrobeReplace: boolean
  fullPersonReplace: boolean
  /* ⭐O557：更多可换元素层（与 mcp changeContract 逐项一致） */
  accessory: 'keep' | 'replace'
  props: 'keep' | 'replace'
  light: 'keep' | 'replace'
  audio: 'keep' | 'replace'
  text: 'keep' | 'replace'
  effect: 'keep' | 'replace'
  action: 'keep' | 'replace'
  camera: 'keep' | 'replace'
}

/** 与 mcp-tools changeContract.ts 同一套推导（门禁逐项比对）。 */
export function deriveWizardContract(input: {
  changes: WizardChanges
  source?: SourceFacts
  voiceChoice?: VoiceChoice
  copyChoice?: CopyChoice
  copyEdited?: boolean
  characterHasVoice?: boolean
  /** ⭐O536：用户从「我的资产」里实际选中的声音资产类型（未选/未传 = undefined）。 */
  voiceAssetKind?: VoiceAssetKind | null | undefined
  /** ⭐O533：显式 false = 勾了换人物但没有任何人物参考 → 按保持原片人物处理（与 mcp 同源）。 */
  hasCharacterRef?: boolean
  /** ⭐O533：显式 false = 勾了换场景但没传场景参考图 → 按保持原片场景处理（与 mcp 同源）。 */
  hasSceneRef?: boolean
}): WizardContractView {
  const source = input.source ?? DEFAULT_SOURCE_FACTS
  const c = input.changes
  const hasSpeech = sourceHasSpeech(source.audioKind)
  const voiceChoice: VoiceChoice = input.voiceChoice ?? 'keep'
  const copyChoice: CopyChoice = input.copyChoice ?? 'keep'

  /* ⭐O501：人物/服装 4 模式（缺省 face_only，旧行为不变） */
  const characterMode: CharacterMode | 'none' = c.character ? (c.characterMode ?? DEFAULT_CHARACTER_MODE) : 'none'
  const characterRefMissing = input.hasCharacterRef === false && characterMode !== 'none' && characterMode !== 'wardrobe_only'
  const faceReplace = (characterMode === 'face_only' || characterMode === 'face_wardrobe' || characterMode === 'full_person') && !characterRefMissing
  const wardrobeReplace = (characterMode === 'wardrobe_only' || characterMode === 'face_wardrobe' || characterMode === 'full_person') && !characterRefMissing
  const sceneRefMissing = input.hasSceneRef === false && c.scene === true

  let copy: WizardContractView['copy']
  if (!hasSpeech) copy = 'none'
  else if (c.product) copy = 'rewrite'
  else if (input.copyEdited === true || copyChoice === 'rewrite' || copyChoice === 'full') copy = 'rewrite'
  else copy = 'keep'

  let voice: VoiceLayer
  if (!hasSpeech) voice = 'keep_original'
  /* ⭐O536：显式选中的「我的资产声音」优先于人物资产默认原声——
   * 人物原声（character）走 H3 原生 audio_urls（character_voice）；独立克隆音色（clone）走 voice_studio（tts）。 */
  else if (voiceChoice === 'asset' && input.voiceAssetKind === 'character') voice = 'character_voice'
  else if (voiceChoice === 'asset' && input.voiceAssetKind === 'clone') voice = 'tts'
  else if (copy === 'rewrite') {
    voice = voiceChoice === 'asset' && input.characterHasVoice === true ? 'character_voice' : 'tts'
  } else if (voiceChoice === 'asset') {
    voice = input.characterHasVoice === true ? 'character_voice' : 'tts'
  } else if (voiceChoice === 'ai') {
    voice = 'tts'
  } else {
    voice = 'keep_original'
  }

  return {
    hasSpeech, copy, voice, copyPreview: hasSpeech, copyChoice: hasSpeech && !c.product, copyVoice: hasSpeech,
    product: c.product ? 'replace' : 'keep',
    character: faceReplace ? 'replace' : 'keep',
    scene: c.scene && !sceneRefMissing ? 'replace' : 'keep',
    wardrobe: wardrobeReplace ? 'replace' : 'keep',
    characterMode,
    faceSwapOnly: characterMode === 'face_only' && !c.product && !(c.scene && !sceneRefMissing),
    wardrobeReplace,
    fullPersonReplace: characterMode === 'full_person',
    accessory: c.accessory === true ? 'replace' : 'keep',
    props: c.props === true ? 'replace' : 'keep',
    light: c.light === true ? 'replace' : 'keep',
    audio: c.audio === true ? 'replace' : 'keep',
    text: c.text === true ? 'replace' : 'keep',
    effect: c.effect === true ? 'replace' : 'keep',
    action: c.action === true ? 'replace' : 'keep',
    camera: c.camera === true ? 'replace' : 'keep',
  }
}

/** 与 mcp-tools requiredSwapFields 同口径（门禁逐项比对）。 */
export function requiredSwapFields(v: WizardContractView): { product: boolean; character: boolean; wardrobe: boolean } {
  return {
    product: v.product === 'replace',
    character: v.character === 'replace',
    wardrobe: v.wardrobe === 'replace' && v.characterMode !== 'full_person',
  }
}

/** 界面当前应显示为选中的声音档（非法档自动收敛，与 mcp 侧 resolveVoiceChoice 一致）。 */
export function resolveVoiceChoice(input: {
  changes: WizardChanges
  source?: SourceFacts
  voiceChoice?: VoiceChoice
  copyChoice?: CopyChoice
  copyEdited?: boolean
  characterHasVoice?: boolean
  voiceAssetKind?: VoiceAssetKind | null | undefined
  hasCharacterRef?: boolean
}): VoiceChoice {
  const v = deriveWizardContract(input)
  if (!v.hasSpeech) return 'keep'
  if (v.voice === 'keep_original') return 'keep'
  if (v.voice === 'character_voice') return 'asset'
  /* ⭐O536：独立克隆音色（clone）契约上走 tts（voice_studio），但界面选中的仍是「用我的资产声音」——
   * 不能收敛回 ai，否则用户点了资产声音卡片却永远选不中（1218 用户实测）。 */
  if (input.voiceChoice === 'asset') return 'asset'
  return 'ai'
}

/** 实时态：可以出现在步序里（用于显示进度），但**不可回看**、不作为导航落点。 */
export const TRANSIENT_SCREENS: readonly FlowScreen[] = ['analyzing', 'generating']

/** 有没有任何改造项被勾选。 */
export function hasAnyChange(c: WizardChanges): boolean {
  return c.product || c.character || c.scene || c.copy
    || c.accessory === true || c.props === true || c.light === true || c.audio === true
    || c.text === true || c.effect === true || c.action === true || c.camera === true
    || c.semantic === true
}

/**
 * 换产品 = 文案必变（原片台词说的是原产品的卖点）⇒ 原片原声念不了新文案。
 * 所以「换产品」必须经过「选声音」这一屏，哪怕用户没勾「换文案」。
 * ⚠️ 仅当原片有口播（有文案层）时才成立；无口播原片没有台词可换。
 */
export function copyMustChange(c: WizardChanges, copyEdited = false, source?: SourceFacts): boolean {
  if (!sourceHasSpeech((source ?? DEFAULT_SOURCE_FACTS).audioKind)) return false
  return c.product || copyEdited
}

/**
 * 是否出现「文案确认」屏。
 *
 * ⭐2026-12-14：**只要出声音屏，就必须先出文案确认屏**。
 * ⭐2026-12-15 O498：原片无口播（bgm_only/silent）→ 两屏都不出现（没有文案可确认）。
 */
export function needsCopyPreview(c: WizardChanges, source?: SourceFacts): boolean {
  return needsCopyVoice(c, source)
}

/**
 * 是否出现「选声音」屏。
 *
 * ⭐⭐⭐2026-12-14 用户最终拍板（原话）：
 * > 「我觉得不管换什么都得有声音，它就是必须得有的，这是一个用户自由选择的选项。」
 *
 * ⭐O498：这条仍然成立——**有口播的原片**，16 种组合全部有声音屏；
 * 但原片若是纯 BGM / 静音（media_profile 已确认无口播），没有口播可换，
 * 两屏隐藏、声音固定保留原片音轨（BGM），否则会出现 1215 实测的
 * 「文案框空 → 下一步永远灰」死锁 + 「只换人物却被用了人物自带声音」。
 */
export function needsCopyVoice(_c: WizardChanges, source?: SourceFacts): boolean {
  return sourceHasSpeech((source ?? DEFAULT_SOURCE_FACTS).audioKind)
}

/**
 * 是否出现「文案怎么处理」屏。
 * ⭐O536：换产品 → 台词必须按新产品重写（契约恒 copy=rewrite），再问「保留还是重写」是多余的——
 * 用户实测「前面已经出来文案了，后面还得再选按原片结构重写」；换产品不再出现本屏。
 * 不换产品且有口播 → 出现，且排在 copyPreview（确认文案）之前：先定怎么写，再看稿。
 */
export function needsCopyChoice(c: WizardChanges, source?: SourceFacts): boolean {
  return sourceHasSpeech((source ?? DEFAULT_SOURCE_FACTS).audioKind) && c.product !== true
}

/**
 * 生成完整步序。
 *
 * ⚠️ **顺序是契约**：`copyPreview` 必须在 `copyVoice` 之前
 * （先确认文案，再决定谁念）。改动这里会让用户的截图重新出现，门禁会拦。
 */
export function buildWizardOrder(c: WizardChanges, source?: SourceFacts): FlowScreen[] {
  /* ⭐O563（1219 用户令）：拆解完成后先「选复刻片段」（默认全片）→ 再选改造项。
   * 无条件出现（与改造项无关），放在 analyzeResult 与 select 之间。 */
  const order: FlowScreen[] = ['upload', 'analyzing', 'analyzeResult', 'trim', 'select']
  /* ⭐O571（1219）：智能改造——先出「理解确认」屏（Agent 把用户描述+拆解结果读成方案给用户确认），
   * 确认后继续走正常向导（文案 → 声音 → 规格 → 生成）。 */
  if (c.semantic === true) order.push('semantic')
  if (c.product) order.push('product')
  if (c.character) order.push('character')
  if (c.scene) order.push('scene')
  /* ⭐O557：更多可换元素（默认不勾 → 步序与今日完全一致）。固定顺序插在场景之后、文案之前。 */
  if (c.accessory) order.push('accessory')
  if (c.props) order.push('props')
  if (c.light) order.push('light')
  if (c.audio) order.push('audio')
  if (c.text) order.push('text')
  if (c.effect) order.push('effect')
  if (c.action) order.push('action')
  if (c.camera) order.push('camera')
  /* ⭐O536（1218 用户实测「前面已经出来文案了，后面还得再选按原片结构重写」）：
   * 先选「文案怎么处理」（不换产品时才有此决策；换产品已由契约强制重写），
   * 再「确认文案」（看稿/改稿），最后「选声音」——先定怎么写、再看稿、再定谁念。 */
  if (needsCopyChoice(c, source)) order.push('copyChoice')
  if (needsCopyPreview(c, source)) order.push('copyPreview')
  if (needsCopyVoice(c, source)) order.push('copyVoice')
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
    /* cur 不在步序里（例如用户在回看态点了别处 / 无口播原片不在文案屏）→
     * 落到第一个可前进的稳定屏（copyPreview 存在就它，否则 specs）。 */
    if (order.includes('copyPreview')) return 'copyPreview'
    if (order.includes('specs')) return 'specs'
    return order[order.length - 1] ?? 'specs'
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
export function reachableFromSelect(c: WizardChanges, source?: SourceFacts): FlowScreen[] {
  const order = buildWizardOrder(c, source)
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
