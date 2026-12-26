import { mkdtempSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Storage, { StorageError } from '@deepseek-ai/dsh-storage'
import type { KvFacet, KvUnit, KvUnitDescriptor, StorageBackend } from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { SESSION_FORMAT_VERSION, SessionId } from '@deepseek-ai/dsh-session'
import type { SessionHeader } from '@deepseek-ai/dsh-session'
import { SessionPersistenceRevision } from '@deepseek-ai/dsh-session-persistence'
import type { SessionPersistenceSnapshot } from '@deepseek-ai/dsh-session-persistence'
import WorkspaceRegistry, { WorkspaceId } from '../src/index.ts'
import type { WorkspaceRecord } from '../src/spec.ts'
import type { WorkspaceDomainState } from '../src/spec.ts'

interface StoredUnit {
  global: WorkspaceDomainState
  tables: { workspaces: Record<string, WorkspaceRecord> }
}

interface DiskDoc {
  unit: { name: string; version: number }
  global: unknown
  tables: Record<string, Record<string, unknown>>
}

/**
 * Self-contained file-backed test Kv backend: every write primitive atomically
 * publishes to a real workspace.json (temp file + rename) BEFORE resolving, so
 * registry heal durability and cross-instance reload are exercised on real disk
 * files inside fs.mkdtempSync temp dirs — never touching real ~/.heightlab*.
 */
class FileStorageBackend implements StorageBackend {
  readonly kv: KvFacet
  private readonly openNames = new Set<string>()
  private closed = false

  constructor(private readonly dir: string) {
    this.kv = {
      open: async (descriptor: KvUnitDescriptor): Promise<KvUnit> => {
        if (this.closed) throw new StorageError('closed', 'file test backend is closed')
        if (this.openNames.has(descriptor.name)) throw new Error('double open: ' + descriptor.name)
        this.openNames.add(descriptor.name)
        const file = join(this.dir, descriptor.name + '.json')
        mkdirSync(this.dir, { recursive: true })

        const readDoc = (): DiskDoc => {
          if (!existsSync(file)) {
            return { unit: { name: descriptor.name, version: descriptor.version }, global: null, tables: {} }
          }
          return JSON.parse(readFileSync(file, 'utf8')) as DiskDoc
        }
        let doc = readDoc()
        const persist = (): void => {
          const tmp = file + '.tmp-' + String(process.pid) + '-' + String(Date.now())
          writeFileSync(tmp, JSON.stringify(doc, null, 2), 'utf8')
          renameSync(tmp, file)
        }
        const ensureTables = (): void => {
          for (const table of descriptor.tables) {
            if (doc.tables[table] === undefined) doc.tables[table] = {}
          }
        }
        ensureTables()
        let closed = false
        const assertOpen = (): void => { if (closed) throw new StorageError('closed', 'unit closed') }
        return {
          async loadAll() {
            assertOpen()
            doc = readDoc()
            ensureTables()
            return { tables: doc.tables, global: doc.global }
          },
          async putRecord(table: string, key: string, value: unknown) {
            assertOpen()
            const next: DiskDoc = { ...doc, tables: { ...doc.tables, [table]: { ...doc.tables[table], [key]: value } } }
            doc = next
            persist()
          },
          async deleteRecord(table: string, key: string) {
            assertOpen()
            const tableCopy = { ...doc.tables[table] }
            delete tableCopy[key]
            doc = { ...doc, tables: { ...doc.tables, [table]: tableCopy } }
            persist()
          },
          async setGlobal(value: unknown) {
            assertOpen()
            doc = { ...doc, global: value }
            persist()
          },
          async close() {
            if (closed) return
            closed = true
          },
        }
      },
    }
  }

  async close(): Promise<void> {
    this.closed = true
    this.openNames.clear()
  }
}

const header = (id: string, cwd?: string, createdAt = 100): SessionHeader => ({
  version: SESSION_FORMAT_VERSION,
  id: SessionId(id),
  createdAt,
  isSeeded: false,
  ...(cwd === undefined ? {} : { cwd }),
})

const wsRecord = (path: string, title: string, sessionIds: string[], updatedAt = '2026-12-01T00:00:00.000Z'): WorkspaceRecord => ({
  path,
  title,
  sessionIds: sessionIds.map(SessionId),
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt,
})

const roots: string[] = []

function makeRoot(label: string): string {
  const raw = mkdtempSync(join(tmpdir(), 'o316-' + label + '-'))
  const canonical = realpathSync(raw)
  roots.push(canonical)
  return canonical
}

function makeDir(root: string, rel: string): string {
  const dir = join(root, rel)
  mkdirSync(dir, { recursive: true })
  return realpathSync(dir)
}

function seedFile(root: string, state: WorkspaceDomainState, records: Record<string, WorkspaceRecord>): string {
  const dir = join(root, 'storages')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'workspace.json')
  writeFileSync(file, JSON.stringify({
    unit: { name: 'workspace', version: 2 },
    global: state,
    tables: { workspaces: records },
  }, null, 2), 'utf8')
  return file
}

