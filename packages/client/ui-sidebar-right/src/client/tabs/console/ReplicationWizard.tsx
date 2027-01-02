/**
 * HeightLab O172（2026-11-29）：爆款复刻·傻瓜式向导。
 *
 * 理念（用户口述沉淀，见 docs/70-PLANS/2026-11-29-O172爆款复刻向导式重做拆解.md）：
 * - 每页只填 1~2 个简单的东西，点「下一步」往前走；≤10 步；全中文。
 * - 方案 C「向导是脸，对话是引擎」：上传完成即向对话下发拆解任务（只拆不生成），
 *   最后一步下发执行任务（复用经典 generate() 的任务文本格式与 hl:send-template
 *   通道，模型侧零改动）；左侧对话保持可见=透明执行日志。
 * - 加载态对齐参考图①：整区只显示大百分比 + 细进度条 + 当前阶段说明；
 *   结果页对齐参考图②：原片 vs 成片对比 + 「换种剪辑手法」+「生成标题封面」。
 * - 可回滚：localStorage hl-replication-wizard='0' 回经典单页表单（ConsoleBody
 *   原实现零删改）；组件内部不落盘草稿（demo 阶段，切换会话即重置）。
 * - 进度：轮询 /hl/workflow-state 真实工作流；O175 v9 起进度数字只按真实
 *   信号前进（workflow_stage 台阶+引擎运行窄带爬升，done 前硬顶 90%），
 *   引擎空闲即冻结——绝不时间空跑到 92% 伪造进度。
 * - 兜底：引擎空闲（v8，[data-chat-running]）才亮「引擎已结束？」按钮；
 *   引擎始终未运行 45s 兜底亮「引擎可能未启动？」——绝不无限卡死。
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './console.module.css'
import { safeNote, looksTechnical, userFacingFailureMessage, WizardShell, QualityUpgradePanel, VoiceLanguagePicker, voiceLanguageLabel, VoiceRecorderPanel, VIDEO_MORE_RATIOS, isVideoRatio, nearestVideoRatio } from './wizardKit.tsx'
import {
  buildPixelDispatchBlocks,
  buildWizardOrder, nextNavigable,
  deriveWizardContract, resolveVoiceChoice, DEFAULT_SOURCE_FACTS,
  normalizeCharacterMode, resolveCopyEditedFlag, canonicalCopyMode, shouldRefreshDraftOnModeSwitch, voiceKeepOriginalDisabled, buildWardrobeParamInstruction,
  applySemanticPlanToChanges, normalizeSemanticPlanLite, semanticLayerLabel,
  semanticPlanCopy, semanticPlanPrefills, matchSemanticCharacterAsset, needsSemanticBackfill,
  type CharacterMode, type SourceFacts, type WizardChanges,
} from './wizardFlow.ts'
import { characterVoiceDirective, fetchCombinedVoices } from './voiceOptions.js'
import { wrapTemplateTodos } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { buildSpecsPreflight, type SpecsPreflightFacts } from './specsPreflight.ts'

/** ⭐O405/O409：剥离带方括号标记的「替换清单」备注块，防混入文案框并被当台词念出/烧字幕。
 * 只认 `[替换清单]` / `【替换清单】` 标记，避免误删台词里正常出现的这四个字。 */
/** ⭐O504：换脸类模式（face_only/face_wardrobe）已隐藏——恢复旧快照时归一到 full_person。 */
function mapVisibleCharacterMode(mode: CharacterMode): CharacterMode {
  return mode === 'face_only' || mode === 'face_wardrobe' ? 'full_person' : mode
}

/** ⭐O617/R1：语义映射结果（WizardChanges，可选字段）→ 向导完整 changes 状态（每个布尔都补齐）。 */
function toWizardChanges(w: WizardChanges): {
  product: boolean
  character: boolean
  scene: boolean
  copy: boolean
  characterMode: CharacterMode
  accessory: boolean
  props: boolean
  light: boolean
  audio: boolean
  text: boolean
  effect: boolean
  action: boolean
  camera: boolean
  semantic: boolean
} {
  return {
    product: w.product === true,
    character: w.character === true,
    scene: w.scene === true,
    copy: w.copy === true,
    characterMode: normalizeCharacterMode(w.characterMode),
    accessory: w.accessory === true,
    props: w.props === true,
    light: w.light === true,
    audio: w.audio === true,
    text: w.text === true,
    effect: w.effect === true,
    action: w.action === true,
    camera: w.camera === true,
    semantic: w.semantic === true,
  }
}

/** ⭐O617/R1：/hl/characters 响应 → 人物资产行（清单加载与智能改造按名匹配共用同一解析）。 */
function characterRowsFromApi(j: { items?: Array<Record<string, unknown>> }): CharacterAssetRow[] {
  const rows: CharacterAssetRow[] = []
  for (const it of j.items ?? []) {
    const frames = Array.isArray(it.frame_urls)
      ? (it.frame_urls as unknown[]).filter((u): u is string => typeof u === 'string' && /^https?:\/\//.test(u))
      : []
    const videoUrl = typeof it.video_url === 'string' && /^https?:\/\//.test(it.video_url) ? it.video_url : null
    if (frames.length === 0 && videoUrl === null) continue
    rows.push({
      ref: String(it.character_reference ?? ''),
      name: String(it.name ?? '') || '未命名人物',
      frameUrls: frames.slice(0, 6),
      audioUrl: typeof it.audio_url === 'string' && /^https?:\/\//.test(it.audio_url) ? it.audio_url : null,
      videoUrl,
    })
  }
  return rows
}

function stripCopyReplacementNotes(raw: string): string {
  const MARK = '(?:\\[替换清单\\]|【替换清单】)'
  return raw
    .replace(new RegExp(`\\r?\\n\\s*${MARK}\\s*[:：]?[\\s\\S]*$`), '')
    .split(/\r?\n/)
    .filter(line => !new RegExp(`^\\s*${MARK}`).test(line))
    .join('\n')
    .trim()
}

/* 与 ConsoleBody 同源的小工具（导出自 ConsoleBody，避免双份漂移）。 */
import { uploadAsset, registerAsset } from './ConsoleBody.tsx'

type Screen =
  | 'upload' | 'analyzing' | 'analyzeResult' | 'trim' | 'select'
  | 'product' | 'character' | 'scene' | 'semantic'
  | 'accessory' | 'props' | 'light' | 'audio' | 'text' | 'effect' | 'action' | 'camera'
  | 'copyChoice' | 'copyVoice'
  | 'copyPreview' | 'specs' | 'generating' | 'result' | 'cover' | 'analyzeFailed'

interface PickedFile {
  name: string
  size: number
  path?: string
  uploading: boolean
  localUrl?: string
}

interface VoiceAssetRow {
  id: string
  name: string
  path?: string
  audioUrl?: string
  isCharacterVoice?: boolean
}

/** ⭐O176e（1202 用户实测提问）：从「资产空间 → 形象与声音 → 人物」里选一个
 * 现成的人物资产来换人。
 *
 * 为什么需要它（用户原话的完整还原）：
 *   「我们在创建人物形象资产时，在 H3 里其实是有声音和人物的，对不对？但声音资产
 *    其实是单独的，这两者不一定绑定。比如说我要做东西，选用的人物既能用我的声音，
 *    又能用我的形象。因为 H3 是支持靠视频去做的，我的视频可能是一个 15 秒左右
 *    说话的我，用这个视频去创建人物，就可以实现这个效果。」
 *
 * 数据来源 `/hl/characters`（`character_meta`）：一段 2~15s 人物视频 →
 *   · `frame_urls`  关键帧（形象参考，走 `image_urls`）
 *   · `audio_url`   从该视频抽出的音轨（音色参考，走 `audio_urls`）
 *   · `video_url`   整段视频（动作/口型参考，走 `video_urls`）
 * 三者都是**公网 URL**，`heightlab_video_generate` 原生支持（`image_urls` ≤9 /
 * `video_urls` ≤3 / `audio_urls` ≤3），所以不需要先下载到本地。
 *
 * ⛔ 与 `voiceAsset`（`/hl/assets` 里 kind=声音 的克隆音色）是**两套**：
 *   前者是「这段视频里的嗓子」，后者是「单独克隆的音色」。可以同时存在——
 *   人物给形象、声音来自别处，正是用户强调的「这两者不一定绑定」。 */
interface CharacterAssetRow {
  ref: string
  name: string
  frameUrls: string[]
  audioUrl: string | null
  videoUrl: string | null
}

/** O175 v22：向导快照 schema 版本（结构变更时 +1，老快照会被忽略而非错位渲染）。
 * v1→v2：**只持久化「完整跑完且成功」的会话**（用户明示：填了一半退出不该恢复）。 */
const WIZ_SNAPSHOT_VERSION = 3

/** ⭐O567（1219）：复刻方式选择框是否显示。false = 固定「就要这条」(pixel)，storyboard 代码保留可回滚。 */
const REPLICATION_MODE_SELECTOR_VISIBLE = false


/** ⭐O571（1219 用户令）：智能改造方案（Agent 理解后写给用户确认的结构化结果）。 */
export interface SemanticPlan {
  summary?: string
  keep?: string[]
  replace?: Array<{ layer?: string; target?: string; how?: string; reason?: string }>
  copy?: { mode?: 'keep' | 'rewrite'; draft?: string }
  needs_assets?: Array<{ id?: string; question?: string; options?: string[] }>
  answers?: Record<string, string>
}

/** O175 v21：按会话持久化的向导快照（落盘到 workflow-state/<session>.draft.json）。
 * v29（1130 用户纠正）：每完成一步就写；`stepDone` 是「有真实产出」的判据。 */
interface WizardSnapshot {
  v: number
  screen: Screen
  /** O175m：「真实进度位置」（只有点下一步前进才变）。回看只改 screen。 */
  progressScreen?: Screen
  /** O175 v29：至少一步真实跑完（引擎产出过结果）——恢复闸用它。 */
  stepDone?: boolean
  /** O175 v22：成功完成时间（仅完成态快照有值；用于左栏标「已完成」）。 */
  completedAt?: string
  repMode: 'storyboard' | 'pixel'
  sourceMode: 'upload' | 'link'
  linkUrl: string
  changes: {
    product: boolean
    character: boolean
    scene: boolean
    copy: boolean
    characterMode?: CharacterMode
    semantic?: boolean
    accessory?: boolean
    props?: boolean
    light?: boolean
    audio?: boolean
    text?: boolean
    effect?: boolean
    action?: boolean
    camera?: boolean
  }
  productName: string
  productImgs: PickedFile[]
  characterImgs: PickedFile[]
  /** ⭐O501：换人物 4 模式 + 服装替换描述/参考图 */
  characterMode?: CharacterMode
  wardrobeDesc?: string
  wardrobeImgs?: PickedFile[]
  /** O176e：从资产空间选中的整装人物（形象+声音）。null/缺省 = 用户自己传图。 */
  characterAsset?: CharacterAssetRow | null
  /** ⭐O555：用户是否点开了「自定义上传」人物照片（与选资产互斥；仅控制上传区展开）。 */
  characterCustom?: boolean
  /** ⭐O557：更多可换元素的描述/参考图（默认折叠、默认不选）。 */
  extraDesc?: Record<string, string>
  extraImgs?: Record<string, PickedFile[]>
  audioTrack?: string
  textMode?: string
  effectMode?: string
  sceneImgs: PickedFile[]
  copyMode: 'keep' | 'rewrite' | 'keep_product' | 'full'
  voiceMode: 'keep' | 'ai' | 'asset'
  voiceAsset: VoiceAssetRow | null
  ratio: string
  ratioTouched?: boolean
  resolution: '480P' | '768P' | '1080P' | '2K'
  /* ⭐O570：配音语言（默认 zh 中文） */
  voiceLanguage?: string
  /* ⭐O571：智能改造描述 + 已确认的语义方案 */
  semanticDesc?: string
  semanticPlan?: SemanticPlan | null
  copyDraft: string
  deliverable: string | null
  sourceVideo: string | null
  posterSets: Array<{ title: string; cover: string; image?: string }>
  resultNote: string
  /** O175aq（1201 用户实测「这一步不是完成了吗？」）：
   *  失败提示**独立字段**，绝不与 `resultNote` 混用。
   *
   *  事故：`resultNote` 曾同时承载三种语义——拆解摘要 / 生成失败提示 / 成片完成提示。
   *  快照回灌后，上次「生成没完成」的文案还留在 `resultNote` 里，
   *  被「拆解完成」屏原样画出来 → 用户看到「拆解完成」标题下面写着
   *  「生成这一步没能完成」，语义直接矛盾。
   *
   *  现在：`resultNote` 只允许放**正向内容**（拆解摘要 / 成片说明）；
   *  失败文案一律走 `failureNote`，且只在失败屏可见。 */
  failureNote?: string
  /** O175ac：失败发生在哪个阶段——决定失败屏文案与兜底动作。 */
  failedStage?: 'analyze' | 'generate'
  /** O175af：失败发生时刻（ms），失败屏展示「这条有多旧」。 */
  failedAt?: number
  source: PickedFile | null
  visited: Screen[]
  pct: number
  progText: string
  generating: boolean
  savedAt: string
}

/** O175 v6：workflow-state 响应两种形态（裸内容 / workflow 包裹）兼容类型。 */
interface WfStateResponse {
  workflow?: { template?: string; stage?: string; status?: string; detail?: string; updated_at?: string } | null
  template?: string
  stage?: string
  status?: string
  detail?: string
  updated_at?: string
}

const ANALYZE_TEXTS = ['读取视频信息…', '按秒抽帧建立画面网格…', '提取脚本与口播文案…', '定位分镜切点…', '分析前 3 秒钩子结构…']
const GENERATE_TEXTS = ['生成第一段画面…', '生成中段画面…', '逐段拼接与时长对齐…', '烧录字幕…', '正在合成成片…']

/**
 * ⭐⭐⭐O480（1214 用户实测「右侧显示正在生成 68% / 第 1/4 段，实际什么都没在生成」）：
 * **阶段只给"进度上限区间"，不再直接给固定百分数**。
 *
 * ## 事故
 * 旧实现是一张「阶段 → 固定百分比」表（生成=68）：模型一调 `workflow_stage(stage=生成, status=start)`，
 * 右侧立刻显示 **68%**。而 1214 那次「生成 start」是在 14:36:29 报的，
 * 第一次真正提交生成是 14:39:32 —— **中间 3 分钟屏幕上写着 68% 却什么都没发生**，
 * 而且那 3 次提交全被闸门挡住，一个视频都没生成。
 *
 * ## 现在的判据
 * 阶段名只决定**区间下限**（这一刻确实进入该阶段了），区间上限留给真实信号：
 *   · 有任务清单（todo）→ 用清单完成度（既有逻辑，逐项同步）
 *   · 没有任何真实信号 → **只显示区间下限 + 明说"等待真实进度"**，
 *     ⛔ 不许凭空爬到区间上限（那正是 68% 的来源）
 *
 * ⛔ 不要再改成固定值。用户要的是"这个数字代表真实进展"，不是"看起来在跑"。
 */
const STAGE_FLOOR: Record<string, number> = { '拆解': 18, '方案确认': 38, '生成': 68, '质检': 88, '交付': 96 }

/** O175 v21：回退导航用的屏名（用户可见）。进行中的 analyzing/generating 不在其中
 * （它们是引擎实时态，回退进去只看得到旧的假进度）。 */
const SCREEN_LABELS: Partial<Record<Screen, string>> = {
  upload: '上传原片',
  analyzeResult: '拆解结果',
  trim: '选复刻片段',
  select: '选改造项',
  product: '换产品',
  character: '换人物',
  scene: '换场景',
  copyChoice: '怎么写文案',
  copyVoice: '谁来讲',
  copyPreview: '文案预览',
  specs: '画面与规格',
  result: '结果',
  cover: '标题封面',
  analyzeFailed: '拆解失败',
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/**
 * ⭐⭐O309 FIX-17（2026-12-06 用户报障「选了小杨总，声音不是我的」根因）：
 * **向导里选人物必须落盘到 `/hl/video-preference`**，否则下游工具读不到声音。
 *
 * 事故链（逐层实测，不是推理）：
 *   ① 用户在复刻向导选了小杨总，UI 显示「形象 + 声音」；
 *   ② 但本向导**只写 React state**，从未调过 `savePreference`（那是
 *      `VideoToolbar.tsx` 才有的能力）；
 *   ③ → `~/.heightlab-dev/video-pref.json` 根本不存在；
 *   ④ → `heightlab_video_generate` 里 `readLocalPrefCache()` 返回 null；
 *   ⑤ → `characterAudioUrl` 取不到 → `audio_urls` 没传；
 *   ⑥ → H3 拿不到克隆音色，直接用了原片原声；
 *   ⑦ 成片「换了脸、声音还是别人的」。
 *
 * 为什么必须前端落盘、不能只靠派发文本：工具只能在 `video-pref.json` 里找声音 URL，
 * 派发文本里就算写了 URL，`attach_pref_assets` 那条自动附加链也读不到偏好文件。
 *
 * ⚠️ 只写与「人物/声音」相关的键，**不覆盖**用户在 VideoToolbar 里设的
 * 时长/画质/画幅/字幕样式（那是另一套偏好，归 VideoToolbar 管）。
 */
async function persistCharacterPreference(asset: CharacterAssetRow | null): Promise<boolean> {
  try {
    /* 只传 characterReference 就够：宿主 PUT 分支里的 `enrichAssets()` 会拿它去
     * 云端查回 video_url / audio_url / frame_urls 并写进缓存。
     * 传空字符串 = 主动清空（用户取消选中）。 */
    const res = await fetch('/hl/video-preference', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ characterReference: asset?.ref ?? '' }),
    })
    if (!res.ok) {
      console.warn('[hl/replication] 人物偏好落盘失败（下游可能拿不到声音参考）', res.status)
      return false
    }
    return true
  } catch (err) {
    console.warn('[hl/replication] 人物偏好落盘异常', err instanceof Error ? err.message : err)
    return false
  }
}

/* 虚线上传卡（参考图③）：独立组件而非内联函数——内部需要 input ref，
 * 若作为普通函数在主组件渲染流程里调用会打乱 hooks 顺序。 */
function DropZone(props: {
  label: string
  hint: string
  accept: string
  multiple: boolean
  onFiles: (files: FileList) => void
  /* O175 v2：卡片内底部扩展区（如「或粘贴链接」）；点击不触发选文件。 */
  footer?: ReactNode
}): ReactNode {
  const ref = useRef<HTMLInputElement | null>(null)
  return (
    <>
      <div className={css.wizDrop}>
        <button type="button" className={css.wizDropClick} onClick={() => ref.current?.click()}>
          <span className={css.wizDropIcon}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 16V4" /><path d="m6 10 6-6 6 6" /><path d="M4 20h16" />
            </svg>
          </span>
          <span className={css.wizDropText}>{props.label}</span>
          <span className={css.wizDropHint}>{props.hint}</span>
        </button>
        {props.footer}
      </div>
      <input
        ref={ref}
        type="file"
        accept={props.accept}
        multiple={props.multiple}
        style={{ display: 'none' }}
        onChange={(e) => { if (e.target.files !== null && e.target.files.length > 0) props.onFiles(e.target.files); e.target.value = '' }}
      />
    </>
  )
}

/** O175 v11：会话任务清单投影行（useProjection('todos')，与左侧任务条同源）。 */
interface WizardTodo {
  status?: string | undefined
  content?: string | undefined
  activeForm?: string | undefined
}

/**
 * ⭐O511（1216 用户实测「拆解完成时页面只有几个标签是不对的，其实拆解出了很多信息」）：
 * 拆解结果全量摘要——来自宿主 `/hl/scene-summary`（整理 taskDir/scene_manifest.json）。
 * 展示用，字段全部可空（manifest 缺/旧版就跳过那一行，⛔ 不编造）。
 */
interface SceneSummaryScene {
  id: number
  start: number | null
  end: number | null
  shot: string
  action: string
  camera: string
  causality: string
  emotion: string
  subtitle: string
  hasPerson: boolean | null
  faceVisible: boolean | null
  objects: string[]
}
interface SceneSummaryEffect {
  start: number | null
  end: number | null
  desc: string
}
interface SceneSummary {
  duration: number | null
  width: number | null
  height: number | null
  fps: number | null
  ratio: string
  takeType: string
  shotCount: number | null
  note: string
  hook: string
  style: string
  audio: string
  smallText: string
  subtitleFull: string
  subtitleStyle: string
  subtitlePosition: string
  effects: SceneSummaryEffect[]
  scenes: SceneSummaryScene[]
  profile: { audioKind: string; shots: Array<{ shotId: number | null; subtitleMode: string }> } | null
}

/**
 * ⭐O175az：**模板 Agent 向导的 props 契约**（所有模板向导必须同构）。
 *
 * 抽成导出类型的原因：`ConsoleBody` 的 `AGENT_WIZARDS` 表要求所有向导组件
 * 签名一致。若每个模板各自写一份内联类型，`exactOptionalPropertyTypes`
 * 会因 `todos?: T[]` vs `todos?: readonly T[]` 这类细微差异报不兼容
 * （实测踩过）。统一引用本类型即可。
 */
export type TemplateWizardProps = {
  sessionId: string
  /**
   * ⚠️ 仅**复刻自己**用：回滚到经典单页表单（写 `hl-replication-wizard='0'`）。
   * 其他模板**不要用**它——那会把用户的复刻偏好也一起改掉，
   * 而且右侧会变成复刻经典控制台（用户实测「点完成变成老版本视频复刻」）。
   */
  onExit: () => void
  /**
   * ⭐O175bw（1202）：**关闭整个创作控制台**——所有模板的「完成」都要走这个。
   * 走官方通道 `hl:close-console`，不碰任何 localStorage 开关。
   * 可选：老调用方不传时调用方可自行回落。
   */
  onClose?: (() => void) | undefined
  /** 真实任务清单——进度数字逐项对应（O175 v11）。 */
  todos?: readonly WizardTodo[] | undefined
  /** ⭐O539：本次是从首页模板卡进入的「全新开始」→ 不恢复该会话旧快照（点对话才恢复）。 */
  freshEntry?: boolean | undefined
}

export function ReplicationWizard(props: TemplateWizardProps): ReactNode {
  const { sessionId, onExit, onClose, todos, freshEntry } = props
  /* 轮询/定时器闭包内读最新清单（不在依赖里重建 interval）。 */
  const todosRef = useRef<readonly WizardTodo[] | undefined>(undefined)
  useEffect(() => { todosRef.current = todos }, [todos])

  const [screen, setScreen] = useState<Screen>('upload')
  /* ⭐O175m（1130 用户实测「我往后动了动，它会自动发消息」）：
   *
   * 引入「真实进度位置」与「当前查看位置」两个概念，彻底分开：
   *   · screen        = 用户**眼前看到**的屏（回看时会变）
   *   · progressScreen= 用户**实际推进到**的屏（只有点「下一步」前进才变）
   *
   * 目的：
   *   ①回看历史步骤**绝不触发任何发送**（用户明确要求：「可以点开看，也可以
   *     修改，但默认不会自动去改变」）；
   *   ②回看期间关掉 App，重开回到**真实进度**，不被回看位置迷惑（用户拍板）。
   *
   * 两个 setter 的语义边界必须守住：
   *   · goNext()  → 同时改 screen 与 progressScreen（真前进）
   *   · goLook()  → **只**改 screen（回看/编辑，绝不动 progressScreen）
   * ⛔不要图省事全用 setScreen：那会让回看覆盖真实进度（本次 bug 的根源）。 */
  const [progressScreen, setProgressScreen] = useState<Screen>('upload')
  /** 真前进：同时推进进度位置。 */
  /* ⭐O705 二次修正：一次性「用户真前进到文案预览」授权 ref——只有 goNext('copyPreview') 才置 true；
   * 快照 hydrate（setProgressScreen 直改 state 不经 goNext）与 goLook 回看都不会置它，彻底区分真前进与恢复挂载。 */
  const autoCopyArmedRef = useRef(false)
  const goNext = (next: Screen): void => {
    if (next === 'copyPreview') autoCopyArmedRef.current = true
    setScreen(next)
    setProgressScreen(next)
  }
  /** 回看/编辑：只改眼前视图，不推进进度，也不触发任何发送。 */
  const goLook = (target: Screen): void => {
    setScreen(target)
  }
  const [source, setSource] = useState<PickedFile | null>(null)
  /* O175（1130 用户拍板）：第一步新增——复刻方式胶囊（分镜驱动默认/像素复刻）
   * 与素材来源（上传视频/视频链接）。链接模式交给爆款复刻 Agent 下载转写。 */
  /* ⭐O567（1219 用户令）：「学他的打法」从未使用 → 选择框隐藏，固定走「就要这条」(pixel)；
   * storyboard 分支代码全部保留，把本常量改回 true 即可恢复选择框。 */
  const [repMode, setRepMode] = useState<'storyboard' | 'pixel'>('pixel')
  const [sourceMode, setSourceMode] = useState<'upload' | 'link'>('upload')
  const [linkUrl, setLinkUrl] = useState('')
  const [changes, setChanges] = useState<{
    product: boolean
    character: boolean
    scene: boolean
    copy: boolean
    characterMode: CharacterMode
    accessory: boolean
    props: boolean
    light: boolean
    audio: boolean
    text: boolean
    effect: boolean
    action: boolean
    camera: boolean
    semantic?: boolean
  }>({
    /* ⭐O504：换脸类模式已隐藏，默认改为「换整个人」（唯一验证过的身份替换路径）。 */
    product: false, character: false, scene: false, copy: false, characterMode: 'full_person',
    /* ⭐O557：更多可换元素全部默认关闭（折叠区里勾选才打开）。 */
    accessory: false, props: false, light: false, audio: false, text: false, effect: false, action: false, camera: false,
    /* ⭐O571：智能改造（默认关） */
    semantic: false,
  })
  /* ⭐O557：更多可换元素的值（默认折叠，勾选后才出现对应屏）。 */
  const [moreOpen, setMoreOpen] = useState(false)
  const [extraDesc, setExtraDesc] = useState<Record<string, string>>({})
  const [extraImgs, setExtraImgs] = useState<Record<'accessory' | 'props', PickedFile[]>>({ accessory: [], props: [] })
  const [audioTrack, setAudioTrack] = useState<'keep' | 'calm' | 'upbeat' | 'focus' | 'warm' | 'custom'>('keep')
  const [textMode, setTextMode] = useState<'keep' | 'rewrite' | 'remove'>('keep')
  const [effectMode, setEffectMode] = useState<'keep' | 'rewrite' | 'remove'>('keep')
  const [productName, setProductName] = useState('')
  const [productImgs, setProductImgs] = useState<PickedFile[]>([])
  const [characterImgs, setCharacterImgs] = useState<PickedFile[]>([])
  /* ⭐O501（1215 用户拍板「换人物下面加勾选项」）：4 模式 + 服装替换描述/参考图。 */
  const [wardrobeDesc, setWardrobeDesc] = useState('')
  const [wardrobeImgs, setWardrobeImgs] = useState<PickedFile[]>([])
  const [sceneImgs, setSceneImgs] = useState<PickedFile[]>([])
  const [copyMode, setCopyMode] = useState<'keep' | 'rewrite' | 'keep_product' | 'full'>('keep')
  const [voiceMode, setVoiceMode] = useState<'keep' | 'ai' | 'asset'>('keep')
  /* ⭐O573（1219 用户令）：「现在录制」——点开后下方展开录音面板，录完直接生成音色并使用。 */
  const [voiceRecordOpen, setVoiceRecordOpen] = useState(false)
  /* ⭐O729：克隆声音远程开关（/hl/voice-clone/status，默认关；上游 MiniMax 声音克隆充值后云端翻开关即可，无需发版）。 */
  const [voiceCloneEnabled, setVoiceCloneEnabled] = useState(false)
  /* ⭐O570（1219 用户令）：配音语言（默认中文）。 */
  const [voiceLanguage, setVoiceLanguage] = useState('zh')
  /* ⭐O571（1219 用户令）：智能改造——描述文本 + Agent 理解方案 + 加载/错误。 */
  const [semanticDesc, setSemanticDesc] = useState('')
  const [semanticPlan, setSemanticPlan] = useState<SemanticPlan | null>(null)
  const [semanticLoading, setSemanticLoading] = useState(false)
  const [semanticError, setSemanticError] = useState('')
  /* ⭐O569：结果页「人工精修」导入剪辑台状态。 */
  const [refineBusy, setRefineBusy] = useState(false)
  const [refineNote, setRefineNote] = useState('')
  /* ⭐O533：用户是否已显式动过声音档（声音屏点选任一卡）——动过之后不再被「选人物默认原声」覆盖。 */
  const voiceModeTouchedRef = useRef(false)
  /* ⭐O464：物理动作调整的可见清单 + 否决开关（默认开）。
   * 数据来自任务目录 physics_verdicts.json（宿主 /hl/physics-verdicts 读同一份）。 */
  const [physicsRewriteRows, setPhysicsRewriteRows] = useState<Array<{ shotId: number; sentence: string; rewriteTo: string }>>([])
  const [physicsAutoAdjust, setPhysicsAutoAdjust] = useState(true)
  const [voiceAsset, setVoiceAsset] = useState<VoiceAssetRow | null>(null)
  const [assetList, setAssetList] = useState<VoiceAssetRow[]>([])
  /* ⭐O176e：选中的人物资产（可空 = 用户自己传图，保持旧路径）。 */
  const [characterAsset, setCharacterAsset] = useState<CharacterAssetRow | null>(null)
  /* ⭐O555（1219 用户实测「选了资产，下面上传框还在，体验不好」）：
   * 人物来源互斥三选一——资产卡 / 「自定义上传」卡（点了才展开上传区）/ 都不选=保持原片。
   * 选了资产时上传区整块不出现（照片保留在草稿里，切回自定义可恢复）。 */
  const [characterCustom, setCharacterCustom] = useState(false)
  /** 人物资产清单（进「换人物」屏时按需加载）。 */
  const [characterList, setCharacterList] = useState<CharacterAssetRow[]>([])
  /* ⭐O497（1215 用户实测：形象定制里新建人物成功，回到本向导「换上你的人物」看不到，
   * 只有旧的小杨总/小月——同一个会话里重做一次仍然看不到）：
   * 旧实现只在「清单为空」时拉一次，之后缓存到组件生命周期结束；用户在新标签页建完
   * 人物回来，向导不重新拉取 ⇒ 新人物永远不出现。
   * 修：每次进入该屏都重新拉，且监听「人物资产已变更」事件即时刷新。 */
  const [charactersVersion, setCharactersVersion] = useState(0)
  /* ⭐⭐O498（1215 用户实测「只换人物 + 保留原声 + 无文案」全线乱套）：
   * **原片事实**（media_profile.json：audioKind / 字幕形态 / 是否有人脸 / 时长）
   * 来自宿主 /hl/media-profile（只读任务指针 → 档案）。步序/文案屏/声音屏/派发文本
   * 全部从「原片事实 + 用户选择」推导（wizardFlow.deriveWizardContract），
   * ⛔ 不再只看用户勾了什么。读不到 → 保守默认（按有口播处理，不静默跳屏）。 */
  const [sourceFacts, setSourceFacts] = useState<SourceFacts>(DEFAULT_SOURCE_FACTS)
  /* ⭐O501：换人物子模式（只换脸/只换服装/换脸+换服装/换整个人）——
   * 决定这一屏显示人物选择还是服装输入，以及派发文本。 */
  const characterMode = normalizeCharacterMode(changes.characterMode)
  const characterNeedsFace = characterMode !== 'wardrobe_only'
  const characterNeedsWardrobe = characterMode !== 'face_only'
  const [ratio, setRatio] = useState<string>('9:16')
  /* ⭐O573（1219 用户令）：更多比例（模型支持固定 6 档：3:4 / 4:3 / 21:9 默认折叠）。 */
  const [moreRatioOpen, setMoreRatioOpen] = useState(false)
  /* ⭐O544（1218 实测 20261218_205851：原片 16:9 横屏，向导默认 9:16 → 生成被压成竖屏、相似度 66）：
   * 拆解出原片画幅后自动对齐（用户手动改过或快照恢复了 ratio 则以用户为准）。 */
  const ratioTouchedRef = useRef(false)
  const [resolution, setResolution] = useState<'480P' | '768P' | '1080P' | '2K'>('768P')
  /* ⭐O566（1219 用户令）：768P 成片一键提升到 2K（上游 video_regeneration，不重写提示词） */
  const [upgrade2kBusy, setUpgrade2kBusy] = useState(false)
  const [upgrade2kNote, setUpgrade2kNote] = useState('')
  const upgrade2kPrevRef = useRef<string | null>(null)
  const upgrade2kBusyRef = useRef(false)
  /* ⭐O566 修订：升级画质面板默认折叠，点「升级画质」展开四档状态 */
  const [upgradeOpen, setUpgradeOpen] = useState(false)
  const [upgradedTier, setUpgradedTier] = useState<'480P' | '768P' | '1080P' | '2K' | null>(null)
  /* ⭐1228 F1（用户拍板）：结果页「重新生成」中性入口（原生 Modal 确认，预估积分从 /hl/plan-limits 权威单价算） */
  const [redoOpen, setRedoOpen] = useState(false)
  const [redoScope, setRedoScope] = useState<'all' | 'segment'>('all')
  const [redoSegNo, setRedoSegNo] = useState(1)
  const [videoCreditsPerSecond, setVideoCreditsPerSecond] = useState<Record<string, number> | null>(null)
  useEffect(() => {
    let alive = true
    fetch('/hl/plan-limits')
      .then(r => (r.ok ? r.json() : null))
      .then((d: { videoCreditsPerSecond?: Record<string, unknown> } | null) => {
        if (!alive || d === null || d.videoCreditsPerSecond === undefined) return
        const v = d.videoCreditsPerSecond
        if (typeof v['768P'] === 'number') setVideoCreditsPerSecond(v as Record<string, number>)
      })
      .catch(() => { /* 拉不到则不硬编码积分，展示按实际扣费说明 */ })
    return () => { alive = false }
  }, [])
  /* 封面单选（用户拍板：封面屏「选一个用于发布」真正可选，交接带 selectedPoster） */
  const [selectedPosterIdx, setSelectedPosterIdx] = useState(0)
  const [prog, setProg] = useState({ pct: 0, text: ANALYZE_TEXTS[0] ?? '' })
  const [resultNote, setResultNote] = useState('')
  /* ⭐O511：拆解结果全量摘要（拆解完成屏用；null=未加载/旧任务无 manifest）。 */
  const [sceneSummary, setSceneSummary] = useState<SceneSummary | null>(null)
  /* ⭐A4（1222 用户确认效果图后落地）：specs 屏「预检检查卡」——读宿主 /hl/replication-preflight（只读任务产物，不扣费）。 */
  const [specsFacts, setSpecsFacts] = useState<SpecsPreflightFacts | null>(null)
  const [specsFactsLoading, setSpecsFactsLoading] = useState(false)
  const [specsFactsError, setSpecsFactsError] = useState('')
  const [specsFactsTick] = useState(0)
  /* ⭐1227 16:24 用户口径：审核/质检/红黄绿/合格不合格等仅内部留存，结果页不再向用户展示任何质检卡片或标红按钮。
   * 原 O619A 结果页外显（/hl/segment-qc 轮询 + 标红/重生成/接受）已隐藏；后端 QC 数据与宿主 /hl/segment-qc 接口保留供内部使用。 */
  /* ⭐O417：上传槽类型提示（图片槽收到视频/非图片时明确告知，不再静默吞掉）。 */
  const [uploadNote, setUploadNote] = useState('')
  /* O175aq：失败提示独立存放（只给失败屏用），不与会画在「拆解完成」/「完成了」屏的
   * `resultNote` 共用——共用就会出现「拆解完成」屏里写「生成这一步没能完成」。 */
  const [failureNote, setFailureNote] = useState('')
  /* ⭐O175ac（1130 实测）：失败**发生在哪个阶段**——决定失败屏的标题/文案/兜底动作。
   * 旧实现把「拆解失败」当通用失败屏，生成阶段失败也显示它，导致归因完全错误
   * （把平台上游故障说成「抖音登录态失效」）。
   * 'analyze' = 抓取/拆解失败（可重试拆解或改上传）；'generate' = 生成失败（可重试生成）。 */
  const [failedStage, setFailedStage] = useState<'analyze' | 'generate'>('analyze')
  /* ⭐O175af（1130 实测「左右不同步」）：失败发生的真实时刻。
   * 让失败屏能显示「这条信息有多旧」，避免用户拿 20 分钟前的旧错误当现状。 */
  const [failedAt, setFailedAt] = useState<number | null>(null)
  /* O175 v12：文案预览草案（用户可编辑；确认后随任务文本下发）。 */
  const [copyDraft, setCopyDraft] = useState('')
  const [copyDraftLoading, setCopyDraftLoading] = useState(false)
  const [skipCopySaving, setSkipCopySaving] = useState(false)
  const [skipCopyError, setSkipCopyError] = useState('')
  const [aiRewriteConfirmOpen, setAiRewriteConfirmOpen] = useState(false)
  /* ⭐⭐⭐O279（2026-12-04 用户实测「不管怎么编辑它还是会恢复」）：
   * **用户手动编辑优先标记**。
   *
   * 原 bug 机制：预览屏有一个 2.5s 轮询，把工作流状态里的 AI 草案回写进框，
   * 判据是 `draft !== copyDraft` —— 用户一旦手动改了框里任何一个字，
   * 框内容就和 AI 草案不同 → 下一轮轮询立刻把用户编辑冲掉（永远恢复）。
   *
   * 修法（用户拍板的原则：手动编辑优先级最高，AI 只能建议不能覆盖）：
   *   · 用户在 textarea 里打字 → 置本标记；
   *   · 轮询回写前检查：已标记 → 不覆盖（AI 草案再好也只是建议）；
   *   · 用户显式点「让 AI 重写一版」→ 清除标记（这次就是要 AI 的版本）；
   *   · 快照恢复出的非空草案 → 视为用户所有，同样置标记。 */
  const userEditedCopyRef = useRef(false)
  /* O280：首次拿到的草案原文（AI 起草或快照恢复）。用户后续编辑与之不同
   * = 文案已变 → 若声音仍是「保留原片原声」则组合非法（原声念不了新词）。 */
  const initialCopyDraftRef = useRef<string | null>(null)
  /* ⭐⭐O533（1218 三路审计）：copyEdited 必须在契约之前算出来——
   * 用户手改过文案 = 文案已变（原片原声念不了新词）；旧实现把它留在渲染尾（3232 行）
   * 导致契约看不到编辑、派发一边说「保留原片文案/原声」一边发新文案。
   * ⭐O498：统一契约视图（原片事实 + 用户选择）——所有屏/派发文本/按钮只读它。
   * ⭐⭐O531（1218 用户实测「选了小杨总却去调 TTS」）：此处此前漏传 characterHasVoice，
   * 导致声音屏显示「用我的资产声音」，而派发契约把 asset 降级成 tts → voice_studio 失败。 */
  const copyEdited = resolveCopyEditedFlag(userEditedCopyRef.current, copyDraft, initialCopyDraftRef.current)
  /* ⭐O533：人物参考是否存在（资产或上传照片）。只换服装不要求人物参考（脸保持原片）。 */
  const characterModeForContract = normalizeCharacterMode(changes.characterMode)
  const hasCharacterRef = characterModeForContract === 'wardrobe_only'
    ? (wardrobeImgs.length > 0 || wardrobeDesc.trim() !== '')
    : (characterAsset !== null || characterImgs.length > 0)
  /* ⭐O536：用户从「我的资产」里选中的声音类型——人物原声（H3 audio_urls）还是独立克隆音色（voice_studio）。
   * 不传它时：选了独立克隆音色 → 契约算成 tts → 声音屏 resolveVoiceChoice 又收敛回「AI 生成人声」
   * → 用户点「用我的资产声音」永远选不中（1218 用户实测截图：卡片可点但不生效）。 */
  const voiceAssetKind: 'character' | 'clone' | undefined = voiceAsset === null
    ? undefined
    : (voiceAsset.isCharacterVoice === true || voiceAsset.id.startsWith('charvoice:') ? 'character' : 'clone')
  const contractView = deriveWizardContract({
    changes, source: sourceFacts, voiceChoice: voiceMode, copyChoice: copyMode,
    characterHasVoice: characterAsset?.audioUrl != null,
    voiceAssetKind,
    copyEdited,
    hasCharacterRef,
    hasSceneRef: sceneImgs.length > 0,
  })
  const hasSpeech = contractView.hasSpeech
  /* ⭐A4（1222）：specs 屏预检结果（纯函数；有阻塞项时禁止「开始生成」）。 */
  const specsPreflight = buildSpecsPreflight(specsFacts, {
    contract: contractView,
    hasSpeech: contractView.hasSpeech,
    changesProduct: changes.product === true,
    /* full_person 下服装统一随人物参考图（不传独立 wardrobe_swap），故 explicitWardrobe=false；只换服装等模式才传显式换装标记 */
    explicitWardrobe: characterMode !== 'full_person' && (wardrobeDesc.trim() !== '' || wardrobeImgs.length > 0),
    uploadedProductCount: productImgs.filter(f => !f.uploading && typeof f.path === 'string' && f.path !== '').length,
    hasVoiceRef: characterAsset?.audioUrl != null,
    ratio,
    resolution,
    loading: specsFactsLoading,
    fetchError: specsFactsError,
  })
  /* O175 v16：成片/原片绝对路径（模型交付时经 workflow_stage 回传，结果页播放器用）。 */
  const [deliverable, setDeliverable] = useState<string | null>(null)
  const [sourceVideo, setSourceVideo] = useState<string | null>(null)
  /* ⭐⭐⭐O563（1219 用户令）：拆解完成后「选复刻片段」——双拖柄时间轴 + 起止秒输入 +
   * 分镜快捷选 + 画面预览；默认全片（不改=原行为）；选段由宿主 /hl/trim 落盘并切 source_trim.mp4。 */
  const [trimDuration, setTrimDuration] = useState(0)
  const [trimStart, setTrimStart] = useState(0)
  const [trimEnd, setTrimEnd] = useState(0)
  const [trimSaving, setTrimSaving] = useState(false)
  const [trimError, setTrimError] = useState('')
  const [trimSourcePath, setTrimSourcePath] = useState('')
  const trimTouchedRef = useRef(false)
  const trimBarRef = useRef<HTMLDivElement | null>(null)
  const trimVideoRef = useRef<HTMLVideoElement | null>(null)
  const trimDragRef = useRef<'start' | 'end' | null>(null)
  const trimStartRef = useRef(0)
  const trimEndRef = useRef(0)
  trimStartRef.current = trimStart
  trimEndRef.current = trimEnd
  /* ⭐O502：点「下一步」时先查拆解缓存（同一视频重测直接复用上次分析，不再重跑模型）。 */
  const [cacheChecking, setCacheChecking] = useState(false)
  /* O175 v16：标题封面真链路——模型回传 3 组「标题+封面图路径」，结果页渲染。 */
  const [posterSets, setPosterSets] = useState<Array<{ title: string; cover: string; image?: string }>>([])
  const [posterNote, setPosterNote] = useState('')
  const [posterLoading, setPosterLoading] = useState(false)
  /* 生成是否已结束（结果页占位文案用）。 */
  const [generating, setGenerating] = useState(false)
  /* ── O175 v21（1130 用户令「状态与记录持久化 + 模板可回退」）─────────────
   * 之前向导的 20+ 个 state 全在内存：关掉右栏/退出 APP/切会话即全部丢失，
   * 用户回来只看到空白的第 1 步。
   * 现在：**按会话**把整个向导快照（当前屏 + 复刻方式 + 素材 + 改造项 + 各页
   * 填写值 + 文案定稿 + 交付产物 + 历史步骤栈）落盘到宿主
   * `/hl/console-draft`（→ workflow-state/<session>.draft.json，与经典控制台
   * 同一通道、同目录、同会话语义）；挂载时先读回快照再决定初始屏。
   * 不落 blob（localUrl 无法序列化），预览用本机路径/远端地址重建。 */
  const [hydrated, setHydrated] = useState(false)
  /* O175j：本次挂载是否已从快照恢复过 —— 有快照时「工作流探测」不得再接管 screen
   * （否则会把回退后的稳定屏又改回 generating 假加载页）。 */
  const snapshotRestoredRef = useRef(false)
  /* 同步可读的 hydrated 镜像（effect 闭包里拿到的是旧 state，用 ref 才准）。 */
  const hydratedRef = useRef(false)
  useEffect(() => { hydratedRef.current = hydrated }, [hydrated])
  useEffect(() => {
    /* ⭐O718（1226 小样实证）：原实现只在 analyzeResult/trim/select 三屏拉 media-profile，快照直接恢复到 specs/copyPreview 时
     * sourceFacts 停在 DEFAULT（按有口播处理）→ 纯 BGM 片步序从 10 变 12、契约误成 声音=tts/文案=rewrite，与签名档案 bgm_only 冲突。
     * 改为每次挂载/切会话都拉取真实原片事实（本地只读 JSON 开销极小），恢复到任何屏步序与契约都正确。 */
    if (!hydrated || sessionId === '') return
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch(`/hl/media-profile?session=${encodeURIComponent(sessionId)}`)
        const j = (await res.json()) as {
          ok?: boolean
          known?: boolean
          audioKind?: string
          hasSubtitle?: boolean
          hasFace?: boolean | null
          durationSec?: number
        }
        if (cancelled || j?.known !== true) return
        const kind = j.audioKind === 'speech' || j.audioKind === 'bgm_only' || j.audioKind === 'silent' || j.audioKind === 'mixed' || j.audioKind === 'unknown'
          ? j.audioKind
          : 'unknown'
        const hasSub = j.hasSubtitle === true
        const dur = typeof j.durationSec === 'number' && Number.isFinite(j.durationSec) ? j.durationSec : 0
        /* O718 补充（1227 真机根修）：同会话拆解完成后 media_profile 才落盘/更新，仅按 [hydrated, sessionId] 拉取会停在默认有口播
         * 导致纯 BGM 换产品也弹出文案起草并禁掉保留原片原声；现切屏重拉并做值相等幂等 setState。 */
        console.info('[hl/wizard] sourceFacts refreshed from media-profile audioKind=' + kind)
        setSourceFacts(prev => (prev.known === true && prev.audioKind === kind && prev.hasSubtitle === hasSub && prev.durationSec === dur
          ? prev
          : {
            audioKind: kind,
            hasSubtitle: hasSub,
            hasFace: typeof j.hasFace === 'boolean' ? j.hasFace : null,
            durationSec: dur,
            known: true,
          }))
      } catch { /* 宿主不在线：保持保守默认 */ }
    })()
    return () => { cancelled = true }
  }, [hydrated, sessionId, screen])
  /* ⭐O511：拆解完成屏加载**拆解全量摘要**（逐镜动作/机位/物件/物理/动效/钩子/风格/声音）。
   * 只在 analyzeResult 屏拉一次；失败/无 manifest → sceneSummary=null（退回旧摘要文案）。 */
  useEffect(() => {
    if (!hydrated || sessionId === '') return
    if (screen !== 'analyzeResult' && screen !== 'trim') return
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch(`/hl/scene-summary?session=${encodeURIComponent(sessionId)}`)
        const j = (await res.json()) as { ok?: boolean; known?: boolean; summary?: SceneSummary }
        if (cancelled) return
        if (j?.known === true && j.summary !== undefined && j.summary !== null) {
          setSceneSummary(j.summary)
          if (!ratioTouchedRef.current) {
            const r = j.summary.ratio
            if (isVideoRatio(r)) setRatio(r)
            else if (typeof j.summary.width === 'number' && typeof j.summary.height === 'number' && j.summary.width > 0 && j.summary.height > 0) {
              setRatio(nearestVideoRatio(j.summary.width, j.summary.height))
            }
          }
        } else setSceneSummary(null)
      } catch { /* 宿主不在线：保持旧摘要 */ }
    })()
    return () => { cancelled = true }
  }, [hydrated, sessionId, screen])
  /* ⭐A4（1222）：进 specs 屏读预检事实（任务目录真实产物：清单证据链/帧/ASR/look_refs/产品）。
   * O673（1226）：增加每 5 秒静默轮询（首次置 loading，后续后台刷新不闪 loading，离开本屏 clearInterval）——
   * 生成前若后台产物正在落盘，界面自动同步状态，不再必须来回切屏才刷新。只读磁盘零扣费。 */
  useEffect(() => {
    if (!hydrated || sessionId === '' || screen !== 'specs') return
    let cancelled = false
    let firstPull = true
    setSpecsFactsLoading(true)
    setSpecsFactsError('')
    const pull = async (): Promise<void> => {
      try {
        const res = await fetch(`/hl/replication-preflight?session=${encodeURIComponent(sessionId)}`)
        const j = (await res.json()) as { ok?: boolean; known?: boolean; facts?: SpecsPreflightFacts }
        if (cancelled) return
        if (j?.ok === true && j.known === true && j.facts !== undefined && j.facts !== null) {
          setSpecsFacts(j.facts)
          setSpecsFactsError('')
        } else {
          setSpecsFacts(null)
          setSpecsFactsError(j?.known === false ? '尚未找到任务目录（未完成拆解）' : '预检数据不可用')
        }
      } catch {
        if (!cancelled) { setSpecsFacts(null); setSpecsFactsError('预检请求失败') }
      } finally {
        if (!cancelled && firstPull) { setSpecsFactsLoading(false); firstPull = false }
      }
    }
    void pull()
    const preflightTimer = setInterval(() => { void pull() }, 5000)
    return () => { cancelled = true; clearInterval(preflightTimer) }
  }, [hydrated, sessionId, screen, specsFactsTick])
  /* ⭐O563：进选段屏时读原片时长与已保存的选段（/hl/trim）。默认全片；用户没动过就不覆盖。 */
  useEffect(() => {
    if (!hydrated || sessionId === '') return
    if (screen !== 'trim') return
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch(`/hl/trim?session=${encodeURIComponent(sessionId)}`)
        const j = (await res.json()) as {
          ok?: boolean
          known?: boolean
          durationSec?: number
          trim?: { start?: number; end?: number } | null
          sourceVideo?: string
        }
        if (cancelled) return
        const dur = typeof j.durationSec === 'number' && Number.isFinite(j.durationSec) ? j.durationSec : 0
        if (j.ok === true && j.known === true && dur > 0) {
          setTrimDuration(dur)
          if (!trimTouchedRef.current) {
            const ts = typeof j.trim?.start === 'number' && Number.isFinite(j.trim.start) ? j.trim.start : 0
            const te = typeof j.trim?.end === 'number' && Number.isFinite(j.trim.end) ? j.trim.end : dur
            setTrimStart(Math.max(0, Math.min(dur, ts)))
            setTrimEnd(Math.max(0, Math.min(dur, te)))
          }
          if (typeof j.sourceVideo === 'string' && j.sourceVideo !== '') setTrimSourcePath(j.sourceVideo)
          setTrimError('')
        } else {
          const fallback = sourceFacts.durationSec > 0 ? sourceFacts.durationSec : (sceneSummary?.duration ?? 0)
          if (fallback > 0) {
            setTrimDuration(fallback)
            if (!trimTouchedRef.current) { setTrimStart(0); setTrimEnd(fallback) }
          }
          const p = sourceVideo ?? source?.path ?? ''
          if (p !== '') setTrimSourcePath(p)
        }
      } catch { /* 宿主不在线 → 保持当前值 */ }
    })()
    return () => { cancelled = true }
  }, [hydrated, sessionId, screen])
  /* ⭐O563：双拖柄拖动（起/止任一端；互不越过，最短 2s）——拖起点/终点同时 seek 预览画面。 */
  useEffect(() => {
    if (screen !== 'trim') return
    const clampStart = (t: number, curEnd: number, dur: number): number => Math.max(0, Math.min(t, Math.max(0, Math.min(dur, curEnd) - 2)))
    const clampEnd = (t: number, curStart: number, dur: number): number => Math.max(Math.min(dur, curStart + 2), Math.min(dur, t))
    /* ⭐O563 修订（用户实测「拖动时页面抖动」）：拖拽时 seek 合并到每帧一次（rAF），
     * 且把时间量化到 0.01s——避免每个 pointermove 都触发视频解码与无谓重渲染。 */
    let seekRaf: number | null = null
    let pendingSeek: number | null = null
    const scheduleSeek = (at: number): void => {
      pendingSeek = at
      if (seekRaf !== null) return
      seekRaf = window.requestAnimationFrame(() => {
        seekRaf = null
        const target = pendingSeek
        pendingSeek = null
        const v = trimVideoRef.current
        if (v !== null && target !== null) { try { v.currentTime = Math.max(0, target) } catch { /* 忽略 */ } }
      })
    }
    const onMove = (ev: PointerEvent): void => {
      const kind = trimDragRef.current
      if (kind === null) return
      const el = trimBarRef.current
      if (el === null) return
      const r = el.getBoundingClientRect()
      if (r.width <= 0 || trimDuration <= 0) return
      const t = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * trimDuration
      trimTouchedRef.current = true
      if (kind === 'start') {
        const ns = Math.round(clampStart(t, trimEndRef.current, trimDuration) * 100) / 100
        setTrimStart(prev => (prev === ns ? prev : ns))
        scheduleSeek(ns)
      } else {
        const ne = Math.round(clampEnd(t, trimStartRef.current, trimDuration) * 100) / 100
        setTrimEnd(prev => (prev === ne ? prev : ne))
        scheduleSeek(Math.max(0, ne - 0.05))
      }
    }
    const onUp = (): void => { trimDragRef.current = null }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      if (seekRaf !== null) window.cancelAnimationFrame(seekRaf)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [screen, trimDuration])
  /* 回退导航：曾到达过的屏序列（只追加、去重，供「上一步」与步骤跳转）。 */
  const [visited, setVisited] = useState<Screen[]>([])
  /* O175 v8：兜底按钮只在引擎真正空闲时亮（替代纯 45s 定时——引擎还在跑也
   * 亮按钮会诱用户提前翻页，第 3 步数据不完整）。判据 [data-chat-running]：
   * 聊天侧 RunningStatus 仅在回合运行期间渲染（/hl/app-state 的 running 同源，
   * 与向导同页 DOM，直接可读）。两分支：
   * ①引擎跑过再转空闲（持续 ≥4s——留缓冲让最后一拍 workflow_stage 汇报先被
   *   2.5s 轮询吃掉，成功路径不闪按钮）=回合已结束但 done/blocked 漏报 → 亮；
   * ②引擎始终没跑起来（派发丢失等极端情况）→ 保留 45s 绝对兜底（安全性质
   *   不变：绝不无限卡死）。
   * 引擎恢复运行（用户另发消息/重试）时按钮自动收回。 */
  const [stalled, setStalled] = useState<'idle' | 'timeout' | null>(null)
  useEffect(() => {
    if (screen !== 'analyzing' && screen !== 'generating') { setStalled(null); return }
    let seenRunning = false
    let idleSince = 0
    const t0 = Date.now()
    const iv = window.setInterval(() => {
      /* O176g：DOM 标记会因消息重排（播放思考里的视频）短暂消失 →
       * 加「任务清单仍有未完成项」作第二信号（数据层，不受重排影响）。 */
      const hasOpenTodo = (todosRef.current ?? []).some(t => t.status !== 'completed')
      const running = isTurnRunningByDom() || hasOpenTodo
      if (running) { seenRunning = true; idleSince = 0; setStalled(null); return }
      if (seenRunning) {
        if (idleSince === 0) { idleSince = Date.now(); return }
        if (Date.now() - idleSince > 4000) setStalled('idle')
        return
      }
      if (Date.now() - t0 > 45_000) setStalled('timeout')
    }, 1000)
    return () => { window.clearInterval(iv) }
  }, [screen])

  /* ⭐⭐⭐O176g（1202 用户实测）：「我播放了一下思考过程中的视频，右侧面板的状态就
 * 丢失了，不再显示『正在生成』或『正在分析』」。
 *
 * ## 真因
 * 右侧靠 `[data-chat-running]` 判断「回合还在跑」。而这个标记只在
 * **聊天流最后一行是 open 状态的 turn-process** 时才渲染（`ChatFlow.tsx`：
 * `[...rows, ...running ? [<RunningStatus .../>] : []]`）。
 * 用户点开/播放思考过程里的视频时，消息视图会重排（播放器展开、`<video>` 挂载
 * 触发重新布局），最后一行的判定随之变化 → 标记**短暂消失**
 * → 向导把这 4 秒当成「回合已结束」→ 冻结进度/提前翻页 → 看起来就是「状态丢了」。
 *
 * ## 判据升级：两个信号**任一**成立就算在跑
 *   ① `[data-chat-running]` 存在（原判据）
 *   ② 任务清单里**仍有未完成条目**（`todos` 里 status 不是 completed）
 * ② 不受消息视图重排影响——它是数据层，比 DOM 层稳。
 * ⛔ 只在「本轮派发过任务」（dispatchedThisTurn）时用 ②，
 *   否则打开历史会话会被旧清单误判成「还在跑」。
 * ⛔ 两者都没有才真的算结束——比只看 DOM 更保守（宁可多等，不误解锁）。 */
  function isTurnRunningByDom(): boolean {
    return document.querySelector('[data-chat-running]') !== null
  }

  const dispatchedRef = useRef<'analyze' | 'generate' | null>(null)
  /* ⭐O265（2026-12-04）：派发标记的 **state 镜像**。
   * 为什么需要：stepDone（决定快照落不落盘）是 useMemo，ref 置位不会触发
   * 重算——若用户在 workflow 轮询推进 visited 之前就停止，「派发过」这个
   * 事实进不了 stepDone，快照仍被清。state 镜像让派发立即触发重算。 */
  const [dispatched, setDispatched] = useState<'analyze' | 'generate' | null>(null)
  /* O175 v6 终修：派发时刻——轮询只认此之后的完成汇报（旧汇报不误触发）。 */
  const dispatchTimeRef = useRef(0)
  /* ⭐O414：轮询响应一致性校验——会话切走后旧请求的响应必须丢弃，不得污染新会话。 */
  const sessionIdRef = useRef(sessionId)
  sessionIdRef.current = sessionId

  /* O172 demo 专用导航（定稿时移除）：sessionStorage hl-wiz-demo-screen 跳屏，
   * 供逐屏预览与验收；正常用户路径不受影响（不设置即从 upload 开始）。 */
  useEffect(() => {
    try {
      const s = sessionStorage.getItem('hl-wiz-demo-screen')
      const valid: Screen[] = ['upload', 'analyzing', 'analyzeResult', 'trim', 'select', 'product', 'character', 'scene', 'copyChoice', 'copyVoice', 'specs', 'generating', 'result']
      if (s !== null && (valid as string[]).includes(s)) setScreen(s as Screen)
    } catch { /* 忽略 */ }
  }, [])

  /* ══ O175 v21：向导快照——挂载恢复 ═══════════════════════════════════════
   * 读回本会话的向导快照（宿主 /hl/console-state?session=<id>，draft 字段）。
   * 快照带 schema 版本；版本不符则忽略（老结构不兼容时宁可从第 1 步开始，
   * 也不要用错位数据渲染出错误界面）。 */
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        /* ⭐O539：首页点模板卡 = 全新状态，不恢复该会话历史快照（仅点对话才恢复）。 */
        if (freshEntry === true) { setHydrated(true); return }
        const res = await fetch(`/hl/console-state?session=${encodeURIComponent(sessionId)}`)
        const j = (await res.json()) as {
          draft?: Record<string, unknown> | null
          workflow?: {
            template?: unknown
            stage?: unknown
            status?: unknown
            detail?: unknown
            deliverable?: unknown
            source_video?: unknown
            copy_draft?: unknown
          } | null
        }
        const wiz = (j.draft ?? {}) as Record<string, unknown>
        const snap = wiz.hlWizard as WizardSnapshot | undefined
        if (!alive) return
        /* O175 v29（1130 用户纠正）：恢复闸放宽为「**任一步跑完**」。
         * 旧闸要求 `completedAt` 非空（=全链成功），导致「拆解已完成但还没
         * 点生成」的快照恢复不了，用户每次测试都从第 1 步重来、白烧 token。
         * 新闸：版本对 + 有 `stepDone` 标记（该步真实产出过结果）。
         * ⚠️ 纯填表草稿（stepDone=false）仍不恢复——用户明确否决「填一半也存」。 */
        if (
          snap === undefined
          || snap.v !== WIZ_SNAPSHOT_VERSION
          || snap.stepDone !== true
        ) {
          /* ⭐O589（1220 用户实测「历史对话点进去右栏不弹/不还原进度」）：
           * 没有 UI 快照（状态文件被冲掉/从没落过 draft）时，用会话日志推断出的
           * workflow 还原到对应屏，而不是一律停在第一步「上传原片」。 */
          const wf = j.workflow
          if (wf !== null && wf !== undefined && wf.template === '视频复刻') {
            const stage = typeof wf.stage === 'string' ? wf.stage : ''
            const status = typeof wf.status === 'string' ? wf.status : ''
            const dd = typeof wf.deliverable === 'string' ? wf.deliverable : ''
            const sv = typeof wf.source_video === 'string' ? wf.source_video : ''
            const cd = typeof wf.copy_draft === 'string' ? wf.copy_draft : ''
            const detail = typeof wf.detail === 'string' ? wf.detail : ''
            if (dd !== '') setDeliverable(dd)
            if (sv !== '') setSourceVideo(sv)
            if (cd !== '') setCopyDraft(cd)
            const deliverDone = dd !== '' || stage === '交付' || stage === '完成'
            let target: Screen = 'upload'
            if (deliverDone) target = 'result'
            else if (stage === '拆解') target = status === 'done' ? 'analyzeResult' : 'analyzing'
            else if (stage === '方案确认') target = 'copyPreview'
            else if (stage === '生成' || stage === '质检') target = status === 'done' ? 'result' : 'generating'
            if (target !== 'analyzing' && target !== 'generating') snapshotRestoredRef.current = true
            setScreen(target)
            setProgressScreen(target)
            if (detail !== '' && target === 'result' && !looksTechnical(detail)) setResultNote(detail)
            setHydrated(true)
            return
          }
          setHydrated(true)
          return
        }
        /* 命中快照：置位让「工作流探测」让路（它是模型状态机的视角，可能因中断
         * 停在过期的 start；快照才是"用户上次看到的那一步"的权威记录）。 */
        snapshotRestoredRef.current = true
        if (typeof snap.completedAt === 'string' && snap.completedAt !== '') setCompletedAt(snap.completedAt)
        /* ⭐O175j（1130 用户实测：「他是进行到剪辑百分百完毕了吗？这个是没同步吧？
         * 这是错误的吧？」——用户判断完全正确）
         *
         * 事故：恢复到一个中断的生成快照，右栏显示「正在剪辑 100% / 方案确认中…」，
         * 而那次生成其实**失败在中途**（上游欠费断流）。两个错叠在一起：
         *   ① 落盘时 `pct` 被硬编码成 100（不写真实进度）；
         *   ② 更本质：`analyzing`/`generating` 是**引擎正在跑**的实时态，
         *      恢复时引擎并不在跑 → 永远冻结；而且会谎报 100%。
         *
         * 正确语义（用户令「每完成一步就保存」）：**generating 本身不是完成的一步**。
         * 所以：恢复时若快照停在瞬时屏，回退到 visited 里最后一个**稳定**屏，
         * 并明确告诉用户「上次未完成」，让他重新触发——而不是假装还在跑。
         * ⛔不要恢复成「显示上次的百分比继续跳」：没有引擎在跑，那个数字只会骗人。 */
        const TRANSIENT_SCREENS: Screen[] = ['analyzing', 'generating']
        /* ⭐O175m（用户拍板「回到真实进度位置」）：
         * 恢复时**优先用 progressScreen**（真实进度），而不是 screen（可能是
         * 回看位置）。老快照没有 progressScreen → 回退用 screen，行为不变。
         * 若进度位置恰好是瞬时屏（analyzing/generating，说明上次中断在引擎
         * 阶段），回退到 visited 里最后一个稳定屏并提示未跑完。 */
        const savedScreen = typeof snap.screen === 'string' ? snap.screen as Screen : 'upload'
        const savedProgress = typeof snap.progressScreen === 'string'
          ? snap.progressScreen as Screen
          : savedScreen
        let fellBackFromTransient = false
        if (TRANSIENT_SCREENS.includes(savedProgress)) {
          const stable = (Array.isArray(snap.visited) ? snap.visited as Screen[] : [])
            .filter((s): s is Screen => !TRANSIENT_SCREENS.includes(s))
          const target = stable.length > 0 ? (stable[stable.length - 1] ?? 'upload') : 'upload'
          setScreen(target)
          setProgressScreen(target)
          fellBackFromTransient = true
        } else {
          /* 两处都设成真实进度：重开后回到「该在的地方」，不是「上次回看到的地方」。 */
          setScreen(savedProgress)
          setProgressScreen(savedProgress)
        }
        /* ⭐O567：复刻方式选择已隐藏，固定「就要这条」(pixel)；旧快照也统一到 pixel。 */
        setRepMode(REPLICATION_MODE_SELECTOR_VISIBLE && (snap.repMode === 'pixel' || snap.repMode === 'storyboard') ? snap.repMode : 'pixel')
        if (snap.sourceMode === 'upload' || snap.sourceMode === 'link') setSourceMode(snap.sourceMode)
        if (typeof snap.linkUrl === 'string') setLinkUrl(snap.linkUrl)
        if (snap.changes !== undefined) {
          const c = snap.changes as Partial<Record<'product' | 'character' | 'scene' | 'copy' | 'accessory' | 'props' | 'light' | 'audio' | 'text' | 'effect' | 'action' | 'camera' | 'semantic', boolean>>
          const restored = {
            product: c.product === true,
            character: c.character === true,
            scene: c.scene === true,
            copy: c.copy === true,
            accessory: c.accessory === true,
            props: c.props === true,
            light: c.light === true,
            audio: c.audio === true,
            text: c.text === true,
            effect: c.effect === true,
            action: c.action === true,
            camera: c.camera === true,
            semantic: c.semantic === true,
            /* ⭐O501/O504：旧快照没有 characterMode → 缺省；face_only/face_wardrobe 已隐藏，
             * 归一到 full_person（唯一验证过的身份替换路径）。 */
            characterMode: mapVisibleCharacterMode(
              normalizeCharacterMode(
                (snap.changes as { characterMode?: unknown } | undefined)?.characterMode ?? snap.characterMode,
              ),
            ),
          }
          /* ⭐O617/R1（1222）：旧快照兼容 —— R1 之前保存的「智能改造已出方案但未回填 changes」
           * 草稿：恢复时幂等回填 changes/copyMode/copyDraft（applySemanticPlanToChanges 幂等）。 */
          if (restored.semantic === true && snap.semanticPlan !== undefined && snap.semanticPlan !== null
            && needsSemanticBackfill(restored, typeof snap.copyMode === 'string' ? snap.copyMode : 'keep', snap.semanticPlan)) {
            setChanges(toWizardChanges(applySemanticPlanToChanges(snap.semanticPlan, restored)))
            const legacyCopy = semanticPlanCopy(snap.semanticPlan, typeof snap.copyDraft === 'string' ? snap.copyDraft : '')
            if (legacyCopy.copyMode === 'rewrite') setCopyMode('rewrite')
            if (legacyCopy.copyDraft.trim() !== '') setCopyDraft(legacyCopy.copyDraft)
          } else {
            setChanges(restored)
          }
        } else if (snap.characterMode !== undefined) {
          setChanges(c => ({
            ...c,
            characterMode: mapVisibleCharacterMode(normalizeCharacterMode(snap.characterMode)),
          }))
        }
        if (typeof snap.wardrobeDesc === 'string') setWardrobeDesc(snap.wardrobeDesc)
        if (typeof snap.productName === 'string') setProductName(snap.productName)
        /* ⭐⭐O175ah（1130 用户实测「图片加入框内后成了问号」）：
         *
         * 根因：快照里**不含 `localUrl`**（blob URL 无法序列化，见上方注释），
         * 恢复时把对象原样塞回 state → `<img src={undefined}>` → 浏览器显示破图问号。
         * 用户看到 7 个问号，以为图片丢了。
         *
         * 修法：恢复时用**已上传的本机路径**重建预览地址
         * （`/hl/local-media?path=…` 是宿主白名单通道，图片同样适用），
         * 这样刷新/切会话/重开 APP 后缩略图仍然显示真实图片。 */
        const rehydrateImages = (list: unknown): PickedFile[] => {
          if (!Array.isArray(list)) return []
          return list
            .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
            .map((x) => {
              const path = typeof x.path === 'string' ? x.path : undefined
              /* ⭐⭐O175ah 真根因（1130 用户第二次实测「还是问号」）：
               *
               * 第一版修法写错了优先级——它**优先用快照里的 `x.localUrl`**，
               * 但快照里存的是 **`blob:` URL**，只在创建它的那次页面会话内有效。
               * 页面重载/切会话/重开 APP 后 blob 全部失效 → `<img src="blob:…">`
               * 加载失败 → 浏览器画破图问号。所以「修过」和「没修」看起来一模一样。
               *
               * 正确优先级：**blob 一律丢弃**，只用已上传的本机路径重建。
               * （非 blob 的 http(s)/data URL 仍是稳定地址，可以复用。） */
              const staleBlob = typeof x.localUrl === 'string' && x.localUrl.startsWith('blob:')
              const reusableUrl = typeof x.localUrl === 'string' && x.localUrl !== '' && !staleBlob
                ? x.localUrl
                : undefined
              const localUrl = reusableUrl
                ?? (path !== undefined && path !== ''
                  ? `/hl/local-media?path=${encodeURIComponent(path)}`
                  : undefined)
              return {
                name: String(x.name ?? ''),
                size: typeof x.size === 'number' ? x.size : 0,
                uploading: false,
                ...(localUrl !== undefined ? { localUrl } : {}),
                ...(path !== undefined ? { path } : {}),
              }
            })
        }
        if (Array.isArray(snap.productImgs)) setProductImgs(rehydrateImages(snap.productImgs))
        if (Array.isArray(snap.characterImgs)) setCharacterImgs(rehydrateImages(snap.characterImgs))
        /* ⭐O555：恢复自定义上传展开态（旧快照没该字段：有照片且没选资产 → 视为自定义）。 */
        if (snap.extraDesc !== null && typeof snap.extraDesc === 'object' && !Array.isArray(snap.extraDesc)) setExtraDesc(snap.extraDesc as Record<string, string>)
        if (snap.extraImgs !== null && typeof snap.extraImgs === 'object' && !Array.isArray(snap.extraImgs)) {
          const ei = snap.extraImgs as Record<string, unknown>
          setExtraImgs({ accessory: rehydrateImages(ei.accessory), props: rehydrateImages(ei.props) })
        }
        if (snap.audioTrack === 'keep' || snap.audioTrack === 'calm' || snap.audioTrack === 'upbeat' || snap.audioTrack === 'focus' || snap.audioTrack === 'warm' || snap.audioTrack === 'custom') setAudioTrack(snap.audioTrack)
        if (snap.textMode === 'keep' || snap.textMode === 'rewrite' || snap.textMode === 'remove') setTextMode(snap.textMode)
        if (snap.effectMode === 'keep' || snap.effectMode === 'rewrite' || snap.effectMode === 'remove') setEffectMode(snap.effectMode)
        if (typeof snap.characterCustom === 'boolean') setCharacterCustom(snap.characterCustom)
        else if (Array.isArray(snap.characterImgs) && snap.characterImgs.length > 0
          && (snap.characterAsset === undefined || snap.characterAsset === null)) setCharacterCustom(true)
        if (Array.isArray(snap.wardrobeImgs)) setWardrobeImgs(rehydrateImages(snap.wardrobeImgs))
        if (Array.isArray(snap.sceneImgs)) setSceneImgs(rehydrateImages(snap.sceneImgs))
        if (snap.copyMode === 'keep' || snap.copyMode === 'rewrite' || snap.copyMode === 'keep_product' || snap.copyMode === 'full') setCopyMode(snap.copyMode)
        if (snap.voiceMode === 'keep' || snap.voiceMode === 'ai' || snap.voiceMode === 'asset') setVoiceMode(snap.voiceMode)
        if (snap.voiceAsset !== undefined && snap.voiceAsset !== null) setVoiceAsset(snap.voiceAsset as VoiceAssetRow)
        if (snap.characterAsset !== undefined && snap.characterAsset !== null) setCharacterAsset(snap.characterAsset as CharacterAssetRow)
        if (isVideoRatio(snap.ratio)) {
          setRatio(snap.ratio)
          ratioTouchedRef.current = snap.ratioTouched === true
        }
        if (snap.resolution === '480P' || snap.resolution === '768P' || snap.resolution === '1080P' || snap.resolution === '2K') setResolution(snap.resolution)
        if (typeof snap.voiceLanguage === 'string') setVoiceLanguage(snap.voiceLanguage)
        if (typeof snap.semanticDesc === 'string') setSemanticDesc(snap.semanticDesc)
        if (snap.semanticPlan !== undefined && snap.semanticPlan !== null) {
          /* ⭐O617/R1：旧快照里的方案可能是中文层/中文 copy.mode → 显示/映射前统一归一化。 */
          setSemanticPlan(normalizeSemanticPlanLite(snap.semanticPlan) as unknown as SemanticPlan)
        }
        if (typeof snap.copyDraft === 'string') {
          setCopyDraft(snap.copyDraft)
          /* O279：快照恢复的草案视为用户所有（可能是他改过的），轮询不得覆盖。 */
          if (snap.copyDraft.trim() !== '') userEditedCopyRef.current = true
          if (snap.copyDraft.trim() !== '' && initialCopyDraftRef.current === null) {
            initialCopyDraftRef.current = snap.copyDraft.trim()
          }
        }
        if (typeof snap.deliverable === 'string') setDeliverable(snap.deliverable)
        if (typeof snap.sourceVideo === 'string') setSourceVideo(snap.sourceVideo)
        if (Array.isArray(snap.posterSets)) setPosterSets(snap.posterSets as Array<{ title: string; cover: string; image?: string }>)
        /* O175j：瞬时屏中断的提示**优先于**快照里的旧 resultNote（后者是上一次
         * 成功步骤的说明，在这里会盖掉「没跑完」的关键信息）。
         * O175aq：这类「没跑完」也是**失败语义**，走 failureNote，不能污染 resultNote
         * （否则它会画在「拆解完成」/「完成了」屏上）。 */
        if (fellBackFromTransient) {
          setFailureNote('上次这一步没有跑完（中途中断），已回到上一个完成的步骤，请重新开始这一步。')
        } else {
          /* 兼容旧快照（没有 failureNote 字段）：旧版把失败文案写在 resultNote 里，
           * 回灌时若发现它是失败语义，就搬到 failureNote，不留在正向槽位。
           * 判据用前缀而不是 looksTechnical——这是**语义**分流，不是脱敏。 */
          const legacy = typeof snap.resultNote === 'string' ? snap.resultNote : ''
          const looksLikeFailure = /^(上次这一步没有跑完|生成这一步没能完成|这一步没能完成)/.test(legacy)
          if (looksLikeFailure) {
            setFailureNote(legacy)
            setResultNote('')
          } else if (legacy !== '') {
            setResultNote(legacy)
          }
          if (typeof snap.failureNote === 'string' && snap.failureNote !== '') setFailureNote(snap.failureNote)
        }
        /* O175ac/af：把失败阶段与时刻一并恢复，否则重开会话后失败屏
         * 又会退回默认的「拆解失败」文案（信息丢失）。 */
        if (snap.failedStage === 'analyze' || snap.failedStage === 'generate') setFailedStage(snap.failedStage)
        if (typeof snap.failedAt === 'number') setFailedAt(snap.failedAt)
        if (typeof snap.source === 'object' && snap.source !== null) setSource(snap.source as PickedFile)
        if (Array.isArray(snap.visited)) setVisited(snap.visited as Screen[])
        /* O175j：瞬时屏（analyzing/generating）**不恢复进度条**——引擎没在跑，
         * 任何百分比都是假的。其余屏没有进度条语义，也不需要 pct。
         * （两条分支做同一件事=清零，合并为一个条件，避免 sonarjs 判重复分支。） */
        if (fellBackFromTransient || snap.screen === 'generating' || snap.screen === 'analyzing') {
          setProg({ pct: 0, text: '' })
        }
        if (snap.generating === true && !fellBackFromTransient) setGenerating(true)
      } catch { /* 宿主未就绪/无快照 → 从第 1 步开始 */ }
      if (alive) setHydrated(true)
    })()
    return () => { alive = false }
  }, [sessionId, freshEntry])

  /* ══ O175 v29：向导快照——**每完成一步就落盘** ═════════════════════════════
   * 用户 1130 纠正（推翻 v22 的理解）：「我表达的是：**哪怕它完成了一步也要
   * 保存右侧的内容**。这样的话，我们测试的时候就会省点 token，不然每次都得
   * 从头开始。」
   *
   * 语义（三档，必须分清 —— 用户否决的是「填了一半也存」）：
   *   · **纯填表草稿**（还没派发、或派发了但该步没跑完）→ 不存；
   *   · **某一步真实跑完**（拆解 done / 文案草案已取回 / 已到结果页）→ 存；
   *   · 完成后继续改（回退改稿、重生成封面）→ 存，保持最新。
   *
   * 判据用「该步的执行结果是否已落盘」，不是「用户是否改过输入」：
   * `stepDone` = 有没有走过 ≥1 个需要引擎产出结果的屏。 */
  const [completedAt, setCompletedAt] = useState<string | null>(null)
  const stepDone = useMemo((): boolean => {
    /* 这些屏代表「引擎已经产出过东西」= 一步真的跑完了。 */
    const engineScreens: Screen[] = ['analyzeResult', 'analyzeFailed', 'copyPreview', 'result']
    if (visited.some(s => engineScreens.includes(s))) return true
    if (completedAt !== null) return true
    /* 有真实产物（原片/成片/文案草案）同样算一步完成。 */
    if (deliverable !== null || sourceVideo !== null || copyDraft.trim() !== '') return true
    /* ⭐⭐O265（2026-12-04 用户拍板）：「必须它运行过，所谓运行过，就是对话进行过；
     * 哪怕停止才记录，而不是所有的点开就记录。」
     *
     * 原判据要求「一步跑完」——但**运行中停止**（还停在 analyzing/generating
     * 瞬时屏）时一步都没跑完 → stepDone=false → 主动清快照 → 精确进度全丢。
     * 恢复端只能靠 workflow-state 兜底，显示「正在拆解 0%」的假进度
     * （1204 真机实测：拆解 18% 时停止 → 切回显示 0%）。
     *
     * 「派发过」= 对话真实运行过（dispatchedRef 已标 'analyze'/'generate'），
     * 与「纯填表」是两回事——O175b 用户否决的是「填了一半也存」，
     * 不是「跑了但中途停」。所以：派发过就存，停止不丢。
     *
     * 时序：派发时 goNext 会把瞬时屏推进 visited → 本 memo 因 visited
     * 变化重算 → 读到已置位的 ref → true → 落盘。 */
    if (dispatched !== null) return true
    return false
  }, [visited, completedAt, deliverable, sourceVideo, copyDraft, dispatched])
  const saveTimerRef = useRef<number | null>(null)
  const lastSavedRef = useRef('')
  useEffect(() => {
    if (!hydrated) return   // 恢复完成前不保存，防止用初始默认值覆盖真实快照
    /* 一步都没跑完（纯填表）→ 清掉旧快照，保持「草稿不落盘」的语义。 */
    if (!stepDone) {
      if (lastSavedRef.current === '') return
      lastSavedRef.current = ''
      void fetch('/hl/console-draft', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        /* ⭐O175ce（1202 全链审计）：宿主已改为 **merge 写**（防任何一方清掉别人的 key）。
         * 在 merge 语义下 `draft: {}` 是 no-op —— 旧快照会被静默留着，与「草稿不落盘」
         * 的意图相反。要撤掉自己的快照必须显式删 key：值是 `null` = 删除该 key。 */
        body: JSON.stringify({ session: sessionId, draft: { hlWizard: null } }),
      }).catch(() => { /* 宿主不可达：下次变更再试 */ })
      return
    }
    const snap: WizardSnapshot = {
      v: WIZ_SNAPSHOT_VERSION,
      screen,
      progressScreen,
      stepDone,
      /* 类型是 `string | undefined`；未完成时省略字段（而非写 null）。 */
      ...(completedAt !== null ? { completedAt } : {}),
      repMode,
      sourceMode,
      linkUrl,
      changes: { ...changes, characterMode },
      productName,
      productImgs,
      characterImgs,
      characterMode,
      wardrobeDesc,
      wardrobeImgs,
      characterAsset,
      characterCustom,
      extraDesc: extraDesc as Record<string, string>,
      extraImgs: extraImgs as unknown as Record<string, PickedFile[]>,
      audioTrack,
      textMode,
      effectMode,
      sceneImgs,
      copyMode,
      voiceMode,
      voiceAsset,
      ratio,
      ratioTouched: ratioTouchedRef.current,
      resolution,
      voiceLanguage,
      semanticDesc,
      semanticPlan,
      copyDraft,
      deliverable,
      sourceVideo,
      posterSets,
      /* O175aq：两个槽分开存——`resultNote` 只放正向内容，
       * `failureNote` 只放失败提示（旧快照只有 resultNote，恢复端会自动分流）。 */
      resultNote,
      failureNote,
      /* ⭐O175ac/af：失败阶段与失败时刻必须持久化——否则重开会话后
       * 失败屏又会退回默认的「拆解失败」文案（旧实现就是这样丢信息的）。 */
      ...(screen === 'analyzeFailed' ? { failedStage, ...(failedAt !== null ? { failedAt } : {}) } : {}),
      source,
      visited,
      /* ⭐O175j（1130 用户实测「剪辑百分百完毕了吗？」）：原来是**硬编码 100**，
       * 每次存盘都写 100%，与真实进度无关。改存真实 pct。
       * （恢复端已不再用 pct 显示瞬时屏进度，但记录真实值便于排查与将来复用。） */
      pct: Math.round(prog.pct),
      progText: prog.text,
      generating,
      savedAt: new Date().toISOString(),
    }
    /* ⭐O686（1226）：宿主 /hl/console-draft 是 merge 语义（值为 null 才删除旧 key），
     * 非失败屏仅省略字段会让旧失败留下的 failedStage 残留在 draft.hlWizard（实测 screen=result 仍带 failedStage=analyze）。 */
    if (screen !== 'analyzeFailed') {
      ;(snap as unknown as Record<string, unknown>).failedStage = null
      ;(snap as unknown as Record<string, unknown>).failedAt = null
    }
    const body = JSON.stringify(snap)
    if (body === lastSavedRef.current) return
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => {
      lastSavedRef.current = body
      void fetch('/hl/console-draft', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ session: sessionId, draft: { hlWizard: snap } }),
      }).catch(() => { /* 宿主不可达：下次变更再试 */ })
    }, 800)
    return () => { if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current) }
  }, [hydrated, sessionId, stepDone, completedAt, screen, repMode, sourceMode, linkUrl, changes, productName, productImgs,
    characterImgs, characterMode, wardrobeDesc, wardrobeImgs, characterAsset, characterCustom,
    extraDesc, extraImgs, audioTrack, textMode, effectMode, sceneImgs, copyMode, voiceMode, voiceAsset,
    ratio, resolution, voiceLanguage, semanticDesc, semanticPlan, copyDraft,
    deliverable, sourceVideo, posterSets, resultNote, failureNote, source, visited, prog, generating, failedStage, failedAt])

  /* ⭐O464：读任务目录的 physics_verdicts.json，把「要改哪些动作」列给用户看。
   * 读不到（还没判 / 没换产品）→ 清单为空，UI 整块不渲染（不占版面）。 */
  useEffect(() => {
    if (!hydrated) return
    let alive = true
    void fetch('/hl/physics-verdicts')
      .then(r => r.json())
      .then((d: { ok?: boolean; rows?: Array<{ shotId?: unknown; sentence?: unknown; rewriteTo?: unknown }> }) => {
        if (!alive || d?.ok !== true || !Array.isArray(d.rows)) return
        const rows = d.rows
          .map(r => ({
            shotId: typeof r.shotId === 'number' ? r.shotId : 0,
            sentence: typeof r.sentence === 'string' ? r.sentence : '',
            rewriteTo: typeof r.rewriteTo === 'string' ? r.rewriteTo : '',
          }))
          .filter(r => r.shotId > 0 && r.sentence !== '' && r.rewriteTo !== '')
        setPhysicsRewriteRows(rows)
      })
      .catch(() => { /* 宿主不在线：不显示清单，不阻塞 */ })
    return () => { alive = false }
  }, [hydrated])

  /* ══ O175 v21：到达过的屏记入 visited（回退导航的历史）═══ */
  useEffect(() => {
    if (!hydrated) return
    setVisited(prev => (prev[prev.length - 1] === screen ? prev : [...prev, screen]))
  }, [hydrated, screen])

  /* —— 任务派发 ——
   * O175 v27（1130 用户实测「怎么做着做着 APP 乱码了」——其实是提示词泄露）：
   *
   * v25 曾以为「改用输入框胶囊」就能藏住，**实测无效**：胶囊的 ref /
   * clipboardText 就是 prompt 全文，发送时 `codec.serialize` 原样展开进
   * user/message 正文——胶囊只隐藏**输入框**，消息气泡里照样是一大坨内部
   * 指令（实测 hasStarRule=true、hasChipLabel=false）。
   *
   * 唯一能真正隐藏的通道是 **heightlab-dispatch 注入层**：
   *   · 前端把任务全文 POST `/hl/wizard-task {session,label,prompt}` 落盘；
   *   · 宿主 `agent/pre-step` 读文件 → 作为 `plugin:heightlab-dispatch`
   *     消息注入（非 surface 事件 → 聊天界面不建节点，模型上下文照读）；
   *   · 前端只发**一句人话**（label），用户看到的就是正常的一句话。
   * 注入是一次性的（注入后删除，留 .last.json 供排查），所以每步都得写。 */
  const sendTask = async (text: string, label: string): Promise<void> => {
    try {
      await fetch('/hl/wizard-task', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label, prompt: text }),
      })
    } catch { /* 宿主不在线：仍发人话，模型会缺上下文——宁可显性失败也不要静默泄露 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: `请按「${label}」继续（任务参数已由右侧创作控制台下发）。` },
    }))
  }

  const dispatchAnalyze = (): void => {
    if (dispatchedRef.current === 'analyze') return
    /* O175：链接模式——用户没下载视频，交爆款复刻 Agent 下载/转写（含录屏甄别）。 */
    if (sourceMode === 'link') {
      const url = extractedLink
      if (url === null) return
      dispatchedRef.current = 'analyze'
      setDispatched('analyze')
      void sendTask([
        '【视频复刻 · 向导第一步：获取并拆解原片（链接模式）】',
        '⭐一切工作必须在当前会话执行——禁止调用 heightlab_new_chat 或任何新建/切换会话的工具（右侧向导盯的是本会话，换了会话=进度永久丢失）',
        `[用户未下载视频，粘贴的是分享文案，原文：${linkUrl.trim()}]`,
        `[提取到的视频链接：${url}]`,
        '- 由爆款复刻 Agent（章程 skill: heightlab-agent-baokuan-replication）路由。⛔禁止自行探测：拿到链接就直接调工具，不许先用 curl/WebFetch/终端解析短链、抓分享页、猜 API 域名——抖音风控下这些全部无效且极慢（用户实测实锤）。⭐抓取通道按固定次序：①首选=客户端浏览器通道（douyin_video_analysis，本机登录态直取；通道报未登录→提示用户扫码）；②兜底一=客户端复刻包（video_replication_pack，同样本机登录态，一步出文案+抽帧+分镜）；③兜底二=请用户直接上传视频文件（最稳）。任一步成功即停止，禁止继续试后续通道；每个通道的结果/失败原因都要在回复里说明',
        '- ⭐通道①结果必须如实区分并告知用户：「报未登录」→提示扫码（该弹窗会自动亮出）；「报 data-wall/风控扣留/空数据」→这是抖音风控扣留数据，**不是登录问题，登录态正常，禁止说「登录态为空/失效」**，通道已自动重试一次，仍失败按次序进下一通道或建议用户直接上传视频文件；「成功」→正常继续',
        '- 若原片是录屏：手机信号栏/状态栏/聊天界面等无关信息一律忽略，只以参考视频画面内容为准',
        '- 取得原片后执行视频复刻工作流的阶段1/2（拆解，抽帧密度每 0.5 秒一帧（瞬态动效高发，采样不足会漏））：摸清时长、分镜切点、脚本/口播文案、前 3 秒钩子结构、字幕与声音形态',
        '- ⭐⭐**动效清单（必须产出）**：对原片逐拍枚举所有**瞬态动效**（手势拖尾/文字卡片滑入滑出/光带扫过/重影闪白转场/数字滚动/水印/粒子特效），写进 scene_manifest 的 `effects` 数组 `[{"start":秒,"end":秒,"desc":"…"}]`；切段时切点不得落在任何动效窗口内（±0.5s 缓冲），避不开就并段',
        '- 只做获取与拆解，不生成任何画面；改造参数由向导后续步骤下发',
        '- ⭐开工第一件事先调 workflow_stage（template=视频复刻，stage=拆解，status=active）；拆解全部完成必须再调 workflow_stage（template=视频复刻，stage=拆解，status=done，detail=一句话摘要：时长/分镜数/钩子）——右侧向导轮询它驱动进度，漏调=用户界面卡死，此调用为硬性要求',
        '- ⭐若抓取或拆解失败：按通道次序兜底；全部通道失败后必须调 workflow_stage（template=视频复刻，stage=拆解，status=blocked，detail=失败原因+需要用户提供什么），并在回复里明确告知用户「请上传视频文件或重新登录」——失败必须显性上报，禁止假装成功',
      ].join('\n'), '视频复刻 · 拆解原片（链接）')
      return
    }
    if (source?.path === undefined) return
    dispatchedRef.current = 'analyze'
    setDispatched('analyze')
    void sendTask([
      '【视频复刻 · 向导第一步：拆解原片】',
      '⭐一切工作必须在当前会话执行——禁止调用 heightlab_new_chat 或任何新建/切换会话的工具（右侧向导盯的是本会话）',
      `[用户上传了一个视频，本地路径：${source.path}]`,
      /* ⭐O706/O707/O709（1226 dev k3.2-flash 真机拆解 12 分钟手搓 OCR 事故根修）：纯插入硬作业顺序，覆盖下方旧句歧义。 */
      '- ⭐⭐【拆解标准作业顺序 · 最高优先级（覆盖本消息旧句与工作区旧 AGENTS.md 冲突条目）】',
      '- A. 章程与技能：如需读 skill，只读 heightlab-studio-video-replication-v2；⛔ 禁止加载旧版 heightlab-video-replication（15 秒分段/分段静音/后期加配乐/每步停等确认已作废）；⛔ 忽略工作区 AGENTS.md 里「字数÷4.9 报 5/10/15 档、分段静音、分段禁 BGM」等通用口播规则（时长按实测原片，声音按媒体档案）。',
      '- B. 固定四步工具链（严禁跳步手搓）：① heightlab_video_frame_grid（本地出网格图+字幕证据带+本地帧）→ ② video_srt_extract（本地 ASR，同音错字用字幕证据带核对纠正）→ ③ heightlab_video_decompose（只取云端切点与镜头划分做参考——它在服务器执行，产物不在本地！）→ ④ 写 scene_manifest 成功落盘后再调 heightlab_replication_media_profile init（不要没写 manifest 就先 init 出 0 镜）。',
      '- C. ⛔ 三条铁禁：禁止用 bash/Python/Swift 自写帧差计算或编译 OCR 脚本；禁止用 find/bash 满盘搜 shot_xxx、shot_xxx_first.jpg 或其他目录的 subtitle-evidence（产物就在本任务目录 frames-grid/ 下）；禁止调 workflow 工具发 return null 空脚本占位（直接调工具本身）。',
      '- D. 看图与字段：优先用客户端自带 read_image 一次读「storyboard_grid.jpg 网格图 + 字幕证据带 band_*.jpg」直接看画面（不要先拿 image_analyze 逐张单帧问十几遍文字描述导致品类猜错）；写 scene_manifest 时字幕同时传每镜 subtitle 与顶层 subtitle_timeline（[{start,end,text}]）。',
      /* ⭐⭐O309（2026-12-06）：拆解也在全新会话执行——禁止把旧任务目录当本片产物 */
      '- ⛔ 本会话是全新任务：videos/replication/ 下任何**旧**任务目录（旧原片/旧 scene_manifest）都与本片无关，禁止直接拿来当本次拆解结果——必须对上面的路径实际跑 heightlab_video_decompose，产物以本次输出为准',
      /* ⭐⭐⭐O309 SUB-M2（2026-12-06 用户实测抓到「背景动效没复刻出来」）：
       * 瞬态动效（拖尾/滑入/光带/转场/数字变化）是再生成最容易丢的部分，
       * 且跨在切点上的动效会被切段直接切断（真机实锤：5s 重影转场正骑在切点上，两段都没画）。
       * 修法：拆解必须产出**动效清单**并让切点避开动效窗口。 */
      '- ⭐⭐**动效清单（必须产出，几何级细度）**：对原片逐拍枚举所有**瞬态动效**——手势拖尾、文字/卡片滑入滑出、',
      '  光带扫过、人物重影/闪白转场、数字滚动变化、水印、粒子特效等——写进 scene_manifest 的',
      '  `effects` 数组，每项五要素：`{"start":秒,"end":秒,"desc":"一句话描述",',
      '  "pos":"画面区域（如 右侧1/3、底部居中、左上角）","size":"大小占比（如 宽约1/4画面）",',
      '  "style":"颜色/字体/描边/底框等样式要点"}`；同时枚举**版式小字内容**（卡片上的数字/单位、',
      '  计时器数值、水印文字）逐字写入——小字漂移是再生成的高发丢失项；静态大元素不进这个清单',
      '- ⭐⭐**切点避让规则**：切段时切点不得落在任何动效窗口内（含前后 0.5s 缓冲）——',
      '  动效跨在拟切点上时，把切点移到动效结束之后（或开始之前），实在避不开就并段；',
      '  ⛔ 禁止把一个动效从中间切成两半分属两段',
      '⭐拆解首选工具：heightlab_video_decompose（rea-video 引擎，零 token、确定性、秒级）——',
      '  调用：heightlab_video_decompose(video_path="<上面的本地路径>", want_vlm=true)',
      '  返回：分镜切点 + 每镜制作方式（实拍/AI/数字人/3D/代码渲染）+ 复刻方案（production_plan）+ 人声/配乐/音效分轨',
      '  ⭐want_vlm=true 已默认带上：它用视觉模型复核「实拍还是 AI / 有没有人 / 在做什么」（按次计费但已切 deepseek-flash 直连，只查关键镜）',
      '  降级：仅当工具返回「服务未就绪/不可用」时，才用旧方法（模型读帧推理，抽帧密度每 0.5 秒一帧（瞬态动效高发，采样不足会漏））',
      '- 摸清原片时长、分镜切点、脚本/口播文案、前 3 秒钩子结构、字幕与声音形态',
      '- 只做拆解，不生成任何画面；改造参数由向导后续步骤下发',
      '- ⭐开工第一件事先调 workflow_stage（template=视频复刻，stage=拆解，status=active）；拆解全部完成必须再调 workflow_stage（template=视频复刻，stage=拆解，status=done，detail=一句话摘要：时长/分镜数/钩子）——右侧向导轮询它驱动进度，漏调=用户界面卡死，此调用为硬性要求',
      '- ⭐若抓取或拆解失败：按通道次序兜底；全部通道失败后必须调 workflow_stage（template=视频复刻，stage=拆解，status=blocked，detail=失败原因+需要用户提供什么），并在回复里明确告知用户「请上传视频文件或重新登录」——失败必须显性上报，禁止假装成功',
    ].join('\n'), '视频复刻 · 拆解原片（上传）')
  }

  /** ⭐O502：上传页「下一步」——先按视频内容查拆解缓存：
   *  命中 → 直接进「拆解完成」页（不派发模型、不重复分析）；
   *  未命中/连不上 → 正常派发拆解（旧流程不变）。 */
  const startAnalyzeFromUpload = async (): Promise<void> => {
    if (cacheChecking) return
    setCacheChecking(true)
    try {
      const path = source?.path
      if (sourceMode === 'upload' && path !== undefined && path !== '' && sessionId !== '') {
        try {
          const res = await fetch('/hl/analysis-cache', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ session: sessionId, path }),
          })
          const j = (await res.json()) as { ok?: boolean; hit?: boolean; detail?: string }
          if (j.ok === true && j.hit === true) {
            setFailureNote('')
            setFailedAt(null)
            setResultNote(typeof j.detail === 'string' && j.detail !== '' ? j.detail : '已复用上次的拆解结果。')
            goNext('analyzeResult')
            return
          }
        } catch { /* 缓存通道不可用 → 走正常拆解 */ }
      }
    } finally {
      setCacheChecking(false)
    }
    dispatchTimeRef.current = Date.now() - 5000
    dispatchAnalyze()
    goNext('analyzing')
  }

  const dispatchGenerate = (userRegenerate = false): void => {
    if (dispatchedRef.current === 'generate') return
    dispatchedRef.current = 'generate'
    setDispatched('generate')
    const markers: string[] = []
    /* ⭐O309：拆解结果（production_plan）直接作为复刻任务输入——
     * rea-video 的拆解已经给出了「该用什么模型、参考什么素材、每个镜头的分镜简报」，
     * 不需要模型重新推理。这是「拆解即任务」的核心。 */
    markers.push('⭐拆解结果（production_plan）已生成，直接作为复刻任务输入——')
    markers.push('  · 模型：minimax-h3（拆解已推荐，与我们的默认一致）')
    markers.push('  · 策略：keyframes（关键帧驱动，保留原片构图/景别/机位）')
    markers.push('  · 参考素材：原片关键帧（@图片1 等，拆解已标出）')
    markers.push('  · 分镜简报：每镜的景别/运镜/动作/时长（拆解已提取）')
    markers.push('  ⛔不要重新推理分镜——拆解结果已经是可执行的复刻任务，直接按它生成。')
    if (source?.path !== undefined) markers.push(`[用户上传了一个视频，本地路径：${source.path}]`)
    /* ⭐O563：用户选了复刻片段（非全片）→ 告知模型只做这一段；工具层已按选段自动给裁剪视图。 */
    if (trimDuration > 0 && trimEnd - trimStart < trimDuration - 0.05) {
      markers.push(`[用户已选择只复刻原片 ${trimStart.toFixed(2)}s–${trimEnd.toFixed(2)}s（时长 ${(trimEnd - trimStart).toFixed(2)}s）——只做这一段；镜头/分段/台词/字幕时间轴都已按选段前移从 0 起，切原片与抽帧一律用任务目录里的 source_trim.mp4]`)
    }
    /* ⭐O175v（1130 用户拍板「封面产品一定是我们视频里的产品」）：三类图必须**各自标注**。
     * 旧实现把产品/人物/场景混成一条「[用户上传了一张图片，本地路径：…]」，
     * 模型拿到一串无标签路径，根本分不清哪张是产品 → 参考图用错是必然结果。
     * 产品图还要先走 heightlab_product_normalize 做白底归一化（有代码门禁）。 */
    if (changes.product) {
      const productPaths = productImgs.map(f => f.path).filter((p): p is string => p !== undefined)
      if (productPaths.length > 0) {
        markers.push(`[用户上传了 ${productPaths.length} 张**产品**图——换产品用，必须先做白底归一化]`)
        for (const p of productPaths) markers.push(`  · 产品图：${p}`)
      }
    }
    for (const f of characterImgs) {
      if (f.path !== undefined) markers.push(`[用户上传了一张**人物**图片，本地路径：${f.path}]`)
    }
    /* ⭐O176e：选中的资产人物 —— 用**公网 URL** 交给生成工具
     * （`image_urls` / `video_urls` / `audio_urls`），不需要先下载到本地。
     * 选中资产时**忽略**上传的人物照片（UI 也已提示），避免两套参考互相打架。
     * ⭐O501：只换服装模式不使用人物资产（脸保持原片）。 */
    if (characterAsset !== null && characterNeedsFace) {
      const keepOrig = contractView.voice === 'keep_original'
      const usesCharVoice = contractView.voice === 'character_voice'
      markers.push(`[用户从资产库选择了一个**人物资产**「${characterAsset.name}」——换人物用（${characterMode === 'full_person' ? '换整个人' : '换脸'}）]`)
      if (characterAsset.videoUrl !== null) markers.push(`  · 人物参考视频（形象参考）：${characterAsset.videoUrl}`)
      /* ⭐O536：只有契约声音层=人物原声（character_voice）才把人物音色当参考；
       * 用户显式改选了独立克隆音色（tts → voice_studio）或 AI 人声时，⛔ 不推人物音色（否则两条音色参考互相打架）。 */
      if (usesCharVoice && characterAsset.audioUrl !== null) markers.push(`  · 人物参考声音（同一段视频里的音色）：${characterAsset.audioUrl}`)
      if (keepOrig) markers.push('  · ⛔ 本次保留原片音轨 → 不使用人物声音（不要传 audio_urls）')
      for (const f of characterAsset.frameUrls) markers.push(`  · 人物关键帧：${f}`)
    }
    for (const f of wardrobeImgs) {
      if (f.path !== undefined) markers.push(`[用户上传了一张**服装**参考图，本地路径：${f.path}]`)
    }
    if (characterNeedsWardrobe && wardrobeDesc.trim() !== '') {
      markers.push(`[用户指定的**目标服装**：${wardrobeDesc.trim()}]`)
    }
    for (const f of sceneImgs) {
      if (f.path !== undefined) markers.push(`[用户上传了一张**场景**图片，本地路径：${f.path}]`)
    }
    /* ⭐O557（1219）：更多可换元素（默认折叠/默认不选）。只有勾选且填了内容才下发指令。 */
    for (const [slot, label] of [['accessory', '配饰'], ['props', '道具']] as const) {
      for (const f of extraImgs[slot] ?? []) {
        if (f.path !== undefined) markers.push(`[用户上传了一张**${label}**图片，本地路径：${f.path}]`)
      }
      const d = (extraDesc[slot] ?? '').trim()
      if (d !== '') markers.push(`[用户指定的**目标${label}**：${d}]`)
    }
    if (changes.light && (extraDesc.light ?? '').trim() !== '') {
      markers.push(`[用户要求更换**光线色调**：${(extraDesc.light ?? '').trim()}]`)
    }
    if (changes.action && (extraDesc.action ?? '').trim() !== '') {
      markers.push(`[用户要求更换**动作/表演**：${(extraDesc.action ?? '').trim()}]`)
    }
    if (changes.camera && (extraDesc.camera ?? '').trim() !== '') {
      markers.push(`[用户要求更换**镜头/节奏**：${(extraDesc.camera ?? '').trim()}]`)
    }
    if (changes.text) {
      markers.push(`[用户要求处理**字幕/花字**：模式=${textMode}${textMode === 'rewrite' && (extraDesc.text ?? '').trim() !== '' ? `；新内容：${(extraDesc.text ?? '').trim()}` : ''}${textMode === 'remove' ? '（成片不要保留原片字幕/花字）' : ''}]`)
    }
    if (changes.effect) {
      markers.push(`[用户要求处理**动效/转场**：模式=${effectMode}${effectMode === 'rewrite' && (extraDesc.effect ?? '').trim() !== '' ? `；新内容：${(extraDesc.effect ?? '').trim()}` : ''}${effectMode === 'remove' ? '（成片不要保留原片动效/转场）' : ''}]`)
    }
    if (changes.audio && audioTrack !== 'keep') {
      markers.push(`[用户要求更换**背景配乐**：${audioTrack}]`)
    }
    const req: string[] = []
    if (changes.product && productName.trim() !== '') req.push(`- 替换产品：${productName.trim()}`)
    /* ⭐O175v：换产品时先归一化再生成（用户 1130 拍板）。写成**硬令+说明原因**，
     * 让模型理解为什么不能直接用原图；不理解的令会被绕过。 */
    /* O673（1226）：预检放行后，把生成工具三道扣费前硬闸（清单签名/产品白底图/暴露清点/多造型 look_refs）
     * 在派发指令里一次性写清开工顺序，模型按序执行一次到位，不靠撞报错补救。 */
    req.push(
      '- ⭐开工先核对分镜清单与台词签名：先读任务目录 `scene_manifest.json`；若它不存在、非 schema 2 或未带工具签名/证据链不齐，',
      '  立即重新调用 `heightlab_scene_manifest`（提交逐镜完整内容）生成带签名的新清单（旧分段方案会自动保留，⛔禁止手写改清单文件）；',
      '  若口播台词时间轴缺失且需要台词对齐，先调 `video_srt_extract` 补齐签名 ASR。',
    )
    if (changes.product && productImgs.length > 0) {
      req.push(
        '- ⭐换产品前置步骤（硬性，不做则生成工具会拦）：先调 `heightlab_product_normalize`',
        `  （product_name="${productName.trim() || '新品'}"，images=上面列出的全部产品图路径，默认像素级抠图+无损裁剪，不传 mode=redraw），`,
        '  返回里的「原图无损裁剪 cleanCropPath」是外观主参考（100% 原图像素、细环与颜色零重绘），抠图白底放辅助后位，image_paths 里产品参考永远在前。',
        '  若用户原图本身是干净实拍（无促销价格/水印/箭头/截图按钮）也可直接一起传；⛔带促销文字或 UI 的原图请用无损裁剪替代，不要裸传。',
        '  只按原图真实拍到的视角出参考、不编造未拍到的假视角；用户无法补拍时按已拍视角配色与材质延续并在交付说明，不反复逼用户补拍。',
        '- ⭐换产品第二前置（硬性）：白底图就绪后调 `heightlab_product_exposure`',
        '  （product="' + (productName.trim() || '新产品') + '" 的关键外观一句话；并显式传 replacement_scope：换手机壳/保护套/钢化膜/表带等配件本身传 "accessory"（⛔ 不要把「换整个手机壳」传成 whole_product），只有换整台手机/整瓶饮料等宿主整机本身才传 "whole_product"），产出产品特征清点清单，',
        '  供编译器区分原片特征哪些换/哪些禁/哪些保留（重复调用自动复用不重复扣费）。',
      )
    }
    /* 修复旧死条件 把 contractView.wardrobe 不等于 replace 当条件（full_person 时 wardrobe 恒为 replace）：full_person 一律提醒多造型前置检查 */
    if (contractView.character === 'replace' && characterMode === 'full_person') {
      req.push(
        '- ⭐换整个人前置检查：先查看 `scene_manifest.json` 是否为「换装多造型片」（原片含多套不同服装造型且未显式改服装）；',
        '  若是，先调 `heightlab_look_refs`（传 task_dir=当前任务目录）生成各套造型的参考图，再开始逐段生成',
        '  （单造型、非换装片时无需调用此工具；指定服装请用「只换服装」模式）。',
        '  ⛔成本保护（历史正面大脸主角素材身份锚定强易不换脸）：多造型 lookMode 路径请**先只生成第 1 段作为小样**，',
        '  确认人物脸已成功替换后，再批量生成剩余段；小样脸未换成功时停止批量提交并向用户说明备选方案，不要整批重做烧积分。',
      )
    }
    /* ⭐O175z/y：换产品时**禁止**说「保留原片文案」——那句话会让模型逐字照抄
     * 竞品品牌名与原产品独有卖点（实测事故见 requestCopyDraft 注释）。
     * 换产品一律要求「结构保留、内容替换」。 */
    if (sourceFacts.known === true && !sourceFacts.hasSubtitle) {
      /* ⭐O499（1215 实测）：原片无字幕时 scene.subtitle 可能写成字符串 "none" ——
       * 那是占位符，不是字幕。⛔ 不要把它当台词画进画面。 */
      req.push('- 字幕：本片原片**无字幕**——⛔ 不要把任何文字/字幕/占位符（如 none）写进 prompt，⛔ 不要让 H3 画任何字。')
    }
    if (contractView.copy === 'none') {
      /* ⭐⭐O498：原片无口播（bgm_only/silent）→ 契约 copy=none：
       * ⛔ 不起草任何文案、⛔ 不把任何文字写进 prompt、⛔ 不做口播/口型/TTS。 */
      req.push('- 文案：**本片原片无口播台词（纯 BGM/展示片）——没有任何文案，也不要起草/生成/使用任何文案**。')
      req.push('  ⛔ 不要索取文案草案，不要把台词或字幕写进 prompt，不要生成任何新人声。')
    } else if (contractView.copy === 'rewrite') {
      if (changes.product) {
        req.push('- 文案：**保留原片的叙事结构，但内容必须按新产品重写**——')
        req.push('  ⛔原片品牌名/产品名一律不得出现在成片口播里（原片品牌是对标对象，不是我们的品牌）；')
        req.push('  ⛔原产品独有成分/参数/卖点若新产品不具备，必须删除或替换为新产品真实卖点。')
      } else {
        if (copyMode === 'full') {
          req.push('- 文案：全部重写（⭐rea-video match 模式：叙事骨架照抄 + 镜头语言照抄 + 内容全部换新）')
          req.push('  · 保留：叙事骨架（hook→context→info→proof→turn 的节拍顺序与时长分配）')
          req.push('  · 保留：镜头语言（每镜的景别/运镜/主体位置，拆解已提取）')
          req.push('  · 保留：钩子（hook）与转折（turn）——爆款的灵魂，不换')
          req.push('  · 重写：信息（info）与证据（proof）——按新产品/新方向重写')
          req.push('  ⛔不是让模型自由发挥——是按原片的配方，换一批原料重新做一遍。')
        } else {
          req.push('- 文案：按原片结构重写（钩子保留，内容按用户修改/新产品重写）')
        }
      }
    } else {
      /* copy === 'keep'：有口播且用户选保留原片文案（换人物/换场景/什么都不改） */
      req.push('- 文案：保留原片文案（本片不换产品，同款）')
    }
    /* O175 v12：用户在文案预览屏确认（可编辑）的草案是最终口播稿——优先级
     * 高于上面的文案模式行，模型必须逐字使用。⭐O498：无口播原片永不下发文案。 */
    if (contractView.copy !== 'none' && copyDraft.trim() !== '') {
      req.push('- ⭐文案定稿（用户在向导确认，逐字使用，禁止改写）：')
      for (const line of stripCopyReplacementNotes(copyDraft).split('\n')) req.push(`  ${line}`)
    }
    /* O175 v16：声音三档（用户实测「每一步都该有选项」）。语义互斥，模型严格照做；
     * 并加**禁系统 TTS 硬令**——1130 真机实测中 TTS 失败后模型擅自用 macOS
     * `say -v Tingting` 冒充配音，成片是人造机器音却汇报「自检通过」。 */
    const voiceHardRule = '- ⛔声音红线：禁止用系统 TTS（macOS 的 say 命令 / 系统语音 / 本地朗读工具）合成配音冒充人声。人声只能来自①原片音轨，或②voice_studio 的 TTS（资产声音必须带 voice_reference）。若 TTS 调用失败：**立即停止并如实报 surfacing 错误**（workflow_stage blocked + 明确告知可在向导「声音」里改选「保留原片原声」），绝不许静默降级。'
    /* ⭐⭐⭐O176g（1202 用户实测）：**选了人物资产时，声音来自人物本身**。
     *
     * 用户原话：「他要根据我们保存的人物资产来生成……H3 是支持的。
     *   既然他既能用我的声音，又能用我的形象，那我还要原片的音轨干什么？」
     *
     * 所以三条分支的顺序是：**先看有没有人物资产**（它自带形象+声音），
     * 再看用户显式选的 voiceMode。否则会出现「选了我的人物，却用原片
     * （竞品）的嗓子」这种自相矛盾。
     *
     * H3 的用法（用户实测过：能精确念稿）：把**台词的逐字原文**写进 prompt，
     * 同时传 `video_urls`（人物视频，形象+口型参考）/ `audio_urls`（人物音色）。
     * ⛔ 不要再让模型去调 voice_studio 合成一条独立音轨——那是「人物没声音」
     *   的降级路径，会让口型和声音两条链分开、极易错位。 */
    /* ⭐⭐O309 P0（2026-12-06 用户实测「换了人脸但声音没换，口型对不上，不是百分百复刻」）：
     * **换人物必须连带换声音**——人脸换了、声音还是原片那个人的，嘴型必然对不上。
     * 三档声音来源（资产人物自带 / AI 生成 / 用户录音），都不选则拒绝生成。 */
    /* ⭐⭐O498（1215 用户实测「只换人物 + 保留原片声音 + 无文案」→ 声音被换成人物自带声音、
     * 派发文本自相矛盾）：**声音由契约决定（contractView.voice），⛔ 不再按「选了人物资产」
     * 无条件用人物声音**。
     *   · 原片无口播（bgm_only/silent）→ 固定「保留原片音轨（BGM/环境音）」，
     *     ⛔ 不生成任何新人声、⛔ 不附加人物声音、⛔ 不用系统 TTS、voice=original。
     *   · 有口播 + 保留原声 → 保留原声（文案未变合法）。
     *   · 有口播 + 换声音（UI 选了人物/资产声音）→ 才用人物/资产声音 + voice=segment/file。
     * 换人物本身只是换脸：服装/动作/镜头/节奏全部保持原片。 */
    const voiceLayer = contractView.voice
    const voiceIsCharacter = voiceLayer === 'character_voice' && hasSpeech
    if (voiceLayer !== 'keep_original' && changes.character && voiceMode === 'asset' && characterAsset === null && voiceAsset === null) {
      req.push('- ⛔ 用户选择了「用我的资产声音」但还没选具体声音资产——请停止并提示用户去「选声音」屏选一个声音。')
    }
    const modeBrief = characterMode === 'wardrobe_only'
      ? '只换服装（脸/发型/肤色/手部保持原片）'
      : characterMode === 'face_wardrobe'
        ? '换脸+换服装（动作/镜头保持原片）'
        : characterMode === 'full_person'
          ? '换整个人（脸/发型/肤色/手部/身材/服装配饰全部以人物参考为准）'
          : '只换脸（脸/发型换成参考人物，服装配饰/动作/镜头保持原片）'
    const characterSwapLine = contractView.character === 'replace' || (changes.character && characterMode === 'wardrobe_only')
      ? (characterMode === 'wardrobe_only'
        ? '- ⭐本次只换服装：**不要传 character_swap**（不换脸）；服装走 wardrobe_swap（见下）。'
        : characterAsset !== null
          ? `- ⭐换人物（${modeBrief}，用户已选资产人物「${characterAsset.name}」）：每段生成**必须传 character_swap**（只写人物本身，`
            + `例：「必须把视频里的人物换成参考图中的人物「${characterAsset.name}」：脸必须换成参考图里的人，不是保持原人物${characterMode === 'full_person' ? '；发型/肤色/手部/服装也以参考图为准' : ''}」），`
            + '并把下列**人物参考**原样传参：'
            + (repMode === 'pixel'
              ? ' 人物关键帧 `image_urls=[3 张人物关键帧]`（换脸只认参考图；人物克隆视频在像素复刻下会被自动丢弃，不必传）'
              : (characterAsset.videoUrl !== null ? ' video_urls（人物参考视频）' : ' 人物关键帧 image_urls'))
            + '；⛔ 不要附加人物克隆视频（attach_pref_assets=false）；'
            + (characterMode === 'face_wardrobe'
              ? '⛔ **换脸+换服装**：脸（含发型）换成参考人物，服装配饰按 wardrobe_swap 换；动作、镜头、节奏保持原片。'
              : characterMode === 'full_person'
                ? '⛔ **换整个人**：脸、发型、肤色、手部、身材、服装配饰全部以人物参考为准；动作、镜头、节奏保持原片。'
                : '⛔ **换人物只换脸**：服装、配饰、动作、镜头、节奏全部保持原片，⛔ 不换装。')
            + '⛔ **原片首/末帧不得作为参考**：换人物时上一段接力只能用「生成段的末帧」（*_gen_last.png，已换脸），'
            + '⛔ 不能用原片分段的末帧 `segs/seg_01-lastframe.png`（上面是原片那张脸，会把原脸带回来）。'
          : `- ⭐换人物（${modeBrief}）：每段生成**必须传 character_swap**（只写人物本身，例：「必须把视频里的人物换成参考图中的人物：脸必须换成参考图里的人，不是保持原人物${characterMode === 'full_person' ? '；发型/肤色/手部/服装也以参考图为准' : ''}」）；`
            + (characterMode === 'face_wardrobe'
              ? '⛔ 换脸+换服装：服装配饰按 wardrobe_swap 换；动作、镜头、节奏保持原片；'
              : characterMode === 'full_person'
                ? '⛔ 换整个人：脸、发型、肤色、手部、身材、服装配饰全部以人物参考为准；动作、镜头、节奏保持原片；'
                : '⛔ 换人物只换脸：服装、配饰、动作、镜头、节奏全部保持原片，⛔ 不换装；')
            + '⛔ 原片分段的末帧（`seg_*` 抽帧）不得作为下一段参考（会把原脸带回来），只能用生成段末帧。')
      : ''
    /* ⭐O533：换场景层——此前向导有「换场景」但派发从不提 scene_swap（工具也没有入口）→ 选了等于没选。 */
    const sceneSwapLine = contractView.scene === 'replace'
      ? '- ⭐换场景：每段生成**必须传 scene_swap**（只写目标场景本身：空间/材质/陈设/光线氛围，按用户上传的场景图描述）；'
        + `⛔ scene_swap 里不要写人物/外观/动作/机位/运镜/字幕/台词；并把场景参考图按 image_urls 传参${sceneImgs.length > 0 ? '（用户已上传场景参考图）' : '（⚠️ 未检测到场景参考图，请提示用户先上传）'}。`
      : ''
    /* ⭐O555/P0-3：服装能力的依据 = 描述 **或** 服装参考图（两条人物参考路径——资产人物/自定义上传——都走同一句）。 */
    const hasWardrobeRef = wardrobeDesc.trim() !== '' || wardrobeImgs.length > 0
    /* 统一口径：full_person 服装随人物参考图（与工具 Plan 层一致），不再同时发「以人物参考为准」与「传 wardrobe_swap 覆盖」两句矛盾指令 */
    const wardrobeSwapLine = contractView.character === 'replace' && characterMode === 'full_person'
      ? '- ⭐换整个人服装口径：服装配饰以人物参考图为准，⛔ 不要传 wardrobe_swap（工具在换整个人下以人物参考图服装为准）。若用户想穿指定服装，请提示其改用「只换服装」模式，或换用人物穿该套服装的参考图。'
      : contractView.wardrobe === 'replace' && hasWardrobeRef
        ? `- ⭐换服装（${modeBrief}）：每段生成**必须传 wardrobe_swap**（只写服装本身：款式/颜色/材质/版型/配饰`
          + (wardrobeDesc.trim() !== '' ? `；用户指定：${wardrobeDesc.trim()}` : '；按服装参考图描述')
          + `）${wardrobeImgs.length > 0 ? '，并把服装参考图按 image_paths 传参' : ''}；`
          + '⛔ wardrobe_swap 里不要写脸/发型/动作/镜头/台词，⛔ 不要写「参考视频」。'
          + (characterMode === 'wardrobe_only'
            ? '⛔ 只换服装：脸/五官/发型/肤色/手部保持原片，⛔ 不换脸。'
            : '⛔ 脸换成参考人物 + 服装配饰换成目标服装；发型/肤色/手部保持原片。')
      : ''
    const voiceLine = voiceLayer === 'keep_original'
      ? hasSpeech
        ? `- 语音：**保留原片原声**——直接把原片音轨（source.mp4 的 audio stream）复用到成片，**不要生成任何新的人声**、不要调 TTS、不要用系统 say 命令；合成调 heightlab_video_assemble 时传 voice=original、voice_source=<原片路径>；⛔ 不要附加人物声音（attach_pref_voice=false）。${voiceHardRule}`
        : `- 语音：**保留原片音轨（原片无口播：BGM / 环境音）**——直接把原片音轨（source.mp4 的 audio stream）复用到成片，**不要生成任何新人声/口播/TTS**、不要用系统 say 命令；合成调 heightlab_video_assemble 时传 voice=original、voice_source=<原片路径>；⛔ 不要附加人物声音（attach_pref_voice=false）、⛔ 不要用人物资产自带声音。${voiceHardRule}`
      : voiceIsCharacter
        ? characterAsset !== null
          ? `- 语音：**用人物资产自带的声音**（「${characterAsset.name}」）——`
            + '把台词的逐字原文写进每段 prompt（他对着镜头说：「<台词>」），'
            + `H3 会按 ${characterAsset.videoUrl !== null ? 'video_urls 里的人物视频' : '人物参考帧'}生成对口型画面，`
            + `${characterAsset.audioUrl !== null ? 'audio_urls 里的人物音色锁定嗓音' : '声音以 prompt 里的台词为准'}。`
            + '⛔ 不要再用原片（source.mp4）的音轨——那是别人的声音；'
            + '⛔ 也不要去调 voice_studio 单独合成音轨再拼接（会与口型脱节）。'
            + '⛔ 合成时 `heightlab_video_assemble` **必须传 voice=segment**'
            + '（保留每段自身的音轨，即人物逐段说出来的声音）；'
            + '⛔ 绝不能用 voice=original（会盖上原片别人的声音）或 voice=none（会把人物声音静音）。'
          : voiceAsset !== null && voiceAsset.isCharacterVoice === true && typeof voiceAsset.audioUrl === 'string' && voiceAsset.audioUrl !== ''
            ? `- 语音：**用我的资产声音**——${characterVoiceDirective(voiceAsset.name, voiceAsset.audioUrl)}${voiceHardRule}`
            : voiceAsset !== null
              ? `- 语音：**用我的资产声音**——调用 voice_studio（action=synthesize）按「文案定稿」逐句合成，voice_reference=${voiceAsset.id}（音色「${voiceAsset.name}」）；合成后与画面拼接对齐原片时长。${voiceHardRule}`
              : `- 语音：**用人物自带的声音**——把台词的逐字原文写进每段 prompt，并传人物声音参考（audio_urls）；合成时 heightlab_video_assemble 传 voice=segment。${voiceHardRule}`
        : (voiceMode === 'asset' && voiceAsset !== null
          ? `- 语音：**用我的资产声音**——调用 voice_studio（action=synthesize）按「文案定稿」逐句合成，voice_reference=${voiceAsset.id}（音色「${voiceAsset.name}」）；合成后与画面拼接对齐原片时长。${voiceHardRule}`
          : `- 语音：**AI 生成人声（默认合成音）**——调用 voice_studio（action=synthesize，text=文案定稿逐字内容，use_default_voice=true）合成默认音色新配音。工具成功时会落盘并在返回里给出「本地音频路径（audio_path）」和 ✅ 成功标志（⛔ 不要因为没有 voice_reference 就停手或去确认克隆音色）。拿到本地音频路径后用于合成：调 heightlab_video_assemble 传 voice="file"、audio_path=该本地路径（若分了多段视频，先用 ffmpeg concat 将各段配音按序拼成整条 mp3 再传 audio_path），⛔ 不要盖回原片别人的原声。${voiceHardRule}`)
    const PIXEL_SUBTITLE_DIRECT_LINES: string[] = [

      /* ⭐⭐⭐O309 SUB-M2（2026-12-06 用户实拍裁决「H3 直出复刻字幕比烧录好」）：
           * 像素复刻模式下，参考视频帧里**本来就带着**原片字幕（画面的一部分）——
           * H3 是照帧复刻不是凭空渲染，所以直出字幕保真度远高于后期烧录
           * （真机实锤：段2 H3 原生字幕连「白字+粉色关键词」双色样式都和原片一致；
           * 而烧录版单色细描边还带「.」前缀，明显更差）。
           * 新口径：**字幕=版式层的一部分，逐字复刻，H3 直出；烧录只做兜底。**
           * 「学它的打法」模式不受影响（画面全新，本就要烧新字幕）。 */
      '- ⭐⭐⭐字幕（像素复刻专用 · 直出复刻硬令）：**画面内所有文字——含底部硬字幕、大字标题、',
      '  卡片小字、水印——必须与参考视频逐字一致**（含样式/颜色/位置），有就原样复刻，',
      '  不得增删改写；prompt 里**不要写「画面无字幕」**（那是旧口径，会让 H3 抹掉原片字幕）；',
      '  · 卡片/计时器上的**小字数字也逐字保持**（播放量、用时计时器等数字禁止改写）；',
      '  · ⭐**动效逐项点名（带几何锚定）**：manifest `effects[]` 里落在本段时间窗内的动效，',
      '    逐条写进 prompt 要求复现，且**必须带上该条的 pos/size/style 锚**（位置区域/大小占比/样式要点',
      '    与原片一致，不是「有就行」）——瞬态动效是再生成最容易丢和漂的部分，点名+几何锚是保真手段；',
      '  · ⭐**台词读音规则（拉丁/数字逐字母）**：台词中的拉丁字母缩写（AE/AI/OC/UGC 等）在 prompt 里',
      '    用连字符逐字母标注（「AE」写「A-E」），并明确要求 H3 逐字母读出，⛔ 禁止连读成别的词',
      '    （真机实锤：「没开 AE」被读成「没开 AI」）；数字串同理（「0.4s」读「零点四秒」）；',
      '    交付 ASR 验收必须**专项核对缩写读音**与原片一致——不符如实记录，⛔ 不自动重跑；',
      '  · ⭐⭐**时长必须留余量，不许压缩台词**（2026-12-06 用户实报：成片 5.175s vs 原片 5.441s，',
      '    台词被压 4.9% → 关键词丢字；字幕也因压缩跑在语音前面）：',
      '    - 调 `heightlab_video_generate` 时 **`duration` 传 `ceil(本段秒数)`**，',
      '      ⛔ 不要传更小档——预算不足必然吞字；工具支持 4-15 任意整数。',
      '    - 成片时长应 ≥ 本段时长；若短了 → 说明被压缩，**必须按上述重传**，不许交付。',
      /* ⭐⭐⭐O309 SUB-M2 烧录降级为兜底（2026-12-06 用户裁决）：
           * 仅当某段成片**没有复刻出**原片字幕时才对该段补烧；H3 已带字幕的段⛔禁止二次烧录。 */
      '  · ⭐⭐字幕兜底烧录（仅当某段成片字幕带**确实没有**复刻出原片字幕时，对该段单独执行）：',
      '    - 先核对：逐段抽帧看字幕带——原片有字幕而该段没有 → 才允许补烧该段；',
      '      H3 已复刻出字幕的段 ⛔ **禁止二次烧录**（真机实锤：烧录版劣于 H3 原生版）；',
      '    - 文本源：拆解产物字幕表/subtitle.srt **逐字**，⛔ 禁止改写润色；',
      '      ⛔ 每行先 strip 行首标点（. 。 、）——上次烧录带出「.」前缀被用户点名；',
      '    - 时间轴：用该段成片 ASR 验收的逐句起止区间（实际语音锚点），⛔ 不按原片时间等比缩放；',
      '    - 样式：**必须先从原片帧采样**字幕样式（位置比例/字号比例/颜色/描边/加粗/底框），',
      '      映射为 assemble 的 subtitle_style（outline=描边px÷字号px）；样式拿不准就截原片字幕帧对照；',
      '    - ⛔ 原片无硬字幕或用户字幕设置=关闭 → 保持干净交付，不得画蛇添足。',
      /* ⭐⭐⭐O471（2026-12-14 用户令：把「多候选择优」整条删除）：
           * 用户原话：「应该在生成之前就要定好，然后才能生成，而不是生成之后再去重新生成修改。
           *   如果生成前所有东西都定好了，生成之后还是有问题，重新生成是允许的，
           *   但这只能作为兜底方案。」
           *
           * ## 为什么删（1214 实测代价）
           * 那条规则要求「每段 2 个候选 + 允许补跑 1 次」，实测一次 18.8 秒的片
           * 提交了 **19 次**（真正成功提交 11 次），是必需量的 2.75 倍。
           * 更关键的是它把「重跑」从**兜底**变成了**常规流程**——
           * 那就等于承认"生成前没定死，靠多试几次赌出来"，方向完全反了。
           *
           * ## 现在的原则
           * · 每段**先一次做对**（所有设置都在生成前定死：文案/时间轴/动作/字幕策略/产品特征处置）
           * · `heightlab_video_compare` 仍然调，但**只用于验收**，不再是"挑一个"的裁判
           * · 只有验收不通过才重跑**那一段**（兜底），且重跑必须说明具体哪项不过
           * ⛔ 不许再引入"多候选""每段 N 次"这类规则。 */
      '  · ⭐⭐⭐**一次成片，一次 OK（O508 用户铁律）**：每段只提交 1 次，⛔ 绝不自动重跑。',
      '    · ⭐O683（用户三原则，取代旧 O538 自动重提）：能出片不限制；内部质检有瑕疵也照常完成全部段落并合成成片交付，⛔ 禁止自动重提（工具层不会因质量分/质检未过静默重跑）；内部质检/审核结论不向用户展示，只有用户明确说「重做这一段」时才传 user_requested_regenerate:true 重做该段 1 次（每段最多 1 次）。',
      '    · 生成前必须已定死：文案定稿 / 逐句时间轴 / 动作 / 字幕策略 / 产品特征处置——缺一项不许生成；',
      '    · 生成后调 `heightlab_video_compare` 是**验收打分**（不是挑最好的一个）；',
      '    · ⛔ **即使内部验收不通过（对齐分 < 80 或有明确缺陷）也直接交付结果**；验收/质检结论属内部记录，⛔ 不得向用户展示或复述任何审核标签、评分、红黄绿/标红/合格或不合格等字样，用户侧只交付成片与必要产品说明；',
      '    · ⛔ 绝不许自作主张重跑 / 换提示词再提交一次（生成守卫按段记账：同段第 2 次必须用户明确说「重做这一段」后由用户确认触发并传 user_requested_regenerate:true，每段最多重做 1 次）；',
      '    · ⛔ 禁止"为了保险多生成几个挑一个"——那是拿额度赌，不是做流程。',
      '  · ⭐⭐交付自检（逐段，缺一不可）：① **先调 `heightlab_video_compare` 出分**（不许只靠人工帧检），',
      '    再按 manifest `effects[]` 逐项核对——每项在其时间窗内抽帧验证**在位 + 位置/大小/样式与锚一致**，',
      '    缺失或漂移 → 如实记录在内部即可（⛔ 不自动重跑；⛔ 不向用户展示质检/不合格/标红等审核字样；用户明确要求重做时才传 user_requested_regenerate:true 重做该段 1 次）；',
      '    ② 字幕带逐段核对（原片有→成片有且逐字；样式对照原片帧）；',
      '    ③ 版式小字逐字（卡片数字/计时器/水印）；④ **缩写读音核对**（台词中拉丁缩写与原片读音一致）；',
      '    ⑤ 基线六项（人脸/台词/版式/圆窗/字幕行为/时长画幅）。',
    ]
    const PIXEL_LAYOUT_CONTRACT_LINES: string[] = [

      '- 复刻方式：像素复刻（1:1 主体替换）——**rea-video 的 V2V 编辑方法论**：',
      '  · 分段与参考视频：一镜到底（无真硬切）且总时长 ≤15s 优先整段一次生成（video_paths 直接传完整原片，duration 取覆盖原片时长的整数档如 8s，不拆两段不接末帧）；有真硬切需拆段时按 seg_plan 方案并用工具切段保留音轨（禁手写 ffmpeg -an），video_paths 传对应原片段',
      '  · 参考顺序与接力约束：image_paths 里产品参考（无损裁剪优先）永远排第一，⛔ 禁止把上一段末帧放在 image_paths 第 1 位；只有连续同一镜头且上一段产品已换对时才衔接末帧（跨硬切或上段产品未换对时绝不传上段末帧防串色）；换人物时⛔ 不许用原片分段的末帧（带原脸）',
      '  · ⭐**只替换用户勾选的图层**（人物/产品/场景，见下方 markers），其余全部保留：',
      '    - 保留：动作、表情、口型、手势',
      '    - 保留：镜头运动（推/拉/摇/移）、景别、机位、构图',
      '    - 保留：背景（除非用户勾了「换场景」）、光线、色调',
      '    - 保留：节奏、时长、切点位置、字幕位置',
      '    - 保留：BGM 与音效（用 stems 分轨里的 music/effects，不要重新生成）',
      '  · ⛔禁止：重新生成背景、改变动作幅度、改变镜头运动、改变节奏、改变时长',
      '  · ⛔禁止：把「保持原片构图」理解成「重新画一个类似构图」——是**在原片画面上替换**，不是重建',
      '',
      '  ## ⛔⛔ 三条铁律（2026-12-06 用户逐帧对比实测后补充，违反即返工）',
      '  ### （铁律③含「版式层逐字重建」「缩窗逐段核对」「画幅=原片」三组硬要求）',
      '',
      '  ### 铁律①：原片段必须真的传进去（1:1 的唯一前提）',
      '  · 逐段调 heightlab_video_generate 时**必须同时传四个参数**：',
      '    ① `pixel_replicate: true`（声明这是像素复刻，服务端会硬校验）',
      '    ② `video_paths=[该段原片分段]`（本地路径）或 `video_urls=[该段原片URL]`',
      '    ③ ⛔⛔ `attach_pref_assets: false`（**只管克隆视频**：禁止把资产人物的整段视频拼进参考）',
      !changes.character
        ? '    ④ ✅ `attach_pref_assets: false` + ⛔ `attach_pref_frames: false` + ⛔ `attach_pref_voice: false`（本次不换人物：不附加全局人物关键帧/克隆视频/克隆音色，手部与原片动作完全由原片参考视频保留）'
        : voiceLayer === 'keep_original'
          ? '    ④ ✅ `attach_pref_frames: true` + ⛔ `attach_pref_voice: false`（本次换人物且保留原片音轨：脸参考要开、**人物声音不许附加**）'
          : '    ④ ✅✅ `attach_pref_voice: true` + `attach_pref_frames: true`',
      '       （④ 的参考开关只在「换人物」时开启——声音来自克隆音色、脸来自关键帧；不换人物任务必须全关，防无关人物资产串入产品画面）',
      '  · ⛔ 缺 `pixel_replicate=true` 或 缺视频参考 → 服务端直接拒绝（错误码 PIXEL_NEEDS_VIDEO_REF）；',
      '  · ⛔ 不传 `attach_pref_assets=false` → 工具会把人物**克隆视频**塞进参考，',
      '    参考秒数翻倍计费，且把「复刻」偷换成「用资产人物重新生成」',
      '    （2026-09-18 复刻劫持事故；2026-12-06 实测 ref=20.009s＝5s 原片被算成 20s）；',
      '  · ⚠️ 三个开关**各管一路**（2026-12-06 拆开，之前是一个开关连带关掉全部）',
      '    —— assets 管视频、voice 管声音、frames 管关键帧。**别把 voice/frames 也关掉**。',
      '  · ⛔ 不许只靠 prompt 描述背景——那是让模型按文字**重画**，实拍质感必然丢。',
      '    （实测事故：原片是实拍书房，成片背景元素都在但材质/光影全变。）',
      '',
      '  ### 铁律②：prompt 只写「换什么」，⛔ 禁止描述实拍场景/背景/光线',
      '  · ✅ 正确：「把视频里的人物换成参考人物，其余保持不变。」——这句是主干；',
      '  · ⛔ 错误：「暖光室内书房：人物身后右侧是暖黄色落地灯与花艺、左侧后景是深色显示器……」',
      '    ——一旦这样写，模型就会按文字重画背景；',
      '  · 实拍背景/光线/家具/道具一律不写进 prompt——由原片 video 底稿提供。',
      '  · ⚠️ 例外（见铁律③）：**版式层的文字与卡片不是背景**，必须写、必须逐字还原。',
      '',
      '  ### 铁律③：画幅、构图、**版式层文字全部照抄原片**（缺一即返工）',
      '  · 输出分辨率 = **原片分辨率**（实测事故两次：原片 1200×672 → 成片 1280×720 / 1344×768，被放大变糊）；',
      '    调 heightlab_video_generate 时 `ratio` 用拆解结果的 ratio（原片 16:9），**不要**用工具默认值。',
      '  · ⛔⛔ **版式层不是背景，必须逐字重建**（2026-12-06 实测最严重事故：换人成功、版式层文字全丢）：',
      '    - 读拆解产物 `scene_manifest.json` 的 `effects[]`（desc/pos/size/style/start/end）、逐镜 `subtitle_timeline` 与',
      '      `objects[]` 里的卡片/标签/标题/画中画小窗——**原片实际有什么版式元素，就逐条按原片的时间窗与位置重建**；',
      '    - 上面这些**每一个元素都必须在成片对应时间窗里出现，位置/字号/配色/文案逐字一致**；',
      '    - ⛔ 成片只剩「纯底色 + 人物小窗」= 不合格。底色保留 ≠ 版式层保留。',
      '  · 画中画/人物缩窗的形状、位置、切换时间**逐段按原片核对**（例如某个时间点从矩形切成圆形遮罩）；',
      '    成片若全程保持同一种形状 = 不合格（实测事故：圆形窗被画成方形圆角）。',
      '  · 镜头切点、版式层位置全部按拆解结果的 start/end。',
      '  · ⭐⭐**交付前必须把成片缩放回原片分辨率**（2026-12-06 三轮实测：上游无视我们的',
      '    ratio/分辨率要求，一律按自己的档位出片 —— 原片 1200×672 连续三次被放大成',
      '    1280×720 / 1344×768 / 1344×768）。所以**必须**在成片交付前加一步：',
      '    ```',
      '    ffmpeg -i <成片> -vf "scale=<原片宽>:<原片高>:flags=lanczos" -c:a copy <最终成片>',
      '    ```',
      '    （宽高取拆解结果里的 width/height；⛔ 不许交给上游去「猜」分辨率。）',
      '  · 自检：交付前 `ffprobe` 核对 width/height **必须等于原片**，不等则重缩。',
      '  · ⭐ 正确做法：在 prompt 里把版式层的**逐字文案**写清楚（这是原片自带的字，不是「描述背景」）；',
      '    铁律②禁止的是描述**实拍场景/光线/材质**，不禁止、而且**必须**写明版式层的文字与卡片。',
      '',
      '  · prompt 的结构（四块，缺一返工）：',
      '    **① 替换什么（必须放最前、单独成句、用「必须」二字）** ',
      '    **② 其余保持不变** ',
      '    **③ 版式层逐字文案（原片自带的字）** ',
      '    **④ 台词与情绪**',
      '',
      '  ### ⛔⛔⛔ 铁律④：「换什么」必须是 prompt 的第一句，且带强制语气（2026-12-06 实测回归）',
      '  · **事故**：铁律③要求版式层逐字还原后，模型把整片照抄了——**版式层 ✅、背景 ✅、字幕 ✅，唯独脸没换**。',
      '    根因：「其余保持不变 + 版式层逐字」权重太高，把「换人物」压掉了。',
      '  · **修法**：prompt 第一句必须显式写清替换动作，且**用「必须/务必」**，例如：',
      '    - 换人物：`必须把视频里的人物换成参考图 1 中的这个人（脸必须换成他，不是保持原人物）。`',
      '    - 换产品：`必须把画面中的产品换成参考图中的产品（包装/logo 必须换成新的）。`',
      '    - 换场景：`必须把实拍背景换成参考场景图（背景必须是新的）。`',
      '  · ⛔ 绝对不许只写「其余保持不变」就交差——那是「什么都没换」。',
      '  · ⛔ 用户勾了「换人物」却交出一条没换脸的片子 = **比版式层丢失更严重的返工**。',
      '  · 自检项：出片后先问自己「脸/货/场到底变了吗」，变了才算交付。',
    ]
    /* 有口播且文案重写时，旧 O280 的自动纠正仍有效：声音不得 keep（原声念不了新词）。 */
    const text = [
      '【视频复刻 · 向导执行】一切工作必须在当前会话执行（禁止新建/切换会话）。拆解已完成（上一轮），请按以下参数执行复刻，以下参数为用户在创作向导的指定：',
      '- 模型：MiniMax-H3',
      '- 拆解抽帧密度：每 0.5 秒一帧（瞬态动效高发，采样不足会漏）',
      `- 清晰度：${resolution}`,
      /* ⭐O570（1219 用户令）：配音语言——模型按语言生成/翻译台词与字幕，不用复杂参数。 */
      ...(voiceLayer !== 'keep_original' ? [`- 配音语言：**${voiceLanguageLabel(voiceLanguage)}**（${voiceLanguage === 'zh' ? '默认中文' : '台词/口播稿与字幕均按该语言生成或翻译；配音/口型按该语言说'}）`] : []),
      /* ⭐O571（1219 用户令）：智能改造确认后的方案（用户已确认）。 */
      ...(changes.semantic === true && semanticPlan !== null ? [
        `- 智能改造方案（用户已确认）：${semanticPlan.summary ?? ''}`,
        ...(semanticPlan.replace ?? []).map(r => `  · 换「${r.layer ?? ''}」→ ${r.target ?? ''}${r.how ? `（${r.how}）` : ''}`),
        ...((semanticPlan.keep ?? []).length > 0 ? [`  · 保留：${(semanticPlan.keep ?? []).join('、')}`] : []),
        ...((semanticPlan.answers !== undefined && Object.keys(semanticPlan.answers).length > 0) ? [`  · 用户补充素材/回答：${JSON.stringify(semanticPlan.answers)}`] : []),
        '- ⭐智能改造执行：按以上方案决定每段要换的层与提示词/参考素材；⛔ 不要回到手动改造项（人物/产品/场景等未勾选）；骨架/节奏/切点仍按原片复刻。',
      ] : []),
      '- 时长：同原视频时长（以实测原片时长为准，不要为凑数拉长节奏）',
      `- 画幅：${ratio}`,
      '- 生成数量：1 条',
      /* ⭐O498：统一改造契约（向导唯一的真相，模型只照做） */
      `- 本次改造契约：产品=${contractView.product === 'replace' ? '替换' : '保持原片'}｜人物=${contractView.character === 'replace' ? `替换（${modeBrief}；动作/镜头/节奏保持原片）` : '保持原片'}｜服装=${contractView.wardrobe === 'replace' ? '替换' : '保持原片'}｜场景=${contractView.scene === 'replace' ? '替换' : '保持原片'}｜声音=${voiceLayer}｜文案=${contractView.copy}`
      + (MORE_LAYER_OPTIONS.filter(o => changes[o.key]).length > 0
        ? `｜更多=${MORE_LAYER_OPTIONS.filter(o => changes[o.key]).map(o => o.title).join('、')}`
        : ''),
      ...(characterSwapLine !== '' ? [characterSwapLine] : []),
      ...(wardrobeSwapLine !== '' ? [wardrobeSwapLine] : []),
      ...(sceneSwapLine !== '' ? [sceneSwapLine] : []),
      /* ⭐O557：更多可换元素（仅勾选时出现；不勾 = 不下发任何额外改层指令，老流程逐字不变）。 */
      ...(changes.accessory ? ['- ⭐换配饰：按用户指定的配饰描述/参考图替换原片中的对应佩戴物（手表/眼镜/项链/包/帽子等），只写配饰本身，⛔ 不写动作/机位/字幕。'] : []),
      ...(changes.props ? ['- ⭐换道具：按用户指定的道具描述/参考图替换原片中的对应道具，只写道具本身，⛔ 不写动作/机位/字幕。'] : []),
      ...(changes.light ? [`- ⭐换光线色调：按用户描述调整画面光线与色调${(extraDesc.light ?? '').trim() !== '' ? `（${(extraDesc.light ?? '').trim()}）` : ''}，⛔ 不要改变人物身份、产品外观与镜头结构。`] : []),
      ...(changes.audio && audioTrack !== 'keep' ? [`- ⭐换配乐：成片背景音乐使用内置曲目 ${audioTrack}（合成时 heightlab_video_assemble 传 bgm_track=${audioTrack}、bgm_duck=true）；⛔ 不要替换原片人声。`] : []),
      ...(changes.text ? [`- ⭐换字幕/花字：模式=${textMode}${textMode === 'rewrite' && (extraDesc.text ?? '').trim() !== '' ? `（新内容：${(extraDesc.text ?? '').trim()}）` : ''}${textMode === 'remove' ? '（成片去掉原片字幕/花字）' : ''}。`] : []),
      ...(changes.effect ? [`- ⭐换动效/转场：模式=${effectMode}${effectMode === 'rewrite' && (extraDesc.effect ?? '').trim() !== '' ? `（新内容：${(extraDesc.effect ?? '').trim()}）` : ''}${effectMode === 'remove' ? '（成片去掉原片动效/转场）' : ''}。`] : []),
      ...(changes.action ? [`- ⭐换动作表演：按用户描述调整人物动作与情绪${(extraDesc.action ?? '').trim() !== '' ? `（${(extraDesc.action ?? '').trim()}）` : ''}；⛔ 不要改变产品外观与镜头结构。`] : []),
      ...(changes.camera ? [`- ⭐换镜头节奏：按用户描述调整景别/机位/运镜/节奏${(extraDesc.camera ?? '').trim() !== '' ? `（${(extraDesc.camera ?? '').trim()}）` : ''}；⛔ 不要改变人物身份与产品外观。`] : []),
      voiceLine,
      /* ⭐⭐⭐O281（2026-12-04 用户实测）：**字幕一律后期烧录，禁止让视频模型烧**。
       *
       * 实测事故：让 MiniMax-H3 在生成画面时顺带烧字幕 → 模型漏了 2 句，
       * 那几秒画面空白（自检不通过）；且烧进像素后无法修改。
       * heightlab_video_assemble 本就支持 subtitle_srt/subtitle_path（生成 ASS
       * 精确烧录）——时间轴可控、一句不缺、改文案只需重烧不重生成。 */
      /* ⭐⭐⭐O309 第 3 步（2026-12-06 用户：「字幕以及所有东西都要一模一样，
       * 但字幕不完全一致也可以，相似就可以」）：
       * 像素复刻和学它的打法，**字幕策略不同**：
       *   · 像素复刻 → 画面里不出现新字幕，合成阶段按**原片样式**重烧（位置/字号/描边一致）
       *   · 学它的打法 → 同样后期烧，但样式可重设（文案本来就重写了）
       * 两者共同点：⛔ 都不许让视频模型烧字幕（会漏句且烧进像素不可改）。 */
      ...(repMode === 'pixel'
        ? buildPixelDispatchBlocks(PIXEL_SUBTITLE_DIRECT_LINES, PIXEL_LAYOUT_CONTRACT_LINES, { textMode, effectMode })[0]
        : [
          '- ⭐⭐字幕（学它的打法 · 后期烧录硬令）：画面里不得出现文字，合成阶段后期烧录；',
          '  · 调 heightlab_video_assemble 时传 subtitle_srt（定稿文案逐句 SRT，时间轴按各段起止对齐）；',
          '  · 样式可按新视频调（本模式画面本来就全新）；',
          '  · ⛔ 不许把字幕烧进生成画面（会漏句且不可改）。',
        ]),
      /* ⭐O533（1218 审计）+ 1227 J3：字幕模式为 keep 时才要求原片文字逐字照抄，rewrite/remove 按本次字幕契约执行。 */
      ...(repMode === 'pixel'
        ? [textMode === 'keep' ? '  · 注意区分：**台词写进 prompt 是给模型「说」的（口播/口型）**；画面里的原片文字按铁律③逐字照抄，⛔ 不要新增原片没有的字幕或字幕条。' : (textMode === 'rewrite' ? '  · 注意区分：台词口播与字幕文字本次按定稿新文案执行（口字同源），只有非字幕类物理印刷文字保持原片。' : '  · 注意区分：本次字幕已选择去掉，成片不出现原片硬字幕/花字。')]
        : ['  · 注意区分：**台词写进 prompt 是给模型「说」的（口播/口型），不是让它「显示」的**——画面里仍不得出现文字。']),
      /* ⭐⭐O309 P0（Hypit 词级锚定方法论）：改一句台词后字幕/B-roll/特效必须自动重排。
       * Hypit 的核心不是「按秒对齐」而是「按词对齐」——每个词有起止时间，
       * 改词后按新词序列重算时间轴，不需要人工调秒。
       * 我们落地的判据：SRT 生成必须用词级时间戳（ASR/字幕产物里带 word timings）。 */
      '- ⭐词级锚定（硬令）：字幕与画面元素必须**按词对齐**，不是按秒估算——',
      '  · 每条台词拆成词序列，每个词有自己的起止时间（来自 ASR 词级时间戳或原片字幕）',
      '  · 改一句台词后，按新词序列**重算**该句的时间轴（动词变了就按新词数分摊原句时长）',
      '  · ⛔禁止：改文案后沿用旧时间轴硬套（会出现「话说完了字还在」或「字跳得太快」）',
      '  · B-roll / 特效 / 贴纸的出入点绑定到**词**（不是绑定到秒）',
      /* O175：复刻方式由第一步胶囊选择（与经典 generate() 逐字同源）。 */
      ...(repMode === 'pixel'
        ? buildPixelDispatchBlocks(PIXEL_SUBTITLE_DIRECT_LINES, PIXEL_LAYOUT_CONTRACT_LINES, { textMode, effectMode })[1]
        : [
          '- 复刻方式：学它的打法（结构重做）——按分镜方案逐段生成新画面：',
          '  · 携带产品/人物/场景参考图（image_paths），以分镜提示词驱动',
          '  · 保留原片的叙事结构与节奏（hook 位置、切点密度），但画面全新',
          '  · ⛔不要求也不得伪造原片分段视频参考',
        ]),
      '- 执行方式：一次生成——无需中途确认，但每个阶段完成时必须调用 workflow_stage 输出进度',
      /* ⭐⭐⭐O176g（1202 用户实测「拆了脚本却没用上」——本轮最贵的教训）
       *
       * 用户原话：「如果台词不管用的话，那我要台词干什么？我们拆出来的脚本没用的话，
       *   我要脚本干什么？」「他生成的视频里有五六段，声音是对的，但内容完全错乱」
       *
       * ## 实测证据
       * 拆解阶段每个 scene 都有 `subtitle`（台词原文，17/17 全有），
       * 但上一轮 28 次 `heightlab_video_generate` 提交里，**含台词关键词的 0 次**
       * → 模型只写了「他正面朝镜头开口说话」这种空内容 → H3 自由发挥
       * → 每段说不相干的话（用户听到「大家好，今天我们聊聊这个有趣的话题」就是
       *   H3 拿到空提示后的默认开场白）。
       *
       * ⛔ 不是 H3 念不了稿——用户明确试过，我们自己的口播章程也写着
       *   「原生出声好的模型：台词直接写进 prompt，让模型生成对口型」。 */
      /* ⭐⭐⭐O176h（1202 用户最关注）：**克制、别乱生成**
       * 用户原话：「整个模板要足够克制、纯粹和节省，只生成必要的东西，不要乱七八糟地
       *   生成。本来我就没多少内容，它却莫名其妙生成了一堆……甚至出现了人物错乱。」
       *
       * 上一轮实据：9 段提交 28 次，其中 4 次完全没带人物参考（H3 自己编了个西装眼镜男）。
       * 用户拍板的两条规则：
       *   · 原片里没人的镜头（表格/图标/机柜）→ 照原片视觉生成，⛔ 不许凭空造人
       *   · 人物出镜的镜头（含配角、含圆形小窗）→ 必须换成用户选定的人物
       *   · 段数 ≤ 拆解出的段数（允许小幅合并，不许增加） */
      /* ⭐⭐⭐O309（2026-12-06 用户实测：「5 秒视频为什么浪费我两次额度？
       * 12 秒的视频他可能给我生成 4-5 个 5 秒，远远超出额度，这不合理」）
       *
       * ## 之前的错（O176n 的老经验规则，已删除）
       * 「尽量让每段 ≤5 秒」——本意是避免 5.2 秒被抬到 10 秒档，**但它导致
       * 12.8 秒视频被切成 3 段（5+5+5=15 秒），比最优解的 1 段 10 秒还贵 50%**。
       * 这条规则是拍脑袋的经验，不是最优解，**已删除**。
       *
       * ## 现在的做法：分段权交给 rea-video 的 production_plan
       * 拆解产出 `production_plan.units` 已经算了最优段数与调用时长
       * （实测：12.8 秒视频 → 1 个单元、1 次调用、10 秒档）。
       * 我们**不自己切段**，严格按 units 执行。
       */
      '- ⭐⭐⭐**分段必须按 `heightlab_seg_plan` 的确定性方案执行，禁止自行切段**：',
      '  · 先调 `heightlab_seg_plan(action="plan", task_dir="<任务目录>")` 拿到唯一方案，再调 `action="segments"` 落盘；',
      '  · 方案里每段已给出 start/end/scenes——**原样照做**；',
      '  · ⛔ 禁止：为了「画面更丰富」自行增加段数、自行缩短每段、自行合并镜头；',
      '  · ⛔ 禁止：把一段拆成多段提交（同一内容提交多次 = 重复扣费）；',
      '  · ⛔ 目录硬约定：原片切段一律落盘到 `<任务目录>/src_segs/seg_01.mp4、seg_02.mp4…`（先 mkdir -p src_segs）；'
        + '`<任务目录>/seg/` 只存生成产物（由工具自动登记），⛔ 禁止把原片切段放进 seg/——会被生成预算误判为「该段已生成」而拒发；',
      '  · 切原片参考段走工具：需要拆段时调 heightlab_seg_plan(action="cut_src", task_dir="<任务目录>")（缺省按当前分段方案切齐并保留音轨，也可传 ranges 或 segment_indices），⛔ 禁止手写 bash ffmpeg -an 切无声参考段；',
      '  · ⭐成本硬闸：**总提交段数不得超出 `seg_plan` 方案段数**。若你发现自己要提交的段数'
        + '超过方案，**立即停下**并回报「分段方案与实际分段不一致」，不要继续提交。',
      '- ⭐⭐⭐**克制原则（最重要，违反即返工）**：',
      '  · 段数**不得超过**拆解出的段数（允许把相邻短镜合并，⛔不许增加新镜头）；',
      '  · ⛔ 不许为了「丰富画面」自行加转场、加特效、加人物、加场景——原片没有的都不要加；',
      '  · 每一镜先判断「**画面里有没有人**」（不是「有没有主持人」）：',
      '    - **有人**（含配角、含左下角圆形小窗里的主持人）→ 必须带 image_urls/video_urls 的人物参考；',
      '    - **无人**（表格 / 产品 / 图标 / 机柜 / 终端窗口）→ 照原片视觉生成，⛔ prompt 里不许出现人脸或人物动作。',
      '  · 具体每段有人无人，**以 `heightlab_seg_plan`（action=status）的「每段画面里有没有人」表为准**，',
      '    并把该段的 `has_person` 传给生成工具——工具会硬拦：有人没参考 / 无人却写了人物，都会被拒绝提交。',
      /* ⭐⭐⭐O176i（1202 用户纠正）：「核心其实就是百分百地去复刻**画面、台词、
       *   人物情绪、运镜**，所有东西都是复刻的。」
       *
       * 实测上次 28 次提交：景别 28/28 ✅、运镜 26/28 ✅、**情绪只有 8/28** ❌。
       * 情绪是复刻的一部分——原片「神情严肃」「语速放沉」「双手摊开否认」这些
       * 不只是动作，也是情绪的载体。缺了它，成片会「形似神不似」。
       */
      '- ⭐⭐**1:1 复刻的准确边界（用户定义，照着做）**：',
      '  ✅ **要复刻**：画面构图 / 景别 / 运镜 / 动作 / 节奏 / 台词 / **人物情绪**；',
      '  ❌ **不复制**：原片人物的**长相、发型、服装、身材、年龄**——有人物就要换成用户选定的人物；',
      '  ❌ **不复制**：原片人物是「谁」（男主/西装男/路人都不重要，统一是用户的人）。',
      '  · ⛔ **不许写「戴黑框眼镜的亚洲男性」「穿深蓝色西装」这类原片人物外观**——',
      '    写了 H3 就会照文字造出那个人（上一轮「人物错乱」就是这么来的，工具会硬拦）。',
      '  · 每段 prompt 必须带**该镜头的情绪**（从 manifest 的 action/causality 读，例：「神情严肃」「语速放沉」）——',
      '    情绪和动作一起写，缺情绪会「形似神不似」（实测情绪只覆盖 8/28 段）。',
      '    ⭐这条现在由编译器从 manifest 的 `emotion` 字段自动搬进 prompt：你负责**把情绪观察结果写进 manifest**，',
      '    ⛔ 不要在 product_swap 里编情绪（原片没有的情绪不许加）。',
      '',
      ...(physicsAutoAdjust
        ? []
        : [
          '- ⛔⛔ **用户在方案确认里**关闭了**「按产品物理自动调整动作」**：',
          '  本次按**原片动作**生成，不要替换任何动作。物理判定表里的 rewriteTo 一律不采纳。',
          '  （代价：产品做不到的动作可能出现穿模/失真，这是用户明确选择的。）',
          '',
        ]),
      '  · ⭐合成与取片一次到位（O724 原速剪齐）：复刻合成调 heightlab_video_assemble 时传 pixel_replicate: true、task_dir=<任务目录> 与 ratio=<原片画幅如 9:16>；⛔ 不要传 auto_align——合成器会自动从每段第 0 秒起按原片分段窗口以 1 倍自然原速精确剪齐（playbackRate=1，不裁片头、不做局部变速，与整段原声 1:1 对齐）并用 medium crf17 高画质编码；segments 直接按段号顺序传采用文件路径即可（不要自行裁剪或改写窗口），需要 1080P 交付可在本地合成后用 lanczos 高码率放大；分段方案按原片完整句子与镜头自然边界用 seg_plan 确定（避免 <2s 微碎段），不要手工乱改 scene_manifest.json；⛔ 不要手写 ffmpeg 拼接冒充工具合成；🔴 红灯段只有用户明确选择照用后才传 user_accepted_issues: true，黄灯/绿灯直接合成交付。',
      '- ⭐⭐**每段 prompt 必须包含该段台词的逐字原文**（复刻的灵魂，不许省略）：',
      '  · ⛔ 语音口播台词必须落进 `scene_manifest.json` 的 `dialogue_timeline`（来自带签名的语音识别 asr_dialogue.json 口播时间轴）；`subtitle` / `subtitle_timeline` 只是屏幕画面上的硬字幕/花字（打字机动画会把同一句话拆成递增片段），⛔ 严禁把屏幕字幕或打字机碎片写进口播台词轴；',
      '  · 生成时由编译器从 manifest **逐字搬进 prompt** 的【字幕】【台词】两段——你不用再手写；',
      '  · ⛔ 不许改写、不许缩写、不许用「讲述相关话题」这类概括替代——那是内容错乱的直接原因；',
      '  · ⛔ 语音口播要是空的（dialogue_timeline 与签名 asr_dialogue.json 都没有），先调 heightlab_seg_plan（action="status"）核对口播参考；确认原片是纯配乐/无人声就保持无台词，只有原片明明有人说话却缺识别稿时才问用户——⛔ 绝不许拿画面 subtitle 顶替口播，更不许自己编。',
      '',
      '- ⭐⭐⭐**画面描述不许你手写——换什么层就传哪层的唯一自由文本（统一契约 O498）**：',
      '  · 调 heightlab_video_generate 时**不要再传 prompt**：',
      changes.product
        ? '    · 本次换产品 → 传 `product_swap`：只描述产品本身（例：「浅金色细磨砂瓶身、白色按压泵头、瓶身小字标签」——按你实际看到的产品写）'
        : '    · 本次不换产品 → ⛔ 不要传 `product_swap`',
      changes.character && characterMode !== 'wardrobe_only'
        ? `    · 本次换人物（${modeBrief}）→ 传 \`character_swap\`：只描述人物本身（例：「必须把视频里的人物换成参考图中的人物：脸必须换成参考图里的人，不是保持原人物」）；⛔ 里面不要写「参考视频」两个字（唯一的参考视频是原片段，上面是原片那张脸）${characterMode === 'full_person' ? '；换整个人时可以写脸+发型+肤色+手部+服装' : '；⛔ 里面不要写换衣服'}`
        : '    · 本次不换人物 → ⛔ 不要传 `character_swap`',
      buildWardrobeParamInstruction(changes.character, characterMode),
      '  · ⭐O540：编译器默认输出 H3 官方 **Ref2VA 六段**（subject_definitions/summary/retention_analysis/detailed_description/overall_soundscape/non_diegetic_music）；',
      '    不换产品时自动锁定原片产品（<Subject 2> fully_preserved + 原片产品参考帧）；跨段字幕按区间重叠裁剪，两段续接不静音。',
      changes.character && characterMode === 'full_person'
        ? '    你照常只传 product_swap/character_swap（本次换整个人不传 wardrobe_swap），不要自己写 prompt 或任何 Ref2VA 标签。'
        : '    你照常只传 product_swap/character_swap/wardrobe_swap，不要自己写 prompt 或任何 Ref2VA 标签。',
      '  · 为什么：景别/机位/运镜/节奏/字幕样式/动效位置由**代码从 scene_manifest 逐字搬运**，',
      '    你手写一整段 prompt 会把机位和运镜一起改写 → 1:1 复刻被破坏（1214 实测：模型自认「第 3、5 段和原片不是一一对应的」）；',
      '  · ⭐优先传结构化槽位（不要再手写自由文本）：character_swap_ref{mode,asset_name}/scene_swap_ref{target}/product_swap_ref{product_name,features}/wardrobe_swap_ref{description}/text_override/effect_override —— 文本由代码确定性装配；旧 *_swap 自由文本仅作兼容。',
      '  · ⭐编译与参数自检已内置于正式提交前（失败在扣费前拒绝、零扣费）：每段直接调 heightlab_video_generate 正式提交一次即可，不要先单独 dry_run 跑一轮想完再正式提交；每段只正式提交 1 次，只有用户明确要求重做才传 user_requested_regenerate: true。',
      '  · ⛔ product_swap / character_swap / wardrobe_swap 里**不许写**：动作、机位、运镜、字幕、台词；',
      '  · ⛔ character_swap 里**不许写换衣服/换服装**（换服装走 wardrobe_swap；只有换整个人例外）；',
      '  · ⛔ product_swap 里**不许写**原片做不到的动作（如「徒手挤汁」「徒手撕皮」）——',
      '    动作替换由物理判定表决定，工具会拒绝夹带原动作的描述。',
      '',
      '- ⭐⭐**「这段画面里有没有人 / 露不露脸」是两个不同维度，都以 seg_plan 的清单为准**：',
      '  · `hasPerson`：有人手/手臂/肢体出镜（非换人任务仅表示保留原片手部动作，参考原片视频即可，⛔ 不强制带人物参考图或 look_refs）；无人 → 照原片视觉；',
      '  · `faceVisible`：**false 表示原片画面里只有手/躯干、没有人头**——',
      '    这时编译器会自动禁止「五官/神情/对着镜头说/口型对齐」，你**不要**再往 product_swap 里写这些词；',
      '    （1214 事故：一条全程只露手的片子，因为写了「五官/神情/对着镜头说」，末帧长出了正脸）',
      '  · `faceVisible=true` 才需要「人物以给定参考图为准（五官/发型/服装一致）」，这句也由编译器写，你不用管。',
      '',
      `- ⭐⭐**人物/服装层模式（${modeBrief}）**：由编译器按 manifest 自动处理「原片人物外观/原片服装」要素行；`,
      '  ⛔ 不要自己写「换装」「换衣服」之类的描述（服装只写在 wardrobe_swap 里）。',
      '',
      /* ⭐O176e：资产人物的传参硬令。模型最容易犯的错是把公网 URL 当成
       * 「本地路径」塞进 image_paths（工具会读文件失败后静默跳过 → 参考图全丢，
       * 成片里还是原片人物，而界面一切正常）。所以这里**逐参数点名**。 */
      ...(characterAsset !== null
        ? [
          '- ⭐换人物（用户已选资产人物，**必须**按下面传参）：',
          ...(characterAsset.videoUrl !== null ? [`  · video_urls=["${characterAsset.videoUrl}"]（人物参考视频，形象参考；只换脸时动作/口型以原片为准）`] : []),
          ...(voiceIsCharacter && characterAsset.audioUrl !== null ? [`  · audio_urls=["${characterAsset.audioUrl}"]（人物参考声音，音色一致性）`] : []),
          ...(characterAsset.frameUrls.length > 0 ? [`  · image_urls=[${characterAsset.frameUrls.map(u => `"${u}"`).join(', ')}]（人物关键帧，形象一致性）`] : []),
          ...(wardrobeImgs.length > 0 ? [`  · 服装参考图（本地路径，按 image_paths 传）：${wardrobeImgs.map(f => f.path ?? '').filter(Boolean).join('、')}`] : []),
          '  ⛔ 这些是**公网 URL**，传 `*_urls` 参数，⛔ 不要放进 `image_paths` / `video_paths`（那是本地路径参数，会读文件失败被跳过）。',
          ...(voiceLayer === 'keep_original' && characterAsset.audioUrl !== null
            ? ['  ⛔ 本次保留原片音轨（原片无口播 / 用户选保留原声）→ **不要传 audio_urls（人物声音）**，工具也会按契约自动丢弃它。']
            : []),
          ...(characterImgs.length > 0 ? ['  ⛔ 用户同时上传了人物照片，但已选资产人物 → 以资产为准，不要再用那些照片。'] : []),
        ]
        : []),
      /* O175 v16（1130 真机实测：模型先调生成被闸门连拦 2 次才补 confirmed）：
       * 第一个动作就把确认落盘，避免无谓往返。 */
      '- ⭐**第一个动作**必须先调 workflow_stage（template=视频复刻，action=update，stage=生成，status=start，confirmed=true，execution=once）——把「用户已在向导确认」落盘，否则生成闸门会拦住你的第一次 heightlab_video_generate（实测会连拦两次、白烧往返）',
      /* O175 v16：交付时把可播放路径回传，右栏结果页靠它内嵌播放器。 */
      '- ⭐交付时必须调 workflow_stage（template=视频复刻，stage=交付，status=done）并在 detail 之外回传 `deliverable`（成片**绝对路径**）与 `source_video`（原片绝对路径）——右侧结果页直接用它们内嵌播放器；同时 present 这两个文件',
      ...req,
      ...(userRegenerate
        ? ['- ⭐**本次是用户明确点击「重试/重新生成」要求重做**：每段调 heightlab_video_generate 时必须传 `user_requested_regenerate: true`（生成守卫按段记账，允许用户要求的一次重做，每段最多 1 次）；⛔ 仍只重做一次、不许多次尝试。']
        : []),
      ...markers,
    ].join('\n')
    void sendTask(text, '视频复刻 · 开始生成')
  }

  /* O175 v12：索取「改版文案草案」（只出文案不生成画面）。用户点「让 AI
   * 重写一版」或首次进预览屏时调用；模型把草案写成一行 `[文案草案] ...`
   * 便于前端取回，同时正文里给用户看。
   *
   * ⭐⭐O175z + O175y（1130 用户明确纠正，P0 语义级）：
   *
   * **用户原话**：「如果用户没有填品牌名，你自己识别出来的话，要把品牌名改了。
   * 比如说，我们现在的文案显示的叫『娜拉之下』，其实并不是，对不对？那只是我们
   * 对标的品牌名，我们的品牌名其实是 ILEDDOG。」
   *
   * 爆款复刻的输入原片是**别人的视频**，里面出现的品牌名/产品名是**对标对象**，
   * 不是我们的品牌。旧实现只说「请输出本片原口播文案」→ 模型逐字照抄原片 →
   * 成片第一句就在念竞品名（等于给竞品做广告），且原产品的独有成分
   * （VC 凝胶/椰子油/荷荷巴油）也被照搬，新产品根本没有这些。
   *
   * 现在按「是否换产品」分两条路：
   *   · 换产品 → **结构保留、内容替换**（品牌名/产品名/独有卖点全部改写；
   *     叙事结构、钩子位、句数、节奏保留）+ 要求输出替换清单供用户核对
   *   · 不换产品 → 保持原样（原片就是同款，照抄是对的）
   */
  const requestCopyDraft = async (rewrite: boolean, explicitMode?: 'keep' | 'rewrite' | 'keep_product' | 'full'): Promise<void> => {
    const effCopyMode = explicitMode ?? copyMode
    if (copyDraftLoading) return
    /* O279：显式向 AI 索取（首次起草 / 点「让 AI 重写一版」）= 这次就是要
     * AI 的版本 → 清除用户编辑标记，允许轮询回写新草案。 */
    userEditedCopyRef.current = false
    setCopyDraftLoading(true)
    try {
      const productNameTrimmed = productName.trim()
      const swappingProduct = changes.product
      /* ⭐O401（1213 用户实测）：换品涂画标记图后文案仍写「沃柑」——
       * 原派发只说「从上传的产品图里识别」却漏传图片路径，模型找不到图只能沿用原品类。 */
      const productPaths = swappingProduct
        ? productImgs.map(f => f.path).filter((p): p is string => typeof p === 'string' && p !== '')
        : []
      const productImageLines = productPaths.length > 0
        ? [
          `[用户已上传/标记了 ${String(productPaths.length)} 张**新产品图**——识别产品名必须先用视觉读这些图]`,
          ...productPaths.map(p => `  · 新产品图：${p}`),
          '- ⭐**品种与品牌识别硬令**：仔细看包装文字、形状/色泽/材质等特征，识别到**具体品种/型号名**'
              + '（⛔ 不许只写泛称，更⛔ 禁止沿用原片的旧品类名）；'
              + '若已跑过归一化，可直接读 product/product_refs.json 的规格与白底图。',
          '- ⛔ 若图上确实看不出具体品种/品牌：**禁止保留原片品类名交差**，'
              + '品类词改用中性表述（如「这款产品」），并在对话回复里提醒用户补充产品名。',
        ]
        : swappingProduct
          ? ['⛔ 本次未检测到已上传成功的新产品图：禁止沿用原片品类名交差，请在对话回复里说明需用户补充产品名或重新上传产品图。']
          : []
      /* 换产品时的硬令：这是本次区别于「照抄」的关键，必须写透。 */
      const swapRules = swappingProduct
        ? [
          '',
          '⭐⭐【换产品硬令 —— 违反即返工】这次任务**要换产品**，原片是**别人的视频**。',
          `本片新产品：${productNameTrimmed !== '' ? productNameTrimmed : productPaths.length > 0 ? '（用户未手填名称，请按下方新产品图识别具体品牌与品种）' : '（用户未填名称且未收到产品图）'}`,
          ...productImageLines,
          '1. **品牌名/产品名必须替换**：原片里出现的所有品牌名、产品名一律**不得保留**——',
          '   原片品牌是**对标对象**，不是我们的品牌。有新产品名就用新产品名；',
          '   识别不到品牌时**删掉品牌词只留品类词**（如「某某品牌的花洒」→「这把花洒」）。',
          '2. **原产品独有卖点必须替换**：原片文案里凡是新产品的物理事实不成立的表述',
          '   （如原产品特有的成分、专利名、具体参数、"自带香味"等），一律删除或改写为新产品真实具备的卖点；',
          '   ⛔严禁保留新产不具备的成分/参数（实测事故：把原产品特有的成分/参数照搬给一支完全不同的产品）。',
          '3. **只保留叙事结构**：钩子位置、痛点→卖点→收尾的节奏、句数、每句时长、口播语气。',
          '   结构照旧，**内容按新产品重写**。',
          '4. ⛔ copy_draft 只能写逐行口播台词，**禁止附加 `[替换清单]`、备注或解释**；'
            + '改了哪些品牌/卖点，在对话回复里用一句话告诉用户即可。',
          '5. 若原片里确实看不出品牌名，直接省略品牌词，不要保留原品牌。',
        ]
        : effCopyMode === 'full'
          ? [
            '',
            '【本片文案模式：全部重写（用户已明确选择）】只保留叙事骨架（钩子→痛点→卖点→收尾的节拍、句数与每句时长），表达与切入角度全部换新，⛔ 禁止逐句照抄原片台词；未换产品时原品牌名可保留但不照抄原句。',
            '⛔ copy_draft 只能写逐行口播台词，禁止附加备注或解释。',
          ]
          : rewrite
            ? [
              '',
              '【本片文案模式：按原片结构重写】钩子与节奏结构保留，措辞与句式重新组织，⛔ 不要逐字照抄原片台词。',
              '⛔ copy_draft 只能写逐行口播台词，禁止附加备注或解释。',
            ]
            : [
              '',
              '【本片不换产品】原片就是同款产品 → 可逐句还原原片文案（无需替换品牌/卖点）。',
            ]
      void sendTask([
        '【视频复刻 · 向导文案预览（只出文案，禁止生成任何画面）】',
        '⭐一切工作必须在当前会话执行——禁止调用 heightlab_new_chat 或任何新建/切换会话的工具',
        /* ⭐⭐⭐O309（2026-12-06 用户实测抓到「文案草案是上一条视频的」）：
         * 本派发原先不带原片路径——而文案步骤在**全新会话**执行（零上下文），
         * 模型只能去磁盘「找本片」→ 找到 videos/replication/ 下最近的任务目录
         * → 把**旧视频**的 copy_draft 交了差（用户右侧传的是新片，左侧出的是旧文案）。
         * 修法：派发自包含——明确本片路径（上传模式用 source.path，链接模式用
         * 拆解阶段已抓取落盘的 sourceVideo），并硬性禁止读旧任务目录交差。 */
        ...(source?.path !== undefined
          ? [`[本任务原片：用户刚上传的视频，本地路径：${source.path}——文案必须逐句来自**这条视频**的口播]`]
          : typeof sourceVideo === 'string' && sourceVideo !== ''
            ? [`[本任务原片（拆解阶段已抓取落盘）：${sourceVideo}——文案必须逐句来自**这条视频**的口播]`]
            : []),
        '- ⛔ 本会话是全新任务：videos/replication/ 下任何**旧**任务目录都与本片无关——'
          + '禁止读旧任务的 copy_draft.txt / scene_manifest.json 来交差；'
          + (rewrite ? '动笔前先用上面的路径核一遍这条视频（ffprobe 时长 + 抽几帧看画面），再逐句还原文案' : '优先读本片刚完成的拆解台词产物（当前会话对应任务目录的 scene_manifest.json 字幕行或已有转写文本，先用时长核对确认是本片）直接汇总原片逐句原文，不重新抽帧转写；确认读不到已有原文时才用 ffprobe + 抽帧兜底'),
        `- ${rewrite ? '请按原片结构重写一版' : '请输出本片原口播文案'}：同节奏、同句数、同钩子位置；一句一行，不加解释、不加序号`,
        ...swapRules,
        /* ⭐⭐⭐O175cl（1202 全链审计，**P1·链路断开**）：
         *
         * 原来只要求模型在**对话正文**里输出 `[文案草案]…[/文案草案]`，
         * 但前端只轮询 `workflow-state` 的 `copy_draft` 字段，
         * **全仓没有任何代码解析对话里的这对标记** → 模型照做也不会有 copy_draft
         * → 45s 后 loading 解除但草案为空 →「确认，开始生成」永久 disabled
         * （draftRequestedRef 还阻止自动重试）= 用户卡死在预览屏。
         *
         * 修法：让模型**同时**用 `workflow_stage` 回传（工具第 433 行就支持
         * `copy_draft` 参数）—— 这是前端真正在听的那条通道。
         * 保留对话里的可读输出（用户要看得到文案），但**权威来源是工具回传**。 */
        '- ⭐⭐**必须同时调 `workflow_stage` 回传草案**（这是右侧读取的唯一通道）：'
          + '`workflow_stage(action=update, template=视频复刻, stage=方案确认, status=done, copy_draft="<逐行文案原文>")`'
          + '——不调这一步，右侧预览框永远是空的，用户点不了「确认文案，下一步」',
        '- ⭐对话正文里也照常输出一份给人看：先一行 `[文案草案]`，逐行给文案，最后一行 `[/文案草案]`',
        '- 该文案将作为本次复刻的唯一口播稿；用户确认后会随生成任务下发',
      ].join('\n'), rewrite ? '复刻 · 重写文案' : '复刻 · 读取原片文案')
    } finally {
      /* 草案由轮询读取（见下方 copyPreview 侦听）；此处只解除 loading 兜底 45s。 */
      window.setTimeout(() => setCopyDraftLoading(false), 45_000)
    }
  }

  /* O175 v12：读取模型回写到对话的文案草案（工作流状态里的 copy_draft）。
   *
   * O175 v23（1130 真机实锤串台）：必须加**时间窗**——当时状态文件是跨会话共享的
   * （工具拿不到 UI 会话 id，落 default.json），上一支视频的 copy_draft 会留在
   * 文件里；不加窗口就会把**别的视频的口播稿**填进本次预览框（实测事故：
   * 第二支「麂皮抹布」拿到了第一支「洗漱台置物架」的旧文案）。
   *
   * ⭐O175n（1130 用户实测「文案框是空的，但对话里明明有 15 句定稿」）：
   * v23 的时间窗用了「进入预览屏时刻」，而这次是**从快照恢复**进屏的——
   * 草案是几小时前合法写入的，被时间窗一刀切掉 → 空框 + 「确认」按钮禁用，
   * 流程卡死。而且这里还用了 `?latest=1`，又会跨会话污染（同 O175l 的坑）。
   *
   * 现在三层修正：
   *   ① 读取改**精确 session**（写入端已修好，每会话都有自己的文件）；
   *   ② 时间窗只用于「本会话本次派发过任务」的场景（dispatchTimeRef>0），
   *      快照恢复（无派发）不设窗——那本来就是同一个会话的历史草案；
   *   ③ 已有 copyDraft（快照带来）时不覆盖。
   * ⛔不要退回 `?latest=1`：那是跨会话污染的源头。 */
  const previewSinceRef = useRef(0)
  useEffect(() => {
    /* ⭐O414（1213 实测「点图开新标签回来 screen 被改、轮询停摆」）：
     * 轮询只在结果屏停止——不再因 screen 短暂离开 copyPreview 就 return 并重置
     * previewSinceRef（那会让回看/点图/切屏后草案轮询彻底停掉）。
     * ⭐O415：时间窗判据用 dispatchTimeRef（它已含 5s 容差），不再二次减 5000。 */
    if (screen === 'result') { previewSinceRef.current = 0; return }
    if (previewSinceRef.current === 0) previewSinceRef.current = Date.now()
    const iv = window.setInterval(async () => {
      try {
        const res = await fetch(`/hl/workflow-state?session=${encodeURIComponent(sessionId)}`)
        if (sessionIdRef.current !== sessionId) return
        const raw = (await res.json()) as WfStateResponse & { copy_draft?: unknown }
        const w = (raw.workflow ?? raw) as { copy_draft?: unknown; updated_at?: unknown }
        const draft = raw.copy_draft ?? w.copy_draft
        const updatedAt = Date.parse(String(raw.updated_at ?? w.updated_at ?? ''))
        /* 只在「本次派发过任务」时启用时间窗（防上一支视频的旧稿串台）。
         * 快照恢复场景（dispatchTimeRef=0）不设窗——同一会话的历史草案合法。 */
        const dispatched = dispatchTimeRef.current > 0
        if (dispatched && Number.isFinite(updatedAt) && updatedAt < dispatchTimeRef.current) return
        if (typeof draft === 'string' && draft.trim() !== '' && draft !== copyDraft) {
          /* ⭐O279：用户手动编辑过 → AI 草案只是建议，绝不覆盖（原 bug：2.5s 轮询
           * 把用户编辑冲掉，「不管怎么编辑还是会恢复」）。加载态仍要清，否则
           * 「正在起草…」转圈不停。 */
          const cleanDraft = stripCopyReplacementNotes(draft)
          if (cleanDraft !== '' && !userEditedCopyRef.current) {
            setCopyDraft(cleanDraft)
            if (initialCopyDraftRef.current === null) initialCopyDraftRef.current = cleanDraft
          }
          setCopyDraftLoading(false)
        }
      } catch { /* 宿主未就绪：保持占位 */ }
    }, 2500)
    return () => { window.clearInterval(iv) }
  }, [screen, copyDraft, sessionId])

  /* ⭐O175m（1130 用户实测「我每次滑到一个地方的时候，它就会自动发送对话」）：
   *
   * 【原 bug】进 copyPreview 屏就自动索取草案，且离开时重置 draftRequestedRef
   *   → **每次回看第 8 步都会真的发一次消息**（烧 token + 污染对话）。
   *
   * 【用户明确要求】「可以点开看，也可以修改…但是默认不会自动去改变。因为刚才
   *   我发现我往后动了动，它会自动发消息。」
   *
   * 【正确判据】只有「真前进」进这一屏才允许自动索取一次：
   *   progressScreen === 'copyPreview' 且尚未索取过。
   *   回看（screen=copyPreview 但 progressScreen 停在别处）**绝不发送**。
   *
   * ⛔不要改回只看 screen —— 那正是本次 bug 的根源。 */
  /* ⭐⭐⭐O280（2026-12-04）：文案必变时自动纠正互斥选项。
   *
   * 场景：用户先勾「换产品」（copyMode/voiceMode 还是默认 keep），
   * 到达「文案与声音」屏之前就已是非法组合。在这里统一收敛：
   *   · 换产品 → copyMode 强制 'rewrite'（保留原文案在物理上不成立）
   *   · 文案必变 → voiceMode 不得为 'keep'（原声念旧台词），自动改为 'ai'
   * 用户仍可在屏上改选 'asset'（我的资产声音）。 */
  /* ⭐⭐O498：原片无口播（bgm_only/silent）→ 声音固定保留原片音轨（BGM），
   * ⛔ 不再因为「换产品/文案重写」把声音改成 ai，也⛔ 不把人物自带声音用上。 */
  useEffect(() => {
    if (!hasSpeech) {
      if (voiceMode !== 'keep') setVoiceMode('keep')
      return
    }
    if (changes.product && copyMode === 'keep') setCopyMode('rewrite')
  }, [hasSpeech, changes.product, copyMode, voiceMode])
  useEffect(() => {
    if (!hasSpeech) return
    if ((changes.product || copyMode === 'rewrite') && voiceMode === 'keep') setVoiceMode('ai')
  }, [hasSpeech, changes.product, copyMode, voiceMode])

  /* ⭐O705（二次真机修正）：第一版 prevProgressScreenRef 初值为默认 'upload'，hydrate 异步改成 'copyPreview' 时 prev 也是 'upload'，
   * 切会话重挂载仍被误判真前进（实测切回发了第 2 条）。现在只消费 goNext('copyPreview') 设置的一次性 autoCopyArmedRef 授权。 */
  const draftRequestedRef = useRef(false)
  const lastDraftedModeRef = useRef<'keep' | 'rewrite' | 'keep_product' | 'full' | null>(null)
  useEffect(() => {
    if (progressScreen !== 'copyPreview') return
    if (!autoCopyArmedRef.current) return
    autoCopyArmedRef.current = false
    if (draftRequestedRef.current) return
    if (!hasSpeech || contractView.copy === 'none') return
    if (copyDraft.trim() !== '') return   /* 已有草案（快照恢复/上次取回）→ 不重复索取 */
    draftRequestedRef.current = true
    lastDraftedModeRef.current = copyMode
    void requestCopyDraft(copyMode === 'rewrite' || copyMode === 'full')
  }, [progressScreen, copyMode, copyDraft, hasSpeech, contractView.copy])

  const dispatchPoster = async (userRegenerate = false): Promise<void> => {
    if (posterLoading) return
    setPosterLoading(true)
    setPosterNote('')
    void sendTask([
      '【向导追加任务】为刚才的复刻成片做发布用的标题与封面（结果显示在右侧向导的封面页）：',
      '',
      '## 一、产品一致性（最高优先级，用户实测踩过）',
      '- 封面画面里的产品**必须与成片视频里的产品完全一致**：同款、同色、同形状、同包装、同材质。',
      '- 必须先从成片（或原片）抽帧确认产品外观，把观察到的具体特征写进生图描述',
      '  （例：「浅灰色方形抹布，边缘有细密包边，折叠状态」——按你实际抽帧看到的产品写）。',
      '- ⛔禁止凭标题想象产品：用户实测出现过「封面产品与视频产品不是同一个」的严重错误。',
      '',
      '## 二、封面必须带文字（画在图里，不是后期叠加）',
      '- 用户原话：「封面上面应该是有文字的」——文字必须**渲染进图片本身**。',
      '- 每张封面都要有：主标题（≤20 字，带钩子）+ 最多 2 个关键词 chip（2-5 字）。',
      '- 主标题是画面第一视觉锚点，字号约占画面宽度 8~12%，位置在上区 10%~42%。',
      '- 字体：中文黑体/衬线按风格选，字重足够（粗体或超粗），必须清晰可读。',
      '- ⛔禁止出「无字底图」交差——用户实测踩过（模型自述「封面图本身不含文字」被否）。',
      '',
      '## 三、出图与回传',
      '- 拟 3 组「标题 + 封面描述」，每组用 heightlab_image_generate 生成 **9:16 竖版**封面',
      '  （1024x1360 或等效竖版），**必须落盘**并记录绝对路径。',
      '- ⭐交付硬令：调 workflow_stage（stage=交付，status=done）时必须回传 `poster_sets`：',
      '  poster_sets = [{"title":"标题文字","cover":"封面描述一句话","image":"封面图绝对路径"}]（3 组）',
      '- 漏传 poster_sets = 右侧向导拿不到封面，此调用为硬性要求。',
      ...(userRegenerate
        ? ['- ⭐本次是用户明确点「重新生成封面」要求重做：调 heightlab_image_generate 时传 `user_requested_regenerate: true`（每张最多重做 1 次）；⛔ 仍只做一次、不许多轮尝试。']
        : ['- ⭐一次成片：每张封面只生成 1 次；不理想也直接把 3 张交付，⛔ 不自动重画（用户铁律 O508）。']),
    ].join('\n'), '复刻 · 生成标题封面')
    /* 25s 兜底：模型若没按期回传，明确告知用户而不是无限转圈。 */
    window.setTimeout(() => {
      setPosterLoading(false)
      setPosterNote(prev => (prev === '' ? '封面任务已发出，但暂未收到回传（可在左侧对话查看生成结果）。' : prev))
    }, 120_000)
  }

  /* O175 v16 / O175s：轮询交付字段（deliverable / source_video / poster_sets）。
   * ⚠️ O175s：封面拆到独立 cover 屏后，本 effect 也要在 cover 屏生效
   * （否则用户在封面页看不到刚生成的封面）。 */
  useEffect(() => {
    if (screen !== 'result' && screen !== 'cover' && screen !== 'semantic') return
    const iv = window.setInterval(async () => {
      try {
        const res = await fetch(`/hl/workflow-state?session=${encodeURIComponent(sessionId)}`)
        const raw = (await res.json()) as Record<string, unknown>
        const w = (raw.workflow ?? raw) as Record<string, unknown>
        const k = (key: string): unknown => raw[key] ?? w[key]
        /* ⭐O571（1219）：语义改造理解——轮询 semantic_plan 与素材问答回答。 */
        if (screen === 'semantic') {
          const sp = k('semantic_plan')
          const sa = k('semantic_answers')
          const serverAnswers = sa !== null && typeof sa === 'object' && !Array.isArray(sa)
            ? sa as Record<string, string>
            : null
          if (sp !== null && typeof sp === 'object' && !Array.isArray(sp)) {
            /* ⭐O617/R1：方案先归一化（中文层/中文 copy.mode → canonical），并保留用户在右侧
             * 「我的理解」屏内联填写的答案（本地编辑优先于服务端旧值），避免轮询冲掉。 */
            setSemanticPlan((prev) => {
              const norm = normalizeSemanticPlanLite(sp) as unknown as SemanticPlan
              const answers = { ...(serverAnswers ?? {}), ...(norm.answers ?? {}), ...(prev?.answers ?? {}) }
              const merged: SemanticPlan = { ...norm, ...(Object.keys(answers).length > 0 ? { answers } : {}) }
              return prev !== null && JSON.stringify(prev) === JSON.stringify(merged) ? prev : merged
            })
            setSemanticLoading(false)
            setSemanticError('')
          } else if (serverAnswers !== null) {
            setSemanticPlan(prev => prev === null ? prev : { ...prev, answers: { ...serverAnswers, ...(prev.answers ?? {}) } })
          }
          if (semanticLoading) {
            const st = k('status')
            if (st === 'blocked') {
              setSemanticLoading(false)
              setSemanticError('这次没理解成功，可以返回改一下描述，或点「重新理解」再试。')
            }
          }
          return
        }
        /* O175 v25（1130 用户实测「左右进度不同步」的**自愈**）：
         * 若结果页发现引擎其实还在跑（stage=生成 且 status=start），说明向导是
         * 被中途的旧 done 骗进结果页的（v24 已堵住入口，但历史卡死态需要自愈）。
         * 自动退回生成态继续跟随真实进度——**宁可回到"进行中"也不留在虚假的"完成了"**。 */
        const stageNow = typeof k('stage') === 'string' ? String(k('stage')) : ''
        const statusNow = typeof k('status') === 'string' ? String(k('status')) : ''
        if (stageNow === '生成' && statusNow === 'start') {
          setResultNote('引擎仍在生成中，已自动切回进度视图…')
          goNext('generating')
          return
        }
        const d = k('deliverable')
        if (typeof d === 'string' && d !== '') {
          if (upgrade2kBusyRef.current && upgrade2kPrevRef.current !== null && d !== upgrade2kPrevRef.current) {
            upgrade2kBusyRef.current = false
            setUpgrade2kBusy(false)
            setUpgrade2kNote('已提升到 2K 超清（原 768P 保留）。')
            setUpgradedTier('2K')
          }
          setDeliverable(d)
          /* O175o（1130 用户实测「结果页成功了却还写着『上次这一步没有跑完』」）：
           * 那句提示是**快照恢复时**为「中断的生成」写的，一旦本会话真的交付了
           * （拿到 deliverable），它就不再成立，必须清掉——否则成功页顶着一条
           * 失败文案，用户会以为出问题。
           * ⚠️ 只清这一句固定文案，不粗暴 setResultNote('')（可能盖掉模型回传
           *    的真实 detail）。 */
          setResultNote(prev => (
            prev.includes('上次这一步没有跑完') ? '' : prev
          ))
        }
        const sv = k('source_video')
        if (typeof sv === 'string' && sv !== '') setSourceVideo(sv)
        const ps = k('poster_sets')
        if (Array.isArray(ps) && ps.length > 0) {
          const rows = ps
            .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
            .map(x => ({
              title: String(x.title ?? ''),
              cover: String(x.cover ?? ''),
              ...(typeof x.image === 'string' && x.image !== '' ? { image: x.image } : {}),
            }))
          if (rows.length > 0) {
            setPosterSets(rows)
            setPosterLoading(false)
            setPosterNote('已生成 3 组标题与封面，选一个即可用于发布。')
          }
        }
      } catch { /* 宿主未就绪：保持现状 */ }
    }, 3000)
    return () => { window.clearInterval(iv) }
    /* O175o：依赖补 sessionId——轮询已改为精确 session（原 latest=1 会读到
     * 别的会话的状态，结果页拿不到本会话 deliverable → 双栏播放器空白）。 */
  }, [screen, sessionId])

  /* —— 真实工作流进度轮询（与经典 ConsoleBody 同端点）—— */
  useEffect(() => {
    /* ⭐⭐O175af（1130 用户实测「左侧和右侧同步吗？」）：
     * 旧实现只在这两屏轮询 → 一旦 blocked 跳到 `analyzeFailed` 就**再也不会观察**，
     * 用户重试后右侧永远停在旧错误上（实测停 16 分钟）。
     *
     * 现在把 `analyzeFailed`（失败屏）也纳入观察范围：
     *   · 失败屏期间继续轮询，一旦左侧重试推进（status 变 start/done），
     *     自动把用户带回对应流程屏，右侧始终跟得上左侧；
     *   · 失败屏用**慢轮询**（15s），避免无意义的高频请求。 */
    const observingFailure = screen === 'analyzeFailed'
    if (screen !== 'analyzing' && screen !== 'generating' && !observingFailure) return
    const start = Date.now()
    /* O175 v9（用户 05:39 三截图「左侧任务才 1/5，右侧已 92%」）：进度数字
     * **禁止时间空跑**——旧版每秒向 92% 缓动封顶，与真实进度完全脱钩（引擎
     * 还在第一步，数字已 92%）。新规则=只按真实信号前进：
     * ①workflow_stage 汇报是唯一台阶（poll 里 STAGE_FLOOR 只抬下限，O480）；
     * ②引擎运行中（[data-chat-running] 在）才允许向「台阶+12」窄带缓慢
     *   爬升（done 前硬顶 90%——旧版假 92% 从此不可能出现）；
     * ③引擎空闲即冻结——宁可停在低位也不虚报。 */
    let stageBase = 0
    /* O175 v11：清单全完成时刻（0=未触发）；引擎空闲满 4s 才翻页。 */
    let allDoneSince = 0
    const cap = (): number => Math.min(stageBase > 0 ? stageBase + 12 : (screen === 'analyzing' ? 24 : 48), 90)
    const tick = window.setInterval(() => {
      /* O175af：失败屏不推进进度条（任务确实停了，再爬数字就是虚报）。 */
      if (observingFailure) return
      /* O175 v11（用户令「精准的进度对应」）：有真实任务清单时，进度=完成度
       * （done 项 + 进行中项 45% 权重）/总数 × 90，与左侧任务条逐项同步；
       * 无清单（模型没建 todo）才回落 v9 台阶窄带。 */
      const list = todosRef.current ?? []
      if (list.length > 0) {
        /* ⭐O559：右侧进度文案也只用模板标准业务步骤（与左侧任务卡同源），不显示模型内部工作描述。 */
        const curated = wrapTemplateTodos(list as never[], undefined, { encapsulated: true, template: '视频复刻' })
        const done = curated.filter(t => t.status === 'completed').length
        const active = curated.find(t => t.status === 'in_progress')
        const real = (done + (active !== undefined ? 0.45 : 0)) / curated.length
        const pct = Math.min(90, Math.round(real * 90))
        setProg(p => ({
          pct: Math.min(90, Math.max(p.pct, pct)),
          text: active?.content ?? p.text,
        }))
        return
      }
      /* O176g：同 stalled 检测——DOM 标记消失不代表回合结束（播放思考里的视频会触发）。 */
      const running = isTurnRunningByDom() || list.some(t => t.status !== 'completed')
      if (!running) return
      setProg((p) => {
        const next = p.pct < 6 ? 6 : p.pct + Math.max((cap() - p.pct) * 0.06, 0.15)
        const texts = screen === 'analyzing' ? ANALYZE_TEXTS : GENERATE_TEXTS
        const idx = Math.min(texts.length - 1, Math.floor((Date.now() - start) / 9000))
        return { pct: Math.min(cap(), next), text: texts[idx] ?? p.text }
      })
    }, 1000)
    const poll = window.setInterval(async () => {
      /* O175 v11（用户实测「明明已经完事了，右侧还没完事」）：任务清单全部
       * 完成 + 引擎空闲 ≥4s（同一 v8 缓冲，让最后一拍 workflow_stage 先到）
       * = 无需依赖模型汇报也能如实翻页。清单未全完成/引擎仍在跑则清零。 */
      const list = todosRef.current ?? []
      /* ⭐⭐O175cq（1202 全链审计，**P1 假成功链**）：
       *
       * `useProjection('todos')` 是**会话级**投影：`turn/end` 保留清单，
       * 只有 `turn/start` 才清空。而这里原来只要「非空 + 全 completed」就翻页：
       *   ① 用户在同一会话先用普通对话跑完一个 todo 清单（清单留着）
       *   ② 再打开复刻向导点「下一步」（发起拆解）
       *   ③ 新回合的 turn/start 还没清清单 → 4 秒后右侧自己跳「拆解完成」
       *   ④ 生成阶段同理，直接跳结果页
       * 全程没有任何拆解或生成，用户看到的却是「完成了」= **假成功**。
       *
       * 两道守卫：
       *   · `dispatchedRef.current !== null` —— 必须**本轮**派发过任务；
       *   · 生成阶段翻结果页前 `deliverable` 必须真的存在 —— 无产物不假报
       *     （与 I10eu 海报侧同一条铁律）。 */
      const dispatchedThisTurn = dispatchedRef.current !== null
      if (dispatchedThisTurn && list.length > 0 && list.every(t => t.status === 'completed')) {
        /* O176g：这里必须比原来更**保守**——只在「DOM 标记也没了 **且** 清单全完成」
         * 时才翻页，避免消息重排导致提前跳页（用户实测「状态丢了」的同源问题）。 */
        const running = isTurnRunningByDom()
        if (!running) {
          if (allDoneSince === 0) allDoneSince = Date.now()
          else if (Date.now() - allDoneSince > 4000) {
            /* 生成阶段：没有成片就不许翻结果页（翻过去只会看到空播放器 + 「完成了」）。 */
            if (screen !== 'analyzing' && (deliverable === null || deliverable === '')) {
              allDoneSince = 0
            } else {
              window.clearInterval(tick)
              window.clearInterval(poll)
              setProg(p => ({ ...p, pct: 100 }))
              if (screen === 'analyzing') {
                setResultNote('任务清单已全部完成（左侧对话可查看明细）。')
                goNext('analyzeResult')
              } else {
                goNext('result')
              }
              return
            }
          }
        } else {
          allDoneSince = 0
        }
      } else {
        allDoneSince = 0
      }
      try {
        /* O175 v6 终修（量测定案）：模型经 workflowStage 工具写「最新工作流文件」
         * （工具拿不到 UI 会话 id → 落 default，读取端取目录最新）——向导**轮询
         * latest** 与之配对（经典控制台同款）。钉会话由任务文本「禁止 new_chat」
         * 承担；updated_at ≥ 派发时刻-5s 作时间窗，旧汇报不误触发。 */
        const res = await fetch(`/hl/workflow-state?session=${encodeURIComponent(sessionId)}`)
        if (sessionIdRef.current !== sessionId) return
        const raw = (await res.json()) as WfStateResponse
        const w = raw.workflow ?? raw
        /* ⭐O637（R2/R4，1222）：会话日志推断（inferred_from=session_log）只用于「历史会话右栏显示」，
         * ⛔ 不能当真实阶段推进依据（拆解进行中无 workflow_stage 调用时被推断成 done → 提前跳「拆解完成」）。
         * 推断态一律不触发 analyzing/generating 的 done/失败跳屏；真实 workflow-state 文件出现后再跟随。 */
        if ((w as { inferred_from?: string }).inferred_from === 'session_log'
          && (screen === 'analyzing' || screen === 'generating')) return
        const updatedAt = Date.parse(raw.updated_at ?? w.updated_at ?? '')
        if (Number.isFinite(updatedAt) && updatedAt < dispatchTimeRef.current) return
        /* O175 v7（用户实测「拆解失败却显示成功」）：失败必须显性呈现——
         * blocked → 失败屏（原因+兜底动作），绝不假装成功。
         *
         * ⭐⭐O175af（1130 用户实测「他好像有失败…左侧和右侧同步吗？」）：
         * 旧实现在这里 `clearInterval(poll)` **永久杀掉轮询**，且不论哪个阶段都跳
         * 「拆解失败」。实测后果：左侧已推进到「第1段成功/第2段异常/第3-6段失败」，
         * 右侧仍停在 16 分钟前那条「产品图门禁」旧错误上，用户完全看不到新进展。
         *
         * 新语义：
         *  · **不杀轮询**——只把它降频（下方 `blocked` 态走 15s 慢轮询），
         *    这样用户重试后右侧能自动跟上；
         *  · 按 `stage` 判定失败发生在哪个阶段，写进 `failedStage`
         *    供失败屏分支（O175ac）；
         *  · 记录 `failedAt`，让失败屏能显示「这条有多旧」。 */
        if (w.status === 'blocked') {
          const stageOfBlocked = typeof w.stage === 'string' ? w.stage : ''
          const inGenerate = stageOfBlocked === '生成' || stageOfBlocked === '质检' || stageOfBlocked === '交付'
          setFailedStage(inGenerate ? 'generate' : 'analyze')
          setFailedAt(Number.isFinite(updatedAt) ? updatedAt : Date.now())
          /* ⭐O175ag：不再透传 detail（含任务ID/上游/额度/工具名等商业机密）。
           * 用户可见文案只按**阶段**给产品化语言，技术细节留给日志。
           * O175aq：写 failureNote（失败专用槽），不写 resultNote。 */
          setFailureNote(userFacingFailureMessage(inGenerate ? 'generate' : 'analyze'))
          /* 首次进入失败屏才翻页；已在失败屏则只更新文案（保持观察，不打断用户阅读） */
          if (screen !== 'analyzeFailed') {
            window.clearInterval(tick)   // 进度条动画停掉（任务确实停了）
            goNext('analyzeFailed')
          }
          return
        }
        /* ⭐O175af：**左侧已恢复**（status 变回 start，且状态比失败更新）→ 右侧自动跟上。
         * 这是「用户重试后右侧不再卡在旧错误上」的关键分支：
         * 失败屏期间慢轮询会走到这里，把用户直接带回正在跑的那一屏（分析中/生成中），
         * 无需用户手动点任何东西。 */
        if (screen === 'analyzeFailed' && w.status === 'start') {
          const stageNow = typeof w.stage === 'string' ? w.stage : ''
          const backToGenerate = stageNow === '生成' || stageNow === '质检' || stageNow === '交付'
          /* O175aq：恢复时**两个槽都清**——失败提示不能跟着回到正常屏。 */
          setResultNote('')
          setFailureNote('')
          setFailedAt(null)
          goNext(backToGenerate ? 'generating' : 'analyzing')
          return
        }
        if (w.status === 'done') {
          /* O175 v24（1130 真机全链实测严重虚报）：`status=done` **必须区分阶段**。
           * 事故现场：拆解 done 之后用户点「开始生成」，模型刚说「现在进入生成阶段」、
           * 对话显示「正在执行中 14 秒」，但向导已跳到第 7 步「完成了」——因为轮询
           * 读到的仍是**拆解阶段**的 done（stage='拆解'），被当成全流程完成。
           * 修：生成阶段（screen='generating'）只认 stage ∈ {交付, 完成} 的 done；
           * 拆解 done 在生成语境下一律忽略（那是上一阶段的事实，不是本次完成）。 */
          const stageOfDone = typeof w.stage === 'string' ? w.stage : ''
          const deliverDone = stageOfDone === '交付' || stageOfDone === '完成'
          if (screen === 'generating' && !deliverDone) return
          window.clearInterval(tick)
          window.clearInterval(poll)
          setProg(p => ({ ...p, pct: 100 }))
          if (screen === 'analyzing') {
            /* O175ag：详情说明也可能夹带技术细节 → 只展示「像人话」的那种，
             * 命中技术模式就退回摘要文案。 */
            const d = typeof w.detail === 'string' ? w.detail : ''
            setResultNote(d !== '' && !looksTechnical(d) ? d : '原片的脚本、分镜与钩子已提取完毕。')
            goNext('analyzeResult')
          } else {
            /* O175 v16：交付即带上模型回传的成片/原片路径（结果页播放器用）。 */
            setGenerating(false)
            const dd = (w as Record<string, unknown>).deliverable
            if (typeof dd === 'string' && dd !== '') setDeliverable(dd)
            const svv = (w as Record<string, unknown>).source_video
            if (typeof svv === 'string' && svv !== '') setSourceVideo(svv)
            /* O175 v22：**成功跑完**才置完成戳（唯一持久化触发点）。 */
            setCompletedAt(new Date().toISOString())
            goNext('result')
          }
          return
        }
        if (typeof w.stage === 'string' && STAGE_FLOOR[w.stage] !== undefined) {
          const floor = STAGE_FLOOR[w.stage] ?? 0
          /* O175 v9：真实台阶同时抬高爬升窄带（cap 由 stageBase 派生）。 */
          stageBase = Math.max(stageBase, floor)
          /* ⭐O480：只把**下限**抬上去，文案如实写「已进入 X 阶段」，
           * ⛔ 不再写「${w.stage}中…」这种暗示"正在高速推进"的说法。 */
          const userStage = w.stage === '质检' ? '合成成片' : w.stage
          setProg(p => (floor > p.pct ? { pct: floor, text: `已进入「${userStage}」阶段（等待真实进度）` } : p))
        }
        /* ⭐⭐O616（R4，1222）：生成屏读**真实分段进度**（/hl/task-progress ← 任务目录 seg 台账），
         * 有真实段数后覆盖 68% 台阶下限；缺少任务目录时如实显示「正在准备分段…」。 */
        if (screen === 'generating') {
          try {
            const tr = await fetch(`/hl/task-progress?session=${encodeURIComponent(sessionId)}`).then(r => r.json()) as {
              ok?: boolean
              known?: boolean
              total?: number
              done?: number
              submitted?: number
              pct?: number
              text?: string
            }
            if (tr.ok === true && tr.known === true && typeof tr.pct === 'number' && typeof tr.text === 'string') {
              const pct = tr.pct
              const text = tr.text
              setProg(p => (p.pct === pct && p.text === text ? p : { pct, text }))
            }
          } catch { /* 宿主未就绪：继续等待 */ }
        }
      } catch { /* 宿主未就绪：继续模拟进度 */ }
      /* O175af：失败屏用慢轮询（15s）——只为「左侧恢复后右侧能跟上」，
       * 不需要 2.5s 的高频。正常进度期保持 2.5s。 */
    }, observingFailure ? 15_000 : 2_500)
    return () => {
      window.clearInterval(tick)
      window.clearInterval(poll)
    }
  }, [screen, sessionId])

  /* 挂载即探测本会话是否已有进行中的工作流（切走再切回时续显加载态）。
   *
   * ⭐O175j（1130 用户实测「剪辑 100% 是错的吧」的**第二层根因**）：
   * 这个探测与「快照恢复」是两条并行逻辑，后者先跑把 screen 设成
   * `copyPreview`（回退后的稳定屏），然后**本探测又把 screen 强行改回
   * `generating`** —— 因为 workflow-state 里这条任务确实还是
   * `stage=拆解 / status=start`（那次生成中途失败，状态永远停在 start）。
   * 结果：用户看到的还是「正在剪辑 0%」的假加载页。
   *
   * 修法：**有快照时以快照为准，探测直接让路**（快照是"用户上次看到的
   * 那一步"的权威记录；workflow-state 只是模型汇报的状态机，可能因中断
   * 而停在过期值）。只有没有快照的新会话才由探测续显加载态。 */
  useEffect(() => {
    void (async () => {
      /* 等快照恢复完成后才决定是否接管——两个 effect 是并行启动的，
       * 不加这段等待会出现竞态：探测先跑，把 screen 设成 generating，
       * 随后快照又改回来（用户看到闪一下）；更糟的是快照先恢复、
       * 探测后覆盖（用户最终看到假加载页，正是本次实测的现象）。 */
      for (let i = 0; i < 20 && !hydratedRef.current; i += 1) {
        await new Promise(r => window.setTimeout(r, 50))
      }
      /* 有快照 → 以快照为准，本探测不接管 screen。⭐O539：首页点卡全新开始同样不接管。 */
      if (snapshotRestoredRef.current || freshEntry === true) return
      try {
        /* ⭐O175l（1130 用户实测「我在开始页面点击模板，还没用呢，右侧就显示
         * 『正在剪辑』」）——**这是 O175d 那次修复引入的回归，必须记下来**：
         *
         * O175d 时我为了解决「右侧读不到状态」，给这个探测加了
         * 「精确未命中 → 回退 ?latest=1（2 分钟新鲜度窗）」。但 latest 取的是
         * 目录里 mtime 最新的那个文件——**可能是别的会话的**。于是：
         *   用户在开始页点模板 → 新会话没有任何任务 →
         *   但上一分钟刚跑过复刻的会话文件还「新鲜」→ 被当成自己的 →
         *   goNext('generating') → 右栏显示「正在剪辑 38%」。
         * 这正是 v7 早就修掉的坑（见下方 v7 注释），我重复踩了一次。
         *
         * 现在只认**精确命中本会话**（v7 语义）：
         *   · 跨会话污染在源头消除，新会话永远是干净的 upload 首屏；
         *   · O175d 的真实根因（current-session.json 写读不同源，导致工具只能
         *     写 default.json）已在宿主侧修好——实测能写出
         *     `session-<UI id>.json`，所以精确命中已经可靠，不再需要 latest 兜底。
         * ⛔不要再把 latest 兜底加回来。要解决"读不到"，去修写入端（让文件
         *   落到正确的会话名下），而不是放宽读取端（那必然污染新会话）。 */
        const exactRes = await fetch(`/hl/workflow-state?session=${encodeURIComponent(sessionId)}`)
        const exactRaw = (await exactRes.json()) as WfStateResponse
        const w: WfStateResponse = exactRaw.workflow ?? (exactRaw as WfStateResponse)
        /* O175 v7：只有「进行中」的工作流才续显加载态——done/blocked 不跳
         *（用户实测：别的会话的失败/完成态让新会话啥也没干就"正在拆解"）。 */
        if (w.template !== '视频复刻' || w.status === 'done' || w.status === 'blocked') return
        goNext(w.stage === '拆解' ? 'analyzing' : 'generating')
      } catch { /* 静默 */ }
    })()
  }, [sessionId, freshEntry])

  /* ── ⭐⭐O227（2026-12-03 用户实测「选了等于没选」）声音资产清单 ──────
   *
   * ⛔ 旧实现读 `/hl/assets` 再筛 `kind === '声音'` —— **这个筛法永远是空的**。
   *   实测：`/hl/assets` 返回 302 条（产品 7 / 其他 117 / 视频 178），
   *   `kind:"声音"` **0 条**。因为声音资产住在 `voice_meta`（`/hl/voices`），
   *   通用 registry 里根本没有声音条目 —— 全仓没有任何代码把 `/hl/voices`
   *   写进 registry。
   *   即使 registry 里真有声音条目也不能用：registry id 形如
   *   `asset-<时间戳>-<随机>`（heightlab-host-api.ts:3700），而云端只认
   *   `/^hlvoice-[A-Za-z0-9_-]+$/`（audio.ts:64）→ 会被 400 拒绝。
   *
   * ✅ 改读 `/hl/voices`（声音资产的唯一真源），id 直接用 `voice_reference`
   *   （形如 `hlvoice-xxxx`），正好是 `voice_studio` 和云端校验要的那个值。
   *   与经典控制台 ConsoleBody 的做法保持一致（那里本来就是 `/hl/voices`）。
   *
   * 只收 `status === 'ready'` 的：克隆中的声音拿去合成必然失败，
   * 列出来只会让用户选到一个「选了报错」的项。 */
  /* ⭐O729：进入声音屏读一次克隆声音远程开关；关闭时不显示「现在录制」，并清掉草稿里残留的克隆音色选择（人物原声 charvoice: 不受影响）。 */
  useEffect(() => {
    if (screen !== 'copyVoice') return
    let cancelled = false
    void (async () => {
      try {
        const r = await fetch('/hl/voice-clone/status')
        const j = await r.json().catch(() => ({})) as { enabled?: unknown }
        const on = r.ok && j.enabled === true
        if (cancelled) return
        setVoiceCloneEnabled(on)
        if (!on) {
          setVoiceRecordOpen(false)
          setVoiceAsset(prev => (prev !== null && !String(prev.id).startsWith('charvoice:') ? null : prev))
        }
      } catch {
        if (!cancelled) setVoiceCloneEnabled(false)
      }
    })()
    return () => { cancelled = true }
  }, [screen])

  useEffect(() => {
    if (voiceMode !== 'asset') return
    let cancelled = false
    void (async () => {
      try {
        /* ⭐O402：合并独立克隆音色（/hl/voices）+ 人物资产原声（/hl/characters） */
        const combined = await fetchCombinedVoices()
        if (!cancelled) {
          setAssetList(combined.map(v => ({
            id: v.ref, name: v.name,
            ...(v.audioUrl !== undefined ? { audioUrl: v.audioUrl } : {}),
            isCharacterVoice: v.isCharacterVoice,
          })))
        }
      } catch { /* 静默 */ }
    })()
    return () => { cancelled = true }
    /* ⭐O497：同「换人物」屏——新建成的人物原声也要立刻出现在声音清单里 */
  }, [voiceMode, charactersVersion])

  /* ⭐O176e：进「换人物」屏时加载一次人物资产清单（按需，不在挂载时浪费请求）。
   * 只取形状正确的条目——`frame_urls` 与 `video_url` 都缺的条目对生成没用，
   * 列出来只会让用户选到一个「选了等于没选」的项。 */
  /* ⭐O497：人物资产变更事件（形象定制 / 资产页 / 工具栏 创建或删除人物后广播）。 */
  useEffect(() => {
    const onChanged = (): void => { setCharactersVersion(v => v + 1) }
    window.addEventListener('hl:characters-changed', onChanged)
    return () => window.removeEventListener('hl:characters-changed', onChanged)
  }, [])

  useEffect(() => {
    /* ⭐O617/R1：进入「我的理解」屏也要加载人物资产清单（方案点名人物时可按名唯一匹配自动选中）。 */
    if (screen !== 'character' && screen !== 'semantic') return
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch('/hl/characters')
        if (!res.ok) return
        const j = (await res.json()) as { items?: Array<Record<string, unknown>> }
        if (!cancelled) setCharacterList(characterRowsFromApi(j))
      } catch { /* 静默：清单拿不到不影响「自己传图」这条主路径 */ }
    })()
    return () => { cancelled = true }
  }, [screen, charactersVersion])

  /* —— 文件选择与上传 —— */
  const pickVideo = async (file: File): Promise<void> => {
    const localUrl = URL.createObjectURL(file)
    const row: PickedFile = { name: file.name, size: file.size, uploading: true, localUrl }
    setSource(row)
    try {
      const path = await uploadAsset('video', file)
      setSource({ ...row, path, uploading: false })
      setUploadNote('')
      registerAsset('视频', file.name, path)
    } catch (err) {
      /* ⭐O634b（1222 实测「传视频传不上去」）：不再静默重置上传框，明确提示原因（登录/磁盘满/格式/过大）。 */
      setUploadNote(err instanceof Error ? err.message : '视频上传失败，请重试')
      setSource(null)
    }
  }

  /* ⭐O417（1213 用户实测：上传 .png 实为 MP4，read_image 白耗一轮）：
   * 按 magic bytes 嗅探真实文件类型——图片槽只接受 PNG/JPEG/GIF/WebP。
   * 返回 null=是图片；返回原因串=不是图片（明确提示 + 不送上传，避免模型盲试）。 */
  const sniffImageReject = async (file: File): Promise<string | null> => {
    try {
      const buf = new Uint8Array(await file.slice(0, 12).arrayBuffer())
      const b = (i: number): number => buf[i] ?? 0
      const png = b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47
      const jpeg = b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff
      const gif = b(0) === 0x47 && b(1) === 0x49 && b(2) === 0x46
      const webp = b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46
        && b(8) === 0x57 && b(9) === 0x45 && b(10) === 0x42 && b(11) === 0x50
      if (png || jpeg || gif || webp) return null
      const ftyp = b(4) === 0x66 && b(5) === 0x74 && b(6) === 0x79 && b(7) === 0x70
      if (ftyp || /\.(mp4|mov|m4v|webm|avi|mkv)$/i.test(file.name)) {
        return `「${file.name}」其实是视频，不是图片（已忽略）。图片槽只收 JPG/PNG/WebP——视频请改挂到「换要复刻的视频/换场景的视频」槽。`
      }
      return `「${file.name}」不是可识别的图片格式（已忽略）。请换 JPG / PNG / WebP 图片。`
    } catch { return null }
  }

  const pickImages = async (slot: 'product' | 'character' | 'scene' | 'wardrobe' | 'accessory' | 'props', files: FileList): Promise<void> => {
    const max = slot === 'product' ? 9 : 3
    const setter = slot === 'product' ? setProductImgs : slot === 'character' ? setCharacterImgs : slot === 'wardrobe' ? setWardrobeImgs : slot === 'scene' ? setSceneImgs : (next: PickedFile[]) => setExtraImgs(prev => ({ ...prev, [slot]: next }))
    const kind = slot === 'product' ? '产品' : slot === 'character' ? '人物' : slot === 'wardrobe' ? '服装' : slot === 'scene' ? '场景' : slot === 'accessory' ? '配饰' : '道具'
    const current = slot === 'product' ? productImgs : slot === 'character' ? characterImgs : slot === 'wardrobe' ? wardrobeImgs : slot === 'scene' ? sceneImgs : extraImgs[slot]
    const list = [...current]
    setUploadNote('')
    for (const file of Array.from(files).slice(0, max - list.length)) {
      const reject = await sniffImageReject(file)
      if (reject !== null) { setUploadNote(reject); continue }
      const row: PickedFile = { name: file.name, size: file.size, uploading: true, localUrl: URL.createObjectURL(file) }
      list.push(row)
      setter([...list])
      try {
        const path = await uploadAsset('image', file)
        row.path = path
        row.uploading = false
        setter([...list])
        registerAsset(kind, file.name, path)
      } catch { /* 单张失败静默，其余继续 */ }
    }
  }

  /* —— 步骤序列（动态步数）——
   *
   * ⭐⭐⭐O465（1214 用户实测「文案与声音是灰的，直接跳过了」+「应该先确认文案再选声音」）：
   * **步序不再在这里手写条件**，全部从 `wizardFlow.ts` 的 `buildWizardOrder()` 派生。
   *
   * ## 事故（两个症状、一个根因）
   * 用户只勾「换产品」没勾「换文案」时：
   *   · 进度条上「文案与声音」这颗点永远是灰的、点不动；
   *   · 点下一步从「换产品」直接跳到「文案预览」，那一屏永远进不去。
   * 根因 = **同一件事在两处各写一套条件**：
   *   步序写 `changes.copy || changes.product`（认 product），
   *   前进导航写 `selKey = s === 'copyVoice' ? 'copy' : s`（只认 copy）。
   * ⇒ 这一屏「在步序里存在、但永远走不到」；进度点只允许点「到达过」的屏 ⇒ 永远灰。
   *
   * ## 顺带纠正顺序
   * 用户原话：「它应该是在确认文案之后再选声音，不能在文案之前选啊」。
   * 现在 `copyPreview`（确认文案）在 `copyVoice`（选声音）之前 —— 没定稿的文案没法决定谁念。
   *
   * ⛔ 不许在这里再加 if——加一次就会和导航再对不上一次（这就是本次 bug 的形态）。
   * 需要改步序 → 改 `wizardFlow.ts` 的 `buildWizardOrder()`，门禁会穷举 16 组合验证。 */
  /* ⭐⭐O498：步序由「原片事实（media_profile）+ 用户选择」共同决定（唯一判据 wizardFlow）。
   * 原片无口播（bgm_only/silent）→ 不出现 copyPreview / copyVoice 两屏，避免
   * 1215 实测的「文案框空 → 下一步永远灰」死锁。 */
  const order: Screen[] = buildWizardOrder(changes, sourceFacts) as Screen[]
  const stepIdx = order.indexOf(screen)
  /* 无口播原片：用户若通过旧快照/旧路径停在文案/声音屏，回到步序里的合法屏。 */
  useEffect(() => {
    if (!hydrated || sourceFacts.known !== true) return
    if (hasSpeech) return
    if (screen === 'copyPreview' || screen === 'copyChoice' || screen === 'copyVoice') {
      setScreen('select')
      setProgressScreen('select')
    }
  }, [hydrated, sourceFacts.known, hasSpeech, screen])
  /* ⭐O175r（1130 用户实测「你看这已经是十几步了，为什么我们之前没到这一步时，
   * 显示的只有 7 步呢？」）：
   *
   * 根因：总步数是**动态**的（只有勾了改造项才 push 对应步骤），而改造项是在
   * 第 4 步「选改造项」才选定的。所以用户在 1~3 步看到的是默认 7 步，选完
   * 改造项后总数突然变成 12 步——中途变数，用户会怀疑流程出问题。
   *
   * 修法：**在第 4 步（select）之前一律显示最终会用的总步数**——即按"4 项改造
   * 全选"的最长路径算（12 步）。选完之后按真实选择算。
   * 理由：用户关心的是"总共要做多少步"，给一个只会往下减的上界比给一个
   * 中途会跳增的未知数更符合直觉；且第 4 步之后步数单调不增，不再惊吓。
   *
   * ⚠️ 只在 select 之前（upload/analyzing/analyzeResult）用上界；
   *    select 屏本身也已知道用户要勾什么（changes 已可读），照实用真实值。 */
  const beforeSelect = screen === 'upload' || screen === 'analyzing' || screen === 'analyzeResult' || screen === 'trim'
  /* ⭐O498：上界也按原片事实算——无口播原片没有文案/声音两屏，不再虚报 12 步。 */
  const maxOrder = buildWizardOrder({ product: true, character: true, scene: true, copy: true }, sourceFacts)
  const totalSteps = beforeSelect ? maxOrder.length : order.length
  const stepLabel = stepIdx >= 0 ? `第 ${stepIdx + 1} 步 · 共 ${totalSteps} 步` : ''
  /* O175m：当前是否处于「回看态」——眼前屏 ≠ 真实进度屏。
   * ⭐O175ak（1130）：顶部那颗「查看中 · 回到第 N 步」chip 已按用户要求去掉，
   * 但**回看语义本身保留**（goLook vs goNext 的区分、快照存 progressScreen 都不变）。
   * 这里保留一个内部只读判断，供将来需要时复用（下划线前缀避免 unused 报错）。 */
  const _isLookingBack = screen !== progressScreen
  void _isLookingBack

  const setChange = (key: 'product' | 'character' | 'scene' | 'copy' | 'accessory' | 'props' | 'light' | 'audio' | 'text' | 'effect' | 'action' | 'camera' | 'semantic', on: boolean): void => {
    /* ⭐O571（1219 用户令）：智能改造与手动改造层互斥——勾「智能改造」清掉其它改造项；
     * 勾任一其它改造项则关掉「智能改造」。 */
    if (key === 'semantic' && on) {
      setChanges(c => ({
        ...c, semantic: true, product: false, character: false, scene: false, copy: false,
        accessory: false, props: false, light: false, audio: false, text: false, effect: false, action: false, camera: false,
      }))
      return
    }
    if (key !== 'semantic' && on) {
      setChanges(c => ({ ...c, [key]: true, semantic: false }))
      return
    }
    setChanges(c => ({ ...c, [key]: on }))
    /* 关掉某项改造后若当前屏正好在其子步骤，退回选择页（setScreen 放在
     * updater 外，保证 updater 纯函数）。 */
    if (!on && screen === key) setScreen('select')
  }

  /* O175 v5（用户实测「粘贴抖音分享文案没法点下一步」）：用户常**整段粘贴**
   * 分享文案（链接在中间而非开头）——从任意位置提取 http(s) 链接（排除
   * 中文标点尾巴）；提取不到=下一步保持禁用并明示提示，不静默。 */
  const extractedLink = (() => {
    const m = linkUrl.match(/https?:\/\/[^\s"'<>，。；、！？）】『「]+/i)
    return m === null ? null : m[0]
  })()
  const nextDisabled = sourceMode === 'link'
    ? extractedLink === null
    : source === null || source.path === undefined

  /* 从选择页跳到第一个选中的子步骤（或直接到文案预览/规格页）。 */
  /* ⭐⭐⭐O465：前进导航**不再自己判断哪屏存在**——沿 `order` 走下一步即可。
   * 旧实现另立 `seq = ['product','character','scene','copyVoice']` + `changes[selKey]`，
   * 与步序是两份条件 ⇒ 不一致就出灰点（1214 事故）。 */
  const firstSubAfterSelect = (): Screen => nextNavigable(order, 'select') as Screen
  const nextAfter = (cur: 'product' | 'character' | 'scene' | 'accessory' | 'props' | 'light' | 'audio' | 'text' | 'effect' | 'action' | 'camera' | 'copyChoice' | 'copyVoice' | 'copyPreview'): Screen =>
    nextNavigable(order, cur) as Screen

  /* ⭐O501：换人物 4 模式（勾选卡片 + 派发文案共用同一份定义，⛔ 不在两处各写一遍）。 */
  /* ⭐O504（1215 用户拍板「把换脸先隐藏了」）：经 5 次受控实验证实，H3 在视频参考在场时
   * 无法做「只换脸」类身份移植（0/5，含官方 Ref2VA 标签与 [video editing] 框架）；
   * 唯一稳定的身份替换路径是「换整个人」（3/3）。因此 UI 只暴露 换整个人 / 只换服装，
   * face_only 与 face_wardrobe 标记 hidden 不再渲染（契约机制保留，旧快照归一到 full_person）。 */
  const CHARACTER_MODE_OPTIONS: ReadonlyArray<{ mode: CharacterMode; title: string; desc: string; hidden?: boolean }> = [
    { mode: 'face_only', title: '只换脸', desc: '脸（五官、脸型、发型）换成参考人物；服装配饰、动作、镜头保持原片（即将上线）', hidden: true },
    { mode: 'wardrobe_only', title: '只换服装', desc: '只把衣服/配饰换成新服装；脸、发型、肤色、手部保持原片' },
    { mode: 'face_wardrobe', title: '换脸 + 换服装', desc: '脸（五官、脸型、发型）换成参考人物 + 服装配饰换成新服装；动作、镜头保持原片（即将上线）', hidden: true },
    { mode: 'full_person', title: '换整个人', desc: '脸、发型、肤色、手部、身材、服装配饰全部换成参考人物' },
  ]

  /* ⭐O557（1219）：更多可换元素（默认折叠）。每层独立、勾选才在步序里出现对应屏；不勾 = 保持原片。 */
  const MORE_LAYER_OPTIONS: ReadonlyArray<{
    key: 'accessory' | 'props' | 'light' | 'audio' | 'text' | 'effect' | 'action' | 'camera'
    title: string
    desc: string
  }> = [
    { key: 'accessory', title: '配饰', desc: '换手表、眼镜、项链、包、帽子等佩戴物' },
    { key: 'props', title: '道具', desc: '换杯子、工具、摆件等画面里的道具' },
    { key: 'light', title: '光线色调', desc: '调整时间、天气、冷暖、影棚感等氛围' },
    { key: 'audio', title: '配乐/音效', desc: '更换背景音乐或环境声' },
    { key: 'text', title: '字幕/花字', desc: '改写或去掉画面字幕、花字贴纸' },
    { key: 'effect', title: '动效转场', desc: '替换或去掉原片的动效与转场' },
    { key: 'action', title: '动作表演', desc: '调整人物动作与情绪表演（像素复刻慎用）' },
    { key: 'camera', title: '镜头节奏', desc: '调整景别、机位、运镜与剪辑节奏（像素复刻慎用）' },
  ]
  const hasAnyReplacement = (c: { product: boolean; character: boolean; scene: boolean } & Record<string, unknown>): boolean =>
    c.product || c.character || c.scene
    || MORE_LAYER_OPTIONS.some(o => c[o.key] === true)

  /* —— 小部件 —— */
  const primaryBtn = (label: string, disabled: boolean, onClick: () => void): ReactNode => (
    <button
      type="button"
      className={`${css.wizBtn} ${css.wizBtnPrimary} ${disabled ? css.wizBtnDisabled : ''}`}
      disabled={disabled}
      onClick={onClick}
    >
      {label}
    </button>
  )

  const ghostBtn = (label: string, onClick: () => void): ReactNode => (
    <button type="button" className={`${css.wizBtn} ${css.wizBtnGhost}`} onClick={onClick}>{label}</button>
  )

  /* 视频上传仍用带 footer 的原始 dropZone（链接输入框在卡片内底部）。
   * 图片三屏已改用下方 imagePicker（O175x 框内网格 + O175w 粘贴通道）。 */
  const dropZone = (
    label: string, hint: string, accept: string, multiple: boolean,
    onFiles: (files: FileList) => void, footer?: ReactNode,
  ): ReactNode => (
    <DropZone label={label} hint={hint} accept={accept} multiple={multiple} onFiles={onFiles} footer={footer} />
  )

  /* ⭐⭐O175x（1130 用户拍板）：
   * 「照片上传之后应该是在上传的框里，不应该在它外边。上传的框里再有一个小框，
   *   是加号就行了，你懂吗？先进的软件都是这样的。」
   *
   * 旧形态：`dropZone(...)` 与 `imageRows(...)` 是**并列兄弟节点** →
   *   有图之后虚线框仍显示大图标 +「添加产品照片 / JPG / PNG，最多 9 张」，
   *   缩略图排在框**下方外面**，看起来像两块不相干的东西。
   *
   * 新形态（先进软件通用做法，三屏共用）：
   *   · 空态：整块虚线框 = 大图标 + 文案，点击选文件（原样保留）；
   *   · 有图：同一块虚线框内部渲染 `[...缩略图, 「+」格子]` 网格，
   *     「+」与缩略图同尺寸、虚线边、居中，点击继续追加；
   *   · 满额时「+」消失；
   *   · 有图后不再显示大图标与大提示文案（避免与缩略图抢视线）。
   *
   * ⭐O175w（1130 实测）：原生文件选择器在 Tauri 下是屏幕外的 NSOpenPanel，
   *   任何自动化都无法驱动 → 用户必须手点。加**粘贴通道**：
   *   聚焦本区域后 Cmd+V 可直接从剪贴板上传图片（截图/复制的图），
   *   既是最符合直觉的操作，也是唯一能被脚本/测试驱动的入口。
   */
  const imagePicker = (
    kind: 'product' | 'character' | 'scene' | 'wardrobe' | 'accessory' | 'props',
    list: PickedFile[],
    max: number,
    onRemove: (idx: number) => void,
  ): ReactNode => {
    const full = list.length >= max
    const zoneLabel = kind === 'product' ? '添加产品照片' : kind === 'character' ? '添加人物照片' : kind === 'wardrobe' ? '添加服装照片' : kind === 'scene' ? '添加场景照片' : kind === 'accessory' ? '添加配饰照片' : '添加道具照片'
    const zoneHint = `JPG / PNG，最多 ${max} 张${kind === 'product' ? '（白底/实拍更准）' : kind === 'wardrobe' ? '（选填；传了就以图为准）' : kind === 'accessory' || kind === 'props' ? '（选填；传了就以图为准）' : ''}`
    const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>): void => {
      const files = Array.from(e.clipboardData?.files ?? []).filter(f => f.type.startsWith('image/'))
      if (files.length === 0) return
      e.preventDefault()
      /* 复用 pickImages 的上传链路：构造一个 FileList 兼容对象不方便，
       * 这里直接用同一套逻辑（逐张 uploadAsset）。 */
      void (async () => {
        for (const file of files.slice(0, max - list.length)) {
          await pickImages(kind, [file] as unknown as FileList)
        }
      })()
    }
    return (
      <div
        className={css.wizDrop}
        onPaste={handlePaste}
        tabIndex={0}
        style={list.length > 0 ? { padding: 10 } : undefined}
      >
        {list.length === 0 ? (
          <DropZone label={zoneLabel} hint={zoneHint} accept="image/*" multiple onFiles={(files) => { void pickImages(kind, files) }} />
        ) : (
          <div className={css.wizImgGrid} style={{ marginTop: 0 }}>
            {list.map((f, i) => (
              <div key={`${f.name}-${i}`} className={css.wizImgCell}>
                {f.localUrl !== undefined ? <img src={f.localUrl} alt={f.name} /> : null}
                {f.uploading ? <span className={css.wizImgUploading}>上传中…</span> : <span className={css.wizImgOk}>✓</span>}
                <button type="button" className={css.wizImgRemove} title="移除" onClick={() => onRemove(i)}>×</button>
              </div>
            ))}
            {!full ? (
              <button
                type="button"
                className={css.wizImgCell}
                title={`继续${zoneLabel}（也可直接 Cmd+V 粘贴图片）`}
                onClick={() => { void pickAddMore(kind) }}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', background: 'transparent', border: '1px dashed currentColor', opacity: 0.5 }}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </button>
            ) : null}
          </div>
        )}
        {list.length > 0 ? (
          <div style={{ fontSize: 11, opacity: 0.55, marginTop: 6, textAlign: 'center' }}>
            {list.length}/{max} · 点「+」继续添加，或直接 Cmd+V 粘贴图片
          </div>
        ) : null}
        {uploadNote !== '' ? (
          <div style={{ fontSize: 12, color: '#b45309', marginTop: 6, textAlign: 'center' }} role="alert">{uploadNote}</div>
        ) : null}
      </div>
    )
  }
  /** 「+」格子：调起同一个文件选择器（复用隐藏 input 的 click）。 */
  const pickAddMore = async (kind: 'product' | 'character' | 'scene' | 'wardrobe' | 'accessory' | 'props'): Promise<void> => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.multiple = true
    input.onchange = () => { if (input.files !== null && input.files.length > 0) void pickImages(kind, input.files) }
    input.click()
  }

  /* —— 各屏渲染 —— */
  /* ✅ O266（2026-12-04 用户拍板）：「30 秒看懂视频复刻」教程卡取消 ——
   * 用户原话：「当时是测试用的，现在可以取消了，然后下面页面整体上移就行。」
   * 该卡是 O172（1129）的「教程预览占位」（先静态卡，后续换真实教程图/视频），
   * 一直没有换过真内容。删除后 WizardShell 的 top 行（‹ › + 第 N 步）直接
   * 顶到 shell 顶部，下面内容自然整体上移。
   * ⛔ WizardShell 的 `tutorial` 参数保留（骨架能力，其它模板将来要用再传）；
   *    复刻这里不再传。
   * 回滚：恢复 tutorialCard 定义并给 WizardShell 传 `tutorial={tutorialCard}`。 */

  /* ══ O175 v21：回退导航（用户令「模板是可回退的，操作完成后可以继续回退
   * 查看每一页」）══
   * 只允许回退到**本次会话已到达过的屏**（visited），且不允许回退进
   * analyzing/generating 这类"进行中"屏（那是引擎的实时态，回退进去只会看到
   * 旧的假进度）。回退不改数据，纯查看/改稿。 */
  /* ══ O175 v22：上一步 / 下一步箭头（用户明示：「加一个箭头就可以查看上一步，
   * 可以查看下一步」）══════════════════════════════════════════════════
   * 语义：在**已走过的页序**上来回翻看（查看/改稿），不重跑任何任务。
   * - 序列 = visited 去掉 analyzing/generating（实时态不可回看）；
   * - 「下一步」只在当前已有后继时可用（不能凭空往前跳未到的页）；
   * - 回到较早页后若修改内容，后续页仍在内存里，继续「下一步」即可复查。
   * 完成后（completedAt 有值）整套页序都保留，可任意来回查看——这正是
   * 用户要的「操作完成后可以继续回退查看每一页」。 */
  /* ⭐O175k（1130 用户实测两个 bug）：
   *
   * 【Bug A】底部出现十几颗重复 chip（copyVoice/copyPreview 各 5+ 次）——
   *   因为 navSeq 直接用了 visited（**访问流水**），用户回退几次就累积几条。
   *   用户原话：「最下方『下一步』下面这些标签是干什么的？这些根本不需要啊。」
   *
   * 【Bug B】点 ‹ 上一步**没反应** ——
   *   visited = [..., copyVoice, copyPreview, copyVoice, copyPreview, copyVoice]
   *   当前 screen=copyVoice 时 lastIndexOf('copyVoice') 指向**最后一个**，
   *   navIdx-1 也是 copyVoice → setScreen 同值 = 视觉上毫无变化。
   *
   * 修法：navSeq 改成**去重后的步骤序列**（按向导 order 排序），
   *   让「上一步/下一步」与底部步骤条都基于真实步序，而不是流水账。
   *   ⛔不要改回直接用 visited——那是历史记录，不是导航序列。 */
  /* ⭐⭐⭐O175ca（1202 用户令「反哺一下爆款复刻是不是也有错误」——**有，同一个错**）：
   *
   * 原来 `computeNavSeq(visited, …)` 只保留**已访问过**的屏 →
   *   · 刚进第 1 步：圆点只有 1 个，看不出还有几步、也点不到后面
   *   · 走到第 4 步：只有 4 个点
   * 用户在海报上发现这个问题后，我反向审计复刻——**同样的实现，同样的毛病**。
   *
   * 修：导航序列 = **完整步序**（`order`），`visited` 只用于
   * 「哪些已走过（实心）」与「当前点（放大）」，并通过 `reached` 禁用未到达的点。
   * `computeNavSeq` 保留给「需要去重排序」的场景（如面包屑），不再用于导航条。 */
  const navSeq: Screen[] = order.filter(x => !['analyzing', 'generating'].includes(x))
  const navIdx = navSeq.indexOf(screen)
  /* ⭐O175ax：导航箭头 + 圆点进度条已抽到 wizardKit 的 <WizardShell>，
   * 这里只留业务需要的 classNames 映射与跳转回调。
   * ⛔ 不要在这里重新写 ‹ › 箭头和圆点条——8 个模板必须共用一套交互。 */
  /* ⭐O175ak（1130 用户拍板「经典控制台退场，不删代码，注释掉，保留回滚能力」）：
   * 入口已注释，回滚方式=取消下面这行注释。
   * ⚠️ O175ax 抽取 WizardShell 时这段注释一度被误删，已按用户要求恢复——
   *    它是「可回滚」的唯一凭证，不许再删。
   * 回看提示（「查看中 · 回到第 N 步」）同样已去掉：回看态用
   * progressScreen vs screen 已能区分，不需要额外提示词占位。 */
  // {/* <button type="button" className={css.wizClassicBtn} onClick={onExit}>经典控制台</button> */}
  const shell = (children: ReactNode): ReactNode => (
    <WizardShell
      navSeq={navSeq}
      navIdx={navIdx}
      reached={visited}
      labels={SCREEN_LABELS}
      stepLabel={stepLabel}
      onLook={goLook}
      classNames={{
        shell: css.wizShell,
        top: css.wizTop,
        navGroup: css.wizNavGroup,
        navArrow: css.wizNavArrow,
        navArrowOff: css.wizNavArrowOff,
        stepLabel: css.wizStepLabel,
        stepDots: css.wizStepDots,
        stepDot: css.wizStepDot,
        stepDotDone: css.wizStepDotDone,
        stepDotOn: css.wizStepDotOn,
      }}
    >
      {children}
    </WizardShell>
  )
  if (screen === 'upload') {
    return shell(
      <>
        <div className={css.wizTitle}>上传要复刻的视频</div>
        {/* ⭐O567 修订（1219 用户令）：隐藏复刻方式后，旧副标题不再显示；
            仅当回滚开关打开且选 storyboard 时保留原说明。 */}
        {REPLICATION_MODE_SELECTOR_VISIBLE && repMode === 'storyboard' ? (
          <div className={css.wizSub}>学它的打法，拍一条全新的（画面重新生成）</div>
        ) : null}
        {/* ⭐O567（1219 用户令）：复刻方式选择框隐藏，固定「就要这条」；改回 true 可恢复。 */}
        {REPLICATION_MODE_SELECTOR_VISIBLE ? (
          <div className={css.wizFieldBlock}>
            <span className={css.wizFieldLabel}>复刻方式</span>
            <div className={css.wizSegCtrl}>
              <button type="button" className={`${css.wizSeg} ${repMode === 'storyboard' ? css.wizSegOn : ''}`} onClick={() => setRepMode('storyboard')}>学他的打法</button>
              <button type="button" className={`${css.wizSeg} ${repMode === 'pixel' ? css.wizSegOn : ''}`} onClick={() => setRepMode('pixel')}>就要这条</button>
            </div>
          </div>
        ) : null}
        {/* O175 v2（用户拍板）：素材来源胶囊撤掉——链接入口并入上传卡（傻瓜式）。 */}
        {source === null ? (
          dropZone('点击选择视频文件', '支持 MP4 / MOV / WebM，建议 60 秒以内', 'video/mp4,video/quicktime,video/webm,video/x-m4v', false, (files) => { void pickVideo(files[0] as File) },
            <div className={css.wizLinkArea}>
              <div className={css.wizOr}><span>或</span></div>
              <input
                className={css.wizLinkInput}
                value={linkUrl}
                placeholder="没下载视频？直接粘贴链接，heightlab 自动抓取"
                onChange={(e) => { setLinkUrl(e.target.value); setSourceMode(e.target.value.trim() === '' ? 'upload' : 'link') }}
              />
              {linkUrl.trim() !== '' && extractedLink === null
                ? <div className={`${css.wizLinkHint} ${css.wizLinkHintBad}`}>未检测到链接：请粘贴包含 https:// 链接的分享文案，或直接上传视频文件</div>
                : null}
              {linkUrl.trim() !== '' && extractedLink !== null
                ? <div className={`${css.wizLinkHint} ${css.wizLinkHintOk}`}>已识别链接 ✓</div>
                : null}
            </div>)
        ) : (
          <>
            <div className={css.wizPreview}>
              {source.localUrl !== undefined ? <video src={source.localUrl} controls={false} muted /> : null}
            </div>
            <div className={css.wizFileRow}>
              <span className={css.wizFileName}>{source.name}</span>
              <span className={css.wizFileSize}>{formatSize(source.size)}</span>
              {source.uploading ? (
                <>
                  <span className={css.wizFileBar}><div /></span>
                  <span className={css.wizFileState}>上传中…</span>
                </>
              ) : (
                <span className={css.wizFileOk}>已上传 ✓</span>
              )}
              <button type="button" className={css.wizFileBtn} onClick={() => setSource(null)}>重选</button>
            </div>
          </>
        )}
        {uploadNote !== '' ? <div className={css.wizSub} style={{ color: '#b45309' }}>{uploadNote}</div> : null}
        <div className={css.wizActions}>
          {primaryBtn('下一步', nextDisabled || cacheChecking, () => { void startAnalyzeFromUpload() })}
        </div>
      </>,
    )
  }

  if (screen === 'analyzing' || screen === 'generating') {
    const analyzing = screen === 'analyzing'
    /* ⭐O175q（1130 用户实测「为什么显示是『正在剪辑』呢？剪辑之前是不是还有个
     * 『生成』？比如显示『正在生成』，生成完了之后，才是『正在剪辑包装』」）：
     *
     * 用户说得对。generating 屏里有**两个真实阶段**：
     *   ① 逐段提交 MiniMax-H3 出画面 → 这是「生成」
     *   ② 拼接 + 混音 + 烧字幕 + 自检 → 这才是「剪辑包装」
     * 旧文案一律写「正在剪辑」，把生成阶段也叫成剪辑，用户无法判断到底在干什么。
     *
     * 判据用 model 汇报的 detail 关键字（workflow_stage 的 detail 会写明当前动作）：
     *   含「拼接/混音/烧/assemble/成片」→ 剪辑包装
     *   其余（提交生成/取件/抽参考帧）→ 生成
     * ⚠️ 判据只看文案关键词，属启发式；拿不准时**默认「正在生成」**——因为
     *    生成占时长绝大多数，把生成说成剪辑比反过来更误导。 */
    const stageText = prog.text ?? ''
    const inAssembly = /拼接|混音|烧[录字]|assemble|成片|字幕烧/i.test(stageText)
    const loadingLabel = analyzing ? '正在拆解' : (inAssembly ? '正在剪辑包装' : '正在生成')
    return shell(
      <div className={css.wizLoading}>
        <div className={css.wizLoadingPct}>{loadingLabel}{prog.pct > 0 ? ` ${Math.round(prog.pct)}%` : ''}</div>
        <div className={css.wizLoadingBar}><div style={{ width: `${prog.pct}%` }} /></div>
        <div className={css.wizLoadingStage}>{prog.text}（进度可在左侧对话查看实时执行）</div>
        {stalled !== null
          ? (
            <button type="button" className={css.wizBtn} onClick={() => { if (analyzing) { setResultNote('拆解已在左侧对话完成（引擎已结束）。'); goNext('analyzeResult') } else { goNext('result') } }}>
              {/* O175 v8：文案按真实成因区分——idle=回合确实已结束；timeout=45s
               * 从未见引擎运行（派发可能丢失），保持疑问式诚实标注。 */}
              {stalled === 'idle' ? '引擎已结束？进入下一步 →' : '引擎可能未启动？进入下一步 →'}
            </button>
          )
          : null}
        {/* ⭐O616（R4）：生成中隐藏演示链接（避免用户误点跳走）。 */}
      </div>,
    )
  }

  /* O175 v7：拆解失败屏（用户拍板：失败必须显性呈现+指明兜底动作）。
   * 展示失败原因 + 两个兜底动作：重试拆解 / 改为上传视频文件。 */
  /* ⭐⭐O175ac + O175af（1130 用户实测「他好像有失败…左侧和右侧同步吗？」）：
   *
   * 事故：拆解+文案全部完成（14 镜/19 句），生成阶段被上游欠费拦住，
   * 右侧却显示「拆解失败（第一步未完成）」+「常见原因：抖音登录态失效」——
   * **阶段判断错**且**归因完全错误**，会把用户引向错误排查方向（甚至白跑一遍拆解）。
   *
   * 根因：`analyzeFailed` 被当成通用失败屏复用，文案与兜底动作用全部写死成拆解场景。
   * 修法：失败屏按 `failedStage` 分支 —— 拆解失败保留原文案；生成失败换成生成专属文案，
   * 且**不再提供「改为上传视频文件」**（原片早已有了，重传毫无意义）。
   *
   * 同时（O175af）：
   *   · `blocked` 不再杀掉轮询（见轮询 effect），本屏也纳入轮询观察范围，
   *     一旦左侧重试推进，右侧能自动跟上；
   *   · 展示 `blocked` 的**完整 detail** 与**发生时间**，让用户知道这条信息有多旧。 */
  if (screen === 'analyzeFailed') {
    const failedAtGenerate = failedStage === 'generate'
    /* ⭐⭐O175ag（1130 用户明确要求，商业机密）：
     *
     * 用户原话：「这些原因不能显示出来给用户展示，这是技术层面，也是我们的商业机密，
     * 这种内容不能展示出来，同时检查整个流程是否有这种类型的泄露？」
     *
     * 旧实现把两类技术信息直接摊给用户：
     *   ① resultNote 原样透传 workflow detail —— 含任务 ID（task_rbUaLN…）、
     *      工具名（heightlab_product_normalize）、文件名（product_refs.json）、
     *      「上游服务异常」「余额不足」等供应商/成本/架构信息
     *   ② 「常见原因」把故障模式写成排查指引 —— 「上游额度/服务异常（平台侧问题）」
     *      「单个分段生成超时」= 直接暴露我们的系统分层与故障类型
     *
     * 现在：**只给产品化语言**（发生了什么 + 你能做什么），全程零技术细节。
     * 真实原因仍写在 workflow-state 与左侧对话里供内部排查，只是不呈现在这个屏。
     *
     * O175ao（1201）：原来正文（wizSub）与摘要（wizSummary）表达同一件事，
     * 用户实测截图里同一句话出现两遍 → **摘要块删除**，失败屏只留一条正文。
     * O175aq：读 `failureNote`（失败专用槽），不再读会被正常屏共用的 `resultNote`。 */
    const reusableNote = safeNote(failureNote)
    const detailText = reusableNote !== ''
      ? reusableNote
      : userFacingFailureMessage(failedAtGenerate ? 'generate' : 'analyze')
    return shell(
      <>
        <div className={css.wizTitle}>{failedAtGenerate ? '生成没完成' : '这一步没完成'}</div>
        <div className={css.wizSub}>{detailText}</div>
        <div className={css.wizActions}>
          {failedAtGenerate ? (
            <>
              {ghostBtn('回上一步改参数', () => goLook('specs'))}
              {primaryBtn('重试生成', false, () => {
                /* ⭐O175cm（1202 全链审计）：**重试必须刷新派发时刻**。
                 * 原来只清 dispatchedRef，不更新 dispatchTimeRef → 轮询的时间窗
                 * （updated_at ≥ dispatchTime-5s）仍放行**上一次的 blocked 文件**
                 * → 重试后 2.5s 内又跳回失败屏，用户以为重试没反应。 */
                dispatchedRef.current = null
                dispatchTimeRef.current = Date.now() - 5000
                setGenerating(true)
                dispatchGenerate(true)
                goNext('generating')
              })}
            </>
          ) : (
            <>
              {ghostBtn('改为上传视频文件', () => { setSourceMode('upload'); setScreen('upload') })}
              {primaryBtn('重试', false, () => {
                /* 同上：不刷新派发时刻会被上一次的 blocked 立刻弹回失败屏。 */
                dispatchedRef.current = null
                dispatchTimeRef.current = Date.now() - 5000
                dispatchAnalyze()
                goNext('analyzing')
              })}
            </>
          )}
        </div>
      </>,
    )
  }

  if (screen === 'analyzeResult') {
    /* ⭐⭐⭐O511（1216 用户实测）：「点击拆解完成时，页面只有几个标签是不对的。
     * 它其实拆解出了很多信息，应该用符合我们右侧边栏 UI 规范的形式，把拆解的内容
     * 在侧边栏里也展示出来，让用户觉得我们很高级。」
     * 「那个绿色的对勾也不应该出现，因为我们的设计风格只是黑白灰。」
     *
     * 数据 = 宿主 `/hl/scene-summary`（整理 taskDir/scene_manifest.json + media_profile）。
     * 版式 = 全黑白灰：统计瓦片（时长/画幅/镜数/分辨率）→ 钩子卡 → 分镜卡列表
     * （镜号胶囊 + 时间区间 + 景别/机位运镜 + 动作 + 物件标签 + 情绪）→ 原片信息
     * （风格/声音/字幕/小字）→ 瞬态动效（有才显示）。⛔ 无绿勾、无彩色。 */
    const sum = sceneSummary
    const fmtSec = (v: number | null): string => (v === null ? '' : `${v.toFixed(v % 1 === 0 ? 0 : 2)}s`)
    const stats: Array<{ label: string; value: string }> = []
    if (sum !== null) {
      if (sum.duration !== null) stats.push({ label: '时长', value: `${sum.duration.toFixed(2)}s` })
      if (sum.ratio !== '') stats.push({ label: '画幅', value: sum.ratio })
      const sc = sum.shotCount ?? (sum.scenes.length > 0 ? sum.scenes.length : null)
      if (sc !== null) stats.push({ label: '分镜', value: `${String(sc)} 镜` })
      if (sum.width !== null && sum.height !== null) stats.push({ label: '分辨率', value: `${String(sum.width)}×${String(sum.height)}` })
    }
    const infoRows: Array<{ key: string; val: string }> = []
    if (sum !== null) {
      if (sum.style !== '') infoRows.push({ key: '风格', val: sum.style })
      if (sum.audio !== '') infoRows.push({ key: '声音', val: sum.audio })
      /* ⭐O559（1219 商业保密）：只显示「原片是否有字幕/字幕文字」，不显示字体/描边/位置等版式配方。 */
      if (sum.subtitleFull !== '') infoRows.push({ key: '字幕文字', val: sum.subtitleFull })
      if (sum.smallText !== '') infoRows.push({ key: '小字', val: sum.smallText })
      if (sum.fps !== null) infoRows.push({ key: '帧率', val: `${String(sum.fps)}fps` })
      if (sum.note !== '') infoRows.push({ key: '镜头', val: sum.note })
    }
    return shell(
      <>
        <div className={css.wizTitle}>拆解完成</div>
        <div className={css.wizSub}>原片的脚本、分镜与钩子已提取完毕，确认无误后开始改造。</div>
        {sum !== null ? (
          <>
            {stats.length > 0 ? (
              <div className={css.wizStats}>
                {stats.map(st => (
                  <div key={st.label} className={css.wizStat}>
                    <span className={css.wizStatValue}>{st.value}</span>
                    <span className={css.wizStatLabel}>{st.label}</span>
                  </div>
                ))}
              </div>
            ) : null}
            {sum.hook !== '' ? (
              <div className={css.wizSummary}>
                <span className={css.wizKvKey} style={{ display: 'block', marginBottom: 4, width: 'auto' }}>开头钩子</span>
                {sum.hook}
              </div>
            ) : null}
            {sum.scenes.length > 0 ? (
              <>
                <div className={css.wizSectionTitle}>分镜</div>
                <div className={css.wizShotList}>
                  {sum.scenes.map(sc => (
                    <div key={`shot-${String(sc.id)}`} className={css.wizShotCard}>
                      <div className={css.wizShotHead}>
                        <span className={css.wizShotIdx}>镜 {sc.id}</span>
                        {sc.start !== null && sc.end !== null ? (
                          <span className={css.wizShotTime}>{fmtSec(sc.start)} – {fmtSec(sc.end)}</span>
                        ) : null}
                        {sc.shot !== '' ? <span className={css.wizShotKind}>{sc.shot}</span> : null}
                      </div>
                      {sc.action !== '' ? <div className={css.wizShotAction}>{sc.action}</div> : null}
                      {sc.camera !== '' ? (
                        <div className={css.wizShotMeta}>
                          <span className={css.wizShotMetaLabel}>机位</span>
                          <span>{sc.camera}</span>
                        </div>
                      ) : null}
                      {sc.emotion !== '' ? (
                        <div className={css.wizShotMeta}>
                          <span className={css.wizShotMetaLabel}>情绪</span>
                          <span>{sc.emotion}</span>
                        </div>
                      ) : null}
                      {sc.objects.length > 0 ? (
                        <div className={css.wizTagRow}>
                          {sc.objects.map(o => <span key={o} className={css.wizTag}>{o}</span>)}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              </>
            ) : null}
            {infoRows.length > 0 ? (
              <>
                <div className={css.wizSectionTitle}>原片信息</div>
                <div className={css.wizKvList}>
                  {infoRows.map(r => (
                    <div key={r.key} className={css.wizKvRow}>
                      <span className={css.wizKvKey}>{r.key}</span>
                      <span className={css.wizKvVal}>{r.val}</span>
                    </div>
                  ))}
                </div>
              </>
            ) : null}
            {sum.effects.length > 0 ? (
              <>
                <div className={css.wizSectionTitle}>瞬态动效</div>
                <div className={css.wizShotList}>
                  {sum.effects.map((ef, i) => (
                    <div key={`ef-${String(i)}`} className={css.wizShotCard}>
                      <div className={css.wizShotHead}>
                        <span className={css.wizShotTime}>
                          {ef.start !== null && ef.end !== null ? `${fmtSec(ef.start)} – ${fmtSec(ef.end)}` : ''}
                        </span>
                      </div>
                      <div className={css.wizShotAction}>{ef.desc}</div>
                    </div>
                  ))}
                </div>
              </>
            ) : null}
          </>
        ) : (
          <div className={css.wizSummary}>
            {safeNote(resultNote) !== '' ? safeNote(resultNote) : '拆解摘要已在左侧对话生成（时长 / 分镜 / 钩子），可直接进入下一步。'}
          </div>
        )}
        <div className={css.wizActions}>
          {ghostBtn('重新分析一遍', () => { setResultNote(''); setSceneSummary(null); dispatchTimeRef.current = Date.now() - 5000; dispatchAnalyze(); goNext('analyzing') })}
          {primaryBtn('下一步：选片段', false, () => goNext('trim'))}
        </div>
      </>,
    )
  }

  if (screen === 'trim') {
    /* ⭐⭐⭐O563（1219 用户令）：拆完先选要复刻哪一段——类似剪辑台：拖两端 + 输入起止秒 +
     * 分镜切点快捷选 + 画面预览；默认全片（不改 = 旧行为）。选段保存由宿主落盘并切
     * source_trim.mp4；下游工具自动按选段裁剪视图工作（不重跑拆解、不重复上传）。 */
    const dur = trimDuration > 0 ? trimDuration : Math.max(0.01, sourceFacts.durationSec || (sceneSummary?.duration ?? 0))
    const s = Math.max(0, Math.min(trimStart, Math.max(0, dur)))
    const e = Math.max(s, Math.min(trimEnd, dur))
    const selLen = Math.max(0, e - s)
    const fullSel = s <= 0.05 && e >= dur - 0.05
    const selValid = selLen >= 2 - 1e-6 && dur > 0
    const scenes = sceneSummary?.scenes ?? []
    const trimUrl = trimSourcePath !== ''
      ? `/hl/local-media?path=${encodeURIComponent(trimSourcePath)}`
      : undefined
    const applyStart = (raw: number): void => {
      trimTouchedRef.current = true
      if (!Number.isFinite(raw)) return
      const ns = Math.max(0, Math.min(raw, Math.max(0, e - 2)))
      setTrimStart(ns)
      if (trimVideoRef.current !== null) { try { trimVideoRef.current.currentTime = ns } catch { /* 忽略 */ } }
    }
    const applyEnd = (raw: number): void => {
      trimTouchedRef.current = true
      if (!Number.isFinite(raw)) return
      const ne = Math.max(Math.min(dur, s + 2), Math.min(dur, raw))
      setTrimEnd(ne)
      if (trimVideoRef.current !== null) { try { trimVideoRef.current.currentTime = Math.max(0, ne - 0.05) } catch { /* 忽略 */ } }
    }
    const selectFull = (): void => {
      trimTouchedRef.current = true
      setTrimStart(0)
      setTrimEnd(dur)
      if (trimVideoRef.current !== null) { try { trimVideoRef.current.currentTime = 0.02 } catch { /* 忽略 */ } }
    }
    const selectScene = (start: number, end: number): void => {
      trimTouchedRef.current = true
      const ns = Math.max(0, Math.min(start, dur))
      const ne = Math.max(Math.min(dur, end), Math.min(dur, ns + 2))
      setTrimStart(ns)
      setTrimEnd(ne)
      if (trimVideoRef.current !== null) { try { trimVideoRef.current.currentTime = ns } catch { /* 忽略 */ } }
    }
    /* ⭐O563 修订（1219 用户令）：默认整条一目了然，且用户可主动切到「只复刻一段」——
     * 优先选第一个分镜；没有分镜则先选前半段（时长 > 2s 才可缩短）。 */
    const pickPartial = (): void => {
      if (!fullSel) return
      const first = scenes.find(sc => sc.start !== null && sc.end !== null)
      if (first !== undefined && first.start !== null && first.end !== null) {
        selectScene(first.start, first.end)
        return
      }
      if (dur > 2) {
        trimTouchedRef.current = true
        const half = Math.round((dur / 2) * 100) / 100
        setTrimStart(0)
        setTrimEnd(Math.min(dur, Math.max(2, half)))
        if (trimVideoRef.current !== null) { try { trimVideoRef.current.currentTime = 0.02 } catch { /* 忽略 */ } }
      }
    }
    const confirmTrim = async (): Promise<void> => {
      if (!selValid || trimSaving) return
      setTrimError('')
      setTrimSaving(true)
      try {
        const res = await fetch('/hl/trim', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ session: sessionId, start: s, end: e, durationSec: dur, source: fullSel ? 'full' : 'manual' }),
        })
        const j = (await res.json()) as {
          ok?: boolean
          error?: string
          durationSec?: number
          trim?: { start?: number; end?: number } | null
        }
        if (j.ok !== true) {
          setTrimError(typeof j.error === 'string' && j.error !== '' ? j.error : '选段没有保存成功，请重试。')
          setTrimSaving(false)
          return
        }
        if (typeof j.durationSec === 'number' && j.durationSec > 0 && sourceFacts.durationSec > 0) {
          setSourceFacts({ ...sourceFacts, durationSec: j.durationSec })
        }
        setTrimSaving(false)
        goNext('select')
      } catch {
        setTrimError('选段没有保存成功，请稍后重试。')
        setTrimSaving(false)
      }
    }
    return shell(
      <>
        <div className={css.wizTitle}>选择要复刻的片段</div>
        <div className={css.wizSub}>默认保留整条视频，可直接点下一步；想只复刻其中一段，拖动把手、输入起止秒或点分镜。</div>
        {/* ⭐O563 修订（1219 用户令）：默认整条要看得出来、并且能主动切换选择。 */}
        <div className={css.wizChoices}>
          <button
            type="button"
            className={`${css.wizChoice} ${css.wizChoiceSmall} ${fullSel ? css.wizChoiceOn : ''}`}
            onClick={() => selectFull()}
          >
            <span className={css.wizChoiceTitle}>{fullSel ? '✓ ' : ''}整条视频</span>
            <span className={css.wizChoiceDesc}>默认 · 保留原片全部{dur > 0 ? ` ${dur.toFixed(1)}s` : ''}</span>
          </button>
          <button
            type="button"
            className={`${css.wizChoice} ${css.wizChoiceSmall} ${!fullSel ? css.wizChoiceOn : ''}`}
            onClick={() => pickPartial()}
          >
            <span className={css.wizChoiceTitle}>{!fullSel ? '✓ ' : ''}只复刻一段</span>
            <span className={css.wizChoiceDesc}>
              {fullSel ? '拖动下方把手 / 输入起止秒 / 点分镜' : `已选 ${s.toFixed(2)}–${e.toFixed(2)}s · ${selLen.toFixed(2)}s`}
            </span>
          </button>
        </div>
        {trimUrl !== undefined ? (
          <div className={`${css.wizPreview} ${css.wizTrimPreview}`}>
            {/* ⭐O563 修订（用户实测「初始灰色、点播放/拖动才出画面」）：src 固定不带动态 #t，
             * preload=auto + 元数据就绪后 seek 到选段起点 → WebKit 立即渲染首帧；
             * 拖动时不再改 src，避免整页重载闪烁/抖动。 */}
            <video
              ref={trimVideoRef}
              src={trimUrl}
              controls
              muted
              playsInline
              preload="auto"
              onLoadedMetadata={(ev) => {
                const v = ev.currentTarget
                const total = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : dur
                const at = Math.max(0.02, Math.min(Math.max(0, total - 0.02), s))
                try { v.currentTime = at } catch { /* 忽略 */ }
              }}
              onLoadedData={(ev) => {
                const v = ev.currentTarget
                if (Math.abs(v.currentTime - Math.max(0.02, s)) < 0.01) return
                const total = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : dur
                try { v.currentTime = Math.max(0.02, Math.min(Math.max(0, total - 0.02), s)) } catch { /* 忽略 */ }
              }}
            />
          </div>
        ) : null}
        <div className={css.wizTrimBar} ref={trimBarRef}>
          <div className={css.wizTrimTrack} />
          {dur > 0 ? (
            <div
              className={css.wizTrimRange}
              style={{ left: `${(s / dur) * 100}%`, width: `${Math.max(0, ((e - s) / dur) * 100)}%` }}
            />
          ) : null}
          {dur > 0 ? scenes.map(sc => (sc.start !== null && sc.start > 0 && sc.start < dur ? (
            <span key={`tick-${String(sc.id)}`} className={css.wizTrimTick} style={{ left: `${(sc.start / dur) * 100}%` }} />
          ) : null)) : null}
          {dur > 0 ? (
            <span
              className={`${css.wizTrimHandle} ${css.wizTrimHandleStart}`}
              style={{ left: `${(s / dur) * 100}%` }}
              role="slider"
              aria-label="片段起点"
              aria-valuemin={0}
              aria-valuemax={Math.round(dur)}
              aria-valuenow={Math.round(s)}
              onPointerDown={(ev) => { ev.preventDefault(); trimDragRef.current = 'start' }}
            />
          ) : null}
          {dur > 0 ? (
            <span
              className={`${css.wizTrimHandle} ${css.wizTrimHandleEnd}`}
              style={{ left: `${(e / dur) * 100}%` }}
              role="slider"
              aria-label="片段终点"
              aria-valuemin={0}
              aria-valuemax={Math.round(dur)}
              aria-valuenow={Math.round(e)}
              onPointerDown={(ev) => { ev.preventDefault(); trimDragRef.current = 'end' }}
            />
          ) : null}
        </div>
        <div className={css.wizTrimTimes}>
          <span>0s</span>
          <span className={css.wizTrimSummary}>{fullSel ? `整条视频（默认） · ${dur.toFixed(2)}s` : `保留 ${s.toFixed(2)}s – ${e.toFixed(2)}s · 时长 ${selLen.toFixed(2)}s`}</span>
          <span>{dur.toFixed(2)}s</span>
        </div>
        <div className={css.wizTrimInputs}>
          <label className={css.wizTrimField}>
            <span>从第几秒开始</span>
            <input
              type="number"
              step={0.1}
              min={0}
              max={Math.max(0, e - 2)}
              value={Number(s.toFixed(2))}
              onChange={ev => applyStart(Number(ev.target.value))}
              disabled={dur <= 0}
            />
          </label>
          <label className={css.wizTrimField}>
            <span>截止到第几秒</span>
            <input
              type="number"
              step={0.1}
              min={Math.min(dur, s + 2)}
              max={dur}
              value={Number(e.toFixed(2))}
              onChange={ev => applyEnd(Number(ev.target.value))}
              disabled={dur <= 0}
            />
          </label>
        </div>
        {scenes.length > 0 ? (
          <>
            <div className={css.wizSectionTitle}>按分镜选</div>
            <div className={css.wizTrimSceneRow}>
              {scenes.map(sc => (sc.start !== null && sc.end !== null ? (
                <button
                  key={`pick-${String(sc.id)}`}
                  type="button"
                  className={`${css.wizTrimSceneChip} ${Math.abs(s - sc.start) < 0.06 && Math.abs(e - Math.min(dur, sc.end)) < 0.06 ? css.wizTrimSceneChipOn : ''}`}
                  onClick={() => selectScene(sc.start ?? 0, sc.end ?? 0)}
                >
                  镜 {sc.id} · {sc.start.toFixed(1)}–{Math.min(dur, sc.end).toFixed(1)}s
                </button>
              ) : null))}
            </div>
          </>
        ) : null}
        <div className={css.wizSub} style={{ marginTop: 4, minHeight: 40 }}>
          {fullSel
            ? '当前：整条视频（默认，保留原片全部）。要只复刻其中一段，拖动上方把手、输入起止秒或点下方分镜。'
            : `当前：只复刻 ${s.toFixed(2)}s–${e.toFixed(2)}s（${selLen.toFixed(2)}s）：后续拆解结果、生成和合成都会自动只做这一段。`}
        </div>
        {trimError !== '' ? <div className={css.wizSub} style={{ color: '#b45309' }}>{trimError}</div> : null}
        <div className={`${css.wizActions} ${css.wizActionsTrim}`}>
          {ghostBtn('上一步', () => goLook('analyzeResult'))}
          {ghostBtn('恢复整条', () => selectFull())}
        </div>
        <div className={css.wizActions}>
          {primaryBtn(trimSaving ? '保存中…' : (fullSel ? '下一步' : '确认并下一步'), !selValid || trimSaving || dur <= 0, () => { void confirmTrim() })}
        </div>
      </>,
    )
  }

  /** ⭐O571：派发语义理解，轮询 workflow-state 的 semantic_plan 回填。 */
  const requestSemanticPlan = async (): Promise<void> => {
    if (semanticLoading) return
    setSemanticError('')
    setSemanticLoading(true)
    setSemanticPlan(null)
    goNext('semantic')
    const desc = semanticDesc.trim()
    const text = [
      '【视频复刻 · 智能改造：先理解用户想改成什么（只做理解与方案，禁止生成任何画面）】',
      '⭐一切工作必须在当前会话执行——禁止调用 heightlab_new_chat 或任何新建/切换会话的工具',
      `用户原始描述：${desc}`,
      '1. 先读取本次任务的拆解结果（scene_manifest.json / media_profile.json；原片路径见下方路径或本会话任务目录）。',
      '2. 调用 heightlab_semantic_plan(description="用户描述")，工具会结合拆解结果给出结构化方案（覆盖全部 13 个改造层：产品/人物/服装/场景/文案/字幕花字/动效转场/配乐音效/光线色调/动作表演/镜头节奏/配饰/道具；每层明确 replace 或默认 keep，copy 明确 keep/rewrite）。',
      '3. 工具返回后**立刻**调用 workflow_stage(template=视频复刻, action=update, stage=方案确认, status=wait_user, semantic_plan=<工具返回的 JSON>) 把方案回传给右侧「我的理解」屏（⛔ 不要改写方案里的层名或 copy.mode，中文/未知层会被拒绝）。',
      '4. ⛔ 不要用 validate_dsh_ui 在左侧画方案卡片、不要用 ask_user_question 提问、不要在聊天里复述方案——缺素材的问题由用户在右侧「我的理解」屏内联回答，答案会随向导快照保存。',
      '5. 本轮在左侧只回一句：「方案已生成，请在右侧确认。」然后等待。⛔ 现在不要生成任何画面、不要改文案定稿、不要开始合成——等用户确认方案再继续。',
    ].join('\n')
    try {
      await fetch('/hl/wizard-task', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: '视频复刻 · 智能改造理解', prompt: text }),
      })
    } catch { /* 宿主不在线 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「视频复刻 · 智能改造理解」继续（任务参数已由右侧创作控制台下发）。' },
    }))
  }

  /** ⭐O617/R1：右侧「我的理解」屏内联回答 needs_assets（写进 semanticPlan.answers 随快照持久化）。 */
  const setSemanticAnswer = (id: string, value: string): void => {
    setSemanticPlan(prev => prev === null ? prev : { ...prev, answers: { ...(prev.answers ?? {}), [id]: value } })
  }

  /**
   * ⭐O617 + O615（R1）：确认「我的理解」→ **方案回写 changes / copyMode / copyDraft**（契约=方案），
   * 再按新 changes 现算下一步（不能拿旧 order：旧 order 里还没有映射出来的各层屏）。
   * 预填：#产品名/服装描述、copy draft；人物资产按名唯一命中自动选中并落盘偏好。
   */
  const confirmSemanticPlan = (): void => {
    const plan = semanticPlan
    if (plan === null) return
    const norm = normalizeSemanticPlanLite(plan)
    const mapped = applySemanticPlanToChanges(norm, changes)
    const copy = semanticPlanCopy(norm, copyDraft)
    const prefills = semanticPlanPrefills(norm)
    setChanges(toWizardChanges(mapped))
    setCopyMode(copy.copyMode)
    if (copy.copyDraft.trim() !== '') setCopyDraft(copy.copyDraft)
    if (prefills.productName !== undefined && productName.trim() === '') setProductName(prefills.productName)
    if (prefills.wardrobeDesc !== undefined && wardrobeDesc.trim() === '') setWardrobeDesc(prefills.wardrobeDesc)
    setSemanticPlan({ ...(norm as unknown as SemanticPlan), ...(plan.answers !== undefined ? { answers: plan.answers } : {}) })
    /* 方案点名人物 → 按名唯一命中人物资产时自动选中（不唯一/找不到留给人物屏手动选）。 */
    if (mapped.character === true && characterAsset === null && normalizeCharacterMode(mapped.characterMode) !== 'wardrobe_only') {
      const applyMatch = (rows: CharacterAssetRow[]): void => {
        const hit = matchSemanticCharacterAsset(norm, rows)
        if (hit !== null) {
          setCharacterAsset(hit)
          void persistCharacterPreference(hit)
        }
      }
      if (characterList.length > 0) applyMatch(characterList)
      else {
        void fetch('/hl/characters')
          .then(r => (r.ok ? r.json() : { items: [] }))
          .then((j: { items?: Array<Record<string, unknown>> }) => {
            const rows = characterRowsFromApi(j)
            setCharacterList(rows)
            applyMatch(rows)
          })
          .catch(() => { /* 自动匹配失败不阻塞 */ })
      }
    }
    const nextOrder = buildWizardOrder(mapped, sourceFacts)
    goNext((nextNavigable(nextOrder, 'semantic') ?? 'specs') as Screen)
  }

  if (screen === 'select') {
    const item = (key: 'product' | 'character' | 'scene' | 'copy', title: string, desc: string): ReactNode => (
      <button
        type="button"
        className={`${css.wizChoice} ${changes[key] ? css.wizChoiceOn : ''}`}
        onClick={() => setChange(key, !changes[key])}
      >
        <span className={css.wizChoiceTitle}>{changes[key] ? '✓ ' : ''}{title}</span>
        <span className={css.wizChoiceDesc}>{desc}</span>
      </button>
    )
    return shell(
      <>
        <div className={css.wizTitle}>想改哪些东西？</div>
        <div className={css.wizSub}>勾了哪项就填哪项素材；口播文案和配音后面都会单独给你确认（文案与原声仍可单独调整）。</div>
        {/* ⭐O341（1216 0.6.0）：长视频/多镜非阻断提示——超过 15 秒或镜头多时告知
         * 质量风险与建议（不阻断，用户仍可继续）。判定用拆解得到的原片时长。 */}
        {sourceFacts.known === true && sourceFacts.durationSec > 15 ? (
          <div className={css.wizSub} style={{ color: '#8a6d3b' }}>
            这条原片约 {Math.round(sourceFacts.durationSec)} 秒（超过 15 秒）：多镜头长视频的逐镜一致性风险更高，
            建议先试 5 秒试演或精简到 15 秒内再量产。
          </div>
        ) : null}
        <div className={css.wizChoices}>
          {item('character', '换人物', '换成你的形象或资产人物')}
          {item('product', '换产品', '把原片里的产品换成你的')}
          {item('scene', '换场景', '换成你的拍摄场景')}
          {item('copy', '改口播文案', '想改几句台词或自己写口播稿（后面给你原话框直接改）')}
          {/* ⭐O571（1219 用户令）：换场景右侧新增「智能改造」——用一句话描述想改成什么，
           * 系统按拆解结果自动判断换哪些；选中后下方默认展开文本框。 */}
          <button
            type="button"
            className={`${css.wizChoice} ${changes.semantic ? css.wizChoiceOn : ''}`}
            onClick={() => setChange('semantic', !changes.semantic)}
          >
            <span className={css.wizChoiceTitle}>{changes.semantic ? '✓ ' : ''}智能改造</span>
            <span className={css.wizChoiceDesc}>用一句话描述想改成什么，系统自动判断换哪些</span>
          </button>
        </div>
        {changes.semantic ? (
          <div className={css.wizSemanticBox}>
            <div className={css.wizFieldLabel}>想改成什么？</div>
            <textarea
              className={css.wizCopyArea}
              rows={4}
              maxLength={500}
              value={semanticDesc}
              placeholder="例：把这条宣传片改成介绍「我们的产品」的宣传片，保留原片的节奏与转场，画面换成手机操作录屏和功能卡片"
              onChange={(e) => { setSemanticDesc(e.target.value); setSemanticError('') }}
            />
            <div className={css.wizSub}>拆解完成后，系统会先给出「你的理解」让你确认，再进入后面的步骤；素材不够时会在对话里问你。</div>
            {semanticError !== '' ? <div className={css.wizSub} style={{ color: '#b45309' }}>{semanticError}</div> : null}
          </div>
        ) : null}
        {/* ⭐O557（1219 用户令「更多未用元素都加进来并默认折叠」）：更多可换元素默认折叠不可见；
         * 勾选后才在步序里插入对应屏；不勾保持原片。 */}
        <div className={css.wizFieldBlock} style={{ marginTop: 8 }}>
          <button
            type="button"
            className={`${css.wizBtn} ${css.wizBtnGhost}`}
            style={{ width: '100%', textAlign: 'left', justifyContent: 'space-between', display: 'flex' }}
            onClick={() => setMoreOpen(v => !v)}
          >
            <span>{moreOpen ? '▾' : '▸'} 更多可换（可选）{MORE_LAYER_OPTIONS.filter(o => changes[o.key]).length > 0 ? ` · 已选 ${MORE_LAYER_OPTIONS.filter(o => changes[o.key]).map(o => o.title).join('、')}` : ''}</span>
          </button>
          {moreOpen ? (
            <div className={css.wizChoices} style={{ marginTop: 8 }}>
              {MORE_LAYER_OPTIONS.map(o => (
                <button
                  key={o.key}
                  type="button"
                  className={`${css.wizChoice} ${changes[o.key] ? css.wizChoiceOn : ''}`}
                  onClick={() => setChange(o.key, !changes[o.key])}
                >
                  <span className={css.wizChoiceTitle}>{changes[o.key] ? '✓ ' : ''}{o.title}</span>
                  <span className={css.wizChoiceDesc}>{o.desc}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
        {/* ⭐O309：人/货/场自由组合（7 种），骨架永远不动。文案单独一屏选。 */}
        <div className={css.wizSub} style={{ marginTop: 8 }}>
          {(hasAnyReplacement(changes) || changes.copy)
            ? `已选：${[
              changes.character && `人物（${CHARACTER_MODE_OPTIONS.find(o => o.mode === characterMode)?.title ?? '只换脸'}）`,
              changes.product && '产品',
              changes.scene && '场景',
              changes.copy && '口播文案',
              ...MORE_LAYER_OPTIONS.filter(o => changes[o.key]).map(o => o.title),
            ].filter(Boolean).join(' + ')}`
            : '未勾选画面改造项（文案与原声仍可单独确认）'}
        </div>
        <div className={css.wizActions}>
          {/* ⭐2026-12-14 用户令「不管换什么都得有声音」：这个按钮原来直接跳 specs，
              会绕开「文案确认 → 选声音」两屏（等于给了一条后门）。
              现在改成**沿步序走**（goNext(firstSubAfterSelect())），保证任何路径都经过声音屏。 */}
          {ghostBtn('清空勾选（不改画面）', () => {
            const next = { product: false, character: false, scene: false, copy: false, characterMode: 'full_person' as CharacterMode,
              accessory: false, props: false, light: false, audio: false, text: false, effect: false, action: false, camera: false }
            setChanges(next)
            /* 步序依赖 changes，setState 是异步的 → 用 next 现算一次下一屏，
             * ⛔ 不能等重渲染后再读 changes（会拿到旧值）。 */
            goNext(nextNavigable(buildWizardOrder(next, sourceFacts) as Screen[], 'select') as Screen)
          })}
          {primaryBtn('下一步', changes.semantic === true && semanticDesc.trim() === '', () => {
            if (changes.semantic === true) { void requestSemanticPlan(); return }
            goNext(firstSubAfterSelect())
          })}
        </div>
      </>,
    )
  }

  /* ⭐O571（1219 用户令）：智能改造——Agent 读拆解结果 + 用户描述 → 给出「我的理解」方案；
   * 用户确认后才继续走正常向导（文案 → 声音 → 规格 → 生成）。 */
  if (screen === 'semantic') {
    const plan = semanticPlan
    const planLite = plan === null ? null : normalizeSemanticPlanLite(plan)
    return shell(
      <>
        <div className={css.wizTitle}>我的理解</div>
        <div className={css.wizSub}>
          {semanticLoading
            ? '正在结合拆解结果理解你的需求…'
            : planLite === null
              ? '还没拿到理解结果——点下方「重新理解」再试一次，或返回修改描述。'
              : '按拆解到的元素和你的描述，我准备这样改；确认后会自动帮你勾好对应的改造项并继续。'}
        </div>
        {semanticError !== '' ? <div className={css.wizSub} style={{ color: '#b45309' }}>{semanticError}</div> : null}
        {planLite !== null ? (
          <>
            {planLite.summary !== '' ? (
              <div className={css.wizSummary}>{planLite.summary}</div>
            ) : null}
            {planLite.replace.length > 0 ? (
              <>
                <div className={css.wizSectionTitle}>要改的部分</div>
                <div className={css.wizShotList}>
                  {planLite.replace.map((r, i) => (
                    <div key={i} className={css.wizShotCard}>
                      <div className={css.wizShotHead}>
                        <span className={css.wizShotIdx}>{semanticLayerLabel(r.layer)}</span>
                      </div>
                      {r.target !== '' ? <div className={css.wizShotAction}>{r.target}</div> : null}
                      {r.how !== '' ? <div className={css.wizSub}>{r.how}</div> : null}
                    </div>
                  ))}
                </div>
              </>
            ) : null}
            {planLite.copy.mode === 'rewrite' ? (
              <div className={css.wizSub}>
                文案：重写{planLite.copy.draft !== undefined ? `（草案：${planLite.copy.draft}）` : '（进入文案屏时自动生成）'}
                {planLite.copy.note !== undefined ? ` · 补充说明：${planLite.copy.note}` : ''}
              </div>
            ) : null}
            {planLite.keep.length > 0 ? (
              <>
                <div className={css.wizSectionTitle}>保留不变</div>
                <div className={css.wizSub}>{planLite.keep.map(semanticLayerLabel).join('、')}</div>
              </>
            ) : null}
            {planLite.rejected.length > 0 ? (
              <div className={css.wizSub} style={{ color: '#b45309' }}>
                方案里有不支持的改造层（已忽略，不会生效）：{planLite.rejected.map(x => `${x.layer !== '' ? x.layer : '未知'}（${x.reason}）`).join('、')}
              </div>
            ) : null}
            {planLite.needs_assets.length > 0 ? (
              <>
                <div className={css.wizSectionTitle}>还需要你补充（可直接在这里选/填）</div>
                {planLite.needs_assets.map((n) => {
                  const id = n.id
                  const cur = plan?.answers?.[id] ?? ''
                  const opts = n.options.length > 0 ? n.options : ['提供素材', '先跳过']
                  return (
                    <div key={id} className={css.wizShotCard}>
                      <div className={css.wizShotHead}>
                        <span className={css.wizShotIdx}>{n.question !== '' ? n.question : id}</span>
                      </div>
                      <div className={css.wizChoices} style={{ marginTop: 6 }}>
                        {opts.map(opt => (
                          <button
                            key={opt}
                            type="button"
                            className={`${css.wizChoice} ${cur === opt ? css.wizChoiceOn : ''}`}
                            onClick={() => setSemanticAnswer(id, cur === opt ? '' : opt)}
                          >
                            <span className={css.wizChoiceTitle}>{cur === opt ? '✓ ' : ''}{opt}</span>
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        className={css.wizCopyArea}
                        style={{ minHeight: 0, marginTop: 6 }}
                        value={opts.includes(cur) ? '' : cur}
                        placeholder="或直接填写具体说明（可选）"
                        onChange={e => setSemanticAnswer(id, e.target.value)}
                      />
                    </div>
                  )
                })}
                <div className={css.wizSub}>不填也可以继续（= 先跳过）；你的回答会随方案带给后续步骤。</div>
              </>
            ) : null}
          </>
        ) : null}
        <div className={css.wizActions}>
          {ghostBtn('返回改描述', () => goLook('select'))}
          {ghostBtn('重新理解', () => { void requestSemanticPlan() })}
        </div>
        <div className={css.wizActions}>
          {primaryBtn('确认并继续', semanticLoading || planLite === null, () => { confirmSemanticPlan() })}
        </div>
      </>,
    )
  }

  if (screen === 'product') {
    return shell(
      <>
        <div className={css.wizTitle}>换上你的产品</div>
        <div className={css.wizSub}>填产品名，传几张产品照片（白底/实拍更准，最多 9 张）。</div>
        {/* ⭐O175aj（1130 用户要求）：
            ① 输入框与图片框 UI 统一 —— 圆角虚线框（原来是一条细实线，太单薄）
            ② 占位文案要说明「不填会自动识别」—— 这是能力，用户不知道就等于没有
            ③ 框要够大够好点，不要细长一条 */}
        <div
          style={{
            border: '1px dashed rgba(0,0,0,0.18)',
            borderRadius: 14,
            padding: '12px 14px',
            background: 'transparent',
          }}
        >
          <div style={{ fontSize: 12, opacity: 0.55, marginBottom: 6 }}>产品名称（选填）</div>
          <input
            value={productName}
            placeholder="填写产品名称；不填的话，我会自动识别并替换掉原片的品牌名"
            onChange={e => setProductName(e.target.value)}
            style={{
              width: '100%',
              border: 'none',
              outline: 'none',
              background: 'transparent',
              fontSize: 14,
              lineHeight: 1.5,
              padding: '2px 0',
            }}
          />
        </div>
        {imagePicker('product', productImgs, 9, i => setProductImgs(productImgs.filter((_, idx) => idx !== i)))}
        <div className={css.wizActions}>
          {ghostBtn('跳过', () => goNext(nextAfter('product')))}
          {primaryBtn('下一步', false, () => goNext(nextAfter('product')))}
        </div>
      </>,
    )
  }

  if (screen === 'character') {
    const modeTitle = characterMode === 'wardrobe_only'
      ? '换上你的服装'
      : characterMode === 'full_person'
        ? '换上你的人物（整个人）'
        : '换上你的人物'
    return shell(
      <>
        <div className={css.wizTitle}>{modeTitle}</div>
        {/* ⭐⭐O498/O501：换人物拆 4 模式——默认只换脸（服装/配饰/动作/镜头/节奏保持原片）。
         * 原片无口播（纯 BGM）→ 声音固定保留原片音轨，⛔ 不会、也不需要用人物自带声音；
         * 有口播 → 声音在「选声音」屏单独决定（默认保留原声）。 */}
        <div className={css.wizSub}>
          先选要换哪一层（可点选切换）：
        </div>
        <div className={css.wizChoices}>
          {CHARACTER_MODE_OPTIONS.filter(o => !o.hidden).map((opt) => {
            const on = characterMode === opt.mode
            return (
              <button
                key={opt.mode}
                type="button"
                className={`${css.wizChoice} ${on ? css.wizChoiceOn : ''}`}
                onClick={() => setChanges(c => ({ ...c, characterMode: opt.mode }))}
              >
                <span className={css.wizChoiceTitle}>{on ? '✓ ' : ''}{opt.title}</span>
                <span className={css.wizChoiceDesc}>{opt.desc}</span>
              </button>
            )
          })}
        </div>
        {!hasSpeech
          ? (
            <div className={css.wizSub} style={{ color: 'var(--dsw-alias-label-secondary, #8a6d3b)' }}>
              原片没有口播台词（纯配乐/展示）→ 声音保留原片音轨（BGM），动作、镜头、节奏不变。
            </div>
          )
          : characterNeedsFace && characterAsset === null && characterImgs.length > 0
            ? (
              <div className={css.wizSub} style={{ color: 'var(--dsw-alias-label-secondary, #8a6d3b)' }}>
                已传照片：如需换声音，可在「选声音」屏选人物自带声音或 AI 人声（默认保留原声）。
                有口播台词时，换脸不换声音会导致口型对不上。
              </div>
            )
            : null}
        {characterNeedsFace
          ? (
            <>
              {/* ⭐O555（1219 用户实测「选了资产，下面上传框还在，体验不好」）：
               * 人物来源互斥三选一——资产卡 / 「自定义上传」卡（点了才展开上传区）/ 都不选=保持原片。
               * 选资产即收起上传区（照片保留草稿，切回自定义可恢复）。 */}
              <div className={css.wizSub}>
                人物参考（三选一）：从「我的资产」里选一个现成人物，或点「自定义上传」传 1~3 张照片；都不选 = 保持原片人物。
              </div>
              {(characterAsset === null && characterImgs.length === 0 && changes.character)
                ? <div className={css.wizSub} style={{ color: '#8a6d3b' }}>还没选人物参考：这一项将按「保持原片人物」处理（不会换人）。</div>
                : null}
              {/* ⭐O176e：现成人物资产（一段视频 = 形象+声音）。 */}
              <div className={css.wizChoices}>
                {characterList.map((a) => {
                  const on = characterAsset?.ref === a.ref && !characterCustom
                  return (
                    <button
                      key={a.ref}
                      type="button"
                      className={`${css.wizChoice} ${on ? css.wizChoiceOn : ''}`}
                      onClick={() => {
                        /* ⭐⭐⭐O176g/O498：选人物不再自动改声音（声音由契约/选声音屏决定）；
                         * 只负责选中人物 + 把人物偏好落盘（下游读 video-pref.json）。 */
                        const next = on ? null : a
                        if (next !== null) setCharacterCustom(false)
                        setCharacterAsset(next)
                        /* ⭐O531：选了自带原声的人物资产，默认就用他本人的声音（H3 原生 audio_urls，不走 TTS）；
                         * ⭐O533（1218 审计）：只在该用户尚未手动改过声音档时应用默认，避免覆盖用户显式选择
                         * （voiceModeTouchedRef 在点击声音卡时置位）。
                         * ⭐O555/P0-4：同时预选该人物原声为当前音量资产——声音屏不用再点一次同一个人。 */
                        if (next !== null && hasSpeech && !voiceModeTouchedRef.current
                          && (next.audioUrl !== null || contractView.copy === 'rewrite')) {
                          setVoiceMode('asset')
                          setVoiceAsset(next.audioUrl !== null
                            ? { id: `charvoice:${next.ref}`, name: `${next.name}（形象定制原声）`, audioUrl: next.audioUrl, isCharacterVoice: true }
                            : null)
                        } else if (next === null && voiceMode === 'asset' && voiceAsset === null) {
                          setVoiceMode('ai')
                        }
                        void persistCharacterPreference(next)
                      }}
                    >
                      <span className={css.wizChoiceTitle}>{a.name}</span>
                      <span className={css.wizChoiceDesc}>
                        {!hasSpeech
                          ? '形象（原片无口播：声音保留原片）'
                          : a.audioUrl !== null ? '形象 + 声音' : '只有形象（另配声音资产）'}
                        {on ? ' · 已选，点一下取消' : ''}
                      </span>
                    </button>
                  )
                })}
                <button
                  type="button"
                  className={`${css.wizChoice} ${characterCustom ? css.wizChoiceOn : ''}`}
                  onClick={() => {
                    const next = !characterCustom
                    setCharacterCustom(next)
                    if (next && characterAsset !== null) {
                      setCharacterAsset(null)
                      void persistCharacterPreference(null)
                    }
                  }}
                >
                  <span className={css.wizChoiceTitle}>{characterCustom ? '✓ 自定义上传' : '＋ 自定义上传'}</span>
                  <span className={css.wizChoiceDesc}>
                    自己传 1~3 张人物照片{characterImgs.length > 0 ? `（草稿已存 ${characterImgs.length} 张）` : ''}
                  </span>
                </button>
              </div>
              {characterCustom
                ? (
                  <div style={{ marginTop: 2 }}>
                    <div className={css.wizSub}>上传人物照片（1~3 张；再点一次「自定义上传」可收起）：</div>
                    {imagePicker('character', characterImgs, 3, i => setCharacterImgs(characterImgs.filter((_, idx) => idx !== i)))}
                  </div>
                )
                : null}
            </>
          )
          : null}
        {characterNeedsWardrobe
          ? (
            <>
              <div className={css.wizSub}>
                {characterMode === 'full_person'
                  ? '服装说明：换整个人模式下，衣服默认随人物参考图一起换。想穿你指定的这套衣服：可换一张「人物本人穿这套衣服」的参考图，或点上方切换「只换服装」模式（脸保持原片、服装按你指定换）。'
                  : '把原片的衣服配饰换成新服装：写清款式/颜色/材质，或传 1~3 张服装参考图（至少填一项）。'}
              </div>
              <div
                style={{
                  border: '1px dashed rgba(0,0,0,0.18)',
                  borderRadius: 14,
                  padding: '12px 14px',
                  background: 'transparent',
                }}
              >
                <div style={{ fontSize: 12, opacity: 0.55, marginBottom: 6 }}>服装描述（只写服装本身，不写动作/镜头）</div>
                <textarea
                  rows={3}
                  value={wardrobeDesc}
                  placeholder="例：白色短袖针织上衣 + 浅蓝直筒牛仔裤 + 白色运动鞋"
                  onChange={e => setWardrobeDesc(e.target.value)}
                  style={{
                    width: '100%',
                    border: 'none',
                    outline: 'none',
                    background: 'transparent',
                    fontSize: 14,
                    lineHeight: 1.5,
                    padding: '2px 0',
                    resize: 'vertical',
                    fontFamily: 'inherit',
                  }}
                />
              </div>
              {imagePicker('wardrobe', wardrobeImgs, 3, i => setWardrobeImgs(wardrobeImgs.filter((_, idx) => idx !== i)))}
            </>
          )
          : null}
        <div className={css.wizActions}>
          {ghostBtn('跳过', () => goNext(nextAfter('character')))}
          {primaryBtn('下一步', false, () => goNext(nextAfter('character')))}
        </div>
      </>,
    )
  }

  /* ⭐O557：更多可换元素屏（默认折叠；仅勾选后才进入）。统一「描述（选填）+ 参考图（选填）」形态，
   * 与服装区同构；不填不传 = 按原片现状处理。 */
  if (screen === 'accessory' || screen === 'props') {
    const isAcc = screen === 'accessory'
    const title = isAcc ? '换配饰' : '换道具'
    const desc = isAcc
      ? '把原片里的手表、眼镜、项链、包、帽子等配饰换成新的：写清款式/颜色/材质，或传 1~3 张参考图。'
      : '把原片里的杯子、工具、摆件等道具换成新的：写清外观/材质，或传 1~3 张参考图。'
    const slot = isAcc ? 'accessory' : 'props'
    return shell(
      <>
        <div className={css.wizTitle}>{title}</div>
        <div className={css.wizSub}>{desc}</div>
        <div
          style={{
            border: '1px dashed rgba(0,0,0,0.18)',
            borderRadius: 14,
            padding: '12px 14px',
            background: 'transparent',
          }}
        >
          <div style={{ fontSize: 12, opacity: 0.55, marginBottom: 6 }}>{isAcc ? '配饰描述' : '道具描述'}（只写物件本身，不写动作/镜头）</div>
          <textarea
            rows={3}
            value={extraDesc[slot] ?? ''}
            placeholder={isAcc ? '例：银色金属细表带手表 + 黑色墨镜' : '例：透明玻璃马克杯，带黑色手柄'}
            onChange={e => setExtraDesc(prev => ({ ...prev, [slot]: e.target.value }))}
            style={{
              width: '100%',
              border: 'none',
              outline: 'none',
              background: 'transparent',
              fontSize: 14,
              lineHeight: 1.5,
              padding: '2px 0',
              resize: 'vertical',
              fontFamily: 'inherit',
            }}
          />
        </div>
        {imagePicker(slot, extraImgs[slot], 3, (i) => {
          setExtraImgs(prev => ({ ...prev, [slot]: prev[slot].filter((_, idx) => idx !== i) }))
        })}
        <div className={css.wizActions}>
          {ghostBtn('跳过', () => goNext(nextAfter(screen)))}
          {primaryBtn('下一步', false, () => goNext(nextAfter(screen)))}
        </div>
      </>,
    )
  }

  if (screen === 'light' || screen === 'action' || screen === 'camera') {
    const title = screen === 'light' ? '换光线色调' : screen === 'action' ? '换动作表演' : '换镜头节奏'
    const desc = screen === 'light'
      ? '描述想要的光线与色调（时间、天气、冷暖、明暗、影棚感）；不填 = 保持原片。'
      : screen === 'action'
        ? '描述想要的动作或情绪表演；不填 = 保持原片动作。像素复刻会尽量保留原片动作骨架，改动幅度越大风险越高。'
        : '描述想要的景别、机位或节奏变化；不填 = 保持原片。当前为像素复刻，默认锁定原片镜头骨架，改动幅度建议小。'
    return shell(
      <>
        <div className={css.wizTitle}>{title}</div>
        <div className={css.wizSub}>{desc}</div>
        <div
          style={{
            border: '1px dashed rgba(0,0,0,0.18)',
            borderRadius: 14,
            padding: '12px 14px',
            background: 'transparent',
          }}
        >
          <div style={{ fontSize: 12, opacity: 0.55, marginBottom: 6 }}>{title}描述（选填）</div>
          <textarea
            rows={3}
            value={extraDesc[screen] ?? ''}
            placeholder={screen === 'light' ? '例：傍晚暖光，柔和侧逆光，整体偏暖' : screen === 'action' ? '例：从坐着改为边走边说，语气轻松' : '例：开头用近景推镜，结尾拉远'}
            onChange={e => setExtraDesc(prev => ({ ...prev, [screen]: e.target.value }))}
            style={{
              width: '100%',
              border: 'none',
              outline: 'none',
              background: 'transparent',
              fontSize: 14,
              lineHeight: 1.5,
              padding: '2px 0',
              resize: 'vertical',
              fontFamily: 'inherit',
            }}
          />
        </div>
        <div className={css.wizActions}>
          {ghostBtn('跳过', () => goNext(nextAfter(screen)))}
          {primaryBtn('下一步', false, () => goNext(nextAfter(screen)))}
        </div>
      </>,
    )
  }

  if (screen === 'audio') {
    const opts: Array<{ id: typeof audioTrack; title: string; desc: string }> = [
      { id: 'keep', title: '保持原片配乐/环境声', desc: '不换 BGM，保留原片音轨' },
      { id: 'calm', title: '温和（calm）', desc: '舒缓氛围配乐（内置原创）' },
      { id: 'upbeat', title: '轻快（upbeat）', desc: '节奏感更强的配乐（内置原创）' },
      { id: 'focus', title: '专业（focus）', desc: '简洁专业感配乐（内置原创）' },
      { id: 'warm', title: '暖调（warm）', desc: '温暖亲和配乐（内置原创）' },
    ]
    return shell(
      <>
        <div className={css.wizTitle}>换配乐/音效</div>
        <div className={css.wizSub}>选择背景音乐风格；合成时由合成器混入（人声出现自动压低音乐）。</div>
        <div className={css.wizChoices}>
          {opts.map(o => (
            <button
              key={o.id}
              type="button"
              className={`${css.wizChoice} ${audioTrack === o.id ? css.wizChoiceOn : ''}`}
              onClick={() => setAudioTrack(o.id)}
            >
              <span className={css.wizChoiceTitle}>{audioTrack === o.id ? '✓ ' : ''}{o.title}</span>
              <span className={css.wizChoiceDesc}>{o.desc}</span>
            </button>
          ))}
        </div>
        <div className={css.wizActions}>
          {ghostBtn('跳过', () => goNext(nextAfter(screen)))}
          {primaryBtn('下一步', false, () => goNext(nextAfter(screen)))}
        </div>
      </>,
    )
  }

  if (screen === 'text' || screen === 'effect') {
    const isText = screen === 'text'
    const modeNow = isText ? textMode : effectMode
    const setModeNow = isText ? setTextMode : setEffectMode
    const modes: Array<{ id: 'keep' | 'rewrite' | 'remove'; title: string; desc: string }> = isText
      ? [
        { id: 'keep', title: '保持原片', desc: '保留原字幕/花字（默认）' },
        { id: 'rewrite', title: '改写文字', desc: '在下方填写新的文字/样式要求' },
        { id: 'remove', title: '去掉', desc: '成片不保留原片字幕/花字' },
      ]
      : [
        { id: 'keep', title: '保持原片', desc: '保留原片动效与转场（默认）' },
        { id: 'rewrite', title: '替换动效', desc: '在下方描述想要的动效/转场' },
        { id: 'remove', title: '去掉', desc: '去掉原片动效与转场' },
      ]
    return shell(
      <>
        <div className={css.wizTitle}>{isText ? '换字幕/花字' : '换动效转场'}</div>
        <div className={css.wizSub}>{isText ? '可以改写画面字幕/花字内容或去掉它们；默认保持原片。' : '可以替换或去掉原片的动效、转场与贴纸动画；默认保持原片。'}</div>
        <div className={css.wizChoices}>
          {modes.map((m) => {
            const on = modeNow === m.id
            return (
              <button
                key={m.id}
                type="button"
                className={`${css.wizChoice} ${on ? css.wizChoiceOn : ''}`}
                onClick={() => setModeNow(m.id)}
              >
                <span className={css.wizChoiceTitle}>{on ? '✓ ' : ''}{m.title}</span>
                <span className={css.wizChoiceDesc}>{m.desc}</span>
              </button>
            )
          })}
        </div>
        {modeNow === 'rewrite' ? (
          <div
            style={{
              border: '1px solid rgba(0,0,0,0.18)',
              borderRadius: 14,
              padding: '12px 14px',
              marginTop: 8,
              background: 'transparent',
            }}
          >
            <div style={{ fontSize: 12, opacity: 0.55, marginBottom: 6 }}>{isText ? '新的字幕/花字文字与样式' : '想要的动效/转场描述'}</div>
            <textarea
              rows={3}
              value={extraDesc[screen] ?? ''}
              placeholder={isText ? '例：字幕改为「夏日特惠 / 全场包邮」，白字黑描边，底部居中' : '例：开场卡片滑入，切镜用闪白转场'}
              onChange={e => setExtraDesc(prev => ({ ...prev, [screen]: e.target.value }))}
              style={{ width: '100%', border: 'none', outline: 'none', background: 'transparent', font: 'inherit', fontSize: 14, resize: 'vertical' }}
            />
          </div>
        ) : null}
        <div className={css.wizActions}>
          {ghostBtn('跳过', () => goNext(nextAfter(screen)))}
          {primaryBtn('下一步', false, () => goNext(nextAfter(screen)))}
        </div>
      </>,
    )
  }

  if (screen === 'scene') {
    return shell(
      <>
        <div className={css.wizTitle}>换上你的场景</div>
        <div className={css.wizSub}>传 1~3 张场景参考图；不传 = 保持原片场景。</div>
        {(sceneImgs.length === 0 && changes.scene)
          ? <div className={css.wizSub} style={{ color: '#8a6d3b' }}>还没传场景参考图：这一项将按「保持原片场景」处理（不会换场景）。</div>
          : null}
        {imagePicker('scene', sceneImgs, 3, i => setSceneImgs(sceneImgs.filter((_, idx) => idx !== i)))}
        <div className={css.wizActions}>
          {ghostBtn('跳过', () => goNext(nextAfter('scene')))}
          {primaryBtn('下一步', false, () => goNext(nextAfter('scene')))}
        </div>
      </>,
    )
  }


  /* ⭐2027-01-02：保留一屏一题；去掉重复的 keep_product 按钮渲染（旧快照 keep_product 由 canonicalCopyMode 归一到 keep 高亮），
   * 三档底稿来源文案不再承诺「最终不许改」；点击选项直接调 goNext 前进到文案预览（不在 useEffect 自动跳，故点返回不弹回）。 */
  const pickCopyChoice = (mode: 'keep' | 'rewrite' | 'full'): void => {
    const target = nextAfter('copyChoice')
    goNext(target) // 沿用 O705：仅 goNext('copyPreview') 会置一次性 autoCopyArmedRef
    setCopyMode(mode)
    setAiRewriteConfirmOpen(false)
    const shouldRequest = hasSpeech && contractView.copy !== 'none' && shouldRefreshDraftOnModeSwitch({
      draftEmpty: copyDraft.trim() === '',
      userEdited: copyEdited,
      lastDraftedMode: lastDraftedModeRef.current,
      currentMode: mode,
      explicitChoice: true,
    })
    // 消费/取消本次一次性授权：起草已由本点击显式处理（或明确不重起草），避免下方 effect 重复触发。
    autoCopyArmedRef.current = false
    if (shouldRequest) {
      draftRequestedRef.current = true
      lastDraftedModeRef.current = mode
      void requestCopyDraft(mode === 'rewrite' || mode === 'full', mode)
    }
  }
  if (screen === 'copyChoice') {
    const activeCopyMode = canonicalCopyMode(copyMode)
    return shell(
      <>
        <div className={css.wizTitle}>文案怎么处理？</div>
        <div className={css.wizSub}>这里只选「先给你填哪版底稿」——下一页文案框里随时能改，改没改系统看最后的字判断。点任一选项直接进下一页。</div>
        <div className={css.wizChoices}>
          <button type="button" className={`${css.wizChoice} ${activeCopyMode === 'keep' ? css.wizChoiceOn : ''}`} onClick={() => { pickCopyChoice('keep') }}>
            <span className={css.wizChoiceTitle}>用原片原话做底稿（可继续修改）</span>
            <span className={css.wizChoiceDesc}>把原片台词填进框，想改哪句直接改；不改就保持原片与原声</span>
          </button>
          <button type="button" className={`${css.wizChoice} ${activeCopyMode === 'rewrite' ? css.wizChoiceOn : ''}`} onClick={() => { pickCopyChoice('rewrite') }}>
            <span className={css.wizChoiceTitle}>AI 按原片钩子结构改写</span>
            <span className={css.wizChoiceDesc}>保留开头钩子和节奏，换一批说法（需等 AI 起草十几秒）</span>
          </button>
          <button type="button" className={`${css.wizChoice} ${activeCopyMode === 'full' ? css.wizChoiceOn : ''}`} onClick={() => { pickCopyChoice('full') }}>
            <span className={css.wizChoiceTitle}>AI 换方向重新写一篇</span>
            <span className={css.wizChoiceDesc}>只保留叙事节拍骨架，内容主题与表达换方向重写（区别于上面的换措辞）</span>
          </button>
        </div>
        <div className={css.wizActions}>
          {primaryBtn('下一步', false, () => goNext(nextAfter('copyChoice')))}
        </div>
      </>,
    )
  }

  if (screen === 'copyVoice') {
    /* ⭐⭐⭐O280：文案必变的两种情形——换产品（卖点不同必重写）/ 用户选了重写。
     * 此时「保留原片原声」在物理上不成立，硬禁用并给出原因。 */
    /* ⭐O465：手改文案也算「文案必变」——此时「保留原片原声」在物理上不成立。 */
    const copyMustChange = voiceKeepOriginalDisabled(changes, copyEdited, copyMode, sourceFacts)
    /* ⭐O498：界面选中的声音档只认契约收敛结果（无口播永远 keep；文案重写不得 keep）。 */
    const voiceShown = resolveVoiceChoice({
      changes, source: sourceFacts, voiceChoice: voiceMode, copyChoice: copyMode,
      characterHasVoice: characterAsset?.audioUrl != null,
      voiceAssetKind,
      copyEdited,
      hasCharacterRef,
    })
    return shell(
      <>
        <div className={css.wizTitle}>谁来讲？</div>
        <div className={css.wizSub}>选一个声音来源，默认已帮你选好。</div>
        <div className={css.wizChoices}>
          <button
            type="button"
            className={`${css.wizChoice} ${voiceShown === 'keep' && !copyMustChange ? css.wizChoiceOn : ''}`}
            disabled={copyMustChange}
            style={copyMustChange ? { opacity: 0.45, cursor: 'not-allowed' } : undefined}
            onClick={() => { if (!copyMustChange) voiceModeTouchedRef.current = true; setVoiceMode('keep') }}
          >
            <span className={css.wizChoiceTitle}>保留原片原声</span>
            <span className={css.wizChoiceDesc}>
              {copyMustChange
                ? '不可用：原声念的是原片旧台词，无法朗读新文案'
                : '直接沿用原片音轨，最稳（推荐）'}
            </span>
          </button>
          <button type="button" className={`${css.wizChoice} ${voiceShown === 'ai' ? css.wizChoiceOn : ''}`} onClick={() => { voiceModeTouchedRef.current = true; setVoiceMode('ai') }}>
            <span className={css.wizChoiceTitle}>AI 生成人声</span>
            <span className={css.wizChoiceDesc}>按定稿文案合成新配音（默认合成音色，非原片博主声线）</span>
          </button>
          <button type="button" className={`${css.wizChoice} ${voiceShown === 'asset' && !voiceRecordOpen ? css.wizChoiceOn : ''}`} onClick={() => { voiceModeTouchedRef.current = true; setVoiceMode('asset'); setVoiceRecordOpen(false) }}>
            <span className={css.wizChoiceTitle}>用我的资产声音</span>
            <span className={css.wizChoiceDesc}>从「形象与声音」里选一个</span>
          </button>
          {/* ⭐O573（1219 用户令）：「现在录制」——点开后下方出现录制按钮（小字提示录 15 秒），录完直接生成音色使用，不用去资产页克隆。
            * ⭐O729：仅在云端克隆声音开关打开时显示（默认关；上游充值后云端翻开关即可，无需发版）。 */}
          {voiceCloneEnabled ? (
            <button type="button" className={`${css.wizChoice} ${voiceShown === 'asset' && voiceRecordOpen ? css.wizChoiceOn : ''}`} onClick={() => { voiceModeTouchedRef.current = true; setVoiceMode('asset'); setVoiceAsset(null); setVoiceRecordOpen(true) }}>
              <span className={css.wizChoiceTitle}>现在录制</span>
              <span className={css.wizChoiceDesc}>现场录一段 15 秒音频，直接生成专属声音</span>
            </button>
          ) : null}
        </div>
        {voiceRecordOpen && voiceCloneEnabled ? (
          <VoiceRecorderPanel onCreated={(v) => {
            setAssetList(prev => prev.some(x => x.id === v.ref) ? prev : [{ id: v.ref, name: v.name }, ...prev])
            setVoiceAsset({ id: v.ref, name: v.name })
            setVoiceRecordOpen(false)
            voiceModeTouchedRef.current = true
          }} />
        ) : null}
        {/* ⭐O451（1214 用户实测「声音选择框太丑了，不符合我们的 UI 规范」）：
         * 去掉原生 <select>（规范第五节只认 wizLinkInput/wizSegCtrl/wizDrop + wizChoice
         * 卡片单选），改成 wizChoice 卡片列表：名称 + 一行说明，选中态 wizChoiceOn。 */}
        {voiceShown === 'asset' && !voiceRecordOpen
          ? (
            <div className={css.wizFieldBlock}>
              <div className={css.wizFieldLabel}>选一个声音资产</div>
              {assetList.length === 0
                ? <div className={css.wizSub}>还没有声音资产——去「资产空间 → 形象与声音」新建一个。</div>
                : (
                  <div className={css.wizChoices}>
                    {assetList.map((a) => {
                      const on = voiceAsset?.id === a.id
                      return (
                        <button
                          key={a.id}
                          type="button"
                          className={`${css.wizChoice} ${on ? css.wizChoiceOn : ''}`}
                          onClick={() => setVoiceAsset(on ? null : a)}
                        >
                          <span className={css.wizChoiceTitle}>{a.name || '未命名声音'}{on ? ' ✓' : ''}</span>
                          <span className={css.wizChoiceDesc}>{a.isCharacterVoice === true ? '人物自带声音' : '克隆音色'}</span>
                        </button>
                      )
                    })}
                  </div>
                )}
            </div>
          )
          : null}
        {/* ⭐O570（1219 用户令）：配音语言——默认中文、默认折叠；可展开选其他语言或自己写。 */}
        {copyMustChange || voiceShown !== 'keep'
          ? <VoiceLanguagePicker value={voiceLanguage} onChange={setVoiceLanguage} />
          : (
            <div className={css.wizFieldBlock}>
              <div className={css.wizSub}>配音语言：跟随原片（保留原片原声时不可改；改成新配音后可选择语言）</div>
            </div>
          )}
        <div className={css.wizActions}>
          {primaryBtn('下一步', voiceShown === 'asset' && voiceAsset === null, () => goNext(nextAfter('copyVoice')))}
        </div>
      </>,
    )
  }

  /* O175 v12（用户令「更换之前先出文案让我预览，确认没问题再进行下一步」）：
   * 进入本屏即向对话索取「改版文案草案」（只出文案，不生成任何画面）；用户
   * 确认后才进规格页走生成。文案草案同时回填到可编辑框，用户可直接改字。 */
  /* ⭐O700：文案预览空草案逃生——把用户确认的「无口播、保留原片音轨」经宿主 setAudioKind 落进带签名
   * media_profile.json（磁盘与界面同一事实），再同步本地 sourceFacts 直达规格屏。 */
  const skipEmptyCopyKeepAudio = async (): Promise<void> => {
    if (skipCopySaving) return
    setSkipCopySaving(true)
    setSkipCopyError('')
    setCopyDraftLoading(false)
    try {
      const res = await fetch(`/hl/media-profile?session=${encodeURIComponent(sessionId)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ audio_kind: 'bgm_only' }),
      })
      const j = (await res.json()) as { ok?: boolean; error?: string }
      if (j.ok !== true) throw new Error(typeof j.error === 'string' && j.error !== '' ? j.error : '保存未成功')
      userEditedCopyRef.current = true
      setCopyMode('keep')
      setVoiceMode('keep')
      setSourceFacts(prev => ({ ...prev, audioKind: 'bgm_only', known: true }))
      goNext('specs')
    } catch (err) {
      setCopyMode('keep')
      setVoiceMode('keep')
      if (!changes.product) {
        goNext(nextAfter('copyPreview'))
      } else {
        setSkipCopyError(err instanceof Error ? `保留原片音轨设置未保存成功：${err.message}，请再点一次。` : '保留原片音轨设置未保存成功，请再点一次。')
      }
    } finally {
      setSkipCopySaving(false)
    }
  }

  if (screen === 'copyPreview') {
    return shell(
      <>
        <div className={css.wizTitle}>先看文案，确认再生成</div>
        <div className={css.wizSub}>
          下面是这次要用的口播文案草案。确认没问题就点「下一步」；要改直接在框里改（生成在最后一步）。
        </div>
        <label className={css.field}>
          <span>口播文案（可编辑）</span>
          <textarea
            className={css.wizCopyArea}
            rows={8}
            value={copyDraft}
            placeholder={copyDraftLoading ? '正在按原片结构起草文案…（也可自己直接写）' : '文案草案会显示在这里'}
            onChange={(e) => { setCopyDraft(e.target.value); userEditedCopyRef.current = true }}
          />
        </label>
        {copyDraftLoading ? <div className={css.wizSub}>正在起草…（不生成任何画面）</div> : null}
        {/* ⭐⭐⭐O280（1204）：换产品 ⇒ 文案必变 ⇒ 原声念不了新文案
            （原声可用 ⟺ 文案未变）。判据 = flowCopyMustChange(changes, copyEdited)。
          ⭐⭐⭐O465（1214 用户实测「应该先确认文案再选声音」）：选声音已经挪到**这一屏之后**，
          * 所以这里 ⛔ 不许再因为「声音还是保留原声」而拦住确认 —— 那会和后面的声音屏死锁：
          * 文案屏说「先去改声音」，声音屏在下一步 ⇒ 用户卡在文案屏动不了。
          * 正确做法：这里只**告知**，确认时自动把声音落成 AI 人声（原声物理上念不了新文案），
          * 到声音屏用户仍可改选自己的资产声音。 */}
        {copyEdited && voiceMode === 'keep'
          ? (
            <div className={css.wizSub} style={{ color: '#8a6d3b' }}>
              你改了文案，原片原声念不了新文案 —— 下一步会自动改用「AI 生成人声」，你可以在那一步改选自己的声音。
              {/* ⭐O280（1204）一键切换入口：⛔ 不是硬拦（硬拦会和后面的声音屏死锁），
                  而是给不愿等下一步的用户一个直达按钮。 */}
              <button
                type="button"
                style={{ marginLeft: 8, textDecoration: 'underline', cursor: 'pointer', background: 'none', border: 'none', color: 'inherit', font: 'inherit', padding: 0 }}
                onClick={() => setVoiceMode('ai')}
              >
                一键改为「AI 生成人声」
              </button>
            </div>
          )
          : null}
        <div className={css.wizActions}>
          {aiRewriteConfirmOpen
            ? (
              <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <span className={css.wizSub} style={{ margin: 0 }}>重新起草会覆盖当前框里的文案，确定吗？</span>
                {ghostBtn('确认覆盖重写', () => { setAiRewriteConfirmOpen(false); void requestCopyDraft(true) })}
                {ghostBtn('保留当前稿', () => { setAiRewriteConfirmOpen(false) })}
              </span>
            )
            : ghostBtn('让 AI 重写一版', () => {
              if (copyDraft.trim() !== '') setAiRewriteConfirmOpen(true)
              else { void requestCopyDraft(true) }
            })}
          {/* ⭐1222 实测 + ⭐O700（1226 dev 真人实测换产品纯 BGM 片死循环）：
              文案草案为空/正在生成时，用户既不能点「下一步」也不知道该写什么 → 死在此屏。
              旧写法 !changes.product 使换产品片一旦原片实为纯 BGM（模型如实回空草案），确认键永久灰、
              只能反复点「让 AI 重写一版」陷入死循环。现所有改造项一律提供保留原声跳过逃生门。 */}
          {(copyDraft.trim() === '' || copyDraftLoading)
            ? ghostBtn(skipCopySaving ? '正在保留原片音轨…' : '没有口播文案，保留原声跳过', () => { void skipEmptyCopyKeepAudio() })
            : null}
          {skipCopyError !== '' ? <div className={css.wizSub} style={{ color: '#b54708' }}>{skipCopyError}</div> : null}
          {/* ⭐O476（1214 用户指出）：这一屏只是**确认文案**，真正的生成在最后一步（第 11 步）。
             旧文案「确认，开始生成」会让用户以为点了就出片，实际后面还有 5 步 —— 误导。 */}
          {primaryBtn(
            '确认文案，下一步',
            copyDraft.trim() === '' || copyDraftLoading,
            () => {
              /* ⭐O465：文案变了（换产品 / 重写 / 手改）⇒ 原声念不了新文案，
               * 进「选声音」前先落成 AI 人声；用户仍可在下一步改选自己的资产声音。
               * ⛔ 不在这里拦住（死锁）；也⛔ 不直接跳到 specs（那会把选声音跳过——本 bug 的形态）。 */
              if (voiceKeepOriginalDisabled(changes, copyEdited, copyMode, sourceFacts) && voiceMode === 'keep') setVoiceMode('ai')
              goNext(nextAfter('copyPreview'))
            },
          )}
        </div>
      </>,
    )
  }

  /* ⭐⭐⭐O464（1214 用户令「模型应该是能判断的」+「不用多一屏」）：
   * **动作调整可见 + 可否决**。
   *
   * 事故：物理判定把 11 个镜头判为「做不到 → 改成用刀切」，模型只在聊天里说了一句，
   * 右侧确认框里确认的只有文案和参数 → 用户批准的是「换产品 + 文案」，
   * 实际执行的是「换产品 + 文案 + 11 条动作被我改掉」。
   *
   * 设计（不加屏、不加必点确认）：
   *   · 在已有的「方案确认」屏底部加一块**默认折叠**的清单：「本次有 N 处动作按产品物理做了调整」；
   *   · 展开看逐条对照（原片怎么做 → 改成什么）；
   *   · 一个默认**开**的开关「按产品物理自动调整动作」。关掉 = 按原片动作硬做（可能物理不正确）。
   * ⛔ 判定本身是模型/代码做的，不用用户逐条选——用户只需要**看得见 + 能否决**。
   */
  const rewriteRows = physicsRewriteRows
  const rewriteSummary = rewriteRows.length > 0
    ? `本次有 ${String(rewriteRows.length)} 处动作按产品物理做了调整`
    : ''

  if (screen === 'specs') {
    /* O673（1226 重构）：预检保持静默（不展示内部工具名/检查卡明细），只拦「用户输入缺失」——
     *  - 已传齐用户素材 → 「开始生成」立即可点；生成期工具产物（白底图/造型图/清单重签）由模型开工先调工具
     *    产出，并由生成端扣费前硬闸兜底核验（不扣费拦截重试）；
     *  - 仅当用户输入缺失（未传产品图/人物缺原声/端口参数非法）才禁用按钮，并给出可执行的解决指引；
     *  - 预检每 5 秒静默轮询一次本地事实，离开本屏停止；界面不展示任何无真实后台任务支撑的加载中措辞。 */
    const SPECS_USER_LINES: Record<string, string> = {
      manifest: '分镜数据缺失，请点上方「上一步」回到分析结果页重新完成原片分析',
      product: '还没有产品图片，请点「上一步」回到「换上你的产品」页上传产品图片',
      'asr-voice': '所选人物资产没有可用原声，请换用带声音的人物资产或改选配音',
      'h3-ports': '当前画幅或清晰度暂不支持，请在上方调整后再试',
    }
    const specsBadItem = specsFactsLoading ? undefined : specsPreflight.items.find(i => i.status === 'bad')
    const specsHint = specsFactsLoading
      ? '正在读取素材状态…'
      : specsBadItem !== undefined
        ? `${SPECS_USER_LINES[specsBadItem.id] ?? '上一步的素材尚未填完整，请返回上一步检查后再试'}。`
        : ''
    const specsCard = specsHint === ''
      ? null
      : (
        <div className={css.pfNote} style={{ margin: '2px 0 10px' }}>{specsHint}</div>
      )
    return shell(
      <>
        <div className={css.wizTitle}>画面与清晰度</div>
        {/* ⭐O309 FIX-19/16：旧文案「时长默认跟随原片」是**误导** ——
            实际上游按整数秒出片，原片 5.441s 若只给 5s 会把台词压掉 5%（吞字）。
            正确做法是 duration=ceil(原片)=6s，留出余量。这段说明只是告知用户，
            真正的约束在派发铁律与工具里（code-hard，不靠文案）。 */}
        <div className={css.wizSub}>时长按原片自动向上取整（多留一点余量，保证台词完整不被压缩）；直接点「开始生成」即可。</div>
        {specsCard}
        {rewriteSummary !== ''
          ? (
            <details style={{ marginTop: 4 }}>
              <summary style={{ cursor: 'pointer', fontSize: 13, color: 'var(--dsw-alias-label-secondary, #8a9097)' }}>
                {rewriteSummary} ›
              </summary>
              <div style={{ marginTop: 8, fontSize: 12, lineHeight: 1.7, color: 'var(--dsw-alias-label-secondary, #8a9097)' }}>
                {rewriteRows.map((r, i) => (
                  <div key={i} style={{ marginBottom: 6 }}>
                    · 镜 {r.shotId}：{r.sentence} → <b>{r.rewriteTo}</b>
                  </div>
                ))}
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
                  <input
                    type="checkbox"
                    checked={physicsAutoAdjust}
                    onChange={e => setPhysicsAutoAdjust(e.target.checked)}
                  />
                  按产品物理自动调整动作（建议保持开启）
                </label>
                {physicsAutoAdjust ? null : (
                  <div style={{ marginTop: 6, color: '#8a6d3b' }}>
                    ⚠️ 已关闭：将按原片动作生成。产品做不到的动作可能出现穿模/失真（例如硬果被捏出汁）。
                  </div>
                )}
              </div>
            </details>
          )
          : null}
        {/* ⭐O573 修订（1219 用户截图令）：分成两个带标题的区块——画面比例 / 选择清晰度，避免挤在一起。 */}
        <div className={css.wizFieldLabel}>画面比例</div>
        {/* ⭐O573 修订（1219 用户截图令）：「更多比例」放进网格 1:1 方图右侧（第 4 格），点击后在下方展开另外 3 档。 */}
        <div className={css.wizChoices}>
          {(['9:16', '16:9', '1:1'] as const).map(r => (
            <button key={r} type="button" className={`${css.wizChoice} ${ratio === r ? css.wizChoiceOn : ''}`} onClick={() => { ratioTouchedRef.current = true; setRatio(r) }}>
              <span className={css.wizChoiceTitle}>{r === '9:16' ? '9:16 竖屏' : r === '16:9' ? '16:9 横屏' : '1:1 方图'}</span>
              {/* ⭐O175ai（1130 用户纠正）：竖屏=抖音/视频号，横屏=B站/小红书。
                  旧文案把小红书放竖屏、视频号放横屏，与实际平台形态相反。 */}
              <span className={css.wizChoiceDesc}>{r === '9:16' ? '抖音 / 视频号（推荐）' : r === '16:9' ? 'B站 / 小红书横版' : '信息流通用'}</span>
            </button>
          ))}
          <button
            type="button"
            className={`${css.wizChoice} ${VIDEO_MORE_RATIOS.some(o => o.id === ratio) ? css.wizChoiceOn : ''}`}
            onClick={() => setMoreRatioOpen(v => !v)}
          >
            <span className={css.wizChoiceTitle}>{VIDEO_MORE_RATIOS.some(o => o.id === ratio) ? `✓ ${ratio}` : '更多比例'}</span>
            <span className={css.wizChoiceDesc}>{moreRatioOpen ? '点击收起' : '3:4 / 4:3 / 21:9'}</span>
          </button>
        </div>
        {moreRatioOpen ? (
          <div className={css.wizChoices}>
            {VIDEO_MORE_RATIOS.map(r => (
              <button key={r.id} type="button" className={`${css.wizChoice} ${ratio === r.id ? css.wizChoiceOn : ''}`} onClick={() => { ratioTouchedRef.current = true; setRatio(r.id) }}>
                <span className={css.wizChoiceTitle}>{r.title}</span>
                <span className={css.wizChoiceDesc}>{r.desc}</span>
              </button>
            ))}
          </div>
        ) : null}
        <div className={css.wizFieldLabel}>选择清晰度</div>
        <div className={css.wizSpecRow}>
          {(['480P', '768P', '1080P', '2K'] as const).map(q => (
            <button key={q} type="button" className={`${css.wizChoice} ${css.wizChoiceSmall} ${resolution === q ? css.wizChoiceOn : ''}`} onClick={() => setResolution(q)}>
              <span className={css.wizChoiceTitle}>{q === '480P' ? '快速 480P' : q === '768P' ? '标清 768P' : q === '1080P' ? '高清 1080P' : '超清 2K'}</span>
              <span className={css.wizChoiceDesc}>{q === '480P' ? '最快最省（480p）' : q === '768P' ? '更快更省（推荐 768P）' : q === '1080P' ? '细节更好（1080p）' : '电影级细节（2K）'}</span>
            </button>
          ))}
        </div>
        <div className={css.wizActions}>
          {primaryBtn('开始生成', specsPreflight.blockers > 0, () => {
          /* ⭐O175cm：二次生成也要刷新派发时刻 + 归零进度（否则首屏显示上一次的 100%）。 */
            dispatchTimeRef.current = Date.now() - 5000
            setProg({ pct: 0, text: '' })
            setGenerating(true)
            /* ⭐O535：首次/常规「开始生成」不是重做——传 false，不开启「用户要求重试」标记。 */
            dispatchGenerate(false)
            goNext('generating')
          })}
        </div>
      </>,
    )
  }

  /* O175 v16 / O175s：结果页与封面页共用的媒体路径 helper。
   * 统一经 /hl/local-media（宿主白名单沙箱端点）供 <video>/<img> 直接加载。 */
  const posterFor = (videoPath: string | null | undefined): string | undefined => {
    if (videoPath === null || videoPath === undefined || videoPath === '') return undefined
    const dir = videoPath.slice(0, videoPath.lastIndexOf('/'))
    const base = videoPath.slice(videoPath.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '')
    return mediaUrl(`${dir}/${base}_poster.jpg`)
  }

  /* screen === 'result' */
  /* O175 v16（用户实测「原视频和复刻视频都没传到右侧，不能在那查看」）：
   * 结果页两栏都走真实播放器——原片用抓取落盘路径，成片用交付回传路径，
   * 统一经 /hl/local-media（宿主白名单沙箱端点）供 <video> 直接播放+下载。
   * 取不到的栏位如实标注（不再一律写「在左侧查看」糊过去）。 */
  const mediaUrl = (p: string | null | undefined): string | undefined =>
    p === null || p === undefined || p === ''
      ? undefined
      : `/hl/local-media?path=${encodeURIComponent(p)}`
  const sourcePlay = mediaUrl(sourceVideo) ?? mediaUrl(source?.path) ?? source?.localUrl
  const finalPlay = mediaUrl(deliverable)
  /* ⭐O175q（1130 用户实测「它没有显示预览，显示是空的，点一下才能看。正常应该
   * 显示第一帧」）：
   *
   * WebKit 的 `<video preload="metadata">` 只拉元数据，**不渲染首帧**——所以
   * 播放器区域是一片深灰 + 一个播放按钮，用户以为坏了。三种修法：
   *   ① preload="auto" —— 让浏览器拉全量再取首帧（7.5MB 可以，但大文件浪费流量）
   *   ② **poster 属性指向首帧图** —— 最稳，浏览器立刻显示静态图
   *   ③ canvas 抽帧 —— 需要额外解码，且 CORS/跨域麻烦
   * 选 ②+①组合：有 ref 首帧图就用 poster（秒出），同时 preload="metadata"
   * 已能触发部分浏览器的首帧渲染；再补 `#t=0.1` 媒体片段参数强制解码首帧。
   * ⚠️ poster 只在有可靠首帧图时给——否则宁可不给，避免图裂。
   */
  /* ⭐O566（1219 用户令）：一键提升到 2K 超清——把当前 768P 成片的分段原样再生成到 2K，
   * 用同一套参数重新合成，交付新成片（原 768P 保留）。⛔ 不重写提示词、不重新生成画面。 */
  const upgradeTo2k = (): void => {
    if (upgrade2kBusyRef.current) return
    upgrade2kBusyRef.current = true
    setUpgrade2kBusy(true)
    upgrade2kPrevRef.current = deliverable
    setUpgrade2kNote('已提交提升画质：正在把 768P 成片提升到 2K 超清（保留原动作/构图/声音，约 1–5 分钟）…')
    const text = [
      '【视频复刻 · 一键提升到 2K 超清（用户明确要求，不重新生成原 768P 画面）】',
      '⭐用户对当前 768P 成片满意，只要求把清晰度提升到 2K（超清）。',
      '1. 调用 `heightlab_video_regenerate(all_segments=true)`：把本次任务全部 768P 分段提升到 2K（会产出 seg_XX_2k.mp4）；不要重新调用 heightlab_video_generate 重新生成画面，也不要改写提示词。',
      '2. 提升完成后，用 `heightlab_video_assemble` 把 segments 换成新的 2K 分段（seg_XX_2k.mp4，顺序不变），其余参数与上次合成保持一致（voice/字幕/BGM 等全部原样），output_name 用 `final_2k`（保留原 768P 成片）。',
      '3. 合成成功后调用 workflow_stage（template=视频复刻，stage=交付，status=done），deliverable 传新的 2K 成片绝对路径、source_video 传原片绝对路径；同时 present 新成片。',
      '⛔ 不要重新拆解、不要重新改写文案、不要重新生成任何 768P/B-roll 画面。',
    ].join('\n')
    void sendTask(text, '视频复刻 · 提升画质到 2K')
  }

  /** 1228 F1：提交「重新生成」（整片走 dispatchGenerate(true) 同源重试通道；单段走定向 segment_index 重做指令） */
  const submitRedo = (): void => {
    const totalSec = trimEnd > trimStart ? trimEnd - trimStart : (trimDuration > 0 ? trimDuration : 0)
    const segNo = Math.max(1, Math.floor(Number(redoSegNo) || 1))
    setRedoOpen(false)
    dispatchedRef.current = null
    dispatchTimeRef.current = Date.now() - 5000
    setGenerating(true)
    setFailureNote('')
    if (redoScope === 'all') {
      dispatchGenerate(true)
      goNext('generating')
      return
    }
    void sendTask([
      '【视频复刻 · 用户明确要求只重做其中一段】',
      `- 用户在结果页主动点击「重新生成」并选择只重做第 ${segNo} 段（segment_index=${segNo}），其余段落保持当前已采用版本不变。`,
      `- ⭐重做第 ${segNo} 段时必须给 heightlab_video_generate 传 segment_index=${segNo} + allow_regenerate:true + user_requested_regenerate:true（用户已确认重做，不要再次询问确认，也不要重做其他段）。`,
      `- 参考任务目录 ${sourceVideo ?? ''} 与当前采用索引；重做段落盘更新采用索引后，直接调用 heightlab_video_assemble 合成完整成片（output_name 用 final_redo_seg${segNo}，保留旧成片备份）。`,
      '- 合成成功后调用 workflow_stage（template=视频复刻，stage=交付，status=done），deliverable 传新成片绝对路径、source_video 传原片路径，并 present 新成片。',
      `- 若合成工具提示存在需用户确认的问题段，按工具三选一要求用大白话向用户说明具体画面偏差（⛔ 禁提红黄绿/质检/评分/审核或工具参数名，遵守 O732）。当前参考时长 ${totalSec.toFixed(2)}s。`,
    ].join('\n'), '视频复刻 · 重做这一段')
    goNext('generating')
  }

  /** ⭐O569（1219 用户令）：人工精修——把成片自动导进右侧智能剪辑台并打开标签（不离开创作控制台）。 */
  const openManualRefine = async (): Promise<void> => {
    if (refineBusy) return
    setRefineBusy(true)
    setRefineNote('正在把成片导入剪辑台…')
    try {
      const res = await fetch('/hl/film/import-task', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          session: sessionId,
          deliverable,
          sourceVideo,
          title: `复刻-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`,
        }),
      })
      const data = await res.json().catch(() => ({})) as { ok?: boolean; projectId?: string; message?: string }
      if (!res.ok || data.ok !== true || typeof data.projectId !== 'string') {
        setRefineNote(data.message ?? '剪辑台暂不可用，请稍后重试。')
        return
      }
      window.dispatchEvent(new CustomEvent('hl:film-open-sidebar', { detail: { projectId: data.projectId } }))
      setRefineNote('已导入剪辑台，可在右侧剪辑台标签里手动修改。')
    } catch {
      setRefineNote('剪辑台暂不可用，请稍后重试。')
    } finally {
      setRefineBusy(false)
    }
  }

  if (screen === 'result') {
    return shell(
      <>
        <div className={css.wizTitle}>完成了</div>
        <div className={css.wizSub}>{safeNote(resultNote) !== '' ? safeNote(resultNote) : '成片已生成，可直接在下方播放与下载。'}</div>
        <div className={css.wizCompare}>
          <div className={css.wizCompareCard}>
            <span className={css.wizCompareLabel}>原视频</span>
            <div className={css.wizCompareMedia}>
              {sourcePlay !== undefined
                ? (
                  <video
                    src={`${sourcePlay}#t=0.1`}
                    poster={posterFor(sourceVideo ?? source?.path)}
                    controls
                    playsInline
                    preload="metadata"
                  />
                )
                : <span className={css.wizCompareEmpty}>原片路径未回传</span>}
            </div>
          </div>
          <div className={css.wizCompareCard}>
            <span className={css.wizCompareLabel}>最终效果</span>
            <div className={css.wizCompareMedia}>
              {finalPlay !== undefined
                ? (
                  <video
                    src={`${finalPlay}#t=0.1`}
                    poster={posterFor(deliverable)}
                    controls
                    playsInline
                    preload="metadata"
                  />
                )
                : <span className={css.wizCompareEmpty}>{generating === false && deliverable === null ? '成片路径未回传（可在左侧对话查看）' : '成片准备中…'}</span>}
            </div>
          </div>
        </div>
        {/* ⭐O175s（1130 用户明确要求）：「封面应该在下一步，而不是这一步，
       * 不然的话还得向下滑动。我们每一步一个页面，只有一步，不然的话，
       * 这里面既有视频又有封面是不对的。」
       *
       * 所以结果页**只放视频对比**，封面拆到独立一步（cover 屏）。
       * 这里只留一个前进按钮，不再渲染封面列表/封面生成按钮。
       * ⛔不要把封面卡塞回本屏——那会重新违反「一步一页」。 */}
        {upgrade2kNote !== '' ? (
          <div className={css.wizSub} style={{ marginTop: 6 }}>{upgrade2kNote}</div>
        ) : null}
        <QualityUpgradePanel
          open={upgradeOpen}
          current={upgradedTier ?? resolution}
          busy={upgrade2kBusy}
          onUpgrade={() => { upgradeTo2k() }}
        />
        {refineNote !== '' ? (
          <div className={css.wizSub} style={{ marginTop: 6 }}>{refineNote}</div>
        ) : null}
        {/* 1227 16:24 用户口径：结果页不向用户展示任何审核/质检/红黄绿/合格不合格信息；质检数据仅内部留存（qc/seg_XX.json 与 /hl/segment-qc）。 */}
        {/* ⭐O573（1219 用户令）：每行最多 2 个按钮（否则窄栏会溢出）——上排两个选项，下一步单独一行。 */}
        {/* ⭐1228 F1 用户拍板：升级更高画质 / 人工精修 / 重新生成 三个小胶囊同一排（wizActionsTrim 原生收紧规范），下一步单独一个大胶囊。 */}
        <div className={`${css.wizActions} ${css.wizActionsTrim}`}>
          {(upgradedTier ?? resolution) !== '2K'
            ? ghostBtn(upgradeOpen ? '收起升级' : '升级更高画质', () => { setUpgradeOpen(v => !v) })
            : null}
          {ghostBtn(refineBusy ? '正在导入…' : '人工精修', () => { void openManualRefine() })}
          {ghostBtn('重新生成', () => { setRedoOpen(true) })}
        </div>
        <div className={css.wizActions}>
          {primaryBtn('下一步：做标题封面', false, () => goNext('cover'))}
        </div>
        <Modal
          open={redoOpen}
          onClose={() => { setRedoOpen(false) }}
          title="重新生成视频"
          description="选择重做的范围。重做会调用视频模型重新生成画面，当前已生成的版本会保留备份。"
          closeLabel="关闭"
          footer={(
            <>
              <Button variant="outline" onClick={() => { setRedoOpen(false) }}>取消</Button>
              <Button variant="primary" onClick={() => { submitRedo() }}>确认重新生成</Button>
            </>
          )}
        >
          <div className={css.wizChoices} style={{ marginBottom: 12 }}>
            <button
              type="button"
              className={`${css.wizChoice} ${css.wizChoiceSmall} ${redoScope === 'all' ? css.wizChoiceOn : ''}`}
              onClick={() => { setRedoScope('all') }}
            >
              <span className={css.wizChoiceTitle}>整片重做</span>
              <span className={css.wizChoiceDesc}>保持当前选段、画幅与文案设置，整片重新生成一次</span>
            </button>
            <button
              type="button"
              className={`${css.wizChoice} ${css.wizChoiceSmall} ${redoScope === 'segment' ? css.wizChoiceOn : ''}`}
              onClick={() => { setRedoScope('segment') }}
            >
              <span className={css.wizChoiceTitle}>重做其中一段</span>
              <span className={css.wizChoiceDesc}>只重生成指定段落，其余保留并自动重新合成</span>
            </button>
          </div>
          {redoScope === 'segment' ? (
            <div style={{ marginBottom: 12 }}>
              <input
                type="number"
                min={1}
                step={1}
                className={css.wizLinkInput}
                value={redoSegNo}
                onChange={(e) => { setRedoSegNo(Math.max(1, Number(e.target.value) || 1)) }}
                placeholder="要重做的段落序号（从 1 开始，例如 2）"
              />
            </div>
          ) : null}
          <div className={css.wizSub} style={{ marginBottom: 0 }}>
            {(() => {
              const totalSec = trimEnd > trimStart ? trimEnd - trimStart : (trimDuration > 0 ? trimDuration : 0)
              const estSec = redoScope === 'segment' ? Math.max(4, totalSec / 2) : totalSec
              const per = videoCreditsPerSecond?.[resolution] ?? null
              const cost = per !== null && estSec > 0 ? Math.round(estSec * per) : null
              return cost !== null
                ? `预计消耗约 ${cost.toLocaleString()} 积分（按当前档 ${resolution} 单价实时估算，以实际扣费为准），预计耗时 1–3 分钟。`
                : `预计消耗：按当前会员档 ${resolution} 单价与实际生成时长计算（以实际扣费为准），预计耗时 1–3 分钟。`
            })()}
          </div>
        </Modal>
      </>,
    )
  }

  /* ⭐O175s：封面独立屏（1130 用户拍板「封面应该是下一步」）。
 *
 * 与结果页彻底分离，原因有二：
 *   ① 一步一页——结果页已有原片/成片两栏播放器，再塞三张封面卡就必须下滚；
 *   ② 封面是**发布前**的独立动作（可反复重生成），语义上不属于「看结果」。
 *
 * 产品一致性（用户原话）：「封面里的这个产品，一定是我们视频里的产品。
 * 别搞错了，懂吗？因为我发现现在和视频里的产品不一致」——这项约束在
 * dispatchPoster 的任务文本里写成硬令（必须与成片同款：颜色/形状/包装/材质）。
 */

  const coverEffIdx = posterSets.length > 0 ? Math.min(Math.max(0, selectedPosterIdx), posterSets.length - 1) : 0
  const currentPoster = posterSets[coverEffIdx] ?? null

  /* screen === 'cover' */
  /* 封面独立屏：三张封面竖排（一屏放下，不需滚动）+ 重生成 + 进入发布。 */
  if (screen === 'cover') return shell(
    <>
      <div className={css.wizTitle}>标题封面</div>
      <div className={css.wizSub}>
        {posterNote !== ''
          ? posterNote
          : posterSets.length > 0
            ? '封面里的产品与成片同款。选一个用于发布，或重新生成。'
            : '还没生成封面——点下方按钮，AI 会按成片内容拟标题并出带字封面。'}
      </div>
      {posterSets.length > 0
        ? (
          <>
            <div className={css.wizCoverGrid}>
              {posterSets.map((p, i) => (
                <button
                  key={`${p.title}-${i}`}
                  type="button"
                  className={`${css.wizCoverCardBtn} ${i === coverEffIdx ? css.wizCoverCardBtnOn : ''}`}
                  onClick={() => { setSelectedPosterIdx(i) }}
                  aria-pressed={i === coverEffIdx}
                >
                  {mediaUrl(p.image) !== undefined
                    ? <img src={mediaUrl(p.image)} alt={p.title} className={css.wizCoverImg} />
                    : <div className={css.wizCoverImgEmpty}>封面图未回传</div>}
                  <span className={css.wizCoverTitle}>{p.title}</span>
                </button>
              ))}
            </div>
            {currentPoster !== null ? <div className={css.wizSub} style={{ marginBottom: 4 }}>{`已选封面：${currentPoster.title}`}</div> : null}
          </>
        )
        : null}
      <div className={css.wizActions}>
        {posterLoading
          ? <span className={css.wizSub}>封面生成中…</span>
          : ghostBtn(posterSets.length > 0 ? '重新生成封面' : '生成标题封面', () => { void dispatchPoster(posterSets.length > 0) })}
        {/* O175s：交付后交接到运营面板去发布。
         * ⚠️ 4 平台自动发布是独立工程（平台自动化 + 登录态管理 + 逐个发布进度），
         * 已登记 BACKLOG O176，本屏先给出明确的**交接出口**而不是假装能发。 */}
        {primaryBtn('完成并去发布', false, () => {
          /* 带上本次产物信息（含所选封面 selectedPoster），供运营面板/后续发布流程使用。 */
          const effIdx = posterSets.length > 0 ? Math.min(Math.max(0, selectedPosterIdx), posterSets.length - 1) : 0
          const selectedPoster = posterSets[effIdx] ?? null
          try {
            sessionStorage.setItem('hl-publish-handoff', JSON.stringify({
              deliverable,
              posterSets,
              selectedPoster,
              posterIndex: posterSets.length > 0 ? effIdx : -1,
              copyDraft,
              at: Date.now(),
            }))
          } catch { /* 非致命 */ }
          window.dispatchEvent(new CustomEvent('hl:open-ops-publish'))
          /* ⭐O175ca（反哺）：**不能用 `onExit()`**——它等于 `enterWizard(false)`，
           * 会 ①切到复刻经典单页表单（用户实测「点完成变成老版本控制台」）
           *   ②把 `hl-replication-wizard` 写成 '0'，污染后续所有会话。
           * 「完成」的正确语义 = 关闭创作控制台 → 走 `onClose`（hl:collapse-console）。 */
          ;(onClose ?? onExit)()
        })}
      </div>
    </>,
  )
}
