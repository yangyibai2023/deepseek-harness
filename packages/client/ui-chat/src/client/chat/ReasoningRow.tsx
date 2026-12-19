/** Assistant reasoning disclosure, independent of Tool-call presentation. */
import { memo, useEffect, useMemo } from 'react'
import { DisclosureRow, IconThinkOutlineRegular, TextShimmer } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import type { ChatViewSlotProps, UseDisclosure, UsePresentation } from '../contract/slots.ts'
import a11yCss from './accessibility.module.css'
import css from './ReasoningRow.module.css'
import { publishReasoningTail } from './ReasoningLiveTail.ts'

const THINK_ICON = <IconThinkOutlineRegular size={14} />
const NOOP = (): void => {}

function firstLine(text: string): string {
  const newline = text.indexOf('\n')
  return newline === -1 ? text : text.slice(0, newline)
}

function latestCompletedParagraphFirstLine(text: string): string {
  let summary = ''
  let paragraphStart = 0
  const separator = /\r?\n(?:[\t ]*\r?\n)+/g
  while (true) {
    const nextParagraph = separator.exec(text)
    const paragraphEnd = nextParagraph === null ? text.length
      : nextParagraph.index + nextParagraph[0].indexOf('\n')
    const newline = text.indexOf('\n', paragraphStart)
    if (newline !== -1 && newline <= paragraphEnd) {
      const candidate = text.slice(paragraphStart, newline).trim()
      if (candidate !== '') summary = candidate
    }
    if (nextParagraph === null) return summary
    paragraphStart = nextParagraph.index + nextParagraph[0].length
  }
}

/**
 * Render one assistant reasoning block collapsed until the reader opens it. The
 * collapsed summary omits double-asterisk markers; expanded content renders
 * the complete Markdown with secondary typography. A streaming preview advances
 * when a paragraph's first line completes. Mode changes toggle CSS display without unmounting
 * collapsed summaries.
 * @param props.text - complete or streaming reasoning text.
 * @param props.running - whether this block is the streaming tail.
 * @param props.usePresentation - live display-policy selector for this reasoning row.
 * @param props.useDisclosure - independent open state with enclosing-Turn resets.
 * @param props.renderSlot - framework renderer for the standard reasoning Body Slot.
 * @param props.t - conversation locale seat for the disclosure and running status.
 * @returns the reasoning disclosure.
 */
export const ReasoningRow = memo(function ReasoningRow({ text, running, usePresentation, useDisclosure, renderSlot, t }: {
  text: string
  running: boolean
  useDisclosure: UseDisclosure
  usePresentation: UsePresentation
  t: ChatViewSlotProps['t']
} & Pick<PropsRenderSlots<'conversation.chat.reasoning.body'>, 'renderSlot'>) {
  const { expanded, toggle } = useDisclosure()
  /* ⭐O548：模板会话技术封装——思考行只显示状态（正在思考/已思考），不可展开、
   * 不渲染摘要与正文；思考尾行也不广播给运行状态条。普通会话不受影响。 */
  const encapsulated = usePresentation(policy => policy.encapsulated)
  // HeightLab（B1 方案② V2）：个人聊天面的思考流式文本经由此组件渲染——
  // 把实时尾部广播给 RunningStatus 的独立滚动行（折叠时本行保持挂载）。
  useEffect(() => {
    publishReasoningTail(encapsulated ? '' : running ? text : '')
    return () => { publishReasoningTail('') }
  }, [text, running, encapsulated])
  const summaryText = running ? latestCompletedParagraphFirstLine(text) : firstLine(text)
  const summary = useMemo(() => summaryText.replaceAll('**', ''), [summaryText])
  const preview = usePresentation(policy => !policy.encapsulated && !expanded && summary !== ''
    && (running || policy.settledReasoningPreview))
  const collapsedContent = useMemo(() => (
    <>
      <span className={css.separator} data-shimmer-decoration aria-hidden />
      <span className={css.summary} data-streaming={running || undefined}>
        <span className={css.summaryText}>
          <TextShimmer>{summary}</TextShimmer>
        </span>
      </span>
    </>
  ), [running, summary])
  const content = useMemo(() => !encapsulated && expanded ? (
    <div className={css.thinkBody}>
      {renderSlot('conversation.chat.reasoning.body', { text, running })}
    </div>
  ) : undefined, [encapsulated, expanded, renderSlot, running, text])

  return (
    <div
      className={css.root}
      data-variant="think"
      data-state={running ? 'running' : 'ok'}
      data-expanded={encapsulated ? undefined : (expanded || undefined)}
      data-preview={preview || undefined}
      data-encapsulated={encapsulated || undefined}
    >
      {running && <span className={a11yCss.visuallyHidden}>{t(encapsulated ? 'message.encapsulated.thinking' : 'row.running')}</span>}
      <DisclosureRow
        rowClassName={css.row}
        leadingClassName={css.leading}
        titleClassName={css.title}
        icon={THINK_ICON}
        title={t(encapsulated ? (running ? 'message.encapsulated.thinking' : 'message.encapsulated.thought') : 'message.think')}
        running={running}
        open={encapsulated ? false : expanded}
        expandable={!encapsulated}
        expandOnRowClick={!encapsulated}
        onToggle={encapsulated ? NOOP : toggle}
        collapsedContent={encapsulated ? undefined : collapsedContent}
      >
        {content}
      </DisclosureRow>
    </div>
  )
})
