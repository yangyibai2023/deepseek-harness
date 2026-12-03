/**
 * Unified Web `@` reference source. File and session discovery run through
 * the cancellable generated Remote namespaces in parallel with deterministic
 * ordering and labels.
 * Candidate requests retain an existing Client Session through completion
 * and wait for its initial history open to succeed before contacting the Host.
 *
 * Rows carry only what distinguishes them: a file names its parent directory
 * (nothing at the workspace root), a directory listing names none because its
 * breadcrumb already does, and a session names its workspace only when that
 * workspace is not the current one. A session is dated from the Host session
 * list, so the `@` menu and the session list never disagree about its age.
 *
 * @module @deepseek-ai/dsh-client-ui-reference/client
 */
// Type-only: pulls the generated Remote API and ctx.remote merge through the Client assembly boundary.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import { relativeTime, AssetFaceIcon, AssetVoiceIcon } from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  ClientSessionContext, InputTriggerCrumb, InputTriggerServiceContract, InputTriggerSource,
} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { formatFileMention } from '@deepseek-ai/dsh-file-reference/grammar'
import type { FileReferenceCandidate } from '@deepseek-ai/dsh-file-reference/types'
import type { SessionReferenceMentionCandidate } from '@deepseek-ai/dsh-session-reference/types'
import { abbreviateHomePath, fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
import { en, NS, zh, type ReferenceKey } from './locales.ts'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** File and Session candidates waiting for initial history and their RPC results. */
    referenceCandidates: unknown
  }
}

/** Required services: the trigger registry, the Remote namespaces, and the copy. */
export const inject = [
  'inputTriggers', 'locale', 'sessions', 'remote', 'remote.fileReferences',
  'remote.sessionReferenceResolver', 'sidebarRight',
]

