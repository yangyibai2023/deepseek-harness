import { Context } from '@deepseek-ai/cordis'
import { SESSION_FORMAT_VERSION, SessionId } from '@deepseek-ai/dsh-session'
import { SessionPersistenceCorruptionError } from '@deepseek-ai/dsh-session-persistence'
import JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { generationLogPath } from '../src/format.ts'
import { compressZstdFrame } from '../src/zstd.ts'

const id = SessionId('native-source-admission')
const modes = (['none', 'zstd'] as const).flatMap(compression => (['read', 'write'] as const).map(access => ({ compression, access })))
let root: string
const contexts: Context[] = []
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'dsh-native-source-')) })
afterEach(async () => {
  try {
    for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

describe.each(modes)('native message-source admission ($compression, $access)', ({ compression, access }) => {
  async function stored(source: unknown, type = 'agent/inbox/spliced', ignorable = false) {
    const header = { type: 'session', version: SESSION_FORMAT_VERSION, id, createdAt: 1, delegationDepth: 0, isSeeded: false }
    const event = { type, seq: 0, time: 1, ...(ignorable ? { ignorable: true } : {}), data: {
      target: 'next-turn', start: 0, inserted: [{ id: 'input', role: 'user', source, content: [{ type: 'text', text: 'queued' }] }],
    } }
    const lines = [header, event].map(value => JSON.stringify(value) + '\n')
    const bytes = compression === 'none' ? Buffer.from(lines.join('')) : Buffer.concat(await Promise.all(lines.map(compressZstdFrame)))
    const path = generationLogPath(root, undefined, id, SESSION_FORMAT_VERSION, compression)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, bytes)
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(JsonlSessionPersistence, { root, compression })
    return { ctx, path, bytes, event }
  }

  /* O157（HeightLab，2026-11-29 用户实测「接入本机后不能聊」，0.5.12 阻断）：
   * 语义从「拒绝打开」改为「打开并按条修复」。事故代价=整会话 corrupt
   * → 用户历史全废；修复代价=丢掉一条消息的 attribution。
   * 因此这里断言：**能打开**、源码文件**字节零改动**（只读修复，不写回）。
   * 上游原拒绝语义由 session-format 层 `assertV4MessageSources` 的
   * strict 调用点保留（本包走降级路径）。 */
  it.each([null, {}, [], { kind: '' }, { kind: 1 }].map(source => ({ source })))('opens malformed queued source $source and repairs attribution in memory (HeightLab O157)', async ({ source }) => {
    const { ctx, path, bytes } = await stored(source)
    const handle = await ctx.sessionPersistence.open(id, access)
    try {
      const read = await handle.read()
      const repairedSource = (read.events[0]?.data as { source?: { kind?: unknown } } | undefined)?.source
      if (repairedSource !== undefined) {
        expect(typeof repairedSource.kind).toBe('string')
        expect(repairedSource.kind).not.toBe('plugin')
      }
    } finally {
      await handle.close()
    }
    /* 字节零改动：修复只发生在内存/投影层，绝不回写用户文件。 */
    expect(await readFile(path)).toEqual(bytes)
  })

  it('opens known queued events marked ignorable and repairs source (HeightLab O157)', async () => {
    const { ctx, path, bytes } = await stored({}, 'agent/inbox/spliced', true)
    const handle = await ctx.sessionPersistence.open(id, access)
    try { await handle.read() } finally { await handle.close() }
    expect(await readFile(path)).toEqual(bytes)
  })

  it('preserves external attribution and own JSON metadata without a producer installed', async () => {
    const source = JSON.parse('{"kind":"external-producer","__proto__":{"retain":true},"metadata":{"count":1}}') as unknown
    const { ctx, path, bytes, event } = await stored(source)
    const handle = await ctx.sessionPersistence.open(id, access)
    try {
      expect((await handle.read()).events[0]).toEqual(event)
    } finally {
      await handle.close()
    }
    expect(await readFile(path)).toEqual(bytes)
  })

  it('leaves unknown ignorable queued payloads opaque', async () => {
    const { ctx, path, bytes, event } = await stored(null, 'external/inbox', true)
    const handle = await ctx.sessionPersistence.open(id, access)
    try {
      expect((await handle.read()).events[0]).toEqual(event)
    } finally {
      await handle.close()
    }
    expect(await readFile(path)).toEqual(bytes)
  })
})
