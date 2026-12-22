import { Fragment, memo, useEffect, useMemo, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { PendingSubmission } from '@deepseek-ai/dsh-api-session-controller/client'
import type { MessageImageSource } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { fileExtension, FileTypeIcon, fileSizeText, JsonBlock, projectUserText, StateDot, TextShimmer, type UserTextReferences } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ChatNodeOwnerProps, ChatNodeViewProps, ChatViewSlotProps } from '../contract/slots.ts'
import type { ModelRetryNode, TurnErrorNode, UserMessageNode } from '../contract/snapshot.ts'
import { CompactionItem } from './CompactionItem.tsx'
import { CompactionWarnItem } from './CompactionWarnItem.tsx'
import { ContextInjectionRow } from './ContextInjectionRow.tsx'
import { MessageIconActions } from './MessageIconActions.tsx'
import { HEIGHTLAB_UNKNOWN_BLOCK_TEXT, heightlabFriendlyErrorCode, heightlabFriendlyErrorText } from './heightlab-friendly.ts'
import { resolveTurnVerdict } from './turn-verdict.ts'
import css from './MessageItem.module.css'

type UserImage = Extract<UserMessageNode['content'][number], { type: 'image' }>
type UserFile = Extract<UserMessageNode['content'][number], { type: 'file' }>
type PresentedAttachment =
  | { readonly type: 'image'; readonly image: MessageImageSource }
  | { readonly type: 'file'; readonly file: UserFile['attachment'] }

function contentParts(content: readonly unknown[]): {
  text: string
  attachments: PresentedAttachment[]
  rest: unknown[]
} {
  const texts: string[] = []
  const attachments: PresentedAttachment[] = []
  const rest: unknown[] = []
  for (const block of content) {
    const b = block as { type?: string; text?: string; attachment?: unknown }
    if (b.type === 'text' && typeof b.text === 'string') texts.push(b.text)
    else if (b.type === 'image' && b.attachment !== undefined) {
      attachments.push({ type: 'image', image: { attachment: (b as UserImage).attachment } })
    }
    else if (b.type === 'file' && b.attachment !== undefined) {
      attachments.push({ type: 'file', file: (b as UserFile).attachment })
    }
    else rest.push(block)
  }
  return { text: texts.join(''), attachments, rest }
}

/** HeightLab bridge markers: uploaded media stored by the Host and referenced
 * by local path in the message text (see ui-conversation service.ts). */
const UPLOADED_MEDIA_MARKER = /\[用户上传了(一张图片|一个视频|一段音频)，本地路径：([^\]]+)\]/g

/** Parse the uploaded-media marker path (~/.heightlab/{media}/<userId>/<name>)
 * into the URL segments used by the loopback media routes. */
function mediaSegmentsFromPath(path: string): { userId: string; name: string } {
  const parts = path.split(/[\\/]/).filter(Boolean)
  const name = parts.pop() ?? ''
  const tail = parts[parts.length - 1] ?? ''
  const userId = /^[A-Za-z0-9_-]+$/.test(tail) ? tail : ''
  return { userId, name }
}

/** HeightLab：GenUI/面板内部注入消息只在展示层替换为友好提示，会话原文照常发给模型。 */
const GENUI_ACTION_RE = /^\[genui-action\]\s+([^。]+)。用户刚刚在(?:界面|面板)中触发了动作 "([^"]+)"/
const GENUI_PANEL_RE = /^用户执行了 \/panel 并请求：/

/**
 * HeightLab（2026-11-15，O57 六轮用户拍板）：运营快照在气泡里也折叠成一行。
 *
 * 背景：运营面板「让 AI 分析」会把 2600+ 字真实运营数据 + 五段提示词一起发给
 * 模型。输入框已改成芯片（只显示「运营快照 · 全部账号 · 11-15 01:49」），
 * 但**发送后的用户气泡**仍会把全文摊开——用户明确说「不用让用户看到发给它的
 * 具体上下文」。与上方 GenUI 同一条路子：只在**展示层**替换，会话原文
 * （session.v4.jsonl 里的 user/message）保持不变，模型照常收到全文。
 *
 * 匹配的是 buildOpsContext 的固定首行：
 *   `【运营数据快照 · 范围「全部账号」· 2026/11/15 01:49:05】`
 */
