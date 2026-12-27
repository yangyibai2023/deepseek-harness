/**
 * KouboWizard —— 口播视频模板 Agent 的向导（O175cr，1202）。
 *
 * ## 这是「模板 Agent」的第 4 个样本（视频类第 3 个）
 * 爆款复刻（复刻别人）→ 海报（图片）→ 带货（多镜叙事）→ **口播（一个人讲话）**。
 *
 * ## 与带货的本质差异（**不要照抄**）
 * | 环节 | 带货 | 口播 |
 * |---|---|---|
 * | 画面 | 多镜头叙事（Hook/证明/CTA） | **一个人 + 一个镜头为主** |
 * | 核心难点 | 跨镜连续性 | **口型同步 + 人物/声音一致** |
 * | 段落数 | 2~10 镜 | 1~4 段（切镜就破口型连续性） |
 * | 第一指标 | 被说服下单 | **话说清楚、嘴型对上、人没变** |
 *
 * ⛔ 口播忌讳频繁切镜；⛔ 不要把口播做成多镜头蒙太奇（那是带货）。
 *
 * ## 已内嵌的既有教训（不重复踩）
 * 1. 轮询读 `deliverable`（O175ci）—— 不读永远拿不到成片
 * 2. 结果页按有无产物分支（O175cg/I10eu）
 * 3. 卡死兜底 stalled（O175cg）
 * 4. 重试刷新派发时刻（O175cm）
 * 5. 每条 workflow_stage 带 `template=口播视频`（O175cf）
 * 6. 快照走 `draft:` 包装（O175ce，骨架已修）
 * 7. 文案回传走 `workflow_stage(copy_draft=…)`（O175cl，别只写在对话里）
 *
 * ## 口播专有的三条硬约束
 * A. **字数按时长换算**（5-6s=20-35 字 / 15s=70-100 字 / 30s=140-200 字）
 *    —— 不换算必出现「话没说完画面结束」或「说完还有 5 秒静音」
 * B. **口型与配音只能选一条路**：prompt 要求原生出声，或走后期的同时只要求自然嘴型。
 *    两边同时要求或都不要求 = 对不上。
 * C. **声音一致性**：同一 voice 贯穿全片，⛔ 禁止系统 TTS 冒充。
 *
 * ## 可回滚
 * `AGENT_WIZARDS.koubo` 未登记时不渲染；未登记 `AGENT_BY_TEMPLATE` 时该会话走复刻。
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './console.module.css'
import { characterVoiceDirective, fetchCombinedVoices } from './voiceOptions.js'
import { PRESENTATION_STYLES, buildPresentationStoryboardLine, isKouboPresentationChoice, resolvePresentationProfile, type KouboPresentationChoice } from './kouboPresentation.js'
import {
  WizardShell, useWizardSnapshot, QualityUpgradePanel, VoiceLanguagePicker, voiceLanguageLabel,
  safeNote, userFacingFailureMessage, isDeliverableReady, VIDEO_MORE_RATIOS, isVideoRatio, VoiceRecorderPanel,
} from './wizardKit.tsx'
import type { TemplateWizardProps } from './ReplicationWizard.tsx'
/* ⭐O321：场景/服装上传复用 ConsoleBody 的**单一实现**（不重写上传通道）。
 * ⛔ 用户本次硬要求：「服装、场景等一定要支持上传功能」——我们是 AI 生成，
 *   用户自己的店/工厂/外景/衣服照片必须能传进去。 */
import { uploadAsset } from './ConsoleBody.tsx'

/* ════════ 一、业务配置 ════════ */

/* ⭐⭐⭐O321（2026-12-08 用户令「先按步骤把模板做完，再一个个实现功能」）：
 *
 * ## 7 步向导（原 6 步 → 7 步）
 * 用户原话：「每一步都要按照我们 UI 的规范、你收到的压缩包里的步骤，
 * 以及我们最终整合出来的步骤来做。把这些步骤做完之后，再一个个实现功能。」
 *
 * 步序与产业理由（历史：7 步 → 13 步 → 10 步 → 现行 9 步，见下方 O323 说明）：
 *   ① topic  讲什么     —— 只解决「说什么」，可选入口「从爆款里挑」
 *   ② write  怎么写     —— 5 种写法 + 人设 + 时长（时长从独立屏并入）
 *   ③ figure 谁来讲     —— 形象 3 档（场景/服装 O323 起独立成屏）
 *   ④ mood   什么调性   —— 20 种视觉风格，**必须在生成之前**
 *   ⑤ voice  什么声音   —— 音色 + 语气 + 语速
 *   ⑥ specs  确认文案   —— 可编辑 + 合规审查
 *   ⑦ result 结果       —— 预览 + 封面 + 发布
 *
 * ## ⛔ 为什么「调性」必须在生成之前（这是与罗根最大的架构差异）
 * 罗根是**数字人**：先渲染出人像成片，再往成片上套「剪辑模板」（33 套资产）。
 * 我们是 **AI 生成视频**（MiniMax-H3）：画面由 prompt 从零生成。
 * ⇒ 若把「选风格」放在生成之后，那时只能改字幕，**改不了画面**。
 * 用户原话印证：「他选这个风格，在生成视频的时候，一定是选完风格再开始生成。」
 * ⇒ 一个额外收益：风格可以**联动字幕参数**（一套定义同时管画面和字幕），
 *    这是罗根做不到的（它的剪辑模板与字幕是两套东西）。 */
/* ⭐⭐⭐O321 二次重构（2026-12-08 用户令「13 步有点多，10 步就行」）：
 *
 * ## 合并原则（用户给的两条）
 * ① 「有的本身内容就少，可以把两个放一个里面，比如说人物和场景放一个」
 * ② 「关于语气、声音、语速等内容，你看一下是分模块组合还是全部组合在一起」
 * ③ 用户同时提了硬要求：「服装、场景等**一定要支持上传功能**」（我们是 AI 生成，
 *    用户自己的场景/服装照片必须能传）
 *
 * ## 13 → 10 的合并
 * · style + persona        → **style**（写法与人设同属"这篇稿子怎么写"）
 * · figure + background + clothing → **figure**（形象/场景/服装同属"画面主体"，
 *                                    且这三项都受"有没有人物"支配，天然一组）
 * · voice + tone + speed   → **voice**（声音音色/语气/语速同属"怎么念"）
 * · duration 保留独立（它决定字数，是硬约束，塞进别处会被忽略）
 * · mood 保留独立（20 种风格是重决策）
 *
 * ## ⛔ 与上一版（13 步）的区别：这次合并**有分类依据**，不是又挤回去
 * 13 步版的问题是「三个不同决策塞一屏」；这次每屏是**一个决策的三个维度**
 * （如"画面主体"= 人 + 场景 + 衣服）。判定标准：
 *   同一屏内的选项是否共同回答**同一个问句**？
 *   · "怎么写"（写法 + 口吻）→ 是（都是文字风格）
 *   · "谁来讲"（形象 + 场景 + 服装）→ 是（都是画面里出现什么）
 *   · "什么声音"（音色 + 语气 + 语速）→ 是（都是怎么念）
 * ⛔ 反之若把"声音"和"调性"塞一起 → 不是（一个是听觉一个是视觉）→ 必须分开。
 *
 * ## ⭐⭐⭐O323 N7 修正（1208 用户看真机后改口 —— 用户新指令覆盖旧指令）
 * 用户原话：「那个谁来讲，那个页面只出现他自己单独一页，下面不要加场景和服装，
 * 场景和服装单独他俩在一页」。
 * ⇒ 「谁来讲」只留形象档；**场景 + 服装独立成「在哪讲」一页**（两者同屏，
 *   同属"画面里人在什么环境、穿什么"）。10 步 → **9 步基础序**
 *   （「不要人物」时场景页整屏消失 → 8 步）。
 * ⛔ 为什么会推翻"人+场景同屏"：真机上「谁来讲」屏要同时容纳 3 档形象 +
 *   人物资产卡片列表 + 场景三来源 + 服装三来源，一屏塞不下，滚动很长。
 *   而人物资产卡片（N3）比原生 select 高得多，必须把它单独留在一屏。
 *
 * ## ⛔⛔ 既有规范（爆款复刻 O176g，用户本次再次强调）
 * **选了自带声音的人物资产 → 声音不再让用户选**（人物自带音色），
 * voice 屏整屏消失；没选人物才出现声音选项。
 * 这在爆款复刻里是硬规则（`ReplicationWizard.tsx:941-975`）：
 * 「先看有没有人物资产（它自带形象+声音），再看用户显式选的 voiceMode」
 * —— 否则会出现「选了我的人物，却用别人的嗓子」。 */
type Screen =
  | 'topic' | 'style' | 'duration'
  /* ⭐O326：specs（确认文案）**前移到视觉/声音选择之前** —— 见 BASE_ORDER 注释 */
  | 'specs' | 'figure' | 'scene' | 'mood' | 'voice'
  /* ⭐O506：动效包装（选风格+微调，从分镜屏拆出——一屏一个问句）。 */
  | 'motion'
  /* ⭐O352：分镜确认（每段 1 张静帧 + 3 列分镜板，逐张确认才放行）。 */
  | 'storyboard'
  /* ⭐O506：5 秒试演（从分镜屏拆出——先看一版再量产）。 */
  | 'pilot'
  /* ⭐O326 新增：付费闸。所有选择汇总 + 唯一扣费入口，恒在末位。 */
  | 'ready'
  | 'planning' | 'generating' | 'failed' | 'result'

const LABELS: Partial<Record<Screen, string>> = {
  topic: '讲什么·写稿',
  specs: '确认文案',
  figure: '谁来讲',
  scene: '在哪讲',
  storyboard: '分镜确认',
  pilot: '5 秒试演',
  ready: '开拍确认',
  planning: '生成文案',
  generating: '生成中',
  failed: '失败',
  result: '结果',
}

/** 瞬时屏：引擎正在跑，不是可停留位置。 */
const TRANSIENT: Screen[] = ['planning', 'generating']
function hasVideoForPackaging(d: string | null): d is string { return typeof d === 'string' && d.trim() !== '' }
/** ⭐O333：从确认过的逐字口播稿确定性生成 SRT（零模型调用、不改字）。 */
function buildKouboSrt(copy: string, totalSec = 30): string {
  const fmt = (sec: number): string => {
    const safe = Math.max(0, sec)
    const mm = Math.floor(safe / 60)
    const ss = Math.floor(safe % 60)
    const ms = Math.round((safe % 1) * 1000)
    return `00:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')},${String(ms).padStart(3, '0')}`
  }
  const lines = copy.trim().split('\n').filter(l => l.trim() !== '')
  const weights = lines.map(l => Math.max(1, l.replace(/[\s\p{P}\p{S}]/gu, '').length))
  const sum = weights.reduce((a, b) => a + b, 0) || 1
  const total = Math.max(totalSec, lines.length * 1.0)
  let cursor = 0
  return lines.map((line, i) => {
    const dur = i === lines.length - 1 ? total - cursor : (total * (weights[i] ?? 1)) / sum
    const start = cursor
    cursor += dur
    return `${String(i + 1)}\n${fmt(start)} --> ${fmt(cursor)}\n${line.trim()}\n`
  }).join('\n')
}
function faceRefForPilot(u?: string): string { return u !== undefined && u !== '' ? `人脸参考传 image_urls=["${u}"]（只锁脸）。` : '' }

/**
 * 时长档位 + **对应的口播字数区间**。
 *
 * 字数必须按时长换算（章程 §3）：不换算就会「话没说完画面就结束」，
 * 或「说完了还剩 5 秒静音」。这个表是给模型看的硬约束。
 */
const DURATIONS = [
  /* ⛔ desc 不再带死字数：字数由 wordsForSeconds(秒, 语速) 唯一算出。
   * 之前 desc 里写死「70–100 字」+ 另有 words 字段，两处数值会在改语速后漂移
   * —— 同 `resolveDuration` 的单一权威口径冲突。（与门禁"钉死旧值"同类风险。） */
  { id: '15', name: '15 秒', desc: '单段说完' },
  { id: '30', name: '30 秒', desc: '建议 2 段' },
  { id: '60', name: '60 秒', desc: '建议 3~4 段' },
] as const

/* ⭐O323 N1（1208 用户令「在'60 秒'的右侧，增加一个用户可以自定义的按钮，
 * 大小要和它们一样，用户可以在里面自己填写多少秒」）：
 * 第 4 张卡与前三张**同尺寸同排**（同一个 grid 里，天然等宽等高），
 * 选中后在下面出现一个秒数输入框。
 *
 * ## ⛔ 自定义秒数不能脱离分段硬约束
 * 视频模型单次只出 5 / 10 / 15 秒（见计划文档 B.6），长片是**多段合成**。
 * 所以：输入范围 5–600 秒，并提示「按 5/10/15 秒分段合成」——
 * 用户填 47 秒我们不拒绝（合成时会凑到最近的合法总长），但要让用户知道为什么。
 * ⛔ 字数仍必须按时长换算（章程 §3），换算率沿用 15/30/60 三档实测值：
 *   70/15≈4.67 字/秒 · 100/15≈6.67 字/秒。 */
/* ⭐⭐O426（1214 用户提）：第五张卡「智能匹配时长」。
 * 用户把整条文案贴进来时，最合理的是按文案字数反推需要多少秒，
 * 而不是让用户猜 15/30/60/自定义。
 * 规则：净字数 ÷ **真实语速**（不是估计值）→ 向上取到 5 的倍数。
 * ⛔ 不在这里改文案；只把秒数算出来。 */

/**
 * ⭐⭐O431（1214 用户拍板）：模型真实出声语速（字/秒）。
 *
 * 为什么必须用真实值而不是 4.5：1214 实测 429 字实际说了约 88 秒（4.87 字/秒），
 * 而旧常量 4.5 算出 95.3 秒 → 向上取整 100 秒 → **每段多出 1–2 秒空档 → 模型编话填空**。
 * 这个值会在成片 ASR 听写后被自动校正（见 O433），⛔ 不要手改回 4.5。
 */
export const MODEL_SPEECH_RATE = 4.87
const SMART_DURATION_ID = 'smart'
const CUSTOM_DURATION_ID = 'custom'
const CUSTOM_SECONDS_MIN = 5
const CUSTOM_SECONDS_MAX = 600
const CUSTOM_SECONDS_DEFAULT = '45'
type DurationId = (typeof DURATIONS)[number]['id'] | typeof CUSTOM_DURATION_ID | typeof SMART_DURATION_ID

/** 口播净字数（去标点与空白，与 kouboPrompt 的口径一致）。 */
export function netCharCount(text: string): number {
  return [...text.replace(/[\s，。！？、；：,.!?;:"'“”‘’（）()【】\[\]—…·]/g, '')].length
}

/**
 * 智能匹配时长：按文案字数反推秒数。
 * @param text 用户提供的文案（可为空）
 * @param charsPerSec 语速基准，默认 **MODEL_SPEECH_RATE（4.87，实测值）**。
 *   ⛔ 不要传 4.5：那是"保守估计"，会让算出的总时长偏长、每段留空档、模型编话。
 * @param speed 用户选的语速倍率（1.5× 就该在同一段里多说 50% 的字 / 或用更短的段）
 * @returns 秒数（5 的倍数，5–600）；文案为空返回 null（调用方回退到手动档位）
 */
export function smartMatchSeconds(text: string, charsPerSec = MODEL_SPEECH_RATE, speed = 1): number | null {
  const chars = netCharCount(text)
  if (chars === 0) return null
  /* 语速快 → 每秒说的字多 → 同样字数需要的秒数更少。 */
  const effective = charsPerSec * (Number.isFinite(speed) && speed > 0 ? speed : 1)
  const raw = chars / effective
  /* 向上取到 5 的倍数：宁可多留一点气口，也不要「话没说完画面就结束」。
   * 上限 600 与自定义输入域一致。 */
  const rounded = Math.ceil(raw / 5) * 5
  return Math.min(CUSTOM_SECONDS_MAX, Math.max(5, rounded))
}

/** 秒数 → 口播字数区间（与前三档同一换算率，不是另起一套）。
 *  ⭐O324：乘上语速倍率——语速快 15% 就该在同一时长里多说 15% 的字，
 *  否则用户选了「快」却拿到同样字数的稿子，只能靠拖长尾音凑时间（听起来更假）。
 *  ⛔ 这是「选项之间必须联动」的实例：语速与时长共同决定字数，不能各算各的。 */
function wordsForSeconds(sec: number, speed: number): string {
  /* ⭐与编译器 SPEED_BAND(4.0–4.9) 对齐：避免旧表(70–100字)写出必被零浪费拒的稿子。
   * ⭐O534：窗口必须与编译器「V1 密度带 + O354 零浪费」联立后的真实合法区间一致
   * （5s=20–24、10s=45–49、15s=69–73 字，按语速线性缩放）；旧 4.0–4.8 会让
   * 10/15 秒段写出的稿子必被编译器拒绝（如 42 字报 10 秒：空档 1.4 秒）。 */
  const lo = Math.ceil(Math.max(sec * 4.0, (sec - 1) * 4.9) * speed)
  const hi = Math.floor(sec * 4.9 * speed)
  return `${String(lo)}–${String(hi)}`
}

/** 档位 → 展示名 / 字数区间（自定义档按用户填的秒数实时换算）。
 *  ⛔ 单一实现：派发①、派发②、时长屏、确认文案屏四处共用，不许各写一份。 */
function resolveDuration(
  id: DurationId,
  customText: string,
  speed: number = SPEED_DEFAULT,
  copyForSmart = '',
): { name: string; words: string } {
  if (id === SMART_DURATION_ID) {
    const sec = smartMatchSeconds(copyForSmart, MODEL_SPEECH_RATE, speed)
    return sec === null
      ? { name: '智能匹配时长', words: '先填文案，我按字数算' }
      : { name: `${String(sec)} 秒（按文案字数智能匹配）`, words: wordsForSeconds(sec, speed) }
  }
  if (id !== CUSTOM_DURATION_ID) {
    const d = DURATIONS.find(x => x.id === id)
    return { name: d?.name ?? `${id} 秒`, words: d === undefined ? '按时长换算' : wordsForSeconds(Number(d.id), speed) }
  }
  const sec = Number(customText.trim())
  if (!Number.isFinite(sec) || sec < CUSTOM_SECONDS_MIN || sec > CUSTOM_SECONDS_MAX) {
    return { name: '自定义时长', words: '按你填的秒数换算' }
  }
  return { name: `${String(sec)} 秒`, words: wordsForSeconds(sec, speed) }
}

/* ⭐O321 新增（第 ② 步）：五种写法。
 *
 * 逐字取自罗根智能体 S4「选个写法」界面（帧 t_0038_0438s 等，画面可见）：
 *   01 解题型「先提问题，再一步一步给解法」
 *   02 推荐型「清单式安利，看完就想买」
 *   03 揭秘型「讲内幕、道反差，勾起好奇」
 *   04 案例型「真人真事，加上完整过程」
 *   05 疑问型「连开设问，抛出共鸣」
 *
 * ## 每种的**结构骨架**与**适用行业**（ASR 归纳，写进任务文本、不给模型自由发挥）
 * 这是「编导逻辑」的显式化——罗根 ASR：「把大量优质的这个编导逻辑思维喂给了智能体」。
 * ⛔ 骨架必须逐条写进 prompt：只说「用推荐型写」模型会自由发挥，5 种写法就长一样。 */
const WRITE_STYLES = [
  {
    id: 'solve',
    no: '01',
    name: '解题型',
    desc: '先提问题，再一步一步给解法',
    skeleton: '痛点提问 → 逐步给解法（每一步一个动作）→ 结论',
    fit: '通用（尤其是有明确痛点的产品）',
  },
  {
    id: 'recommend',
    no: '02',
    name: '推荐型',
    desc: '清单式安利，看完就想买',
    skeleton: '清单 1/2/3（每项一句理由）→ 收尾给出推荐结论',
    fit: '餐饮、零售、快消',
  },
  {
    id: 'reveal',
    no: '03',
    name: '揭秘型',
    desc: '讲内幕、道反差，勾起好奇',
    skeleton: '先说一个反常事实 → 揭露内幕/行业真相 → 给出正确做法',
    fit: '二手房、装修、建材',
  },
  {
    id: 'case',
    no: '04',
    name: '案例型',
    desc: '真人真事，加上完整过程',
    skeleton: '具体人 + 具体事 → 过程（含一次挫折/转折）→ 结果',
    fit: '教培、舞蹈、咨询服务',
  },
  {
    id: 'question',
    no: '05',
    name: '疑问型',
    desc: '连开设问，抛出共鸣',
    skeleton: '连续设问（3 个以上）→ 引发共鸣 → 给出答案',
    fit: '通用（评论区互动最好）',
  },
] as const
type WriteStyleId = (typeof WRITE_STYLES)[number]['id']

/* ⭐O321 新增（第 ④ 步）：20 种视觉调性。
 *
 * ## ⛔⛔ 为什么可以有 20 种（不是 8 种）
 * 罗根的 33 种「剪辑手法」是**资产**（LUT + 动效 + 排版），每种要真做一份预设。
 * 我们的风格是**写进生成 prompt 的文本**——零资产成本。
 * 用户原话：「我们和他不一样，直接在提示词里写的话完全没问题……
 * 那这样的话，我们都可以有更多种，因为我们的这种选项只是提示词，而不用单独做模板。」
 *
 * ## 每种 = 画面 prompt 片段 + 一套字幕参数（联动）
 * `subtitle` 直接映射到 `heightlab_video_assemble` 的 `subtitle_style`：
 *   position  0=顶端 1=底端（0.33=中上 1/3；0.78=抖音安全区）
 *   fontScale 字号/画面宽度（默认 0.062）
 *   outline   描边宽度（相对字号倍率，0 = 无描边）
 * ⛔ `position` 严禁落到 0.78 以下又贴底（会被抖音 UI 挡住）——贴底一律用 0.78。
 * ⛔ 这是「一套定义同时管画面和字幕」的关键：用户选一次，画面和字幕同时变。 */
const MOODS = [
  { id: 'clean',      name: '清爽口播', desc: '柔光正面，浅景深',
    prompt: '柔光正面打亮，浅景深（背景轻微虚化），色彩低饱和干净',
    subtitle: { position: 0.33, fontScale: 0.058, color: '#3a3a3a', outline: 0 } },
  { id: 'pro',        name: '专业讲解', desc: '书房/办公室，侧窗自然光',
    prompt: '侧窗自然光形成柔和侧光，色调中性、干净通透',
    subtitle: { position: 0.78, fontScale: 0.056, color: '#3a3a3a', outline: 0 } },
  { id: 'life',       name: '生活感', desc: '自然散射光，温暖柔和',
    prompt: '自然散射光，光线柔和通透，色调温暖柔和',
    subtitle: { position: 0.78, fontScale: 0.062, color: '#ffffff', outline: 0.06 } },
  { id: 'store',      name: '门店实景', desc: '环境光，背景适度虚化',
    prompt: '环境光为主，背景适度虚化，真实自然氛围',
    subtitle: { position: 0.78, fontScale: 0.060, color: '#ffffff', outline: 0.08 } },
  { id: 'dark',       name: '暗场聚光', desc: '单点定向光，明暗对比',
    prompt: '单点定向光从侧上方打亮面部形成明暗对比，整体压暗，电影感',
    subtitle: { position: 0.33, fontScale: 0.058, color: '#ffffff', outline: 0 } },
  { id: 'night',      name: '城市夜色', desc: '冷蓝色调，柔和光斑',
    prompt: '冷蓝色调，柔和光斑虚化，人物与背景层次分明',
    subtitle: { position: 0.78, fontScale: 0.060, color: '#ffffff', outline: 0.08 } },
  { id: 'premium',    name: '高级质感', desc: '低饱和，柔和阴影，电影调色',
    prompt: '低饱和电影感调色，柔和阴影与渐变过渡，浅景深，画面简洁克制，质感细腻',
    subtitle: { position: 0.82, fontScale: 0.056, color: '#f5f1e8', outline: 0 } },
  { id: 'docu',       name: '纪实手拍', desc: '自然光，真实环境氛围',
    prompt: '自然光真实环境，不加修饰的真实氛围',
    subtitle: { position: 0.78, fontScale: 0.062, color: '#ffffff', outline: 0.08 } },
  { id: 'film',       name: '胶片复古', desc: '轻微颗粒，暖黄调，柔焦',
    prompt: '胶片质感：轻微颗粒、暖黄色调、柔焦边缘，怀旧氛围',
    subtitle: { position: 0.78, fontScale: 0.060, color: '#fdf6e3', outline: 0 } },
  { id: 'minimal',    name: '极简白墙', desc: '硬光落影，极简干净',
    prompt: '硬光形成清晰投影，极简干净，无多余元素',
    subtitle: { position: 0.33, fontScale: 0.058, color: '#1a1a1a', outline: 0 } },
  { id: 'warm',       name: '暖调居家', desc: '暖光照明，暖橙色调',
    prompt: '暖光照明，温馨舒适氛围，暖橙色调',
    subtitle: { position: 0.78, fontScale: 0.062, color: '#fff8f0', outline: 0.06 } },
  { id: 'tech',       name: '科技冷静', desc: '冷蓝调，硬朗单向光',
    prompt: '冷蓝色调，硬朗单向光，科技感与秩序感',
    subtitle: { position: 0.78, fontScale: 0.058, color: '#e8f4ff', outline: 0 } },
  { id: 'biz',        name: '高端商务', desc: '稳重侧光，低饱和暗调',
    prompt: '稳重侧光，低饱和暗调，画面克制有分量',
    subtitle: { position: 0.82, fontScale: 0.056, color: '#ffffff', outline: 0 } },
  { id: 'outdoor',    name: '户外自然', desc: '室外绿植阳光，逆光轮廓',
    prompt: '开阔自然光，逆光形成柔和轮廓光，空气感与通透度',
    subtitle: { position: 0.78, fontScale: 0.060, color: '#ffffff', outline: 0.08 } },
  { id: 'studio',     name: '棚拍专业', desc: '影棚纯背景，三点布光',
    prompt: '三点布光（主光/辅光/轮廓光），专业商业摄影质感',
    subtitle: { position: 0.33, fontScale: 0.058, color: '#2a2a2a', outline: 0 } },
  { id: 'energy',     name: '快节奏高能', desc: '高对比，色彩饱和',
    prompt: '高对比度，色彩饱和鲜明，画面有动感张力',
    subtitle: { position: 0.78, fontScale: 0.072, color: '#ffffff', outline: 0.12 } },
  { id: 'soft',       name: '温柔慢调', desc: '柔光，浅色系',
    prompt: '柔光填充（无明显硬影），浅色系，柔和安静',
    subtitle: { position: 0.82, fontScale: 0.058, color: '#8a9097', outline: 0 } },
  { id: 'live',       name: '直播间感', desc: '正面平光，均匀照明',
    prompt: '正面平光（均匀照明无阴影），真实直接感',
    subtitle: { position: 0.78, fontScale: 0.062, color: '#ffffff', outline: 0.08 } },
  { id: 'magazine',   name: '杂志感', desc: '侧光造型，时尚杂志感',
    prompt: '侧光造型勾勒轮廓，时尚杂志质感',
    subtitle: { position: 0.22, fontScale: 0.054, color: '#1a1a1a', outline: 0 } },
  { id: 'workshop',   name: '工作室', desc: '灰背板/道具墙，柔光箱',
    prompt: '柔光箱均匀照明，干净专业的工作室光线',
    subtitle: { position: 0.33, fontScale: 0.058, color: '#3a3a3a', outline: 0 } },
] as const
type MoodId = (typeof MOODS)[number]['id']

/* ⭐O321 新增（第 ⑤ 步）：11 种语气 —— **逐字照搬罗根界面**（帧 t_0049_0575s，画面可见）。
 *
 * ⛔⛔ 不许自己重新拟名：用户明确要求「按照你收到的压缩包里的步骤来做」。
 * 罗根原文 11 项是：自然 / 嫌弃 / 平静 / 生气 / 质问 / 高兴 / 伤心 / 害怕 / 激动 / 说教 / 轻声细语。
 * （我第一版擅自改成了"亲切/严肃/温柔…"，那是偏离对标的自造行为——已修正为本表。）
 *
 * ⛔⛔ 实现边界（必须知道）：**这些不是 TTS 参数**。
 * 上游 MiniMax 支持 voice_setting.emotion/speed，但我们的链路 4 层都没透传
 * （voiceStudio schema → createTTS → media-tasks → minimax_tts），
 * 且 services/cc-haha/src/ 是 AGENTS.md 明令禁改区。
 * ⇒ 按用户拍板「提示词里就可以做」：语气通过**文案本身**（语气词/标点/断句）
 *   与生成 prompt 的表演描述表达，不依赖 TTS 参数。
 * ⛔ 若未来要加真 TTS 参数：必须先确认 fork 侧能否透传，否则出现假选项
 *   = 违反「禁止静默降级」。 */
const TONES = [
  { id: 'natural',  name: '自然',     desc: '像平时聊天一样，松弛不端着',                  use: '通用' },
  { id: 'disgust',  name: '嫌弃',     desc: '带点吐槽感，适合指出常见误区',                use: '避坑、误区纠正' },
  { id: 'calm',     name: '平静',     desc: '平稳克制，语速均匀',                          use: '财经、健康、知识讲解' },
  { id: 'angry',    name: '生气',     desc: '语气加重，有态度',                            use: '观点评论、问题揭露' },
  { id: 'question', name: '质问',     desc: '连续追问，引人思考',                          use: '提问互动、观点探讨' },
  { id: 'happy',    name: '高兴',     desc: '轻快上扬，有感染力',                          use: '好物分享、好消息' },
  { id: 'sad',      name: '伤心',     desc: '低沉缓慢，带一点感慨',                        use: '故事、情感分享' },
  { id: 'fear',     name: '害怕',     desc: '谨慎提醒，引起注意',                          use: '风险提示、注意事项' },
  { id: 'excited',  name: '激动',     desc: '节奏明快，情绪饱满',                          use: '新品发布、活动预告' },
  { id: 'teach',    name: '专业',     desc: '清晰有条理，让人信服',                        use: '教程、培训、专业观点' },
  { id: 'whisper',  name: '轻声细语', desc: '声音轻一些，拉近距离',                        use: '睡前、生活记录、关怀' },
] as const
type ToneId = (typeof TONES)[number]['id']

/* ⭐⭐⭐O324（2026-12-08 用户令「语速可以用一个可以滑动的进度条，不一定非得用
 * 现在的选择块」）——3 档卡片 → **连续滑杆 0.5–2.0×**。
 *
 * ## 为什么这次滑杆是对的（推翻我自己在 O321 写的"3 档更好"）
 * O321 我写的理由是「连续滑杆会让模型难以稳定执行」。这个理由**站不住**：
 * 语速是**物理量**，不是语义分类——就像音量、时长一样，用户心里有目标值
 * （「我想快一点」），滑杆一步到位；卡片反而逼用户在三档里选一个近似值。
 * ⛔ 教训：判断"离散还是连续"要看**量纲**。可度量的连续量（秒数/倍速/比例）
 *   用滑杆；不可度量的语义分类（语气/风格/写法）用卡片。
 *
 * ## ⛔ 取值域 0.5–2.0× 与罗根一致（它的滑杆就是 0.5–2.0）
 * 每 0.05 一格（30 格），避免用户为了 0.01 反复拖。
 *
 * ## 这个倍速**真的会生效**（不是写进提示词就完事）
 * 三层落地，见 `heightlab_video_assemble` 的 `audio_speed`：
 *   ① 文案层：字数按时长 × 倍速换算 + prompt 表演描述（写稿阶段就定节奏）
 *   ② 合成层：`audio_speed` 传进 assemble，对 TTS 音轨做 ffmpeg `atempo`（真变速）
 *   ③ 交付前：assemble 自检里比对音轨与画面时长，差太多会如实报出来
 * ⛔ **不碰 fork 的 TTS 参数**：fork 侧 `DisallowUnknownFields` 严格校验，
 *   没部署就不许传（O310 同族教训：传了等于把整条 TTS 打挂）。 */
export const BGM_OPTIONS = [
  { id: 'none', name: '不加背景音乐', desc: '只保留人声' },
  { id: 'calm', name: '温和氛围', desc: '轻柔垫底，适合知识/观点' },
  { id: 'upbeat', name: '轻快氛围', desc: '节奏明快，适合种草/活力' },
  { id: 'focus', name: '专业沉稳', desc: '低饱和垫底，适合商业/数据' },
  { id: 'warm', name: '暖调氛围', desc: '温暖柔和，适合故事/生活' },
] as const

const SPEED_MIN = 0.5
const SPEED_MAX = 2.0
const SPEED_STEP = 0.05
const SPEED_DEFAULT = 1.0

/** 倍速 → 常用档位名（只用于文案展示，不参与逻辑）。 */
function speedLabel(v: number): string {
  if (Math.abs(v - 1) < 0.001) return '正常'
  if (v < 0.75) return '很慢'
  if (v < 0.95) return '稍慢'
  if (v < 1.15) return '稍快'
  if (v < 1.5) return '快'
  return '很快'
}

/** 倍速 → 一句话说明「这一档适合什么」。 */
function speedHint(v: number): string {
  if (v < 0.85) return '讲专业内容、需要听众跟上'
  if (v < 0.98) return '语速偏慢，强调清楚'
  if (v <= 1.02) return '默认，最自然'
  if (v < 1.25) return '年轻向、信息密度高'
  return '节奏很快，适合短平快'
}

/** 谁来出镜（决定是否需要形象资产 + 口型处理方式）。 */
const FIGURES = [
  { id: 'asset', name: '用我的形象', desc: '资产库里的真人形象，一致性最好' },
  { id: 'ai', name: 'AI 生成人物', desc: '不用出镜，AI 造一个真人感主角' },
  { id: 'none', name: '不要人物', desc: '纯产品画面 + 字幕配音（口型要求最低）' },
] as const
type FigureId = (typeof FIGURES)[number]['id']

/** 声音来源（一致性最关键的一环）。 */
const VOICES = [
  { id: 'asset', name: '用我的音色', desc: '资产库里的音色，最像本人' },
  { id: 'ai', name: 'AI 音色', desc: '自动挑一个自然的（可换）' },
  { id: 'none', name: '不要配音', desc: '只保留现场声/环境音，靠字幕' },
] as const
type VoiceId = (typeof VOICES)[number]['id']

/* ⭐O353（1211 用户令「人物资产可以做各种事情，只要把人设脸搞定就行」）：
 * face-only=只锁人脸（默认）：动作/服装/场景由用户定，不传人物视频；
 * motion=连动作一起参考（旧行为）：复刻原视频姿态与音色。 */
const CHARACTER_REF_OPTIONS = [
  { id: 'face-only', name: '只锁人脸', desc: '脸一致，动作 / 服装 / 场景由你定' },
  { id: 'motion', name: '连动作一起参考', desc: '复刻原视频姿态与口型节奏' },
] as const
type CharacterRefMode = (typeof CHARACTER_REF_OPTIONS)[number]['id']

/* ⭐O356：场景入画五问（Q1 画幅在时长屏；此处 Q2~Q5，出图前必填，代码拼进【入画设计】）。 */
const SHOT_SIZES = ['特写', '中近景', '半身', '全身'] as const
const CAMERA_HEIGHTS = ['与眼同高', '略俯', '略仰'] as const
interface EntryDesign {
  shotSize: (typeof SHOT_SIZES)[number]
  cameraHeight: (typeof CAMERA_HEIGHTS)[number]
  personHeightPct: number
  eyeLine: string
  headBackdrop: string
}
const DEFAULT_ENTRY_DESIGN: EntryDesign = {
  shotSize: '中近景', cameraHeight: '与眼同高', personHeightPct: 65,
  eyeLine: '上三分之一', headBackdrop: '深色哑光净墙，无装饰、无屏幕、无灯点',
}
/** 与 services/mcp-tools/src/tools/kouboScene.ts 同句式（基线探针逐字核对）。 */
function buildClothingCacheKey(characterRef: string, clothingId: string): string {
  return `${characterRef.trim()}:${clothingId.trim().toLowerCase().replace(/\s+/g, '-')}`
}
function buildEntryDesignText(r: AspectRatioId, d: EntryDesign, personInScene = false): string {
  /* ⭐O534：已选人物时的场景候选是「人物定妆场景图」，结尾不能再写「纯空场景、不得出现任何人物」，
   * 否则与提示词里的「以参考图中的人物为主角」自相矛盾，也会被工具层场景门禁拦死。 */
  const sceneConstraint = personInScene
    ? '⛔ 本图为人物定妆场景图：仅允许参考图中的这一位人物出镜，背景中不得出现任何其他人物、人脸或手部。'
    : '⛔ 本图为纯空场景基准图：画面中不得出现任何人物、人脸、手部或人影。'
  return `【入画设计】本图将用于 ${d.shotSize} 口播（画幅 ${r}），机位${d.cameraHeight}，人物占画面高度约 ${String(Math.round(d.personHeightPct))}%，`
    + `眼睛位于画面高度约 ${d.eyeLine.trim()} 处；人物位置（画面中下部）必须留出干净的空气，`
    + '头部正后方 1.5 米内不得有高亮点、屏幕、灯具或强边缘；'
    + `头部正后方区域：${d.headBackdrop.trim()}；`
    + '⛔ 不得在此位置放置椅子背、桌面杂物、前景遮挡物；' + sceneConstraint
}
function totalSecondsOf(id: DurationId, customText: string, copyForSmart = '', speed = 1): number {
  if (id === SMART_DURATION_ID) {
    return smartMatchSeconds(copyForSmart, MODEL_SPEECH_RATE, speed) ?? 15
  }
  if (id === CUSTOM_DURATION_ID) {
    const n = Number(customText.trim())
    return Number.isFinite(n) && n > 0 ? n : 15
  }
  return Number(id)
}
/** ⭐O333 修复：按确认稿内容提取标题与话题标签（⛔ 不再写死 #AI工具 等无关标签）。 */
function derivePublishMeta(copy: string): { title: string; tags: string } {
  const first = copy.trim().split('\n')[0]?.replace(/[。？！!?，,]/g, '').slice(0, 20) || '口播分享'
  const freq = new Map<string, number>()
  for (const seg of copy.split(/[^\u4e00-\u9fa5A-Za-z0-9]+/)) {
    for (let len = 2; len <= 4; len++) {
      for (let i = 0; i + len <= seg.length; i++) {
        const w = seg.slice(i, i + len)
        if (/^(我们|你们|他们|一个|什么|怎么|为什么|就是|可以|不是|这个|那个|因为|所以|如果|已经|还是|真的)$/.test(w)) continue
        freq.set(w, (freq.get(w) ?? 0) + 1)
      }
    }
  }
  const top = [...freq.entries()]
    .filter(([, n]) => n >= 2)
    .sort((a, b) => (b[0].length - a[0].length) || (b[1] - a[1]))
    .map(([w]) => w)
    .filter((w, idx, arr) => !arr.some((other, j) => j < idx && other.includes(w)))
    .slice(0, 5)
  const tags = ['#口播', '#干货分享', ...top.map(w => `#${w}`)].join(' ')
  return { title: first, tags }
}

interface MotionStyleMeta {
  id: string
  name: string
  desc: string
  sample: string
  captionMode: 'active-pop' | 'karaoke' | 'bold-bounce'
  thumb: string
  clip: string
  provenance: string[]
}

/** ⭐O381：从全稿提炼核心实词作为关键词卡（跳过开头 8 字，避免复述第一句字幕）。 */
function extractSalientKeyword(copy: string, explicit?: string): string {
  if (typeof explicit === 'string' && explicit.trim() !== '') return explicit.trim().slice(0, 6)
  const flat = copy.replace(/[，,。.!！?？；;：:\s]+/g, '')
  const tail = flat.slice(6)
  const freq = new Map<string, number>()
  for (let len = 2; len <= 5; len++) {
    for (let i = 0; i + len <= tail.length; i++) {
      const w = tail.slice(i, i + len)
      if (/^(我们|你们|他们|一个|什么|怎么|为什么|就是|可以|不是|这个|那个|因为|所以|如果|已经|还是|真的|我做了个)/.test(w)) continue
      if (/^[A-Za-z0-9]+$/.test(w) && w.length < 3) continue
      freq.set(w, (freq.get(w) ?? 0) + 1)
    }
  }
  const top = [...freq.entries()]
    .filter(([w, n]) => n >= 2 || w.length >= 4)
    .sort((a, b) => (b[1] - a[1]) || (b[0].length - a[0].length))
    .map(([w]) => w)
    .find((w, idx, arr) => !arr.some((other, j) => j < idx && other.includes(w)))
  return top ?? ''
}

/** ⭐O381：品牌角标按语义生成，⛔ 不再把「我是一名 vibe coder」截成「我是一名 vibe 」。 */
function deriveBrandBadge(topic: string, persona: string): string {
  const clean = topic.trim().split(/[，,。.!！?？\n]/)[0] ?? ''
  const stripped = clean.replace(/^(我是一名|我是|一个|一名|做了)/, '').trim()
  if (/vibe|ai|agent|编程|代码|技术/i.test(clean)) return 'AI 实战笔记'
  if (/教培|孩子|家长|教育|老师/.test(clean)) return '教育观察'
  if (persona.trim() !== '' && persona.trim().length <= 8) return persona.trim()
  if (stripped.length >= 2 && stripped.length <= 8) return stripped
  return '干货分享'
}

/** ⭐O368：把确认口播稿确定性编成 VisualScript v2（与 motionPackage zod schema 一一对应）。 */
function buildKouboMotionScript(opts: {
  copy: string
  durationSec: number
  styleId: string
  ratio: string
  brand?: string
  keyword?: string
  tune?: MotionTune
}): Record<string, unknown> {
  const total = Math.max(3, opts.durationSec)
  const lines = opts.copy.trim().split('\n').map(l => l.trim()).filter(l => l !== '')
  const weights = lines.map(l => Math.max(1, l.replace(/[\s\p{P}\p{S}]/gu, '').length))
  const sum = weights.reduce((a, b) => a + b, 0) || 1
  let cursor = 0
  /* ⭐O371：一行一个短句（≤12 有效字），说不完拆成先后多条单行字幕，绝不折成两行。 */
  const captions = lines.flatMap((line, i) => {
    const dur = i === lines.length - 1 ? total - cursor : (total * (weights[i] ?? 1)) / sum
    const start = Number(cursor.toFixed(2))
    cursor += dur
    const end = Number(Math.min(total, cursor).toFixed(2))
    const clean = line.replace(/[，,。.!！?？；;：:\s]+/g, '')
    if (clean === '') return []
    const phraseCount = Math.max(1, Math.ceil(clean.length / 12))
    const phraseSize = Math.ceil(clean.length / phraseCount)
    const phrases: string[] = []
    for (let p = 0; p < clean.length; p += phraseSize) phrases.push(clean.slice(p, p + phraseSize))
    return phrases.map((phrase, pi) => {
      const pStart = Number((start + ((end - start) * pi) / phrases.length).toFixed(2))
      const pEnd = pi === phrases.length - 1
        ? end
        : Number((start + ((end - start) * (pi + 1)) / phrases.length).toFixed(2))
      const chunkSize = Math.max(2, Math.ceil(phrase.length / 3))
      const chunks: string[] = []
      for (let p = 0; p < phrase.length; p += chunkSize) chunks.push(phrase.slice(p, p + chunkSize))
      const wDur = (pEnd - pStart) / Math.max(1, chunks.length)
      let longestIdx = 0
      chunks.forEach((c, idx) => { if (c.length > (chunks[longestIdx] ?? '').length) longestIdx = idx })
      const words = chunks.map((text, idx) => ({
        text,
        start: Number((pStart + idx * wDur).toFixed(2)),
        end: Number((pStart + (idx + 1) * wDur).toFixed(2)),
        highlight: idx === longestIdx && chunks.length > 1,
      }))
      return { start: pStart, end: pEnd, text: phrase, words }
    })
  })
  /* ⭐O381：关键词卡严禁照抄首句台词；优先用显式 keyword，否则从全稿提炼实词，5 秒短片只在后半段出现。 */
  const salient = extractSalientKeyword(opts.copy, opts.keyword)
  const cardStart = Number(Math.min(Math.max(0.4, total - 2.4), Math.max(0.2, total * 0.45)).toFixed(2))
  const events = salient !== '' && total >= 3
    ? [{
      type: 'keyword',
      start: cardStart,
      end: Number(Math.min(total - 0.05, cardStart + 2.3).toFixed(2)),
      keyword: salient,
      sentence: '',
      slot: 'top-left',
    }]
    : []
  const tune = opts.tune
  return {
    version: 2,
    duration: total,
    styleId: opts.styleId,
    aspect: opts.ratio === '16:9' || opts.ratio === '1:1' ? opts.ratio : '9:16',
    brand: opts.brand ?? '口播分享',
    captions,
    events,
    ...(tune !== undefined && tune.offsetY !== 0 ? { captionOffsetY: tune.offsetY } : {}),
    ...(tune !== undefined && tune.scale !== 1 ? { captionScale: tune.scale } : {}),
    ...(tune !== undefined && tune.accent !== '' ? { theme: { accent: tune.accent } } : {}),
    progressBar: { enabled: true, position: 'top' },
    brandBadge: { text: (opts.brand ?? '口播分享').slice(0, 10), position: 'top-left' },
    audio: { bgmTrack: 'none', loudnessTargetLufs: -14 },
  }
}

interface MotionTune {
  offsetY: number
  scale: number
  accent: string
}

const DEFAULT_MOTION_TUNE: MotionTune = { offsetY: 0, scale: 1, accent: '' }
const MOTION_ACCENTS = ['#FACC15', '#EA580C', '#3B82F6', '#D6BEFF', '#B91C1C', '#10B981']

/** ⭐O368b：横向滑动风格选择器（真实渲染 PNG + 悬浮播 5s MP4 + 左右箭头按钮，风格再多也不挤）。 */
function MotionStyleCarousel(props: {
  styles: MotionStyleMeta[]
  activeId: string
  hoverId: string | null
  busyId?: string | null
  onSelect: (st: MotionStyleMeta) => void
  onHover: (id: string | null) => void
}): JSX.Element {
  const trackRef = useRef<HTMLDivElement | null>(null)
  const scrollBy = (dx: number): void => {
    trackRef.current?.scrollBy({ left: dx, behavior: 'smooth' })
  }
  /* ⭐O507：箭头改规范 wizNavArrow 形态（灰底圆角 6 / 14px / #5b6167，弃自造深色大箭头）。
   * 宽度收窄为 26px 仅因轮播轨道需要纵向拉伸，颜色/圆角/字号全部对齐规范。 */
  const arrowBtn: React.CSSProperties = {
    flex: '0 0 auto', width: 26, alignSelf: 'stretch', border: 'none',
    borderRadius: 6, background: 'rgba(127,127,127,0.09)', color: '#5b6167', fontSize: 14, cursor: 'pointer',
  }
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'stretch', gap: 6 }}>
        <button type="button" aria-label="上一组风格" style={arrowBtn} onClick={() => scrollBy(-280)}>‹</button>
        <div ref={trackRef} data-motion-carousel="1"
          style={{ display: 'flex', gap: 8, overflowX: 'auto', scrollSnapType: 'x proximity', flex: 1, paddingBottom: 6 }}>
          {props.styles.map((st) => {
            const active = props.activeId === st.id
            const hovered = props.hoverId === st.id
            return (
              <button key={st.id} type="button"
                className={`${css.wizChoice} ${active ? css.wizChoiceOn : ''}`}
                onMouseEnter={() => props.onHover(st.id)}
                onMouseLeave={() => props.onHover(props.hoverId === st.id ? null : props.hoverId)}
                onClick={() => props.onSelect(st)}
                style={{ flex: '0 0 118px', scrollSnapAlign: 'start', padding: 5, textAlign: 'left' }}>
                <div style={{ position: 'relative', width: '100%', aspectRatio: '9/16', borderRadius: 7, overflow: 'hidden', background: '#0f172a' }}>
                  <img src={`/hl/motion-style-thumb?id=${encodeURIComponent(st.id)}`} alt={`${st.name}真实渲染缩略图`}
                    draggable={false}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', pointerEvents: 'none' }} />
                  {hovered ? (
                    <video src={`/hl/motion-style-clip?id=${encodeURIComponent(st.id)}`} autoPlay loop muted playsInline
                      data-motion-clip={st.id}
                      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', pointerEvents: 'none' }} />
                  ) : null}
                </div>
                <div className={css.wizChoiceTitle} style={{ marginTop: 4, fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {st.name}{active ? ' ✓' : ''}
                </div>
                <div className={css.wizChoiceDesc} style={{ fontSize: 11, lineHeight: 1.3, height: 29, overflow: 'hidden' }}>
                  {props.busyId === st.id ? '动效渲染中…' : st.desc}
                </div>
              </button>
            )
          })}
        </div>
        <button type="button" aria-label="下一组风格" style={arrowBtn} onClick={() => scrollBy(280)}>›</button>
      </div>
      <div className={css.wizSub} style={{ fontSize: 11, marginTop: 2 }}>
        共 {props.styles.length} 套真实动效风格 · 点 ‹ › 或左右滑动查看，悬浮卡片可播样片
      </div>
    </div>
  )
}

/** ⭐O368b：字幕位置 / 字号 / 主色微调（真实写入 VisualScript v2 的 captionOffsetY / captionScale / theme.accent）。 */
function MotionTuneBar(props: { tune: MotionTune; disabled?: boolean; onChange: (t: MotionTune) => void }): JSX.Element {
  const t = props.tune
  /* ⭐O507 二轮（1216 用户实测「挤到一块儿/白圆点压字」）：wizSeg 是「整行等宽分段」设计
   * （flex:1 + 无水平内边距，见 PosterWizard「每个尺寸几张」同款），行内塞标签会塌缩成
   * 文字挤连 + 选中白底缩成圆点。改规范形态：wizFieldBlock（标签在上）+ 整行 wizSegCtrl 分段。
   * 主色 = 胶囊「默认」chip + 圆形色样（色值本身就是要展示的内容），选中态走 wizSegOn。 */
  const segBlock = (
    label: string,
    options: Array<{ l: string; v: number | string }>,
    current: number | string,
    onPick: (v: number | string) => void,
  ): JSX.Element => (
    <div className={css.wizFieldBlock}>
      <div className={css.wizFieldLabel}>{label}</div>
      <div className={css.wizSegCtrl}>
        {options.map(o => (
          <button key={String(o.l)} type="button"
            className={`${css.wizSeg} ${current === o.v ? css.wizSegOn : ''}`}
            disabled={props.disabled}
            style={props.disabled ? { opacity: 0.6, cursor: 'default' } : undefined}
            onClick={() => onPick(o.v)}>{o.l}</button>
        ))}
      </div>
    </div>
  )
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10, opacity: props.disabled ? 0.6 : 1 }}>
      {segBlock('位置', [{ l: '偏上', v: -0.08 }, { l: '标准', v: 0 }, { l: '偏下', v: 0.06 }], t.offsetY, v => props.onChange({ ...t, offsetY: v as number }))}
      {segBlock('字号', [{ l: '紧凑', v: 0.88 }, { l: '标准', v: 1 }, { l: '加大', v: 1.18 }], t.scale, v => props.onChange({ ...t, scale: v as number }))}
      <div className={css.wizFieldBlock}>
        <div className={css.wizFieldLabel}>主色</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <button type="button" disabled={props.disabled}
            className={`${css.wizSeg} ${t.accent === '' ? css.wizSegOn : ''}`}
            style={{ flex: '0 0 auto', padding: '8px 24px', background: t.accent === '' ? undefined : 'rgba(127,127,127,0.10)' }}
            onClick={() => props.onChange({ ...t, accent: '' })}>默认</button>
          {MOTION_ACCENTS.map(c => (
            <button key={c} type="button" title={c} aria-label={`主色 ${c}`} disabled={props.disabled}
              onClick={() => props.onChange({ ...t, accent: c })}
              style={{ width: 20, height: 20, borderRadius: '50%', background: c, cursor: 'pointer',
                border: t.accent === c ? '2px solid #fff' : '1px solid rgba(148,163,184,0.5)',
                boxShadow: t.accent === c ? '0 0 0 2px #3b82f6' : 'none' }} />
          ))}
        </div>
      </div>
    </div>
  )
}

