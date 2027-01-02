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

/**
 * 用户是否手改了文案（与 textarea onChange 的 userEditedCopyRef 配合）：
 *  · 有初稿基线时：用户改过且当前文字与初稿不同 → true；改回原样或 AI 自动填入 → false。
 *  · 无初稿基线（initialDraft=null，例如 AI 草稿尚未回来就在空框手写）→ 只要用户手打过非空字就判 true（下版安装包修复旧判据漏掉空框手写）。
 */
export function resolveCopyEditedFlag(userEdited: boolean, draft: string, initialDraft: string | null): boolean {
  if (!userEdited || draft.trim() === '') return false
  return initialDraft === null || draft.trim() !== initialDraft.trim()
}

/**
 * 参数自检指令里关于 wardrobe_swap 的唯一判据（抽出纯函数以便 vitest 验证分支不走死分支）：
 *  · 换整个人 full_person：服装随人物参考图 → 明确不要传 wardrobe_swap（放在 characterNeedsWardrobe 判断之前，防止被吞成「传 wardrobe_swap」）。
 *  · 只换服装 wardrobe_only / 换脸+换服装 face_wardrobe：传 wardrobe_swap。
 *  · 未勾换人或 face_only：不要传 wardrobe_swap。
 */
export function buildWardrobeParamInstruction(changesCharacter: boolean, characterMode: CharacterMode): string {
  if (!changesCharacter) return '    · 本次不换服装 → ⛔ 不要传 `wardrobe_swap`'
  if (characterMode === 'full_person') return '    · 本次换整个人 → ⛔ 不要传 `wardrobe_swap`（服装以人物参考图为准；工具在换整个人下统一按人物图执行服装）'
  if (characterMode !== 'face_only') return '    · 本次换服装 → 传 `wardrobe_swap`：只描述服装本身（款式/颜色/材质/版型/配饰）；⛔ 里面不要写脸/发型/动作/镜头/台词'
  return '    · 本次不换服装 → ⛔ 不要传 `wardrobe_swap`'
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
    /* ⭐O617/R1：智能改造时文案由方案唯一决定 → 契约层 screens.copyChoice 也恒 false（与 mcp 同源） */
    hasSpeech, copy, voice, copyPreview: hasSpeech, copyChoice: hasSpeech && !c.product && c.semantic !== true, copyVoice: hasSpeech,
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

/**
 * ⭐O614（1222 真机走查补齐）：顶部 › 箭头/前进入驻守卫——目标步未到达（reached 未含下一步）时禁止前进。
 * 与圆点条 reached 禁用口径一致：可往回看已走过的步，但不能跳到还没走到的步
 * （防「选片屏不保存直接点顶部箭头绕过校验」）。reached 未传时保持旧行为（兼容未接入的向导）。
 */
export function canStepForward<S extends string>(navSeq: readonly S[], navIdx: number, reached?: readonly S[]): boolean {
  if (navIdx < 0 || navIdx >= navSeq.length - 1) return false
  const next = navSeq[navIdx + 1]
  if (next === undefined) return false
  if (reached !== undefined && !reached.includes(next)) return false
  return true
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
  /* ⭐O615（R1，1222）：智能改造时文案怎么处理已由方案里的 copy 决定（copyMode/copyDraft 自动回填），
   * 再问一次「保持原片/整篇重写」就是与「我的理解」重复（用户截图实测）。 */
  if (c.semantic === true) return false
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

/* ══════════════════════════════════════════════════════════════════════════
 * ⭐⭐⭐O617 + O615（R1，1222）：智能改造方案 → 向导 changes 的唯一映射
 *
 * 事故：智能改造确认后只 goNext()，从未把方案写回 changes ⇒ 契约仍是「保持原片」
 * （人物没换）＋方案与派发文本自相矛盾＋确认后仍弹 copyChoice。
 * 现在：方案确认 → applySemanticPlanToChanges() 自动回写 changes / copyMode / copyDraft
 * → deriveWizardContract 只读 changes ⇒ 派发契约行 / 编译器 / 参考图全链一致。
 *
 * 能力集合 = 手动模式全集（13 层）；中文层名/中文 copy.mode 在此归一；
 * 未知层进 rejected（⛔ 不静默忽略）。
 * ⛔ 与 services/mcp-tools/src/tools/semanticPlanTool.ts 同表（门禁逐项比对）。
 * ══════════════════════════════════════════════════════════════════════════ */

export const SEMANTIC_LAYERS = [
  'product', 'character', 'wardrobe', 'scene', 'copy', 'text', 'effect', 'audio', 'light', 'action', 'camera', 'accessory', 'props',
] as const
export type SemanticLayer = (typeof SEMANTIC_LAYERS)[number]

export const SEMANTIC_LAYER_LABELS: Record<SemanticLayer, string> = {
  product: '产品', character: '人物', wardrobe: '服装', scene: '场景', copy: '文案', text: '字幕/花字',
  effect: '动效转场', audio: '配乐/音效', light: '光线色调', action: '动作表演', camera: '镜头节奏',
  accessory: '配饰', props: '道具',
}

export const SEMANTIC_LAYER_ALIASES: Record<string, SemanticLayer> = {
  // 人物
  '人物': 'character', '角色': 'character', '主持人': 'character', '博主': 'character', '模特': 'character',
  '主角': 'character', '出镜人': 'character', '换人': 'character', '人物替换': 'character', '换人物': 'character',
  'character': 'character', 'person': 'character', 'people': 'character', 'subject': 'character',
  // 服装
  '服装': 'wardrobe', '衣服': 'wardrobe', '穿搭': 'wardrobe', '着装': 'wardrobe', '换装': 'wardrobe',
  '服饰': 'wardrobe', '衣装': 'wardrobe', '换服装': 'wardrobe', '服装替换': 'wardrobe',
  'wardrobe': 'wardrobe', 'outfit': 'wardrobe', 'clothing': 'wardrobe', 'clothes': 'wardrobe',
  // 场景
  '背景': 'scene', '场景': 'scene', '房间': 'scene', '环境': 'scene', '场地': 'scene', '布景': 'scene',
  '空间': 'scene', '换场景': 'scene', '背景替换': 'scene',
  'scene': 'scene', 'background': 'scene', 'location': 'scene', 'setting': 'scene',
  // 产品
  '产品': 'product', '商品': 'product', '货品': 'product', '产品外观': 'product', '换产品': 'product',
  'product': 'product', 'item': 'product',
  // 文案
  '文案': 'copy', '口播': 'copy', '台词': 'copy', '脚本': 'copy', '话术': 'copy', '口播文案': 'copy',
  '文案内容': 'copy', '改文案': 'copy', '重写文案': 'copy',
  'copy': 'copy', 'script': 'copy', 'dialogue': 'copy', 'voiceover': 'copy',
  // 字幕/文字
  '字幕': 'text', '花字': 'text', '文字': 'text', '画面文字': 'text', '字幕文字': 'text', '标题': 'text',
  '贴纸': 'text', '水印': 'text', 'logo': 'text', 'brand': 'text', 'watermark': 'text',
  'text': 'text', 'subtitle': 'text', 'subtitles': 'text', 'caption': 'text', 'captions': 'text', 'title': 'text',
  // 动效
  '动效': 'effect', '转场': 'effect', '特效': 'effect', '动画': 'effect', '动效转场': 'effect',
  'effect': 'effect', 'effects': 'effect', 'transition': 'effect', 'transitions': 'effect', 'animation': 'effect',
  // 声音/配乐
  '声音': 'audio', '配音': 'audio', '配乐': 'audio', '音乐': 'audio', '音效': 'audio', '音频': 'audio',
  '背景音乐': 'audio', '音轨': 'audio', '配乐音效': 'audio', '人声': 'audio', '音色': 'audio',
  'audio': 'audio', 'music': 'audio', 'bgm': 'audio', 'sound': 'audio', 'soundtrack': 'audio', 'voice': 'audio',
  // 光线
  '光线': 'light', '色调': 'light', '灯光': 'light', '光影': 'light', '氛围': 'light', '换光线': 'light',
  '光线色调': 'light', '色彩': 'light', '滤镜': 'light',
  'light': 'light', 'lighting': 'light', 'tone': 'light', 'colortone': 'light', 'filter': 'light',
  // 动作
  '动作': 'action', '表演': 'action', '表情': 'action', '姿态': 'action', '手势': 'action', '动作表演': 'action',
  'action': 'action', 'motion': 'action', 'performance': 'action', 'pose': 'action',
  // 镜头
  '镜头': 'camera', '运镜': 'camera', '机位': 'camera', '景别': 'camera', '构图': 'camera', '剪辑': 'camera',
  '节奏': 'camera', '镜头节奏': 'camera', '时长': 'camera', '剪辑节奏': 'camera',
  'camera': 'camera', 'shot': 'camera', 'framing': 'camera', 'editing': 'camera', 'pacing': 'camera', 'duration': 'camera',
  // 配饰
  '配饰': 'accessory', '饰品': 'accessory', '首饰': 'accessory', '佩戴物': 'accessory',
  'accessory': 'accessory', 'accessories': 'accessory',
  // 道具
  '道具': 'props', 'prop': 'props', 'props': 'props',
}

const normAliasKey = (raw: string): string => raw.trim().toLowerCase().replace(/[\s_\-/\u3000]+/g, '')
const ALIAS_EXACT = new Map<string, SemanticLayer>()
for (const [k, v] of Object.entries(SEMANTIC_LAYER_ALIASES)) {
  const nk = normAliasKey(k)
  if (nk !== '' && !ALIAS_EXACT.has(nk)) ALIAS_EXACT.set(nk, v)
}
const ALIAS_CJK = Object.entries(SEMANTIC_LAYER_ALIASES)
  .filter(([k]) => /[\u4e00-\u9fff]/.test(k))
  .map(([k, v]) => ({ k: normAliasKey(k), v }))
  .sort((a, b) => b.k.length - a.k.length)

/** 把任意层名归一为 canonical 层；无法识别返回 null（调用方显式记录 rejected）。 */
export function canonicalSemanticLayer(raw: unknown, allowSubstring = true): SemanticLayer | null {
  if (typeof raw !== 'string') return null
  const nk = normAliasKey(raw)
  if (nk === '') return null
  const direct = ALIAS_EXACT.get(nk)
  if (direct !== undefined) return direct
  if (allowSubstring) {
    for (const { k, v } of ALIAS_CJK) {
      if (nk.includes(k)) return v
    }
  }
  return null
}

export function classifySemanticCopyMode(raw: unknown): 'keep' | 'rewrite' | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') return null
  const t = raw.trim().toLowerCase()
  if (t === '') return null
  if (t === 'keep' || t === 'rewrite') return t
  const cleaned = t.replace(/不(重写|改写|修改|替换|润色|改)/g, '')
  if (cleaned.includes('rewrite') || cleaned.includes('重写') || cleaned.includes('改写')
    || cleaned.includes('润色') || cleaned.includes('替换') || cleaned.includes('修改') || cleaned.includes('改')) {
    return 'rewrite'
  }
  if (cleaned.includes('keep') || cleaned.includes('保留') || cleaned.includes('不变') || cleaned.includes('原样') || cleaned.includes('维持')) {
    return 'keep'
  }
  return null
}

export function semanticLayerLabel(layer: unknown): string {
  const c = canonicalSemanticLayer(layer)
  if (c !== null) return SEMANTIC_LAYER_LABELS[c]
  return typeof layer === 'string' && layer.trim() !== '' ? layer : '改造'
}

export interface SemanticPlanLite {
  summary: string
  keep: string[]
  replace: Array<{ layer: SemanticLayer; target: string; how: string; reason: string }>
  copy: { mode: 'keep' | 'rewrite'; draft?: string; note?: string }
  needs_assets: Array<{ id: string; question: string; options: string[] }>
  decisions: Record<SemanticLayer, 'keep' | 'replace'>
  rejected: Array<{ layer: string; reason: string }>
  answers?: Record<string, string>
}

/** 客户端归一化（旧快照兼容 + 显示/映射前统一口径；与 mcp normalizeSemanticPlan 同语义）。 */
export function normalizeSemanticPlanLite(raw: unknown): SemanticPlanLite {
  const o = (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) ? raw as Record<string, unknown> : {}
  const rejected: Array<{ layer: string; reason: string }> = []
  const replace: SemanticPlanLite['replace'] = []
  const seen = new Set<SemanticLayer>()
  for (const item of (Array.isArray(o.replace) ? o.replace as unknown[] : [])) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      rejected.push({ layer: '', reason: 'replace 条目不是对象' })
      continue
    }
    const r = item as Record<string, unknown>
    const rawLayer = typeof r.layer === 'string' ? r.layer.trim() : ''
    if (rawLayer === '') { rejected.push({ layer: '', reason: 'replace 条目缺少 layer' }); continue }
    const canon = canonicalSemanticLayer(rawLayer)
    if (canon === null) { rejected.push({ layer: rawLayer.slice(0, 40), reason: '不是支持的改造层' }); continue }
    if (seen.has(canon)) { rejected.push({ layer: rawLayer.slice(0, 40), reason: '同一改造层重复出现（保留首条）' }); continue }
    seen.add(canon)
    replace.push({
      layer: canon,
      target: typeof r.target === 'string' ? r.target.slice(0, 200) : '',
      how: typeof r.how === 'string' ? r.how.slice(0, 300) : '',
      reason: typeof r.reason === 'string' ? r.reason.slice(0, 160) : '',
    })
    if (replace.length >= SEMANTIC_LAYERS.length) break
  }
  const copyRaw = (o.copy !== null && typeof o.copy === 'object' && !Array.isArray(o.copy)) ? o.copy as Record<string, unknown> : {}
  const rawMode = copyRaw.mode
  const copyLayerReplace = seen.has('copy')
  const copyMode: 'keep' | 'rewrite' = copyLayerReplace ? 'rewrite' : (classifySemanticCopyMode(rawMode) ?? 'keep')
  const rawModeText = typeof rawMode === 'string' ? rawMode.trim() : ''
  const copyNote = rawModeText !== '' && rawModeText.toLowerCase() !== 'keep' && rawModeText.toLowerCase() !== 'rewrite'
    ? rawModeText.slice(0, 160)
    : ''
  const replacedSet = new Set<string>([...seen, ...(copyMode === 'rewrite' ? ['copy'] : [])])
  const keep: string[] = []
  const keepSeen = new Set<string>()
  for (const x of (Array.isArray(o.keep) ? o.keep as unknown[] : [])) {
    if (typeof x !== 'string' || x.trim() === '') continue
    /* keep 是自由文本（如「原片节奏」）：只认精确层名，不做中文包含匹配 */
    const canon = canonicalSemanticLayer(x, false)
    if (canon !== null && replacedSet.has(canon)) continue
    const v = canon ?? x.trim()
    if (keepSeen.has(v)) continue
    keepSeen.add(v)
    keep.push(v)
    if (keep.length >= 13) break
  }
  const needs = (Array.isArray(o.needs_assets) ? o.needs_assets as unknown[] : [])
    .filter((n): n is Record<string, unknown> => n !== null && typeof n === 'object' && !Array.isArray(n))
    .slice(0, 3)
    .map((n, i) => ({
      id: typeof n.id === 'string' && n.id !== '' ? n.id.slice(0, 40) : `need_${String(i + 1)}`,
      question: typeof n.question === 'string' ? n.question.slice(0, 200) : '',
      options: Array.isArray(n.options)
        ? (n.options as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, 4)
        : ['提供素材', '先跳过'],
    }))
  const decisions = {} as Record<SemanticLayer, 'keep' | 'replace'>
  for (const l of SEMANTIC_LAYERS) decisions[l] = seen.has(l) ? 'replace' : 'keep'
  if (copyMode === 'rewrite') decisions.copy = 'replace'
  const answersRaw = (o.answers !== null && typeof o.answers === 'object' && !Array.isArray(o.answers))
    ? o.answers as Record<string, unknown> : null
  return {
    summary: typeof o.summary === 'string' ? o.summary.slice(0, 300) : '',
    keep,
    replace,
    copy: {
      mode: copyMode,
      ...(typeof copyRaw.draft === 'string' && copyRaw.draft.trim() !== '' ? { draft: copyRaw.draft.slice(0, 600) } : {}),
      ...(copyNote !== '' ? { note: copyNote } : {}),
    },
    needs_assets: needs,
    decisions,
    rejected,
    ...(answersRaw !== null
      ? { answers: Object.fromEntries(Object.entries(answersRaw).map(([k, v]) => [k, String(v).slice(0, 500)])) }
      : {}),
  }
}

