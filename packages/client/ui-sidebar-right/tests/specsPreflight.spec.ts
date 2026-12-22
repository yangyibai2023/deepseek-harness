import { describe, expect, it } from 'vitest'
import { buildSpecsPreflight, type SpecsPreflightFacts } from '../src/client/tabs/console/specsPreflight.ts'
import type { WizardContractView } from '../src/client/tabs/console/wizardFlow.ts'

const baseFacts = (over: Partial<SpecsPreflightFacts> = {}): SpecsPreflightFacts => ({
  taskDir: '/tmp/task',
  manifest: {
    exists: true, signed: true, schema: 2, schemaOk: true, scenes: 5,
    evidenceOk: true, evidenceScenes: 5, evidenceElements: 21, evidenceProblems: 0,
    frames: 13, framesMeta: true, intervalSec: 1,
    subtitleTimeline: 5, dialogueTimeline: 5, effects: 2, duration: 13.042, ratio: '9:16',
    multiLook: true, looksExpected: 2,
  },
  mediaProfile: { exists: true, audioKind: 'mixed', voiceOver: false, shots: 5 },
  asr: { dialogueExists: true, dialogueSigned: true, dialogueCount: 5, wordsExists: true, wordsSigned: true, wordCount: 28 },
  lookRefs: { exists: true, complete: true, looks: 2, missingFiles: 0 },
  product: { refsExists: false, images: 0 },
  source: { exists: true, trimExists: false },
  ...over,
})

const baseContract = (over: Partial<WizardContractView> = {}): WizardContractView => ({
  hasSpeech: true, copy: 'keep', voice: 'character_voice', copyPreview: true, copyChoice: false, copyVoice: true,
  product: 'keep', character: 'replace', scene: 'keep', wardrobe: 'keep',
  characterMode: 'full_person', faceSwapOnly: false, wardrobeReplace: false, fullPersonReplace: true,
  accessory: 'keep', props: 'keep', light: 'keep', audio: 'keep', text: 'keep', effect: 'keep', action: 'keep', camera: 'keep',
  ...over,
})

const baseInput = (over: Partial<Parameters<typeof buildSpecsPreflight>[1]> = {}) => ({
  contract: baseContract(), hasSpeech: true, changesProduct: false, hasVoiceRef: true,
  ratio: '9:16', resolution: '768P',
  ...over,
})