/** ⭐O368b：分镜放大灯箱（createPortal 到 body，支持滚轮缩放、按钮缩放、拖动平移、Esc/点背景关闭）。 */
function ImageLightbox(props: { src: string; alt: string; onClose: () => void }): JSX.Element {
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const dragRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') props.onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [props])
  const btnStyle: React.CSSProperties = {
    padding: '5px 12px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.3)',
    background: 'rgba(15,23,42,0.8)', color: '#fff', fontSize: 13, cursor: 'pointer',
  }
  return createPortal(
    <div data-image-lightbox="1" role="dialog" aria-label={props.alt}
      onClick={props.onClose}
      style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(2,6,23,0.88)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }} onClick={e => e.stopPropagation()}>
        <button type="button" style={btnStyle} onClick={() => setZoom(z => Math.min(4, Number((z + 0.25).toFixed(2))))}>放大 ＋</button>
        <button type="button" style={btnStyle} onClick={() => setZoom(z => Math.max(0.5, Number((z - 0.25).toFixed(2))))}>缩小 －</button>
        <button type="button" style={btnStyle} onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }) }}>重置 ({Math.round(zoom * 100)}%)</button>
        <button type="button" style={btnStyle} onClick={props.onClose}>关闭 ✕</button>
      </div>
      <div style={{ flex: 1, width: '100%', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: zoom > 1 ? 'grab' : 'zoom-in' }}
        onClick={e => e.stopPropagation()}
        onWheel={e => setZoom(z => Math.min(4, Math.max(0.5, Number((z - Math.sign(e.deltaY) * 0.12).toFixed(2)))))}
        onMouseDown={(e) => { dragRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y } }}
        onMouseMove={(e) => {
          const d = dragRef.current
          if (d !== null) setPan({ x: d.px + (e.clientX - d.x), y: d.py + (e.clientY - d.y) })
        }}
        onMouseUp={() => { dragRef.current = null }}
        onMouseLeave={() => { dragRef.current = null }}>
        <img src={props.src} alt={props.alt} draggable={false}
          style={{ maxWidth: '92vw', maxHeight: '78vh', objectFit: 'contain', borderRadius: 10, userSelect: 'none',
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transition: dragRef.current ? 'none' : 'transform 0.12s ease-out' }} />
      </div>
      <div style={{ color: 'rgba(255,255,255,0.7)', fontSize: 12, marginTop: 8 }}>滚轮缩放 · 放大后拖动平移 · Esc 关闭</div>
    </div>,
    document.body,
  )
}

interface ImageSetItem {
  kind: 'scene' | 'storyboard' | 'broll'
  segment?: number
  label: string
  image: string
}

/* ⭐O321 新增（第 ③ 步）：预置背景（8 张，按行业分类）。
 * 罗根有「背景模板 1–8」；我们同样 8 个，但**按行业命名**（用户选的时候不用猜是哪张）。
 * ⛔ 当前是**文字描述**驱动（AI 生成），不是预置图片素材——
 *   这样零素材成本，且背景会随人物真实融合（罗根 ASR：「让你整个人物都身处在这个场景当中」）。
 * 后续若要升级为「预置图片 + 可预览」，只需给每项加 `img` 字段，UI 已按卡片渲染。 */
const BG_PRESETS = [
  { id: 'studio-live',  name: '简约直播间',   prompt: '简约直播间背景，浅灰墙面，柔和环形灯，无杂物' },
  { id: 'living',       name: '高端会客厅',   prompt: '高端会客厅，暖色木质与布艺沙发，落地窗自然光' },
  { id: 'factory',      name: '工厂车间',     prompt: '工厂车间背景，整齐的生产线与物料架，工业照明' },
  { id: 'store',        name: '门店/展厅',    prompt: '门店展厅背景，产品陈列架整齐，暖色射灯' },
  { id: 'office',       name: '办公空间',     prompt: '现代办公空间，浅色桌面与绿植，窗外城市景观' },
  { id: 'outdoor',      name: '户外街景',     prompt: '户外街景或园区，自然光线，绿植与建筑虚化' },
  { id: 'pure',         name: '纯色背景',     prompt: '纯色背景（浅灰或米白），无任何元素，柔光均匀' },
  { id: 'home',         name: '居家环境',     prompt: '居家客厅或餐厅，生活化陈设，暖光台灯' },
] as const
type BgPresetId = (typeof BG_PRESETS)[number]['id']

/* ⭐O321 新增（第 ③ 步）：服装（用户拍板「AI 生成就行」）。
 * ⛔ 罗根有「服装库 / 上传服装 / 自定义」三个 Tab；
 *   用户拍板砍成**纯 AI 生成**（一个文字输入 + 预置胶囊）——
 *   更省事且效果足够（我们不追求换装精度，只求场景协调）。 */
const CLOTHING_PRESETS = [
  { id: 'work',    name: '工厂工装' },
  { id: 'suit',    name: '商务西装' },
  { id: 'casual',  name: '休闲针织' },
  { id: 'nurse',   name: '医护制服' },
  { id: 'chef',    name: '厨师服' },
  { id: 'sport',   name: '运动装' },
] as const

/* ⭐⭐⭐O328（2026-12-08 用户点破）：封面风格库——**风格只是 prompt，做多少种都行**。
 *
 * ## 用户原话
 * 「它那个 13 种风格库，我们其实可以直接调用我们的图像模型，给它提示图像生成嘛，
 *  我们做多少种不行啊？因为它那个好像是不烧算力的，而我们这个是可以烧算力。」
 *
 * ## 与罗根的本质差异（和调性 20 种同一个逻辑）
 * 罗根 13 种是**预做素材**（选一个套上去，不烧算力，所以停在 13）；
 * 我们是 **gpt-image-2 真生图**（每种风格 = 一条 prompt 定义，零资产成本），
 * ⇒ 数量没有上限，后续加风格 = 往这个数组加一条。
 *
 * ## ⛔ 成本纪律（不能不给用户看就一把烧 13 张）
 * 每种风格 × 每张候选都是**真实生图扣费**。所以交互是：
 *   用户先选 **1 个风格** → 生成该风格的 **3 张候选**（版式有差异）→
 *   不满意再换风格重出。绝不做「一键出 6 风格 × 3 张 = 18 张」。
 *
 * ## 与 coverGeneration 工具的关系
 * 口播封面的派发是**任务文本**（模型读章程后自行调工具/画图），
 * 风格在这里写成**画面描述片段**拼进任务文本——与调性 `MOODS.prompt` 同构。 */
const COVER_STYLES = [
  { id: 'clean-pop', name: '热门干净', desc: '抖音最常见：浅底净色，人物居中，标题压条',
    prompt: '浅色净背景或柔和单色渐变（米白/浅灰/淡奶油），人物抠像居中略偏下，标题用超粗黑体分上下两条压边（上小下大），整体干净利落，无杂物' },
  { id: 'bold-impact', name: '大字冲击', desc: '高对比大字占画面三分之一，撞色色块',
    prompt: '高对比撞色设计：标题超大黑体占画面约三分之一（可竖排），底衬实色色块（亮黄/正红/宝蓝任选一），人物抠像偏侧与文字错位叠压，视觉冲击强' },
  { id: 'magazine', name: '杂志排版', desc: '杂志封面感：衬线细字+网格线+小编号',
    prompt: '杂志封面排版：细衬线中文标题+英文小注，浅色底带细网格线与小编号点缀，人物抠像偏右占约二分之一，整体高级安静，留白充分' },
  { id: 'warm-life', name: '暖调生活', desc: '暖色调生活感，亲和不做作',
    prompt: '暖色调（奶油黄/浅橘/暖木色），背景带轻度生活氛围（虚化的居家/门店元素），人物抠像自然融入，标题手写感或圆体，亲和不做作' },
  { id: 'dark-pro', name: '暗色高级', desc: '深色背景打光，人物突出，标题醒目',
    prompt: '深色高级背景（炭黑/深蓝渐变），人物抠像带轮廓光突出，标题亮白或浅金色粗体，局部细线装饰，质感专业不花哨' },
  { id: 'minimal', name: '极简留白', desc: '大留白细字，一个焦点',
    prompt: '极简设计：大面积留白（纯色或极淡渐变），人物抠像为唯一焦点偏下方，标题细黑体置顶居中或左对齐，无任何装饰元素' },
] as const
type CoverStyleId = (typeof COVER_STYLES)[number]['id']

/* ⭐⭐O321 第 ⑥ 步：合规审查规则表。
 *
 * ## 覆盖范围（对齐罗根 S5「AI 法务审查」的点名行业）
 * 罗根 ASR 点名的五类：财税 / 律师 / 国学 / 大健康 + 通用虚假宣传。
 * 我们按「平台规则」分四类，每类给替换建议。
 *
 * ## ⛔ 这里必须诚实：这是**规则表**，不是法律意见
 * · 只覆盖「明确违规的高频词」，覆盖不到语义级问题（如暗示疗效的长句）
 * · 命中不等于一定违规（如「首发」在某些语境合法）→ 所以设计成**逐条确认**，不是自动改
 * · 界面上不许出现「保证合规」「法律审核通过」这类承诺性文案 */
interface ComplianceHit {
  original: string
  kind: string
  suggestion: string
}

const COMPLIANCE_RULES: { pattern: RegExp; kind: string; fix: (m: string) => string }[] = [
  /* ① 绝对化用语（《广告法》第九条明确禁止） */
  { pattern: /(国家级|世界级|最高级|最佳|最好|最强|第一品牌|销量第一|独一无二|史无前例)/g,
    kind: '绝对化用语（广告法禁用）',
    fix: () => '较优 / 领先 / 广受好评' },
  /* ② 虚假承诺 */
  { pattern: /(100%|百分百|保证见效|保证成功|永久有效|永不|绝对安全|零风险|稳赚|保本|无风险)/g,
    kind: '虚假承诺（不可验证）',
    fix: () => '按实际数据描述（如「实测 30 天」）' },
  /* ③ 医疗/健康宣称（无资质不得宣称疗效） */
  { pattern: /(治疗|根治|治愈|疗效|药到病除|包治|抗癌|消炎|降血压|降血糖)/g,
    kind: '医疗健康宣称（需资质）',
    fix: () => '改为体感描述（如「用着舒服」）' },
  /* ④ 金融收益承诺 */
  { pattern: /(保本保息|稳定收益|稳赚不赔|年化收益[0-9]|翻倍|暴富|躺赚)/g,
    kind: '金融收益承诺（需持牌）',
    fix: () => '删除收益承诺，只描述服务内容' },
  /* ⑤ 平台限流词（抖音社区规范高频） */
  { pattern: /(最便宜|全网最低|跳楼价|清仓甩卖|私聊|加微信|微信号|二维码|扫码加)/g,
    kind: '平台限流词（站外引流/低价诱导）',
    fix: () => '删除或改为「评论区见」' },
]


/* ⭐O321：1 → 2 —— 新增 writeStyle/persona/mood/tone/speed/bgMode 等字段。
 * v 不匹配时走既有的「workflow 二级兜底」分支（不是崩溃），所以升版安全。 */
/* ⭐O323：v2 → v3 —— duration 取值域扩到含 'custom'，并新增 customSeconds。
 * ⭐O326：v3 → v4 —— 步序重构（specs 前移 + 新增 ready 付费闸）。
 * ⛔ 为什么必须再升版：旧快照的 `screen` 语义已变（旧代码 specs 在第 8 步、
 *    新代码在第 4 步）。旧屏号硬套新顺序会让用户以为自己"跳过了一半步骤"。
 *    升版 → 旧快照走「workflow 二级兜底」分支，按实际进度落到 specs/result。 */
/* ⭐⭐O346（2026-12-11 用户）：「我发现我们整个流程中，不具备选择横屏或竖屏的能力」。
 * 口播时长屏并入画幅三档（同属「成片形态」一个决策，不新增步数）。
 * 与 heightlab_video_generate 的 ratio 枚举对齐。 */
type AspectRatioId = '9:16' | '16:9' | '1:1' | '3:4' | '4:3' | '21:9'
const RATIOS: ReadonlyArray<{ id: AspectRatioId; name: string; desc: string }> = [
  { id: '9:16', name: '竖屏 9:16', desc: '抖音 / 视频号 / 小红书' },
  { id: '16:9', name: '横屏 16:9', desc: 'B站 / 西瓜 / 电脑端' },
  { id: '1:1',  name: '方形 1:1',  desc: '朋友圈 / 通用信息流' },
]

const SNAP_VERSION = 4

/* ── ⭐⭐O227（2026-12-03 用户实测）「用我的形象 / 用我的音色」原来是**悬空档位** ──
 *
 * 现象：口播向导的 `FIGURES` / `VOICES` 里有 `id: 'asset'`（用我的形象/音色），
 * 但全文件 `hl/characters`、`hl/voices` 引用都是 **0 次** —— 用户选了这一档，
 * 任务文本里只有一句「优先使用资产库里的那个形象作为参考」（见下方 figure==='asset'
 * 分支），**没有任何具体资产信息**，模型只能猜或走默认音色。
 *
 * 修法：选中 asset 档时**必须再选到具体那一个**（下拉），并把它的引用/URL
 * 写进任务文本 —— 与爆款复刻的做法保持一致（ReplicationWizard 就是这么做的）。
 *
 * 数据源与合法性：
 *  · 人物 `/hl/characters`（`character_meta`）→ 自带 video_url/audio_url/frame_urls
 *    （都是公网 URL，H3 能直接吃）
 *  · 声音 `/hl/voices`（`voice_meta`）→ id 必须是 `hlvoice-` 前缀
 *    （云端 VOICE_REF_PATTERN），并且只收 status=ready
 */
interface CharacterPick {
  ref: string
  name: string
  videoUrl: string
  audioUrl: string
  frameUrls: string[]
  /** ⭐O426：人物三视图（O360 生成入库）。有它就必须用它当参考——
   *  原视频抽帧里带着用户原来的房间，会把旧背景画回新视频。 */
  turnaroundUrl: string
}

interface VoicePick {
  ref: string
  name: string
  audioUrl?: string
}

/** ⭐O380：「保存我的口播模板」条目（只含白名单参数，不含旧文案/分镜/产物路径）。 */
interface KouboPresetItem {
  id: string
  name: string
  isDefault: boolean
  updatedAt: number
  values: Record<string, unknown>
}

const PRESET_VALUE_KEYS = [
  'subStyleId', 'motionTune', 'brollEnabled', 'ratio', 'duration', 'customSeconds',
  'writeStyle', 'persona', 'copyMode', 'tone', 'speed', 'figure', 'characterAssetRef',
  'characterRefMode', 'characterAction', 'presentationStyle', 'voice', 'voiceAssetRef', 'mood',
  'bgMode', 'bgPreset', 'bgCustom', 'clothingMode', 'clothing', 'coverStyle',
  'bgmTrack', 'bgmUploadPath', 'bgmUploadName', 'copyFromUser',
] as const

/* ⭐O327：按热点的两类候选（真实数据形状）。
 * ⛔ 抽成具名类型而不是内联——内联那版单行 159/203 字符，触发 max-len 门禁。 */
interface HotTopic {
  rank: number | null
  word: string
  hotValue: number | null
  contentCount: number | null
  webUrl: string
}

interface HotVideo {
  id: string
  title: string
  plays: number | null
  diggs: number | null
  comments: number | null
  collects: number | null
  asr: string
  score: number
}

interface KouboSnapshot {
  v: number
  screen: Screen
  topic: string
  figure: FigureId
  voice: VoiceId
  /** ⭐O227：用户在「用我的形象」下选中的具体人物资产（null=还没选）。 */
  characterAsset?: CharacterPick | null
  /** ⭐O353：人脸身份使用模式（缺省 'face-only'）。 */
  characterRefMode?: CharacterRefMode
  /** ⭐O353：face-only 下用户指定的人物动作/造型（如「换西装在会议室讲解」）。 */
  characterAction?: string
  /** ⭐O529：讲述方式（可选，旧快照缺省 'auto'）。 */
  presentationStyle?: KouboPresentationChoice
  /** ⭐O227：用户在「用我的音色」下选中的具体声音资产（null=还没选）。 */
  voiceAsset?: VoicePick | null
  duration: DurationId
  /** ⭐O323 N1：duration==='custom' 时用户填的秒数（字符串，保留输入中间态）。 */
  customSeconds?: string
  /** ⭐O346：画幅（可选，旧快照缺省回落 '9:16'，不升 SNAP_VERSION 保草稿）。 */
  ratio?: AspectRatioId
  /** ⭐O534：清晰度（旧快照缺省回落 768P）。 */
  resolution?: '480P' | '768P' | '1080P' | '2K'
  /** ⭐O570：配音语言（缺省 zh）。 */
  voiceLanguage?: string
  /* ⭐O321 新增字段（第 ②/④/⑤/③ 步）——全部可选，保证旧快照能平滑恢复
   * （缺字段时各自回落到默认值，见挂载恢复分支）。 */
  writeStyle?: WriteStyleId
  persona?: string
  /** 从爆款挑来时的原标题（用于第 ② 步显示「基于《…》仿写」）。 */
  sourceTitle?: string
  /** 取值为 'remix'（仿写）/ 'original'（原创）；仅在 sourceTitle 非空时有意义。 */
  copyMode?: 'remix' | 'original'
  mood?: MoodId
  tone?: ToneId
  /** ⭐O362：BGM 选择（none / calm / upbeat / focus / warm / upload）。 */
  bgmTrack?: string
  bgmUploadPath?: string
  bgmUploadName?: string
  /** ⭐O324：连续倍速 0.5–2.0（旧快照的 'slow'/'normal'/'fast' 由 v4 迁移）。 */
  speed?: number
  bgMode?: 'preset' | 'upload' | 'custom' | 'reference'
  bgUploadedPath?: string
  bgUploadName?: string
  /** ⭐O357：参考截图（原图还原 + 2 张同构变体）。 */
  bgRefPath?: string
  bgRefName?: string
  /** ⭐O356：入画五问参数。 */
  entryDesign?: EntryDesign
  /** ⭐O352：用户确认的场景图路径（未确认前禁止进入下一步）。 */
  sceneImagePath?: string
  /** ⭐O352/O355：分镜静帧与分镜板 + 逐段确认态。 */
  storyboardImages?: Array<{ segment: number; image: string }>
  storyboardSheet?: string
  storyboardConfirmed?: number[]
  /** ⭐O368：选中的动效包装风格 ID（默认 word-pop-knowledge）。 */
  subStyleId?: string
  /** ⭐O368b：5 秒试演无字幕干净母版与位置/字号/主色微调参数。 */
  pilotCleanPath?: string
  motionTune?: MotionTune
  /** ⭐O372：已锁定的换装三视图 URL（锁脸+锁服，刷新后仍需传给分镜与量产）。 */
  outfitTaUrl?: string
  /** ⭐O375：已确认的 B-roll 联动配图与开关。 */
  brollAssets?: Array<{ label: string; image: string }>
  brollEnabled?: boolean
  clothingMode?: 'preset' | 'upload' | 'custom'
  clothingUploadedPath?: string
  clothingUploadName?: string
  bgPreset?: BgPresetId
  bgCustom?: string
  clothing?: string
  /** AI 产出的口播稿（用户可编辑）。 */
  copyDraft: string
  /** ⭐O426：勾了「不需要 AI 写文案」→ 稿子必须原样等于用户填的内容。 */
  copyFromUser?: boolean
  deliverable: string | null
  failureNote: string
  visited: Screen[]
  /** ⭐O328：用户选中的封面风格（可选——旧快照无此字段时回落默认档）。 */
  coverStyle?: CoverStyleId
}

/* ════════ 二、组件 ════════ */

