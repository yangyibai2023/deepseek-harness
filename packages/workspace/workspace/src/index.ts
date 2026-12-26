/**
 * Workspace entity registry (`ctx.workspaceRegistry`): durable workspace records,
 * stable registry order, and header-validated session membership over the
 * domain data form.
 * @module @deepseek-ai/dsh-workspace
 */

import { randomUUID } from 'node:crypto'
import { mkdir, stat } from 'node:fs/promises'
import { Context, Service } from '@deepseek-ai/cordis'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type { DomainGlobal, KvTable } from '@deepseek-ai/dsh-storage-domain'
import { WorkspaceEntity } from './entity.ts'
import type { WorkspaceEntityHost } from './entity.ts'

export { WorkspaceMoveInvalidError } from './entity.ts'
import { defaultWorkspaceTitle, fullyQualifiedWorkspacePath, realpathNormalize } from './paths.ts'
import { isSameOrChildWorkspacePath, isTeamWorkspacePath, normalizeComparablePath } from './ownership.ts'
import { workspaceDomainSpec } from './spec.ts'
import type { WorkspaceDomainState, WorkspaceRecord } from './spec.ts'
import type { SessionActivity, Workspace, WorkspaceId as WorkspaceIdBrand } from './types.ts'

export type {
  SessionActivity, SessionActivityItem, SessionActivityKind, SessionActivityKindMap, Workspace,
} from './types.ts'
export { workspaceDomainState, workspaceRecord, workspaceDomainSpec } from './spec.ts'
export type { WorkspaceDomainState, WorkspaceRecord } from './spec.ts'
export { realpathNormalize } from './paths.ts'

/** Identifies one workspace record (see `src/types.ts` for the brand rationale). */
export type WorkspaceId = WorkspaceIdBrand

/**
 * Brand a string as a {@link WorkspaceId}.
 * @param id - Raw workspace id string.
 * @returns the same string, branded at compile time.
 */
export function WorkspaceId(id: string): WorkspaceId {
  return id as WorkspaceId
}

/**
 * An archiveSession or pinSession request named a session neither live nor in
 * session persistence — a definite miss only; storage faults propagate as
 * themselves.
 */
export class WorkspaceUnknownSessionError extends Error {
  /**
   * @param sessionId - The unknown session id.
   * @param verb - The registry operation that named the session.
   */
  constructor(readonly sessionId: SessionId, verb: 'archive' | 'pin') {
    super(`cannot ${verb} session '${sessionId}': live sessions and session persistence hold no such session`)
    this.name = 'WorkspaceUnknownSessionError'
  }
}

/**
 * An archiveSession request named a session that at least one
 * `workspace/session-activity` listener reported active. Nothing was written;
 * `activity` names what must stop before the session can be archived.
 */
export class WorkspaceActiveSessionError extends Error {
  /**
   * @param sessionId - The active session id.
   * @param activity - The reported activity, in listener order.
   */
  constructor(readonly sessionId: SessionId, readonly activity: readonly SessionActivity[]) {
    super(`cannot archive session '${sessionId}': the session is active (${activity.map(entry => entry.kind).join(', ')})`)
    this.name = 'WorkspaceActiveSessionError'
  }
}

/** A pinSession request named a session currently in the archive set; pinning and archival are mutually exclusive. */
export class WorkspaceArchivedSessionPinError extends Error {
  /**
   * @param sessionId - The archived session id.
   */
  constructor(readonly sessionId: SessionId) {
    super(`cannot pin session '${sessionId}': the session is archived`)
    this.name = 'WorkspaceArchivedSessionPinError'
  }
}

/** A workspace reorder named a source or anchor absent from the durable registry order. */
export class WorkspaceOrderInvalidError extends Error {
  /**
   * @param workspaceId - Missing source or anchor id.
   */
  constructor(readonly workspaceId: WorkspaceId) {
    super(`cannot reorder unknown workspace '${workspaceId}'`)
    this.name = 'WorkspaceOrderInvalidError'
  }
}


/** The session an archive request is about to write into the archive set. */
export interface SessionActivityRequest {
  readonly sessionId: SessionId
}

/** Caller choices for {@link WorkspaceRegistry.archiveSession}. */
export interface ArchiveSessionOptions {
  /**
   * Ask the composed providers to stop the session's running work instead of
   * refusing the archive because of it. The archive is written first, then
   * the stops are requested; running work is never awaited to settlement, and
   * a provider failure is logged without undoing the archive.
   */
  readonly stopActivity?: boolean
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    workspaceRegistry: WorkspaceRegistry
  }

  interface Events {
    /**
     * Ask the composed providers what still runs for a session before it is
     * archived. A listener prepends its own {@link SessionActivity} entries to
     * the result of `next()`; the registry's innermost callback returns an
     * empty list, so a composition without providers archives freely. Any
     * non-empty result refuses the archive without a write.
     * @param request - the session about to be archived.
     * @param next - delegate to the remaining providers.
     * @mode waterfall
     */
    'workspace/session-activity'(
      request: SessionActivityRequest,
      next: () => Promise<readonly SessionActivity[]>,
    ): Promise<readonly SessionActivity[]>
    /**
     * Stop a session's running work because the caller archived it with
     * `stopActivity`; the archive set is durable when this dispatches. Each
     * provider stops its own families — cancelling a turn, its subagent
     * descendants, owned jobs, or active schedules — through the same cancel
     * paths the user's own stop actions use, so the session log ends every
     * open turn regularly and a later unarchive can continue the
     * conversation. Listeners issue their stop requests without waiting for
     * running work to settle; a listener may await its own durability
     * barrier. A rejection is logged by the registry and does not undo the
     * archive.
     * @param request - the session being archived.
     * @mode parallel
     */
    'workspace/session-stop'(request: SessionActivityRequest): Promise<void> | void
  }
}

interface BootstrapGroup {
  readonly path: string
  readonly headers: SessionHeader[]
  readonly newestAt: number
}

const sameIds = (left: readonly WorkspaceId[], right: readonly WorkspaceId[]): boolean =>
  left.length === right.length && left.every((id, index) => id === right[index])

const compareHeaders = (left: SessionHeader, right: SessionHeader): number =>
  right.createdAt - left.createdAt || String(left.id).localeCompare(String(right.id))

/**
 * Durable workspace registry. Startup waits for `sessionPersistence`, builds
 * one canonical-cwd header index, and completes the one-time history
 * bootstrap before the service becomes active. The persistence dependency is
 * mandatory so an unavailable peer can never be mistaken for an empty
 * history and commit the initialized marker.
 */
export class WorkspaceRegistry extends Service {
  static inject = ['storageDomain', 'sessionPersistence']

