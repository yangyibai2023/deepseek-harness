/**
 * ⭐A4（2026-12-22 用户确认效果图后落地）：specs 屏生成前预检纯逻辑。
 * ⭐1223 用户令「预检是内部的」：检查卡撤出用户界面，本模块只在后台静默运行。
 *
 * 数据来源：宿主 /hl/replication-preflight?session= → 任务目录真实产物 facts（只读、不扣费）。
 * 本模块纯函数（零 fs/网络）：输入 facts + 客户端契约/参数 → 输出检查项（通过/提示/阻塞/跳过）、
 * 阻塞数、是否可开始生成、每项依据与「缺哪个能力 + 工具 + 入参 + 产物」提示。
 * 口径：只有「bad（阻塞）」才禁止开始生成；预检未取到数据（fail-open）显示提示但不阻塞。
 */
import type { WizardContractView } from './wizardFlow.ts'

export interface SpecsPreflightFacts {
  taskDir: string
  manifest: {
    exists: boolean
    signed: boolean
    schema: number | null
    schemaOk: boolean
    scenes: number
    evidenceOk: boolean
    evidenceScenes: number
    evidenceElements: number
    evidenceProblems: number
    frames: number
    framesMeta: boolean
    intervalSec: number | null
    subtitleTimeline: number
    dialogueTimeline: number
    effects: number
    duration: number | null
    ratio: string
    multiLook: boolean
    looksExpected: number
  }
  mediaProfile: { exists: boolean; audioKind: string; voiceOver: boolean | null; shots: number }
  asr: { dialogueExists: boolean; dialogueSigned: boolean; dialogueCount: number; wordsExists: boolean; wordsSigned: boolean; wordCount: number }
  lookRefs: { exists: boolean; complete: boolean; looks: number; missingFiles: number }
  product: { refsExists: boolean; images: number }
  source: { exists: boolean; trimExists: boolean }
}

export interface SpecsPreflightInput {
  contract: WizardContractView
  hasSpeech: boolean
  changesProduct: boolean
  hasVoiceRef: boolean
  ratio: string
  resolution: string
  loading?: boolean
  fetchError?: string
}

export type SpecsCheckStatus = 'ok' | 'warn' | 'bad' | 'skip'

export interface SpecsCheckItem {
  id: string
  title: string
  status: SpecsCheckStatus
  summary: string
  details: string[]
  /** 阻塞/告警项附「缺哪个能力 + 工具 + 入参 + 产物」 */
  hint?: string
}

export interface SpecsPreflightResult {
  items: SpecsCheckItem[]
  blockers: number
  canStart: boolean
  passCount: number
  warnCount: number
  skipCount: number
}

const HINT_SCENE_MANIFEST = '【能力提示】缺能力：scene-manifest（工具 heightlab_scene_manifest；入参 task_dir, scenes；产物 scene_manifest.json 签名+证据链）。请补齐分镜清单后重试。'
const HINT_LOOK_REFS = '【能力提示】缺能力：look-refs（工具 heightlab_look_refs；入参 task_dir, character_refs；产物 look_refs.json + 每套造型定妆参考图）。换装多造型换人必须先补齐造型参考图。'
const HINT_PRODUCT = '【能力提示】缺能力：product-normalize（工具 heightlab_product_normalize；入参 task_dir, product_imgs；产物 product/product_refs.json + 白底图）。'
const HINT_SRT = '【能力提示】缺能力：srt（工具 video_srt_extract；入参 video_path；产物 asr_dialogue.json 签名时间轴）。'
const HINT_VOICE = '【能力提示】缺能力：voice-asset（入参 已选声音资产 audioUrl；产物 克隆音色参考）。请重选带原声的人物资产或改选声音档。'

const H3_RATIOS = ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'] as const
const H3_WIRE_RESOLUTIONS = ['480P', '768P', '1080P', '2K'] as const
const MORE_LAYERS: Array<[keyof WizardContractView, string]> = [
  ['accessory', '配饰'], ['props', '道具'], ['light', '光线'], ['audio', '声音'],
  ['text', '文字'], ['effect', '动效'], ['action', '动作'], ['camera', '镜头'],
]