function readDisk(file: string): StoredUnit {
  return JSON.parse(readFileSync(file, 'utf8')) as StoredUnit
}

async function bootRealRegistry(root: string, sessions: readonly SessionHeader[]) {
  const storagesDir = join(root, 'storages')
  mkdirSync(storagesDir, { recursive: true })
  const ctx = new Context()
  await ctx.plugin(Storage)
  const backend = new FileStorageBackend(storagesDir)
  ctx.storage.backend.register('json', backend)
  const facility = new DomainFacility(ctx, { backend: 'json', routes: {} })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  const list = vi.fn(async (): Promise<SessionPersistenceSnapshot[]> =>
    sessions.map(item => ({ header: item, revision: SessionPersistenceRevision('rev-' + item.id) })))
  ctx.provide('sessionPersistence', { list, open: vi.fn(), stat: vi.fn() } as never)
  const tableChanges: string[] = []
  ctx.on('domain/changed', (change) => {
    if (change.domain === 'workspace' && change.table === 'workspaces') tableChanges.push(change.key)
  })
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const fiber = await ctx.plugin(WorkspaceRegistry)
  return {
    registry: ctx.workspaceRegistry,
    tableChanges,
    warn,
    list,
    close: async () => {
      warn.mockRestore()
      await fiber.dispose()
      await backend.close()
    },
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('O316 registry heal durability and ownership protection', () => {
  it('persists longest-child and default 「我的工作区」 fallback to real workspace.json, survives reload/mutate, is idempotent, and never strips single owners', async () => {
    const root = makeRoot('main')
    const mine = makeDir(root, 'mine')
    const mineChild = makeDir(root, 'mine/sub-a')
    const subWs = makeDir(root, 'mine/sub-project')
    const subWsDeep = makeDir(root, 'mine/sub-project/work')
    const other = makeDir(root, 'other')
    const teamDir = makeDir(root, 'team-room')
    const botDir = makeDir(root, 'bot/workspace')
    const unrelatedDir = makeDir(root, 'unrelated-cwd')
    const missingCwdDir = join(root, 'cwd-deleted-long-ago') // deliberately never created on disk

    const mineId = WorkspaceId('ws-mine')
    const subId = WorkspaceId('ws-sub')
    const otherId = WorkspaceId('ws-other')
    const teamId = WorkspaceId('ws-team')
    const botId = WorkspaceId('ws-bot')
    // Order puts team first and 'other' before 'mine': title 「我的工作区」 must still win default fallback,
    // and team workspaces must never be selected as default.
    const state: WorkspaceDomainState = {
      initialized: true,
      workspaceIds: [teamId, botId, otherId, subId, mineId],
      archivedSessionIds: [],
      pinnedSessionIds: [],
    }
    const file = seedFile(root, state, {
      [teamId]: wsRecord(teamDir, '团队', ['s-team-owned']),
      [botId]: wsRecord(botDir, 'Bot 工作区', ['s-bot-owned']),
      [otherId]: wsRecord(other, '项目甲', ['s-single-other', 's-single-drift']),
      [subId]: wsRecord(subWs, '子项目', []),
      [mineId]: wsRecord(mine, '我的工作区', []),
    })

    const sessions = [
      header('s-team-owned', teamDir),
      header('s-bot-owned', botDir),
      header('s-single-other', other),
      header('s-single-drift', mine), // explicitly owned ONLY by 'other', though cwd is inside 'mine'
      header('s-in-sub-deep', subWsDeep), // inside both mine and subWs -> longest path must pick subWs
      header('s-in-mine-child', mineChild), // inside mine only
      header('s-unrelated', unrelatedDir), // no workspace cwd match -> fallback mine
      header('s-gone-cwd', missingCwdDir), // cwd dir missing -> absent from sessionPaths, present in headers
      header('s-no-cwd', undefined), // no cwd header at all
    ]

    const first = await bootRealRegistry(root, sessions)
    const firstDisk = readDisk(file)
    expect(firstDisk.tables.workspaces[mineId]!.sessionIds).toEqual(expect.arrayContaining([
      's-in-mine-child', 's-unrelated', 's-gone-cwd', 's-no-cwd',
    ]))
    expect(firstDisk.tables.workspaces[mineId]!.sessionIds).toHaveLength(4)
    expect(firstDisk.tables.workspaces[subId]!.sessionIds).toEqual(['s-in-sub-deep'])
    expect(firstDisk.tables.workspaces[otherId]!.sessionIds).toEqual(['s-single-other', 's-single-drift'])
    expect(firstDisk.tables.workspaces[teamId]!.sessionIds).toEqual(['s-team-owned'])
    expect(firstDisk.tables.workspaces[botId]!.sessionIds).toEqual(['s-bot-owned'])

    // Runtime projection must agree with disk (no entity-level cwd filtering hiding persisted entries).
    expect(first.registry.get(mineId)!.sessionIds).toEqual(firstDisk.tables.workspaces[mineId]!.sessionIds)
    expect(first.registry.get(subId)!.sessionIds).toEqual(['s-in-sub-deep'])
    expect(first.registry.get(otherId)!.sessionIds).toEqual(['s-single-other', 's-single-drift'])
    expect(first.tableChanges.length).toBeGreaterThan(0)

    // Unrelated mutations (setTitle on both workspaces + insertSessionBefore) must NOT prune fallback/child ids.
    await first.registry.get(mineId)!.setTitle('我的工作区')
    await first.registry.get(otherId)!.setTitle('项目甲-改名')
    await first.registry.get(mineId)!.insertSessionBefore(SessionId('s-no-cwd'), SessionId('s-unrelated'))
    const afterMutateDisk = readDisk(file)
    expect(new Set(afterMutateDisk.tables.workspaces[mineId]!.sessionIds)).toEqual(
      new Set(firstDisk.tables.workspaces[mineId]!.sessionIds),
    )
    expect(afterMutateDisk.tables.workspaces[otherId]!.sessionIds).toEqual(['s-single-other', 's-single-drift'])
    expect(afterMutateDisk.global.workspaceIds).toEqual(state.workspaceIds)
    await first.close()

    // Fresh process/instance reload over the same real workspace.json: persisted memberships survive, second heal writes nothing and logs nothing.
    const second = await bootRealRegistry(root, sessions)
    const secondDisk = readDisk(file)
    expect(secondDisk.tables.workspaces[mineId]!.sessionIds).toEqual(afterMutateDisk.tables.workspaces[mineId]!.sessionIds)
    expect(second.registry.get(mineId)!.sessionIds).toEqual(afterMutateDisk.tables.workspaces[mineId]!.sessionIds)
    expect(second.registry.get(subId)!.sessionIds).toEqual(['s-in-sub-deep'])
    expect(second.registry.get(otherId)!.sessionIds).toEqual(['s-single-other', 's-single-drift'])
    expect(second.tableChanges).toEqual([])
    expect(second.warn.mock.calls.filter(call => String(call[0]).includes('[workspace-heal] attached'))).toEqual([])
    await second.close()
  })

  it('falls back to the first non-team workspace in registry order when no title 「我的工作区」 exists, never into team', async () => {
    const root = makeRoot('order')
    const teamDir = makeDir(root, 'team-room')
    const botDir = makeDir(root, 'bot/workspace')
    const firstPersonal = makeDir(root, 'first-personal')
    const secondPersonal = makeDir(root, 'second-personal')
    const looseDir = makeDir(root, 'loose-cwd')

    const state: WorkspaceDomainState = {
      initialized: true,
      workspaceIds: [WorkspaceId('t1'), WorkspaceId('t2'), WorkspaceId('p1'), WorkspaceId('p2')],
      archivedSessionIds: [],
      pinnedSessionIds: [],
    }
    const file = seedFile(root, state, {
      t1: wsRecord(teamDir, '团队', []),
      t2: wsRecord(botDir, '自定义Bot标题', []),
      p1: wsRecord(firstPersonal, '第一项目', []),
      p2: wsRecord(secondPersonal, '第二项目', []),
    })
    const sessions = [header('s-loose', looseDir), header('s-nocwd', undefined)]
    const h = await bootRealRegistry(root, sessions)
    const disk = readDisk(file)
    expect(disk.tables.workspaces.p1!.sessionIds).toEqual(['s-loose', 's-nocwd'])
    expect(disk.tables.workspaces.p2!.sessionIds).toEqual([])
    expect(disk.tables.workspaces.t1!.sessionIds).toEqual([])
    expect(disk.tables.workspaces.t2!.sessionIds).toEqual([])
    expect(h.registry.get(WorkspaceId('p1'))!.sessionIds).toEqual(['s-loose', 's-nocwd'])
    await h.close()
  })

  it('never fabricates ghost workspaces when inventory is empty or all-team', async () => {
    const root = makeRoot('empty')
    const looseDir = makeDir(root, 'loose')
    const state: WorkspaceDomainState = { initialized: true, workspaceIds: [], archivedSessionIds: [], pinnedSessionIds: [] }
    const file = seedFile(root, state, {})
    const emptyBoot = await bootRealRegistry(root, [header('s1', looseDir), header('s2', undefined)])
    expect(emptyBoot.registry.list()).toEqual([])
    const disk = readDisk(file)
    expect(disk.global.workspaceIds).toEqual([])
    expect(Object.keys(disk.tables.workspaces)).toEqual([])
    await emptyBoot.close()

    const root2 = makeRoot('allteam')
    const teamDir = makeDir(root2, 'bot/workspace')
    const teamState: WorkspaceDomainState = {
      initialized: true,
      workspaceIds: [WorkspaceId('team-only')],
      archivedSessionIds: [],
      pinnedSessionIds: [],
    }
    const file2 = seedFile(root2, teamState, {
      'team-only': wsRecord(teamDir, '团队', []),
    })
    const teamBoot = await bootRealRegistry(root2, [header('s-personal', looseDir)])
    expect(readDisk(file2).tables.workspaces['team-only']!.sessionIds).toEqual([])
    await teamBoot.close()
  })

  it('duplicate ownership heal protects single owners and prefers deepest child workspace over freshness', async () => {
    const root = makeRoot('dup')
    const parent = makeDir(root, 'parent')
    const child = makeDir(root, 'parent/child')
    const deep = makeDir(root, 'parent/child/deep')
    const olderChild = '2026-11-01T00:00:00.000Z'
    const newerParent = '2026-12-20T00:00:00.000Z'
    const state: WorkspaceDomainState = {
      initialized: true,
      workspaceIds: [WorkspaceId('parent-ws'), WorkspaceId('child-ws')],
      archivedSessionIds: [],
      pinnedSessionIds: [],
    }
    const file = seedFile(root, state, {
      'parent-ws': wsRecord(parent, '父项目', ['s-dup-child', 's-only-parent', 's-intra', 's-intra'], newerParent),
      'child-ws': wsRecord(child, '子项目', ['s-dup-child'], olderChild),
    })
    const sessions = [
      header('s-dup-child', deep),
      header('s-only-parent', child), // single owner in parent though cwd is in child -> must not be detached
      header('s-intra', parent),
    ]
    const h = await bootRealRegistry(root, sessions)
    const disk = readDisk(file)
    expect(disk.tables.workspaces['child-ws']!.sessionIds).toEqual(['s-dup-child'])
    expect(disk.tables.workspaces['parent-ws']!.sessionIds).toEqual(['s-only-parent', 's-intra'])
    expect(h.registry.list()).toHaveLength(2)
    await h.close()
  })
})