const SEMANTIC_CHANGE_KEYS = ['product', 'character', 'scene', 'copy', 'accessory', 'props', 'light', 'audio', 'text', 'effect', 'action', 'camera'] as const

/** changes 上是否已有任何「语义映射出来的」改造层为 true（旧快照回填判据）。 */
export function hasMappedSemanticLayers(c: WizardChanges): boolean {
  return SEMANTIC_CHANGE_KEYS.some(k => c[k] === true)
}

/**
 * ⭐O617（R1）：智能改造方案 → 向导 changes 的唯一映射（纯函数，门禁可 import）。
 * · 未点名的层一律重置为 false（= 保持原片 keep）；
 * · character/wardrobe 精确映射到 4 种换人模式；
 * · copy 层/copy.mode=rewrite → changes.copy=true（copyMode/copyDraft 由 semanticPlanCopy 给出）；
 * · semantic 保持 true；幂等（同方案重复应用结果不变）。
 */
export function applySemanticPlanToChanges(plan: unknown, prev: WizardChanges): WizardChanges {
  const norm = normalizeSemanticPlanLite(plan)
  const next: WizardChanges = {
    ...prev,
    product: false, character: false, scene: false, copy: false,
    accessory: false, props: false, light: false, audio: false, text: false, effect: false, action: false, camera: false,
    semantic: true,
    characterMode: DEFAULT_CHARACTER_MODE,
  }
  const layers = new Set(norm.replace.map(r => r.layer))
  if (layers.has('product')) next.product = true
  if (layers.has('scene')) next.scene = true
  if (layers.has('text')) next.text = true
  if (layers.has('effect')) next.effect = true
  if (layers.has('audio')) next.audio = true
  if (layers.has('light')) next.light = true
  if (layers.has('action')) next.action = true
  if (layers.has('camera')) next.camera = true
  if (layers.has('accessory')) next.accessory = true
  if (layers.has('props')) next.props = true
  if (layers.has('copy') || norm.copy.mode === 'rewrite') next.copy = true

  const wantCharacter = layers.has('character')
  const wantWardrobe = layers.has('wardrobe')
  if (wantCharacter || wantWardrobe) {
    next.character = true
    if (!wantCharacter) {
      next.characterMode = 'wardrobe_only'
    } else {
      const entry = norm.replace.find(r => r.layer === 'character')
      const text = `${entry?.target ?? ''} ${entry?.how ?? ''} ${entry?.reason ?? ''}`
      let mode: CharacterMode = 'full_person'
      if (/只换(?:脸|五官)|仅换脸|face[_ -]?only/i.test(text)) mode = 'face_only'
      else if (/只换(?:服装|衣服|衣|穿搭)|仅换服装|wardrobe[_ -]?only/i.test(text)) mode = 'wardrobe_only'
      else if (/(?:换脸|换五官)[^。；;]{0,12}(?:换)?(?:服装|衣服|穿搭)|(?:服装|衣服|穿搭)[^。；;]{0,12}换脸|face[_ -]?wardrobe/i.test(text)) mode = 'face_wardrobe'
      else if (wantWardrobe) mode = 'full_person'
      next.characterMode = normalizeCharacterMode(mode)
    }
  }
  return next
}

