import { describe, expect, it } from 'vitest'
import * as wf from '../src/client/tabs/console/wizardFlow.ts'
import { buildSpecsPreflight, type SpecsPreflightFacts } from '../src/client/tabs/console/specsPreflight.ts'
import type { SpecsPreflightInput } from '../src/client/tabs/console/specsPreflight.ts'
import { buildWardrobeParamInstruction } from '../src/client/tabs/console/wizardFlow.ts'

const resolveCopyEditedFlag = (wf as unknown as Record<string, unknown>).resolveCopyEditedFlag as
  | ((userEdited: boolean, draft: string, initialDraft: string | null) => boolean)
  | undefined

function baseFacts(multiLook: boolean): SpecsPreflightFacts {
  return {
    taskDir: '/demo/task',
    manifest: {
      exists: true, signed: true, schema: 2, schemaOk: true, scenes: 4,
      evidenceOk: true, evidenceScenes: 4, evidenceElements: 10, evidenceProblems: 0,
      frames: 12, framesMeta: true, intervalSec: 1,
      subtitleTimeline: 4, dialogueTimeline: 4, effects: 1, duration: 12, ratio: '9:16',
      multiLook, looksExpected: multiLook ? 3 : 1,
    },
    mediaProfile: { exists: true, audioKind: 'speech', voiceOver: null, shots: 4 },
    asr: { dialogueExists: true, dialogueSigned: true, dialogueCount: 4, wordsExists: true, wordsSigned: true, wordCount: 30 },
    lookRefs: { exists: false, complete: false, looks: 0, missingFiles: 0 },
    product: { refsExists: false, images: 0 },
    source: { exists: true, trimExists: false },
  }
}

describe('下版安装包前端壳 4 处收口（契约对齐修复）', () => {
  it('F2a needLook 真实契约对齐：full_person 时 wardrobe=replace 也必须触发 look-refs 预检（旧死条件会误判 skip）', () => {
    const c = wf.deriveWizardContract({
      changes: { product: false, character: true, scene: false, copy: false, characterMode: 'full_person' },
      hasCharacterRef: true,
      hasSceneRef: false,
    })
    // 先钉死事实：真实契约下 full_person 的 wardrobe 就是 replace
    expect(c.character).toBe('replace')
    expect(c.wardrobe).toBe('replace')

    const r = buildSpecsPreflight(baseFacts(true), {
      contract: c, hasSpeech: true, changesProduct: false, hasVoiceRef: false,
      ratio: '9:16', resolution: '768P', explicitWardrobe: false,
    } as SpecsPreflightInput)
    const lr = r.items.find((i) => i.id === 'look-refs')!
    expect(lr.status).toBe('warn')
    expect(r.canStart).toBe(true) // warn 不锁按钮

    // 单造型（multiLook=false）→ skip
    const single = buildSpecsPreflight(baseFacts(false), {
      contract: c, hasSpeech: true, changesProduct: false, hasVoiceRef: false,
      ratio: '9:16', resolution: '768P', explicitWardrobe: false,
    } as SpecsPreflightInput)
    expect(single.items.find((i) => i.id === 'look-refs')!.status).toBe('skip')

    // 显式改服装（explicitWardrobe=true）→ 跳过造型图模式
    const explicit = buildSpecsPreflight(baseFacts(true), {
      contract: c, hasSpeech: true, changesProduct: false, hasVoiceRef: false,
      ratio: '9:16', resolution: '768P', explicitWardrobe: true,
    } as SpecsPreflightInput)
    expect(explicit.items.find((i) => i.id === 'look-refs')!.status).toBe('skip')
  })

  it('F3 resolveCopyEditedFlag：空框无初稿直接手写也判手改；有初稿时未改或改回原样不算手改', () => {
    expect(resolveCopyEditedFlag).toBeDefined()
    const fn = resolveCopyEditedFlag!
    // 空框（initialDraft=null）用户打字 → true
    expect(fn(true, '我亲手写的口播词', null)).toBe(true)
    // 有初稿，用户改了 → true
    expect(fn(true, '改过的新词', 'AI 初稿')).toBe(true)
    // 有初稿，用户点过输入框但改回原样 → false
    expect(fn(true, 'AI 初稿', 'AI 初稿')).toBe(false)
    // 未手改（AI 自动填入的草稿）→ false
    expect(fn(false, 'AI 自动草稿', 'AI 自动草稿')).toBe(false)
    // 清空内容 → false（保留逃生门）
    expect(fn(true, '   ', 'AI 初稿')).toBe(false)
  })

  it('F4 buildWardrobeParamInstruction 分支顺序：full_person 绝不输出「传 wardrobe_swap」正向指令', () => {
    const fp = buildWardrobeParamInstruction(true, 'full_person')
    expect(fp).toContain('不要传')
    expect(fp).toContain('wardrobe_swap')
    expect(fp).not.toContain('→ 传')
    expect(buildWardrobeParamInstruction(true, 'wardrobe_only')).toContain('传 `wardrobe_swap`')
    expect(buildWardrobeParamInstruction(false, 'full_person')).toContain('不换服装')
    expect(buildWardrobeParamInstruction(true, 'face_only')).toContain('不换服装')
  })
})