/**
 * Register the combined `@file` / `@session` source.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-reference: dictionaries')
  const t = ctx.locale.bind(NS)
  const sessions = ctx.get('sessions') as ISessions
  const source: InputTriggerSource = {
    trigger: '@',
    name: 'reference',
    showGroupTitle: false,
    async candidates(session: ClientSessionContext, { query, quoted, drilled, signal }) {
      if (sessions.binding(session.sessionId) === undefined) {
        throw new Error(`reference candidates require a retained session "${session.sessionId}"`)
      }
      const [fileItems, sessionItems] = await sessions.using(
        session.sessionId,
        { source: 'referenceCandidates', signal },
        async (reference) => {
          signal.throwIfAborted()
          const state = reference.binding.session.getSnapshot()
          if (state.openState !== 'open') {
            throw state.openError ?? new Error(`session "${session.sessionId}" is not open`)
          }
          const fileLookup = ctx.remote.fileReferences.list(session.sessionId, query, signal)
            .then(result => result.ok ? result.value : [])
          const sessionLookup = quoted === true
            ? Promise.resolve([] as SessionReferenceMentionCandidate[])
            : ctx.remote.sessionReferenceResolver.candidates(session.sessionId, query, signal)
              .then(result => result.ok ? result.value : [])
          return Promise.all([fileLookup, sessionLookup])
        },
      )
      if (signal.aborted) return []
      // The header already names the directory being listed; rows repeat it only
      // when there is no header to carry it.
      const withLocation = crumbsFor(query, quoted === true, drilled, t) === undefined
      const now = Date.now()
      const home = ctx.remote.$host.home
      const listed = sessions.list.getSnapshot().byId
      const sessionRows = sessionItems.map((candidate) => {
        const summary = listed[candidate.sessionId]
        const child = summary?.origin === 'subagent' && summary.parentId === session.sessionId
        return {
          child,
          row: sessionCandidate(
            candidate,
            candidate.displayTitle ?? candidate.label,
            summary?.updatedAt ?? candidate.createdAt,
            now,
            home,
            t(child ? 'section.subagents' : 'section.sessions'),
            t,
          ),
        }
      })
      return [
        ...fileItems.flatMap(candidate => fileCandidate(candidate, quoted === true, withLocation, t)),
        ...sessionRows.filter(item => item.child).map(item => item.row),
        ...sessionRows.filter(item => !item.child).map(item => item.row),
      ]
    },
    header(_session: ClientSessionContext, req) {
      return crumbsFor(req.query, req.quoted === true, req.drilled, t)
    },
    onPick({ candidate, action }) {
      const value = parseCandidate(candidate.value)
      if (value?.kind === 'file') {
        // A directory row carries two verbs: the settling pick resolves the
        // folder itself as an atomic reference, while the drill action (Tab /
        // row chevron / a header crumb) keeps the literal descent text and
        // the open menu.
        if (value.fileKind === 'directory' && action === 'drill') {
          return { text: value.mention, continue: true }
        }
        return {
          insert: {
            source: 'reference',
            ref: value.mention,
            label: value.fileKind === 'directory' ? `${value.label}/` : value.label,
            appearance: value.fileKind === 'directory' ? 'folder' : 'file',
            clipboardText: value.mention,
          },
        }
      }
      if (value?.kind === 'session') {
        return {
          insert: {
            source: 'reference',
            ref: value.mention,
            label: value.label,
            appearance: 'session',
            clipboardText: value.mention,
          },
        }
      }
      return undefined
    },
    openReference(session, { ref, appearance }) {
      if (appearance !== 'file') return false
      const path = ref.startsWith('@"') ? ref.slice(2, -1) : ref.slice(1)
      const cwd = sessions.list.getSnapshot().byId[session.sessionId]?.cwd
      ctx.sidebarRight.openResource(fileAddressFor(session.sessionId, cwd, path))
      return true
    },
    codec: {
      clipboardText: ref => ref,
      serialize: ref => Promise.resolve(ref),
    },
  }
  const inputTriggers = ctx.get('inputTriggers') as InputTriggerServiceContract
  ctx.effect(() => inputTriggers.registerSource(source), 'ui-reference: @ source')

  /* ── O166 资产 @ source（2026-11-29 用户需求）────────────────────────
   * 「要确保我在输入框 @ 的时候，可以直接 @ 某个形象或某个声音，并且是
   *  真实生效的。例如 @ 某个声音：输入'用这个声音朗读什么什么'，就可以
   *  直接调用。」
   *
   * 同 trigger '@' 的多个 source 由 ui-input-trigger 聚合（fetchCandidates
   * 遍历 roster 并按 source-settled 合并），所以注册第二个 source 即可
   * 出现在同一个 @ 菜单里；section「形象」「声音」与文件/对话自然分组。
   *
   * 「真实生效」的机制：pick 后的 chip 在发送时经 codec.serialize 变成
   * 模型可读的引用行（含 voice_reference / 图片 URL 与工具调用指引），
   * 模型读到后调用 voice_studio（voice_reference）或视频生成（image_urls）
   * 时带上真实值——这正是控制台 refLines 已验证有效的同一模式。 */
  const assetSource: InputTriggerSource = {
    trigger: '@',
    name: 'asset',
    /* O168（2026-11-29 用户实测）：「因为'声音'和'形象'一般都比较少，所以
     * 应该把它们分别作为一个分组，并排在最上面。」source 自带 order 字段
     * （lower = higher；default 0），-10 让形象/声音两组稳定排在
     * 技能/项目/账号/文件/对话之前——不放最上用户根本翻不到。 */
    order: -10,
    showGroupTitle: false,
    async candidates(_session, { query, signal }) {
      const keyword = query.trim().toLowerCase()
      const fetchItems = (path: string): Promise<Array<Record<string, unknown>>> =>
        fetch(path, { signal })
          .then(r => (r.ok ? r.json() : ({ items: [] })))
          .then((j: { items?: Array<Record<string, unknown>> }) => (Array.isArray(j.items) ? j.items : []))
          .catch(() => [])
      /* ── ⭐⭐O236（2026-12-03 用户）@ 必须能选到「人物/形象」 ──────────────
       *
       * 用户原话：「我在输入框里 @，只能看到'山东丑梨'那个声音，也看不到我的形象。」
       *
       * ## 两个原因（都修了）
       * ① `/hl/faces` 路由**从未注册成功**（O227 把两个 path 塞进同一个
       *    `webServer.register(options)` 调用，第二个实参被静默丢弃）。
       *    修完后它才返回 JSON。
       * ② 即使 faces 可用，@ 菜单里**只有「一张照片」形态的形象**，
       *    缺少用户真正会用的「人物」（一张脸 + 一个声音）。
       *
       * 现在三路都拉：voices（音色）/ faces（照片形象）/ characters（人物）。
       * ⚠️ characters 同时含两种来源（视频型 source='video'、照片+录音型
       *    source='photo'），对 @ 来说语义一样，都是「一个可用的人物」。 */
      const [voiceItems, faceItems, charItems] = await Promise.all([
        fetchItems('/hl/voices'),
        fetchItems('/hl/faces'),
        fetchItems('/hl/characters'),
      ])
      if (signal.aborted) return []
      const matches = (name: string): boolean => keyword === '' || name.toLowerCase().includes(keyword)
      const voiceRows = voiceItems.flatMap((item) => {
        const ref = String(item.voice_reference ?? '')
        if (ref === '') return []
        const name = String(item.name ?? '未命名声音')
        if (!matches(name)) return []
        const status = String(item.status ?? '')
        if (status !== '' && status !== 'ready') return [] // 只有 ready 的声音真实可用
        const url = typeof item.preview_url === 'string' ? item.preview_url : ''
        return [{
          name,
          description: '用户声音资产 · 朗读配音可直接调用',
          icon: AssetVoiceIcon,
          section: '声音',
          value: JSON.stringify({ kind: 'voice', ref, name, url } satisfies AssetCandidateValue),
        }]
      })
      const faceRows = faceItems.flatMap((item) => {
        const ref = String(item.face_reference ?? '')
        if (ref === '') return []
        const name = String(item.name ?? '未命名形象')
        if (!matches(name)) return []
        const url = typeof item.image_url === 'string' ? item.image_url : ''
        return [{
          name,
          description: '用户形象资产 · 生成视频可直接调用',
          icon: AssetFaceIcon,
          section: '形象',
          value: JSON.stringify({ kind: 'face', ref, name, url } satisfies AssetCandidateValue),
        }]
      })
      /* 人物：一张脸 + 一个声音（视频型或照片+录音型），比纯照片更完整，
       * 所以排在照片形象**前面**（用户优先看到「能直接生成带声音的视频」的资产）。 */
      const charRows = charItems.flatMap((item) => {
        const ref = String(item.character_reference ?? '')
        if (ref === '') return []
        const name = String(item.name ?? '未命名形象')
        if (!matches(name)) return []
        const videoUrl = typeof item.video_url === 'string' ? item.video_url : ''
        const imageUrl = typeof item.image_url === 'string' ? item.image_url : ''
        const audioUrl = typeof item.audio_url === 'string' ? item.audio_url : ''
        const frames = Array.isArray(item.frame_urls)
          ? (item.frame_urls as unknown[]).filter((u): u is string => typeof u === 'string')
          : []
        /* 一条可用的参考都没有 ⇒ 对生成没用，不列（避免「选了等于没选」）。 */
        if (videoUrl === '' && imageUrl === '' && frames.length === 0) return []
        return [{
          name,
          description: audioUrl !== '' ? '用户形象资产 · 含形象与声音，可直接用于生成' : '用户形象资产 · 仅形象',
          icon: AssetFaceIcon,
          section: '形象',
          value: JSON.stringify({
            kind: 'character', ref, name,
            videoUrl, imageUrl, audioUrl, frames,
          } satisfies AssetCandidateValue),
        }]
      })
      return [...voiceRows, ...charRows, ...faceRows]
    },
    onPick({ candidate }) {
      const value = parseAssetCandidate(candidate.value)
      if (value === undefined) return undefined
      if (candidate.value === undefined) return undefined
      return {
        insert: {
          source: 'asset',
          ref: candidate.value,
          label: value.name,
          appearance: 'file',
          clipboardText: `@${value.name}`,
        },
      }
    },
    openReference() {
      // 资产引用没有「打开」动作（不像文件可以进侧栏预览）。
      return false
    },
    codec: {
      clipboardText: (ref) => {
        const value = parseAssetCandidate(ref)
        return value !== undefined ? `@${value.name}` : ref
      },
      serialize: (ref) => {
        // 发送时把 chip 变成模型可读引用行。精炼但完整：名称 + 真实 id + URL +
        // 一句工具调用指引（与控制台 refLines 同模式，模型已验证会照做）。
        const value = parseAssetCandidate(ref)
        if (value === undefined) {
          return Promise.resolve(ref)
        }
        if (value.kind === 'voice') {
          const urlPart = value.url !== '' ? `，试听URL：${value.url}` : ''
          return Promise.resolve(
            `[用户声音资产·显式指定]「${value.name}」（voice_reference=${value.ref}${urlPart}）。` +
            '用户要求用这个声音朗读/配音时，调用 voice_studio 工具并将 voice_reference 参数设为该值。',
          )
        }
        if (value.kind === 'character') {
          /* O236：人物 = 形象 + 声音。把**所有可用参考**都列出来，并明确
           * 告诉模型往哪个参数塞（与 ReplicationWizard 的逐参数硬令同构）。
           * ⛔ 只列非空的 —— 照片型没有 video_url，别让模型去编一个。 */
          const parts: string[] = [`character_reference=${value.ref}`]
          if (value.videoUrl !== '') parts.push(`参考视频=${value.videoUrl}`)
          if (value.imageUrl !== '') parts.push(`参考照片=${value.imageUrl}`)
          if (value.frames.length > 0) parts.push(`参考关键帧=${value.frames.join('、')}`)
          if (value.audioUrl !== '') parts.push(`声音参考=${value.audioUrl}`)
          return Promise.resolve(
            `[用户形象资产·显式指定]「${value.name}」（${parts.join('，')}）。` +
            '用户要求用这个形象生成视频时，把这些**公网 URL** 传进 heightlab_video_generate 的'
            + ' video_urls / image_urls / audio_urls（⛔ 不要放进 *_paths，那是本地路径参数）。'
            + '若还需要用它本人的声音朗读文案，调用 voice_studio 并指定对应音色。',
          )
        }
        const urlPart = value.url !== '' ? `，图片URL：${value.url}` : ''
        return Promise.resolve(
          `[用户形象资产·显式指定]「${value.name}」（face_reference=${value.ref}${urlPart}）。` +
          '用户要求用这个形象生成视频/出镜时，把该图片URL作为人物形象参考图传入视频生成的参考图参数（image_urls）。',
        )
      },
    },
  }
  ctx.effect(() => inputTriggers.registerSource(assetSource), 'ui-reference: asset @ source')
}