/** 方案里的文案决定 → 向导 copyMode/copyDraft（确认后自动回填，不再弹 copyChoice）。 */
export function semanticPlanCopy(plan: unknown, prevDraft = ''): { copyMode: 'keep' | 'rewrite'; copyDraft: string } {
  const norm = normalizeSemanticPlanLite(plan)
  return {
    copyMode: norm.copy.mode,
    copyDraft: typeof norm.copy.draft === 'string' && norm.copy.draft.trim() !== '' ? norm.copy.draft : prevDraft,
  }
}

/** 方案里的产品名/服装描述预填（仅用于预填空输入框，不覆盖用户已有输入）。 */
export function semanticPlanPrefills(plan: unknown): { productName?: string; wardrobeDesc?: string } {
  const norm = normalizeSemanticPlanLite(plan)
  const out: { productName?: string; wardrobeDesc?: string } = {}
  const prod = norm.replace.find(r => r.layer === 'product')
  if (prod !== undefined && prod.target.trim() !== '') out.productName = prod.target.trim().slice(0, 80)
  const wd = norm.replace.find(r => r.layer === 'wardrobe')
  if (wd !== undefined) {
    const desc = [wd.target.trim(), wd.how.trim()].filter(s => s !== '').join('；')
    if (desc !== '') out.wardrobeDesc = desc.slice(0, 200)
  }
  return out
}