const OPS_SNAPSHOT_HEAD_RE = /^【运营数据快照 · 范围「([^」]*)」· ([^】]*)】/

function opsSnapshotLabel(text: string): string | null {
  const m = OPS_SNAPSHOT_HEAD_RE.exec(text)
  if (m === null) return null
  const scope = m[1] ?? ''
  const rawWhen = m[2] ?? ''
  /* 只取到「月-日 时:分」，去掉秒与年份——与输入框胶囊的粒度一致。
   * ⚠ 年份是 4 位（`2026/11/15 01:49:05`，toLocaleString('zh-CN')），
   * 曾写成 `(\d{1,2})\/(\d{1,2})\/(\d{4})` → 年份只能吃 2 位 → 整条匹配失败
   * → 回退显示原文整段（实测踩过）。 */
  const stamp = /(\d{4})\/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/.exec(rawWhen)
  const when = stamp === null
    ? rawWhen.trim()
    : `${(stamp[2] ?? '').padStart(2, '0')}-${(stamp[3] ?? '').padStart(2, '0')} `
      + `${(stamp[4] ?? '').padStart(2, '0')}:${stamp[5] ?? ''}`
  return `运营快照 · ${scope} · ${when}`
}

function genuiFriendlyText(text: string): string {
  if (text.startsWith('[genui-action]')) {
    const label = /组件数据:\s*\{[^}]*"label"\s*:\s*"([^"]+)"/.exec(text)?.[1]
      ?? GENUI_ACTION_RE.exec(text)?.[2]
      ?? '界面操作'
    return `你触发了「${label}」`
  }
  if (GENUI_PANEL_RE.test(text)) return '你更新了会话面板'
  const ops = opsSnapshotLabel(text)
  if (ops !== null) return ops
  return text
}

function retrySeconds(milliseconds: number): number {
  return Math.max(1, Math.ceil(milliseconds / 1_000))
}

interface RetryCountdown {
  deadline: number
  seconds: number
}

function failureMessage(
  message: string,
  code: unknown,
  t: ChatViewSlotProps['t'],
): string {
  // HeightLab 2026-10-13（回植 2026-10-17）：结构化分类失败只出用户语言；
  // 原文（含网关内部术语）不透传。
  if (code === 'ACCOUNT_SIGNED_OUT') return t('message.failure.accountSignedOut')
  if (code === 'ACCOUNT_SIGN_IN_REQUIRED') return t('message.failure.accountSignInRequired')
  if (code === 'QUOTA' || code === 'ACCOUNT_QUOTA') return t('message.failure.quota')
  if (code === 'MODEL_UNAVAILABLE') return t('message.failure.modelUnavailable')
  if (code === 'AUTH') return t('message.failure.auth')
  /* ⭐O240（1216）：其余结构化失败码也按码出人话（不把上游英文原文给用户看）。 */
  const byCode = heightlabFriendlyErrorCode(code)
  if (byCode !== null) return byCode
  return message
}

