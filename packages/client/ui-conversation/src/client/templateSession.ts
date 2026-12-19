/**
 * ⭐O548（1219 用户令「模板聊天记录技术封装」）：
 * **模板会话归属（按会话、唯一展示层判定源）**。
 *
 * ## 判定（四路合流，任一命中即模板会话）
 *   ① `workflow.template` 非空（agent 经 workflow_stage 上报，最权威）
 *   ② `draft.hlTemplateChat`（宿主在模板任务派发 `/hl/wizard-task` 时写入的持久标记）
 *   ③ `draft` 里任一 `hl*Wizard` 向导快照（复刻/口播/海报等各向导快照）
 *   ④ 浏览器事件 `hl:template-session-mark`（通用模板工作台派发时即时广播）
 *
 * ⛔ 普通对话（三者皆无）= 不封装，聊天区仍可正常查看思考与工具细节。
 * ⛔ 只做 UI 展示层判定；不改会话事件、不删数据、不影响模型上下文。
 * ⛔ 未命中一律默认 false（宁可不封装，也不误伤普通聊天）。
 */
import { useEffect, useSyncExternalStore } from 'react'
import { createSnapshotStore, type ObservableSnapshot, type SnapshotStore } from '@deepseek-ai/dsh-client-store'

/** One Session's technical-encapsulation state. */
export interface TemplateSessionState {
  /** Whether chat/process/todo presentation is locked to status-only for this Session. */
  readonly encapsulated: boolean
  /** Template display name when known (used by the todo wrapper fallback). */
  readonly template: string | null
}

const EMPTY: TemplateSessionState = { encapsulated: false, template: null }

/** Soft kill-switch for emergency rollback: `localStorage['hl-template-chat-pack'] = '0'`. */
export function templateChatPackEnabled(): boolean {
  try {
    return localStorage.getItem('hl-template-chat-pack') !== '0'
  } catch {
    return true
  }
}

const WIZARD_KEY_RE = /^hl[A-Za-z0-9_]*Wizard$/

/**
 * Derive template-Session state from one `/hl/console-state` payload.
 * Pure and deterministic so the rule is unit-testable without network.
 * @param state - `{ workflow, draft }` returned by the Host console-state endpoint.
 * @returns whether this Session belongs to a template, plus its display label when known.
 */
export function deriveTemplateSessionState(
  state: { workflow?: unknown; draft?: Record<string, unknown> | null } | null | undefined,
): TemplateSessionState {
  if (state === null || state === undefined) return EMPTY
  const workflow = state.workflow
  let wfTemplate: string | null = null
  if (workflow !== null && typeof workflow === 'object') {
    const raw = (workflow as { template?: unknown }).template
    if (typeof raw === 'string' && raw.trim() !== '') wfTemplate = raw.trim()
  }
  const draft = state.draft !== null && typeof state.draft === 'object' && !Array.isArray(state.draft)
    ? state.draft
    : null
  let markTemplate: string | null = null
  if (draft !== null) {
    const mark = draft.hlTemplateChat
    if (mark !== null && typeof mark === 'object' && !Array.isArray(mark)) {
      const raw = (mark as { template?: unknown }).template
      if (typeof raw === 'string' && raw.trim() !== '') markTemplate = raw.trim()
      else markTemplate = '模板'
    }
  }
  if (wfTemplate !== null) return { encapsulated: true, template: wfTemplate }
  if (markTemplate !== null) return { encapsulated: true, template: markTemplate }
  if (draft !== null) {
    for (const key of Object.keys(draft)) {
      if (!WIZARD_KEY_RE.test(key)) continue
      const value = draft[key]
      if (value !== undefined && value !== null) return { encapsulated: true, template: null }
    }
  }
  return EMPTY
}

const stores = new Map<string, SnapshotStore<TemplateSessionState>>()
const probed = new Set<string>()
const inFlight = new Set<string>()

/** Stable per-Session store; absent session id returns a non-encapsulated shared store. */
export function templateSessionObservable(sessionId: string | null | undefined): ObservableSnapshot<TemplateSessionState> {
  if (typeof sessionId !== 'string' || sessionId === '') return ABSENT
  let store = stores.get(sessionId)
  if (store === undefined) {
    store = createSnapshotStore<TemplateSessionState>(EMPTY)
    stores.set(sessionId, store)
  }
  return store
}

const ABSENT_STORE: SnapshotStore<TemplateSessionState> = createSnapshotStore<TemplateSessionState>(EMPTY)
const ABSENT: ObservableSnapshot<TemplateSessionState> = ABSENT_STORE