/** 按名匹配人物资产：唯一命中才返回（名字写进方案里且资产名在方案文本或反之）。 */
export function matchSemanticCharacterAsset<T extends { name?: string; ref?: string }>(
  plan: unknown,
  assets: readonly T[],
): T | null {
  const norm = normalizeSemanticPlanLite(plan)
  const entry = norm.replace.find(r => r.layer === 'character')
  if (entry === undefined) return null
  const target = entry.target.trim()
  const hay = `${target} ${entry.how} ${entry.reason}`
  if (hay.trim() === '') return null
  const hits = assets.filter((a) => {
    const n = typeof a.name === 'string' ? a.name.trim() : ''
    if (n.length < 2) return false
    return hay.includes(n) || (target.length >= 2 && n.includes(target))
  })
  if (hits.length !== 1) return null
  return hits[0] ?? null
}

/** 旧快照兼容：semantic=true 且已有方案但 changes 尚未映射（R1 前保存的草稿）→ 需要回填。 */
export function needsSemanticBackfill(changes: WizardChanges, copyMode: string, plan: unknown): boolean {
  if (changes.semantic !== true || plan === null || plan === undefined) return false
  const mapped = applySemanticPlanToChanges(plan, changes)
  const layerDiff = SEMANTIC_CHANGE_KEYS.some(k => (mapped[k] === true) !== (changes[k] === true))
  const modeDiff = normalizeCharacterMode(mapped.characterMode) !== normalizeCharacterMode(changes.characterMode)
  const copy = semanticPlanCopy(plan, '')
  const copyDiff = copy.copyMode === 'rewrite' && copyMode !== 'rewrite'
  return layerDiff || modeDiff || copyDiff
}