/** 资产候选的载荷（value JSON）。 */
type AssetCandidateValue =
  | { kind: 'voice'; ref: string; name: string; url: string }
  | { kind: 'face'; ref: string; name: string; url: string }
  /* O236：人物 = 一张脸 + 一个声音。两种来源（视频型/照片+录音型）统一成
   * 这一个形态：videoUrl 可能为空（照片型），imageUrl 可能为空（视频型）。 */
  | {
    kind: 'character'; ref: string; name: string
    videoUrl: string; imageUrl: string; audioUrl: string; frames: string[]
  }

/** 解析资产候选的 value JSON；非资产值（file/session）返回 undefined。 */
function parseAssetCandidate(value: string | undefined): AssetCandidateValue | undefined {
  if (value === undefined) return undefined
  try {
    const parsed = JSON.parse(value) as Partial<AssetCandidateValue>
    if ((parsed.kind === 'voice' || parsed.kind === 'face')
      && typeof parsed.ref === 'string' && typeof parsed.name === 'string') {
      return { kind: parsed.kind, ref: parsed.ref, name: parsed.name, url: typeof parsed.url === 'string' ? parsed.url : '' }
    }
    if (parsed.kind === 'character' && typeof parsed.ref === 'string' && typeof parsed.name === 'string') {
      const c = parsed as Partial<Extract<AssetCandidateValue, { kind: 'character' }>>
      return {
        kind: 'character', ref: parsed.ref, name: parsed.name,
        videoUrl: typeof c.videoUrl === 'string' ? c.videoUrl : '',
        imageUrl: typeof c.imageUrl === 'string' ? c.imageUrl : '',
        audioUrl: typeof c.audioUrl === 'string' ? c.audioUrl : '',
        frames: Array.isArray(c.frames) ? c.frames.filter((u): u is string => typeof u === 'string') : [],
      }
    }
    return undefined
  } catch {
    return undefined
  }
}

