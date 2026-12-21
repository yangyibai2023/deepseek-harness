/**
 * ⭐O548（1219 用户令「任务清单不要使用技术术语，只显示步骤，做一层包装」）：
 * deterministic display wrapper for template-Session todo lists.
 *
 * The underlying `todo/write` events, projections, logs, and right-side wizard
 * progress stay untouched. Only the user-visible strip swaps raw model text for
 * plain-language steps: technical tokens (tool ids, file paths, filenames,
 * engine/abbreviations) are stripped, and when the cleaned text is empty or
 * still looks technical the wrapper falls back to the template's standard
 * business step names by position.
 */
import type { TodoItem, TodoTiming } from '@deepseek-ai/dsh-tool-todo/client'

/** One step as the user sees it in a template conversation. */
export interface TemplateTodoView {
  readonly content: string
  readonly status: TodoItem['status']
  readonly activeForm?: string | undefined
  readonly result?: string | undefined
  readonly error?: string | undefined
  /** Original `content` — still keys `todoTiming.entries`. */
  readonly sourceKey: string
}

/** Standard user-language steps per template (keys match workflowStage TEMPLATE_STAGES names). */
export const TEMPLATE_STANDARD_STEPS: Readonly<Record<string, readonly string[]>> = {
  视频复刻: ['看懂原片', '确认方案', '准备素材', '生成视频', '检查成片', '合成交付'],
  口播视频: ['准备素材', '撰写文案', '制作声音', '生成视频', '检查成片', '交付成片'],
  带货视频: ['看懂原片', '确认方案', '撰写文案', '生成视频', '检查成片', '交付成片'],
  Vlog视频: ['准备素材', '规划分镜', '生成视频', '检查成片', '交付成片'],
  小红书图文: ['拆解主题', '撰写文案', '准备配图', '生成内容', '交付成片'],
  电商图片: ['准备素材', '确认方案', '生成图片', '检查图片', '交付成片'],
  海报图片: ['准备素材', '确认方案', '生成海报', '交付成片'],
  PPT生成: ['列大纲', '写内容', '排版设计', '生成文件', '交付成片'],
}

const GENERIC_FALLBACK_STEPS: readonly string[] = ['准备阶段', '制作阶段', '检查阶段', '完成阶段']

const TEMPLATE_KEYWORDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/视频复刻|爆款.*复刻|复刻/, '视频复刻'],
  [/口播/, '口播视频'],
  [/带货/, '带货视频'],
  [/vlog/i, 'Vlog视频'],
  [/小红书/, '小红书图文'],
  [/电商|商品图|详情图/, '电商图片'],
  [/海报/, '海报图片'],
  [/ppt|演示文稿/i, 'PPT生成'],
]

/** Resolve the standard step list for one template label (may include a stage suffix like「口播视频 · 生成封面」). */
export function standardStepsForTemplate(template: string | null | undefined): readonly string[] {
  if (typeof template !== 'string' || template.trim() === '') return GENERIC_FALLBACK_STEPS
  const label = template.trim()
  const exact = TEMPLATE_STANDARD_STEPS[label]
  if (exact !== undefined) return exact
  for (const [name, steps] of Object.entries(TEMPLATE_STANDARD_STEPS)) {
    if (label.includes(name)) return steps
  }
  for (const [pattern, name] of TEMPLATE_KEYWORDS) {
    if (!pattern.test(label)) continue
    const matched = TEMPLATE_STANDARD_STEPS[name]
    if (matched !== undefined) return matched
  }
  return GENERIC_FALLBACK_STEPS
}