const VOICE_LABEL: Record<string, string> = { keep_original: '保留原声', character_voice: '人物原声', tts: 'AI 配音' }
const COPY_LABEL: Record<string, string> = { none: '无口播', keep: '保持原片', rewrite: '重写' }

function contractSummary(c: WizardContractView): { summary: string; details: string[] } {
  const parts: string[] = []
  if (c.product === 'replace') parts.push('换产品')
  if (c.character === 'replace') parts.push('换人 ' + String(c.characterMode))
  if (c.scene === 'replace') parts.push('换场景')
  if (c.wardrobe === 'replace' && c.characterMode !== 'full_person') parts.push('换服装')
  for (const [key, label] of MORE_LAYERS) {
    if ((c as unknown as Record<string, unknown>)[key] === 'replace') parts.push('换' + label)
  }
  const summary = (parts.length > 0 ? parts.join(' + ') : '纯复刻（不换层）')
    + ' · 声音=' + (VOICE_LABEL[String(c.voice)] ?? String(c.voice))
    + ' · 文案=' + (COPY_LABEL[String(c.copy)] ?? String(c.copy))
  const details = [
    'layers.character=' + String(c.character) + ' · wardrobe=' + String(c.wardrobe) + ' · product=' + String(c.product)
      + ' · scene=' + String(c.scene) + ' · copy=' + String(c.copy) + ' · voice=' + String(c.voice),
    'characterMode=' + String(c.characterMode) + ' · fullPersonReplace=' + String(c.fullPersonReplace),
  ]
  return { summary, details }
}