describe('2027-01-02 复刻向导文案底稿切换与声音禁用纯逻辑（一屏一题 + 选完自动前进安全交接）', () => {
  const canonical = (wf as unknown as Record<string, unknown>).canonicalCopyMode as
    | ((mode: string) => string)
    | undefined
  const shouldRefresh = (wf as unknown as Record<string, unknown>).shouldRefreshDraftOnModeSwitch as
    | ((input: { draftEmpty: boolean; userEdited: boolean; lastDraftedMode: string | null; currentMode: string; explicitChoice?: boolean }) => boolean)
    | undefined
  const voiceDisabled = (wf as unknown as Record<string, unknown>).voiceKeepOriginalDisabled as
    | ((c: Record<string, unknown>, copyEdited: boolean, copyChoice: string, source?: { audioKind: string; known: boolean }) => boolean)
    | undefined

  it('canonicalCopyMode：去掉重复按钮后旧快照 keep_product 仍归一到 keep 高亮，不破坏类型枚举', () => {
    expect(canonical).toBeDefined()
    expect(canonical!('keep')).toBe('keep')
    expect(canonical!('keep_product')).toBe('keep')
    expect(canonical!('rewrite')).toBe('rewrite')
    expect(canonical!('full')).toBe('full')
  })

  it('shouldRefreshDraftOnModeSwitch：换底稿来源才重起草；同来源回看绝不重发；手改稿绝不覆盖', () => {
    expect(shouldRefresh).toBeDefined()
    // 空框必起草
    expect(shouldRefresh!({ draftEmpty: true, userEdited: false, lastDraftedMode: 'keep', currentMode: 'keep' })).toBe(true)
    // 同来源非空回看 → 不重发（O175m/O705 防自动发消息回归）
    expect(shouldRefresh!({ draftEmpty: false, userEdited: false, lastDraftedMode: 'keep', currentMode: 'keep' })).toBe(false)
    // 用户退回上一步把 keep 改成 rewrite，草稿非空未手改 → 必须重新起草（修退回不刷新）
    expect(shouldRefresh!({ draftEmpty: false, userEdited: false, lastDraftedMode: 'keep', currentMode: 'rewrite' })).toBe(true)
    // 用户手改过框里的字 → 任何自动效果都不覆盖手改（O279）
    expect(shouldRefresh!({ draftEmpty: false, userEdited: true, lastDraftedMode: 'keep', currentMode: 'rewrite' })).toBe(false)
    // keep_product 与 keep 同归一来源，不算来源切换
    expect(shouldRefresh!({ draftEmpty: false, userEdited: false, lastDraftedMode: 'keep_product', currentMode: 'keep' })).toBe(false)
    // 用户在文案选择屏显式换来源：即使旧框有手改也按新来源取底稿；不传 explicitChoice（被动）仍保护手改
    expect(shouldRefresh!({ draftEmpty: false, userEdited: true, lastDraftedMode: 'keep', currentMode: 'rewrite', explicitChoice: true })).toBe(true)
  })

  it('voiceKeepOriginalDisabled：full 与 rewrite 都禁用保留原声（修 full 假按钮），手改禁用，纯 BGM 不误禁用', () => {
    expect(voiceDisabled).toBeDefined()
    const base = { product: false, character: false, scene: false, copy: false }
    const speech = { audioKind: 'speech', known: true }
    expect(voiceDisabled!(base, false, 'full', speech)).toBe(true)
    expect(voiceDisabled!(base, false, 'rewrite', speech)).toBe(true)
    expect(voiceDisabled!(base, false, 'keep', speech)).toBe(false)
    expect(voiceDisabled!(base, true, 'keep', speech)).toBe(true)
    expect(voiceDisabled!({ ...base, product: true }, false, 'keep', speech)).toBe(true)
    // 原片无口播（纯 BGM）→ 永不需要新配音，声音屏本就不出现
    expect(voiceDisabled!(base, false, 'rewrite', { audioKind: 'bgm_only', known: true })).toBe(false)
  })
})