/** Technical tokens that must never reach a template user's step strip. */
const TECH_WORDS = [
  'TODO', 'QC', 'VLM', 'LLM', 'JSON', 'API', 'URL', 'HTTP', 'HTTPS', 'SSE', 'CLI', 'SDK', 'MCP',
  'TTS', 'STT', 'ASR', 'OCR', 'GPU', 'CPU', 'FFmpeg', 'Ref2VA', 'MiniMax-?H3', 'H3', 'DeepSeek',
  'GPT', 'Claude', 'Gemma', 'Qwen', 'GLM', 'prompt', 'token', 'seg_[A-Za-z0-9_]+', 'seg\\d+',
  'v\\d+(?:\\.\\d+)*',
].join('|')
const TECH_ENGLISH_RE = new RegExp([
  String.raw`mcp__[A-Za-z0-9_]+__[A-Za-z0-9_]+`,
  String.raw`heightlab_[A-Za-z0-9_]+`,
  `\\b(?:${TECH_WORDS})\\b`,
  String.raw`\b[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]+\b`,
].join('|'), 'gi')

/** Paths, filenames with extensions, and Windows drive paths. */
const TECH_PATH_RE = new RegExp([
  String.raw`(?:[A-Za-z]:[\\/]|~[\\/]|\/Users\/|\/home\/|\/private\/|\/var\/|\/tmp\/)[^\s"')\]]*`,
  String.raw`\b[\w./-]+\.(?:json|jsonl|ts|tsx|js|mjs|cjs|py|sh|mp4|mov|webm|mkv|png|jpe?g|webp|gif|wav|mp3|m4a|aac)` +
    String.raw`\.(?:srt|vtt|txt|md|yaml|yml|log)\b`,
].join('|'), 'gi')

/** Business-neutral replacements for common technical actions. */
const HEAD_VERB_RE = /^(?:调用|读取|解析|写入|执行|提交|落盘|生成|跑|抓取|扫描)\s*/u

/** Chinese internal-process words that are not user business language. */
const TECH_ZH_RE = new RegExp([
  '12\\s*维', '十二维', '自检', '闸门', '分段编号', '去重键', '参数化', '模型输出', '工具调用',
  '函数调用', '回传', '落盘', '写盘', '哈希', '接口', '字段', '报错堆栈', '堆栈', '日志', '脚本',
  '命令行', '终端输出', '提示词', '字符数?', '\\d+\\s*字符', 'token数?', '参数', '文件名',
  '文件路径', '路径', '编号',
].join('|'), 'gu')

const ASCII_ONLY_TECH_RE = /[\x00-\x7F]/

function tidy(text: string): string {
  return text
    .replace(/[（(]\s*[)）]/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,，;；:：、.。-]+|[\s,，;；:：、.。-]+$/g, '')
    .trim()
}

/** Whether a candidate string still leaks technical detail to the user. */
export function looksTechnical(text: string): boolean {
  if (text === '') return true
  if (TECH_ENGLISH_RE.test(text) || TECH_PATH_RE.test(text) || TECH_ZH_RE.test(text)) return true
  if (/[A-Za-z]{5,}/.test(text)) return true
  if (text.includes('/') || text.includes('\\')) return true
  if (ASCII_ONLY_TECH_RE.test(text) && /[A-Za-z]/.test(text)) return true
  return false
}

/**
 * Deterministically clean one model-authored step text.
 * @param raw - original text from a todo item field.
 * @returns cleaned user-facing text; empty string when nothing usable remains.
 */