type Translate = (key: ReferenceKey, params?: Record<string, unknown>) => string

type ReferenceCandidateValue =
  | { kind: 'file'; fileKind: FileReferenceCandidate['kind']; label: string; mention: string }
  | { kind: 'session'; label: string; mention: string }

/**
 * The breadcrumb of a drilled directory listing, from the workspace root down
 * to the directory being listed.
 *
 * Only a drill produces one: a path the user typed carries its own context in
 * the draft, while a drill replaced the text they were reading with a deeper
 * one and owes them the way back.
 * @param query - the live query, path text following `@` or `@"`.
 * @param quoted - whether the active token is an open quoted path.
 * @param drilled - whether a drill pick, rather than typing, produced the query.
 * @param t - the reference dictionary.
 * @returns the crumbs, or undefined when this listing needs no header.
 */
function crumbsFor(
  query: string,
  quoted: boolean,
  drilled: boolean,
  t: Translate,
): readonly InputTriggerCrumb[] | undefined {
  if (!drilled) return undefined
  const slash = query.lastIndexOf('/')
  if (slash < 0) return undefined
  const segments = query.slice(0, slash).split('/').filter(segment => segment !== '')
  const crumbs: InputTriggerCrumb[] = [{
    label: t('crumb.root'),
    value: directoryValue(t('crumb.root'), quoted ? '@"' : '@'),
  }]
  for (const [index, segment] of segments.entries()) {
    const path = segments.slice(0, index + 1).join('/')
    const mention = formatFileMention({ path, kind: 'directory' }, quoted)
    // A trail whose steps cannot all be written back as mention text would
    // send the user somewhere they did not click; show no header instead.
    if (mention === undefined) return undefined
    crumbs.push({
      label: segment,
      value: directoryValue(segment, mention),
      ...(index === segments.length - 1 ? { current: true } : {}),
    })
  }
  return crumbs
}

