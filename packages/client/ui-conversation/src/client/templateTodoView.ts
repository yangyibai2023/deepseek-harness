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

function cleanActiveForm(raw: string | undefined): string | undefined {
  const text = sanitizeUserStepText(raw)
  if (text === '') return undefined
  return text.startsWith('正在') ? text : `正在${text}`
}

function cleanResult(raw: string | undefined): string | undefined {
  const text = sanitizeUserStepText(raw)
  return text === '' ? undefined : text
}

function cleanError(raw: string | undefined): string | undefined {
  if (typeof raw !== 'string' || raw.trim() === '') return undefined
  const text = sanitizeUserStepText(raw)
  return text === '' ? '这一步没有完成，请重试' : text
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
  return todos.map((item, index) => {
    const cleaned = sanitizeUserStepText(item.content)
    /* Detailed multi-clause engineering sentences (e.g. 「产品图白底归一化 + 产品特征清点 + 物理判定」)
     * are not a "step" the user should read: fall back to the template's standard step. */
    const tooDetailed = cleaned.length > 14 || /[+＋×、，,；;]/.test(cleaned) || /\s并\s/.test(cleaned) || /时间线|秒/.test(cleaned)
    const content = cleaned === '' || tooDetailed ? standardStepAt(ctx.template, index, item.status) : cleaned
    const rawResult = cleanResult(item.result)
    const result = rawResult !== undefined && rawResult.length <= 18 ? rawResult : undefined
    return {
      content,
      status: item.status,
      activeForm: cleanActiveForm(item.activeForm),
      result,
      error: cleanError(item.error),
      sourceKey: item.content,
    }
  })
}