/* O729 / 1227 J3 真机根修：像素复刻派发块纯函数组装（消除 spread(string) 逐字换行 + 字幕 rewrite 与逐字照抄互搏）。 */
export function buildPixelDispatchBlocks(
  subLines: string[],
  layoutLines: string[],
  opts: { textMode: 'keep' | 'rewrite' | 'remove'; effectMode?: 'keep' | 'rewrite' | 'remove' },
): [string[], string[]] {
  const textMode = opts.textMode
  const subConflict = (l: string): boolean => {
    const t = l.trim()
    if (t.startsWith('- ⭐⭐⭐字幕（像素复刻专用 · 直出复刻硬令）')) return true
    if (t.startsWith('卡片小字、水印——必须与参考视频逐字一致')) return true
    if (t.startsWith('不得增删改写；prompt 里')) return true
    if (t.startsWith('· ⭐⭐字幕兜底烧录（仅当')) return true
    const subFallbackA = [/^- 先核对：逐段抽帧看字幕带/, /^- 文本源：拆解产物字幕表/, /^⛔ 每行先 strip/]
    const subFallbackB = [/^- 时间轴：用该段成片 ASR/, /^- 样式：\*\*必须先从原片帧采样/, /^- ⛔ 原片无硬字幕或用户字幕设置/]
    if ([...subFallbackA, ...subFallbackB].some(re => re.test(t))) return true
    if (t.includes('② 字幕带逐段核对（原片有→成片有且逐字')) return true
    return false
  }
  let subBlock: string[]
  if (textMode === 'keep') {
    subBlock = [...subLines]
  } else if (textMode === 'rewrite') {
    subBlock = [
      '- ⭐⭐字幕（像素复刻 · 本次字幕改写模式 textMode=rewrite）：字幕文字按「字幕/花字」指定的新内容改写（调 heightlab_video_text_to_video 时传 text_change="rewrite:新文字" 或 text_override={mode:"rewrite",desc:"新字幕文案文字本身"}，只传文字本身不写样式），编译器会把新文字写进原字幕时间轴并撤掉原片旧字；⛔ 严禁再把原片旧字幕文字当必现字幕塞进 prompt，非字幕类版式位置保持原片。',
      ...subLines.filter(l => !subConflict(l)),
    ]
  } else {
    subBlock = [
      '- ⭐⭐字幕（像素复刻 · 本次去字幕模式 textMode=remove）：成片不保留原片硬字幕/花字（调 heightlab_video_text_to_video 传 text_change="remove"，由编译器去字幕），⛔ 不要手写 ffmpeg 涂抹或擦除；非字幕的物理印刷标识保持原样。',
      ...subLines.filter(l => !subConflict(l)),
    ]
  }
  const layoutFiltered = layoutLines.filter((l) => {
    const t = l.trim()
    if (t.includes('ffmpeg -i <成片> -vf "scale=')) return false
    if (t === '```') return false
    if (t.startsWith('（宽高取拆解结果里的 width/height；')) return false
    if (t.includes('自检：交付前') && t.includes('ffprobe') && t.includes('必须等于原片')) return false
    if (textMode !== 'keep' && t.startsWith('- 上面这些**每一个元素都必须在成片对应时间窗里出现')) return false
    if (t.startsWith('调 heightlab_video_generate 时**必须同时传四个参数**')) return false
    return true
  })
  const entryLine = '  · ⭐生成入口统一走 heightlab_video_text_to_video（工具内置编译六段 Ref2VA 提示词并自动传原片参考，⛔ 不要手写散文 prompt 传给生成工具；分辨率与原速对齐由工具参数和 heightlab_video_assemble 的 natural-window-trim 处理，⛔ 禁止手写 ffmpeg 改尺寸或拼接）'
  const layoutBlock = [...layoutFiltered.slice(0, 1), entryLine, ...layoutFiltered.slice(1)]
  return [subBlock, layoutBlock]
}