function ModelRetryItem({ node, active, t }: {
  node: ModelRetryNode
  active: boolean
  t: ChatViewSlotProps['t']
}) {
  // Anchor the host-scheduled delay to this browser's first render of the
  // retry node. Host event time and Date.now() may belong to different clocks.
  const deadline = useMemo(() => Date.now() + node.delayMs, [node.delayMs, node.seq])
  const scheduledSeconds = retrySeconds(node.delayMs)
  const maximum = node.mode === 'normal' ? node.maxRetries : '∞'
  const [countdown, setCountdown] = useState<RetryCountdown>(() => ({
    deadline,
    seconds: retrySeconds(deadline - Date.now()),
  }))
  const remainingSeconds = countdown.deadline === deadline
    ? countdown.seconds
    : retrySeconds(deadline - Date.now())

  useEffect(() => {
    if (!active) return
    const updateCountdown = (): number => {
      const next = retrySeconds(deadline - Date.now())
      setCountdown(current => (
        current.deadline === deadline && current.seconds === next
          ? current
          : { deadline, seconds: next }
      ))
      return next
    }
    if (updateCountdown() === 1) return
    const timer = window.setInterval(() => {
      if (updateCountdown() === 1) window.clearInterval(timer)
    }, 250)
    return () => { window.clearInterval(timer) }
  }, [active, deadline])

  const label = active
    ? t('message.retry.active')
    : node.retryState === 'cancelled'
      ? t('message.retry.cancelled')
      : node.retryState === 'started'
        ? t('message.retry.started')
        : t('message.retry.scheduled')
  const seconds = active ? remainingSeconds : scheduledSeconds

  return (
    <details className={css.retryRow} data-active={active || undefined}>
      <summary className={css.retrySummary}>
        <span className={css.retryText} role="status">
          <TextShimmer active={active}>
            {t('message.retry.status', { label, retry: node.retry, maximum, seconds })}
          </TextShimmer>
        </span>
      </summary>
      <div className={css.retryDetails}>
        <div>
          <span className={css.retryDetailLabel}>{t('message.retry.delay')}</span>
          {t('duration.milliseconds', { milliseconds: Math.round(node.delayMs) })}
        </div>
        <div>
          <span className={css.retryDetailLabel}>{t('message.retry.failure')}</span>
          {heightlabFriendlyErrorText(failureMessage(node.failure.message, node.failure.code, t))}
        </div>
      </div>
    </details>
  )
}

/** Persistent, turn-positioned feedback for a terminal failure. */
function TurnErrorItem({ node, t }: {
  node: TurnErrorNode
  t: ChatViewSlotProps['t']
}) {
  // HeightLab 2026-10-13：额度/鉴权失败即时通知输入框余额提示条刷新，
  // 并为 QUOTA 提供「充值」直达入口（打开账户设置的充值区）。
  useEffect(() => {
    if (node.code === 'QUOTA' || node.code === 'AUTH') {
      window.dispatchEvent(new CustomEvent('hl:turn-failed', { detail: { code: node.code } }))
    }
  }, [node.code])
  // HeightLab（2026-10-17）：终态错误先过仲裁器，一个回合只出一处判决。
  // 限流/通用失败的实际提示走输入框上方横幅，这里不再重复点亮。
  const verdict = resolveTurnVerdict({ code: node.code, message: node.message })
  // HeightLab 2026-11-03（0.5.3 批 5，B9 二期）：媒体卡片行动按钮——
  // 不同错误类型给不同行动按钮（充值/重试/查看资产/重新登录），
  // 不再只有 QUOTA 有「充值」按钮。
  const renderActionButton = (): ReactNode => {
    switch (verdict.recovery) {
      case 'recharge':
        return (
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('hl:open-settings-section', { detail: { section: 'heightlab-account' } }))}
            style={actionButtonStyle}
          >
            {t('message.failure.recharge')}
          </button>
        )
      case 'sign-in':
        return (
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('hl:navigate-login'))}
            style={actionButtonStyle}
          >
            {t('message.failure.signIn')}
          </button>
        )
      case 'settings':
        return (
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('hl:open-settings-section', { detail: { section: 'models' } }))}
            style={actionButtonStyle}
          >
            {t('message.failure.checkSettings')}
          </button>
        )
      case 'resend':
      case 'wait':
        return (
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('hl:retry-turn'))}
            style={actionButtonStyle}
          >
            {t('message.failure.retry')}
          </button>
        )
      default:
        return null
    }
  }
  const actionButtonStyle: CSSProperties = {
    marginTop: 6, display: 'inline-block', padding: '5px 14px',
    borderRadius: 6, border: '1px solid #d9d9d9', background: '#fff',
    color: '#1a1a1a', fontSize: 12, cursor: 'pointer',
  }
  if (!verdict.showInBubble) return null
  return (
    <div className={css.turnErrorRow} role="status" data-turn-verdict={verdict.kind}>
      <StateDot state="error" className={css.turnErrorDot} />
      <div className={css.turnErrorCopy}>
        <span className={css.turnErrorTitle}>{t(verdict.titleKey)}</span>
        <span className={css.turnErrorMessage}>{heightlabFriendlyErrorText(failureMessage(node.message, node.code, t))}</span>
        {renderActionButton()}
      </div>
    </div>
  )
}