export function sanitizeUserStepText(raw: string | undefined): string {
  if (typeof raw !== 'string') return ''
  const before = raw
  let text = raw
    .replace(TECH_PATH_RE, ' ')
    .replace(TECH_ENGLISH_RE, ' ')
    .replace(TECH_ZH_RE, ' ')
    /* Internal task/session ids like 20261218_114607 are never user-facing. */
    .replace(/\b\d{6,}[_-][A-Za-z0-9_-]+\b/g, ' ')
    .replace(/\b[A-Za-z0-9]{6,}_[A-Za-z0-9_]+\b/g, ' ')
    /* Durations / counts appended to a step title are noise, not the step itself. */
    .replace(/[（(]?\s*\d+\s*分\s*\d+\s*秒\s*[)）]?/g, ' ')
    .replace(/[（(]?\s*\d+\s*秒\s*[)）]?/g, ' ')
    .replace(/[（(]?\s*\d+\s*分钟\s*[)）]?/g, ' ')
    .replace(/[（(]?\s*\d+\s*%\s*[)）]?/g, ' ')
  const hadTech = text !== before
  text = tidy(text)
  if (hadTech) {
    /* After stripping technical tokens, drop a dangling engineering verb and
     * leading particles left behind by the removed fragments. */
    const withoutVerb = tidy(text.replace(HEAD_VERB_RE, ''))
    if (/^[的地得着过和与及]/u.test(withoutVerb)) return ''
    const stripped = tidy(withoutVerb.replace(/^[\s\d/]+/u, ''))
    if (/^(?:正在|调用|执行|准备|处理|生成|读取|解析|写入|提交|完成|已)+$/u.test(stripped)) return ''
    if (stripped.length >= 3) text = stripped
    else return ''
  }
  if (text.length < 2) return ''
  if (looksTechnical(text)) return ''
  return text
}

function standardStepAt(template: string | null | undefined, index: number, status: TodoItem['status']): string {
  const steps = standardStepsForTemplate(template)
  const step = steps[index]
  if (step !== undefined) return step
  if (status === 'completed') return '已完成'
  if (status === 'in_progress') return '处理中'
  return '后续处理'
}

/**
 * ⭐O559（1219 用户令「任务卡片展示时不要告诉大家我们干什么，而是用能向用户展示的内容」）：
 * 模板会话的任务卡**只展示模板的标准业务步骤**（按语义匹配 + 去重 + 位置兜底），
 * ⛔ 不展示模型写的内部工作描述 / 详细结论 / 正在做什么——用户只需要知道「进行到哪一步」。
 * @param raw - model-authored step text (used only to pick a matching standard step).
 * @param template - template display label.
 * @param index - position in the list (fallback when no keyword matches).
 * @param status - todo status (for overflow fallback).
 * @param used - steps already assigned to earlier items (prevent duplicate labels).
 * @returns curated user-facing step label.
 */
function curatedStandardStep(
  raw: string | undefined,
  template: string | null | undefined,
  index: number,
  status: TodoItem['status'],
  used: Set<string>,
): string {
  const steps = standardStepsForTemplate(template)
  const text = typeof raw === 'string' ? raw : ''
  const pick = (candidate: string | undefined): string | undefined => {
    if (candidate === undefined || candidate === '') return undefined
    if (used.has(candidate)) return undefined
    used.add(candidate)
    return candidate
  }
  if (text !== '') {
    const direct = steps.find(step => step !== '' && text.includes(step))
    const pickedDirect = pick(direct)
    if (pickedDirect !== undefined) return pickedDirect
    /* Keyword → standard-step hints (generic business words, no technical terms). */
    const hints: ReadonlyArray<readonly [RegExp, string]> = [
      [/拆解|看懂|分析|转写|识别|钩子|镜头|字幕|文案/, '看懂原片'],
      [/确认|方案/, '确认方案'],
      [/准备|素材|切段|分段/, '准备素材'],
      [/生成|制作|画面|视频|图片|海报|撰写|声音|配图|分镜/, '生成视频'],
      [/检查|核对|验收|质检/, '检查成片'],
      [/合成|拼合|交付|成片|整理|排版|生成文件/, '合成交付'],
    ]
    for (const [re, label] of hints) {
      if (!re.test(text)) continue
      const hit = steps.find(step => label.includes(step) || step.includes(label))
      const picked = pick(hit)
      if (picked !== undefined) return picked
    }
  }
  /* Position fallback: first unused standard step from index onward, then earliest unused. */
  for (let i = index; i < steps.length; i += 1) {
    const picked = pick(steps[i])
    if (picked !== undefined) return picked
  }
  for (const step of steps) {
    const picked = pick(step)
    if (picked !== undefined) return picked
  }
  return standardStepAt(template, index, status)
}