export function KouboWizard(props: TemplateWizardProps): ReactNode {
  const { sessionId, onExit, onClose, freshEntry } = props
  const finish = onClose ?? onExit

  const [screen, setScreen] = useState<Screen>('topic')
  const [progressScreen, setProgressScreen] = useState<Screen>('topic')
  const [topic, setTopic] = useState('')
  /* ⭐O323 N2（1208 用户令「默认是用我的资产和人物，而不是默认用 AI」）：
   * 默认档 = **用我的形象**。口播最容易翻车的是人物一致性，
   * 资产里的真人形象最稳，所以默认就往最稳的那一档走。
   * ⛔ 代价：默认档下没选具体人物时「下一步」是禁用的（见 figure 屏）——
   *   这是对的：选了 asset 却没选哪个资产 = 选了等于没选（O227 口径）。 */
  const [figure, setFigure] = useState<FigureId>('asset')
  const [voice, setVoice] = useState<VoiceId>('ai')
  /* ⭐O570（1219 用户令）：配音语言（默认中文，折叠在声音区）。 */
  const [voiceLanguage, setVoiceLanguage] = useState('zh')
  /* ⭐O534：选了带原声人物后默认人物原声；点「换一个声音」展开其他音色（允许不用人物音色）。 */
  const [voiceOverrideOpen, setVoiceOverrideOpen] = useState(false)
  /* O227：asset 档下的具体资产选择（选不到具体那一个 = 选了等于没选）。 */
  const [characterAsset, setCharacterAsset] = useState<CharacterPick | null>(null)
  const [characterRefMode, setCharacterRefMode] = useState<CharacterRefMode>('face-only')
  const [characterAction, setCharacterAction] = useState('')
  /* ⭐O529：讲述方式（auto/坐姿/站姿/边走边说/手持自拍），与场景、调性正交 */
  const [presentationStyle, setPresentationStyle] = useState<KouboPresentationChoice>('auto')
  const [voiceAsset, setVoiceAsset] = useState<VoicePick | null>(null)
  const [characterList, setCharacterList] = useState<CharacterPick[]>([])
  /* ⭐O497：人物资产变更版本号（形象定制里新建人物后立即刷新，不再缓存旧清单） */
  const [charactersVersion, setCharactersVersion] = useState(0)
  const [voiceList, setVoiceList] = useState<VoicePick[]>([])
  /* ⭐O573（1219 用户令）：「现在录制」——点开后下方展开录音面板，录完直接生成音色并使用。 */
  const [voiceRecordOpen, setVoiceRecordOpen] = useState(false)
  /* ⭐O729：克隆声音远程开关（/hl/voice-clone/status，默认关；与复刻向导共用同一云端开关）。 */
  const [voiceCloneEnabled, setVoiceCloneEnabled] = useState(false)
  /* ⭐O323：区分「正在读资产」与「真的一个都没有」——
   * 不加这两个标记的话，进屏瞬间会闪一句「还没有可用的人物资产」，
   * 用户以为资产丢了（实际是请求还没回来）。 */
  const [characterLoaded, setCharacterLoaded] = useState(false)
  const [voiceLoaded, setVoiceLoaded] = useState(false)
  const [duration, setDuration] = useState<DurationId>('15')
  /* ⭐O323 N1：自定义秒数的输入值（字符串，用户可能正在敲中间态）。 */
  const [customSeconds, setCustomSeconds] = useState(CUSTOM_SECONDS_DEFAULT)
  const [ratio, setRatio] = useState<AspectRatioId>('9:16')
  /* ⭐O573（1219 用户令）：更多比例（模型支持固定 6 档，另外 3 档折叠展示）。 */
  const [moreRatioOpen, setMoreRatioOpen] = useState(false)
  /* ⭐O87（1216 0.6.0）：清晰度选择——默认 768P，用户主动选 2K 才按 2K 计费
   * （会员档位单价生效后 2K 与 768P 价格不同 ×1.667）。 */
  const [resolution, setResolution] = useState<'480P' | '768P' | '1080P' | '2K'>('768P')
  /* ⭐O566（1219 用户令）：768P 成片一键提升到 2K 超清 */
  const [upgrade2kBusy, setUpgrade2kBusy] = useState(false)
  const [upgrade2kNote, setUpgrade2kNote] = useState('')
  const upgrade2kBusyRef = useRef(false)
  const upgrade2kPrevRef = useRef<string | null>(null)
  /* ⭐O566 修订：升级画质面板默认折叠，点「升级画质」展开四档状态 */
  const [upgradeOpen, setUpgradeOpen] = useState(false)
  /* ⭐O569：结果页「人工精修」导入剪辑台状态。 */
  const [refineBusy, setRefineBusy] = useState(false)
  const [refineNote, setRefineNote] = useState('')
  const [upgradedTier, setUpgradedTier] = useState<'480P' | '768P' | '1080P' | '2K' | null>(null)
  /* ⭐O321 新增状态（第 ②/④/⑤/③ 步）。默认值即「最稳的那一档」：
   * 写法定「推荐型」之外更中性的是「解题型」→ 但罗根演示选的是推荐型；
   * 我们取「解题型」作默认（通用性最强，且不暗示"卖东西"）。
   * 调性默认「清爽口播」（最安全、最不会翻车）。
   * 语气默认「自然」（罗根也推荐"不确定就选自然"）。语速默认正常 1.0×。 */
  const [writeStyle, setWriteStyle] = useState<WriteStyleId>('solve')
  const [persona, setPersona] = useState('')
  const [sourceTitle, setSourceTitle] = useState('')
  const [copyMode, setCopyMode] = useState<'remix' | 'original'>('original')
  /* ⭐⭐O426（1214 用户提）：有时候我不需要 AI 写文案——我提供完整文案，就要它原样用。
   * 勾上后：任务文本要求「原样回传，一个字都不改」，并且代码门禁校验回传稿与原文一致。 */
  const [copyFromUser, setCopyFromUser] = useState(false)
  const [mood, setMood] = useState<MoodId>('clean')
  const [tone, setTone] = useState<ToneId>('natural')
  const [speed, setSpeed] = useState<number>(SPEED_DEFAULT)
  const [bgMode, setBgMode] = useState<'preset' | 'upload' | 'custom' | 'reference'>('preset')
  const [bgPreset, setBgPreset] = useState<BgPresetId>('studio-live')
  const [bgCustom, setBgCustom] = useState('')
  /* ⭐O321：上传通道（用户要求场景/服装必须能上传自己的照片）。 */
  const [bgUploadedPath, setBgUploadedPath] = useState('')
  const [bgUploadName, setBgUploadName] = useState('')
  const [bgUploading, setBgUploading] = useState(false)
  const [clothing, setClothing] = useState('')
  const [clothingMode, setClothingMode] = useState<'preset' | 'upload' | 'custom'>('preset')
  const [clothingUploadedPath, setClothingUploadedPath] = useState('')
  const [clothingUploadName, setClothingUploadName] = useState('')
  const [clothingUploading, setClothingUploading] = useState(false)
  const [bgRefPath, setBgRefPath] = useState('')
  const [bgRefName, setBgRefName] = useState('')
  const [bgRefUploading, setBgRefUploading] = useState(false)
  const [entryDesign, setEntryDesign] = useState<EntryDesign>(DEFAULT_ENTRY_DESIGN)
  const [sceneImagePath, setSceneImagePath] = useState('')
  /* ⭐O530：图片加载失败登记（破图不可选、已选破图立即失效） */
  const [brokenImgs, setBrokenImgs] = useState<ReadonlySet<string>>(new Set())
  const [sceneCandidates, setSceneCandidates] = useState<Array<{ label: string; image: string }>>([])
  const [sceneBusy, setSceneBusy] = useState(false)
  const [storyboardImages, setStoryboardImages] = useState<Array<{ segment: number; image: string }>>([])
  const [storyboardSheet, setStoryboardSheet] = useState('')
  const [storyboardConfirmed, setStoryboardConfirmed] = useState<number[]>([])
  const [storyboardBusy, setStoryboardBusy] = useState(false)
  const [subStyles, setSubStyles] = useState<MotionStyleMeta[]>([])
  const [subStyleId, setSubStyleId] = useState('word-pop-knowledge')
  const [hoverSubId, setHoverSubId] = useState<string | null>(null)
  const [subBusy, setSubBusy] = useState(false)
  const [subError, setSubError] = useState('')
  const subReqRef = useRef(0)
  const [cleanMasterPath, setCleanMasterPath] = useState('')
  const [copyVersions, setCopyVersions] = useState<Array<{ label: string; text: string }>>([])
  const [pilotBusy, setPilotBusy] = useState(false)
  const [pilotVideo, setPilotVideo] = useState('')
  const [pilotCleanPath, setPilotCleanPath] = useState('')
  const [brollAssets, setBrollAssets] = useState<Array<{ label: string; image: string }>>([])
  const [brollEnabled, setBrollEnabled] = useState(true)
  const [brollBusy, setBrollBusy] = useState(false)
  const [motionTune, setMotionTune] = useState<MotionTune>(DEFAULT_MOTION_TUNE)
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null)
  const [pilotApproved, setPilotApproved] = useState(false)
  const [bgmTrack, setBgmTrack] = useState('none')
  const [bgmUploadPath, setBgmUploadPath] = useState('')
  const [bgmUploadName, setBgmUploadName] = useState('')
  const [bgmUploading, setBgmUploading] = useState(false)
  const [outfitTaUrl, setOutfitTaUrl] = useState('')
  const [outfitTaBusy, setOutfitTaBusy] = useState(false)
  const [outfitTaCached, setOutfitTaCached] = useState(false)
  /* ⭐O321 第 ⑦ 步：生成封面。
   *
   * ## 复用爆款复刻的现成链路（不重写）
   * 复刻的做法（`ReplicationWizard.dispatchPoster`）：
   *   派发任务 → 模型调工具生成封面 → 经 `workflow_stage` 的 `poster_sets` 回传 →
   *   前端轮询读到 `poster_sets=[{title,cover,image}]` 渲染。
   * 这里用**同一条通道**，只是任务文本换成口播场景。
   *
   * ## ⛔ 封面不是视频截帧（罗根 ASR 明确区分）
   * 「我们不是把你视频里面某一帧给它抠出来，这样的封面是没有任何特色的……
   *   首先把这个人物给你抠出来了，字体画面排版上中下排版的也给你做好了。」
   * ⇒ 任务文本必须硬约束：文字要画进图 + 人物抠像 + 排版，不许截帧。 */
  const dispatchCover = async (): Promise<void> => {
    setCoverBusy(true)
    setCoverImages([])
    const titleHint = copyDraft.trim().split('\n')[0]?.slice(0, 30) ?? ''
    /* ⭐O328：把用户选中的风格**逐字**写进任务文本——与调性 MOODS.prompt 同构
     * （只写「用 XX 风格」模型会自由发挥，必须给画面描述片段）。 */
    const styleObj = COVER_STYLES.find(x => x.id === coverStyle)
    const styleBlock = styleObj === undefined
      ? ''
      : `⭐**封面风格：${styleObj.name}**（用户已选定，⛔ 不要换成别的风格）：\n`
        + `　画面描述（逐字遵守）：${styleObj.prompt}\n`
        + '　3 张候选都在这个风格内做**版式变化**（标题位置/人物朝向/底色微调），'
        + '⛔ 不要一张一个风格。'
    const text = [
      '【模板创作任务】口播视频 · 生成封面',
      '（执行前先读章程 skill：`heightlab-agent-koubo`）',
      '',
      '从下面的口播内容提炼封面标题，并生成**3 张竖版 9:16 封面候选**（让用户挑一张）。',
      titleHint !== '' ? `内容首句：${titleHint}` : '',
      copyDraft.trim() !== '' ? `【完整口播稿】\n${copyDraft.trim()}` : '',
      '',
      styleBlock,
      '执行要求：',
      '1. ⛔ **不是从视频里截一帧**。要做的是：人物抠像 + 大字标题 + 排版 + 背景。',
      '2. 标题要短（6–12 字）、有信息量，能让人一眼知道这条讲什么。',
      '3. ⛔ **文字必须画进图里**（禁出无字底图）——底图会被发布端当成失败封面。',
      '4. 人物形象与视频里保持同一个人（脸型/发型/服装一致）。',
      /* ⭐O330：罗根给 13 种风格挑一个；我们在**用户选定的风格内**给 3 组版式候选。 */
      '5. ⭐**产出 3 组候选**，三组在选定风格内做版式差异（不要只换标题文字）。',
      '6. 生成后调 `workflow_stage(template=口播视频, stage=交付, status=update, '
        + 'poster_sets="<JSON: [{title, cover, image}, {…}, {…}]>")` 回传'
        + '（**必须 3 条，image 是图片绝对路径**），右侧靠它渲染三选一。',
      '7. 对话里只说一句「封面好了」，⛔ 不要贴路径。',
    ].filter(Boolean).join('\n')
    try {
      await fetch('/hl/wizard-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: '口播视频 · 生成封面', prompt: text }),
      })
    } catch { /* 宿主不在线 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「口播视频 · 生成封面」继续（任务参数已由右侧创作控制台下发）。' },
    }))
    /* 120s 兜底：到点还没图就解除 busy，让用户能重试（不留死等） */
    window.setTimeout(() => { setCoverBusy(false) }, 120_000)
  }

  /* ⭐O368：拉取 8 套真实 Remotion 动效风格（真渲染 PNG 缩略图 + 5 秒 MP4 样片）。
   * ⭐L3 实测修复（2026-12-18，O527）：O506 拆出独立 `motion` 屏后，本 effect 漏加 `motion`
   * → 第 8 步「动效包装」首次进入时 subStyles 为空、风格轮播整段不渲染（须先下一步到
   * storyboard 再退回才出现）。把 `motion` 纳入触发条件。 */
  useEffect(() => {
    if (screen !== 'result' && screen !== 'storyboard' && screen !== 'motion') return
    let alive = true
    void fetch('/hl/motion-styles')
      .then(r => r.json())
      .then((d: { styles?: MotionStyleMeta[] }) => { if (alive && Array.isArray(d.styles)) setSubStyles(d.styles) })
      .catch(() => { /* 宿主未就绪 */ })
    return () => { alive = false }
  }, [screen])
  /* ⭐O729：进入人物/声音屏读取克隆声音远程开关（默认关；云端翻开关即生效，无需发版）。 */
  useEffect(() => {
    if (screen !== 'figure') return
    let alive = true
    void fetch('/hl/voice-clone/status')
      .then(r => r.json().catch(() => ({})))
      .then((j: { enabled?: unknown }) => { if (alive) setVoiceCloneEnabled(j.enabled === true) })
      .catch(() => { if (alive) setVoiceCloneEnabled(false) })
    return () => { alive = false }
  }, [screen])
  const activeMotionStyle = subStyles.find(st => st.id === subStyleId) ?? subStyles[0]
  const tuneTimerRef = useRef<number | null>(null)

  /* ⭐O368b：统一的本地动效重套（试演 preview 档 / 结果页 final 档共用）。
   * 直接调宿主 /hl/motion-package 重渲染干净母版，⛔ 不经过大模型、零视频生成费。 */
  const runMotionRepackage = async (opts: {
    master: string
    styleId: string
    quality: 'preview' | 'final'
    copy: string
    durationSec: number
    tune: MotionTune
    req: number
    onVideo: (v: string) => void
  }): Promise<void> => {
    const res = await fetch('/hl/motion-package', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        master_path: opts.master,
        quality: opts.quality,
        output_dir: `${opts.master.replace(/\/[^/]+$/, '')}/packaged`,
        ...(brollEnabled && brollAssets.length > 0
          ? { broll_assets: brollAssets.map(b => ({ source: b.image, label: b.label, keywords: [b.label] })) }
          : {}),
        script: buildKouboMotionScript({
          copy: opts.copy,
          durationSec: opts.durationSec,
          styleId: opts.styleId,
          ratio,
          brand: deriveBrandBadge(topic, persona),
          tune: opts.tune,
        }),
      }),
    })
    const started = await res.json() as { jobId?: string; error?: string }
    if (!res.ok || typeof started.jobId !== 'string') throw new Error(started.error ?? '动效任务启动失败')
    const jobId = started.jobId
    for (let i = 0; i < 200; i++) {
      await new Promise<void>((r) => { window.setTimeout(r, 1500) })
      if (opts.req !== subReqRef.current) return
      const st = await fetch(`/hl/motion-package?job=${encodeURIComponent(jobId)}`).then(r => r.json()) as {
        status?: string
        video?: string
        error?: string
      }
      if (st.status === 'done' && typeof st.video === 'string' && st.video !== '') {
        if (opts.req === subReqRef.current) opts.onVideo(st.video)
        return
      }
      if (st.status === 'error') throw new Error(st.error || '动效包装渲染失败')
    }
    if (opts.req === subReqRef.current) setSubError('动效渲染超时，可稍后重试')
  }

  /* ⭐O368：结果页换风格/微调 = 从干净母版重套包装（不重生成画面）。 */
  const applySubtitleStyle = async (style: MotionStyleMeta, tune: MotionTune = motionTune): Promise<void> => {
    const master = cleanMasterPath || deliverable
    if (!hasVideoForPackaging(master) || subBusy) return
    const req = ++subReqRef.current
    setSubBusy(true)
    setSubError('')
    if (cleanMasterPath === '') setCleanMasterPath(master)
    try {
      await runMotionRepackage({
        master, styleId: style.id, quality: 'final', copy: copyDraft,
        durationSec: totalSecondsOf(duration, customSeconds, topic, speed), tune, req,
        onVideo: setDeliverable,
      })
    } catch (e) {
      if (req === subReqRef.current) setSubError(e instanceof Error ? e.message : '动效包装失败')
    } finally {
      if (req === subReqRef.current) setSubBusy(false)
    }
  }

  /* ⭐O368b（用户令「把成片放到生成 5 秒之后的位置进行替换」）：
   * 5 秒试演一出来，下方立刻可换风格/微调，直接重套 pilot_clean 干净母版，⛔ 不重烧视频生成费。 */
  const applyPilotStyle = async (styleId: string, tune: MotionTune = motionTune): Promise<void> => {
    if (!hasVideoForPackaging(pilotCleanPath) || subBusy) return
    const req = ++subReqRef.current
    setSubBusy(true)
    setSubError('')
    try {
      await runMotionRepackage({
        master: pilotCleanPath, styleId, quality: 'preview',
        copy: copyDraft.replace(/\s*\n\s*/g, '，').trim().slice(0, 24), durationSec: 5, tune, req,
        onVideo: (v) => { setPilotVideo(v); setPilotApproved(false) },
      })
    } catch (e) {
      if (req === subReqRef.current) setSubError(e instanceof Error ? e.message : '试演换风格失败')
    } finally {
      if (req === subReqRef.current) setSubBusy(false)
    }
  }

  const selectStoryboardStyle = (st: MotionStyleMeta): void => {
    if (subBusy) return
    setSubStyleId(st.id)
    if (pilotVideo !== '' && hasVideoForPackaging(pilotCleanPath)) void applyPilotStyle(st.id, motionTune)
  }

  const updateMotionTune = (next: MotionTune): void => {
    setMotionTune(next)
    if (tuneTimerRef.current !== null) window.clearTimeout(tuneTimerRef.current)
    tuneTimerRef.current = window.setTimeout(() => {
      tuneTimerRef.current = null
      if ((screen === 'storyboard' || screen === 'motion') && pilotVideo !== '' && hasVideoForPackaging(pilotCleanPath)) void applyPilotStyle(subStyleId, next)
      else if (screen === 'result' && hasVideoForPackaging(cleanMasterPath || deliverable)) void applySubtitleStyle(activeMotionStyle ?? { id: subStyleId } as MotionStyleMeta, next)
    }, 500)
  }

  /* ⭐O321 第 ⑦ 步：发布交接。
   * 与爆款复刻**完全同构**（ReplicationWizard:2850-2869）：
   * 写 `hl-publish-handoff` → 派发 `hl:open-ops-publish` → 运营面板发布页接手。
   * ⛔ 不在这里直接调发布工具（发布是另一个有登录态依赖的流程）。 */
  const handoffToPublish = (): void => {
    try {
      sessionStorage.setItem('hl-publish-handoff', JSON.stringify({
        from: 'koubo',
        deliverable,
        title: derivePublishMeta(copyDraft).title,
        tags: derivePublishMeta(copyDraft).tags,
        at: Date.now(),
      }))
    } catch { /* 非致命 */ }
    window.dispatchEvent(new CustomEvent('hl:open-ops-publish', { detail: { deliverable } }))
  }

  /* ⭐O321 第 ⑥ 步：跑合规检查（纯本地规则表，零 token、确定性）。
   * ⛔ 不改用户文案，只产出「命中清单」——采纳与否由用户决定。 */
  const runComplianceCheck = async (): Promise<void> => {
    const text = copyDraft
    if (text.trim() === '') return
    setComplianceBusy(true)
    setComplianceHits([])
    /* 让出一帧，避免长文案卡住点击反馈（同步正则在几千字上也是毫秒级，
     * 这里只是给「正在检查…」一个可见机会） */
    await new Promise<void>((r) => { window.setTimeout(r, 50) })
    const hits: ComplianceHit[] = []
    for (const rule of COMPLIANCE_RULES) {
      rule.pattern.lastIndex = 0
      const seen = new Set<string>()
      let m: RegExpExecArray | null
      while ((m = rule.pattern.exec(text)) !== null) {
        const word = m[0]
        if (seen.has(word)) continue
        seen.add(word)
        hits.push({ original: word, kind: rule.kind, suggestion: rule.fix(word) })
      }
    }
    setComplianceHits(hits)
    setComplianceChecked(true)
    setComplianceBusy(false)
  }

  /* ⭐⭐⭐O327：按热点取数（两路真实数据并行）。
   *
   * ## 数据来源（都是我们已在生产跑的，零新后端）
   *   ① `POST /hl/ops/hot-board` → DTK 抖音热搜榜，返回 rank/word/hotValue/contentCount。
   *      公开数据、**不计费**（`contentTools.ts:2085` 注释：公开数据只读，不计费）。
   *   ② `GET /hl/ops/store?keys=hl-ops-bench-v1` → 对标账号池作品，
   *      带 plays/diggs/comments/collects/shares + asr（原视频文案）。
   *
   * ## ⛔⛔ 能力边界必须如实告知用户（实测证据）
   * DTK **没有「按话题取作品」的端点**（只有 `/trending` 和 `/user/posts`；
   * O57 文档实测：搜索页能搜到账号卡但拿不到作品列表）。
   * ⇒ 「话题 → 该话题下按点赞排序的视频」**做不到全抖音**。
   *   视频层只能来自**我们自己监控的对标账号池**。
   *   这一点必须在 UI 上写清楚，不能让用户以为这是全站数据。
   *
   * ## 排序口径
   * 视频层用与运营面板同一个加权公式 `diggs + 3*comments + 4*collects + 5*shares`
   * （`opsPanel.ts:153` 的 benchScore）——沿用同一口径，不另造一套。 */
  const fetchHot = async (): Promise<void> => {
    setTrendLoading(true)
    setTrendTopicErr('')
    setTrendVideoErr('')
    setHotTopics([])
    setHotVideos([])
    const kw = trendKeyword.trim()

    /* ① 热榜：不带关键词也会返回全站热榜（用户可以在结果里自己挑）。 */
    try {
      const res = await fetch('/hl/ops/hot-board', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ platform: 'douyin' }),
      })
      const j = (await res.json().catch(() => null)) as
        | { ok?: boolean; data?: { items?: Array<Record<string, unknown>> }; error?: string }
        | null
      const items = j?.data?.items ?? []
      if (j?.ok === true && items.length > 0) {
        const rows = items.map(it => ({
          rank: typeof it.rank === 'number' ? it.rank : null,
          word: String(it.word ?? ''),
          hotValue: typeof it.hotValue === 'number' ? it.hotValue : null,
          contentCount: typeof it.contentCount === 'number' ? it.contentCount : null,
          webUrl: String(it.webUrl ?? ''),
        })).filter(r => r.word !== '')
        /* 有关键词就优先展示命中的，没有命中就回到全站热榜 —— 但**必须告知**，
         * 否则用户搜「全屋定制」却看到一堆时政新闻会以为搜错了。 */
        const matched = kw === '' ? rows : rows.filter(r => r.word.includes(kw))
        setHotTopics((matched.length > 0 ? matched : rows).slice(0, 12))
        if (kw !== '' && matched.length === 0) {
          setTrendTopicErr(
            `全站热榜里暂时没有和「${kw}」直接相关的热搜，下面显示的是当前全站热榜。`
            + '可以直接点一个改写成你的行业，或在「自己写」里手写选题。',
          )
        }
      } else {
        setTrendTopicErr('热榜暂时拿不到，可以直接在下面自己写选题。')
      }
    } catch {
      setTrendTopicErr('热榜暂时拿不到（网络或宿主未就绪），可以直接自己写选题。')
    }

    /* ② 对标爆款视频：从本地运营数据读，关键词过滤 desc/asr。 */
    try {
      const res = await fetch(`/hl/ops/store?keys=${encodeURIComponent('hl-ops-bench-v1')}`)
      const j = (await res.json().catch(() => null)) as
        | { ok?: boolean; values?: Record<string, string | null> }
        | null
      const raw = j?.values?.['hl-ops-bench-v1'] ?? null
      if (typeof raw === 'string' && raw !== '') {
        const parsed = JSON.parse(raw) as { accounts?: Array<{ nickname?: string; works?: Array<Record<string, unknown>> }> }
        const all: typeof hotVideos = []
        for (const acc of parsed.accounts ?? []) {
          for (const w of acc.works ?? []) {
            if (w.missing === true) continue
            const title = String(w.desc ?? '')
            const asr = String(w.asr ?? '')
            /* 关键词过滤：标题或 ASR 文案命中即算相关。 */
            if (kw !== '' && !`${title}${asr}`.includes(kw)) continue
            const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
            const diggs = n(w.diggs), comments = n(w.comments), collects = n(w.collects), shares = n(w.shares)
            const score = (diggs ?? 0) + 3 * (comments ?? 0) + 4 * (collects ?? 0) + 5 * (shares ?? 0)
            if (title === '' && asr === '') continue
            all.push({
              id: String(w.awemeId ?? ''),
              title: title !== '' ? title : asr.slice(0, 30),
              plays: n(w.plays), diggs, comments, collects, asr, score,
            })
          }
        }
        all.sort((a, b) => b.score - a.score)
        setHotVideos(all.slice(0, 10))
        if (all.length === 0) {
          setTrendVideoErr(kw !== ''
            ? `对标池里没有和「${kw}」相关的作品。可换个词，或去运营面板加对标账号。`
            : '对标池里还没有作品。去「运营面板 → 对标」加几个账号，这里就会出现可参考的爆款。')
        }
      } else {
        setTrendVideoErr('还没有对标账号数据。去「运营面板 → 对标」加账号后，这里能按点赞/播放挑爆款。')
      }
    } catch {
      setTrendVideoErr('对标数据读不到（宿主未就绪），可先自己写选题。')
    }

    setTrendFetched(true)
    setTrendLoading(false)
  }

  /* 采纳全部建议：把命中词替换成建议里的「示例表述」。
   * ⛔ 只替换**明确的词**，不做整句改写（整句改写需要模型，且容易改坏语义）。
   * 用户仍可在采纳后自己再改。 */
  const applyAllCompliance = (): void => {
    let next = copyDraft
    for (const rule of COMPLIANCE_RULES) {
      rule.pattern.lastIndex = 0
      /* 建议里带「/」的是多个候选（如「较优 / 领先」），取第一个 */
      const first = rule.fix('').split('/')[0]?.trim() ?? ''
      if (first !== '' && !first.startsWith('删除') && !first.startsWith('改为') && !first.startsWith('按')) {
        next = next.replace(rule.pattern, first)
      } else {
        /* 建议是描述性文字（如「删除或改为…」）→ 保守：删除该词 */
        next = next.replace(rule.pattern, '')
      }
    }
    setCopyDraft(next)
    setComplianceChecked(false)
    setComplianceHits([])
  }

  /* ⭐O321：场景/服装上传（用户硬要求）。
   * ⛔ 失败必须如实提示，不静默吞掉（原则 3「失败必须显性」）。 */
  const onUploadBg = async (file: File | null): Promise<void> => {
    if (file === null) return
    setBgUploading(true)
    try {
      const p = await uploadAsset('image', file)
      setBgUploadedPath(p)
      setBgUploadName(file.name)
    } catch (e) {
      setBgUploadName('上传失败，请重试')
      setBgUploadedPath('')
      console.warn('[hl/koubo] 场景上传失败', e)
    } finally { setBgUploading(false) }
  }
  const onUploadClothing = async (file: File | null): Promise<void> => {
    if (file === null) return
    setClothingUploading(true)
    try {
      const p = await uploadAsset('image', file)
      setClothingUploadedPath(p)
      setClothingUploadName(file.name)
    } catch (e) {
      setClothingUploadName('上传失败，请重试')
      setClothingUploadedPath('')
      console.warn('[hl/koubo] 服装上传失败', e)
    } finally { setClothingUploading(false) }
  }

  /* ⭐O321：爆款选择器（第 ① 步的可选入口）。当前先做「粘贴爆款文案」，
   * 平台检索通道（Playwright 搜索页 / 已有对标账号池）实测定论后再接。 */
  const [refPickerOpen, setRefPickerOpen] = useState(false)
  const [refPasteText, setRefPasteText] = useState('')
  /* ⭐⭐⭐O327（2026-12-08 用户令）：第一页加滑块，选「按热点」还是「自己写」。
   *
   * ## 用户原话
   * 「可以在第一页加一个滑块，用来选择是'按热点'还是'不按热点'……
   *  因为现在虽然有个很小的提示说'可以用热点'，但实际上有两种方式：
   *  1. 按照最开始的计划：搜索关键词在抖音上筛选量最高的…
   *  2. 当前这种方式：不选热点，直接写。」
   *
   * ## 两档命名（用户拍板「按热点 / 自己写」）
   * · 按热点 = 帮我想讲什么（从真实数据里找选题）
   * · 自己写 = 我已经知道讲什么（原行为，默认）
   *
   * ## ⛔ 默认停在「自己写」
   * 保持现有行为不突变——老用户不会因为这次改动突然被要求先搜热点。 */
  const [trendMode, setTrendMode] = useState<'off' | 'hot'>('off')
  /** 行业/品类关键词（按热点模式下的检索词）。 */
  const [trendKeyword, setTrendKeyword] = useState('')
  /** 抖音热搜话题（真实数据：DTK /trending，免费）。 */
  const [hotTopics, setHotTopics] = useState<HotTopic[]>([])
  /** 对标账号池里的相关爆款视频（真实数据：hl-ops-bench-v1）。 */
  const [hotVideos, setHotVideos] = useState<HotVideo[]>([])
  const [trendLoading, setTrendLoading] = useState(false)
  /** ⛔ 三种诚实状态（绝不假装"正在搜索"）： */
  const [trendTopicErr, setTrendTopicErr] = useState('')
  const [trendVideoErr, setTrendVideoErr] = useState('')
  const [trendFetched, setTrendFetched] = useState(false)

  /* ⭐O321 第 ⑥ 步：合规审查状态。
   * ⛔ 骨架版用**本地规则表**做检查（零 token、秒出、确定性）。
   *    后续是否升级为 LLM 审查，取决于实际命中率（规则表覆盖不到的语义问题才需要模型）。 */
  const [complianceBusy, setComplianceBusy] = useState(false)
  const [complianceChecked, setComplianceChecked] = useState(false)
  const [complianceHits, setComplianceHits] = useState<ComplianceHit[]>([])
  /* ⭐O321 第 ⑦ 步：封面屏（独立一屏，不塞结果页）+ 发布交接。 */
  const [coverScreenOpen, setCoverScreenOpen] = useState(false)
  const [coverBusy, setCoverBusy] = useState(false)
  const [coverImages, setCoverImages] = useState<string[]>([])
  /* ⭐O328：用户选中的封面风格（默认第一档「热门干净」= 抖音最常见形态）。 */
  const [coverStyle, setCoverStyle] = useState<CoverStyleId>('clean-pop')
  const [copyDraft, setCopyDraft] = useState('')

  /* ── ⭐O380：我的口播模板（保存白名单参数，第①步一键套用，只改主题即可开做）── */
  const [presets, setPresets] = useState<KouboPresetItem[]>([])
  /* ⭐O506：第 1 步模板货架默认折叠（1214 审计：主题屏混了「选模板」和「写主题」两件事）。
   * 折叠后主题屏只回答一个问句「这条口播讲什么」；要套模板点一下展开。 */
  const [presetsOpen, setPresetsOpen] = useState(false)
  const [activePresetId, setActivePresetId] = useState('')
  const [presetWarning, setPresetWarning] = useState('')
  const [savePresetOpen, setSavePresetOpen] = useState(false)
  const [savePresetName, setSavePresetName] = useState('')
  const [savePresetDefault, setSavePresetDefault] = useState(false)
  const [presetBusy, setPresetBusy] = useState(false)

  const loadPresets = async (): Promise<void> => {
    try {
      const r = await fetch('/hl/koubo-presets').then(x => x.json()) as { ok?: boolean; presets?: KouboPresetItem[] }
      if (r.ok === true && Array.isArray(r.presets)) setPresets(r.presets)
    } catch { /* 宿主未就绪时静默 */ }
  }
  useEffect(() => { void loadPresets() }, [])

  const buildPresetValues = (): Record<string, unknown> => {
    const src: Record<string, unknown> = {
      copyFromUser,
      subStyleId, motionTune, brollEnabled, ratio, resolution, duration, customSeconds,
      writeStyle, persona, copyMode, tone, speed, figure,
      characterAssetRef: characterAsset?.ref ?? '',
      characterAssetName: characterAsset?.name ?? '',
      /* O426：三视图要进快照，否则刷新/套模板就丢了，下游只能退回抽帧 */
      characterTurnaroundUrl: characterAsset?.turnaroundUrl ?? '',
      characterRefMode, characterAction, presentationStyle, voice,
      voiceAssetRef: voiceAsset?.ref ?? '', voiceAssetName: voiceAsset?.name ?? '',
      mood, bgMode, bgPreset, bgCustom, clothingMode, clothing, coverStyle,
      bgmTrack, bgmUploadPath, bgmUploadName,
    }
    const out: Record<string, unknown> = {}
    for (const k of PRESET_VALUE_KEYS) if (src[k] !== undefined && src[k] !== '') out[k] = src[k]
    return out
  }

  const applyPreset = async (p: KouboPresetItem): Promise<void> => {
    if (presetBusy) return
    setPresetBusy(true)
    setPresetWarning('')
    try {
      const r = await fetch('/hl/koubo-presets/apply', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: p.id }),
      }).then(x => x.json()) as { ok?: boolean; missingCharacter?: boolean; missingVoice?: boolean }
      if (r.ok !== true) { setPresetWarning('模板读取失败，请重试'); return }
      const v = p.values
      const strOf = (k: string): string => typeof v[k] === 'string' ? v[k] as string : ''
      if (strOf('subStyleId') !== '') setSubStyleId(strOf('subStyleId'))
      if (v.motionTune && typeof v.motionTune === 'object') setMotionTune({ ...DEFAULT_MOTION_TUNE, ...(v.motionTune as Partial<MotionTune>) })
      if (typeof v.brollEnabled === 'boolean') setBrollEnabled(v.brollEnabled)
      if (isVideoRatio(strOf('ratio'))) setRatio(strOf('ratio') as AspectRatioId)
      if (strOf('resolution') === '480P' || strOf('resolution') === '768P' || strOf('resolution') === '1080P' || strOf('resolution') === '2K') setResolution(strOf('resolution') as '480P' | '768P' | '1080P' | '2K')
      if (strOf('duration') !== '') setDuration(strOf('duration') as DurationId)
      if (typeof v.customSeconds === 'number' || typeof v.customSeconds === 'string') setCustomSeconds(String(v.customSeconds))
      if (strOf('writeStyle') !== '') setWriteStyle(strOf('writeStyle') as WriteStyleId)
      setPersona(strOf('persona'))
      const cm = strOf('copyMode')
      if (cm === 'remix' || cm === 'original') setCopyMode(cm)
      if (strOf('tone') !== '') setTone(strOf('tone') as ToneId)
      if (typeof v.speed === 'number') setSpeed(v.speed)
      if (strOf('mood') !== '') setMood(strOf('mood') as MoodId)
      if (strOf('bgMode') !== '') setBgMode(strOf('bgMode') as typeof bgMode)
      if (strOf('bgPreset') !== '') setBgPreset(strOf('bgPreset') as BgPresetId)
      setBgCustom(strOf('bgCustom'))
      if (strOf('clothingMode') !== '') setClothingMode(strOf('clothingMode') as typeof clothingMode)
      setClothing(strOf('clothing'))
      if (strOf('coverStyle') !== '') setCoverStyle(strOf('coverStyle') as CoverStyleId)
      if (strOf('bgmTrack') !== '') setBgmTrack(strOf('bgmTrack'))
      if (strOf('bgmUploadPath') !== '') setBgmUploadPath(strOf('bgmUploadPath'))
      const crm = strOf('characterRefMode')
      if (crm === 'motion' || crm === 'face-only') setCharacterRefMode(crm)
      setCharacterAction(strOf('characterAction'))
      if (isKouboPresentationChoice(strOf('presentationStyle'))) setPresentationStyle(strOf('presentationStyle') as KouboPresentationChoice)
      if (strOf('voice') !== '') setVoice(strOf('voice') as VoiceId)
      const charRef = strOf('characterAssetRef')
      if (!r.missingCharacter && charRef !== '') {
        const hit = characterList.find(c => c.ref === charRef)
        setCharacterAsset(hit ?? {
          ref: charRef, name: strOf('characterAssetName') || '已选形象',
          videoUrl: '', audioUrl: '', frameUrls: [], turnaroundUrl: strOf('characterTurnaroundUrl'),
        })
        setFigure('asset')
      } else if (r.missingCharacter) {
        setCharacterAsset(null)
        setFigure('asset')
      }
      const voiceRef = strOf('voiceAssetRef')
      if (!r.missingVoice && voiceRef !== '') {
        const hit = voiceList.find(x => x.ref === voiceRef)
        const charAudio = voiceRef.startsWith('charvoice:')
          ? (characterList.find(c => c.ref === voiceRef.slice('charvoice:'.length))?.audioUrl || characterAsset?.audioUrl || '')
          : ''
        setVoiceAsset(hit ?? {
          ref: voiceRef, name: strOf('voiceAssetName') || '已选声音',
          ...(charAudio !== '' ? { audioUrl: charAudio } : {}),
        })
      } else if (r.missingVoice) {
        setVoiceAsset(null)
      }
      const misses = [r.missingCharacter ? '形象已失效，请重选形象' : '', r.missingVoice ? '声音已失效，请重选声音' : ''].filter(Boolean)
      setPresetWarning(misses.length > 0 ? `⚠️ ${misses.join('；')}（不会静默换人）` : '')
      setActivePresetId(p.id)
      setCopyDraft('')
      setStoryboardImages([])
      setStoryboardConfirmed([])
      goLook('topic')
    } catch {
      setPresetWarning('套用模板失败，请重试')
    } finally {
      setPresetBusy(false)
    }
  }

  const saveCurrentPreset = async (): Promise<void> => {
    const name = savePresetName.trim() || `${characterAsset?.name ?? 'AI 形象'} · ${activeMotionStyle?.name ?? subStyleId}`
    setPresetBusy(true)
    try {
      const r = await fetch('/hl/koubo-presets', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, isDefault: savePresetDefault, values: buildPresetValues() }),
      }).then(x => x.json()) as { ok?: boolean }
      if (r.ok === true) {
        setSavePresetOpen(false)
        setPresetWarning('✅ 已保存到我的口播模板')
        await loadPresets()
      }
    } catch { setPresetWarning('保存模板失败，请重试') } finally {
      setPresetBusy(false)
    }
  }

  const deletePreset = async (id: string): Promise<void> => {
    try {
      await fetch(`/hl/koubo-presets?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
      if (activePresetId === id) setActivePresetId('')
      await loadPresets()
    } catch { /* 删除失败不阻塞 */ }
  }

  /* ⭐O361：同一人物×同一服装只生成一次换装三视图（clothingTurnaroundCache 复用，不重复扣费）。 */
  const clothingIdForCache = clothingMode === 'upload'
    ? `upload:${clothingUploadedPath.split('/').pop() ?? 'custom'}`
    : clothing.trim()
  const requestOutfitTurnaround = async (force = false): Promise<void> => {
    if (characterAsset === null || clothingIdForCache === '' || outfitTaBusy) return
    const cacheKey = buildClothingCacheKey(characterAsset.ref, clothingIdForCache)
    setOutfitTaBusy(true)
    try {
      if (!force) {
        const q = await fetch(`/hl/characters/${encodeURIComponent(characterAsset.ref)}/clothing-turnaround?clothing_id=${encodeURIComponent(cacheKey)}`).then(r => r.json()) as { ok?: boolean; status?: string; turnaround_url?: string }
        if (q.ok === true && q.status === 'ready' && typeof q.turnaround_url === 'string') {
          setOutfitTaUrl(q.turnaround_url)
          setOutfitTaCached(true)
          setOutfitTaBusy(false)
          return
        }
      }
      const res = await fetch(`/hl/characters/${encodeURIComponent(characterAsset.ref)}/clothing-turnaround`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clothing_id: cacheKey, outfit: clothingIdForCache }),
      }).then(r => r.json()) as { ok?: boolean; turnaround_url?: string; cached?: boolean; message?: string }
      if (res.ok === true && typeof res.turnaround_url === 'string') {
        setOutfitTaUrl(res.turnaround_url)
        setOutfitTaCached(res.cached === true)
      }
    } catch { /* 宿主不在线 */ } finally { setOutfitTaBusy(false) }
  }

  const onUploadBgm = async (file: File | null): Promise<void> => {
    if (file === null) return
    setBgmUploading(true)
    try {
      const p = await uploadAsset('audio', file)
      setBgmUploadPath(p)
      setBgmUploadName(file.name)
      setBgmTrack('upload')
    } catch {
      setBgmUploadName('上传失败，请重试')
    } finally { setBgmUploading(false) }
  }

  const onUploadBgRef = async (file: File | null): Promise<void> => {
    if (file === null) return
    setBgRefUploading(true)
    try {
      const p = await uploadAsset('image', file)
      setBgRefPath(p)
      setBgRefName(file.name)
      setSceneImagePath('')
    } catch {
      setBgRefName('上传失败，请重试')
      setBgRefPath('')
    } finally { setBgRefUploading(false) }
  }

  /* ⭐O356/O357/O352：出场景图前强制校验入画五问；参考截图出「原图还原 + 2 同构变体」。
   * 生成后模型回传 workflow_stage(image_sets=[...])，用户必须三选一才能下一步。 */
  const entryValid = entryDesign.personHeightPct >= 20 && entryDesign.personHeightPct <= 95
    && entryDesign.eyeLine.trim() !== '' && entryDesign.headBackdrop.trim() !== ''
  const dispatchSceneCandidates = async (): Promise<void> => {
    if (!entryValid || sceneBusy) return
    if (bgMode === 'reference' && bgRefPath === '') return
    if (bgMode === 'custom' && bgCustom.trim() === '') return
    /* ⭐⭐O437：预置场景也要能出基准图（O426 的「预置场景必须有场景图」门禁
     * 若没有这个入口就是死锁）。desc 取预置场景的 prompt 原文。 */
    const presetForScene = BG_PRESETS.find(b => b.id === bgPreset)
    if (bgMode === 'preset' && presetForScene === undefined) return
    setSceneBusy(true)
    setSceneImagePath('')
    const desc = bgMode === 'reference'
      ? (copyDraft.trim().slice(0, 40) || '口播主题')
      : bgMode === 'preset'
        ? (presetForScene?.prompt ?? '')
        : bgCustom.trim()
    const presetProf = resolvePresentationProfile({ style: presentationStyle, action: characterAction, bgPreset, bgCustom })
    const charRefForScene = figure === 'asset' && characterAsset !== null
      ? (characterAsset.turnaroundUrl || outfitTaUrl || characterAsset.frameUrls[0] || '')
      : ''
    const sceneBatchId = `scene-${String(Date.now())}`
    /* ⭐O534：三条分支都必须带【入画设计】块，否则 image_generate 的
     * validateKouboImageCall(purpose=scene) 会以「缺入画设计参数」拒掉全部候选
     * （O530 重写三条分支时把 buildEntryDesignText 从预设/自定义分支丢了）。
     * ⭐O534：调性（光影质感）也必须进场景候选——否则场景基准图与视频 prompt 的光影不一致。 */
    const moodPromptForScene = MOODS.find(m => m.id === mood)?.prompt ?? ''
    const moodSuffix = moodPromptForScene !== '' ? `画面调性（光影质感）：${moodPromptForScene}。` : ''
    const prompts = bgMode === 'reference'
      ? [
        `A 原图还原：以这张图（image_source="${bgRefPath}"）为基础做无损还原：构图/机位/光位/色温/材质全部保持一致；只移除人物与文字水印。${buildEntryDesignText(ratio, entryDesign)}`,
        `B 同构变体 1：继承这张图的光位与空间关系，替换家具与道具为「${desc}」同风格物件。${buildEntryDesignText(ratio, entryDesign)}${moodSuffix}`,
        `C 同构变体 2：继承这张图的光位与空间关系，换一套不同材质与色彩的家具道具组合（主题：${desc}）。${buildEntryDesignText(ratio, entryDesign)}${moodSuffix}`,
      ]
      : charRefForScene !== ''
        ? [
          `A 方案 1：以参考图（image_source="${charRefForScene}"）中的人物为主角，严格保持其面部身份、发型与服装，人物处在「${desc}」中，${presetProf.shotSize}构图，面部朝向镜头、眼神自然明亮有眼神光；背景中⛔ 不出现任何其他人物、人脸或手部。${moodSuffix}${buildEntryDesignText(ratio, entryDesign, true)}`,
          `B 方案 2：同一人物（image_source="${charRefForScene}"，严格锁脸锁服）处在「${desc}」中，换一种同风格的空间陈设与道具搭配，光位与透视自然一致，${presetProf.shotSize}构图，面部朝向镜头、眼神自然；⛔ 背景无其他人物。${moodSuffix}${buildEntryDesignText(ratio, entryDesign, true)}`,
          `C 方案 3：同一人物（image_source="${charRefForScene}"，严格锁脸锁服）处在「${desc}」中，换一种同色系背景材质与景深层次，人物姿态放松，${presetProf.shotSize}构图，面部朝向镜头、眼神自然；⛔ 背景无其他人物。${moodSuffix}${buildEntryDesignText(ratio, entryDesign, true)}`,
        ]
        : [
          `A 方案 1：纯空场景（⛔ 画面中没有任何人物、人脸或手部）：${desc}，自然光影，构图干净。${moodSuffix}${buildEntryDesignText(ratio, entryDesign)}`,
          `B 方案 2：纯空场景（⛔ 无任何人物）：${desc}，同空间换一种陈设搭配，光位与透视不变。${moodSuffix}${buildEntryDesignText(ratio, entryDesign)}`,
          `C 方案 3：纯空场景（⛔ 无任何人物）：${desc}，同空间换一种背景材质与景深层次，光位不变。${moodSuffix}${buildEntryDesignText(ratio, entryDesign)}`,
        ]
    const text = [
      '【模板创作任务】口播视频 · 生成场景候选',
      '（执行前先读章程 skill：`heightlab-agent-koubo`）',
      charRefForScene !== ''
        ? '⛔ 本次已选定人物，直接按下面 3 条 prompt 调生图工具（每条都带 image_source 锁人物，不要调 action="scene" 的空场景模板）。'
        : '⛔ 本次为纯空场景，直接按下面 3 条 prompt 调生图工具，画面中不得出现任何人物。',
      `画幅：${ratio}。`,
      ...prompts.map(x => `- ${x}`),
      '执行要求：',
      `1. 并行或依次调 3 次 \`heightlab_image_generate\`：都传 \`koubo_purpose: "scene"\`、\`ratio: "${ratio}"\`、\`batch_id: "${sceneBatchId}"\`，并分别传 \`candidate_index: 1\`、\`2\`、\`3\`（同一批 3 张不同候选可同轮出齐，⛔ 不要漏传 candidate_index）。`,
      '2. 全部出完后一次性调 `workflow_stage(template=口播视频, stage=声音, status=wait_user, image_sets=[{kind:"scene", label:"方案 1", image:"绝对路径1"}, …共3条])` 回传。',
      '3. ⛔ 不许自己挑一张继续，⛔ 不要生成视频；在对话里只说一句「3 张场景图好了，请在右侧挑一张」。',
    ].join('\n')
    try {
      await fetch('/hl/wizard-task', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: '口播视频 · 生成场景候选', prompt: text }),
      })
    } catch { /* 宿主不在线 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「口播视频 · 生成场景候选」继续（任务参数已由右侧创作控制台下发）。' },
    }))
    window.setTimeout(() => { setSceneBusy(false) }, 180_000)
  }

  /* ⭐O352/O355：分镜静帧（每段 1 张）→ 合成 storyboard/sheet.jpg → 逐段确认。
   * 确认过的静帧在 dispatchGenerate 里逐段写进 image_paths。 */
  const segCount = Math.max(1, Math.ceil(totalSecondsOf(duration, customSeconds, topic, speed) / 15))
  const scriptLines = copyDraft.trim().split('\n').filter(l => l.trim() !== '')
  /* ⭐O375：生成 2 张风格化 B-roll 联动配图（无人物图解/产品示意，讲到对应句子时自动弹出）。 */
  const dispatchBroll = async (): Promise<void> => {
    if (brollBusy || copyDraft.trim() === '') return
    await flushWizardDraft()
    setBrollBusy(true)
    const styleHint = subStyleId === 'paper-cutout' || subStyleId === 'paper-theater' || subStyleId === 'vox-collage'
      ? '剪纸拼贴风插画，分层纸张质感，主体居中'
      : subStyleId === 'doodle-sketch' || subStyleId === 'whiteboard-chalk'
        ? '白板手绘示意图，简洁线条与箭头标注'
        : '扁平 MG 信息图解，干净色块与清晰主体，浅色背景'
    const lines = [
      '【模板创作任务】口播视频 · 生成 B-roll 联动配图',
      '（执行前先读章程 skill：`heightlab-agent-koubo`）',
      '从下面的口播稿里挑出**最需要画面证据的 2 句**（如拆解步骤/产品细节/数据对比），各生成 1 张 B-roll 配图（9:16）。',
      `【口播稿】\n${copyDraft.trim()}`,
      `画面风格：${styleHint}。`,
      '执行要求：',
      `1. 每张调 \`heightlab_image_generate\`（必须传 \`koubo_purpose="broll"\`、\`koubo_require_face_ref=false\`、\`ratio="9:16"\`、\`batch_id="broll-${String(Date.now())}"\` 且分别传 \`candidate_index=1\`、\`2\`——同一批不同候选才允许同轮出齐）。`,
      '   ⛔ B-roll 只画产品/物件/图解/图表，**禁止画人物或人脸**（工具层会硬拦）。',
      '2. 调 `workflow_stage(template=口播视频, stage=生成, status=update, image_sets=\'<JSON: [{kind:"broll", label:"≤6字角标", image:"绝对路径"}, …共2条]>\')` 回传。',
      '3. 对话里只说一句「B-roll 配图好了」，⛔ 不要贴路径，不要生成视频。',
    ].join('\n')
    try {
      await fetch('/hl/wizard-task', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: '口播视频 · 生成 B-roll 配图', prompt: lines }),
      })
    } catch { /* 宿主不在线 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「口播视频 · 生成 B-roll 联动配图」继续。' },
    }))
    window.setTimeout(() => { setBrollBusy(false) }, 180_000)
  }

  const dispatchStoryboard = async (onlySegment?: number): Promise<void> => {
    if (storyboardBusy) return
    /* ⭐O372：选了人物资产但资产未恢复时，⛔ 禁止无参考出图（此前会产出陌生女性）。 */
    if (figure === 'asset' && characterAsset === null) {
      setSubError('人物资产尚未恢复，请回第⑤步重新点选人物资产后再生成分镜')
      return
    }
    /* ⭐⭐O426（1214 用户实测）：预置场景也必须先有一张由图像模型生成的场景基准图。
     * 否则七段各拿一句文字去画，就是七间不同的屋子（成片背景漂移的直接原因）。
     * ⭐O527（L3 实测）：「不要人物」（figure === 'none'）时「在哪讲」场景屏整屏不适用
     * （isApplicable('scene')=false，用户根本进不去），此时是纯产品画面+预置背景词，
     * 不能再拿指向「在哪讲」的校验把用户卡死（死锁）。 */
    const hasSceneBase = sceneImagePath !== '' || bgUploadedPath !== '' || bgRefPath !== ''
    if (isApplicable('scene') && bgMode === 'preset' && !hasSceneBase) {
      setSubError(
        '这个场景还没有生成场景图。请先在「在哪讲」里用图像模型出 3 张场景候选并选一张——'
        + '只靠一句文字描述，每一段都会画出一间不同的屋子。',
      )
      return
    }
    await flushWizardDraft()
    setStoryboardBusy(true)
    setSubError('')
    if (onlySegment === undefined) { setStoryboardImages([]); setStoryboardConfirmed([]) }
    const targets = onlySegment === undefined ? Array.from({ length: segCount }, (_, i) => i + 1) : [onlySegment]
    /* ⭐O426：三视图优先（纯色背景，不会被旧房间污染）；换装三视图次之；抽帧兜底。
     * ⭐O534：只认「用我的形象」——AI 人物/不要人物时即使 state 里残留旧人物也不得带入。 */
    const faceRef = figure === 'asset'
      ? (characterAsset?.turnaroundUrl || outfitTaUrl || characterAsset?.frameUrls[0] || '')
      : ''
    const sceneRef = sceneImagePath || bgUploadedPath || bgRefPath || ''
    const presetObj = BG_PRESETS.find(b => b.id === bgPreset)
    const sceneLine = sceneRef !== ''
      ? `场景参考：${sceneRef.startsWith('http') ? `image_source="${sceneRef}"` : `本地路径 \`${sceneRef}\`（必须作为场景参考）`}。`
      : bgMode === 'preset' && presetObj !== undefined
        ? `场景背景（用户已选预置，⛔ 不得更换）：**${presetObj.name}**——${presetObj.prompt}。`
        : bgCustom.trim() !== '' ? `场景背景（用户自定义）：${bgCustom.trim()}。` : ''
    /* ⭐O527（L3 实测）：figure === 'none' 时不许再下发「沿用参考人物服装 / 自然口播讲解」，
     * 否则模型一边读「不要人物」一边去找人物参考，甚至全盘 grep 快照，空耗十几分钟。 */
    const noPerson = figure === 'none'
    const noRefPerson = figure !== 'asset'
    const outfitLine = noPerson ? '' : outfitTaUrl !== '' && !noRefPerson
      ? `服装与身份已锁定：换装三视图 \`${outfitTaUrl}\`（作为 image_source 首图，⛔ 不要再用文字描述服装）。`
      : clothingMode === 'upload' && clothingUploadedPath !== ''
        ? `服装参考：用户已上传服装图 \`${clothingUploadedPath}\`（必须在 prompt 中显式引用该路径并严格还原版型颜色）。`
        : (figure === 'ai' ? `服装设定：${clothing.trim() || '自然得体的日常服装'}。` : `服装设定：${clothing.trim() || '沿用参考人物服装'}。`)
    const autoBroll = onlySegment === undefined && brollEnabled
    if (autoBroll) setBrollBusy(true)
    const brollTaskLines = autoBroll ? [
      `1.5 ⭐**自动拆解并生成 3 张 B-roll 联动配图**（无需用户再点按钮）：从口播稿挑出最需要画面证据的 3 句（拆解步骤/产品细节/数据对比），各调一次 \`heightlab_image_generate\`（必须传 \`koubo_purpose="broll"\`、\`koubo_require_face_ref=false\`、\`ratio="${ratio}"\`、\`batch_id="broll-${String(Date.now())}"\` 且分别传 \`candidate_index=1/2/3\`；⛔ 只画产品/物件/图解/图表，禁止画人物或人脸）。`,
      '2.5 回传时把这 3 张一并写进 `image_sets`：`{kind:"broll", label:"≤6字角标", image:"绝对路径"}`。',
    ] : []
    const lines = [
      '【模板创作任务】口播视频 · 生成分镜静帧',
      '（执行前先读章程 skill：`heightlab-agent-koubo`）',
      '⛔ 本次所需人物/场景/台词/画幅参数已全部在下文给出，直接调用生图工具；禁止用 find/grep 全盘搜索快照或源码文件。',
      `为第 ${targets.join('、')} 段各生成 1 张首帧静帧（共 ${String(targets.length)} 张，画幅 ${ratio}）。`,
      noPerson ? '画面主体：纯产品/场景静物展示，⛔ 无人物出镜、无手入画、无人脸参考。' : (faceRef !== '' ? `人物人脸/三视图参考：image_source="${faceRef}"（严格锁脸${outfitTaUrl !== '' ? '锁服' : ''}，动作按下方设定）。` : ''),
      sceneLine,
      outfitLine,
      (() => {
        const mp = MOODS.find(m => m.id === mood)?.prompt ?? ''
        return mp !== '' ? `画面调性（每张静帧必须逐字带上）：${mp}。` : ''
      })(),
      noPerson ? '画面设定：产品静物特写或操作演示（仅产品，不出现人物与手部）。' : `动作设定：${characterAction.trim() || '自然口播讲解'}。`,
      /* ⭐O529：首帧景别与视线按「场景 × 讲述方式」profile 生成，不再统一写死胸像。 */
      ...(noPerson ? [] : [`构图与眼神（⛔ 每张人物分镜必须写进 prompt）：${buildPresentationStoryboardLine(resolvePresentationProfile({ style: presentationStyle, action: characterAction, bgPreset, bgCustom }))}`]),
      '执行要求：',
      '1. 每段调 heightlab_image_generate 出 1 张静帧（必须传 koubo_purpose="storyboard"、segment_index=<段号> 与 koubo_require_face_ref=' + String(!noPerson && figure !== 'ai') + '，且把上方参考 URL 原样传入 image_source；⛔ 不生成视频）。',
      ...(onlySegment !== undefined ? ['1.1 ⭐本次是用户主动点「重出这张」要求的重做：调 heightlab_image_generate 时传 `user_requested_regenerate: true`（同一张最多重做 1 次）。'] : []),
      '1.2 ⭐⭐一次成片：每段静帧只提交 1 次。生成后即使有瑕疵也直接把结果回传，⛔ 不许自行重画/换提示词再生成一次（用户铁律：绝不自作主张多生成）。',
      ...brollTaskLines,
      activeMotionStyle !== undefined
        ? `2. 调 \`heightlab_koubo_storyboard\`（frames=[{segment, image_path, dialogue, duration}], output_dir=当前工作目录, motion_style="${subStyleId}") 合成分镜板 storyboard/sheet.jpg（动效风格「${activeMotionStyle.name}」将在试演与成片由 heightlab_motion_package 渲染）。`
        : '2. 调 `heightlab_koubo_storyboard`（frames=[{segment, image_path, dialogue, duration}], output_dir=当前工作目录）合成 storyboard/sheet.jpg 分镜板。',
      "3. 调 `workflow_stage(template=口播视频, stage=声音, status=wait_user, image_sets='<JSON: [{kind:\"storyboard\", segment:N, label:\"段N\", image:\"绝对路径\"}, …]>'` 回传静帧；如有 sheet.jpg 一并附 `{kind:\"scene\", label:\"storyboard-sheet\", image:\"sheet.jpg绝对路径\"}`。",
      '4. ⛔ 不许自己确认或开始生成视频；在对话里只说一句「分镜图好了，请在右侧逐段确认」。',
    ].filter(Boolean)
    try {
      await fetch('/hl/wizard-task', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: '口播视频 · 生成分镜静帧', prompt: lines.join('\n') }),
      })
    } catch { /* 宿主不在线 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「口播视频 · 生成分镜静帧」继续（任务参数已由右侧创作控制台下发）。' },
    }))
    window.setTimeout(() => { setStoryboardBusy(false) }, 240_000)
  }

  /* ⭐O349 5 秒试演（mode: 'pilot' | 'full'）：只烧第 1 段 5 秒，用户点「通过，量产」才进全片。 */
  const dispatchPilot = async (userRegenerate = false): Promise<void> => {
    if (pilotBusy || !storyboardConfirmed.includes(1)) return
    setPilotBusy(true)
    setPilotVideo('')
    setPilotCleanPath('')
    setPilotApproved(false)
    const seg1 = storyboardImages.find(x => x.segment === 1)
    const mode: 'pilot' | 'full' = 'pilot'
    /* ⭐O534：试演参考模式按 figure 计算（旧实现忽略 figure==='none'/'ai'，一律写 face-only →
     * 无人物/AI 人物试演必被 face-only 的 C2 人物帧门禁拦死）。 */
    const pilotNativeAudioUrl = voice !== 'none'
      ? (voice === 'asset' && voiceAsset?.ref.startsWith('charvoice:') && typeof voiceAsset.audioUrl === 'string' && voiceAsset.audioUrl !== ''
        ? voiceAsset.audioUrl
        : (figure === 'asset' && characterRefMode === 'motion' ? (characterAsset?.audioUrl ?? '') : ''))
      : ''
    const pilotNativeAudio = pilotNativeAudioUrl !== ''
    const ca = figure === 'asset' && characterRefMode === 'motion' && characterAsset !== null && characterAsset.videoUrl !== '' ? characterAsset : null
    const pilotRefMode: 'none' | 'ai' | 'face-only' | 'motion' = figure === 'none' ? 'none' : figure === 'ai' ? 'ai' : (ca !== null ? 'motion' : 'face-only')
    const refLines = pilotRefMode === 'none'
      ? ['本次**无人物**：调 video_generate 时不传 character_ref_mode、传 has_person: false、不传任何人物 image_urls / video_urls；画面只做产品与场景展示。']
      : pilotRefMode === 'ai'
        ? ['本次**AI 生成人物**：调 video_generate 时不传 character_ref_mode、传 has_person: true、不传人物参考图 / video_urls。']
        : ca !== null
          ? [
            `人物参考模式：motion（连动作一起参考，沿用人物原声）。调 video_generate 必须传 character_ref_mode="motion"、video_urls=["${ca.videoUrl}"]`
              + `${ca.audioUrl !== '' ? `、audio_urls=["${ca.audioUrl}"]` : ''}、attach_pref_assets: true、attach_pref_voice: true。`,
          ]
          : [
            /* ⭐O534：与分镜同口径——三视图优先、换装三视图次之、抽帧兜底（抽帧带旧房间）。 */
            faceRefForPilot(characterAsset?.turnaroundUrl || outfitTaUrl || characterAsset?.frameUrls[0]),
            pilotNativeAudio
              ? `人物参考模式：face-only（只锁脸 + 人物原声原生开口）。调 video_generate 传 character_ref_mode="face-only"、audio_urls=["${pilotNativeAudioUrl}"]、attach_pref_assets: false、attach_pref_voice: true，⛔ 禁止调 voice_studio。`
              : '人物参考模式：face-only（只锁脸，声音走后期配音）。调 video_generate 传 character_ref_mode="face-only"、attach_pref_assets: false、attach_pref_voice: false。',
          ]
    const pilotAssembleVoice = pilotNativeAudio
      ? 'voice="segment"'
      : voice === 'none'
        ? 'voice="none"'
        : 'voice="file", audio_path="<voice_studio合成的5秒配音>", audio_speed=' + speed.toFixed(2)
    const task = [
      '【模板创作任务】口播视频 · 5秒试演',
      '（执行前先读章程 skill：`heightlab-agent-koubo`）',
      `mode: '${mode}' —— ⛔ 只生成第 1 段 5 秒试演（duration=5, segment_index=1, pilot=true），⛔ 禁止量产其余段落。`,
      '0. 先调 `workflow_stage(template=口播视频, stage=生成, status=start, confirmed=true)` 解锁生成。',
      `1. 调 \`heightlab_koubo_prompt(action="compile", segment_index=1, duration=5, ratio="${ratio}", reference_mode="${pilotRefMode}", has_reference_audio=${pilotNativeAudio ? 'true' : 'false'}, speed=${speed.toFixed(2)}, presentation_style="${resolvePresentationProfile({ style: presentationStyle, action: characterAction, bgPreset, bgCustom }).id}", ...\` 编译第 1 段前 5 秒台词（20–24 字）。`,
      seg1 !== undefined ? `2. 首帧用已确认静帧 \`${seg1.image}\`（传 image_paths）。` : '',
      ...refLines,
      '3. 调 `heightlab_video_generate` 时必须传 `pilot: true`、`duration: 5`、`segment_index: 1`、`has_person: ' + (pilotRefMode === 'none' ? 'false' : 'true') + '`（工具会硬校验 1段×5秒）。',
      ...(userRegenerate ? ['3.1 ⭐本次是用户明确点「重出试演」要求重做：调 `heightlab_video_generate` 时传 `user_requested_regenerate: true`（每项最多重做 1 次）。'] : ['3.2 ⭐一次成片：试演只提交 1 次，不理想也直接交付，⛔ 不自动重跑（用户铁律 O508）。']),
      activeMotionStyle !== undefined
        ? '4. ⭐**试演必须带完整动效包装**（用户要在试演里直接看到逐词字幕、关键词卡与配乐效果，⛔ 不许只回传裸画面）：\n'
          + `   a. 先调 \`heightlab_video_assemble(segments=["<刚生成的5秒裸片>"], ${pilotAssembleVoice}`
          + `${bgmTrack === 'upload' && bgmUploadPath !== '' ? `, bgm_path="${bgmUploadPath}"` : bgmTrack !== 'none' ? `, bgm_track="${bgmTrack}"` : ''}`
          + ', output_dir=原目录/pilot_clean, output_name="pilot_clean")` 合成**无字幕干净母版**（BGM 已在母版里，VisualScript 的 bgmTrack 必须填 none，⛔ 禁止叠两次 BGM）。\n'
          + `   b. 再调 \`heightlab_motion_package(action="render", master_path="<干净母版绝对路径>", quality="preview", output_dir=原目录/pilot_packaged${brollEnabled && brollAssets.length > 0 ? `, broll_assets=${JSON.stringify(brollAssets.map(b => ({ source: b.image, label: b.label, keywords: [b.label] })))}` : ''}, script=${JSON.stringify(buildKouboMotionScript({
            copy: copyDraft.replace(/\s*\n\s*/g, '，').trim().slice(0, 24),
            durationSec: 5,
            styleId: subStyleId,
            ratio,
            brand: deriveBrandBadge(topic, persona),
          }))})\` 渲染「${activeMotionStyle.name}」动效试演片。`
          + '   ⛔ 若你自行改写 script.captions，必须按完整语义短句切分（每句 4–12 字），⛔ 禁止从词中间切开（如「抹/平了」「Age/nt」），时间轴交给引擎离线听音对齐。'
        : '',
      '5. 把 **heightlab_motion_package 输出的动效包装试演片**调 `workflow_stage(template=口播视频, stage=生成, status=wait_user, pilot_video="<包装后试演视频绝对路径>", pilot_clean="<第4a步无字幕干净母版绝对路径>")` 回传；⛔ 不要回传 deliverable，⛔ 不要回退成裸片或手写 ASS 字幕。',
    ].filter(Boolean).join('\n')
    try {
      await flushWizardDraft()
      await fetch('/hl/wizard-task', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: '口播视频 · 5秒试演', prompt: task }),
      })
    } catch { /* 宿主不在线 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「口播视频 · 5秒试演」继续，只生成第 1 段 5 秒。' },
    }))
    window.setTimeout(() => { setPilotBusy(false) }, 300_000)
  }

  /** ⭐O352 单一放行判定：凡生图必过闸，未确认/未选齐 → 「下一步」禁用。 */
  const canAdvanceFromImages = (target: Screen): boolean => {
    if (target === 'scene') {
      /* ⭐O534：预置场景也必须先「生成 3 张基准图并选中 1 张」才能下一步——
       * 与 dispatchStoryboard 的 hasSceneBase 门禁同口径（旧实现此处恒 true，
       * 用户跳到分镜屏点生成才被报「还没有生成场景图」，白跳一步）。
       * ⚠️ 场景屏不适用（不要人物）时直接放行——否则 ready 屏的放行按钮会被误禁。 */
      if (!isApplicable('scene')) return true
      if (bgMode === 'preset') return sceneImagePath !== ''
      if (bgMode === 'upload') return bgUploadedPath !== ''
      if (bgMode === 'custom') return bgCustom.trim().length >= 4 && sceneImagePath !== '' && sceneCandidates.length >= 3
      if (bgMode === 'reference') return bgRefPath !== '' && sceneImagePath !== '' && sceneCandidates.length >= 3
    }
    if (target === 'storyboard') {
      return segCount > 0 && storyboardConfirmed.length === segCount
        && Array.from({ length: segCount }, (_, i) => i + 1).every(n => storyboardImages.some(x => x.segment === n))
    }
    return true
  }

  const [deliverable, setDeliverable] = useState<string | null>(null)
  const [failureNote, setFailureNote] = useState('')
  const [visited, setVisited] = useState<Screen[]>(['topic'])
  const [busy, setBusy] = useState(false)
  /* ⭐O326：付费闸的显式确认（防"一路点下一步"误扣费，真机实测过）。
   * ⛔ 不持久化、不进快照：每次进 ready 屏都必须重新勾选——
   *    "上次确认过"绝不能当作"这次也同意花钱"。 */
  const [readyConfirmed, setReadyConfirmed] = useState(false)
  const [hydrated, setHydrated] = useState(false)
  const [wfStage, setWfStage] = useState('')
  const [wfDetail, setWfDetail] = useState('')
  /* ⭐O344：工作流原始 status（done/wait_user/start/blocked）。
   * `wait_user` 时结果页顶部显示「模型已交出成片，但有一件事等你定」。 */
  const [wfStatus, setWfStatus] = useState('')
  /* 用户在本会话里已点过「确认完成」（不持久化：重新派发时重置）。 */
  const [ackWaitUser, setAckWaitUser] = useState(false)

  /** 派发时刻（轮询时间窗；重试必须刷新——O175cm）。 */
  const dispatchTimeRef = useRef(0)
  const dispatchedRef = useRef<'plan' | 'generate' | null>(null)
  /* ⭐O266（2026-12-04 用户拍板「只是点开没启动对话就不算，点了退出还保存状态是错误的」）：
   * 派发标记的 state 镜像 —— useWizardSnapshot 的落盘门槛要用它，
   * 而 ref 置位不触发重渲染，必须 state。与复刻向导 O265 同构。 */
  const [dispatched, setDispatched] = useState<'plan' | 'generate' | null>(null)
  const restoredRef = useRef(false)

  const goNext = (s: Screen): void => {
    /* ⭐O326：离开付费闸就清掉确认勾选——"上次确认过"不等于"这次也同意花钱"。 */
    if (s !== 'ready') setReadyConfirmed(false)
    setScreen(s)
    setProgressScreen(s)
    setVisited(v => (v.includes(s) ? v : [...v, s]))
  }
  const goLook = (s: Screen): void => {
    if (s !== 'ready') setReadyConfirmed(false)
    setScreen(s)
  }

  /* ⭐⭐⭐O321 重排（2026-12-08 用户质问「不是说好了一页只能是一个分类的选项吗？
   * 为什么有的一页有好几类？」）——**每一屏只问一件事**。
   *
   * ## 之前违反了规范（我犯的错）
   * 规范（`2026-12-05-模板向导UI规范.md` §一 + O297）：**标准模式一屏一个输入**，
   * 用户原话「人是很笨的，内容多了就会觉得乱，就不想做做了」。
   * 我第一版把三类塞进一屏（写法+人设+时长 / 形象+背景+服装 / 音色+语气+语速），
   * 那是**三个决策挤在一屏**，必须拆开。
   *
   * ## 定稿：**10 步**（先 13 → 10 → O323 拆场景屏得 9 → O326 顺序重构 + 付费闸得 10）
   *
   * ## ⭐⭐⭐O326（2026-12-08 用户令「顺序很重要，什么时候出文案、什么时候做选择都很重要。
   * 我记得用户一开始是希望先看到文案再做后续选择的」）
   *
   * 用户是对标罗根看出来的，我也核实了：**罗根文案在 S4→S5（选完写法/人设就出稿），
   * 之后才是声音/形象/背景/剪辑/封面**。而我们原来把「确认文案」放在第 8 步，
   * 前面 6 步全是盲选（用户还没看到稿子就要定形象、场景、调性、声音）。
   *
   * ### 为什么罗根的顺序是对的（产业逻辑，不是抄）
   *   · 文案是**下游全部输入的源**：配音念它、口型对它、字幕出它、封面标题提炼它。
   *   · 改文案**零成本**（纯文本），改视频**要重扣费**渲染。
   *     ⇒ 便宜的决策前置、贵的执行后置，才是正确成本顺序。
   *   · 先给一版稿子，用户看到实质内容才有耐心去调声音/形象/背景。
   *
   * ### 新顺序
   *   ① topic    讲什么
   *   ② style    怎么写（5 种写法 + 口吻）
   *   ③ duration 做多长（决定字数，硬约束；含自定义秒数）
   *   ④ specs    确认文案 ← **前移**（此屏主按钮改为「下一步」，不再扣费）
   *   ⑤ figure   谁来讲（只放形象档 + 人物资产）
   *   ⑥ scene    在哪讲（场景 3 来源 + 服装 3 来源）
   *   ⑦ mood     什么调性（20 种风格）
   *   ⑧ voice    什么声音（音色 + 11 语气 + 语速滑杆）
   *   ⑨ ready    开拍确认 ← **新增付费闸**（只读汇总 + 唯一扣费入口）
   *   ⑩ result   结果（含封面）
   *
   * ### ⛔ 为什么必须新增 `ready` 屏（不能只挪顺序）
   * 旧实现里「开始生成」这个**扣费动作**长在 specs 屏上。顺序前移后如果不动它，
   * 用户会在「还没选形象/场景/调性/声音」的时候就被扣费生成视频 —— 严重错误。
   * ⇒ 扣费闸必须独立成一屏，且**恒在末位**（不受 voice/scene 条件隐藏影响）。
   *
   * ### ⛔ 保留与罗根的有意差异
   * 我们保留**时长前置**（罗根没有时长选项，它是文案长度的派生结果）。
   * 原因：带货/口播要投特定广告位时长，时长是硬约束，必须写稿前就定。
   *
   * ## 合并的判据（与"混装"的本质区别）
   * 同屏选项是否共同回答**同一个问句**？
   *   · ② 写法 + 口吻 → 是（这篇稿子以什么姿态写出来）
   *   · ⑥ 场景 + 衣服 → 是（人到什么环境里、穿什么）
   *   · ⑧ 音色 + 语气 + 语速 → 是（这句话怎么说出来）
   * ⛔ 反例：把"声音"和"调性"合一起 → 一个听觉一个视觉 → 必须分开。
   *
   * ## 三个动态条件（条件屏不适用时**整屏消失**，不是灰掉）
   *   · `voice` 屏 → 当 figure==='asset' 且已选人物资产时消失
   *     （爆款复刻 O176g 既有规范：人物资产自带声音，不再让用户选声音）
   *   · `scene` 屏 → 当 figure==='none' 时整屏消失（场景是给人待的）
   *
   * ## 为什么用 BASE_ORDER + filter 而不是写死
   * 用户回退改「不要人物」后，相关屏/块必须**从导航条消失**（否则出现
   * 点进去是空屏的死步）。所以 ORDER 必须动态计算，
   * 且 goNext 要能**跳过不适用屏**（见 nextFrom）。
   * ⛔ 不要改回写死数组——那会让条件屏变成死步。 */
  /* ⭐O530：13 步 → 8 步（一屏一个核心任务，去掉重复的写法/调性/语气/声音/动效独立屏） */
  const BASE_ORDER: Screen[] = [
    'topic', 'specs', 'figure', 'scene', 'storyboard', 'pilot', 'ready', 'result',
  ]
  const isApplicable = (s: Screen): boolean => {
    /* ⛔⛔ 爆款复刻既有规范（O176g，用户本次再次强调）：
     * 「选了自带声音的人物资产 → 声音由人物自带，后面不要再让用户选声音」。
     * 判定 = figure==='asset'（用我的形象/人物资产，自带音色）
     *   → voice 屏整屏消失（不只是灰掉）。
     * 「可选=不出现」的正确形态：不是"出现了能跳过"，而是**根本不出现**。
     * ⭐O323 N5/N6：两个方向都要成立 ——
     *   用我的形象 + 已选人物资产 → 无声音屏（N5）
     *   不是那个声音（AI 人物 / 不要人物 / 选了档但还没选具体人物）→ 有声音屏（N6） */
    /* ⭐O365（1211 用户纠正「不要选音色，但依然要能控制声音」）：屏永远在，只隐藏音色组。 */
    if (s === 'voice') return true
    /* ⭐O323 N7：场景/服装**不再寄生在「谁来讲」屏**（用户原话：
     * 「那个谁来讲，那个页面只出现他自己单独一页，下面不要加场景和服装，
     *   场景和服装单独他俩在一页」）。
     * 「不要人物」时仍整屏消失（场景是给人待的、服装是给人穿的）。 */
    if (s === 'scene') return figure !== 'none'
    return true
  }
  const ORDER: Screen[] = BASE_ORDER.filter(isApplicable)
  /** 从当前屏往后找**第一个适用的**下一屏（跳条件屏）。 */
  const nextFrom = (cur: Screen, from: Screen[] = BASE_ORDER): Screen => {
    const i = from.indexOf(cur)
    for (let j = i + 1; j < from.length; j++) {
      const cand = from[j]
      if (cand !== undefined && isApplicable(cand)) return cand
    }
    return 'result'
  }
  /** 从当前屏往前找**第一个适用的**上一屏（跳条件屏）。 */
  const prevFrom = (cur: Screen, from: Screen[] = BASE_ORDER): Screen => {
    const i = from.indexOf(cur)
    for (let j = i - 1; j >= 0; j--) {
      const cand = from[j]
      if (cand !== undefined && isApplicable(cand)) return cand
    }
    return 'topic'
  }
  const navSeq: Screen[] = [...ORDER]
  const navIdx = navSeq.indexOf(screen)
  /* 回看时在步数旁标出来（真实进度没倒退）。 */
  const isLookingBack = screen !== progressScreen
  const walkedAll = ORDER.every(s => visited.includes(s))
  const totalSteps = walkedAll ? navSeq.length : ORDER.length
  const stepLabel = navIdx >= 0
    ? `第 ${String(navIdx + 1)} 步 · 共 ${String(totalSteps)} 步${isLookingBack ? ' · 回看中' : ''}`
    : ''

  /* ── ⭐O497：人物资产变更（形象定制新建/删除）→ 立即刷新本向导清单 ── */
  useEffect(() => {
    const onChanged = (): void => { setCharactersVersion(v => v + 1) }
    window.addEventListener('hl:characters-changed', onChanged)
    return () => window.removeEventListener('hl:characters-changed', onChanged)
  }, [])

  /* ── O227：进入 asset 档时加载资产清单（每次进入都读最新，不再缓存旧清单） ── */
  useEffect(() => {
    if (figure !== 'asset') return
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch('/hl/characters')
        if (!res.ok) return
        const j = (await res.json()) as { items?: Array<Record<string, unknown>> }
        const rows: CharacterPick[] = []
        for (const it of j.items ?? []) {
          const ref = String(it.character_reference ?? '')
          if (ref === '') continue
          const frames = Array.isArray(it.frame_urls)
            ? (it.frame_urls as unknown[]).filter((u): u is string => typeof u === 'string' && /^https?:\/\//.test(u))
            : []
          /* O426：三视图（/characters 返回 turnaround_url，ready 时才有值） */
          const turnaroundUrl = typeof it.turnaround_url === 'string' && /^https?:\/\//.test(it.turnaround_url) ? it.turnaround_url : ''
          const videoUrl = typeof it.video_url === 'string' && /^https?:\/\//.test(it.video_url) ? it.video_url : ''
          const audioUrl = typeof it.audio_url === 'string' && /^https?:\/\//.test(it.audio_url) ? it.audio_url : ''
          /* 一条都没有 = 对生成没用，列出来只会让用户选到空项 */
          if (frames.length === 0 && videoUrl === '') continue
          rows.push({ ref, name: String(it.name ?? '') || '未命名人物', videoUrl, audioUrl, frameUrls: frames.slice(0, 3), turnaroundUrl })
        }
        if (!cancelled) setCharacterList(rows)
      } catch { /* 静默：清单拿不到不影响「AI 生成人物 / 不要人物」这两档 */ }
      finally { if (!cancelled) setCharacterLoaded(true) }
    })()
    return () => { cancelled = true }
  }, [figure, charactersVersion])

  useEffect(() => {
    if (voice !== 'asset' || voiceList.length > 0) return
    void (async () => {
      try {
        /* ⭐O402：合并独立克隆音色 + 人物资产原声（形象定制里的声音也能选） */
        const combined = await fetchCombinedVoices()
        setVoiceList(combined.map(v => ({
          ref: v.ref, name: v.name,
          ...(v.audioUrl !== undefined ? { audioUrl: v.audioUrl } : {}),
        })))
      } catch { /* 静默 */ }
      finally { setVoiceLoaded(true) }
    })()
  }, [voice, voiceList.length])

  const shell = (children: ReactNode): ReactNode => (
    <WizardShell
      navSeq={navSeq}
      navIdx={navIdx}
      reached={visited}
      labels={LABELS}
      stepLabel={stepLabel}
      onLook={goLook}
      classNames={{
        shell: css.wizShell, top: css.wizTop, navGroup: css.wizNavGroup,
        navArrow: css.wizNavArrow, navArrowOff: css.wizNavArrowOff,
        stepLabel: css.wizStepLabel, stepDots: css.wizStepDots,
        stepDot: css.wizStepDot, stepDotDone: css.wizStepDotDone, stepDotOn: css.wizStepDotOn,
      }}
    >
      {children}
    </WizardShell>
  )

  /* 类名已 grep 核对 console.module.css 真实存在（⛔ 不许凭印象写）。 */
  const primaryBtn = (label: string, disabled: boolean, onClick: () => void): ReactNode => (
    <button
      type="button"
      className={`${css.wizBtn} ${css.wizBtnPrimary} ${disabled ? css.wizBtnDisabled : ''}`}
      disabled={disabled}
      onClick={onClick}
    >{label}</button>
  )
  const ghostBtn = (label: string, onClick: () => void): ReactNode => (
    <button type="button" className={`${css.wizBtn} ${css.wizBtnGhost}`} onClick={onClick}>{label}</button>
  )
  const BOX = { border: '1px dashed rgba(0,0,0,0.18)', borderRadius: 14, padding: '12px 14px' } as const
  const INP = { width: '100%', border: 'none', outline: 'none', background: 'transparent', fontSize: 14 } as const
  /* ⭐O323 N3/N4：人物/音色卡片的内层排版（缩略图 + 两行文字）。
   * ⛔ 只在卡片内用，不改 `.wizChoice` 本体（那是所有向导屏共用的）。 */
  const PICKROW = { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, width: '100%' } as const
  const PICKCOL = { display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, textAlign: 'left' } as const
  const PICKTHUMB = {
    width: 34, height: 34, borderRadius: 10, objectFit: 'cover',
    display: 'block', flex: '0 0 auto', background: 'rgba(127,127,127,.12)',
  } as const
  /* ⭐O324 语速滑杆：灰底圆角卡（与 wizChoice 同一套视觉语言，但不占两列网格）。
   * ⛔ 不用 wizChoices 两列网格——单个滑杆跨两列会显得空旷，
   *    而且滑杆需要整行宽度才拖得准。 */
  const SPEED_WRAP = {
    padding: '12px 16px 10px', borderRadius: 14,
    background: 'rgba(127,127,127,0.07)',
  } as const
  const SPEED_HEAD = {
    display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 8,
  } as const
  const SPEED_VAL = {
    fontSize: 20, fontWeight: 700, color: 'var(--dsw-alias-text-primary, #111)',
    fontVariantNumeric: 'tabular-nums',
  } as const
  const SPEED_META = { fontSize: 12, color: '#8a9097' } as const
  const SPEED_RANGE = {
    width: '100%', display: 'block', accentColor: '#111', cursor: 'pointer',
  } as const
  const SPEED_SCALE = {
    display: 'flex', justifyContent: 'space-between',
    fontSize: 11, color: '#8a9097', marginTop: 2,
  } as const

  /* ══ 挂载恢复（快照 → workflow-state 二级兜底）══ */
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        if (sessionId === '') { setHydrated(true); return }
        /* ⭐O539：首页点模板卡 = 全新状态，不恢复该会话历史快照（仅点对话才恢复）。 */
        if (freshEntry === true) { setHydrated(true); return }
        const res = await fetch(`/hl/console-state?session=${encodeURIComponent(sessionId)}`)
        const j = (await res.json()) as {
          draft?: Record<string, unknown> | null
          workflow?: { template?: string; stage?: string; status?: string; detail?: string; deliverable?: unknown } | null
        }
        const snap = ((j.draft ?? {}) as { hlKouboWizard?: KouboSnapshot }).hlKouboWizard
        if (!alive) return
        const wf = j.workflow ?? null
        const wfIsOurs = typeof wf?.template === 'string' && /口播/.test(wf.template)

        if (snap === undefined || snap.v !== SNAP_VERSION) {
          if (wfIsOurs) {
            const stage = typeof wf?.stage === 'string' ? wf.stage : ''
            const status = typeof wf?.status === 'string' ? wf.status : ''
            const d = (wf as { deliverable?: unknown }).deliverable
            if (typeof d === 'string' && d !== '') setDeliverable(d)
            if (typeof wf?.detail === 'string') setWfDetail(wf.detail)
            setWfStage(stage)
            setWfStatus(status)
            const done = isDeliverableReady({ status, deliverable: d })
            const target: Screen = done ? 'result' : 'specs'
            setScreen(target)
            setProgressScreen(target)
            setVisited(v => (v.includes(target) ? v : [...v, target]))
          }
          setHydrated(true)
          return
        }

        restoredRef.current = true
        if (typeof snap.topic === 'string') setTopic(snap.topic)
        if (FIGURES.some(x => x.id === snap.figure)) setFigure(snap.figure)
        if (VOICES.some(x => x.id === snap.voice)) setVoice(snap.voice)
        /* O227：资产选择也要跟着快照走，否则刷新/回退一步就丢了，
         * 用户得重选，而"下一步"又会被拦住 → 看起来像卡死。 */
        if (snap.characterAsset !== undefined && snap.characterAsset !== null) setCharacterAsset(snap.characterAsset)
        if (snap.characterRefMode === 'face-only' || snap.characterRefMode === 'motion') setCharacterRefMode(snap.characterRefMode)
        if (typeof snap.characterAction === 'string') setCharacterAction(snap.characterAction)
        if (isKouboPresentationChoice(snap.presentationStyle)) setPresentationStyle(snap.presentationStyle)
        if (snap.voiceAsset !== undefined && snap.voiceAsset !== null) setVoiceAsset(snap.voiceAsset)
        /* ⭐O323 N1：duration 现在可能是 'custom'（v3 起），旧快照只有 15/30/60。 */
        if (snap.duration === CUSTOM_DURATION_ID || DURATIONS.some(x => x.id === snap.duration)) setDuration(snap.duration)
        if (typeof snap.customSeconds === 'string') setCustomSeconds(snap.customSeconds)
        if (isVideoRatio(snap.ratio)) setRatio(snap.ratio as AspectRatioId)
        if (snap.resolution === '480P' || snap.resolution === '768P' || snap.resolution === '1080P' || snap.resolution === '2K') setResolution(snap.resolution)
        if (typeof snap.voiceLanguage === 'string') setVoiceLanguage(snap.voiceLanguage)
        /* ⭐O321：新增字段的恢复。全部可选 —— 旧快照缺这些字段时保持默认值。 */
        if (WRITE_STYLES.some(x => x.id === snap.writeStyle)) setWriteStyle(snap.writeStyle as WriteStyleId)
        if (typeof snap.persona === 'string') setPersona(snap.persona)
        if (typeof snap.sourceTitle === 'string') setSourceTitle(snap.sourceTitle)
        if (snap.copyMode === 'remix' || snap.copyMode === 'original') setCopyMode(snap.copyMode)
        if (typeof snap.copyFromUser === 'boolean') setCopyFromUser(snap.copyFromUser)
        if (MOODS.some(x => x.id === snap.mood)) setMood(snap.mood as MoodId)
        if (TONES.some(x => x.id === snap.tone)) setTone(snap.tone as ToneId)
        if (typeof snap.bgmTrack === 'string') setBgmTrack(snap.bgmTrack)
        if (typeof snap.bgmUploadPath === 'string') setBgmUploadPath(snap.bgmUploadPath)
        if (typeof snap.bgmUploadName === 'string') setBgmUploadName(snap.bgmUploadName)
        /* ⭐O324：旧快照 speed 是 'slow'/'normal'/'fast' 字符串，新代码是数字。
         * 必须做一次迁移，否则老用户的历史快照一恢复就把 speed 变成 NaN
         * （滑杆 value=NaN = React 警告 + 数字显示不出来）。 */
        if (typeof snap.speed === 'number' && Number.isFinite(snap.speed)
          && snap.speed >= SPEED_MIN && snap.speed <= SPEED_MAX) {
          setSpeed(snap.speed)
        } else if (typeof snap.speed === 'string') {
          const legacy: Record<string, number> = { slow: 0.9, normal: 1, fast: 1.15 }
          const migrated = legacy[snap.speed]
          if (migrated !== undefined) setSpeed(migrated)
        }
        if (snap.bgMode === 'preset' || snap.bgMode === 'upload' || snap.bgMode === 'custom' || snap.bgMode === 'reference') setBgMode(snap.bgMode)
        if (typeof snap.bgRefPath === 'string') setBgRefPath(snap.bgRefPath)
        if (typeof snap.bgRefName === 'string') setBgRefName(snap.bgRefName)
        if (snap.entryDesign !== undefined && typeof snap.entryDesign === 'object') setEntryDesign({ ...DEFAULT_ENTRY_DESIGN, ...snap.entryDesign })
        if (typeof snap.sceneImagePath === 'string') setSceneImagePath(snap.sceneImagePath)
        if (Array.isArray(snap.storyboardImages)) setStoryboardImages(snap.storyboardImages)
        if (typeof snap.storyboardSheet === 'string') setStoryboardSheet(snap.storyboardSheet)
        if (Array.isArray(snap.storyboardConfirmed)) setStoryboardConfirmed(snap.storyboardConfirmed)
        if (typeof snap.subStyleId === 'string' && snap.subStyleId !== '') setSubStyleId(snap.subStyleId)
        if (typeof snap.pilotCleanPath === 'string') setPilotCleanPath(snap.pilotCleanPath)
        if (typeof snap.outfitTaUrl === 'string') setOutfitTaUrl(snap.outfitTaUrl)
        if (Array.isArray(snap.brollAssets)) setBrollAssets(snap.brollAssets)
        if (typeof snap.brollEnabled === 'boolean') setBrollEnabled(snap.brollEnabled)
        if (snap.motionTune !== undefined && typeof snap.motionTune === 'object') {
          setMotionTune({
            offsetY: typeof snap.motionTune.offsetY === 'number' ? snap.motionTune.offsetY : 0,
            scale: typeof snap.motionTune.scale === 'number' ? snap.motionTune.scale : 1,
            accent: typeof snap.motionTune.accent === 'string' ? snap.motionTune.accent : '',
          })
        }
        if (typeof snap.bgUploadedPath === 'string') setBgUploadedPath(snap.bgUploadedPath)
        if (typeof snap.bgUploadName === 'string') setBgUploadName(snap.bgUploadName)
        if (snap.clothingMode === 'preset' || snap.clothingMode === 'upload' || snap.clothingMode === 'custom') setClothingMode(snap.clothingMode)
        if (typeof snap.clothingUploadedPath === 'string') setClothingUploadedPath(snap.clothingUploadedPath)
        if (typeof snap.clothingUploadName === 'string') setClothingUploadName(snap.clothingUploadName)
        if (BG_PRESETS.some(x => x.id === snap.bgPreset)) setBgPreset(snap.bgPreset as BgPresetId)
        if (typeof snap.bgCustom === 'string') setBgCustom(snap.bgCustom)
        if (typeof snap.clothing === 'string') setClothing(snap.clothing)
        /* ⭐O328：封面风格恢复（不在 COVER_STYLES 里的值忽略，回落默认档） */
        if (COVER_STYLES.some(x => x.id === snap.coverStyle)) setCoverStyle(snap.coverStyle as CoverStyleId)
        if (typeof snap.copyDraft === 'string') setCopyDraft(snap.copyDraft)
        if (typeof snap.deliverable === 'string') setDeliverable(snap.deliverable)
        /* ⭐O344（A2）：**有 deliverable 则直接落结果页**。
         * 原逻辑把 `generating` 当瞬时屏 → 回退 visited 末位 = `ready`（付费闸），
         * 刷新后用户以为又要扣一次费，明明成片已经在磁盘上了。 */
        if (typeof snap.deliverable === 'string' && snap.deliverable.trim() !== '') {
          setWfStatus(prev => (prev === '' ? 'done' : prev))
          setScreen('result')
          setProgressScreen('result')
          setVisited(v => (v.includes('result') ? v : [...v, 'result']))
          setHydrated(true)
          return
        }
        if (typeof snap.failureNote === 'string') setFailureNote(snap.failureNote)
        if (Array.isArray(snap.visited)) {
          setVisited(snap.visited.filter((s): s is Screen => ORDER.includes(s) || TRANSIENT.includes(s)))
        }
        /* ⭐⭐O326：恢复时**必须校验屏号仍在新 ORDER 里**。
         *
         * ## 原实现的漏洞（顺序重构后被放大）
         * 旧代码只判 `TRANSIENT.includes` —— 只要不是瞬时屏就直接 setScreen。
         * 后果：屏号若已不在 BASE_ORDER（比如将来再调顺序、或旧的 specs 屏），
         * `navIdx = -1` → 步数标签为空、两个箭头全禁用、没有高亮圆点，
         * 用户落在一个"没有导航的孤岛屏"上（能操作但不知道自己在第几步）。
         *
         * ## 修法
         *   ① 瞬时屏 → 回 visited 里最后一个**有效**屏
         *   ② 非瞬时屏但不在 ORDER → 同样回退到 visited 里最后一个有效屏
         *   ③ 全都没有 → 'topic'（从第一步开始，绝不落到死屏） */
        const validVisited = Array.isArray(snap.visited)
          ? snap.visited.filter((sc): sc is Screen => ORDER.includes(sc))
          : []
        const legacyScreenMap: Partial<Record<Screen, Screen>> = { style: 'topic', duration: 'topic', mood: 'scene', voice: 'scene', motion: 'ready' }
        const mappedSnapScreen = legacyScreenMap[snap.screen] ?? snap.screen
        const candidate = TRANSIENT.includes(mappedSnapScreen) || !ORDER.includes(mappedSnapScreen)
          ? (validVisited.at(-1) ?? 'topic')
          : mappedSnapScreen
        /* 再校验一次适用性（例如 voice 屏在「人物自带声音」下不适用） */
        const restored = isApplicable(candidate) ? candidate : (validVisited.at(-1) ?? 'topic')
        /* ⭐O344：工作流状态里若已有成片（含 wait_user），恢复时优先落结果页，
         * 不落回 ready 付费闸。 */
        if (wfIsOurs && wf !== null) {
          const wfStatus = typeof wf.status === 'string' ? wf.status : ''
          if (wfStatus !== '') setWfStatus(wfStatus)
          if (typeof wf.detail === 'string') setWfDetail(wf.detail)
          if (isDeliverableReady({ status: wfStatus, deliverable: wf.deliverable })) {
            setDeliverable((wf.deliverable as string).trim())
            setScreen('result')
            setProgressScreen('result')
            setVisited(v => (v.includes('result') ? v : [...v, 'result']))
            return
          }
        }
        setScreen(restored)
        setProgressScreen(restored)
      } catch { /* ignore: 宿主未就绪/无快照 → 从第 1 步开始（预期路径） */ }
      if (alive) setHydrated(true)
    })()
    return () => { alive = false }
  }, [sessionId, freshEntry])

  /* ══ 快照落盘（骨架统一实现：去抖 + 精确 session + draft 包装）══ */
  const snapshot: Record<string, unknown> = {
    hlKouboWizard: {
      v: SNAP_VERSION, screen, topic, figure, voice, characterAsset, voiceAsset, duration, copyDraft, deliverable, failureNote, visited,
      /* ⭐O323：自定义秒数（duration==='custom' 时才有意义） */
      customSeconds, ratio, resolution, voiceLanguage, characterRefMode, characterAction, presentationStyle,
      /* ⭐O321 新增（第 ②/④/⑤/③ 步） */
      writeStyle, persona, sourceTitle, copyMode, mood, tone, speed, bgMode, bgPreset, bgCustom, clothing,
      bgmTrack, bgmUploadPath, bgmUploadName,
      bgUploadedPath, bgUploadName, clothingMode, clothingUploadedPath, clothingUploadName,
      /* ⭐O328：封面风格随快照走（换会话回来不丢选择） */
      coverStyle,
      bgRefPath, bgRefName, entryDesign, sceneImagePath, storyboardImages, storyboardSheet, storyboardConfirmed,
      subStyleId, pilotCleanPath, motionTune, outfitTaUrl, brollAssets, brollEnabled,
    } satisfies KouboSnapshot,
  }
  /* ⭐O372：任何生图/生视频派发前**同步强制落盘**当前选择快照（不等防抖、不要求先跑过文案），
   * 确保工具层 readKouboWizardSelection 永远能读到用户此刻真正选中的形象/场景/服装。 */
  const flushWizardDraft = async (): Promise<void> => {
    try {
      await fetch('/hl/console-draft', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, draft: snapshot }),
      })
    } catch { /* 宿主不在线时工具层仍有 video-pref 兜底 */ }
  }
  useWizardSnapshot(sessionId, snapshot,
    /* O266：派发过（对话真实运行过）才落盘 —— 只点开向导不启动对话不记录，
     * 否则「点了之后退出，它还保存状态」（用户 1204 原话，判定为错误）。 */
    hydrated && dispatched !== null)

  /* ══ 卡死兜底（双分支，绝不永久卡死）══ */
  const [stalled, setStalled] = useState<'idle' | 'timeout' | null>(null)
  useEffect(() => {
    if (screen !== 'planning' && screen !== 'generating') { setStalled(null); return }
    let seenRunning = false
    let idleSince = 0
    const t0 = Date.now()
    const iv = window.setInterval(() => {
      const running = document.querySelector('[data-chat-running]') !== null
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

  /* ══ 轮询（planning 读 copy_draft；generating 读 deliverable；result/封面屏读 poster_sets）══
   *
   * 🔴O330（2026-12-08 审计发现真缺陷）：原来只轮询 planning/generating 两屏，
   * 且**从不读 poster_sets** → `coverImages` 只在 dispatchCover 里被 `setCoverImages([])`
   * 清空过、**从没被赋过值** → 点「做封面」后界面永远空白，等于这个功能不存在。
   * 修法：把 result 屏（封面屏是它的 overlay）也纳入轮询，并补 poster_sets 解析
   * （与 `ReplicationWizard.tsx:1506-1520` 同一口径，不另造一套）。 */
  useEffect(() => {
    const pollsCover = screen === 'result' || coverScreenOpen
    const pollsImages = screen === 'scene' || screen === 'storyboard' || screen === 'pilot'
    if ((screen !== 'planning' && screen !== 'generating' && !pollsCover && !pollsImages) || sessionId === '') return
    let alive = true
    const tick = async (): Promise<void> => {
      try {
        const res = await fetch(`/hl/workflow-state?session=${encodeURIComponent(sessionId)}`)
        const raw = (await res.json()) as Record<string, unknown>
        const w = (raw.workflow ?? raw) as Record<string, unknown>
        const k = (key: string): unknown => raw[key] ?? w[key]
        if (!alive) return
        const stageNow = typeof k('stage') === 'string' ? String(k('stage')) : ''
        const statusNow = typeof k('status') === 'string' ? String(k('status')) : ''
        const detailNow = typeof k('detail') === 'string' ? String(k('detail')) : ''
        setWfStage(stageNow)
        if (statusNow !== '') setWfStatus(statusNow)
        if (detailNow !== '') setWfDetail(detailNow)

        const draft = k('copy_draft')
        if (typeof draft === 'string' && draft.trim() !== '') {
          setCopyDraft(prev => (prev === draft.trim() ? prev : draft.trim()))
        }
        const pv = k('pilot_video')
        if (typeof pv === 'string' && pv.trim() !== '') {
          setPilotVideo(pv.trim())
          setPilotBusy(false)
        }
        const pc = k('pilot_clean')
        if (typeof pc === 'string' && pc.trim() !== '') setPilotCleanPath(pc.trim())
        const cv = k('copy_versions')
        if (Array.isArray(cv) && cv.length > 0) {
          const list = cv.filter((x): x is { label: string; text: string } => typeof x === 'object' && x !== null
            && typeof (x as Record<string, unknown>).label === 'string' && typeof (x as Record<string, unknown>).text === 'string')
          if (list.length > 0) setCopyVersions(list)
        }
        /* 成片路径——**必须读**，否则结果页永远空（O175ci 教训）；首次拿到时记为无字幕干净母版（O364） */
        const d = k('deliverable')
        if (typeof d === 'string' && d.trim() !== '') {
          if (upgrade2kBusyRef.current && upgrade2kPrevRef.current !== null && d.trim() !== upgrade2kPrevRef.current) {
            upgrade2kBusyRef.current = false
            setUpgrade2kBusy(false)
            setUpgrade2kNote('已提升到 2K 超清（原 768P 保留）。')
            setUpgradedTier('2K')
            upgrade2kPrevRef.current = null
          }
          setDeliverable(d.trim())
          const cm = k('clean_master')
          setCleanMasterPath(prev => (prev === '' ? (typeof cm === 'string' && cm.trim() !== '' ? cm.trim() : d.trim()) : prev))
        }

        /* ⭐O330：封面三组（poster_sets）。这是 `coverImages` 的**唯一生产者**
         * —— 原实现缺这一段，导致封面屏永远空白（真缺陷）。
         * 解析口径与 ReplicationWizard.tsx:1506-1520 完全一致：
         * `[{title, cover, image}]`，只收 image 为非空字符串的项，
         * 再用 /hl/local-media 转成可渲染 URL（裸本地路径在 <img> 里是问号）。 */
        if (pollsCover) {
          const ps = k('poster_sets')
          if (Array.isArray(ps) && ps.length > 0) {
            const urls = ps
              .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
              .map(x => (typeof x.image === 'string' ? x.image.trim() : ''))
              .filter(u => u !== '')
              .map(u => (u.startsWith('http') ? u : `/hl/local-media?path=${encodeURIComponent(u)}`))
            if (urls.length > 0) {
              setCoverImages(prev => (prev.length === urls.length && prev.every((u, i) => u === urls[i]) ? prev : urls))
              setCoverBusy(false)
            }
          }
        }

        /* ⭐O352：场景 3 候选 / 分镜静帧唯一回传通道（image_sets）。 */
        if (pollsImages) {
          const rawSets = k('image_sets')
          if (Array.isArray(rawSets)) {
            const parsed = rawSets
              .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
              .map((x): ImageSetItem | null => {
                const image = typeof x.image === 'string' ? x.image.trim() : ''
                if (image === '') return null
                return {
                  kind: x.kind === 'storyboard' ? 'storyboard' : 'scene',
                  ...(typeof x.segment === 'number' ? { segment: Math.floor(x.segment) } : {}),
                  label: typeof x.label === 'string' ? x.label : '',
                  image,
                }
              })
              .filter((x): x is ImageSetItem => x !== null)
            const scenes = parsed.filter(x => x.kind === 'scene' && x.label !== 'storyboard-sheet')
            const brolls = parsed.filter(x => x.kind === 'broll')
            if (brolls.length > 0) {
              setBrollAssets(brolls.map(x => ({ label: x.label, image: x.image })))
              setBrollBusy(false)
            }
            const sheet = parsed.find(x => x.label === 'storyboard-sheet')
            const boards = parsed
              .filter((x): x is ImageSetItem & { segment: number } => x.kind === 'storyboard' && typeof x.segment === 'number')
              .map(x => ({ segment: x.segment, image: x.image }))
              .sort((a, b) => a.segment - b.segment)
            if (sheet !== undefined) setStoryboardSheet(prev => prev === sheet.image ? prev : sheet.image)
            if (boards.length > 0) {
              setStoryboardImages(prev => (JSON.stringify(prev) === JSON.stringify(boards) ? prev : boards))
              setStoryboardBusy(false)
            }
            if (scenes.length > 0) {
              setSceneCandidates(scenes.map(x => ({ label: x.label, image: x.image })))
              setSceneImagePath((prev) => {
                // 换一批新候选时清掉旧选择；同一批保留用户已选
                const stillThere = scenes.some(x => x.image === prev)
                return stillThere ? prev : ''
              })
              setSceneBusy(false)
            }
          }
        }

        if (statusNow === 'blocked' && alive) {
          setBusy(false)
          setPilotBusy(false)
          setSceneBusy(false)
          setStoryboardBusy(false)
          setBrollBusy(false)
          setFailureNote(userFacingFailureMessage(screen === 'planning' ? 'analyze' : 'generate'))
          goNext('failed')
          return
        }
        if (screen === 'planning' && statusNow === 'done' && draft !== undefined) {
          /* ⭐O527（L3 实测）：稿子回传即解除 busy——此前只 goNext('specs') 不清 busy，
           * 确认文案屏「下一步」要等 dispatchPlan 的 60s 兜底定时器才亮。 */
          setBusy(false)
          goNext('specs')
          return
        }
        /* ⭐O344（A1）：done 或 wait_user 有片都进结果页（不再死等 done）。 */
        if (screen === 'generating' && isDeliverableReady({ status: statusNow, deliverable: d })) {
          setBusy(false)
          goNext('result')
        }
      } catch { /* ignore: 宿主未就绪，下一拍再试 */ }
    }
    void tick()
    const poll = window.setInterval(() => { void tick() }, 3000)
    return () => { alive = false; window.clearInterval(poll) }
  }, [screen, sessionId])

  /* ══ 派发①：生成口播稿（只出文案，不生成画面 → 不扣视频费）══ */
  const dispatchPlan = async (): Promise<void> => {
    setBusy(true)
    setFailureNote('')
    dispatchTimeRef.current = Date.now() - 5000
    dispatchedRef.current = 'plan'
    setDispatched('plan')
    goNext('planning')

    /* ⭐⭐⭐O326：稿子阶段**只用脚本级输入**（topic/style/persona/duration/reference）。
     *
     * ## 为什么必须拆掉 voice/tone/speed 依赖
     * 顺序重构后，`specs`（出稿）跑在「谁来讲/在哪讲/什么调性/什么声音」**之前**
     * —— 那时 voice/tone/speed 还是默认值，读进来只会把默认值写进任务文本，
     * 等于骗模型「用户选了 AI 音色/自然/1.0×」，而用户根本没选过。
     *
     * ## tone/speed 的正确位置
     * 它们是**表演指令**，属于「怎么念」→ 本来就应该在 `dispatchGenerate`
     * （那时用户已选完）下发。罗根也是把情绪/语速放在配音页（文案之后）。
     *
     * ## 字数的处理
     * 稿子阶段按 **1.0×** 算字数（还不知道用户会选什么语速）。
     * `ready` 屏会在语速≠1.0 时显示「成片会比目标时长短/长约 N 秒」的诚实提示，
     * 并给出「回上一步改语速或改字数」的路径——不是默默算错。 */
    const durInfo = resolveDuration(duration, customSeconds, speed, topic)
    const durName = durInfo.name
    const words = durInfo.words
    const styleObj = WRITE_STYLES.find(x => x.id === writeStyle)
    const styleBlock = styleObj === undefined
      ? ''
      : `写法：**${styleObj.no} ${styleObj.name}**（${styleObj.desc}）\n`
        + `　⛔ 必须严格按这个结构骨架写，不许改成通用叙述：${styleObj.skeleton}\n`
        + `　（这个写法最适合：${styleObj.fit}）`
    const personaBlock = persona.trim() === ''
      ? '人设口吻：（未填 → 用中性、像朋友说话的口吻，⛔ 不要编造具体从业年限/服务人数）'
      : `人设口吻：**${persona.trim()}**\n`
        + '　⛔ 必须把这个人设**自然融进正文**（第一人称，讲自己的经历），'
        + '不是只写在开头当标签。同一篇选题换个口吻应当是完全不同的稿子。'
    const remixBlock = sourceTitle === ''
      ? ''
      : copyMode === 'remix'
        ? `⭐参考爆款：《${sourceTitle}》（用户指定**仿写**）\n`
          + '　⛔ 保留原文案的**结构骨架与节奏**，把主体换成用户的主题与产品。'
          + '⛔ 不许照抄原文句子（那是抄袭），只借结构与逻辑。'
        : `⭐参考爆款：《${sourceTitle}》（用户指定**原创**，只借选题）\n`
          + '　⛔ 不要沿用原文结构，只把这个选题当锚点重新创作。'
    /* ⭐O326：tone/speed 已从稿子阶段**移除** —— 它们属于「怎么念」，
     * 在 dispatchGenerate（用户已选完声音后）下发。这里保留变量名注释便于检索：
     * 作者曾在此处拼 toneBlock / speedBlock，顺序重构后不再需要。 */

    /* ⭐⭐O426：用户勾了「直接用我的文案」→ 一个字都不改，只做核算与分段。 */
    const userCopyBlock = copyFromUser && topic.trim() !== ''
      ? [
        '',
        '⭐⭐**用户已明确要求：不要改写文案，直接用他给的原文。**',
        `原文（共 ${String(netCharCount(topic))} 字）：`,
        topic.trim(),
        '',
        '⛔ 上面的原文一个字都不许改、不许润色、不许增删、不许调序。',
        '登记原文（必须第一步就做）：workflow_stage(action=update, template=口播视频, stage=文案, status=start, copy_source="<上面的原文，原样>")，'
            + '然后回传 copy_draft 时系统会逐字核对。',
        '你只需要：① 核算净字数；② 按 5/10/15 秒合法档位分段；③ 通过 workflow_stage 把**原文逐行原样**回传为 copy_draft。',
        'copy_versions 只放一份，label 写「用户原文」。detail 写「原文 N 字，分 M 段」。',
      ].join('\n')
      : ''
    const text = [
      '【模板创作任务】口播视频 · 生成口播稿',
      '（执行前先读章程 skill：`heightlab-agent-koubo`。读不到就如实说明，不要凭猜测执行）',
      '',
      `讲什么：${topic.trim() !== '' ? topic.trim() : '（未填，请按产品/主题推断）'}`,
      `总时长：**${durName}**`,
      ...(copyFromUser ? [] : [styleBlock, personaBlock, remixBlock]),
      userCopyBlock,
      '',
      '执行要求（这一步**只出口播稿，禁止生成任何画面/视频，禁止扣费调用**）：',
      /* 口播专有硬约束 A：字数按时长换算 */
      `1. ⛔**必须先算字数再写**：${durName} 的口播稿必须落在 **${words} 字**（中文字符，不含标点）。`
        + '写多了会出现「话没说完画面就结束」，写少了会「说完还剩几秒静音」。',
      '2. 口播要**像人说话，不像广告词**：可以有停顿、轻微犹豫、'
        + '「说实话」「我一开始也不信」「结果还真有点意外」。'
        + '⛔ 禁止「本产品采用先进技术」「赋能」「打造极致体验」这类品牌宣传腔；'
        + '⛔ 不要每句字数一样（那是念稿不是说话）。',
      '3. 产出 **3 个版本**：① 短版（按单段时长）② 完整版（按总时长）③ 更像素人的口语版。'
        + '三个版本都要标出字数。',
      '4. 每镜台词控制在 **40 字以内**（编译器硬上限；超 40 字或一镜含多句都会被拒）——单句尽量短、自然换气。',
      '5. ⭐**必须调 `workflow_stage` 把口播稿回传**（这是右侧读取的唯一通道）：'
        + '`workflow_stage(action=update, template=口播视频, stage=文案, status=done, '
        + 'copy_draft="<完整版口播稿，逐行>", copy_versions=[{label:"短版",text:"..."},{label:"完整版",text:"..."},{label:"素人口语版",text:"..."}], detail="<三个版本各多少字>")`'
        + '——不调这一步，右侧确认页永远是空的，用户点不了「开始生成」。',
      '6. 对话里只给一句人话摘要（多少字、大概讲什么），⛔ 不要把三版全文都贴进对话。',
    ].filter(Boolean).join('\n')

    try {
      await fetch('/hl/wizard-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: '口播视频 · 生成口播稿', prompt: text }),
      })
    } catch { /* 宿主不在线：仍发人话，模型会缺上下文 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「口播视频 · 生成口播稿」继续（任务参数已由右侧创作控制台下发）。' },
    }))
    window.setTimeout(() => setBusy(false), 60_000)
  }

  /* ══ 派发②：开始生成（含用户改过的稿）══ */
  const dispatchGenerate = async (userRegenerate = false): Promise<void> => {
    setBusy(true)
    setFailureNote('')
    dispatchTimeRef.current = Date.now() - 5000
    dispatchedRef.current = 'generate'
    setDispatched('generate')
    setDeliverable(null)
    setCleanMasterPath('')
    setAckWaitUser(false)
    goNext('generating')

    const { name: durName } = resolveDuration(duration, customSeconds, speed, topic)
    const figName = FIGURES.find(f => f.id === figure)?.name ?? figure
    const vcName = VOICES.find(v => v.id === voice)?.name ?? voice
    const toneObj = TONES.find(t => t.id === tone)

    /* 口型与配音只能选一条路（口播专有硬约束 B）：
     * 不要人物 / 不要配音 → 画面只做动作与字幕；
     * 有人物且有配音 → 明确走「后期配音 + 自然嘴型」，不让模型生成原生对白。 */
    /* ⭐⭐⭐O321（1208 用户再次强调既有规范）：**人物资产自带声音**。
     * 爆款复刻的做法（`ReplicationWizard.tsx:941-975`）：
     * 「先看有没有人物资产（它自带形象+声音），再看用户显式选的 voiceMode」
     * 用户原话：「既然他既能用我的声音，又能用我的形象，那我还要原片的音轨干什么？」
     *
     * ⇒ 选了人物资产 → 声音来自人物本身（台词写进 prompt + 传 video_urls/audio_urls），
     *   **不走 voice_studio 单独合成**（那会让口型与声音两条链分开、极易错位）。
     *   这也是 voice 屏在那种情况下整屏不出现的原因。 */
    /* ⭐O530：画面参考模式与声音传输解耦——选了人物原声（charvoice:hlchar-*）时，face-only 也走 H3 原生 audio_urls，不调未接通的 TTS。 */
    const nativeAudioUrl = voice !== 'none' && figure !== 'none'
      ? (voice === 'asset' && voiceAsset?.ref.startsWith('charvoice:') && typeof voiceAsset.audioUrl === 'string' && voiceAsset.audioUrl !== ''
        ? voiceAsset.audioUrl
        : (voice === 'asset' && figure === 'asset' && characterRefMode === 'motion' ? (characterAsset?.audioUrl ?? '') : ''))
      : ''
    const charOwnsVoice = nativeAudioUrl !== ''
    const lipSyncRule = figure === 'none'
      ? '本次**没有人物**：画面只做产品展示与动作，口播全部走后期配音 + 字幕。'
        + '⛔ 不要生成任何人物面部，也不要让画面出现「有人在说话」的暗示。'
      : charOwnsVoice
        ? '本次**人物资产自带声音**：把台词逐字写进每段 prompt（他对着镜头说：「<台词>」），'
          + 'H3 会按人物视频生成对口型画面、并锁定人物音色。'
          + '⛔ **不要去调 voice_studio 单独合成音轨再拼接**（会与口型脱节）；'
          + '⛔ 不要用原片音轨（那是别人的声音）。'
        : voice === 'none'
          ? '本次**不要配音**：画面人物可以有自然说话动作，但⛔不要生成可辨识的对白音频；信息靠字幕承载。'
          : '本次**有人物且有配音**：画面人物**嘴部随台词自然开合**（说话状态），'
            + '声音**全部走后期合成**（`voice_studio`），⛔ 不要让模型生成原生对白音频。'
            + 'prompt 里写「mouth moves naturally as if speaking; audio added in post」。'

    /* ⭐O321：把第 ④ 步调性 + 第 ③ 步背景/服装 写进生成任务文本。
     * 这三项都是**生成前的画面约束**，必须出现在 prompt 里才有用。 */
    const moodObj = MOODS.find(m => m.id === mood)
    const moodBlock = moodObj === undefined
      ? ''
      : `画面调性：**${moodObj.name}**（${moodObj.desc}）\n`
        + '　⛔ 所有分段的画面 prompt 都必须带上这段风格描述（逐字复用，保证跨段一致）：\n'
        + `　「${moodObj.prompt}」`
    const confirmedScenePath = sceneImagePath || (bgMode === 'upload' ? bgUploadedPath : '')
    const bgBlock = figure === 'none'
      ? ''
      : confirmedScenePath !== ''
        ? `场景背景：**用户已确认的场景图**（本地路径 \`${confirmedScenePath}\`）\n`
          + '　⛔ 必须把这张图作为场景参考传入 `heightlab_video_generate` 的 **`image_paths`**；'
          + '⛔ 人物要真实站在该场景里：光影方向、景深、遮挡关系与这张图一致，不是把人物贴在背景上。'
        : bgMode === 'upload'
          ? bgUploadedPath === ''
            ? ''
            : `场景背景：**用户上传的照片**（本地路径 \`${bgUploadedPath}\`）\n`
            + '　⛔ 必须把这张图作为场景参考传入 `heightlab_video_generate` 的 **`image_paths`**；\n'
            + '　⛔ 人物要真实站在该场景里：光影方向、景深、遮挡关系与这张图一致，'
            + '不是把人物贴在背景上。'
          : bgMode === 'custom' && bgCustom.trim() === ''
            ? ''
            : `场景背景：**${bgMode === 'custom' ? bgCustom.trim() : (BG_PRESETS.find(b => b.id === bgPreset)?.name ?? '')}**\n`
            + `　描述：${bgMode === 'custom' ? bgCustom.trim() : (BG_PRESETS.find(b => b.id === bgPreset)?.prompt ?? '')}\n`
            + '　⛔ 人物必须**真实处于该场景中**：光影方向、景深、遮挡关系都要一致，'
            + '⛔ 不是把人物贴在背景上（要有环境光打在人物身上）。'
    const clothingBlock = figure === 'none'
      ? ''
      : clothingMode === 'upload'
        ? clothingUploadedPath === ''
          ? ''
          : `服装：**用户上传的照片**（本地路径 \`${clothingUploadedPath}\`）\n`
            + '　⛔ 必须把这张图作为服装参考传入 `image_paths`；⛔ 跨段不许换衣服。'
        : clothing.trim() === ''
          ? ''
          : `服装：**${clothing.trim()}**（⛔ 跨段不许换衣服）`

    const text = [
      '【模板创作任务】口播视频 · 开始生成',
      '（执行前先读章程 skill：`heightlab-agent-koubo`）',
      '',
      `总时长：**${durName}**｜画幅：**${ratio}**｜出镜：**${figName}**｜声音：**${vcName}**`,
      '（每段调用 `heightlab_video_generate` 时必须显式传 `ratio="' + ratio + '"`，⛔ 不许用工具默认画幅。）',
      `清晰度：**${resolution}**（${resolution === '480P' ? '快速 480P' : resolution === '768P' ? '标清 768P' : resolution === '1080P' ? '高清 1080P' : '超清 2K'}）——每段调用 \`heightlab_video_generate\` 时必须显式传 \`quality="${resolution}"\`。`,
      /* ⭐O570（1219 用户令）：配音语言——模型按所选语言生成/翻译台词与字幕（默认中文）。 */
      voice !== 'none' && voiceLanguage !== 'zh'
        ? `配音语言：**${voiceLanguageLabel(voiceLanguage)}**——台词/口播稿与字幕均按该语言生成或翻译；每段调 \`heightlab_koubo_prompt\` 时传 \`language="${voiceLanguage}"\`，调 \`heightlab_video_generate\` 时传 \`language="${voiceLanguage}"\`；人物/配音按该语言说。`
        : (voice !== 'none' ? '配音语言：中文（默认）' : ''),
      /* ⭐O324：语速是**合成期参数**，必须在生成任务文本里，否则 assemble 拿不到。 */
      voice !== 'none'
        ? `语速：**${speed.toFixed(2)}×**（${speedLabel(speed)}）——真实变速，见下方第 8 条`
        : '',
      moodBlock,
      bgBlock,
      clothingBlock,
      copyDraft.trim() !== '' ? `【确认的口播稿（逐行，必须逐句说出，不改字）】\n${copyDraft.trim()}` : '',
      '',
      '执行要求（严格按顺序）：',
      '1. ⭐**第一个动作**先调 `workflow_stage`（template=口播视频, action=update, stage=生成, status=start, confirmed=true）'
        + '——右侧靠它判断任务真的启动了；漏调=界面只能等 45 秒兜底。',
      /* 口播专有硬约束 B：口型与配音的关系必须一次说清 */
      `2. **口型与配音的关系（口播的核心，别搞错）**：${lipSyncRule}`,
      toneObj !== undefined
        ? `2.1 ⭐**语气硬约束（用户已选「${toneObj.name}」）**：${toneObj.desc}——每段编译器的 micro_expression 与动作设计必须体现这个语气，后期配音/现场表演都要带这个情绪，⛔ 不许一律平铺直叙。`
        : '',
      charOwnsVoice
        ? '3. **声音已由人物资产自带**：⛔ 不要调 `voice_studio`；'
          + (figure === 'asset' && characterRefMode === 'motion'
            ? '把人物资产的 `video_urls`（动作+口型参考）与 `audio_urls`（音色锁定）传给 `heightlab_video_generate`，并传 `character_ref_mode="motion"`；'
            : '按第 4 条走只锁人脸路线：传 `audio_urls=["' + nativeAudioUrl + '"]`、`attach_pref_assets: false`、`attach_pref_voice: true`、`character_ref_mode="face-only"`；')
          + '合成成片时 `heightlab_video_assemble` 必须传 **`voice=segment`**（保留每段自身音轨）。'
        : voice !== 'none'
          ? '3. 声音必须用 `voice_studio` 合成，**全程同一个 voice**（⛔ 一段一个声会被立刻听出来）。'
          + '⛔**禁止用系统 TTS 冒充人声**（macOS say / 系统朗读）。'
          /* ⭐⭐O227：同上——「用我的音色」原来没有 voice_reference，
           * 模型只能走默认音色（用户听出来「不是我的声音」）。 */
          + (voice === 'asset' && voiceAsset !== null
            ? voiceAsset.ref.startsWith('charvoice:') && typeof voiceAsset.audioUrl === 'string' && voiceAsset.audioUrl !== ''
              ? `\n   ${characterVoiceDirective(voiceAsset.name, voiceAsset.audioUrl)}`
              : `\n   ⭐**用户已选定音色「${voiceAsset.name}」**：调 \`voice_studio\` 时`
                + `\`action="synthesize"\` 且 **\`voice_reference="${voiceAsset.ref}"\`**（原样传入，⛔ 不要换成默认音色）。`
            : '')
          : '3. 本次不合成配音，只保留现场声/环境音。',
      figure !== 'none'
        /* ⭐O350（1211 章程对齐）：**有参考资产时禁止编外观**。
         * 原实现让所有段落「重复人物描述（脸型/发型/肤色/年龄）」——
         * 模型看不到图里的真实细节，编了就跟参考图打架（漂移第一元凶）。 */
        ? '4. **人物一致性**：'
          + (figure === 'asset' && characterAsset !== null
            ? (characterRefMode === 'face-only'
              ? '所有段落的 prompt 必须写明「严格保留参考图中人物的面部身份、五官比例与发型，不得重新设计、不得美化、不得补全、不得重绘」，并调 `heightlab_koubo_prompt` 时传 `reference_mode="face-only"`。'
              : '所有段落的 prompt 必须写明「严格保留参考图中人物的面部身份、五官比例、发型发量、肤色与服装版型颜色，不得重新设计、不得美化、不得补全、不得重绘」，并传 `reference_mode="motion"`。')
              + '⛔ 禁止在 prompt 里编造外观描述（如肤色偏白/脸型清瘦/年龄段/发量），编了会与参考图打架。'
            : '所有段落的 prompt 必须**复用同一段人物设定**（脸型/发型/肤色/年龄段/服装），⛔ 换段不许换人。')
          /* ⭐⭐O227（1203 用户实测）：原来这里只写「优先使用资产库里的那个形象
           * 作为参考」——**没有任何具体资产信息**，模型只能猜，等于选了没用。
           * 现在把用户选中的那条人物资产的**公网 URL 显式写出来**，
           * 并明确告诉模型往哪个参数塞（与爆款复刻的逐参数硬令同构）。 */
          + (figure === 'asset' && characterAsset !== null
            ? `\n\n   ⭐**用户已选定人物资产「${characterAsset.name}」**，必须原样使用，⛔ 不要自己造人：`
              + `\n   - 人物参考模式：\`${characterRefMode}\`（调 \`heightlab_video_generate\` 必须显式传 \`character_ref_mode="${characterRefMode}"\`）`
              + (characterRefMode === 'face-only'
                ? `\n   - 参考人脸帧（**必须**传 \`image_urls\`）：${characterAsset.frameUrls.map(u => `\`${u}\``).join('、') || '（⚠️ 该资产暂无关键帧）'}`
                  + (nativeAudioUrl !== ''
                    ? `\n   - 人物原声（H3 原生开口，⛔ 禁止调 voice_studio）：\`audio_urls=["${nativeAudioUrl}"]\`、\`attach_pref_assets: false\`、\`attach_pref_voice: true\`。`
                    : '\n   - ⛔ C1 硬约束：face-only 模式**禁止**传 `video_urls` / `video_paths`，且传 `attach_pref_assets: false`、`attach_pref_voice: false`。')
                  + '\n   - 动作/服装/场景由下方用户指定项决定，⛔ 禁止写「复刻参考视频 / 延续原视频动作 / 保持原姿态」。'
                : (characterAsset.videoUrl !== ''
                  ? `\n   - 参考视频（仅迁移人物动作与口型节奏；⛔ 不复制原片背景/房间）：\`${characterAsset.videoUrl}\``
                  : '')
                  + (characterAsset.audioUrl !== ''
                    ? `\n   - 人物原声（音色锁定 \`audio_urls\`）：\`${characterAsset.audioUrl}\``
                    : '')
                  + (characterAsset.frameUrls.length > 0
                    ? `\n   - 参考关键帧（\`image_urls\`）：${characterAsset.frameUrls.map(u => `\`${u}\``).join('、')}`
                    : ''))
              + (outfitTaUrl !== ''
                ? `\n   - **换装三视图（已锁定脸+服装）**：\`${outfitTaUrl}\`（作为 \`image_urls\` 首图，⛔ 不要再用文字描述服装）。`
                : '')
              + (characterAction.trim() !== ''
                ? `\n   - **用户指定的人物动作 / 造型**：${characterAction.trim()}`
                : '')
              + '\n   - 用法：把这些**公网 URL** 直接传进 `heightlab_video_generate` 的 '
              + '`image_urls` / `video_urls` / `audio_urls`（⛔ 不要放进 `*_paths`，那是本地路径参数）。'
            : '')
        : '4. 本次无人物，画面只做产品与场景。',
      '4.9 ⭐**分段硬约束**：按 5/10/15 秒切段（合法字数窗口：5s=20–24字、10s=41–49字、15s=61–73字；10s 段 1~2 镜、15s 段 2~3 镜、5s 段单镜）；非整档总时长（如 20s/45s）必须拆成 15s+5s、15s×3 等组合，⛔ 单段不许超 73 字。',
      '5. **少切镜**：口播忌讳频繁换机位——切镜就破口型的连续性。'
        + '尽量用**一个机位说完**；确实需要分段时，段与段之间保持同一机位与光线。'
        + '\n   　⭐⭐**每段生成前必须先调 `heightlab_koubo_prompt(action="compile")` 编译提示词**（O347）：'
        + '传入 segment_index、duration(5/10/15)、ratio="' + ratio + '"、reference_mode、has_reference_audio=' + (nativeAudioUrl !== '' ? 'true' : 'false') + '、speed=' + speed.toFixed(2) + '、language="' + (voiceLanguage || 'zh') + '"、style_prompt、shots(每镜一句台词+动作；10/15 秒段按需 1~3 镜)、'
        + 'micro_expression、end_state（末状态）、presentation_style="' + resolvePresentationProfile({ style: presentationStyle, action: characterAction, bgPreset, bgCustom }).id + '"；**第 2 段起必须把上一段返回的 end_state 原样传给 prev_end_state**。'
        + '\n   　⭐**讲述方式（O529）**：' + resolvePresentationProfile({ style: presentationStyle, action: characterAction, bgPreset, bgCustom }).defaultAction + '；镜头与视线按该讲述方式执行，⛔ 不要一律套固定胸像。'
        + '⛔ 校验不过（字数密度不在 4.0–4.9×语速 / 单镜超 40 字 / 缺上段末状态 / 参考模式写外观 / 时长浪费>1秒）→ '
        + '按提示改稿或拆段后重调，⛔ 禁止绕过编译器自己写散文 prompt。'
        + '分段与分镜张数先调 `heightlab_koubo_prompt(action="plan", total_seconds=..., lock_last_frame=...)` 计算（张数=段数，禁每 5 秒硬抽）。',
      storyboardImages.length > 0
        ? '5.1 ⭐**逐段首帧硬约束（O352/O355）**：每段调用 `heightlab_video_generate` 时，`image_paths` 必须包含 '
          + '已确认的场景图'
          + (confirmedScenePath !== '' ? `（\`${confirmedScenePath}\`）` : '')
          + '与该段已确认的分镜静帧（按 segment_index 对应）：'
          + storyboardImages.map(x => `段${String(x.segment)}=\`${x.image}\``).join('；')
          + '。⛔ 不许用未确认的静帧，⛔ 不许省略 image_paths。'
        : '',
      '6. 每段生成完调 `workflow_stage`（template=口播视频, status=update, detail="第 N 段完成"）。',
      activeMotionStyle !== undefined
        ? '7. ⭐**量产包装两步走（生成与包装解耦）**：\n'
          + '   a. 全部段落完成后调 `heightlab_video_assemble` 合成**无字幕干净母版**（含人声与 BGM，不烧字幕），把各段编译器返回的 end_state 依次传 `segment_states=[...]`（O348 段间状态链）。\n'
          + (bgmTrack === 'upload' && bgmUploadPath !== ''
            ? `      背景音乐：传 \`bgm_path="${bgmUploadPath}"\`（用户上传，音量 0.18，duck 开启）。\n`
            : bgmTrack !== 'none'
              ? `      背景音乐：传 \`bgm_track="${bgmTrack}"\`（内置原创曲库，零费用，音量 0.18，duck 开启）。\n`
              : '      背景音乐：本次不加。\n')
          + `   b. 再调 \`heightlab_motion_package(action="render", master_path="<干净母版绝对路径>", quality="final", output_dir=原目录/packaged${brollEnabled && brollAssets.length > 0 ? `, broll_assets=${JSON.stringify(brollAssets.map(b => ({ source: b.image, label: b.label, keywords: [b.label] })))}` : ''}, script=${JSON.stringify(buildKouboMotionScript({
            copy: copyDraft,
            durationSec: totalSecondsOf(duration, customSeconds, topic, speed),
            styleId: subStyleId,
            ratio,
            brand: deriveBrandBadge(topic, persona),
            tune: motionTune,
          }))})\` 输出「${activeMotionStyle.name}」动效包装成片（BGM 已在母版中，script.audio.bgmTrack 必须保持 none）。`
        : '7. 全部段落完成后调 `heightlab_video_assemble` 一次性拼接→混音→自检（不要手工拼 ffmpeg）。'
          + '把各段编译器返回的 end_state 依次传 **`segment_states=[...]`**（O348 段间状态链，写入报告供核对）。',
      /* ⭐⭐⭐O430（1214 用户实测后修正）：把 O427 的「强制 TTS 先行」撤回成「原生出声」。
       * ⭐O534（1218 口播审计）：O430 口径只适用于**人物原声路线**（charOwnsVoice）；
       * 旧实现无论用户选的是 AI 音色/克隆音色（应走 voice_studio）都输出「原生出声、不要调 voice_studio」，
       * 与上面第 3 条「声音必须用 voice_studio 合成」直接互搏 → 模型两头打架。现在按 charOwnsVoice 分支。 */
      charOwnsVoice
        ? '⭐⭐**声音：由视频模型原生出声（人物原声路线）**：'
          + '\n  · 台词逐字写进每段 prompt（编译器已包成 <d>[Chinese]…</d>），人物音色由参考资产锁定；'
          + '\n  · 合成母版用 voice="segment"（保留每段自身音轨），⛔ 不要用 original（那是原片别人的声音）；'
          + '\n  · ⛔ 现在**不要**调 voice_studio 合成配音：形象定制原声（charvoice）TTS 念不出来，必失败；'
          + '\n  · ⛔ 出声后必须逐段听写核对（heightlab_video_srt_extract），漏字/多字当场报给用户。'
        : '⭐⭐**声音：走 voice_studio 后期配音（AI 音色 / 克隆音色路线）**：'
          + '\n  · 先按第 3 条用 voice_studio 合成整条配音（全程同一 voice，扣费按字符），合成后 audio_path 交给 assemble voice="file"；'
          + '\n  · 每段画面 prompt 只要求人物「嘴部随台词自然开合」，⛔ 不要让视频模型自己出声（会与配音不一致）；'
          + '\n  · 合成后用 heightlab_video_srt_extract 核对文案逐字一致。',
      '',
      '⭐⭐**首尾帧接力（多段必做）**：',
      '  · 段 1 生成完 → 调 heightlab_video_last_frame(video_path=段1成片) 抽出末帧；',
      '  · 段 2 的 image_paths **必须包含**这一帧（门禁会核对，缺了直接拒）；',
      '  · 依次递推。试演通过后，直接用试演成片抽末帧当量产下一段的起点——'
        + '那 5 秒就不用重新生成了。',
      '  · ⛔ 不接力的话，每次生成模型都会把房间重画一遍（1214 实测台灯宽度差 1.83 倍）。',
      '',
      '8. ⭐⭐**语速必须落实**（O324 / O325）：'
        + (voice === 'none'
          ? '本次不合成配音，语速不适用。'
          : charOwnsVoice
            /* ⭐⭐⭐O325（1208 用户纠正）：「如果我选了我的资产空间的人物，应该也是能调
             * 语速的，其实在提示词里去说，对吧？」——**用户是对的，我之前判断片面了**。
             *
             * ## 我原来错在哪
             * 我只看到「voice=segment 不替换音轨 → atempo 挂不上」，就下了
             * 「这条路做不到语速」的结论。但人物资产这条链的声音是**模型在生成时
             * 现场说出来的**（台词写进每段 prompt + 人物音色锁定），
             * ⇒ 语速天然该用**表演指令**控制：句子长短、断句、停顿密度都直接
             *   决定听感语速。这不是"退而求其次"，这是这条路**本来的正确做法**
             *   （atonempo 反而是给已合成音轨用的）。
             *
             * ⛔ 但要如实区分确定性等级：
             *   · prompt 表演指令 = 模型"照着演"，方向正确但不是物理精确；
             *   · atempo = 物理精确变速。
             *   所以这里不写「保证精确到 N 倍」，只写「按这个节奏演」。 */
            ? '本次声音来自人物资产（walk `voice=segment`，不替换音轨）'
              + '⇒ 语速用**表演指令**落实（不是 atempo）。'
              + `⛔ 必须在**每段画面 prompt** 里写清表演节奏：目标语速 **${speed.toFixed(2)}×**`
              + `（${speedLabel(speed)}）。`
              + (speed > 1.05
                ? '具体做法：台词句子更短更碎、句间几乎不留停顿、语速偏快但不吞字。'
                : speed < 0.95
                  ? '具体做法：句间留出明显停顿、可拖长句尾、整体放慢但保持自然。'
                  : '具体做法：正常口语节奏，句间自然停顿。')
              + '\n   　⭐**另可叠加物理变速**：若要把确定性拉满，可先用 ffmpeg 把人物音轨 '
              + `\`atempo=${speed.toFixed(2)}\` 预处理成新音频，再作为该段的 audio_url 传入`
              + '（可选，不是必须——prompt 指令已经能表达语速）。'
            : `调 \`heightlab_video_assemble\` 时必须显式传 **\`audio_speed=${speed.toFixed(2)}\`** `
              + '（工具会对 TTS 音轨做 ffmpeg atempo，物理精确变速）。\n'
              + '   　⛔ 只在 prompt 里写「说得快点」= 根本没生效，用户会听出来。'),
      /* 🔴O324 审计发现（真断点，不是猜的）：
       * 原来这里只说了「用 voice_studio 合成」，**从没说过合成出来的音频怎么交给
       * assemble**。而 assemble 的 `voice=file` 分支强制要求 `audio_path`
       * （`videoAssemble.ts:365-369`：为空/不存在直接 return 参数错误）。
       * ⇒ 模型很可能合成完了不知道往哪塞，或干脆忘记传 voice=file，
       *   结果成片沿用画面静音/原声 → 用户以为「配音没生效」。
       * 判据参照：`audio_path` 在任务文本里原本出现 **0 次**。 */
      voice === 'none' && figure !== 'none'
        ? '9. ⭐本次不要配音：`heightlab_video_assemble` 传 **`voice="none"`**（成片仅保留背景音乐/现场声，⛔ 不要用 original 沿用模型自造音轨）。'
        : '',
      voice !== 'none' && !charOwnsVoice
        ? '9. ⭐**合成音频必须显式交给 assemble**：`voice_studio(action="synthesize")` 返回的音频路径，'
          + '要原样传给 `heightlab_video_assemble(audio_path="<那个绝对路径>", voice="file", '
          + 'audio_speed=' + speed.toFixed(2) + ')`。\n'
          + '   　⛔ 漏传 `voice="file"` 或 `audio_path` → assemble 会报「voice=file 时必须提供存在的 audio_path」，'
          + '或者成片根本没有配音。'
        : '',
      '10. ⭐**交付必须回传成片与干净母版路径**：`workflow_stage(template=口播视频, stage=交付, status=done, '
        + 'deliverable="<带包装成片绝对路径>", clean_master="<无字幕干净母版绝对路径>")` —— 不传 deliverable 右侧永远拿不到视频。',
      '11. 生成完必须自检六项：口型同步 / 人物一致 / 声音一致 / **语速是否为 '
        + `${speed.toFixed(2)}×** / 文案每句都说出 / 音频与画面长度差 < 0.5 秒。`
        + (userRegenerate
          ? '本次是用户明确点击「重试」要求重做：每段调 heightlab_video_generate 时必须传 `user_requested_regenerate: true`（生成守卫按段记账，允许用户要求的一次重做，每段最多 1 次）；⛔ 仍只重做一次、不许多次尝试。'
          : '有 FAIL **如实记录并直接交付**（⛔ 不自动重生成；用户铁律 O508：一次成片、一次 OK）。只有用户明确说「重做这一段」时才重做并传 `user_requested_regenerate: true`（每段最多 1 次）。'),
      '12. 任一环节失败：`workflow_stage(template=口播视频, status=blocked, detail="<人话原因+用户该做什么>")`，'
        + '⛔禁止静默降级。',
    ].filter(Boolean).join('\n')

    try {
      await flushWizardDraft()
      await fetch('/hl/wizard-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, label: '口播视频 · 开始生成', prompt: text }),
      })
    } catch { /* 宿主不在线 */ }
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「口播视频 · 开始生成」继续（任务参数已由右侧创作控制台下发）。' },
    }))
    window.setTimeout(() => setBusy(false), 120_000)
  }

  /* ⭐O321：爆款选择器（第 ① 步的可选入口）。
   *
   * ## 形态选择（为什么不直接做搜索框在页面上）
   * 用户的核心诉求是「输入行业 → 拿到爆款视频」。但这依赖平台检索通道，
   * 而抖音官方三条路全封（CLI search 组已删+服务端 28001056、开放平台
   * 「实验能力，现不对外开放」、headless 被验证码拦）。当前**确定可用**的是：
   *   ① 用户粘贴爆款文案（100% 可靠，零成本）
   *   ② 已有对标账号池（bench-posts，生产已跑）
   * 所以这里先给 **粘贴** 这条确定的路，检索通道待实测通过后再加 Tab。
   *
   * ⛔ 不给假承诺：不提示"正在搜索"这类做不到的状态。 */
  const renderRefPicker = (): ReactNode => (
    /* ⭐O550 F2：参考爆款选择改用设计系统 Modal（替代裸 fixed 遮罩与自绘卡片）。 */
    <Modal
      open
      onClose={() => { setRefPickerOpen(false) }}
      title="从爆款里挑一个"
      description="把你想参考的爆款视频文案贴进来（或只贴标题）。我会保留它的结构，换成你的主题。"
      closeLabel="关闭"
      footer={(
        <>
          <Button variant="outline" onClick={() => { setRefPickerOpen(false) }}>取消</Button>
          <Button
            variant="primary"
            disabled={refPasteText.trim() === ''}
            onClick={() => {
              const t = refPasteText.trim()
              const firstLine = t.split('\n')[0]?.slice(0, 40) ?? t.slice(0, 40)
              setSourceTitle(firstLine)
              setCopyMode('remix')
              /* 若主题还是空的，把标题填进主题（用户可以直接改） */
              if (topic.trim() === '') setTopic(firstLine)
              setRefPickerOpen(false)
            }}
          >用它</Button>
        </>
      )}
    >
      <div style={BOX}>
        <textarea
          rows={6}
          data-modal-autofocus
          value={refPasteText}
          placeholder={'粘贴爆款文案或标题，例如：\n真正值得花心思的全屋定制，看的根本不是展厅里那面墙多好看…'}
          onChange={e => setRefPasteText(e.target.value)}
          style={{ ...INP, resize: 'vertical', lineHeight: 1.6 }}
        />
      </div>
    </Modal>
  )

  /* ════════ 三、各屏 ════════ */

  /* ── 第 1 步：讲什么 ──
   * ⭐⭐⭐O327：顶部两档切换「按热点 / 自己写」（用户令）。
   * ⛔ 「自己写」= 原行为，一个字符都没改（textarea + 从爆款里挑一个 全保留）。 */

  /* ── ⭐O530：13 步 → 8 步，把同主题字段块抽成渲染函数（一屏一个核心任务）── */
  const localMediaSrc = (src: string): string => /^https?:\/\//.test(src) ? src : `/hl/local-media?path=${encodeURIComponent(src)}`
  const renderStyleFields = (): JSX.Element => (
    <>
      {sourceTitle !== '' ? (
        <>
          <div className={css.wizFieldLabel}>基于《{sourceTitle.slice(0, 24)}》</div>
          <div className={css.wizSegCtrl}>
            <button type="button" className={`${css.wizSeg} ${copyMode === 'remix' ? css.wizSegOn : ''}`} onClick={() => setCopyMode('remix')}>仿写（保留结构）</button>
            <button type="button" className={`${css.wizSeg} ${copyMode === 'original' ? css.wizSegOn : ''}`} onClick={() => setCopyMode('original')}>原创（只借选题）</button>
          </div>
        </>
      ) : null}
      <div className={css.wizFieldLabel}>写法</div>
      <div className={css.wizChoices}>
        {WRITE_STYLES.map(w => (
          <button key={w.id} type="button" className={`${css.wizChoice} ${writeStyle === w.id ? css.wizChoiceOn : ''}`} onClick={() => setWriteStyle(w.id)}>
            <div className={css.wizChoiceTitle}>{w.no} {w.name}</div>
            <div className={css.wizChoiceDesc}>{w.desc}</div>
          </button>
        ))}
      </div>
      <div className={css.wizFieldLabel}>用谁的口吻（不填就是中性口吻）</div>
      <div style={BOX}>
        <input type="text" value={persona} placeholder="例：从事全屋定制 8 年，服务过 1000 多个家庭" onChange={e => setPersona(e.target.value)} style={INP} />
      </div>
    </>
  )
  const renderDurationFields = (): JSX.Element => {
    const momentSmartSec = smartMatchSeconds(topic, MODEL_SPEECH_RATE, speed)
    const dur = resolveDuration(duration, customSeconds, speed, topic)
    const customNum = Number(customSeconds.trim())
    const customBad = duration === CUSTOM_DURATION_ID
      && (!Number.isFinite(customNum) || customNum < CUSTOM_SECONDS_MIN || customNum > CUSTOM_SECONDS_MAX)
    return (
      <>
        <div className={css.wizFieldLabel}>做多长、说多快？（时长和语速一起决定稿子字数）</div>

        {/* ⭐O87（1216）：清晰度选择（默认 768P；主动选 2K 才按 2K 计费）；O573 修订：分区标题「选择清晰度」 */}
        <div className={css.wizFieldBlock}>
          <div className={css.wizFieldLabel}>选择清晰度</div>
          <div className={css.wizSegCtrl}>
            {([['480P', '快速 480P'], ['768P', '标清 768P'], ['1080P', '高清 1080P'], ['2K', '超清 2K']] as const).map(([v, l]) => (
              <button key={v} type="button"
                className={`${css.wizSeg} ${resolution === v ? css.wizSegOn : ''}`}
                onClick={() => setResolution(v)}>{l}</button>
            ))}
          </div>
        </div>
        <div className={css.wizChoices}>
          {DURATIONS.map(d => (
            <button key={d.id} type="button"
              className={`${css.wizChoice} ${duration === d.id ? css.wizChoiceOn : ''}`}
              onClick={() => setDuration(d.id)}>
              <div className={css.wizChoiceTitle}>{d.name}</div>
              <div className={css.wizChoiceDesc}>{d.desc}</div>
            </button>
          ))}
          {/* ⭐O323 N1：自定义秒数卡。与前三张**同一个 grid**，因此天然等宽等高
            （不是另起一行、不是不同尺寸的输入框）。 */}
          {/* ⭐O426：智能匹配时长 —— 按你已填的文案反推需要多少秒 */}
          <button type="button"
            className={`${css.wizChoice} ${duration === SMART_DURATION_ID ? css.wizChoiceOn : ''}`}
            onClick={() => setDuration(SMART_DURATION_ID)}>
            <div className={css.wizChoiceTitle}>智能匹配</div>
            <div className={css.wizChoiceDesc}>
              {momentSmartSec === null ? '先填文案' : `按文案算 → ${String(momentSmartSec)} 秒`}
            </div>
          </button>
          <button type="button"
            className={`${css.wizChoice} ${duration === CUSTOM_DURATION_ID ? css.wizChoiceOn : ''}`}
            onClick={() => setDuration(CUSTOM_DURATION_ID)}>
            <div className={css.wizChoiceTitle}>自定义</div>
            <div className={css.wizChoiceDesc}>
              {duration === CUSTOM_DURATION_ID && !customBad ? `${String(customNum)} 秒` : '自己填秒数'}
            </div>
          </button>
        </div>
        {duration === CUSTOM_DURATION_ID ? (
          <>
            <div className={css.wizFieldLabel}>要多少秒？</div>
            <div style={BOX}>
              <input
                type="number"
                inputMode="numeric"
                min={CUSTOM_SECONDS_MIN}
                max={CUSTOM_SECONDS_MAX}
                value={customSeconds}
                placeholder="例如 45"
                onChange={e => setCustomSeconds(e.target.value)}
                style={INP}
              />
            </div>
            {customBad ? (
              <div className={css.wizSub} style={{ color: '#b45309' }}>
                请填 {String(CUSTOM_SECONDS_MIN)}–{String(CUSTOM_SECONDS_MAX)} 之间的秒数。
              </div>
            ) : (
              <div className={css.wizSub}>按 {String(customNum)} 秒算 → 稿子会落在 {dur.words} 字。</div>
            )}
          </>
        ) : duration === SMART_DURATION_ID && momentSmartSec === null ? (
          <div className={css.wizSub} style={{ color: '#b45309' }}>
            智能匹配要用你第 1 步填的文案来算秒数；现在还没填文案，先去第 1 步把文案贴进来，或改用下面的自定义秒数。
          </div>
        ) : (
          <div className={css.wizSub}>选 {dur.name} → 稿子会落在 {dur.words} 字。</div>
        )}
        {/* ⭐⭐O431：语速滑杆放在这里（原在第 8 步声音屏）。
       * 用户原话：「我的语速有时候是不一样的，如果卡得太死，是不是也会出问题？」
       * → 对。语速快慢直接改变同一时长能说多少字，必须与时长同屏参与计算。 */}
        <div className={css.wizFieldLabel}>说多快</div>
        <div style={SPEED_WRAP}>
          <div style={SPEED_HEAD}>
            <span style={SPEED_VAL}>{speed.toFixed(2)}×</span>
            <span style={SPEED_META}>{speedLabel(speed)} · {speedHint(speed)}</span>
          </div>
          <input
            type="range"
            min={SPEED_MIN}
            max={SPEED_MAX}
            step={SPEED_STEP}
            value={speed}
            onChange={e => setSpeed(Number(e.target.value))}
            aria-label="语速倍速"
            style={SPEED_RANGE}
          />
          <div style={SPEED_SCALE}>
            <span>{SPEED_MIN.toFixed(1)}× 慢</span>
            <span>1.0× 默认</span>
            <span>快 {SPEED_MAX.toFixed(1)}×</span>
          </div>
        </div>

        {/* ⭐O346：画幅选择（与时长同属「成片形态」，并入本屏不增步数）；O573 修订：分区标题「画面比例」 */}
        <div className={css.wizFieldLabel}>画面比例</div>
        <div className={css.wizChoices}>
          {RATIOS.map(r => (
            <button key={r.id} type="button"
              className={`${css.wizChoice} ${ratio === r.id ? css.wizChoiceOn : ''}`}
              onClick={() => setRatio(r.id)}>
              <div className={css.wizChoiceTitle}>{r.name}</div>
              <div className={css.wizChoiceDesc}>{r.desc}</div>
            </button>
          ))}
          {/* ⭐O573 修订（1219 用户截图令）：「更多比例」放进网格 1:1 方图右侧（第 4 格），点击后在下方展开另外 3 档。 */}
          <button
            type="button"
            className={`${css.wizChoice} ${VIDEO_MORE_RATIOS.some(o => o.id === ratio) ? css.wizChoiceOn : ''}`}
            onClick={() => setMoreRatioOpen(v => !v)}
          >
            <div className={css.wizChoiceTitle}>{VIDEO_MORE_RATIOS.some(o => o.id === ratio) ? `✓ ${ratio}` : '更多比例'}</div>
            <div className={css.wizChoiceDesc}>{moreRatioOpen ? '点击收起' : '3:4 / 4:3 / 21:9'}</div>
          </button>
        </div>
        {moreRatioOpen ? (
          <div className={css.wizChoices}>
            {VIDEO_MORE_RATIOS.map(r => (
              <button key={r.id} type="button"
                className={`${css.wizChoice} ${ratio === r.id ? css.wizChoiceOn : ''}`}
                onClick={() => setRatio(r.id as AspectRatioId)}>
                <div className={css.wizChoiceTitle}>{r.title}</div>
                <div className={css.wizChoiceDesc}>{r.desc}</div>
              </button>
            ))}
          </div>
        ) : null}
      </>
    )
  }
  const renderToneField = (): JSX.Element => {
    const toneCur = TONES.find(t => t.id === tone)
    return (
      <>
        <div className={css.wizFieldLabel}>语气</div>
        <div className={css.wizChoices}>
          {TONES.map(t => (
            <button key={t.id} type="button" className={`${css.wizChoice} ${tone === t.id ? css.wizChoiceOn : ''}`} onClick={() => setTone(t.id)}>
              <div className={css.wizChoiceTitle}>{t.name}</div>
              <div className={css.wizChoiceDesc}>{t.desc}</div>
            </button>
          ))}
        </div>
        {toneCur !== undefined ? <div className={css.wizSub}>适合：{toneCur.use}</div> : null}
      </>
    )
  }
  const renderVoiceFields = (): JSX.Element => {
    const showVoiceSource = !(figure === 'asset' && characterAsset !== null && characterAsset.audioUrl !== '')
    /* ⭐O534：默认勾选人物原声，但允许用户改选其他音色（「当然我也可以不用我的人物音色」）。
     * showVoiceSource 变量名与默认判定保持不变（基线/历史探针锚定），点了换声音才展开选择区。 */
    const voicePickable = showVoiceSource || voiceOverrideOpen
    return (
      <>
        <div className={css.wizFieldLabel}>用什么声音？</div>
        {!showVoiceSource ? (
          <>
            <div className={css.wizSub} style={{ color: '#15803d' }}>✅ 默认使用「{characterAsset?.name}」自带原声（H3 原生开口，无需额外配音）。语速仍然可调：通过写稿字数与断句节奏落实，不是对已合成音轨做物理变速。</div>
            <button type="button" className={css.wizDemoLink} onClick={() => setVoiceOverrideOpen(v => !v)}>
              {voiceOverrideOpen ? '收起换声音选项' : '不用人物原声，换一个声音 →'}
            </button>
          </>
        ) : null}
        {voicePickable ? (
          <div className={css.wizChoices}>
            {VOICES.filter(v => v.id !== 'none' || figure === 'none').map(v => (
              <button key={v.id} type="button" className={`${css.wizChoice} ${voice === v.id && !voiceRecordOpen ? css.wizChoiceOn : ''}`} onClick={() => { setVoice(v.id); if (v.id !== 'asset') setVoiceAsset(null); setVoiceRecordOpen(false) }}>
                <div className={css.wizChoiceTitle}>{v.name}</div>
                <div className={css.wizChoiceDesc}>{v.desc}</div>
              </button>
            ))}
            {/* ⭐O573（1219 用户令）：「现在录制」——现场录一段 15 秒音频，直接生成专属声音使用，不用去资产页克隆。
              * ⭐O729：仅当云端克隆声音开关打开时显示。 */}
            {voiceCloneEnabled ? (
              <button type="button" className={`${css.wizChoice} ${voice === 'asset' && voiceRecordOpen ? css.wizChoiceOn : ''}`}
                onClick={() => { setVoice('asset'); setVoiceAsset(null); setVoiceRecordOpen(true) }}>
                <div className={css.wizChoiceTitle}>现在录制</div>
                <div className={css.wizChoiceDesc}>现场录一段 15 秒音频，直接生成专属声音</div>
              </button>
            ) : null}
          </div>
        ) : null}
        {voice === 'asset' && voicePickable && voiceRecordOpen && voiceCloneEnabled ? (
          <VoiceRecorderPanel onCreated={(v) => {
            setVoiceList(prev => prev.some(x => x.ref === v.ref) ? prev : [{ ref: v.ref, name: v.name }, ...prev])
            setVoiceAsset({ ref: v.ref, name: v.name })
            setVoiceRecordOpen(false)
          }} />
        ) : null}
        {voice === 'asset' && voicePickable && !voiceRecordOpen ? (
          !voiceLoaded ? <div className={css.wizSub}>正在读取音色资产…</div> : (
            <div className={css.wizChoices}>
              {voiceList.filter(v => figure !== 'none' || !v.ref.startsWith('charvoice:')).map((v) => {
                const on = voiceAsset?.ref === v.ref
                return (
                  <button key={v.ref} type="button" className={`${css.wizChoice} ${on ? css.wizChoiceOn : ''}`} onClick={() => setVoiceAsset(on ? null : v)}>
                    <div className={css.wizChoiceTitle}>{v.name}</div>
                    <div className={css.wizChoiceDesc}>{on ? '已选' : '人物/克隆音色'}</div>
                  </button>
                )
              })}
            </div>
          )
        ) : null}
        {/* ⭐O570（1219 用户令）：配音语言——默认中文折叠，可选其他语言或自己写。 */}
        {voice !== 'none' ? <VoiceLanguagePicker value={voiceLanguage} onChange={setVoiceLanguage} /> : null}
      </>
    )
  }
  const renderMoodAndBgmFields = (): JSX.Element => (
    <>
      <div className={css.wizFieldLabel}>光线与色彩调性（只定光影质感，不改动场景）</div>
      <div className={css.wizSub}>这里只定光影质感；字幕/关键句包装在「开拍确认」里选。</div>
      <div className={css.wizChoices}>
        {MOODS.map(m => (
          <button key={m.id} type="button" className={`${css.wizChoice} ${mood === m.id ? css.wizChoiceOn : ''}`} onClick={() => setMood(m.id)}>
            <div className={css.wizChoiceTitle}>{m.name}</div>
            <div className={css.wizChoiceDesc}>{m.desc}</div>
          </button>
        ))}
      </div>
      <div className={css.wizFieldLabel}>背景音乐（可选 · 合成时自动压低不抢人声）</div>
      <div className={css.wizChoices}>
        {BGM_OPTIONS.map(b => (
          <button key={b.id} type="button"
            className={`${css.wizChoice} ${bgmTrack === b.id ? css.wizChoiceOn : ''}`}
            onClick={() => setBgmTrack(b.id)}>
            <div className={css.wizChoiceTitle}>{b.name}</div>
            <div className={css.wizChoiceDesc}>{b.desc}</div>
          </button>
        ))}
      </div>
      <input type="file" accept="audio/*" style={{ display: 'none' }} id="koubo-bgm-upload"
        onChange={(e) => { void onUploadBgm(e.target.files?.[0] ?? null) }} />
      {ghostBtn(bgmUploading ? '正在上传…' : (bgmUploadName === '' ? '上传自己的音乐（可选）' : `已上传：${bgmUploadName}${bgmTrack === 'upload' ? ' ✓' : ''}`),
        () => { document.getElementById('koubo-bgm-upload')?.click() })}
    </>
  )
  const renderMotionFields = (): JSX.Element => (
    <>
      <div className={css.wizFieldLabel}>动效包装风格（字幕/关键句怎么动）</div>
      {subError !== '' ? <div className={css.wizSub} style={{ color: '#b91c1c' }}>⚠️ {subError}</div> : null}
      {subStyles.length > 0 ? (
        <div style={BOX}>
          <div className={css.wizFieldLabel}>动效包装风格（左右滑动查看 · 悬浮播样片 · 试演与成片同款）</div>
          <MotionStyleCarousel styles={subStyles} activeId={subStyleId} hoverId={hoverSubId}
            busyId={subBusy ? subStyleId : null}
            onSelect={selectStoryboardStyle}
            onHover={setHoverSubId} />
          <MotionTuneBar tune={motionTune} disabled={subBusy} onChange={updateMotionTune} />
          {subBusy ? <div className={css.wizSub} style={{ marginTop: 6 }}>正在重套动效包装（不重新生成画面）…</div> : null}
        </div>
      ) : null}
    </>
  )

  if (screen === 'topic') {
    return shell(<>
      <div className={css.wizTitle}>这条口播讲什么？</div>

      {/* ⭐O380：我的口播模板货架（一键套用白名单参数，只填主题即可开做；失效资产标黄不静默换人） */}
      {presets.length > 0 ? (
        <div style={{ marginBottom: 12 }}>
          <button type="button"
            onClick={() => setPresetsOpen(o => !o)}
            style={{
              width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '8px 12px', borderRadius: 10, border: '1px solid rgba(128,128,128,0.22)',
              background: 'rgba(128,128,128,0.06)', cursor: 'pointer', font: 'inherit', textAlign: 'left',
            }}>
            <span className={css.wizFieldLabel} style={{ margin: 0 }}>
              我的口播模板（{String(presets.length)} 套 · 点开套用，只需改主题）
            </span>
            <span style={{ fontSize: 12, color: '#8a9097' }}>{presetsOpen ? '收起 ▴' : '展开 ▾'}</span>
          </button>
          {presetsOpen ? (
            <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
              {presets.map((p) => {
                const sid = typeof p.values.subStyleId === 'string' ? p.values.subStyleId : 'word-pop-knowledge'
                const cname = typeof p.values.characterAssetName === 'string' ? p.values.characterAssetName : ''
                const on = activePresetId === p.id
                return (
                  <div key={p.id} style={{
                    flex: '0 0 auto', width: 132, borderRadius: 10, overflow: 'hidden', cursor: 'pointer',
                    border: on ? '2px solid #2563eb' : '1px solid rgba(128,128,128,0.25)', background: 'rgba(128,128,128,0.06)',
                  }}>
                    <div onClick={() => { void applyPreset(p) }} style={{ position: 'relative' }}>
                      <img src={`/hl/motion-style-thumb?id=${encodeURIComponent(sid)}`} alt={p.name}
                        style={{ width: '100%', height: 66, objectFit: 'cover', display: 'block', background: '#111' }} />
                      <button type="button" title="删除模板"
                        onClick={(e) => { e.stopPropagation(); void deletePreset(p.id) }}
                        style={{
                          position: 'absolute', top: 3, right: 3, width: 20, height: 20, borderRadius: 10, border: 'none',
                          background: 'rgba(0,0,0,0.55)', color: '#fff', fontSize: 12, cursor: 'pointer', lineHeight: '20px', padding: 0,
                        }}>×</button>
                      {p.isDefault ? <span style={{
                        position: 'absolute', left: 4, bottom: 4, fontSize: 10, padding: '1px 5px', borderRadius: 4,
                        background: 'rgba(37,99,235,0.9)', color: '#fff',
                      }}>默认</span> : null}
                    </div>
                    <div onClick={() => { void applyPreset(p) }} style={{ padding: '5px 7px' }}>
                      <div style={{ fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</div>
                      <div style={{ fontSize: 11, opacity: 0.65, marginTop: 1 }}>{cname || 'AI 形象'}{presetBusy && on ? ' · 套用中…' : ''}</div>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : null}
        </div>
      ) : null}
      {presetWarning !== '' ? (
        <div className={css.wizSub} style={{ marginBottom: 8, color: presetWarning.startsWith('⚠️') ? '#b45309' : '#15803d' }}>
          {presetWarning}
        </div>
      ) : null}

      {/* 两档切换：与「仿写/原创」同一套胶囊控件（wizSegCtrl + wizSeg） */}
      <div className={css.wizSegCtrl}>
        <button type="button" className={`${css.wizSeg} ${trendMode === 'hot' ? css.wizSegOn : ''}`}
          onClick={() => { setTrendMode('hot') }}>按热点</button>
        <button type="button" className={`${css.wizSeg} ${trendMode === 'off' ? css.wizSegOn : ''}`}
          onClick={() => { setTrendMode('off') }}>自己写</button>
      </div>

      {trendMode === 'hot' ? (
        <>
          <div className={css.wizSub}>
            给我一个行业或品类，我去取抖音热搜话题和相关爆款视频，你挑一个再改写成自己的。
          </div>
          <div style={BOX}>
            <input
              type="text"
              value={trendKeyword}
              placeholder="例：全屋定制 / 母婴 / 健身"
              onChange={e => setTrendKeyword(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !trendLoading) { void fetchHot() } }}
              style={INP}
            />
          </div>
          <div className={css.wizActions}>
            {primaryBtn(trendLoading ? '正在取热榜…' : '找热点', trendLoading, () => { void fetchHot() })}
          </div>

          {/* 层 A：抖音热搜话题（真实数据，公开不计费） */}
          {hotTopics.length > 0 ? (
            <>
              <div className={css.wizFieldLabel}>抖音热搜话题（点一个就用它当选题）</div>
              <div className={css.wizChoices}>
                {hotTopics.map(t => (
                  <button key={`${String(t.rank)}-${t.word}`} type="button"
                    className={`${css.wizChoice} ${topic === t.word ? css.wizChoiceOn : ''}`}
                    onClick={() => setTopic(t.word)}>
                    <div className={css.wizChoiceTitle}>#{t.word}</div>
                    <div className={css.wizChoiceDesc}>
                      {t.rank !== null ? `第 ${String(t.rank)} 名` : ''}
                      {t.hotValue !== null ? ` · 热度 ${(t.hotValue / 10000).toFixed(1)}w` : ''}
                      {/* ⛔ contentCount 实测 DTK 常返回 null（"0.0w 内容"是假信息），
                          有值才显示，没有就不显示——不编造数字。 */}
                      {t.contentCount !== null && t.contentCount > 0
                        ? ` · ${(t.contentCount / 10000).toFixed(1)}w 内容`
                        : ''}
                    </div>
                  </button>
                ))}
              </div>
            </>
          ) : null}
          {trendTopicErr !== '' ? (
            <div className={css.wizSub} style={{ color: '#b45309' }}>{trendTopicErr}</div>
          ) : null}

          {/* 层 B：对标账号池里的相关爆款（带真实点赞/播放） */}
          {hotVideos.length > 0 ? (
            <>
              <div className={css.wizFieldLabel}>对标爆款（按互动加权排序，点一个参考它的结构）</div>
              <div className={css.wizChoices}>
                {hotVideos.map(v => (
                  <button key={v.id} type="button"
                    className={`${css.wizChoice} ${sourceTitle === v.title ? css.wizChoiceOn : ''}`}
                    onClick={() => {
                      setSourceTitle(v.title)
                      setCopyMode('remix')
                      if (topic.trim() === '') setTopic(v.title.slice(0, 40))
                    }}>
                    <div className={css.wizChoiceTitle}>{v.title.slice(0, 40)}</div>
                    <div className={css.wizChoiceDesc}>
                      {v.plays !== null ? `${String(v.plays)} 播放 · ` : ''}
                      {v.diggs !== null ? `${String(v.diggs)} 赞` : '赞 —'}
                      {v.comments !== null ? ` · ${String(v.comments)} 评` : ''}
                      {v.collects !== null ? ` · ${String(v.collects)} 藏` : ''}
                    </div>
                  </button>
                ))}
              </div>
            </>
          ) : null}
          {trendVideoErr !== '' ? (
            <div className={css.wizSub} style={{ color: '#b45309' }}>{trendVideoErr}</div>
          ) : null}
          {/* ⛔ 能力边界如实说明（不能让用户以为这是全抖音数据） */}
          {trendFetched ? (
            <div className={css.wizSub} style={{ fontSize: 12 }}>
              说明：热搜话题是全站实时数据；下面的爆款视频来自<strong>我们监控的对标账号池</strong>，
              不是全抖音检索（抖音不开放按话题取作品的接口）。
            </div>
          ) : null}

          {/* 选中后确认选题（可编辑，避免用户被"锁死"在候选里） */}
          {topic.trim() !== '' ? (
            <>
              <div className={css.wizFieldLabel}>这次的选题（可改）</div>
              <div style={BOX}>
                <input type="text" value={topic} onChange={e => setTopic(e.target.value)} style={INP} />
              </div>
            </>
          ) : null}
        </>
      ) : (
        <>
          <div className={css.wizSub}>写清主题或观点就够。我会据此写一版像人说话的口播稿，你可以再改。</div>
          <div style={BOX}>
            <textarea
              rows={5}
              value={topic}
              placeholder={'例：\n这个榨汁杯我用了三个月，最想说的是它真的不用拆洗'}
              onChange={e => setTopic(e.target.value)}
              style={{ ...INP, resize: 'vertical', lineHeight: 1.6 }}
            />
          </div>
          {/* ⭐⭐O426（1214 用户提）：有完整文案时不要 AI 改写。
           * 只在「已经写了内容」时出现——空内容谈「原文直通」没有意义。*/}
          {netCharCount(topic) > 0 ? (
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={copyFromUser}
                onChange={e => setCopyFromUser(e.target.checked)}
                style={{ marginTop: 3 }}
              />
              <span style={{ fontSize: 12, lineHeight: 1.5 }}>
                <strong>直接用我的文案，不让 AI 改写</strong>
                <br />
                <span style={{ opacity: 0.7 }}>
                  {netCharCount(topic)} 字。勾上后只做字数核算与分段，一个字都不改；不勾则由 AI 按你选的写法写。
                </span>
              </span>
            </label>
          ) : null}
          {/* ⭐O321：爆款入口（可选，不占屏）。
           * ⛔ 形态是**一行文字链接**，不是一步、不是一个按钮——低频可选入口不该占屏位。 */}
          <div style={{ marginTop: 4 }}>
            <button
              type="button"
              className={css.wizDemoLink}
              onClick={() => { setRefPickerOpen(true) }}
            >
              没思路？从爆款里挑一个 →
            </button>
          </div>
        </>
      )}

      {renderStyleFields()}
      {renderDurationFields()}
      <div className={css.wizActions}>
        {primaryBtn('生成口播稿', topic.trim() === '' || (duration === CUSTOM_DURATION_ID && (!Number.isFinite(Number(customSeconds.trim())) || Number(customSeconds.trim()) < CUSTOM_SECONDS_MIN || Number(customSeconds.trim()) > CUSTOM_SECONDS_MAX)), () => { void dispatchPlan() })}
      </div>
      {refPickerOpen ? renderRefPicker() : null}
    </>)
  }

  /* ── 第 2 步 ⭐O321 新增：怎么写 ──
   *
   * 一屏三组，但**同属一个决策**（"这篇稿子长什么样"）：
   *   ① 写法（5 选 1）② 人设（预置/新建）③ 目标时长（3 选 1）
   * 原本时长是独立一屏；并入后少一次翻页，且时长本来就是"写多长"的一部分。
   *
   * ⛔ 「可选=不出现」原则：人设允许为空（不写人设就不出现人设段），
   *    但**不显示成"可跳过"**——它就是留空即可，没有"跳过"按钮。 */
  /* ── 第 2 步：怎么写？（**只问写法**）──
   * 「仿写/原创」与写法同属一个问句（"怎么把这篇稿子写出来"），
   * 且只在用户从爆款挑来后才出现——所以留在同一屏，不算多类。 */
  /* ── 第 2 步：怎么写？（写法 + 口吻）──
   *
   * ## 为什么这两项可以同屏（有分类依据，不是挤回去）
   * 它们共同回答**同一个问句**：「这篇稿子以什么姿态写出来」——
   * 写法决定**结构骨架**，口吻决定**谁在说**。二者都是"文字层"的决策，
   * 且人设留空就是中性口吻（不是"跳过一个选项"，是这一维本来就可以不指定）。
   * ⛔ 对照 13 步版被用户否决的原因：那版把"写作 / 画面 / 声音"三**种不同决策**
   *   各拆成 2-3 屏 → 屏数过多；而把这三类混在一屏 → 又是混装。
   *   正解是「**一个决策 = 一屏**，决策内部维度可同屏」。 */
  /* ── 第 4 步：谁来讲？（⭐O323 N7：**只留形象**，场景/服装已独立成「在哪讲」屏）──
   *
   * ## ⛔ N7 为什么把场景/服装搬走（1208 用户看真机后改口，新指令覆盖旧指令）
   * 用户原话：「那个谁来讲，那个页面只出现他自己单独一页，下面不要加场景和服装，
   * 场景和服装单独他俩在一页」。
   * 真机原因：这一屏原本要同时放 3 档形象 + 人物资产列表 + 场景三来源 + 服装三来源；
   * N3 把资产下拉框升级成卡片列表后每张 60px+，一屏彻底放不下，
   * 用户要滚很久才看到「下一步」。⇒ 一页一件事：形象归形象，环境归环境。
   *
   * ## ⛔ N2 形象档默认「用我的形象」（用户令「默认是用我的资产和人物」）
   * 口播最容易翻车的是人物一致性，资产里的真人形象最稳 → 默认就往最稳那档走。
   *
   * ## ⭐ N3：人物资产选择从原生下拉控件升级成卡片列表
   * 用户原话：「这个下拉框太 low 了，不符合我们的 UI 逻辑，需要优化一下这个 UI」。
   * 原生控件的三个问题：① 系统控件长相各平台不一致 ② 看不到缩略图
   * （人物是视觉资产，凭名字选不出来）③ 与向导其它屏的卡片体系断裂。
   * ⇒ 改用 `wizChoices` + `wizChoice`（灰底圆角卡 / 选中黑底白字，与其它屏同一套）。 */
  if (screen === 'figure') {
    return shell(<>
      <div className={css.wizTitle}>谁来讲？</div>
      <div className={css.wizSub}>人物的稳定性是口播最容易翻车的地方。用资产里的真人形象最稳。</div>

      <div className={css.wizChoices}>
        {FIGURES.map(f => (
          <button key={f.id} type="button"
            className={`${css.wizChoice} ${figure === f.id ? css.wizChoiceOn : ''}`}
            onClick={() => setFigure(f.id)}>
            <div className={css.wizChoiceTitle}>{f.name}</div>
            <div className={css.wizChoiceDesc}>{f.desc}</div>
          </button>
        ))}
      </div>

      {figure === 'asset' ? (
        !characterLoaded ? (
          <div className={css.wizSub}>正在读取人物资产…</div>
        ) : characterList.length === 0 ? (
          <div className={css.wizSub} style={{ color: '#b45309' }}>
            还没有可用的人物资产。去「资产空间 → 形象与声音」上传一段 2~15 秒说话视频即可创建；
            也可以先选「AI 生成人物」。
          </div>
        ) : (
          <>
            <div className={css.wizFieldLabel}>选一个你的人物（点一下选中，再点取消）</div>
            <div className={css.wizChoices}>
              {characterList.map((a) => {
                const on = characterAsset?.ref === a.ref
                const thumb = a.frameUrls[0]
                return (
                  <button key={a.ref} type="button"
                    className={`${css.wizChoice} ${on ? css.wizChoiceOn : ''}`}
                    onClick={() => {
                      setCharacterAsset(on ? null : a)
                      if (!on && a.audioUrl !== '') {
                        setVoice('asset')
                        setVoiceAsset({ ref: `charvoice:${a.ref}`, name: `${a.name}（人物原声）`, audioUrl: a.audioUrl })
                      } else if (on) {
                        setVoice('ai')
                        setVoiceAsset(null)
                      }
                    }}>
                    <span style={PICKROW}>
                      {thumb !== undefined ? <img src={thumb} alt="" style={PICKTHUMB} /> : null}
                      <span style={PICKCOL}>
                        <span className={css.wizChoiceTitle}>{a.name}</span>
                        <span className={css.wizChoiceDesc}>
                          {a.audioUrl !== '' ? '形象 + 声音' : '只有形象（另配声音）'}
                          {on ? ' · 已选' : ''}
                        </span>
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
            {characterAsset !== null ? (
              <>
                <div className={css.wizFieldLabel}>用「{characterAsset.name}」这张脸做什么？</div>
                <div className={css.wizChoices}>
                  {CHARACTER_REF_OPTIONS.map(opt => (
                    <button key={opt.id} type="button"
                      className={`${css.wizChoice} ${characterRefMode === opt.id ? css.wizChoiceOn : ''}`}
                      onClick={() => setCharacterRefMode(opt.id)}>
                      <div className={css.wizChoiceTitle}>{opt.name}</div>
                      <div className={css.wizChoiceDesc}>{opt.desc}</div>
                    </button>
                  ))}
                </div>
                {characterRefMode === 'face-only' ? (
                  <>
                    <div className={css.wizFieldLabel}>怎么讲 / 怎么拍？（讲述方式，与场景自由组合）</div>
                    <div className={css.wizSegCtrl}>
                      {([{ id: 'auto', name: '智能匹配' }, ...PRESENTATION_STYLES] as const).map(opt => (
                        <button key={opt.id} type="button"
                          className={`${css.wizSeg} ${presentationStyle === opt.id ? css.wizSegOn : ''}`}
                          onClick={() => setPresentationStyle(opt.id)}>{opt.name}</button>
                      ))}
                    </div>
                    <div className={css.wizSub}>
                      {presentationStyle === 'auto'
                        ? '按你填写的动作或场景自动匹配坐姿 / 站姿 / 边走边说 / 手持自拍。'
                        : resolvePresentationProfile({ style: presentationStyle }).defaultAction}
                    </div>
                    <div className={css.wizFieldLabel}>这一段他要做什么？（可不填，默认按讲述方式自然发挥）</div>
                    <div style={BOX}>
                      <input type="text" value={characterAction}
                        placeholder="比如：站着跳舞 / 换西装在会议室讲解 / 边走路边介绍产品"
                        onChange={e => setCharacterAction(e.target.value)} style={INP} />
                    </div>
                    <div className={css.wizSub}>
                      只锁人脸会尽量保持本人长相，可先出分镜确认；说话声音走下一步配音合成，不沿用原视频口型。
                    </div>
                    {characterAsset.frameUrls.length === 0 ? (
                      <div className={css.wizSub} style={{ color: '#b45309' }}>
                        该资产还没有人物关键帧，无法只锁人脸——请改用「连动作一起参考」或重传资产。
                      </div>
                    ) : null}
                  </>
                ) : null}
              </>
            ) : null}
          </>
        )
      ) : null}
      {renderVoiceFields()}

      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook(prevFrom('figure')))}
        {primaryBtn('下一步', (figure === 'asset' && (characterAsset === null
          || (characterRefMode === 'face-only' && characterAsset.frameUrls.length === 0)))
          || (voice === 'asset' && voiceAsset === null), () => goNext(nextFrom('figure')))}
      </div>
    </>)
  }

  /* ── 第 5 步：在哪讲？（场景 + 服装 —— 同属"人到什么环境里、穿什么"）──
   *
   * ⭐O323 N7：本屏由原「谁来讲」屏拆出（用户令「场景和服装单独他俩在一页」）。
   *
   * ## 两项同屏的判据（与 E2/E3 那次「三个决策塞一屏」有本质区别）
   * 场景与服装共同回答**同一个问句**：「画面里这个人处在什么环境、穿成什么样」。
   * 且两者的操作形态完全同构（三来源：选一个 / 上传 / 自己描述），
   * 并排放两遍用户不需要重新学习交互。
   * ⛔ 不可再往里塞第三个决策（如形象档）——那会重回 E2 的错误。
   *
   * ## ⛔ 整屏在「不要人物」时不出现（场景是给人待的、服装是给人穿的）
   * 判定在 `isApplicable('scene')`，不是屏内灰掉。
   *
   * ## ⭐⭐用户硬要求：「服装、场景等一定要支持上传功能」
   * 罗根是数字人（只能选它的库/描述）；我们是 AI 生成，用户**自己的照片
   * 必须能上传**（自己的店、工厂、外景、自己的衣服）。所以场景与服装都是
   * **三来源**：选一个（预置）/ 上传照片 / 自己描述。
   * ⛔ 上传通道复用 `uploadAsset`（与爆款复刻同一套上传通道，不另起）。 */
  if (screen === 'scene') {
    return shell(<>
      <div className={css.wizTitle}>在哪讲、穿什么？</div>
      <div className={css.wizSub}>
        场景和服装都是可选的，不选就由我按调性自己配。想用自己的店、工厂、衣服就上传照片。
      </div>

      <div className={css.wizFieldLabel}>在哪讲（可选）</div>
      <div className={css.wizSegCtrl}>
        <button type="button" className={`${css.wizSeg} ${bgMode === 'preset' ? css.wizSegOn : ''}`}
          onClick={() => { setBgMode('preset'); setSceneCandidates([]); setSceneImagePath('') }}>选一个</button>
        <button type="button" className={`${css.wizSeg} ${bgMode === 'upload' ? css.wizSegOn : ''}`}
          onClick={() => setBgMode('upload')}>上传照片</button>
        <button type="button" className={`${css.wizSeg} ${bgMode === 'custom' ? css.wizSegOn : ''}`}
          onClick={() => setBgMode('custom')}>自己描述</button>
      </div>
      <button type="button" className={`${css.wizSeg} ${bgMode === 'reference' ? css.wizSegOn : ''}`}
        onClick={() => setBgMode('reference')}>参考截图</button>
      {bgMode === 'preset' ? (
        <>
          <div className={css.wizChoices}>
            {BG_PRESETS.map(b => (
              <button key={b.id} type="button"
                className={`${css.wizChoice} ${bgPreset === b.id ? css.wizChoiceOn : ''}`}
                onClick={() => { setBgPreset(b.id); setSceneCandidates([]); setSceneImagePath('') }}>
                <div className={css.wizChoiceTitle}>{b.name}</div>
              </button>
            ))}
          </div>
          {/* ⭐⭐O437：预置场景也必须出一张基准图——否则每一段都会各画一间屋子。
           * 以前这里只有场景名按钮，没有出图入口，配上「必须有场景图」的门禁就是死锁。 */}
          <div className={css.wizSub} style={{ marginTop: 8 }}>
            选好场景后点下面出 3 张基准图，挑一张——**之后所有分镜都以它为参考**，房间才不会一段一个样。
          </div>
          <div className={css.wizActions}>
            {primaryBtn(sceneBusy ? '正在生成 3 张…' : '生成场景基准图（3 张）', !entryValid || sceneBusy, () => { void dispatchSceneCandidates() })}
          </div>

        </>
      ) : bgMode === 'upload' ? (
        /* ⭐用户要求：必须支持上传自己的场景照片 */
        <div>
          <input
            type="file" accept="image/*" style={{ display: 'none' }}
            id="koubo-bg-upload"
            onChange={(e) => { void onUploadBg(e.target.files?.[0] ?? null) }}
          />
          <button type="button" className={css.wizDrop}
            onClick={() => { document.getElementById('koubo-bg-upload')?.click() }}>
            <span className={css.wizDropIcon}>↑</span>
            <span className={css.wizDropText}>
              {bgUploading ? '正在上传…' : (bgUploadName === '' ? '点击上传场景照片' : bgUploadName)}
            </span>
            <span className={css.wizDropHint}>你的店、工厂、外景都行 · JPG/PNG</span>
          </button>
        </div>
      ) : bgMode === 'reference' ? (
        <div>
          <input
            type="file" accept="image/*" style={{ display: 'none' }}
            id="koubo-bgref-upload"
            onChange={(e) => { void onUploadBgRef(e.target.files?.[0] ?? null) }}
          />
          <button type="button" className={css.wizDrop}
            onClick={() => { document.getElementById('koubo-bgref-upload')?.click() }}>
            <span className={css.wizDropIcon}>↑</span>
            <span className={css.wizDropText}>
              {bgRefUploading ? '正在上传…' : (bgRefName === '' ? '点击上传博主/参考背景截图' : bgRefName)}
            </span>
            <span className={css.wizDropHint}>第 1 张原图还原直用，另出 2 张同构变体 · JPG/PNG</span>
          </button>
        </div>
      ) : (
        <div style={BOX}>
          <input type="text" value={bgCustom} placeholder="例：家居定制工厂背景（至少 4 个字）"
            onChange={(e) => { setBgCustom(e.target.value); setSceneImagePath('') }} style={INP} />
        </div>
      )}

      {bgMode === 'custom' || bgMode === 'reference' ? (
        <>
          <div className={css.wizFieldLabel}>人物怎么入画（先生成前定好，避免人景不合）</div>
          <div className={css.wizSegCtrl}>
            {SHOT_SIZES.map(sz => (
              <button key={sz} type="button" className={`${css.wizSeg} ${entryDesign.shotSize === sz ? css.wizSegOn : ''}`}
                onClick={() => setEntryDesign({ ...entryDesign, shotSize: sz })}>{sz}</button>
            ))}
          </div>
          <div className={css.wizSegCtrl}>
            {CAMERA_HEIGHTS.map(ch => (
              <button key={ch} type="button" className={`${css.wizSeg} ${entryDesign.cameraHeight === ch ? css.wizSegOn : ''}`}
                onClick={() => setEntryDesign({ ...entryDesign, cameraHeight: ch })}>{ch}</button>
            ))}
          </div>
          <div style={BOX}>
            <input type="text" value={entryDesign.eyeLine} placeholder="眼睛落点，如：上三分之一"
              onChange={e => setEntryDesign({ ...entryDesign, eyeLine: e.target.value })} style={INP} />
          </div>
          <div style={BOX}>
            <input type="text" value={entryDesign.headBackdrop} placeholder="头部正后方背景（暗、净、无亮点）"
              onChange={e => setEntryDesign({ ...entryDesign, headBackdrop: e.target.value })} style={INP} />
          </div>
          {primaryBtn(sceneBusy ? '正在生成 3 张候选…' : '先生成 3 张背景给我挑',
            !entryValid || sceneBusy || (bgMode === 'reference' ? bgRefPath === '' : bgCustom.trim() === ''),
            () => { void dispatchSceneCandidates() })}
          <div className={css.wizSub}>会生成 3 张图（扣生图费用），挑中 1 张后才能继续。</div>
        </>
      ) : null}

      <div className={css.wizFieldLabel}>穿什么（可选）</div>
      <div className={css.wizSegCtrl}>
        <button type="button" className={`${css.wizSeg} ${clothingMode === 'preset' ? css.wizSegOn : ''}`}
          onClick={() => setClothingMode('preset')}>选一个</button>
        <button type="button" className={`${css.wizSeg} ${clothingMode === 'upload' ? css.wizSegOn : ''}`}
          onClick={() => setClothingMode('upload')}>上传照片</button>
        <button type="button" className={`${css.wizSeg} ${clothingMode === 'custom' ? css.wizSegOn : ''}`}
          onClick={() => setClothingMode('custom')}>自己描述</button>
      </div>
      {clothingMode === 'preset' ? (
        <div className={css.wizChoices}>
          {CLOTHING_PRESETS.map(c => (
            <button key={c.id} type="button"
              className={`${css.wizChoice} ${clothing === c.name ? css.wizChoiceOn : ''}`}
              onClick={() => setClothing(clothing === c.name ? '' : c.name)}>
              <div className={css.wizChoiceTitle}>{c.name}</div>
            </button>
          ))}
        </div>
      ) : clothingMode === 'upload' ? (
        /* ⭐用户要求：必须支持上传自己的服装照片 */
        <div>
          <input
            type="file" accept="image/*" style={{ display: 'none' }}
            id="koubo-cloth-upload"
            onChange={(e) => { void onUploadClothing(e.target.files?.[0] ?? null) }}
          />
          <button type="button" className={css.wizDrop}
            onClick={() => { document.getElementById('koubo-cloth-upload')?.click() }}>
            <span className={css.wizDropIcon}>↑</span>
            <span className={css.wizDropText}>
              {clothingUploading ? '正在上传…' : (clothingUploadName === '' ? '点击上传服装照片' : clothingUploadName)}
            </span>
            <span className={css.wizDropHint}>平铺或挂拍，背景干净 · JPG/PNG · 10MB 内</span>
          </button>
        </div>
      ) : (
        <div style={BOX}>
          <input type="text" value={clothing} placeholder="例：藏青色西装外套"
            onChange={e => setClothing(e.target.value)} style={INP} />
        </div>
      )}

      {sceneCandidates.length > 0 ? (
        <>
          <div className={css.wizFieldLabel}>挑一张背景（{sceneCandidates.length}/3 张候选，点一下选中；不足 3 张请点上方按钮补齐）</div>
          <div className={css.wizChoices}>
            {sceneCandidates.map((c, idx) => (
              <button key={`${c.label}-${c.image}`} type="button"
                className={`${css.wizChoice} ${sceneImagePath === c.image ? css.wizChoiceOn : ''}`}
                disabled={brokenImgs.has(c.image)}
                onClick={() => setSceneImagePath(c.image)}>
                <img src={localMediaSrc(c.image)}
                  alt={c.label}
                  onError={() => {
                    setBrokenImgs(prev => new Set(prev).add(c.image))
                    if (sceneImagePath === c.image) setSceneImagePath('')
                  }}
                  style={{ width: '100%', borderRadius: 10, marginBottom: 6, display: 'block' }} />
                {brokenImgs.has(c.image) ? <div className={css.wizChoiceDesc} style={{ color: '#b91c1c' }}>图片加载失败，请重新生成</div> : null}
                <div className={css.wizChoiceTitle}>{c.label || `方案 ${String.fromCharCode(65 + idx)}`}</div>
              </button>
            ))}
          </div>
        </>
      ) : null}
      {figure === 'asset' && characterAsset !== null && clothingIdForCache !== '' && (clothingMode !== 'upload' || clothingUploadedPath !== '') ? (
        <div style={BOX}>
          <div className={css.wizFieldLabel}>换装三视图（锁定脸 + 这套衣服，同一组合只生成一次）</div>
          {outfitTaUrl !== '' ? (
            <>
              <img src={outfitTaUrl.startsWith('http') ? outfitTaUrl : `/hl/local-media?path=${encodeURIComponent(outfitTaUrl)}`}
                alt="换装三视图" style={{ width: '100%', borderRadius: 10, display: 'block' }} />
              <div className={css.wizSub}>{outfitTaCached ? '✓ 已命中缓存，本次未重复扣费' : '✓ 已生成并缓存，可复用'}</div>
            </>
          ) : null}
          {ghostBtn(outfitTaBusy ? '正在生成换装三视图…' : (outfitTaUrl === '' ? '生成换装三视图（锁脸+衣服）' : '重新生成这套换装三视图'),
            () => { void requestOutfitTurnaround(outfitTaUrl !== '') })}
        </div>
      ) : null}

      {renderMoodAndBgmFields()}
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook(prevFrom('scene')))}
        {primaryBtn('下一步', !canAdvanceFromImages('scene'), () => goNext(nextFrom('scene')))}
      </div>
    </>)
  }

  /* ── 第 5 步：什么调性？（独立屏 —— 20 种风格是重决策）──
   *
   * ⛔⛔ 必须在生成之前。罗根把「选剪辑风格」放在数字人成片之后（它往成片套模板）；
   * 我们是 AI 从零生成画面，风格是 prompt 的一部分。
   * 若放在生成之后，用户只能改字幕、改不了画面。
   * 每种风格 = 画面 prompt 片段 + 一套字幕参数（联动）——罗根做不到这一点。 */
  /* ── 第 ⑨ 步 ⭐⭐O326 新增：开拍确认（付费闸）──
   *
   * ## 为什么这一屏必须存在
   * 顺序重构后「确认文案」前移了，而**扣费动作**不能跟着前移。
   * 旧实现把「开始生成」长在文案屏上；如果只挪顺序不改按钮，
   * 用户会在还没选形象/场景/调性/声音时就被扣费生成视频。
   * ⇒ 扣费闸独立成一屏，**恒在末位**（不受 voice/scene 条件隐藏影响）。
   *
   * ## 这一屏只做三件事
   *   ① 只读汇总：让用户在扣费前一眼看清「我到底要做什么」
   *   ② 诚实预警：语速≠1.0 时成片时长会与目标偏离，提前说清
   *   ③ 唯一扣费入口：「开始生成视频」
   * ⛔ 本屏不放任何可编辑控件——要改就回上一步（避免"在这里改一半"的混乱）。 */

  /* ── ⭐O506 第 9 步：动效包装（从分镜屏拆出——一屏一个问句「字幕/关键句怎么动」）── */
  /* ── ⭐O352/O355 第 10 步：分镜确认（先看板 → 逐段看/重出/确认 → 全部确认才放行）── */
  if (screen === 'storyboard') {
    const allConfirmed = canAdvanceFromImages('storyboard')
    return shell(<>
      <div className={css.wizTitle}>分镜确认（{segCount} 段）</div>
      {subError !== '' ? <div className={css.wizSub} style={{ color: '#b91c1c' }}>⚠️ {subError}</div> : null}
      <div className={css.wizSub}>
        先出每段首帧静帧并拼成分镜板（扣生图费用），这些静帧会作为各段首帧。
      </div>
      {storyboardSheet !== '' ? (
        <div>
          <div className={css.wizFieldLabel}>分镜板（一眼看全 {segCount} 段 · 🔍 点击放大查看）</div>
          <img src={`/hl/local-media?path=${encodeURIComponent(storyboardSheet)}`} alt="分镜板"
            data-zoomable="storyboard-sheet"
            style={{ width: '100%', borderRadius: 12, display: 'block', cursor: 'zoom-in' }}
            onClick={() => setLightbox({ src: `/hl/local-media?path=${encodeURIComponent(storyboardSheet)}`, alt: `分镜板（${segCount} 段）` })} />
        </div>
      ) : null}

      {storyboardImages.length > 0 ? (
        <div style={BOX}>
          <div className={css.wizFieldLabel}>B-roll 联动配图（已随分镜自动生成 · 讲到拆解/产品/数据时自动弹出）</div>
          {brollAssets.length > 0 ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, marginBottom: 8 }}>
              {brollAssets.map((b, i) => (
                <div key={`${b.image}-${i}`} style={{ position: 'relative', borderRadius: 8, overflow: 'hidden', border: '1px solid rgba(148,163,184,0.25)' }}>
                  <img src={`/hl/local-media?path=${encodeURIComponent(b.image)}`} alt={b.label}
                    style={{ width: '100%', aspectRatio: '9/16', maxHeight: 180, objectFit: 'cover', display: 'block', cursor: 'zoom-in' }}
                    onClick={() => setLightbox({ src: `/hl/local-media?path=${encodeURIComponent(b.image)}`, alt: b.label })} />
                  <span style={{ position: 'absolute', left: 6, bottom: 6, padding: '1px 7px', borderRadius: 6, background: 'rgba(15,23,42,0.78)', color: '#fff', fontSize: 11 }}>{b.label}</span>
                </div>
              ))}
            </div>
          ) : null}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {ghostBtn(brollBusy ? '正在自动生成 B-roll…' : brollAssets.length > 0 ? '重出 3 张 B-roll 配图' : '补生成 B-roll 配图', () => { void dispatchBroll() })}
            {ghostBtn(brollEnabled ? '✓ 已启用 B-roll 联动（点一下关闭）' : '已关闭 B-roll 联动（点一下启用）', () => { setBrollEnabled(v => !v) })}
          </div>
        </div>
      ) : null}
      {storyboardBusy ? <div className={css.wizSub} style={{ marginTop: 10 }}>正在生成静帧并拼分镜板…</div> : null}
      {Array.from({ length: segCount }, (_, i) => i + 1).map((seg) => {
        const item = storyboardImages.find(x => x.segment === seg)
        const confirmed = storyboardConfirmed.includes(seg)
        return (
          <div key={seg} style={BOX}>
            {/* ⭐O507 二轮：wizFieldLabel 无默认下边距，卡内标题/状态/按钮此前挤连（用户实测） */}
            <div className={css.wizFieldLabel} style={{ marginBottom: 4 }}>段 {seg} · 台词：{(scriptLines[seg - 1] ?? '').slice(0, 24) || '（见确认文案）'}</div>
            {item !== undefined ? (
              <div style={{ position: 'relative', width: '100%', maxHeight: 220, borderRadius: 10, overflow: 'hidden', background: '#0f172a' }}>
                <img src={item.image.startsWith('http') ? item.image : `/hl/local-media?path=${encodeURIComponent(item.image)}`}
                  alt={`段 ${seg} 静帧`} data-zoomable={`storyboard-seg-${seg}`}
                  style={{ width: '100%', maxHeight: 220, objectFit: 'cover', display: 'block', cursor: 'zoom-in' }}
                  onClick={() => setLightbox({
                    src: item.image.startsWith('http') ? item.image : `/hl/local-media?path=${encodeURIComponent(item.image)}`,
                    alt: `段 ${seg} 静帧`,
                  })} />
                {activeMotionStyle !== undefined ? (
                  <span style={{
                    position: 'absolute', right: 8, top: 8, padding: '2px 8px', borderRadius: 999,
                    background: 'rgba(15,23,42,0.72)', color: '#fff', fontSize: 11, pointerEvents: 'none',
                  }}>
                    {activeMotionStyle.name}
                  </span>
                ) : null}
              </div>
            ) : <div className={css.wizSub} style={{ marginTop: 10 }}>静帧生成中…</div>}
            {/* ⭐O507 二轮：wizSub 本体带 margin-top:-10px（为屏级标题收窄设计），卡内必须显式顶开 */}
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              {item !== undefined ? (
                <button type="button" className={`${css.wizBtn} ${confirmed ? css.wizBtnPrimary : css.wizBtnGhost}`}
                  onClick={() => {
                    setStoryboardConfirmed(prev => prev.includes(seg) ? prev.filter(n => n !== seg) : [...prev, seg])
                  }}>
                  {confirmed ? '✓ 已确认（点击取消）' : '确认这张'}
                </button>
              ) : null}
              {/* ⭐O507 二轮：原只挂 wizBtnGhost（缺基类 wizBtn 的 padding/圆角）→ 渲染成系统原生锯齿按钮 */}
              <button type="button" className={`${css.wizBtn} ${css.wizBtnGhost}`} disabled={storyboardBusy}
                onClick={() => {
                  setStoryboardConfirmed(prev => prev.filter(n => n !== seg))
                  void dispatchStoryboard(seg)
                }}>
                重出这张
              </button>
            </div>
          </div>
        )
      })}
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook(prevFrom('storyboard')))}
        {storyboardImages.length === 0 && !storyboardBusy
          ? primaryBtn(`生成分镜静帧（${segCount} 段 × 1 张）`, false, () => { void dispatchStoryboard() })
          : primaryBtn('全部确认，下一步', !allConfirmed, () => goNext(nextFrom('storyboard')))}
      </div>
      {lightbox !== null ? (
        <ImageLightbox src={lightbox.src} alt={lightbox.alt} onClose={() => setLightbox(null)} />
      ) : null}
    </>)
  }

  /* ── ⭐O506 第 11 步：5 秒试演（从分镜屏拆出——先看一版，可选；不通过可原地重出）── */
  if (screen === 'pilot') {
    return shell(<>
      <div className={css.wizTitle}>5 秒试演</div>
      <div className={css.wizSub}>只烧第 1 段 5 秒，先看人物/场景/声音/包装对不对（可选，可跳过直接去开拍确认）。</div>
      <div style={BOX}>
        {pilotVideo === '' ? (
          primaryBtn(pilotBusy ? '正在生成 5 秒试演…' : '先跑 5 秒试演（仅第 1 段）',
            !storyboardConfirmed.includes(1) || pilotBusy, () => { void dispatchPilot() })
        ) : (
          <>
            <video key={pilotVideo} src={`/hl/local-media?path=${encodeURIComponent(pilotVideo)}`} controls preload="metadata"
              style={{ width: '100%', borderRadius: 10, marginTop: 6 }} />
            {subStyles.length > 0 ? (
              <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid rgba(148,163,184,0.18)' }}>
                <div className={css.wizFieldLabel}>试演包装即时替换（点风格/微调直接重套 5 秒母版，⛔ 不重新生成视频）</div>
                <MotionStyleCarousel styles={subStyles} activeId={subStyleId} hoverId={hoverSubId}
                  busyId={subBusy ? subStyleId : null}
                  onSelect={selectStoryboardStyle}
                  onHover={setHoverSubId} />
                <MotionTuneBar tune={motionTune} disabled={subBusy} onChange={updateMotionTune} />
                {hasVideoForPackaging(pilotCleanPath)
                  ? <div className={css.wizSub} style={{ fontSize: 11, marginTop: 4 }}>满意后点下方「通过，量产」，量产成片将沿用当前风格与微调。</div>
                  : <div className={css.wizSub} style={{ fontSize: 11, marginTop: 4, color: '#b45309' }}>本次试演未回传干净母版，换风格需点「重出试演」后生效。</div>}
              </div>
            ) : null}
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              {primaryBtn(pilotApproved ? '✓ 试演已通过' : '通过，量产',
                pilotApproved || subBusy, () => { setPilotApproved(true); goNext(nextFrom('pilot')) })}
              {ghostBtn('不通过，重出试演', () => { void dispatchPilot(true) })}
            </div>
          </>
        )}
      </div>
      <div className={css.wizActions}>
        {ghostBtn('上一步', () => goLook(prevFrom('pilot')))}
        {primaryBtn('下一步', false, () => goNext(nextFrom('pilot')))}
      </div>
      {lightbox !== null ? (
        <ImageLightbox src={lightbox.src} alt={lightbox.alt} onClose={() => setLightbox(null)} />
      ) : null}
    </>)
  }

  if (screen === 'ready') {
    const durReady = resolveDuration(duration, customSeconds, speed, topic)
    const figReady = FIGURES.find(f => f.id === figure)?.name ?? ''
    const vcReady = VOICES.find(v => v.id === voice)?.name ?? ''
    const moodReady = MOODS.find(m => m.id === mood)?.name ?? ''
    const toneReady = TONES.find(t => t.id === tone)?.name ?? ''
    const styleReady = WRITE_STYLES.find(x => x.id === writeStyle)?.name ?? ''
    const charsReady = copyDraft.replace(/[\s\p{P}]/gu, '').length
    /* 语速≠1.0 时目标时长会偏移：稿子是按 1.0× 的字数写的，
     * 实际念出来的时长 ≈ 目标时长 / 语速。必须提前说，不能等成片才发现。 */
    const speedDrift = Math.abs(speed - 1) > 0.02
    const targetSec = duration === CUSTOM_DURATION_ID
      ? Number(customSeconds.trim())
      : Number(duration)
    const realSec = Number.isFinite(targetSec) && targetSec > 0 ? targetSec / speed : 0
    return shell(<>
      <div className={css.wizTitle}>确认无误，开始生成？</div>
      <div className={css.wizSub}>这一步会真正生成视频并扣费。请先核对下面全部参数。</div>

      <div className={css.wizFieldLabel}>这次要做的</div>
      <div className={css.wizSummary}>
        <div>脚本：{styleReady}写法{persona.trim() !== '' ? ` · 人设「${persona.trim().slice(0, 20)}」` : ''}</div>
        <div>时长：{durReady.name} · 画幅 {ratio} · 稿子 {String(charsReady)} 字（建议 {durReady.words} 字）</div>
        <div>出镜：{figReady}{figure === 'asset' && characterAsset !== null ? `（${characterAsset.name} · ${characterRefMode === 'face-only' ? '只锁人脸' : '连动作参考'}）` : ''}</div>
        {characterAction.trim() !== '' ? <div>指定动作：{characterAction.trim()}</div> : null}
        <div>背景音乐：{bgmTrack === 'none' ? '不加' : bgmTrack === 'upload' ? `上传「${bgmUploadName}」` : (BGM_OPTIONS.find(b => b.id === bgmTrack)?.name ?? bgmTrack)}</div>
        {figure !== 'none' ? (
          <div>
            场景：{bgMode === 'upload' ? (bgUploadName !== '' ? `上传「${bgUploadName}」` : '未上传')
              : bgMode === 'reference' ? (bgRefName !== '' ? `参考截图「${bgRefName}」` : '未上传参考截图')
                : bgMode === 'custom' ? (bgCustom.trim() !== '' ? bgCustom.trim() : '未填')
                  : (BG_PRESETS.find(b => b.id === bgPreset)?.name ?? '')}
            ｜服装：{clothingMode === 'upload' ? (clothingUploadName !== '' ? `上传「${clothingUploadName}」` : '未上传')
              : clothing.trim() !== '' ? clothing : '由AI按调性配'}
          </div>
        ) : null}
        <div>调性：{moodReady}</div>
        <div>声音：{figure === 'asset' && characterRefMode === 'motion' ? '人物自带声音' : vcReady} · 语气{toneReady} · 语速 {speed.toFixed(2)}×</div>
      </div>

      {speedDrift && realSec > 0 ? (
        <div className={css.wizSub} style={{ color: '#b45309' }}>
          语速 {speed.toFixed(2)}× 会让实际时长约 {realSec.toFixed(0)} 秒
          （目标是 {String(targetSec)} 秒，{speed > 1 ? '会偏短' : '会偏长'}）。
          要让长度贴合目标，可以回上一步调语速，或回去改稿子字数。
        </div>
      ) : null}
      {charsReady > 0 && (() => {
        const hi = Number(durReady.words.split(/[–-]/)[1] ?? '0')
        return hi > 0 && charsReady > hi * 1.15
      })() ? (
          <div className={css.wizSub} style={{ color: '#b45309' }}>
            稿子明显超过目标字数，念不完会被截断。建议回上一步压一压。
          </div>
        ) : null}

      {/* 🔴O326 防误触（真机验证时发现）：这一屏是**唯一扣费入口**，
          但"下一步/开始生成"位置与前面所有屏一致 → 用户连续点下一步会直接花钱。
          真机实测：一路点下去真的派发了生成任务（tasks 1→2）。
          ⇒ 必须加一道显式确认。⛔ 这不是"多一个选项"，
            而是**付费闸的最低要求**（与「失败必须显性」同一个精神：花钱必须显性）。 */}
      {renderMotionFields()}
      <label className={css.wizSub} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer' }}>
        <input
          type="checkbox"
          checked={readyConfirmed}
          onChange={e => setReadyConfirmed(e.target.checked)}
          style={{ marginTop: 3, flex: '0 0 auto' }}
        />
        <span>我已核对以上参数，确认开始生成（会扣费）</span>
      </label>

      <div className={css.wizActions}>
        {ghostBtn('回去改', () => goLook(prevFrom('ready')))}
        {primaryBtn(
          busy ? '提交中…' : '开始生成视频',
          busy || !readyConfirmed || !canAdvanceFromImages('scene') || !canAdvanceFromImages('storyboard'),
          () => { setReadyConfirmed(false); void dispatchGenerate() },
        )}
      </div>
    </>)
  }


  /* ── 生成口播稿中（瞬时屏）── */
  if (screen === 'planning') {
    return shell(<>
      <div className={css.wizTitle}>正在写口播稿</div>
      <div className={css.wizSub}>
        {wfStage !== '' ? `${wfStage}${wfDetail !== '' ? ` · ${wfDetail}` : ' · 进行中'}` : '已经提交，正在等执行引擎接手…'}
      </div>
      {stalled !== null ? (
        <div className={css.wizSub} style={{ color: '#b45309' }}>
          {stalled === 'idle'
            ? '任务似乎已经结束，但没有收到口播稿。可以重新生成，或回去改一下主题。'
            : '任务可能没能启动。可以重新生成，或回去改一下参数再提交。'}
        </div>
      ) : null}
      <div className={css.wizActions}>
        {/* ⭐O326：出稿由 duration 屏触发 → 回退锚点必须是 duration（不是 specs） */}
        {ghostBtn('回去改参数', () => goLook(prevFrom('duration')))}
        {stalled !== null ? primaryBtn('重新生成', false, () => { void dispatchPlan() }) : null}
      </div>
    </>)
  }

  /* ── 第 8 步：确认文案（可编辑）── */
  if (screen === 'specs') {
    const canGenerate = copyDraft.trim() !== '' && !busy
    const chars = copyDraft.replace(/[\s\p{P}]/gu, '').length
    const durInfo = resolveDuration(duration, customSeconds, speed, topic)
    return shell(<>
      <div className={css.wizTitle}>确认口播稿</div>
      <div className={css.wizSub}>
        {durInfo.name} · {FIGURES.find(f => f.id === figure)?.name} · {VOICES.find(v => v.id === voice)?.name}
      </div>
      {wfDetail !== '' ? (
        <div className={css.wizSummary} style={{ fontSize: 13 }}>{wfDetail}</div>
      ) : null}
      <div className={css.wizFieldLabel}>口播稿（可以直接改，改完按这个念）</div>
      <div style={BOX}>
        {copyVersions.length > 1 ? (
          <div className={css.wizSegCtrl} style={{ marginBottom: 8 }}>
            {copyVersions.map(v => (
              <button key={v.label} type="button"
                className={`${css.wizSeg} ${copyDraft.trim() === v.text.trim() ? css.wizSegOn : ''}`}
                onClick={() => setCopyDraft(v.text)}>{v.label}</button>
            ))}
          </div>
        ) : null}
        <textarea
          rows={9}
          value={copyDraft}
          placeholder={copyDraft === '' ? '稿子还没回来。点「重新生成」再试一次，或直接手写。' : ''}
          onChange={e => setCopyDraft(e.target.value)}
          style={{ ...INP, resize: 'vertical', lineHeight: 1.7 }}
        />
      </div>
      {/* 字数实时核对：这是口播最容易翻车的量化指标 */}
      <div className={css.wizSub} style={{ color: chars === 0 ? undefined : '#b45309' }}>
        当前 {String(chars)} 字 · 建议 {durInfo.words} 字
        {chars > 0 && /^\d+/.test(durInfo.words) ? (() => {
          const hi = Number(durInfo.words.split(/[–-]/)[1] ?? '0')
          return hi > 0 && chars > hi ? '（偏多，念不完会赶）' : ''
        })() : ''}
      </div>
      {renderToneField()}
      <div className={css.wizActions}>
        {ghostBtn('重新生成', () => { void dispatchPlan() })}
        {ghostBtn('上一步', () => goLook(prevFrom('specs')))}
      </div>
      <div className={css.wizActions}>
        {/* 🔴O326 关键改动：本屏主按钮从「开始生成」改为「下一步」。
         *
         * ## 为什么必须改（否则会严重扣费错位）
         * 顺序重构后本屏跑在「谁来讲/在哪讲/什么调性/什么声音」**之前**。
         * 若仍在这里扣费生成视频 → 用户还没选形象/场景/调性/声音就被扣费。
         * ⇒ 扣费动作移到末位 `ready` 屏，本屏只负责「稿子定稿」。 */}
        {primaryBtn('下一步', !canGenerate, () => goNext(nextFrom('specs')))}
      </div>

      {/* ⭐⭐O321 新增（第 ⑥ 步）：AI 合规审查（罗根 S5「AI 法务审查」）。
       *
       * ## 为什么放这里（定稿前，而不是发布后）
       * 罗根 ASR：「尤其是涉及到一些行业，比如说像什么财什么税的，律什么师的，
       * 国什么学的大某康的，像这些行业这个违禁词比较多。那么有了我们这个违禁检查，
       * 你就不用担心了，它会自动地帮你检查出来，而且是直接帮你修改掉。」
       * ⇒ 合规是**内容生产的一环**，不是发布环节的补丁。
       *
       * ## ⛔ 输出形态：**可逐条确认的 diff**，不是「已自动修改」
       * 罗根是直接改掉；我们要求用户知情（与「失败必须显性」同一个精神）。
       * 每条命中项给出：原文 / 问题类型 / 改后建议，用户可全部采纳或逐条选。 */}
      <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid rgba(127,127,127,.12)' }}>
        <button
          type="button"
          className={css.wizDemoLink}
          disabled={copyDraft.trim() === '' || complianceBusy}
          onClick={() => { void runComplianceCheck() }}
        >
          {complianceBusy ? '正在检查…' : 'AI 合规审查（查违禁词与敏感表述）→'}
        </button>
        {complianceChecked ? (
          complianceHits.length === 0 ? (
            <div className={css.wizSub} style={{ color: '#2fbf71', marginTop: 8 }}>
              ✓ 没有发现违禁词或敏感表述
            </div>
          ) : (
            <div style={{ marginTop: 10 }}>
              <div className={css.wizFieldLabel}>发现 {String(complianceHits.length)} 处需要留意</div>
              {complianceHits.map((h, i) => (
                <div key={i} style={{
                  padding: '8px 10px', borderRadius: 10, marginBottom: 6,
                  background: 'rgba(180,83,9,.06)',
                }}>
                  <div style={{ fontSize: 13, lineHeight: 1.5 }}>
                    <span style={{ color: '#b45309' }}>「{h.original}」</span>
                    <span className={css.wizSub}> · {h.kind}</span>
                  </div>
                  <div className={css.wizSub}>建议改为：{h.suggestion}</div>
                </div>
              ))}
              <div className={css.wizActions}>
                {ghostBtn('忽略', () => { setComplianceChecked(false); setComplianceHits([]) })}
                {primaryBtn('全部采纳', false, () => { applyAllCompliance() })}
              </div>
            </div>
          )
        ) : null}
      </div>
    </>)
  }

  /* ── 生成本身（瞬时屏）── */
  if (screen === 'generating') {
    return shell(<>
      <div className={css.wizTitle}>正在生成口播视频</div>
      <div className={css.wizSub}>
        {wfStage !== ''
          ? `${wfStage}${wfDetail !== '' ? ` · ${wfDetail}` : ' · 进行中'}`
          : '已经提交，正在等执行引擎接手…'}
      </div>
      {stalled !== null ? (
        <div className={css.wizSub} style={{ color: '#b45309' }}>
          {deliverable !== null && deliverable.trim() !== ''
            ? '成片文件已就位，正在载入结果页…'
            : stalled === 'idle'
              ? '任务似乎已经结束，但没有收到成片。可以重试，或回去改一下参数。'
              : '任务可能没能启动。可以重试，或回去改一下参数再提交。'}
        </div>
      ) : null}
      <div className={css.wizActions}>
        {ghostBtn('回去改参数', () => goLook('ready'))}
        {stalled !== null ? primaryBtn('重试', false, () => { void dispatchGenerate(true) }) : null}
      </div>
    </>)
  }

  /* ── 失败 ── */
  if (screen === 'failed') {
    const note = safeNote(failureNote) !== '' ? safeNote(failureNote) : userFacingFailureMessage('generate')
    return shell(<>
      <div className={css.wizTitle}>这一步没完成</div>
      <div className={css.wizSub}>{note}</div>
      <div className={css.wizActions}>
        {ghostBtn('回去改参数', () => goLook('ready'))}
        {primaryBtn('重试', false, () => { void dispatchGenerate(true) })}
      </div>
    </>)
  }

  /* ── 结果（第 ⑦ 步）──
   * ⭐O175cg/I10eu：**没有成片时不许说「已生成」**（假报成功会导致用户去左边找不存在的视频）。
   *
   * ⭐⭐O321 新增两个出口（罗根 S10「标题与封面 / 前往发布」）：
   *   · **封面**：复用爆款复刻的现成实现（`dispatchPoster` 走 workflow_stage 的
   *     `poster_sets` 回传 + 封面独立成屏）——不重写。
   *   · **发布**：写 `hl-publish-handoff` + 派发 `hl:open-ops-publish`（与复刻同构）。
   *
   * ## ⛔ 形态：封面是**独立一屏**而不是塞在结果页
   * 复刻的经验（O175cm2）：结果页塞两栏播放器 + 三张封面卡 → 必须下滚才能看全。
   * 所以这里结果页只放视频 + 两个按钮，封面单独一屏。 */
  const hasVideo = deliverable !== null && deliverable !== ''
  const videoUrl = hasVideo ? `/hl/local-media?path=${encodeURIComponent(deliverable)}` : undefined

  /** ⭐O569（1219 用户令）：人工精修——把口播成片自动导进右侧智能剪辑台并打开标签。 */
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
          title: `口播-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`,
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

  /* ⭐O566（1219 用户令）：一键提升到 2K 超清（口播成片同样适用） */
  const upgradeTo2k = (): void => {
    if (upgrade2kBusyRef.current) return
    upgrade2kBusyRef.current = true
    setUpgrade2kBusy(true)
    upgrade2kPrevRef.current = deliverable
    setUpgrade2kNote('已提交提升画质：正在把 768P 成片提升到 2K 超清（约 1–5 分钟）…')
    const text = [
      '【口播视频 · 一键提升到 2K 超清（用户明确要求，不重新生成原 768P 画面）】',
      '⭐用户对当前 768P 成片满意，只要求把清晰度提升到 2K（超清）。',
      '1. 调用 `heightlab_video_regenerate(all_segments=true)`：把本次任务全部 768P 分段提升到 2K（产出 seg_XX_2k.mp4）；不要重新调用 heightlab_video_generate 重新生成画面，也不要改写文案或提示词。',
      '2. 提升完成后，用 `heightlab_video_assemble` 把 segments 换成新的 2K 分段（seg_XX_2k.mp4，顺序不变），其余参数与上次合成保持一致，output_name 用 `final_2k`（保留原 768P 成片）。',
      '3. 合成成功后调用 workflow_stage（template=口播视频，stage=交付，status=done），deliverable 传新的 2K 成片绝对路径；同时 present 新成片。',
      '⛔ 不要重新拆解、不要重新写稿、不要重新生成任何画面。',
    ].join('\n')
    void fetch('/hl/wizard-task', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: sessionId, label: '口播视频 · 提升画质到 2K', prompt: text }),
    }).catch(() => { /* 宿主不在线 */ })
    window.dispatchEvent(new CustomEvent('hl:send-template', {
      detail: { text: '请按「口播视频 · 提升画质到 2K」继续（任务参数已由右侧创作控制台下发）。' },
    }))
  }

  /* 封面屏（独立一屏；只有点了「做封面」才进） */
  if (coverScreenOpen) {
    const styleCur = COVER_STYLES.find(x => x.id === coverStyle)
    return shell(<>
      <div className={css.wizTitle}>封面</div>
      <div className={css.wizSub}>
        {coverBusy
          ? '正在按你的视频内容生成封面…'
          : coverImages.length === 0
            ? '先选一个封面风格，再点生成——会出这个风格的 3 张候选（不是截帧）。'
            : '选一张满意的；想换风格就先点别的风格再重新生成。'}
      </div>

      {/* ⭐⭐O328：风格选择（与向导其它屏同一套 wizChoices 卡片，UI 不另起炉灶）。
       * 换风格 = 换一条生图 prompt，再点生成即按新风格出 3 张。 */}
      <div className={css.wizFieldLabel}>封面风格（{String(COVER_STYLES.length)} 选 1，换风格再重新生成即可）</div>
      <div className={css.wizChoices}>
        {COVER_STYLES.map(s => (
          <button key={s.id} type="button"
            className={`${css.wizChoice} ${coverStyle === s.id ? css.wizChoiceOn : ''}`}
            onClick={() => { setCoverStyle(s.id) }}>
            <div className={css.wizChoiceTitle}>{s.name}</div>
            <div className={css.wizChoiceDesc}>{s.desc}</div>
          </button>
        ))}
      </div>
      {styleCur !== undefined && !coverBusy && coverImages.length === 0 ? (
        <div className={css.wizSub}>将按「{styleCur.name}」出 3 张候选。</div>
      ) : null}

      {coverImages.length > 0 ? (
        <div className={css.wizCoverGrid}>
          {coverImages.map((src, i) => (
            <div key={i} className={css.wizCoverCard}>
              <img src={src} alt={`封面 ${String(i + 1)}`} className={css.wizCoverImg} />
            </div>
          ))}
        </div>
      ) : null}
      <div className={css.wizActions}>
        {ghostBtn('返回结果', () => { setCoverScreenOpen(false) })}
        {primaryBtn(
          coverBusy ? '生成中…' : (coverImages.length > 0 ? `按「${styleCur?.name ?? ''}」重新生成` : `按「${styleCur?.name ?? ''}」生成 3 张`),
          coverBusy,
          () => { void dispatchCover() },
        )}
      </div>
      {coverImages.length > 0 ? (
        <div className={css.wizActions}>
          {primaryBtn('完成', false, finish)}
        </div>
      ) : null}
    </>)
  }

  const showWaitBanner = hasVideo && wfStatus === 'wait_user' && !ackWaitUser
  return shell(<>
    <div className={css.wizTitle}>{hasVideo ? '口播视频已生成' : '还没拿到成品'}</div>
    {/* ⭐O344：wait_user 有片 → 先让你看片，同时如实提示「有一件事等你定」。
        用户点「确认完成」只是确认知晓（本地 ack），仍可继续做封面/发布。 */}
    {showWaitBanner ? (
      <div
        className={css.wizSummary}
        style={{ fontSize: 13, borderLeft: '3px solid #d97706', paddingLeft: 10 }}
      >
        <div>模型已经交出成片，但有一件事等你定：</div>
        {wfDetail !== '' ? <div style={{ marginTop: 4 }}>{wfDetail}</div> : null}
        <div className={css.wizActions} style={{ marginTop: 8 }}>
          {ghostBtn('回去改参数', () => goLook('ready'))}
          {primaryBtn('确认完成', false, () => { setAckWaitUser(true); setWfStatus('done') })}
        </div>
      </div>
    ) : null}
    <div className={css.wizSub}>
      {hasVideo
        ? '可以在这里直接预览、下载，也可以做封面或去发布。'
        : '这次没有收到成片文件。可以回去改一下参数重试，或到左侧对话里看看执行到了哪一步。'}
    </div>
    {hasVideo ? (
      <QualityUpgradePanel
        open={upgradeOpen}
        current={upgradedTier ?? resolution}
        busy={upgrade2kBusy}
        onUpgrade={() => { upgradeTo2k() }}
      />
    ) : null}
    {upgrade2kNote !== '' ? (
      <div className={css.wizSub} style={{ marginTop: 6 }}>{upgrade2kNote}</div>
    ) : null}
    {refineNote !== '' ? (
      <div className={css.wizSub} style={{ marginTop: 6 }}>{refineNote}</div>
    ) : null}
    {hasVideo && videoUrl !== undefined ? (
      <video
        src={`${videoUrl}#t=0.1`}
        controls
        preload="metadata"
        poster={`${videoUrl.replace(/^\/hl\/local-media\?path=/, '/hl/local-media?poster=1&path=')}`}
        style={{ width: '100%', borderRadius: 10, marginTop: 8 }}
      />
    ) : null}
    {!hasVideo && copyDraft.trim() !== '' ? (
      <div className={css.wizSummary} style={{ fontSize: 13 }}>口播稿已保留，重试不用重写。</div>
    ) : null}

    {hasVideo ? (
      <div style={{ marginTop: 14 }}>
        <div className={css.wizFieldLabel}>动效包装风格（真实动效包装 · 左右滑动 · 悬浮播样片 · 换风格/微调零视频生成费）</div>
        <MotionStyleCarousel styles={subStyles} activeId={subStyleId} hoverId={hoverSubId}
          busyId={subBusy ? subStyleId : null}
          onSelect={(st) => { if (!subBusy) { setSubStyleId(st.id); void applySubtitleStyle(st) } }}
          onHover={setHoverSubId} />
        <MotionTuneBar tune={motionTune} disabled={subBusy} onChange={updateMotionTune} />
        {subBusy ? <div className={css.wizSub} style={{ marginTop: 6 }}>正在用「{activeMotionStyle?.name}」重新渲染包装（干净母版不变）…</div> : null}
        {subError !== '' ? <div className={css.wizSub} style={{ marginTop: 6, color: '#b91c1c' }}>⚠️ {subError}</div> : null}
      </div>
    ) : null}

    {/* ⭐O321：两个新增出口（只在有片时出现 —— 没片时点封面/发布没有意义） */}
    {hasVideo ? (
      <>
        {/* ⭐O573（1219 用户令）：每行最多 2 个按钮（防窄栏溢出）。 */}
        <div className={css.wizActions} style={{ marginTop: 4 }}>
          {(upgradedTier ?? resolution) !== '2K'
            ? ghostBtn(upgradeOpen ? '收起升级' : '升级更高画质', () => { setUpgradeOpen(v => !v) })
            : null}
          {ghostBtn(refineBusy ? '正在导入…' : '人工精修', () => { void openManualRefine() })}
        </div>
        <div className={css.wizActions} style={{ marginTop: 4 }}>
          {ghostBtn('做封面', () => { setCoverScreenOpen(true) })}
          {ghostBtn('☆ 保存为我的模板', () => {
            setSavePresetName(`${characterAsset?.name ?? 'AI 形象'} · ${activeMotionStyle?.name ?? subStyleId}`)
            setSavePresetOpen(v => !v)
          })}
        </div>
        <div className={css.wizActions} style={{ marginTop: 4 }}>
          {ghostBtn('导出 SRT 字幕', () => {
            const url = URL.createObjectURL(new Blob([buildKouboSrt(copyDraft, totalSecondsOf(duration, customSeconds, topic, speed))], { type: 'text/plain;charset=utf-8' }))
            const a = document.createElement('a')
            a.href = url
            a.download = `koubo-${Date.now()}.srt`
            a.click()
            URL.revokeObjectURL(url)
          })}
          {ghostBtn('复制标题与话题', () => {
            const meta = derivePublishMeta(copyDraft)
            void navigator.clipboard?.writeText(`${meta.title}\n${meta.tags}`)
          })}
        </div>
        <div className={css.wizActions} style={{ marginTop: 4 }}>
          {ghostBtn('去发布', () => { handoffToPublish() })}
        </div>
      </>
    ) : null}

    {hasVideo && savePresetOpen ? (
      <div style={{ padding: '8px 10px', borderRadius: 10, border: '1px solid rgba(128,128,128,0.25)', marginBottom: 8 }}>
        <div className={css.wizFieldLabel}>保存为我的口播模板（下次只改主题即可开做）</div>
        <div style={BOX}>
          <input type="text" value={savePresetName} maxLength={40} placeholder="模板名称"
            onChange={e => setSavePresetName(e.target.value)} style={INP} />
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, margin: '6px 0' }}>
          <input type="checkbox" checked={savePresetDefault} onChange={e => setSavePresetDefault(e.target.checked)} />
          设为默认模板
        </label>
        <div className={css.wizActions} style={{ marginTop: 4 }}>
          {ghostBtn('取消', () => setSavePresetOpen(false))}
          {primaryBtn(presetBusy ? '保存中…' : '保存模板', presetBusy, () => { void saveCurrentPreset() })}
        </div>
      </div>
    ) : null}
    {hasVideo && presetWarning !== '' ? (
      <div className={css.wizSub} style={{ color: presetWarning.startsWith('✅') ? '#15803d' : '#b45309' }}>{presetWarning}</div>
    ) : null}

    <div className={css.wizActions}>
      {hasVideo ? ghostBtn('再做一条', () => { setPilotVideo(''); setPilotCleanPath(''); setPilotApproved(false); setStoryboardImages([]); setStoryboardConfirmed([]); setStoryboardSheet(''); setCleanMasterPath(''); goLook('topic') }) : ghostBtn('回去改参数', () => goLook('ready'))}
      {hasVideo ? primaryBtn('完成', false, finish) : primaryBtn('重试', false, () => { void dispatchGenerate(true) })}
    </div>
  </>)
}