/** 2027-01-02：去掉重复的第三个「文案不动」按钮后，旧快照仍归一到 keep 高亮（类型枚举不变保交接）。 */
export function canonicalCopyMode(mode: CopyChoice): 'keep' | 'rewrite' | 'full' {
  if (mode === 'rewrite' || mode === 'full') return mode
  return 'keep'
}

/**
 * 文案预览自动起草的刷新判据（纯函数）：
 * · 空框 → 必须起草；
 * · 用户手改过 → 绝不自动覆盖（O279 手改优先）；
 * · 换了不同底稿来源且未手改 → 重新起草（修「退回改选项草稿不刷新」）；
 * · 同一来源非空回看 → 不重发（O175m/O705 回看预览绝不自动发消息）。
 * 仅在一次性 autoCopyArmedRef（真前进 goNext('copyPreview') 授权）下由调用方触发，回看 goLook 不置该授权。
 */
export function shouldRefreshDraftOnModeSwitch(input: {
  draftEmpty: boolean
  userEdited: boolean
  lastDraftedMode: CopyChoice | null
  currentMode: CopyChoice
  /** true = 用户在文案选择屏显式点击选项（换来源时即使旧框有手改也按新选择取底稿）；false/省略 = 被动 effect（绝不覆盖手改）。 */
  explicitChoice?: boolean
}): boolean {
  if (input.draftEmpty) return true
  if (!input.explicitChoice && input.userEdited) return false
  const prev = input.lastDraftedMode === null ? null : canonicalCopyMode(input.lastDraftedMode)
  const cur = canonicalCopyMode(input.currentMode)
  return prev !== cur
}

/** 选声音屏「保留原片原声」禁用判据（纯函数，含 rewrite/full：修 full 按钮可点却选不中的假按钮 bug；无口播不误禁）。 */
export function voiceKeepOriginalDisabled(c: WizardChanges, copyEdited: boolean, copyChoice: CopyChoice, source?: SourceFacts): boolean {
  if (!sourceHasSpeech((source ?? DEFAULT_SOURCE_FACTS).audioKind)) return false
  return copyMustChange(c, copyEdited, source) || copyChoice === 'rewrite' || copyChoice === 'full'
}