/** Persistent, turn-positioned notice for a turn ended at the output-token cap. */
function TurnMaxTokensItem({ t }: {
  t: ChatViewSlotProps['t']
}) {
  return (
    <div className={css.turnErrorRow} role="status">
      <StateDot state="warning" className={css.turnErrorDot} />
      <div className={css.turnErrorCopy}>
        <span className={css.maxTokensTitle}>{t('message.maxTokens')}</span>
        <span className={css.turnErrorMessage}>{t('message.maxTokens.hint')}</span>
      </div>
    </div>
  )
}

/** HeightLab：用户文本中的上传媒体标记替换为内联 <img>/<video>
 * （宿主 loopback 路由伺服）；sessionLabels/skillNames 必须透传，
 * 否则 @会话 提及与技能芯片不再渲染。 */
function projectUserContent(text: string, sessionLabels: readonly string[] = [], skillNames: readonly string[] = [], mode?: 'skill' | 'command', references?: UserTextReferences): ReactNode {
  const parts: ReactNode[] = []
  let cursor = 0
  let m: RegExpExecArray | null
  UPLOADED_MEDIA_MARKER.lastIndex = 0
  while ((m = UPLOADED_MEDIA_MARKER.exec(text)) !== null) {
    const prefix = text.slice(cursor, m.index)
    if (prefix) parts.push(<span key={`text-${cursor}`}>{projectUserText(prefix, sessionLabels, skillNames, mode, references)}</span>)
    const isVideo = m[1] === '一个视频'
    const isAudio = m[1] === '一段音频'
    const { userId, name } = mediaSegmentsFromPath(m[2] ?? '')
    const scope = userId ? `${encodeURIComponent(userId)}/` : ''
    const src = isVideo
      ? `/hl/videos/${scope}${encodeURIComponent(name)}`
      : isAudio
        ? `/hl/audios/${scope}${encodeURIComponent(name)}`
        : `/hl/images/${scope}${encodeURIComponent(name)}`
    const openMediaInSidebar = (): void => {
      /* O662（1223 真机回归）：用户气泡内上传视频点击必须可靠打开右栏播放——
       * 原生 controls 会吞掉 video 的 click；用外层容器 capture 兜住并暂停页内所有 video。 */
      document.querySelectorAll('video').forEach((v) => { try { v.pause() } catch { /* 已停 */ } })
      const abs = new URL(src, document.baseURI).href
      window.dispatchEvent(new CustomEvent('hl:sidebar-open-url', {
        detail: { url: abs, name: name !== '' ? name : '媒体', kind: isAudio ? 'audio' : 'video' },
      }))
    }
    parts.push(
      isVideo || isAudio
        ? (
          <div
            key={`media-${m.index}`}
            className={css.uploadedMediaBox}
            onClickCapture={(event) => { event.preventDefault(); event.stopPropagation(); openMediaInSidebar() }}
          >
            <video
              src={src}
              controls
              preload="metadata"
              className={css.uploadedMedia}
            />
          </div>
        )
        : (
          <img
            key={`media-${m.index}`}
            src={src}
            alt=""
            className={css.uploadedMedia}
          />
        ),
    )
    cursor = m.index + m[0].length
  }
  if (parts.length === 0) return projectUserText(text, sessionLabels, skillNames, mode, references)
  if (cursor < text.length) parts.push(<span key={`text-${cursor}`}>{projectUserText(text.slice(cursor), sessionLabels, skillNames, mode, references)}</span>)
  return <>{parts}</>
}