export function buildSpecsPreflight(facts: SpecsPreflightFacts | null, input: SpecsPreflightInput): SpecsPreflightResult {
  const items: SpecsCheckItem[] = []
  const c = input.contract
  const needLook = c.character === 'replace' && c.characterMode === 'full_person' && facts !== null && facts.manifest.multiLook

  if (facts === null) {
    items.push({
      id: 'preflight-fetch',
      title: '预检数据读取',
      status: input.loading === true ? 'skip' : 'warn',
      summary: input.loading === true
        ? '正在读取任务目录产物…'
        : (input.fetchError !== undefined && input.fetchError !== '' ? input.fetchError : '尚未取到任务目录产物（属暂态，稍候自动重试；不阻塞开始生成）'),
      details: ['预检不扣费；读取失败时保持可开始生成，不阻塞向导。'],
    })
  } else {
    /* ① 分镜清单 scene_manifest（schema 2 + 证据链） */
    const m = facts.manifest
    {
      const details: string[] = []
      let status: SpecsCheckStatus = 'ok'
      let summary = ''
      let hint: string | undefined
      if (!m.exists) {
        status = 'bad'; summary = 'scene_manifest.json 不存在'; hint = HINT_SCENE_MANIFEST
      } else if (!m.signed) {
        status = 'bad'; summary = '缺少机器签名（非工具落盘）'; hint = HINT_SCENE_MANIFEST
      } else if (!m.schemaOk) {
        status = 'bad'; summary = 'schema ' + String(m.schema) + ' 过旧（需 schema 2 证据链）'; hint = HINT_SCENE_MANIFEST
      } else if (!m.evidenceOk) {
        status = 'bad'; summary = '证据链不完整（问题 ' + String(m.evidenceProblems) + ' 处）'; hint = HINT_SCENE_MANIFEST
      } else {
        summary = String(m.scenes) + ' 镜 · ' + String(m.frames) + ' 帧 · 证据 ' + String(m.evidenceScenes) + ' 镜/' + String(m.evidenceElements) + ' 元素 sha256 已回填'
        if (m.frames === 0) { status = 'warn'; summary += ' · 抽帧目录为空（生成前建议保留抽帧证据）' }
      }
      details.push('subtitle_timeline ' + String(m.subtitleTimeline) + ' 条 · dialogue_timeline ' + String(m.dialogueTimeline) + ' 条 · effects ' + String(m.effects) + ' 条')
      details.push('schema ' + String(m.schema) + ' · 抽帧间隔 ' + (m.intervalSec !== null ? String(m.intervalSec) + 's' : '未知') + ' · 多造型=' + (m.multiLook ? '是（' + String(m.looksExpected) + ' 套）' : '否'))
      if (m.evidenceProblems > 0) details.push('证据问题：' + String(m.evidenceProblems) + ' 处（镜/元素/events 的 frame/span/sha256 不完整）')
      items.push({ id: 'manifest', title: '分镜清单 scene_manifest.json（schema 2 · 证据链）', status, summary, details, ...(hint !== undefined ? { hint } : {}) })
    }

    /* ② 改造契约（客户端推导，与生成端同源） */
    {
      const cs = contractSummary(c)
      items.push({ id: 'contract', title: '改造契约（向导选择 + 原片事实推导）', status: 'ok', summary: cs.summary, details: cs.details })
    }

    /* ③ 造型参考图 look_refs（换装多造型 + 换整个人才需要） */
    if (needLook) {
      const lr = facts.lookRefs
      const ok = lr.exists && lr.complete && lr.missingFiles === 0 && lr.looks >= m.looksExpected
      items.push({
        id: 'look-refs',
        title: '造型参考图 look_refs.json（look-refs）',
        status: ok ? 'ok' : 'bad',
        summary: ok
          ? String(lr.looks) + ' 张造型图 · 已 complete（需 ' + String(m.looksExpected) + ' 套）'
          : '缺失/未完成：look_refs.json ' + (!lr.exists ? '不存在' : !lr.complete ? '未完成' : lr.missingFiles > 0 ? '缺 ' + String(lr.missingFiles) + ' 张文件' : '造型数不足 ' + String(lr.looks) + '/' + String(m.looksExpected)),
        details: [
          '换装多造型片 + 换人物（full_person）必须先生成每套造型的定妆参考图（目标人物脸 + 原片该套造型）',
          '已有：look_refs.json=' + String(lr.exists) + ' · complete=' + String(lr.complete) + ' · looks=' + String(lr.looks) + ' · 缺文件=' + String(lr.missingFiles),
        ],
        ...(ok ? {} : { hint: HINT_LOOK_REFS }),
      })
    } else {
      items.push({
        id: 'look-refs',
        title: '造型参考图 look_refs.json（look-refs）',
        status: 'skip',
        summary: '非「换装多造型 + 换整个人」→ 不需要造型参考图',
        details: ['仅当换人物 full_person 且原片为多造型换装片时需要 look-refs。'],
      })
    }

    /* ④ 产品清点 / 产品白底图 */
    if (input.changesProduct || c.product === 'replace') {
      const p = facts.product
      items.push({
        id: 'product',
        title: '产品清点 / 白底归一化（product-normalize）',
        status: p.refsExists ? 'ok' : 'bad',
        summary: p.refsExists ? 'product_refs.json 就位 · 白底图 ' + String(p.images) + ' 张' : '缺少 product/product_refs.json（换产品必须先归一化）',
        details: ['换产品任务必须先调 heightlab_product_normalize 产出白底图与 product_refs.json，生成闸门会核验。'],
        ...(p.refsExists ? {} : { hint: HINT_PRODUCT }),
      })
    } else {
      items.push({
        id: 'product',
        title: '产品清点 / 白底归一化（product-normalize）',
        status: 'skip',
        summary: '不换产品 → 自动锁定原片产品',
        details: ['未勾选换产品，无需 product-normalize；生成时按原片产品锁定。'],
      })
    }

    /* ⑤ 声音 / ASR 台词 + 人物原声参考 */
    {
      const a = facts.asr
      let status: SpecsCheckStatus = 'ok'
      let summary = ''
      let hint: string | undefined
      const details: string[] = []
      if (!input.hasSpeech) {
        status = 'skip'
        summary = '无口播 → 保留原片音轨'
        details.push('原片 audioKind=' + facts.mediaProfile.audioKind + '；无需 ASR 台词与口播文案。')
      } else if (a.dialogueSigned && a.dialogueCount > 0) {
        summary = 'ASR ' + String(a.dialogueCount) + ' 句（签名已验）· 词级时间戳 ' + (a.wordsSigned ? String(a.wordCount) + ' 词' : '未生成')
        details.push('asr_dialogue.json 签名通过 · 字幕/口播分离；' + (a.wordsSigned ? 'asr_words.json 签名通过，可做词锚定双锚' : '无词级时间戳时词锚定降级（不阻塞）'))
      } else if (m.dialogueTimeline > 0) {
        status = 'warn'
        summary = '无签名 ASR，使用清单 dialogue_timeline ' + String(m.dialogueTimeline) + ' 条兜底'
        details.push('建议补跑 video_srt_extract 生成带签名 asr_dialogue.json（更稳），但不阻塞当前生成。')
      } else {
        status = 'bad'
        summary = '有口播但没有任何台词时间轴（缺 asr_dialogue 与 dialogue_timeline）'
        details.push('先跑 video_srt_extract 落盘签名 ASR，或在分镜清单补 dialogue_timeline。')
        hint = HINT_SRT
      }
      if (c.voice === 'character_voice' && !input.hasVoiceRef) {
        status = 'bad'
        summary = (summary !== '' ? summary + ' · ' : '') + '契约要求人物原声但缺 audio 参考'
        details.push('voice=character_voice 但未检测到人物资产原声（audioUrl）；生成时会被硬闸拦截。')
        hint = HINT_VOICE
      }
      items.push({ id: 'asr-voice', title: '声音 / ASR 台词（字幕分离）', status, summary, details, ...(hint !== undefined ? { hint } : {}) })
    }

    /* ⑥ 提示词预算（提交时由编译器校验，不预估假数值） */
    items.push({
      id: 'prompt-budget',
      title: '提示词预算（提交时编译校验）',
      status: 'skip',
      summary: '≤7000 字确定性收敛 · overlay 原文不截断',
      details: [
        '提交时由编译器编译并 5 级确定性收敛（风格/属性 → Performance → 模板长句 → 重复合并）；字幕与花字原文永不截断。',
        '本检查卡不预估字数（避免假数值）；dry_run / 生成时给出真实字数与问题。',
      ],
    })

    /* ⑦ H3 端口校验（A1 端口表：ratio 六档 / wire 四档 / 图≤9 视频≤3 音频≤3 加权≤12） */
    {
      const lookImgs = needLook ? facts.lookRefs.looks : 0
      const anchor = needLook ? 1 : 0
      const productImgs = c.product === 'replace' ? facts.product.images : 0
      const charRef = c.character === 'replace' && !needLook ? 1 : 0
      const imgs = lookImgs + anchor + productImgs + charRef
      const videos = 1
      const audios = c.voice === 'character_voice' ? 1 : 0
      const total = imgs + videos + audios
      const badParts: string[] = []
      if (!(H3_RATIOS as readonly string[]).includes(input.ratio)) badParts.push('画幅 ' + input.ratio + ' 不在 H3 六档')
      if (!(H3_WIRE_RESOLUTIONS as readonly string[]).includes(input.resolution)) badParts.push('清晰度 ' + input.resolution + ' 不是 H3 四档')
      if (imgs > 9) badParts.push('参考图 ' + String(imgs) + ' 超过上限 9')
      if (total > 12) badParts.push('加权媒体总数 ' + String(total) + ' 超过上限 12')
      const durationOk = true
      items.push({
        id: 'h3-ports',
        title: 'H3 端口校验（端口表校准）',
        status: badParts.length > 0 ? 'bad' : 'ok',
        summary: badParts.length > 0
          ? badParts.join('；')
          : '图 ' + String(imgs) + '/9 · 视频 ' + String(videos) + '/3 · 音频 ' + String(audios) + '/3 · 加权 ' + String(total) + '/12 · ' + input.resolution + ' ' + input.ratio,
        details: [
          '模型端口：resolution 768P/2K；wire 四档 480P/768P/1080P/2K；aspectRatio 六档；duration 整数 4–15 秒（生成时按段取整）',
          '参考图数量按已生成产物估算（造型图/人脸锚点/产品白底图）；提交时生成工具会按端口表再校验一次' + (durationOk ? '' : ''),
        ],
        ...(badParts.length > 0 ? { hint: '【能力提示】H3 端口校验失败：调整画面比例/清晰度或减少参考素材后稍候重试。' } : {}),
      })
    }
  }

  const blockers = items.filter((i) => i.status === 'bad').length
  const passCount = items.filter((i) => i.status === 'ok').length
  const warnCount = items.filter((i) => i.status === 'warn').length
  const skipCount = items.filter((i) => i.status === 'skip').length
  return { items, blockers, canStart: blockers === 0, passCount, warnCount, skipCount }
}
