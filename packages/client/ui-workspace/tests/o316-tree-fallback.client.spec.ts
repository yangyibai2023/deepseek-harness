import { afterEach, describe, expect, it } from 'vitest'
import type { SessionListState, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceId, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session/client'
import { deriveGroups, owningGroupKey, UNGROUPED_KEY } from '../src/client/tree.ts'
import type { ArchivedFilter, SessionRowState } from '../src/client/tree.ts'

const sid = (id: string) => id as SessionId
const wid = (id: string) => id as WorkspaceId

const summary = (id: string, updatedAt: number, cwd?: string): SessionSummary => ({
  id: sid(id), title: id, displayTitle: id, running: false, blank: false,
  updatedAt, ...(cwd === undefined ? {} : { cwd }), retainedBy: {},
})

const list = (...items: SessionSummary[]): SessionListState => ({
  ids: items.map(item => item.id),
  byId: Object.fromEntries(items.map(item => [item.id, item])),
  phase: 'ready', projectionsBySession: {},
})

const workspace = (id: string, sessionIds: string[], title = id, path = '/projects/' + id): WorkspaceView => ({
  workspaceId: wid(id), path, title,
  sessionIds: sessionIds.map(sid), createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
})

const rows = (archivedFilter: ArchivedFilter = 'default'): SessionRowState => ({
  pinnedSessionIds: [], archivedSessionIds: [], archivedFilter,
})
const statuses: SessionStatusSnapshot = new Map()

afterEach(() => {
  delete (globalThis as { __hlTeamWorkspaceId?: unknown }).__hlTeamWorkspaceId
  try { globalThis.localStorage?.removeItem('ds-bot:surface') } catch { /* node without localStorage */ }
})

function expectNoUngrouped(groups: ReturnType<typeof deriveGroups>): void {
  for (const group of groups) {
    expect(group.key).not.toBe(UNGROUPED_KEY)
    expect(group.workspaceId).toBeDefined()
    expect(group.label).not.toBe('')
    expect(group.label).not.toBe('未分组')
  }
}

describe('O316 groupByWorkspace / deriveGroups never render an Ungrouped bucket', () => {
  it('merges unowned sessions into 「我的工作区」 (preferred over earlier non-team and team) while preserving explicit accounts', () => {
    try { globalThis.localStorage?.removeItem('ds-bot:surface') } catch { /* ignore */ }
    const team = workspace('team-ws', ['team-owned'], '团队', '/Users/u/.heightlab/home/bot/workspace')
    const firstOther = workspace('other-ws', ['owned-a'], '项目甲', '/Users/u/projects/a')
    const mine = workspace('mine-ws', ['owned-m'], '我的工作区', '/Users/u/HeightLab')
    const wsList = [team, firstOther, mine]
    const sessions = list(
      summary('team-owned', 40, '/Users/u/.heightlab/home/bot/workspace'),
      summary('owned-a', 30, '/Users/u/projects/a'),
      summary('owned-m', 25, '/Users/u/HeightLab'),
      summary('loose-home', 20, '/Users/u'),
      summary('loose-other-cwd', 10, '/Users/u/random-dir'),
    )
    const groups = deriveGroups(sessions, wsList, rows(), statuses, { expandedGroups: ['other-ws', 'mine-ws'] })
    expectNoUngrouped(groups)
    expect(groups.map(group => group.key)).toEqual(['other-ws', 'mine-ws'])
    // Explicit single-owner membership and order untouched.
    expect(groups[0]!.sessions.map(s => s.id)).toEqual([sid('owned-a')])
    // Unowned sessions fall into 「我的工作区」 (preferred over 项目甲 despite order); team-owned session stays hidden in personal mode.
    const mineIds = groups[1]!.sessions.map(s => s.id)
    expect(mineIds).toContain(sid('owned-m'))
    expect(mineIds).toContain(sid('loose-home'))
    expect(mineIds).toContain(sid('loose-other-cwd'))
    expect(mineIds).not.toContain(sid('team-owned'))
    expect(groups[0]!.sessions.map(s => s.id)).not.toContain(sid('team-owned'))
  })

  it('falls back to the first non-team workspace in caller order when 「我的工作区」 is absent, respecting team id/title/path guards', () => {
    try { globalThis.localStorage?.removeItem('ds-bot:surface') } catch { /* ignore */ }
    ;(globalThis as { __hlTeamWorkspaceId?: unknown }).__hlTeamWorkspaceId = 'authoritative-team'
    const wsList = [
      workspace('authoritative-team', [], '看似普通团队名', '/tmp/plain-team'),
      workspace('bot-path', [], 'Bot区', '/Users/u/.heightlab/home/bot/workspace'),
      workspace('team-title', [], '团队', '/tmp/team-title'),
      workspace('personal-1', [], '个人一', '/tmp/p1'),
      workspace('personal-2', [], '个人二', '/tmp/p2'),
    ]
    const groups = deriveGroups(list(summary('loose', 1, '/tmp/anywhere')), wsList, rows(), statuses, { expandedGroups: ['personal-1'] })
    expectNoUngrouped(groups)
    const p1 = groups.find(group => group.key === 'personal-1')!
    expect(p1.sessions.map(s => s.id)).toEqual([sid('loose')])
    expect(groups.find(group => group.key === 'personal-2')!.sessions).toEqual([])
  })

  it('returns no ghost Ungrouped bucket when workspace list is empty or contains only team workspaces', () => {
    try { globalThis.localStorage?.removeItem('ds-bot:surface') } catch { /* ignore */ }
    const sessions = list(summary('loose-1', 2), summary('loose-2', 1))
    expect(deriveGroups(sessions, [], rows(), statuses, { expandedGroups: [UNGROUPED_KEY], ungroupedOrder: ['loose-2'] })).toEqual([])
    const teamOnly = [workspace('team-ws', [], '团队', '/Users/u/.heightlab/home/bot/workspace')]
    expect(deriveGroups(sessions, teamOnly, rows(), statuses, { expandedGroups: [UNGROUPED_KEY] })).toEqual([])
  })

  it('keeps containsCurrent and owningGroupKey aligned with the fallback Workspace, and merges archived strays under archived-only filter', () => {
    try { globalThis.localStorage?.removeItem('ds-bot:surface') } catch { /* ignore */ }
    const wsList = [workspace('other', [], '项目甲'), workspace('mine', [], '我的工作区')]
    const loose = summary('loose-current', 5)
    const withCurrent: SessionListState = {
      ...list(loose),
      byId: { [loose.id]: { ...loose, retainedBy: { mainView: 1 } } },
    }
    expect(owningGroupKey(wsList, loose.id)).toBe('mine')
    const groups = deriveGroups(withCurrent, wsList, rows(), statuses, { expandedGroups: ['mine'] })
    expectNoUngrouped(groups)
    expect(groups.find(group => group.key === 'mine')!.containsCurrent).toBe(true)

    // Archived stray under 'only' filter lands inside the default Workspace group, never an UNGROUPED group.
    const archivedRows: SessionRowState = { pinnedSessionIds: [], archivedSessionIds: [sid('arch-stray')], archivedFilter: 'only' }
    const onlyGroups = deriveGroups(
      list(summary('arch-stray', 3), summary('active-owned', 4)),
      [workspace('mine', ['active-owned'], '我的工作区')],
      archivedRows, statuses, { expandedGroups: ['mine'] },
    )
    expectNoUngrouped(onlyGroups)
    expect(onlyGroups.map(group => group.key)).toEqual(['mine'])
    expect(onlyGroups[0]!.sessions.map(s => s.id)).toEqual([sid('arch-stray')])
  })
})