/** Publish one template mark immediately (event path; persisted by the Host draft merge). */
export function markTemplateSession(sessionId: string | null | undefined, template: string | null): void {
  if (typeof sessionId !== 'string' || sessionId === '') return
  const store = templateSessionObservable(sessionId) as SnapshotStore<TemplateSessionState>
  const current = store.getSnapshot()
  if (current.encapsulated && (template === null || current.template === template)) return
  store.set({ encapsulated: true, template: template ?? current.template })
}

/**
 * Read `/hl/console-state` once per Session and publish the derived state.
 * Never throws; absent Host/network leaves the current state untouched.
 * @param sessionId - Session to refresh.
 */
export async function refreshTemplateSession(sessionId: string | null | undefined): Promise<void> {
  if (typeof sessionId !== 'string' || sessionId === '') return
  if (typeof fetch !== 'function') return
  if (inFlight.has(sessionId)) return
  inFlight.add(sessionId)
  probed.add(sessionId)
  try {
    const res = await fetch(`/hl/console-state?session=${encodeURIComponent(sessionId)}`)
    if (!res.ok) return
    const state = await res.json() as { workflow?: unknown; draft?: Record<string, unknown> | null }
    const next = deriveTemplateSessionState(state)
    const store = templateSessionObservable(sessionId) as SnapshotStore<TemplateSessionState>
    const current = store.getSnapshot()
    /* Once encapsulated always encapsulated (historical template conversations keep the lock). */
    const merged: TemplateSessionState = next.encapsulated
      ? { encapsulated: true, template: next.template ?? current.template }
      : current
    if (merged.encapsulated !== current.encapsulated || merged.template !== current.template) store.set(merged)
  } catch { /* Host not reachable: keep current state */ } finally {
    inFlight.delete(sessionId)
  }
}

/** Whether this Session has already been probed at least once. */
export function templateSessionFetched(sessionId: string): boolean {
  return probed.has(sessionId)
}

/**
 * React hook for in-package consumers (TodoPanel): subscribes to the Session's
 * encapsulation state and triggers one lazy probe when the Session changes.
 * @param sessionId - current Session identity.
 * @returns the live template-Session state (soft kill-switch applied at read).
 */
export function useTemplateSession(sessionId: string | null | undefined): TemplateSessionState {
  const id = typeof sessionId === 'string' ? sessionId : ''
  const store = templateSessionObservable(id)
  const state = useSyncExternalStore(
    listener => store.subscribe(listener),
    () => store.getSnapshot(),
    () => EMPTY,
  )
  useEffect(() => {
    if (id !== '' && !probed.has(id)) void refreshTemplateSession(id)
  }, [id])
  if (!state.encapsulated || !templateChatPackEnabled()) return EMPTY
  return state
}

/**
 * Persist the template-session mark through the existing draft merge endpoint
 * (`/hl/console-draft`) and publish it immediately in memory.
 * @param sessionId - template Session identity.
 * @param template - optional template display name (e.g. `视频复刻`).
 */
export function markTemplateSessionAndPersist(
  sessionId: string | null | undefined,
  template: string | null = null,
): void {
  if (typeof sessionId !== 'string' || sessionId === '') return
  markTemplateSession(sessionId, template)
  if (typeof fetch !== 'function') return
  void fetch('/hl/console-draft', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      session: sessionId,
      draft: { hlTemplateChat: { v: 1, ...(template !== null ? { template } : {}), at: Date.now() } },
    }),
  }).catch(() => { /* Host not reachable: the in-memory mark still protects this visit */ })
}

/** Install the browser event listener shared by the workspace surfaces (once per client). */
export function installTemplateSessionEvents(): () => void {
  if (typeof window === 'undefined') return () => {}
  const onMark = (event: Event): void => {
    const detail = (event as CustomEvent<{ sessionId?: unknown; template?: unknown }>).detail
    const sid = typeof detail.sessionId === 'string' ? detail.sessionId : ''
    const template = typeof detail.template === 'string' ? detail.template : null
    markTemplateSession(sid, template)
  }
  const onDispatch = (): void => {
    /* Template task dispatch: refresh every known Session lazily; only probe Sessions
     * that are not yet known to be templates (cache prevents repeated traffic). */
    for (const sid of stores.keys()) {
      const current = stores.get(sid)?.getSnapshot()
      if (current?.encapsulated === true) continue
      void refreshTemplateSession(sid)
    }
  }
  window.addEventListener('hl:template-session-mark', onMark)
  window.addEventListener('hl:send-template', onDispatch)
  return () => {
    window.removeEventListener('hl:template-session-mark', onMark)
    window.removeEventListener('hl:send-template', onDispatch)
  }
}

/** Test-only reset of the module-level Session cache. */
export function resetTemplateSessionCacheForTests(): void {
  stores.clear()
  probed.clear()
  inFlight.clear()
  ABSENT_STORE.set(EMPTY)
}