/** Project one directory destination as the drill payload `onPick` already understands. */
function directoryValue(label: string, mention: string): string {
  const value: ReferenceCandidateValue = { kind: 'file', fileKind: 'directory', label, mention }
  return JSON.stringify(value)
}

function fileCandidate(
  candidate: FileReferenceCandidate,
  preserveQuote: boolean,
  withLocation: boolean,
  t: Translate,
) {
  const mention = formatFileMention(candidate, preserveQuote)
  if (mention === undefined) return []
  const slash = candidate.path.lastIndexOf('/')
  const name = candidate.path.slice(slash + 1)
  const parent = slash < 0 ? '' : candidate.path.slice(0, slash)
  const directory = candidate.kind === 'directory'
  const value: ReferenceCandidateValue = {
    kind: 'file',
    fileKind: candidate.kind,
    label: name,
    mention,
  }
  return [{
    name: `${name}${directory ? '/' : ''}`,
    // The location is the parent alone: repeating the name the row already
    // shows says nothing, and a workspace-root entry has no parent to name.
    ...(withLocation && parent !== '' ? { description: parent } : {}),
    icon: directory ? 'folder' as const : 'file' as const,
    section: t('section.files'),
    value: JSON.stringify(value),
    ...(directory ? { drill: true } : {}),
  }]
}

function sessionCandidate(
  candidate: SessionReferenceMentionCandidate,
  label: string,
  updatedAt: number,
  now: number,
  home: string | undefined,
  section: string,
  t: Translate,
) {
  const { unit, n } = relativeTime(updatedAt, now)
  const age = unit === 'now' ? t('time.now') : t(`time.${unit}`, { n })
  // Candidates are ranked by workspace affinity, so the location only tells
  // the user something when it is not the workspace they are already in.
  const location = candidate.sameWorkspace
    ? undefined
    : candidate.cwd === undefined ? t('candidate.noCwd') : abbreviateHomePath(candidate.cwd, home)
  const value: ReferenceCandidateValue = {
    kind: 'session',
    label,
    mention: candidate.mention,
  }
  return {
    name: label,
    description: location === undefined ? age : `${location} · ${age}`,
    icon: 'session' as const,
    section,
    value: JSON.stringify(value),
  }
}

function parseCandidate(value: string | undefined): ReferenceCandidateValue | undefined {
  if (value === undefined) return undefined
  return JSON.parse(value) as ReferenceCandidateValue
}
