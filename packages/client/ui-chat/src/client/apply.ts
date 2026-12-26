/** Register the Chat Conversation target, renderers, stats, and details surface. */
import type {} from '@deepseek-ai/dsh-client-product-analytics/client'
import type { Context } from '@deepseek-ai/cordis'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type { GroupKey } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-browser/client'
import type {} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
// The `file` entry of `SidebarRightResourceParamsMap`, which types `{ params: { line } }` below.
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
// Type-only service and declaration merges used by the apply world.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {
  ChatFlowDataInjected, ChatFlowInjected, ChatNodeInjected, ChatScrollPosition, ChatViewInjected,
  QuotaNoticeInjected, QuotaNoticeState, TurnTailOwnerProps,
} from './contract/slots.ts'
import type { ChatSnapshot } from './contract/snapshot.ts'
import type { ChatPresentationPolicy } from './presentation-policy.ts'
import {
  refreshTemplateSession,
  templateChatPackEnabled,
  templateSessionFetched,
  templateSessionObservable,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { EMPTY_CHAT_SNAPSHOT } from './contract/snapshot.ts'
import { ApprovalCommand } from './chat/ApprovalCommand.tsx'
import { ChatView } from './chat/ChatView.tsx'
import { ChatFlow } from './chat/ChatFlow.tsx'
import { registerChatNodeRenderers } from './chat/register-node-renderers.ts'
import { ActivityPill, UsagePill } from './chat/StatsPills.tsx'
import { registerConversationNodes } from './conversation-nodes/register.ts'
import { displayFailure } from './conversation-nodes/event-projection.ts'
import { QuotaNoticeHost } from './chat/QuotaNoticeHost.tsx'
import { en, NS, zh } from './locale.ts'
import { TranscriptViewRow, type TranscriptViewRowInjected } from './settings/TranscriptViewRow.tsx'
import { createChatStore } from './stores.ts'
import { TranscriptViewPolicy } from './transcript-view.ts'
import { derivePresentationPolicy, encapsulatePresentationPolicy } from './presentation-policy.ts'
import { CHAT_SETTINGS_NAMESPACE, DEFAULT_LINK_OPENING, DEFAULT_TRANSCRIPT_VIEW_MODE, type ChatSettings } from '../chat-settings.ts'
import { LinkOpeningRow, type LinkOpeningRowInjected } from './settings/LinkOpeningRow.tsx'
import { PerformanceUsageRow, type PerformanceUsageRowInjected } from './settings/PerformanceUsageRow.tsx'
import { PerformanceUsagePolicy } from './performance-usage.ts'
import { useTurnDataValue } from './chat/use-turn-data.ts'
import { bindDisclosure } from './chat/use-disclosure.ts'
import { useFlowHidden, useMotionHidden } from './chat/flow-motion.ts'

/** Bind group and header visibility to the viewport of one flow render. */
export const CHAT_FLOW_INJECT: ChatFlowInjected = {
  hooks: {
    groupAction: (_standard, { motion }) => function useGroupAction(hidden, reveal) {
      return useFlowHidden(hidden, reveal, motion)
    },
    groupHeaderAction: (_standard, { motion }) => function useGroupHeaderAction(ref, hidden) {
      useMotionHidden(ref, hidden, motion)
    },
  },
}

/** Bind node-local sources and forward the flow's existing visibility hook. */
export const CHAT_NODE_INJECT: ChatNodeInjected = {
  hooks: {
    turnData: (_standard, { turnData }) => function useTurnData(key) {
      return useTurnDataValue(turnData, key)
    },
    disclosure: (_standard, { disclosureReset }) => bindDisclosure(disclosureReset),
    groupAction: (_standard, { useGroupAction }) => useGroupAction,
  },
}

/** Services required by the Chat target and its presentation registrations. */
export const inject = [
  'slots', 'sessions', 'uiWorkspace', 'uiSession', 'uiConversation', 'locale',
  'configForms', 'remote', 'remote.session', 'sidebarRight',
]

/**
 * Mount all Chat-owned contributions.
 * @param ctx - Client root context.
 */
export function apply(ctx: Context): void {
  const quotaNotice = createSnapshotStore<QuotaNoticeState | null>(null)
  let quotaNoticeSeq = 0
  // Each hold is its own token, so a release can only drop the hold it was
  // issued for: one arriving after a dismissal or a later acquisition leaves
  // that newer hold alone.
  const quotaNoticeHolds = new Set<symbol>()
  const chatSources = new WeakMap<SessionBinding, ObservableSnapshot<ChatSnapshot>>()
  const sessionPresentationSources = new WeakMap<SessionBinding, ObservableSnapshot<ChatPresentationPolicy>>()
  const quotaSubscriptions = new Set<() => Promise<void>>()
  ctx.effect(() => async () => {
    await Promise.all([...quotaSubscriptions].map(dispose => dispose()))
  }, 'ui-chat: live quota notices')
  const chatSource = (binding: SessionBinding): ObservableSnapshot<ChatSnapshot> => {
    let source = chatSources.get(binding)
    if (source === undefined) {
      // One live quota failure publishes one frame-wide notice; history
      // replacement or paging never does, because an old failure scrolling
      // back into view is not news.
      const dispose = binding.ctx.effect(() => {
        const stop = binding.eventSource.subscribe(() => {
          const { change } = binding.eventSource.getSnapshot()
          if (change.kind !== 'append') return
          for (const { event } of change.entries) {
            if (event.type !== 'turn/end' || event.data.reason.kind !== 'error') continue
            /* O82：先经 displayFailure 归一化——上游欠费/预扣失败/上游鉴权透传归一为
             * UPSTREAM_BUSY（或 SERVER），网络归一为 NETWORK，未知归一为 UNKNOWN，
             * 不再拿原始 error.code 直接弹全局 Toast。只有真用户积分不足（QUOTA/
             * ACCOUNT_QUOTA）与真登录过期（AUTH）才会命中下方分支。 */
            const { code } = displayFailure(event.data.reason.error)
            /* L2（0.5.7）：quota 类照旧；banner 类判决（AUTH/MODEL_UNAVAILABLE/
             * RATE_LIMITED）经同一宿主呈现——仲裁器 showBanner=true 的消费面。 */
            const bannerCodes: ReadonlyArray<'AUTH' | 'MODEL_UNAVAILABLE' | 'RATE_LIMITED'> = ['AUTH', 'MODEL_UNAVAILABLE', 'RATE_LIMITED']
            const isQuota = code === 'QUOTA' || code === 'ACCOUNT_QUOTA'
            const isBanner = code !== undefined && bannerCodes.includes(code as 'AUTH' | 'MODEL_UNAVAILABLE' | 'RATE_LIMITED')
            if (quotaNoticeHolds.size > 0 || !(isQuota || isBanner)) continue
            const noticeCode = isQuota ? (code === 'ACCOUNT_QUOTA' ? 'ACCOUNT_QUOTA' : 'QUOTA') : code as 'AUTH' | 'MODEL_UNAVAILABLE' | 'RATE_LIMITED'
            quotaNotice.set({ code: noticeCode, seq: ++quotaNoticeSeq })
          }
        })
        return () => {
          stop()
          chatSources.delete(binding)
          quotaSubscriptions.delete(dispose)
        }
      }, 'ui-chat: Provider binding quota notices')
      quotaSubscriptions.add(dispose)
      const target = ctx.uiConversation.binding(binding).target('chat')
      source = {
        getSnapshot: () => target.getSnapshot() ?? EMPTY_CHAT_SNAPSHOT,
        subscribe: listener => target.subscribe(listener),
      }
      chatSources.set(binding, source)
    }
    return source
  }
  registerConversationNodes(ctx)
  ctx.uiSession.provide({
    hooks: ['chat'],
    resolve: binding => ({ hooks: { chat: chatSource(binding) } }),
  })

  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-chat: dictionaries')
  const t = ctx.locale.bind(NS)
  const chatStore = createChatStore()
  const chatScrollPositions = new Map<SessionId, ChatScrollPosition>()
  const chatSettings = ctx.configForms.get<ChatSettings>(CHAT_SETTINGS_NAMESPACE)
  const linkOpening = createSnapshotStore(chatSettings.getSnapshot().value?.linkOpening ?? DEFAULT_LINK_OPENING)
  ctx.effect(() => chatSettings.subscribe(() => {
    const accepted = chatSettings.getSnapshot().value?.linkOpening
    if (accepted !== undefined) linkOpening.set(accepted)
  }))
  ctx.inject(['sidebarRightTabs'], (scope) => {
    const tabs = scope.sidebarRightTabs
    const browserAvailable: ObservableSnapshot<boolean> = {
      getSnapshot: () => tabs.get('browser') !== undefined,
      subscribe: listener => tabs.subscribe(listener),
    }
    scope.slots.inject('settings.general.item', () => scope.slots.register({
      name: 'settings.general.item',
      id: 'link-opening',
      order: 17,
      locale: NS,
      inject: (): LinkOpeningRowInjected => ({
        hooks: { linkOpening, browserAvailable },
        setLinkOpening: (destination) => {
          linkOpening.set(destination)
          void chatSettings.set('linkOpening', destination).catch((_error: unknown) => {
            // The local choice remains usable when persistence is unavailable.
          })
        },
      }),
    }, LinkOpeningRow))
  })
  // HeightLab（2026-10-17 媒体链路修复）：聊天媒体点击 → 右侧边栏预览/播放。
  // 组件层拿不到 sidebarRight service，经 window CustomEvent 桥接；apply 每次
  // 客户端启动只执行一次，监听器随页面生命周期存活。优先走原生媒体标签
  // （heightlab-media-tab 插件，无 iframe/无黑底），其次 Browser 标签，都无则新窗口。
  window.addEventListener('hl:sidebar-open-url', (event: Event) => {
    const detail = (event as CustomEvent).detail as { url?: unknown; name?: unknown; kind?: unknown } | undefined
    const url = detail?.url
    const name = typeof detail?.name === 'string' && detail.name !== '' ? detail.name : '媒体'
    /* O213（2026-12-03 用户实测「对话中的视频点击在右侧边栏打开但是显示不支持
     * 预览」）：调用方知道这是视频/图片/音频时显式带上 kind，media-tab 据此
     * 选元素。此前只靠文件名后缀猜，而本地媒体地址是
     * `/hl/local-media?path=…`（路径无扩展名）→ 视频被判成 <img> = 破图。
     * kind 只是提示，缺失时 media-tab 会退回后缀/嗅探判型。 */
    const kind = typeof detail?.kind === 'string'
      && ['image', 'video', 'audio'].includes(detail.kind) ? detail.kind : ''
    if (typeof url !== 'string' || url === '') return
    if (ctx.get('sidebarRightTabs')?.get('heightlab-media') !== undefined) {
      const kindPart = kind === '' ? '' : `&kind=${encodeURIComponent(kind)}`
      ctx.sidebarRight.openResource(`dsh-resource://heightlab-media/m?src=${encodeURIComponent(url)}&name=${encodeURIComponent(name)}${kindPart}`)
      return
    }
    if (ctx.get('sidebarRightTabs')?.get('browser') !== undefined) {
      ctx.sidebarRight.openTab('browser', { params: { url } })
      return
    }
    window.open(url, '_blank', 'noopener')
  })
  // HeightLab：桌面端未设置时的默认档也走 compact（简洁；用户可在设置→一般里自选四档）
  const transcriptView = new TranscriptViewPolicy(chatSettings, DEFAULT_TRANSCRIPT_VIEW_MODE)
  const presentation = derivePresentationPolicy(transcriptView.mode, transcriptView.collapseTiming)
  const performancePolicy = new PerformanceUsagePolicy(chatSettings)
  ctx.effect(() => () => { transcriptView.dispose(); performancePolicy.dispose() })
  const performanceUsage = performancePolicy.mode

  /* ⭐O548：按会话组合展示策略——模板会话强制技术封装（优先级压过 transcriptView
   * 四档）；普通会话原样沿用用户档位。 */
  const sessionPresentation = (binding: SessionBinding): ObservableSnapshot<ChatPresentationPolicy> => {
    let source = sessionPresentationSources.get(binding)
    if (source !== undefined) return source
    const session = templateSessionObservable(binding.sessionId)
    const combined: ObservableSnapshot<ChatPresentationPolicy> = {
      getSnapshot: () => encapsulatePresentationPolicy(
        presentation.getSnapshot(),
        templateChatPackEnabled() && session.getSnapshot().encapsulated,
      ),
      subscribe: (listener) => {
        if (!templateSessionFetched(binding.sessionId)) void refreshTemplateSession(binding.sessionId)
        const stopBase = presentation.subscribe(listener)
        const stopSession = session.subscribe(listener)
        return () => { stopBase(); stopSession() }
      },
    }
    sessionPresentationSources.set(binding, combined)
    if (!templateSessionFetched(binding.sessionId)) void refreshTemplateSession(binding.sessionId)
    source = combined
    return source
  }
  const presentationFor = (sessionId: string): ObservableSnapshot<ChatPresentationPolicy> => {
    const binding = ctx.sessions.binding(sessionId as SessionId)
    return binding === undefined ? presentation : sessionPresentation(binding)
  }
  registerChatNodeRenderers(ctx, performanceUsage, presentationFor)

  ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item',
    id: 'performance-usage',
    order: 30,
    locale: NS,
    inject: (): PerformanceUsageRowInjected => ({
      hooks: { performanceUsage },
      setPerformanceUsage: (mode) => { performancePolicy.setMode(mode) },
    }),
  }, PerformanceUsageRow))

  ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item',
    id: 'transcript-view',
    order: 12,
    locale: NS,
    inject: (): TranscriptViewRowInjected => ({
      hooks: { transcriptView: transcriptView.mode, collapseTiming: transcriptView.collapseTiming },
      setTranscriptView: (mode) => { transcriptView.setMode(mode) },
      setCollapseTiming: (timing) => { transcriptView.setCollapseTiming(timing) },
    }),
  }, TranscriptViewRow))

  const nodeSources = (binding: SessionBinding): ChatFlowDataInjected => {
    const chat = chatSource(binding)
    const conversation = ctx.uiConversation.binding(binding)
    return {
      hooks: { presentation: sessionPresentation(binding) },
      keyedHooks: {
        chatNode: key => chat.getSnapshot().nodes.source(key),
        chatNodeBottom: key => chat.getSnapshot().nodes.bottomSource(key),
        chatNodeProcess: key => chat.getSnapshot().nodes.processSource(key),
        chatGroup: key => conversation.snapshot.getSnapshot().views.grouped('chat')?.groupSource(key as GroupKey),
      },
    }
  }

  ctx.slots.inject('conversation.chat.flow', () => ctx.slots.register({
    name: 'conversation.chat.flow', locale: NS, store: chatStore,
    children: {
      'conversation.chat.node': { kind: 'keyed', scope: 'session', inject: CHAT_NODE_INJECT },
      'conversation.message.images': { kind: 'single', scope: 'session' },
    },
    inject: (sessionId: SessionId): ChatFlowDataInjected => {
      const binding = ctx.sessions.binding(sessionId)
      if (binding === undefined) throw new Error(`ui-chat: unknown session "${sessionId}"`)
      return nodeSources(binding)
    },
  }, ChatFlow))

  ctx.slots.inject('conversation.view', () => {
    const disposeView = ctx.slots.register({
      name: 'conversation.view',
      id: 'chat',
      order: 0,
      label: () => t('view.chat'),
      locale: NS,
      children: {
        'conversation.chat.flow': { kind: 'single', scope: 'session', inject: CHAT_FLOW_INJECT },
      },
      store: chatStore,
      inject: (sessionId: SessionId): ChatViewInjected => {
        const binding = ctx.sessions.binding(sessionId)
        if (binding === undefined) throw new Error(`ui-chat: unknown session "${sessionId}"`)
        const session = binding.session
        const chat = chatSource(binding)
        return {
          ...nodeSources(binding),
          fileMentions: (owner: TurnTailOwnerProps) => ctx.get('chatFileMentions')?.forClosing(owner, sessionId),
          // Files open in the right Sidebar, not in a desktop application: the
          // content stays in the product, beside the conversation that produced
          // it. A relative path, or an absolute one inside the session's
          // workspace, is addressed under this session's scope,
          // `dsh-resource://file/session/<id>/<path>`; an absolute path
          // elsewhere keeps its absolute spelling in the same Session's address.
          // Which tab type claims the
          // address is the Sidebar's decision, not this call site's.
          // A line travels as a navigation parameter, not as part of the
          // address: the file is one piece of content whether it is opened at
          // its top or at line 400, so the same tab is revealed and told where
          // to land.
          openFile: async (path, options) => {
            const cwd = ctx.sessions.list.getSnapshot().byId[sessionId]?.cwd
            /* O666-fix4（1223 用户实测「点视频还是下载查看」）：文本里的文件链接（如
             * out/segA_v8.mp4、HANDOVER_.../成片/segA_v8.mp4）点开走的是文档预览标签——
             * 文档预览不识视频只会给下载/无法预览。视频/音频扩展名改走媒体标签内联播放。 */
            const mediaM = /\.(mp4|m4v|webm|mov|mp3|wav|m4a|aac|ogg|flac)(?:[?#].*)?$/i.exec(path)
            if (mediaM !== null && options?.line === undefined) {
              const ext = (mediaM[1] ?? '').toLowerCase()
              const isAudio = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'].includes(ext)
              const abs = path.startsWith('/') ? path : (cwd !== undefined && cwd !== '' ? `${cwd.replace(/\/+$/u, '')}/${path}` : '')
              if (abs !== '') {
                const base = abs.split('/').pop() ?? '媒体'
                const src = `/hl/local-media/${encodeURIComponent(base)}?path=${encodeURIComponent(abs)}`
                window.dispatchEvent(new CustomEvent('hl:sidebar-open-url', { detail: { url: src, name: base, kind: isAudio ? 'audio' : 'video' } }))
                await Promise.resolve()
                return
              }
            }
            const url = fileAddressFor(sessionId, cwd, path)
            if (options?.line === undefined) ctx.sidebarRight.openResource(url)
            else ctx.sidebarRight.openResource(url, { params: { line: options.line } })
            await Promise.resolve()
          },
          openSkill: (name) => {
            const scope = ctx.sessions.scope(sessionId)
            if (scope === undefined) return
            ctx.get('inputTriggers')?.sessionOf(scope).openReference('skill', { ref: `/${name}` })
          },
          openExternalLink: (url) => {
            if (linkOpening.getSnapshot() === 'sidebar' && ctx.get('sidebarRightTabs')?.get('browser') !== undefined) {
              ctx.sidebarRight.openTab('browser', { params: { url } })
            } else {
              window.open(url, '_blank', 'noopener,noreferrer')
            }
          },
          loadOlder: () => { void session.loadOlder() },
          loadThrough: seq => session.loadThrough(seq),
          loadImage: Object.assign(
            (attachment: ImageAttachmentRef) => ctx.uiConversation.imageUrl(sessionId, attachment),
            { peek: (attachment: ImageAttachmentRef) => ctx.uiConversation.peekImageUrl(sessionId, attachment) },
          ),
          chatScroll: {
            save: (position) => {
              if (position === null) chatScrollPositions.delete(sessionId)
              else chatScrollPositions.set(sessionId, position)
            },
            read: () => chatScrollPositions.get(sessionId) ?? null,
          },
          forkAt: (seq) => {
            const turn = [...chat.getSnapshot().timeline.turns.values()].find(turn => turn.end?.seq === seq)
            const messageId = turn?.data.get('turn-tail')?.closing?.finalNode.messageId
            ctx.sessions.fork({ sessionId, atSeq: seq, increaseTitle: true, onCreated: (childId) => {
              ctx.get('productAnalytics')?.track('branch_session_click', { session_id: childId, parent_session_id: sessionId, ...messageId === undefined ? {} : { parent_message_id: messageId }, click_position: 'footer' })
            } })
              .then((childId) => { ctx.uiWorkspace.openSession(childId) })
              .catch(() => {
                // Fork or child-title failure leaves the source view unchanged.
              })
          },
        }
      },
    }, ChatView)
    return disposeView
  })

  // The quota notice host lives in the frame-wide layer so a notice outlives
  // the Chat panel that reported it. Its chain child lets a package with a
  // billing surface claim the one live notice without importing Chat.
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'chat.quota-notice', locale: NS,
    children: { 'shell.quota-notice': { kind: 'chain', scope: 'root' } },
    inject: (): QuotaNoticeInjected => ({
      hooks: { notice: quotaNotice },
      dismissNotice: () => { quotaNoticeHolds.clear(); quotaNotice.set(null) },
      keepNoticeOpen: () => {
        // Nothing live to retain: later failures must still publish.
        if (quotaNotice.getSnapshot() === null) return () => {}
        const token = Symbol('ui-chat quota notice hold')
        quotaNoticeHolds.add(token)
        return () => { quotaNoticeHolds.delete(token) }
      },
    }),
  }, QuotaNoticeHost))

  // HeightLab（2026-09-16 定制总清单迁移恢复项，2026-10-16 回植）：StatsPills
  // 不挂载——全部指标由输入框行内的 ContextMeter 圆环收编，输入框下方不再
  // 出现外置统计条（0.4.1 观感）。需要恢复时取消本段注释。
  // const statPillInject = () => ({ hooks: { performanceUsage } })
  // ctx.slots.inject('conversation.composer.dock', function* () {
  //   yield ctx.slots.register({
  //     name: 'conversation.composer.dock', id: 'activity', order: 0, locale: NS, inject: statPillInject,
  //   }, ActivityPill)
  //   yield ctx.slots.register({
  //     name: 'conversation.composer.dock', id: 'usage', order: 1, locale: NS, inject: statPillInject,
  //   }, UsagePill)
  // })
  void ActivityPill
  void UsagePill

  ctx.slots.inject('conversation.approval.detail', () =>
    ctx.slots.register({ name: 'conversation.approval.detail' }, ApprovalCommand))

}