/**
 * ⭐O559：模板会话对话正文脱敏——去掉本地文件链接与内部路径/文件名，
 * 防止用户在聊天里拿到任务目录的文件路径（拆解报告/分镜图/提示词记录等）。
 * 普通会话不调用此函数（行为不变）。
 */
export function sanitizeEncapsulatedChatText(text: string): string {
  if (typeof text !== 'string' || text === '') return text
  let out = text
  /* Markdown 链接/图片：目标是本地路径（非 http/https/mailto）→ 只保留安全标签文字（或整条删除）。 */
  out = out.replace(/!?\[([^\]\n]*)\]\(([^)\n]*)\)/g, (m, label: string, target: string) => {
    const t = target.trim().replace(/^<|>$/g, '')
    if (/^(https?:|mailto:|#)/i.test(t)) return m
    const safeLabel = label.replace(/[\\/]/g, '').replace(/\.(?:md|json|jsonl|txt|srt|jpg|jpeg|png|webp|mp4|mov|webm|ts|tsx|js|mjs|sh)$/i, '').trim()
    return safeLabel !== '' && !looksTechnical(safeLabel) ? safeLabel : ''
  })
  /* 裸的本地绝对路径 / 相对任务目录路径 / 内部文件名。 */
  out = out
    .replace(/(?:[A-Za-z]:[\\/]|~[\\/]|\/(?:Users|home|private|var|tmp)\/)[^\s"'<>）)，。；]*/g, '')
    .replace(/\b(?:videos\/replication|workflow-state|scene_manifest\.json|media_profile\.json|decompose\.md|storyboard_grid\.jpg|subtitle\.srt|product_refs\.json|physics_verdicts\.json|exposure_map\.json|prompts\/seg\d+\.txt)\b/g, '')
    .replace(/\b(?:heightlab_[A-Za-z0-9_]+|mcp__[A-Za-z0-9_]+__[A-Za-z0-9_]+|Ref2VA|H3|FFmpeg)\b/g, '')
  return out.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
}

/** Context controlling whether the wrapper runs at all. */
export interface TemplateTodoWrapContext {
  readonly encapsulated: boolean
  readonly template: string | null
}

/**
 * Wrap a raw todo projection for display in a template conversation.
 * Ordinary conversations return the items unchanged (sourceKey = content).
 * @param todos - raw projected todo list.
 * @param timing - derived timing (accepted for signature symmetry; keys stay on sourceKey).
 * @param ctx - template-session context.
 * @returns display items preserving order, status, timing keys, and failure state.
 */
export function wrapTemplateTodos(
  todos: readonly TodoItem[],
  _timing: TodoTiming | undefined,
  ctx: TemplateTodoWrapContext,
): TemplateTodoView[] {
  if (!ctx.encapsulated) {
    return todos.map(item => ({
      content: item.content,
      status: item.status,
      activeForm: item.activeForm,
      result: item.result,
      error: item.error,
      sourceKey: item.content,
    }))
  }
  const used = new Set<string>()
  /* ⭐O616（R4，1222）：**步骤卡按模板标准步骤顺序展示**（看懂原片→确认方案→准备素材→生成视频→检查成片→合成交付）。
   * 事故：模型 todo 顺序任意（确认方案/生成视频/看懂原片/合成交付）→ 卡片顺序错乱、语义错位；
   * 现在先映射标准步骤，再按标准步骤顺序稳定排序（状态跟着各自的原始 todo 走）。 */
  const steps = standardStepsForTemplate(ctx.template)
  const mapped = todos.map((item, index) => ({
    item,
    content: curatedStandardStep(item.content, ctx.template, index, item.status, used),
  }))
  const orderOf = (s: string): number => {
    const i = steps.indexOf(s)
    return i < 0 ? 999 : i
  }
  mapped.sort((a, b) => orderOf(a.content) - orderOf(b.content))
  return mapped.map(({ item, content }) => ({
    content,
    status: item.status,
    activeForm: undefined,
    result: undefined,
    error: item.error !== undefined ? '这一步没有完成，请稍后重试' : undefined,
    sourceKey: item.content,
  }))
}