/** Right-aligned bubble shared by user and steering rows. */
function UserStyleBubble({
  content, renderMessageImages, actions, pending = false, echo = false, referenceLabels = [], skillNames = [],
  previewAttachments, references, t,
}: {
  content: readonly unknown[]
  renderMessageImages: ChatNodeOwnerProps['renderMessageImages']
  /** Optional IconActions (or similar) below the bubble; receives the joined text. */
  actions?: (text: string) => ReactNode
  /** Whether this is the Host-authoritative pre-admission steering projection. */
  pending?: boolean
  /** Whether this is a local submission echo (invisible marker; the echo renders exactly like its durable replacement). */
  echo?: boolean
  /** Exact session mention labels associated by the adjacent recall node. */
  referenceLabels?: readonly string[]
  /** Skill names the step's `skill-invocation` injections loaded for this message. */
  skillNames?: readonly string[]
  /** Local submission-echo attachments replacing the content-derived attachment sequence. */
  previewAttachments?: readonly PresentedAttachment[]
  references?: Pick<ChatNodeOwnerProps, 'openFile' | 'openSkill'>
  t: ChatViewSlotProps['t']
}): ReactNode {
  const { text, attachments: contentAttachments, rest } = contentParts(content)
  const attachments = previewAttachments ?? contentAttachments
  const compactImages = attachments.length > 1
  const displayText = genuiFriendlyText(text)
  const injected = text.startsWith('[genui-action]') || GENUI_PANEL_RE.test(text)
  const showBubble = text !== '' || rest.length > 0
  return (
    <div
      className={css.userRow}
      data-pending-steering={pending || undefined}
      data-submission-echo={echo || undefined}
    >
      <div className={css.userStack}>
        {attachments.length > 0 && (
          <div className={css.attachmentRow} data-message-attachments>
            {attachments.map((attachment, index) => attachment.type === 'image'
              ? (
                <Fragment key={`image:${index}`}>
                  {renderMessageImages({
                    images: [attachment.image],
                    align: 'end',
                    compact: compactImages,
                  })}
                </Fragment>
              )
              : (
                <span key={`file:${index}`} className={css.fileCard} title={attachment.file.name}>
                  <FileTypeIcon path={attachment.file.name} className={css.fileIcon} />
                  <span className={css.fileContent}>
                    <span className={css.fileName}>{attachment.file.name}</span>
                    <span className={css.fileMeta}>
                      {[fileExtension(attachment.file.name).toUpperCase().slice(0, 8), fileSizeText(attachment.file.bytes)]
                        .filter(Boolean).join(' ')}
                    </span>
                  </span>
                </span>
              ))}
          </div>
        )}
        {showBubble && <div className={css.bubble} data-genui-injected={injected || undefined}>
          {projectUserContent(displayText, referenceLabels, skillNames, 'skill', references)}
          {rest.map((block, i) => <JsonBlock key={i} label={t('message.extraBlock')} payload={block} truncatedLabel={total => t('json.truncated', { total })} />)}
        </div>}
        {referenceLabels.length > 0 && (
          <div className={css.referenceSummary}>
            {t('message.referenceSummary', { labels: referenceLabels.join(t('message.referenceSeparator')) })}
          </div>
        )}
      </div>
      {actions?.(displayText)}
    </div>
  )
}

/**
 * Render one Host-authoritative pending steering item with the same visual
 * language as its eventual durable transcript node.
 * @param props - Pending message content and conversation translator.
 * @returns the pending steering bubble.
 */
export function PendingSteeringBubble({ content, renderMessageImages, t }: {
  content: readonly unknown[]
  renderMessageImages: ChatNodeOwnerProps['renderMessageImages']
  t: ChatViewSlotProps['t']
}): ReactNode {
  return (
    <UserStyleBubble
      content={content}
      renderMessageImages={renderMessageImages}
      pending
      t={t}
      actions={text => (
        <MessageIconActions
          text={text}
          clock="start"
          className={css.actions}
          t={t}
        />
      )}
    />
  )
}

/**
 * Render one local transcript or steering submission echo with the same
 * visual language and surface marker as the Host occurrence that replaces
 * it: draft text plus object-URL previews, visible from the submit click
 * until the durable `user/message` or steering occurrence renders.
 * @param props - the session snapshot's pending submission and render seats.
 * @returns the echoed user bubble.
 */