describe('A4 specs 屏预检检查卡（buildSpecsPreflight）', () => {
  it('P1 全部就绪 → blockers=0、canStart=true；7 项状态符合预期', () => {
    const r = buildSpecsPreflight(baseFacts(), baseInput())
    expect(r.blockers).toBe(0)
    expect(r.canStart).toBe(true)
    const item = (id: string) => r.items.find((i) => i.id === id)!
    expect(item('manifest').status).toBe('ok')
    expect(item('manifest').summary).toContain('5 镜')
    expect(item('manifest').summary).toContain('13 帧')
    expect(item('contract').status).toBe('ok')
    expect(item('contract').summary).toContain('full_person')
    expect(item('look-refs').status).toBe('ok')
    expect(item('look-refs').summary).toContain('2 张造型图')
    expect(item('product').status).toBe('skip')
    expect(item('asr-voice').status).toBe('ok')
    expect(item('asr-voice').summary).toContain('28 词')
    expect(item('prompt-budget').status).toBe('skip')
    expect(item('h3-ports').status).toBe('ok')
    expect(item('h3-ports').summary).toContain('加权 5/12')
  })

  it('P2 旧 schema / 缺证据 → manifest 阻塞 + 能力提示 scene-manifest', () => {
    const f = baseFacts()
    f.manifest.schema = 1
    f.manifest.schemaOk = false
    const r1 = buildSpecsPreflight(f, baseInput())
    expect(r1.canStart).toBe(false)
    const m1 = r1.items.find((i) => i.id === 'manifest')!
    expect(m1.status).toBe('bad')
    expect(m1.summary).toContain('schema 1')
    expect(m1.hint).toContain('heightlab_scene_manifest')
    const f2 = baseFacts()
    f2.manifest.evidenceOk = false
    f2.manifest.evidenceProblems = 3
    const m2 = buildSpecsPreflight(f2, baseInput()).items.find((i) => i.id === 'manifest')!
    expect(m2.status).toBe('bad')
    expect(m2.summary).toContain('证据链不完整')
  })

  it('P3 换装多造型 + full_person 缺 look_refs → 阻塞并提示 look-refs；非多造型则跳过该项', () => {
    const f = baseFacts({ lookRefs: { exists: false, complete: false, looks: 0, missingFiles: 0 } })
    const r = buildSpecsPreflight(f, baseInput())
    const lr = r.items.find((i) => i.id === 'look-refs')!
    expect(lr.status).toBe('bad')
    expect(lr.hint).toContain('heightlab_look_refs')
    expect(r.canStart).toBe(false)
    const single = baseFacts()
    single.manifest.multiLook = false
    const lr2 = buildSpecsPreflight(single, baseInput()).items.find((i) => i.id === 'look-refs')!
    expect(lr2.status).toBe('skip')
  })

  it('P4 换产品但缺 product_refs → 阻塞并提示 product-normalize', () => {
    const r = buildSpecsPreflight(baseFacts(), baseInput({ changesProduct: true, contract: baseContract({ product: 'replace' }) }))
    const p = r.items.find((i) => i.id === 'product')!
    expect(p.status).toBe('bad')
    expect(p.hint).toContain('heightlab_product_normalize')
    expect(r.blockers).toBe(1)
  })

  it('P5 有口播但无 ASR 且无 dialogue_timeline → 阻塞；有清单口播时间轴 → warn 不阻塞；要求人物原声缺 audio → 阻塞', () => {
    const f = baseFacts()
    f.asr.dialogueSigned = false
    f.asr.dialogueExists = false
    f.asr.dialogueCount = 0
    f.manifest.dialogueTimeline = 0
    const bad = buildSpecsPreflight(f, baseInput())
    expect(bad.items.find((i) => i.id === 'asr-voice')!.status).toBe('bad')
    expect(bad.canStart).toBe(false)
    f.manifest.dialogueTimeline = 3
    const warn = buildSpecsPreflight(f, baseInput())
    expect(warn.items.find((i) => i.id === 'asr-voice')!.status).toBe('warn')
    expect(warn.canStart).toBe(true)
    const noVoice = buildSpecsPreflight(baseFacts(), baseInput({ hasVoiceRef: false }))
    const av = noVoice.items.find((i) => i.id === 'asr-voice')!
    expect(av.status).toBe('bad')
    expect(av.summary).toContain('缺 audio 参考')
    expect(av.hint).toContain('voice-asset')
  })

  it('P6 无口播 → ASR 项跳过；facts=null（读取失败）→ 提示项不阻塞（fail-open）', () => {
    const r = buildSpecsPreflight(baseFacts(), baseInput({ hasSpeech: false, contract: baseContract({ hasSpeech: false, voice: 'keep_original', copy: 'none' }) }))
    expect(r.items.find((i) => i.id === 'asr-voice')!.status).toBe('skip')
    expect(r.canStart).toBe(true)
    const r2 = buildSpecsPreflight(null, baseInput({ fetchError: '预检请求失败' }))
    expect(r2.canStart).toBe(true)
    expect(r2.blockers).toBe(0)
    expect(r2.items[0]!.status).toBe('warn')
    const r3 = buildSpecsPreflight(null, baseInput({ loading: true }))
    expect(r3.items[0]!.status).toBe('skip')
    expect(r3.items[0]!.summary).toContain('正在读取')
  })

  it('P7 H3 端口校验：画幅/清晰度非法或参考图超 9/加权超 12 → 阻塞', () => {
    const r1 = buildSpecsPreflight(baseFacts(), baseInput({ ratio: '1:2', resolution: '4K' }))
    const h1 = r1.items.find((i) => i.id === 'h3-ports')!
    expect(h1.status).toBe('bad')
    expect(h1.summary).toContain('画幅')
    expect(h1.summary).toContain('清晰度')
    const f = baseFacts({ lookRefs: { exists: true, complete: true, looks: 9, missingFiles: 0 } })
    f.manifest.looksExpected = 9
    const h2 = buildSpecsPreflight(f, baseInput()).items.find((i) => i.id === 'h3-ports')!
    expect(h2.status).toBe('bad')
    expect(h2.summary).toContain('超过上限')
  })
})
