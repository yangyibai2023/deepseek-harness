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