export function PendingSubmissionBubble({ submission, renderMessageImages, t }: {
  submission: PendingSubmission
  renderMessageImages: ChatNodeOwnerProps['renderMessageImages']
  t: ChatViewSlotProps['t']
}): ReactNode {
  const content = useMemo(
    () => (submission.text === '' ? [] : [{ type: 'text', text: submission.text }]),
    [submission.text],
  )
  const previewAttachments = useMemo<readonly PresentedAttachment[]>(
    () => submission.attachments.map(attachment => attachment.type === 'image'
      ? {
        type: 'image',
        image: {
          preview: {
            url: attachment.value.previewUrl,
            ...(attachment.value.name === undefined ? {} : { name: attachment.value.name }),
            ...(attachment.value.width === undefined ? {} : { width: attachment.value.width }),
            ...(attachment.value.height === undefined ? {} : { height: attachment.value.height }),
          },
        },
      }
      : { type: 'file', file: attachment.value }),
    [submission.attachments],
  )
  return (
    <UserStyleBubble
      content={content}
      previewAttachments={previewAttachments}
      renderMessageImages={renderMessageImages}
      pending={submission.placement === 'steering'}
      echo
      t={t}
      actions={text => (
        <MessageIconActions
          text={text}
          time={submission.time}
          clock="start"
          className={css.actions}
          t={t}
        />
      )}
    />
  )
}

/** User and admitted-steering keyed Chat renderer. */
export const UserMessageNodeView = memo(function UserMessageNodeView({
  node, renderMessageImages, openFile, openSkill, t,
}: ChatNodeViewProps<'user' | 'steering'>) {
  const data = node.data
  return (
    <UserStyleBubble
      content={data.content}
      references={{ openFile, openSkill }}
      renderMessageImages={renderMessageImages}
      {...data.referenceLabels === undefined ? {} : { referenceLabels: data.referenceLabels }}
      {...data.skillNames === undefined ? {} : { skillNames: data.skillNames }}
      t={t}
      actions={text => (
        <MessageIconActions
          text={text}
          time={data.time}
          clock="start"
          className={css.actions}
          t={t}
        />
      )}
    />
  )
})

/** Injected-context keyed Chat renderer. */
export const ContextMessageNodeView = memo(function ContextMessageNodeView({ node, t }: ChatNodeViewProps<'context'>) {
  const data = node.data
  return (
    <ContextInjectionRow
      content={data.content}
      source={data.source}
      producer={data.producer}
      form={data.form}
      t={t}
    />
  )
})

/** Automatic compaction keyed Chat renderer. */
export const CompactionNodeView = memo(function CompactionNodeView({ node, t }: ChatNodeViewProps<'compaction'>) {
  return <CompactionItem node={node.data} t={t} />
})

/** O77 R3：压缩前预警 keyed Chat renderer。 */
export const CompactionWarnNodeView = memo(function CompactionWarnNodeView({ node, t }: ChatNodeViewProps<'compaction-warn'>) {
  return <CompactionWarnItem node={node.data} t={t} />
})

/** Correlated retry-chain keyed Chat renderer. */
export const RetryNodeView = memo(function RetryNodeView({ node, t }: ChatNodeViewProps<'model-retry'>) {
  const data = node.data
  return <ModelRetryItem node={data.current} active={data.current.retryState === 'scheduled'} t={t} />
})

/** Terminal turn-error keyed Chat renderer. */
export const TurnErrorNodeView = memo(function TurnErrorNodeView({ node, t }: ChatNodeViewProps<'turn-error'>) {
  return <TurnErrorItem node={node.data} t={t} />
})

/** Max-tokens turn-end notice keyed Chat renderer. */
export const TurnMaxTokensNodeView = memo(function TurnMaxTokensNodeView({ t }: ChatNodeViewProps<'turn-max-tokens'>) {
  return <TurnMaxTokensItem t={t} />
})

/** Explicit unknown-surface keyed Chat renderer. */
export const UnknownNodeView = memo(function UnknownNodeView(_props: ChatNodeViewProps<'unknown'>) {
  return (
    <div className={css.contextRow}>
      {/* HeightLab：未知/内部内容块不暴露原始 JSON 与内部类型名。 */}
      <span className={css.unknownBlock}>{HEIGHTLAB_UNKNOWN_BLOCK_TEXT}</span>
    </div>
  )
})
