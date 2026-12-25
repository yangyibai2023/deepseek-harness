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

describe('A4/O673 specs 屏预检（buildSpecsPreflight：只拦用户输入缺失，生成期产物走生成端硬闸自愈）', () => {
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

  it('P2 清单缺失/无分镜 → manifest 阻塞；已拆解但旧 schema / 证据待补 → warn 不阻塞（生成期工具升级）', () => {
    const noM = baseFacts()
    noM.manifest.exists = false
    expect(buildSpecsPreflight(noM, baseInput()).canStart).toBe(false)
    expect(buildSpecsPreflight(noM, baseInput()).items.find((i) => i.id === 'manifest')!.hint).toContain('heightlab_scene_manifest')

    const f = baseFacts()
    f.manifest.schema = 1
    f.manifest.schemaOk = false
    const r1 = buildSpecsPreflight(f, baseInput())
    expect(r1.canStart).toBe(true)
    const m1 = r1.items.find((i) => i.id === 'manifest')!
    expect(m1.status).toBe('warn')
    expect(m1.summary).toContain('schema 1')

    const f2 = baseFacts()
    f2.manifest.evidenceOk = false
    f2.manifest.evidenceProblems = 3
    const r2 = buildSpecsPreflight(f2, baseInput())
    expect(r2.canStart).toBe(true)
    const m2 = r2.items.find((i) => i.id === 'manifest')!
    expect(m2.status).toBe('warn')
  })

  it('P3 换装多造型 + full_person 造型图未生成 → warn 不阻塞（生成期先调 look_refs）；非多造型 skip', () => {
    const f = baseFacts({ lookRefs: { exists: false, complete: false, looks: 0, missingFiles: 0 } })
    const r = buildSpecsPreflight(f, baseInput())
    const lr = r.items.find((i) => i.id === 'look-refs')!
    expect(lr.status).toBe('warn')
    expect(r.canStart).toBe(true)
    expect(r.blockers).toBe(0)
    const single = baseFacts()
    single.manifest.multiLook = false
    expect(buildSpecsPreflight(single, baseInput()).items.find((i) => i.id === 'look-refs')!.status).toBe('skip')
  })

  it('P4 换产品：已上传产品图但尚无白底图 → 放行（O673 死锁回归）；未上传任何产品图 → 阻塞并提示上传', () => {
    const readyInput = baseInput({ changesProduct: true, uploadedProductCount: 2, contract: baseContract({ product: 'replace' }) })
    const r1 = buildSpecsPreflight(baseFacts(), readyInput)
    const p1 = r1.items.find((i) => i.id === 'product')!
    expect(p1.status).toBe('ok')
    expect(p1.summary).toContain('已上传 2 张产品图')
    expect(r1.blockers).toBe(0)
    expect(r1.canStart).toBe(true)

    const r2 = buildSpecsPreflight(baseFacts(), baseInput({ changesProduct: true, uploadedProductCount: 0, contract: baseContract({ product: 'replace' }) }))
    const p2 = r2.items.find((i) => i.id === 'product')!
    expect(p2.status).toBe('bad')
    expect(p2.summary).toContain('尚未上传产品图片')
    expect(r2.canStart).toBe(false)

    // 已生成过白底图时也显示已就绪
    const f3 = baseFacts({ product: { refsExists: true, images: 3 } })
    expect(buildSpecsPreflight(f3, readyInput).items.find((i) => i.id === 'product')!.summary).toContain('白底图已就绪')
  })

  it('P5 有口播但无 ASR 时间轴 → warn 不阻塞；人物原声缺 audio → 仍阻塞（用户素材缺失）', () => {
    const f = baseFacts()
    f.asr.dialogueSigned = false
    f.asr.dialogueExists = false
    f.asr.dialogueCount = 0
    f.manifest.dialogueTimeline = 0
    const warnR = buildSpecsPreflight(f, baseInput())
    expect(warnR.items.find((i) => i.id === 'asr-voice')!.status).toBe('warn')
    expect(warnR.canStart).toBe(true)

    const noVoice = buildSpecsPreflight(baseFacts(), baseInput({ hasVoiceRef: false }))
    const av = noVoice.items.find((i) => i.id === 'asr-voice')!
    expect(av.status).toBe('bad')
    expect(noVoice.canStart).toBe(false)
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

  it('P8 真实刚进 specs 屏综合态（换产品已传图 + 多造型换人 + 无 ASR + 旧清单签名）→ 一键放行不锁死，且零假进行中话术', () => {
    const freshFacts = baseFacts({
      product: { refsExists: false, images: 0 },
      lookRefs: { exists: false, complete: false, looks: 0, missingFiles: 0 },
    })
    freshFacts.manifest.schema = 1
    freshFacts.manifest.schemaOk = false
    freshFacts.asr.dialogueSigned = false
    freshFacts.asr.dialogueCount = 0
    freshFacts.manifest.dialogueTimeline = 0
    const r = buildSpecsPreflight(freshFacts, baseInput({
      changesProduct: true,
      uploadedProductCount: 1,
      hasVoiceRef: true,
      contract: baseContract({ product: 'replace', character: 'replace', voice: 'character_voice' }),
    }))
    expect(r.canStart).toBe(true)
    expect(r.blockers).toBe(0)
    const allText = r.items.map((i) => i.summary + ' ' + i.details.join(' ')).join(' ')
    for (const fake of ['还在处理中', '正在自动补齐', '正在生成中', '正在确认']) {
      expect(allText).not.toContain(fake)
    }
  })
})