  private table?: KvTable<WorkspaceId, WorkspaceRecord>
  private global?: DomainGlobal<WorkspaceDomainState>
  private state?: WorkspaceDomainState
  private readonly entities = new Map<WorkspaceId, WorkspaceEntity>()
  private readonly headers = new Map<SessionId, SessionHeader>()
  private readonly sessionPaths = new Map<SessionId, string>()
  private readonly invalidSessionPaths = new Map<SessionId, string>()
  /** Whether the registry was already initialized before this boot's bootstrap ran (O316). */
  private wasInitializedAtBoot = false
  private operationTail: Promise<void> = Promise.resolve()

  private readonly host: WorkspaceEntityHost = {
    table: () => this.requireTable(),
    sessionPath: id => this.sessionPaths.get(id),
    readSessionHeader: id => this.readSessionHeader(id),
    rememberSessionPath: (id, path) => {
      this.sessionPaths.set(id, path)
      this.invalidSessionPaths.delete(id)
    },
  }

  constructor(ctx: Context) {
    super(ctx, 'workspaceRegistry')
  }

  /** Open the domain, finish bootstrap when required, and rebuild the ordered cache. */
  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(workspaceDomainSpec)
    this.ctx.effect(() => () => domain.close(), 'workspace.domainClose')
    this.table = domain.table('workspaces')
    this.global = domain.global
    this.state = domain.global.get()

    await this.recoverPendingMutation()
    /* HeightLab 2026-11-25（0.5.9 升级自愈，用户 Windows 实证）：
     * 0.4.28 时代的旧数据存在「同一会话被两个工作区登记」的双归属——0.5.8 的
     * 校验器直接 throw → workspaceRegistry 拒绝 init → 7 个下游服务全体
     * pending → 目录服务不可用 → 界面自动开会话重试 15 次全败 → 永远停在
     * 粒子页（且重装无效，因为坏的是用户数据不是程序文件）。
     *
     * 归属裁决必须**先建会话头索引**：heal 依赖 `sessionPaths`（会话 cwd）判断
     * 谁是合法归属；索引没建时 cwd 一律 undefined，只能退化成按时间戳盲选
     * （会把会话判给时间戳更新但 cwd 不匹配的错误工作区）。索引本身不依赖
     * workspace 记录是否合法，可以安全地提到校验与自愈之前。 */
    const headers = (this.table.size > 0 || !this.state.initialized)
      ? await this.listStoredHeaders()
      : []
    await this.replaceHeaderIndex(headers)
    await this.healDuplicateSessionOwnership()
    this.validateStoredState(this.state)
    this.wasInitializedAtBoot = this.state.initialized
    if (!this.state.initialized) {
      await this.bootstrap(headers)
    }

    await this.indexLiveSessions()
    this.validateStoredState(this.requireState())
    /* ⭐⭐⭐O310（2026-12-07 用户令「把默认位置改成我的工作区，不要再有未分组；
     * 评估老用户影响」）：cwd 匹配的掉队会话补登记。
     *
     * 根因（dev 实测）：会话树的分组 = 注册表 sessionIds 索引；创建路径没走
     * attachSession 的会话（bot/复刻/历史遗留）全部落入「未分组」桶——注册表
     * 只登记 1 条而持久化会话 900+。
     *
     * O316（2026-12-27）升级为「彻底取消未分组」：
     *   · 未被任何工作区登记的会话，按最长 path 优先归入匹配的非团队工作区
     *     （含子目录 cwd 及 cwd 目录已不存在的历史会话）；无匹配 → 归入默认
     *     非团队工作区（优先标题「我的工作区」，否则 registry order 首个非团队）。
     *   · 已归属某工作区的会话绝不迁移、绝不摘除；团队工作区绝不接收新迁入。
     *   · 写后读回校验 + validateStoredState 安全网；幂等（收敛后零写入）。
     * 老用户影响：只补 sessionIds 登记索引，会话内容/云端记录零改动；
     * 补登记决策汇总落日志可审计。 */
    await this.healUnownedSessionsByCwd()
    this.validateStoredState(this.requireState())
    this.rebuildEntities()
    this.reportFilteredCandidates()
  }

  /**
   * Create or reuse a workspace for an existing directory. The fully qualified
   * path is canonicalized through `fs.realpath`; a relative, nonexistent, or
   * non-directory path rejects. Repeated calls for the same canonical path
   * return the existing entity without changing its title.
   * A newly created workspace is prepended to the durable registry order.
   * Different canonical paths may share a display title.
   * @param path - Existing directory to own, in a fully qualified path spelling.
   * @param title - Display title used only when a new record is created.
   * @returns the existing or newly durable workspace.
   */
  // TODO: `title` lost its last production caller when the gateway's
  // create-by-name branch was deleted
  // (.agents/notes/archived/simplification/2026-07-31-one-route-to-add-a-workspace.md);
  // drop the parameter with its @param clause and the `create(path, title?)`
  // lines in this package's README pair.
  async create(path: string, title?: string): Promise<Workspace> {
    const canonical = await realpathNormalize(path)
    if (!(await stat(canonical)).isDirectory()) {
      throw new Error(`cannot create a workspace at '${canonical}': path is not a directory`)
    }
    return await this.enqueueOperation(() => this.createCanonical(canonical, title))
  }

  /**
   * Initialize the default Workspace only while both the registry and Session
   * history are empty. Repeated requests reuse its durable identity; deleting
   * that registration permanently disables automatic creation.
   * @param resolveDirectory - resolve the absolute directory; called only for
   * eligible creation, inside the registry mutation queue. Missing directories
   * are created recursively before registration, and the initial title is the
   * requested directory's own final segment — not the canonical one, so a
   * symlink at that path does not retitle the Workspace after its target.
   * After resolution, caller cancellation does not roll back creation or registration.
   * @returns the initialized Workspace, or undefined when automatic creation is ineligible.
   */
  initializeDefault(resolveDirectory: () => Promise<string>): Promise<Workspace | undefined> {
    return this.enqueueOperation(async () => {
      const state = this.requireState()
      if (state.defaultWorkspaceId !== undefined) return this.entities.get(state.defaultWorkspaceId)
      const sessions = this.ctx.get('sessions')
      if (sessions === undefined) throw new Error('default Workspace initialization requires the Session store')
      if (state.workspaceIds.length > 0 || state.archivedSessionIds.length > 0
        || sessions.list().length > 0 || (await this.listStoredHeaders()).length > 0) return undefined

      const path = await resolveDirectory()
      if (!fullyQualifiedWorkspacePath(path)) throw new TypeError(`Workspace path is not fully qualified: '${path}'`)
      await mkdir(path, { recursive: true })
      const canonical = await realpathNormalize(path)
      // A Session can start outside the registry queue while directory preparation awaits I/O.
      if ((await this.listStoredHeaders()).length > 0 || sessions.list().length > 0) return undefined
      return this.createCanonical(canonical, defaultWorkspaceTitle(path), true)
    })
  }

  /**
   * Look up a workspace by id.
   * @param id - Workspace id.
   * @returns the workspace, or `undefined` when unknown.
   */
  get(id: WorkspaceId): Workspace | undefined {
    return this.entities.get(id)
  }

  /**
   * Synchronous workspace projection in durable registry order. Every
   * entity's `sessionIds` getter is already filtered by the startup/live
   * canonical-cwd header index; this method performs no persistence reads.
   * @returns a fresh ordered array of workspace entities.
   */
  list(): Workspace[] {
    return this.requireState().workspaceIds.map((id) => {
      const entity = this.entities.get(id)
      if (entity === undefined) {
        throw new Error(`workspace registry order references missing workspace '${id}'`)
      }
      return entity
    })
  }

  /**
   * Delete one workspace registration while retaining its directory and every
   * session log. The durable order is updated before the table deletion; a
   * failed table write restores the prior order and keeps the entity
   * published. Unknown ids are an idempotent no-op for domain callers.
   * @param id - Workspace registration to remove.
   * @returns `true` when a record was deleted, `false` when it was unknown.
   */
  delete(id: WorkspaceId): Promise<boolean> {
    return this.enqueueOperation(() => this.deleteKnown(id))
  }

  /**
   * Move one workspace within the durable display order, DOM-insertBefore-like.
   * With an anchor it lands before that workspace; without one it appends.
   * @param id - Workspace to move.
   * @param beforeId - Workspace anchor; omitted appends.
   * @returns the complete committed workspace order.
   */
  insertBefore(id: WorkspaceId, beforeId?: WorkspaceId): Promise<readonly WorkspaceId[]> {
    return this.enqueueOperation(async () => {
      const state = this.requireState()
      if (!state.workspaceIds.includes(id)) throw new WorkspaceOrderInvalidError(id)
      if (beforeId !== undefined && !state.workspaceIds.includes(beforeId)) {
        throw new WorkspaceOrderInvalidError(beforeId)
      }
      if (beforeId === id) return state.workspaceIds
      const without = state.workspaceIds.filter(workspaceId => workspaceId !== id)
      const at = beforeId === undefined ? without.length : without.indexOf(beforeId)
      const workspaceIds = [...without.slice(0, at), id, ...without.slice(at)]
      if (sameIds(workspaceIds, state.workspaceIds)) return state.workspaceIds
      await this.setState({ ...state, workspaceIds })
      return workspaceIds
    })
  }

  /**
   * The registry-global archive set: sessions hidden from every grouping
   * surface. Archiving never touches workspace accounting — an archived
   * session keeps its `sessionIds` slot so unarchiving restores its position.
   * @returns the archived session ids in archive order.
   */
  get archivedSessionIds(): readonly SessionId[] {
    return this.requireState().archivedSessionIds
  }

  /**
   * Archive one session durably. The session must exist (live or in session
   * persistence); its workspace accounting — or lack of one — is irrelevant.
   * Without `stopActivity` the session must also be inactive: the
   * `workspace/session-activity` waterfall is asked once, and any reported
   * activity rejects with {@link WorkspaceActiveSessionError} before anything
   * is written. With `stopActivity` the archive is written without an
   * activity check, and the `workspace/session-stop` providers are then asked
   * to stop the session's work: the durable archive set is what a provider's
   * `agent/pre-step` gate reads, so every wake the stops induce is already
   * blocked. Archiving drops the session's pin in the same durable write
   * (pinning and archival are mutually exclusive). An already archived id
   * resolves without writing, asking, or stopping.
   * @param sessionId - The session to archive.
   * @param options - Whether running work is stopped instead of refusing.
   * @returns resolution after durability and, with `stopActivity`, after every stop request was issued.
   */
  archiveSession(sessionId: SessionId, options: ArchiveSessionOptions = {}): Promise<void> {
    return this.enqueueOperation(async () => {
      // The chain slot serializes against every other registry write, so this
      // check-then-write pair cannot interleave with another archive.
      if (this.requireState().archivedSessionIds.includes(sessionId)) return
      if (!(await this.sessionKnown(sessionId))) {
        throw new WorkspaceUnknownSessionError(sessionId, 'archive')
      }
      if (options.stopActivity !== true) {
        const activity = await this.ctx.waterfall(
          'workspace/session-activity', { sessionId }, () => Promise.resolve([]),
        )
        if (activity.length > 0) throw new WorkspaceActiveSessionError(sessionId, activity)
      }
      const state = this.requireState()
      await this.setState({
        ...state,
        archivedSessionIds: [...state.archivedSessionIds, sessionId],
        pinnedSessionIds: state.pinnedSessionIds.filter(id => id !== sessionId),
      })
      if (options.stopActivity === true) await this.stopSessionActivity(sessionId)
    })
  }

  /**
   * Unarchive one session durably by dropping it from the registry-global
   * archive set; the accounting slot was never touched, so the session
   * returns to its recorded position. Unarchiving runs no session-existence
   * check because removing an id cannot introduce an unknown one, so an
   * entry whose session is gone still resolves. An id that is not archived
   * resolves without writing.
   * @param sessionId - The session to unarchive.
   * @returns resolution after durability.
   */
  unarchiveSession(sessionId: SessionId): Promise<void> {
    return this.enqueueOperation(async () => {
      // The chain slot serializes against every other registry write, so this
      // check-then-write pair cannot interleave with a concurrent archive.
      const state = this.requireState()
      if (!state.archivedSessionIds.includes(sessionId)) return
      await this.setState({
        ...state,
        archivedSessionIds: state.archivedSessionIds.filter(id => id !== sessionId),
      })
    })
  }

  /**
   * The registry-global pin set: sessions surfaced ahead of every unpinned
   * session on grouping surfaces. Pinning never touches workspace accounting.
   * @returns Session ids in pin order (most recently pinned first).
   */
  get pinnedSessionIds(): readonly SessionId[] {
    return this.requireState().pinnedSessionIds
  }

  /**
   * Pin one session durably, prepending it to the registry-global pin set.
   * The session must exist (live or in session persistence) and must not be
   * archived. An already pinned id resolves without writing or reordering.
   * @param sessionId - The session to pin.
   * @returns resolution after durability.
   */
  pinSession(sessionId: SessionId): Promise<void> {
    return this.enqueueOperation(async () => {
      // The chain slot serializes against every other registry write, so this
      // check-then-write pair cannot interleave with another pin or archive.
      if (this.requireState().pinnedSessionIds.includes(sessionId)) return
      if (this.requireState().archivedSessionIds.includes(sessionId)) {
        throw new WorkspaceArchivedSessionPinError(sessionId)
      }
      if (!(await this.sessionKnown(sessionId))) {
        throw new WorkspaceUnknownSessionError(sessionId, 'pin')
      }
      const state = this.requireState()
      await this.setState({
        ...state,
        pinnedSessionIds: [sessionId, ...state.pinnedSessionIds],
      })
    })
  }

  /**
   * Unpin one session durably by dropping it from the registry-global pin
   * set. Unpinning runs no session-existence check because removing an id
   * cannot introduce an unknown one, so an entry whose session is gone still
   * resolves. An id that is not pinned resolves without writing.
   * @param sessionId - The session to unpin.
   * @returns resolution after durability.
   */
  unpinSession(sessionId: SessionId): Promise<void> {
    return this.enqueueOperation(async () => {
      // The chain slot serializes against every other registry write, so this
      // check-then-write pair cannot interleave with a concurrent pin.
      const state = this.requireState()
      if (!state.pinnedSessionIds.includes(sessionId)) return
      await this.setState({
        ...state,
        pinnedSessionIds: state.pinnedSessionIds.filter(id => id !== sessionId),
      })
    })
  }

  /**
   * Whether a session is live, header-indexed, or present in a fresh
   * persistence listing. Only a definite miss returns false — a failing
   * `sessionPersistence.list()` propagates so storage faults never
   * masquerade as an unknown session.
   */
  private async sessionKnown(id: SessionId): Promise<boolean> {
    if (this.ctx.get('sessions')?.get(id) !== undefined) return true
    if (this.headers.has(id)) return true
    await this.indexHeaders(await this.listStoredHeaders())
    return this.headers.has(id)
  }

  /** Request every provider's stop; a failing provider is logged, never a reason to keep the session visible. */
  private async stopSessionActivity(sessionId: SessionId): Promise<void> {
    try {
      await this.ctx.parallel('workspace/session-stop', { sessionId })
    } catch (error: unknown) {
      // ctx.parallel settles every listener and rejects with one AggregateError.
      /* v8 ignore next -- the plain arm guards a rethrowing dispatcher. */
      const failures = error instanceof AggregateError ? error.errors : [error]
      for (const failure of failures) {
        this.ctx.logger.warn(`workspace: stopping session '${sessionId}' for archive failed: ${String(failure)}`)
      }
    }
  }

  /**
   * Resolve by canonical directory path without creating or mutating a
   * workspace. A missing path rejects during `realpath`; an existing unowned
   * directory returns `undefined`.
   * @param path - Existing directory path in a fully qualified spelling.
   * @returns the workspace owning the canonical path, when one exists.
   */
  async resolveByPath(path: string): Promise<Workspace | undefined> {
    const canonical = await realpathNormalize(path)
    for (const entity of this.entities.values()) {
      if (entity.path === canonical) return entity
    }
    return undefined
  }

  private async createCanonical(canonical: string, title?: string, firstUse = false): Promise<WorkspaceEntity> {
    for (const entity of this.entities.values()) {
      if (entity.path === canonical) return entity
    }

    const workspaceName = title ?? defaultWorkspaceTitle(canonical)
    const table = this.requireTable()
    const state = this.requireState()
    const id = WorkspaceId(randomUUID())
    const now = new Date().toISOString()
    const record: WorkspaceRecord = {
      path: canonical,
      title: workspaceName,
      sessionIds: [],
      createdAt: now,
      updatedAt: now,
    }
    const entity = new WorkspaceEntity(this.host, id, record)
    this.entities.set(id, entity)
    const pendingState: WorkspaceDomainState = {
      ...state,
      pendingMutation: { operation: 'create', workspaceId: id },
    }
    try {
      await this.setState(pendingState)
    } catch (error) {
      this.entities.delete(id)
      throw error
    }
    try {
      await table.put(id, record)
    } catch (error) {
      this.entities.delete(id)
      try {
        await this.setState(state)
      } catch (rollbackError) {
        throw new AggregateError(
          [error, rollbackError],
          `workspace '${id}' record write and pending-marker rollback both failed`,
        )
      }
      throw error
    }

    try {
      await this.setState({
        ...state,
        pendingMutation: undefined,
        initialized: true,
        ...(firstUse ? { defaultWorkspaceId: id } : {}),
        workspaceIds: [id, ...state.workspaceIds],
      })
    } catch (error) {
      this.entities.delete(id)
      try {
        await table.delete(id)
      } catch (rollbackError) {
        throw new AggregateError(
          [error, rollbackError],
          `workspace '${id}' order write and record rollback both failed; the pending marker remains recoverable`,
        )
      }
      try {
        await this.setState(state)
      } catch (rollbackError) {
        throw new AggregateError(
          [error, rollbackError],
          `workspace '${id}' order write and pending-marker rollback both failed`,
        )
      }
      throw error
    }
    return entity
  }

  private async deleteKnown(id: WorkspaceId): Promise<boolean> {
    const entity = this.entities.get(id)
    if (entity === undefined) return false
    const state = this.requireState()
    const nextState = {
      ...state,
      pendingMutation: undefined,
      initialized: true,
      workspaceIds: state.workspaceIds.filter(workspaceId => workspaceId !== id),
    }
    await this.setState({
      ...nextState,
      pendingMutation: { operation: 'delete', workspaceId: id },
    })
    this.entities.delete(id)
    try {
      await this.requireTable().delete(id)
    } catch (error) {
      this.entities.set(id, entity)
      try {
        await this.setState(state)
      } catch (rollbackError) {
        // The durable marker still says to finish deletion, so the cache must
        // agree with that recoverable direction rather than republish a row
        // absent from the persisted order.
        this.entities.delete(id)
        throw new AggregateError(
          [error, rollbackError],
          `workspace '${id}' record deletion and registry-order rollback both failed`,
        )
      }
      throw error
    }
    try {
      await this.setState(nextState)
    } catch (error) {
      // The deletion committed at the table write and was already published
      // to Host streams. Keep the durable marker for startup recovery rather
      // than reporting failure after the requested state became true.
      this.ctx.logger.warn(
        `workspace '${id}' was deleted but its pending marker could not be cleared: ${String(error)}`,
      )
    }
    return true
  }

  /**
   * Complete the one mutation explicitly named by durable state. Unexplained
   * order/table divergence still reaches {@link validateStoredState} and
   * fails loud; this path never guesses which operation created a row from its shape alone.
   */
  private async recoverPendingMutation(): Promise<void> {
    const state = this.requireState()
    const pending = state.pendingMutation
    if (pending === undefined) return
    if (state.workspaceIds.includes(pending.workspaceId)) {
      throw new Error(
        `workspace domain is inconsistent: pending ${pending.operation} workspace `
        + `'${pending.workspaceId}' is still present in registry order`,
      )
    }
    await this.requireTable().delete(pending.workspaceId)
    await this.setState({ ...state, pendingMutation: undefined })
  }

  private async bootstrap(headers: readonly SessionHeader[]): Promise<void> {
    const table = this.requireTable()
    const state = this.requireState()
    const groupsByPath = new Map<string, SessionHeader[]>()
    for (const header of headers) {
      const path = this.sessionPaths.get(header.id)
      if (path === undefined) continue
      const group = groupsByPath.get(path)
      if (group === undefined) groupsByPath.set(path, [header])
      else group.push(header)
    }
    const groups: BootstrapGroup[] = [...groupsByPath].map(([path, groupHeaders]) => {
      groupHeaders.sort(compareHeaders)
      const newest = groupHeaders[0] as SessionHeader
      return { path, headers: groupHeaders, newestAt: newest.createdAt }
    }).sort((left, right) =>
      right.newestAt - left.newestAt || left.path.localeCompare(right.path))

    const byPath = new Map<string, WorkspaceId>()
    const accounted = new Map<SessionId, WorkspaceId>()
    for (const [id, record] of table.entries()) {
      byPath.set(record.path, id)
      for (const sessionId of record.sessionIds) accounted.set(sessionId, id)
    }

    for (const group of groups) {
      let id = byPath.get(group.path)
      if (id === undefined) {
        const sessionIds = group.headers
          .map(header => header.id)
          .filter(sessionId => !accounted.has(sessionId))
        if (sessionIds.length === 0) continue
        id = WorkspaceId(randomUUID())
        const createdAt = new Date(group.newestAt).toISOString()
        const record: WorkspaceRecord = {
          path: group.path,
          title: defaultWorkspaceTitle(group.path),
          sessionIds,
          createdAt,
          updatedAt: createdAt,
        }
        await table.put(id, record)
        byPath.set(group.path, id)
        for (const sessionId of sessionIds) accounted.set(sessionId, id)
        continue
      }

      const current = table.get(id) as WorkspaceRecord
      const historical = group.headers
        .map(header => header.id)
        .filter(sessionId => accounted.get(sessionId) === undefined || accounted.get(sessionId) === id)
      const historicalSet = new Set(historical)
      const sessionIds = [
        ...historical,
        ...current.sessionIds.filter(sessionId => !historicalSet.has(sessionId)),
      ]
      if (sameSessionIds(current.sessionIds, sessionIds)) continue
      await table.update(id, record => ({
        ...record,
        sessionIds,
        updatedAt: new Date().toISOString(),
      }))
      for (const sessionId of historical) accounted.set(sessionId, id)
    }

    const groupRank = new Map(groups.map(group => [group.path, group.newestAt]))
    const priorRank = new Map(state.workspaceIds.map((id, index) => [id, index]))
    const workspaceIds = [...table.entries()]
      .sort(([leftId, left], [rightId, right]) => {
        const leftTime = groupRank.get(left.path) ?? Date.parse(left.createdAt)
        const rightTime = groupRank.get(right.path) ?? Date.parse(right.createdAt)
        return rightTime - leftTime
          || (priorRank.get(leftId) ?? Number.MAX_SAFE_INTEGER)
            - (priorRank.get(rightId) ?? Number.MAX_SAFE_INTEGER)
          || String(leftId).localeCompare(String(rightId))
      })
      .map(([id]) => id)

    if (!sameIds(state.workspaceIds, workspaceIds)) {
      await this.setState({
        initialized: false,
        workspaceIds,
        archivedSessionIds: state.archivedSessionIds,
        pinnedSessionIds: state.pinnedSessionIds,
      })
    }
    await this.setState({
      initialized: true,
      workspaceIds,
      archivedSessionIds: state.archivedSessionIds,
      pinnedSessionIds: state.pinnedSessionIds,
    })
  }

  /**
   * HeightLab 0.5.9 升级自愈：摘除重复的会话归属。
   *
   * 背景（用户 Windows 实证）：0.4.28 时代的旧数据里，同一会话被两个工作区
   * 同时登记。0.5.8 的 {@link validateStoredState} 遇到这种形态直接 throw →
   * workspaceRegistry 拒绝 init → 7 个下游服务全体 pending（session-controller
   * / schedule / workspace-controller / … ）→ 目录服务不可用 → 界面自动开会话
   * 重试 15 次全败 → 永远停在粒子页。重装无效，因为坏的是用户数据而不是程序
   * 文件——所以必须在启动时把它修好，而不是让用户去手改 JSON。
   *
   * 两种形态都处理，且互不干扰：
   *   1) 跨工作区重复：裁决出唯一归属，从其余每个记录里摘掉该会话
   *      （同一记录里的多次重复一并摘除）。
   *   2) 单记录内重复：同一工作区把同一会话登记了多次，只保留首次出现的位
   *      置（数组顺序即展示顺序）。
   *
   * ## 归属裁决顺序（cwd 优先，不看时间戳）
   *
   * `attachSession` 的合法前提是「会话 header 的 cwd 解析后严格等于工作区的
   * path」。因此**会话的 cwd 才是归属的权威事实**，`updatedAt` 只是工作区记录
   * 的最后修改时间，与归属合法性无关。用时间戳裁决会选错人：
   *
   *   实测（用户 Mac 生产数据）：会话 2190bd43 / 4599639a 的 cwd 都是
   *   `.../dsh-home/bot/workspace`，同时被登记在 bot 工作区 8400e2d5
   *   （updated 11-04）与个人工作区 53c0c8f7（updated 11-07）里。
   *   按 updatedAt 会把它们判给个人工作区 —— 而那正是**错误**的归属。
   *
   * 裁决顺序：
   *   ① cwd 严格等于该工作区 path（唯一合法归属；path 已由校验器保证互异）
   *   ② 否则取 `updatedAt`（缺失退回 `createdAt`）最新的
   *   ③ 再否则按 registry order，最后按 id 字典序稳定裁决
   *
   * 严格幂等：干净数据零改动、零写入。只覆盖"会话重复归属"这一种损坏形态；
   * 路径冲突与 registry order 错乱仍由 {@link validateStoredState} 硬失败——
   * 那两类静默"修"掉会掩盖真正的损坏，反而危险。
   */
  private async healDuplicateSessionOwnership(): Promise<void> {
    const table = this.requireTable()
    if (table.size === 0) return
    const freshness = (record: WorkspaceRecord): number =>
      Date.parse(record.updatedAt) || Date.parse(record.createdAt) || 0
    /** 谁是某个会话的合法归属：cwd 匹配 > 最新记录 > registry order > id。 */
    const rank = new Map<WorkspaceId, number>()
    for (const [index, id] of this.requireState().workspaceIds.entries()) rank.set(id, index)

    /* 第 1 步：谁拥有哪个会话（每个会话在每个工作区里最多记一次，便于裁决）。 */
    const owners = new Map<SessionId, { id: WorkspaceId; record: WorkspaceRecord }[]>()
    for (const [id, record] of table.entries()) {
      for (const sessionId of new Set(record.sessionIds)) {
        const list = owners.get(sessionId) ?? []
        list.push({ id, record })
        owners.set(sessionId, list)
      }
    }

    /* 第 2 步：逐记录算出「应保留的 sessionIds」——去自身重复 + 让出非法归属。 */
    const nextIds = new Map<WorkspaceId, readonly SessionId[]>()
    /** 逐条决策留痕：改数据的操作必须可事后审计，不能只报「删了几条」。 */
    const decisions: string[] = []
    for (const [id, record] of table.entries()) {
      const seen = new Set<SessionId>()
      const kept: SessionId[] = []
      for (const sessionId of record.sessionIds) {
        if (seen.has(sessionId)) {
          decisions.push(`drop ${sessionId} from ${id}: repeated within the same record`)
          continue // 形态 2：单记录内重复，保留首次位置
        }
        seen.add(sessionId)
        const claimants = owners.get(sessionId) ?? []
        if (claimants.length > 1) {
          // 归属事实来自**会话自身的 cwd**（与 attachSession 的合法前提同源）：
          // 先查头索引，再直接读会话头兜底——只靠索引会在「会话文件暂不可读」
          // 时退化成时间戳盲选，可能把正确归属当成重复删掉。
          const cwd = await this.resolveSessionCwd(sessionId)
          /* ⭐⭐⭐O270（2026-12-04 真实事故）：cwd 未知**不能**判成「幽灵归属并摘除」。
           *
           * ## 事故（用户 0.5.11→0.5.13 升级后侧栏聊天记录全消失）
           *
           * 原逻辑：cwd 未知 → `continue`（从**所有**工作区摘除）→ 校验器不再报双归属
           * → 启动继续。设计意图对（宁可丢归属也不让启动失败），但**前提错了**：
           * 注释假设「cwd 未知 = 会话文件已丢失」，而真实事故里 cwd 未知的原因是
           * **会话在另一个 root 里**（老用户的 legacy `dsh-home/sessions` 没迁移到
           * 新根 `profiles/<user>/sessions`）—— 1050 个会话文件一个没少，只是当前
           * 宿主的 sessionPersistence 枚举不到它们。
           *
           * 后果：每启动一次摘一批归属，逐版恶化（0.5.11 正常 → 0.5.12 少 →
           * 0.5.13 整个 `HeightLab` 工作区记录消失），而**用户看到的是"聊天记录全没了"**。
           *
           * ## 修法：区分「文件真的没了」与「枚举不到」
           *   · `sessionFileMissing()` 为 true（磁盘上没有该会话的任何文件）→ 才摘
           *     （真幽灵，摘掉安全）
           *   · 否则（文件在、只是枚举不到）→ **保留归属**，只告警
           *
           * 保留会不会又触发「双归属→启动失败」？不会：`healDuplicateSessionOwnership`
           * 之后紧跟 `validateStoredState`，若保留导致双归属仍会 throw。所以这里额外
           * 做「按工作区 path 兜底裁决」——用 workspace record 的 path 与会话目录名
           * 反推（目录名是 cwd 的 slug 编码），比盲目摘除安全得多。 */
          if (cwd === undefined) {
            /* O270：区分「文件真的没了」与「当前 root 枚举不到」。
             * 只有前者才摘；后者保留（会话文件还在，摘了就是用户侧"记录消失"）。 */
            if (!this.isSessionAbsentEverywhere(sessionId)) {
              /* 保留在「最新记录」里做唯一归属（不摘 = 不丢可见内容）。 */
              /* 保留在「最新的那条记录」里（唯一归属即可，不猜 path）。 */
              const keep = [...claimants].sort((a, b) => freshness(b.record) - freshness(a.record))[0]
              if (keep === undefined) {
                /* O316 防御：claimants 非空时理论上不会走到；万一走到绝不全摘。 */
                kept.push(sessionId)
                continue
              }
              if (keep.id === id) {
                decisions.push(
                  `keep ${sessionId} in ${id}: cwd unindexed but session still on disk (O270; not a ghost)`,
                )
                kept.push(sessionId)
              } else {
                decisions.push(
                  `drop ${sessionId} from ${id}: cwd unindexed, kept in ${String(keep?.id ?? 'n/a')} (O270)`,
                )
              }
              seen.add(sessionId)
              continue
            }
            decisions.push(`drop ${sessionId} from ${id}: ghost ownership (session gone everywhere); no cwd to adjudicate`)
            continue
          }
          const winner = [...claimants].sort((a, b) => {
            // ① cwd 严格匹配工作区 path 者优先（唯一精确归属）
            const aCwdMatch = isSameOrChildWorkspacePath(a.record.path, cwd) && normalizeComparablePath(a.record.path) === normalizeComparablePath(cwd)
            const bCwdMatch = isSameOrChildWorkspacePath(b.record.path, cwd) && normalizeComparablePath(b.record.path) === normalizeComparablePath(cwd)
            if (aCwdMatch !== bCwdMatch) return aCwdMatch ? -1 : 1
            // ② O316：子目录前缀匹配次之，最长 path（最具体的父工作区）优先
            const aChild = isSameOrChildWorkspacePath(cwd, a.record.path)
            const bChild = isSameOrChildWorkspacePath(cwd, b.record.path)
            if (aChild !== bChild) return aChild ? -1 : 1
            if (aChild && bChild && a.record.path.length !== b.record.path.length) {
              return b.record.path.length - a.record.path.length
            }
            // ③ 都匹配不上时，时间戳较新者优先
            return freshness(b.record) - freshness(a.record)
              // ④ registry order，最后 id 字典序
              || (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER)
              || String(a.id).localeCompare(String(b.id))
          })[0]
          if (winner === undefined) {
            /* O316 保护断言：winner 缺失时保留在当前记录，绝不出现 winner undefined 全摘。 */
            decisions.push(`keep ${sessionId} in ${id}: defensive keep (no winner resolved); cwd=${cwd}`)
            kept.push(sessionId)
            continue
          }
          if (winner.id !== id) {
            const why = winner.record.path === cwd ? 'cwd match' : 'freshest record'
            decisions.push(`drop ${sessionId} from ${id}: winner ${winner.id} (${why}); cwd=${cwd}`)
            continue // 形态 1：让给合法/更新的工作区
          }
          decisions.push(`keep ${sessionId} in ${id}: winner by itself; cwd=${cwd}`)
        }
        kept.push(sessionId)
      }
      if (kept.length !== record.sessionIds.length) nextIds.set(id, kept)
    }
    if (nextIds.size === 0) return

    /* 第 3 步：写回。只写会话清单变化的记录，并在日志里留下可核对的痕迹。 */
    const healed: string[] = []
    for (const [id, sessionIds] of nextIds) {
      const record = table.get(id) as WorkspaceRecord
      await table.put(id, { ...record, sessionIds: [...sessionIds], updatedAt: new Date().toISOString() })
      healed.push(`${id}(${record.sessionIds.length}→${sessionIds.length})`)
    }
    console.warn(
      `[workspace-heal] removed duplicate session ownership from ${healed.length} workspace(s): `
      + healed.join(', '),
    )
    for (const decision of decisions) console.warn(`[workspace-heal]   ${decision}`)
  }

  /**
   * HeightLab O316（2026-12-27）未分组彻底根治：无归属会话全部补登进非团队工作区。
   *
   * 相比 O310/O315 修复了三处真实漏源（Dev 1450+ 会话实测核对）：
   *   ① 数据源不再只看 `this.sessionPaths`（仅收 cwd 目录当前仍存在的会话），
   *     合并 `this.headers`——旧 bot/workspace 目录改名、临时目录删除、无 cwd 头
   *     的会话此前永远进不了 heal 视野；
   *   ② 无 cwd/路径匹配会话兜底归入默认非团队工作区（排除团队 → 优先标题
   *     「我的工作区」→ 否则 registry order 首个非团队），团队绝不接收迁入；
   *   ③ 已归属任意工作区的会话一律跳过（单归属绝不摘除、绝不迁移）。
   *
   * 持久化：沿用 `table.put`（domain 写链 + storage-json 原子临时文件 fsync+rename，
   * resolve 时即已落盘）；同一工作区整批累积后只 put 一次；每次 put 后读回校验
   * `table.get(id)` 与目标完全一致。幂等：干净数据 `additions.size === 0`，零写入零日志。
   */
  private async healUnownedSessionsByCwd(): Promise<void> {
    const table = this.requireTable()
    if (table.size === 0) return
    const orderedIds = this.requireState().workspaceIds
    const owned = new Set<SessionId>()
    for (const [, record] of table.entries()) {
      for (const sessionId of record.sessionIds) owned.add(sessionId)
    }
    const personalCandidates: Array<{ id: WorkspaceId; record: WorkspaceRecord; matchPath: string }> = []
    for (const id of orderedIds) {
      const record = table.get(id)
      if (record === undefined) continue
      if (record.title === '团队') continue
      if (isTeamWorkspacePath(record.path)) continue
      if (!orderedIds.includes(id)) continue
      personalCandidates.push({ id, record, matchPath: normalizeComparablePath(record.path) })
    }
    if (personalCandidates.length === 0) return
    /* 默认非团队工作区：优先标题「我的工作区」，否则 registry order 首个非团队。 */
    const defaultTarget = personalCandidates.find(candidate => candidate.record.title === '我的工作区')
      ?? personalCandidates[0]!

    const additions = new Map<WorkspaceId, SessionId[]>()
    const decisions: string[] = []
    const candidateSessionIds = new Set<SessionId>([...this.sessionPaths.keys(), ...this.headers.keys()])
    for (const sessionId of candidateSessionIds) {
      if (owned.has(sessionId)) continue // 单归属保护：已归属任何工作区的会话绝不迁移/摘除
      /* 首次历史 bootstrap 保持上游「按现存目录建工作区」契约；已初始化注册表的
       * 后续启动才把 cwd 目录已不存在或无 cwd 头的历史会话也兜底收编。 */
      if (!this.wasInitializedAtBoot && !this.sessionPaths.has(sessionId)) continue
      const cwdPath = this.sessionPaths.get(sessionId) ?? this.headers.get(sessionId)?.cwd
      let targetId: WorkspaceId | undefined
      let bestLength = -1
      if (cwdPath !== undefined) {
        const normalizedCwd = normalizeComparablePath(cwdPath)
        for (const candidate of personalCandidates) {
          const { id, record, matchPath } = candidate
          const isSame = record.path === cwdPath || matchPath === normalizedCwd
          const isChild = cwdPath.startsWith(record.path + '/') || normalizedCwd.startsWith(matchPath + '/')
          if (!isSame && !isChild) continue
          if (targetId === undefined || matchPath.length > bestLength) {
            targetId = id
            bestLength = matchPath.length
          }
        }
      }
      const usedFallback = targetId === undefined
      if (targetId === undefined) targetId = defaultTarget.id
      const targetRecord = table.get(targetId)
      if (targetRecord === undefined || !orderedIds.includes(targetId)) continue
      let nextIds = additions.get(targetId)
      if (nextIds === undefined) {
        nextIds = [...targetRecord.sessionIds]
        additions.set(targetId, nextIds)
      }
      if (nextIds.includes(sessionId)) continue
      nextIds.push(sessionId)
      owned.add(sessionId)
      decisions.push(`${sessionId} → ${targetId}(${targetRecord.title}) ${usedFallback ? 'by default fallback' : 'by cwd'}`)
    }
    if (additions.size === 0) return

    const now = new Date().toISOString()
    let written = 0
    for (const [id, sessionIds] of additions) {
      if (!orderedIds.includes(id)) continue // O310 键守卫：只写 registry order 里的既有工作区
      const record = table.get(id)
      if (record === undefined) continue
      const nextRecord: WorkspaceRecord = { ...record, sessionIds: [...sessionIds], updatedAt: now }
      await table.put(id, nextRecord)
      /* 写后读回：DomainImpl 只在 backend putRecord（原子 fsync+rename 落盘）成功后
       * 才更新 table 内存快照并返回，这里再断言持久态与目标完全一致。 */
      const persisted = table.get(id)
      if (persisted === undefined || !sameSessionIds(persisted.sessionIds, nextRecord.sessionIds)) {
        throw new Error(`workspace heal persistence read-back mismatch for workspace '${id}'`)
      }
      written += nextRecord.sessionIds.length - record.sessionIds.length
    }
    this.rebuildEntities()
    console.warn(
      `[workspace-heal] attached ${written} unowned session(s) into durable workspaces (longest cwd + default fallback): `
      + decisions.slice(0, 8).join(', ')
      + (decisions.length > 8 ? ` …(+${decisions.length - 8})` : ''),
    )
  }

  /**
   * 归属裁决用的会话 cwd：索引优先，读会话头兜底，最后做 realpath 归一化
   * （工作区 path 在创建时已 realpath 归一，两边必须同口径才能严格比较）。
   * 取不到就返回 `undefined`——调用方据此**放弃裁决**，绝不盲选。
   */
  private async resolveSessionCwd(sessionId: SessionId): Promise<string | undefined> {
    const indexed = this.sessionPaths.get(sessionId)
    if (indexed !== undefined) return indexed
    let header: SessionHeader
    try {
      header = await this.readSessionHeader(sessionId)
    } catch {
      return undefined
    }
    if (header.cwd === undefined) return undefined
    try {
      return await realpathNormalize(header.cwd)
    } catch {
      // cwd 目录已不存在：仍可做字符串比较（归一化失败不等于归属未知）
      return header.cwd
    }
  }

  private validateStoredState(state: WorkspaceDomainState): void {
    const table = this.requireTable()
    const order = new Set<WorkspaceId>()
    for (const id of state.workspaceIds) {
      if (order.has(id)) {
        throw new Error(`workspace domain is inconsistent: registry order repeats workspace '${id}'`)
      }
      if (table.get(id) === undefined) {
        throw new Error(`workspace domain is inconsistent: registry order references missing workspace '${id}'`)
      }
      order.add(id)
    }
    if (state.initialized && order.size !== table.size) {
      const orphan = [...table.keys()].find(id => !order.has(id))
      throw new Error(
        `workspace domain is inconsistent: workspace '${orphan as WorkspaceId}' is absent from registry order`,
      )
    }

    const paths = new Map<string, WorkspaceId>()
    const accounted = new Map<SessionId, WorkspaceId>()
    for (const [id, record] of table.entries()) {
      const pathHolder = paths.get(record.path)
      if (pathHolder !== undefined) {
        throw new Error(
          `workspace domain is inconsistent: path '${record.path}' is claimed `
          + `by both workspace '${pathHolder}' and workspace '${id}'`,
        )
      }
      paths.set(record.path, id)
      for (const sessionId of record.sessionIds) {
        const holder = accounted.get(sessionId)
        if (holder !== undefined) {
          throw new Error(
            `workspace domain is inconsistent: session '${sessionId}' is accounted `
            + `by both workspace '${holder}' and workspace '${id}'`,
          )
        }
        accounted.set(sessionId, id)
      }
    }
  }

  private rebuildEntities(): void {
    this.entities.clear()
    for (const id of this.requireState().workspaceIds) {
      const record = this.requireTable().get(id) as WorkspaceRecord
      this.entities.set(id, new WorkspaceEntity(this.host, id, record))
    }
  }

  private async replaceHeaderIndex(headers: readonly SessionHeader[]): Promise<void> {
    this.headers.clear()
    this.sessionPaths.clear()
    this.invalidSessionPaths.clear()
    await this.indexHeaders(headers)
  }

  private async indexHeaders(headers: readonly SessionHeader[]): Promise<void> {
    for (const header of headers) await this.indexHeader(header)
  }

  private async indexHeader(header: SessionHeader): Promise<void> {
    this.headers.set(header.id, header)
    this.sessionPaths.delete(header.id)
    if (header.cwd === undefined) {
      this.invalidSessionPaths.set(header.id, 'header has no cwd')
      return
    }
    try {
      const path = await realpathNormalize(header.cwd)
      if (!(await stat(path)).isDirectory()) {
        this.invalidSessionPaths.set(header.id, `cwd '${header.cwd}' is not a directory`)
        return
      }
      this.sessionPaths.set(header.id, path)
      this.invalidSessionPaths.delete(header.id)
    } catch {
      this.invalidSessionPaths.set(header.id, `cwd '${header.cwd}' does not resolve`)
    }
  }

  /** Every stored session's header, projected from the persistence snapshot listing. */
  /**
   * O270（2026-12-04）：会话文件是否**在所有已加载的位置**都不存在。
   *
   * 用途：`healDuplicateSessionOwnership` 在 cwd 未知时决定「保留 or 摘除」。
   *   · 当前 persistence 枚举里有它 → 文件在（只是 cwd 索引没建）→ 保留
   *   · 当前枚举里没有它，但磁盘上有该会话目录 → 也在（跨 root 未迁移）→ 保留
   *   · 都没有 → 真幽灵（会话确实没了）→ 才允许摘
   *
   * ⛔ 不要退化成「枚举不到就算幽灵」——那正是本事故的根因。
   */
  private isSessionAbsentEverywhere(sessionId: SessionId): boolean {
    try {
      if (this.headers.has(sessionId)) return false
      if (this.sessionPaths.has(sessionId)) return false
      /* 兜底：再问一次持久层（bootstrap 之前可能还没索引）。 */
      const live = this.ctx.get('sessions')?.get(sessionId)
      if (live !== undefined) return false
      return true
    } catch {
      /* 任何异常都当作「不确定」→ 保守保留（不摘）。 */
      return false
    }
  }

  private async listStoredHeaders(): Promise<SessionHeader[]> {
    const snapshots = await this.ctx.sessionPersistence.list()
    return snapshots.map(snapshot => snapshot.header)
  }

  private async indexLiveSessions(): Promise<void> {
    const sessions = this.ctx.get('sessions')
    if (sessions === undefined) return
    await this.indexHeaders(sessions.list().map(session => session.header))
  }

  private reportFilteredCandidates(): void {
    /* O316：entity.sessionIds 不再按 cwd 过滤归属（子目录/默认兜底归属是合法成员），
     * 因此只对「当前索引里连 header 都没有」的保留记录给出提示，不再把正常的
     * 子目录或兜底归属误报成 filtered from membership。 */
    for (const entity of this.entities.values()) {
      const record = this.requireTable().get(entity.id) as WorkspaceRecord
      for (const sessionId of record.sessionIds) {
        if (this.headers.has(sessionId)) continue
        const reason = this.invalidSessionPaths.get(sessionId) ?? 'session header is not currently indexed'
        this.ctx.logger.warn(
          `workspace '${entity.id}' retains session '${sessionId}' from durable account; header not listed now: ${reason}`,
        )
      }
    }
  }

  private async readSessionHeader(id: SessionId): Promise<SessionHeader> {
    const live = this.ctx.get('sessions')?.get(id)
    if (live !== undefined) {
      this.headers.set(id, live.header)
      return live.header
    }
    const cached = this.headers.get(id)
    if (cached !== undefined) return cached

    const headers = await this.listStoredHeaders()
    await this.indexHeaders(headers)
    const header = this.headers.get(id)
    if (header === undefined) {
      throw new Error(`cannot validate session '${id}': session persistence holds no such session`)
    }
    return header
  }

  private requireTable(): KvTable<WorkspaceId, WorkspaceRecord> {
    if (this.table === undefined) throw new Error('workspace registry is not started yet')
    return this.table
  }

  private requireState(): WorkspaceDomainState {
    if (this.state === undefined) throw new Error('workspace registry is not started yet')
    return this.state
  }

  private async setState(state: WorkspaceDomainState): Promise<void> {
    await (this.global as DomainGlobal<WorkspaceDomainState>).set(state)
    this.state = state
  }

  private enqueueOperation<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.operationTail.then(async () => {
      // A committed delete may leave only its marker cleanup pending. Retry
      // recovery before another create/delete can overwrite that pending operation record.
      await this.recoverPendingMutation()
      return await operation()
    })
    this.operationTail = result.then(() => {}, () => {})
    return result
  }
}

const sameSessionIds = (left: readonly SessionId[], right: readonly SessionId[]): boolean =>
  left.length === right.length && left.every((id, index) => id === right[index])

export default WorkspaceRegistry
