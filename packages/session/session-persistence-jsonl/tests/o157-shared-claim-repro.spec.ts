import { Context } from '@deepseek-ai/cordis'
import { MessageId } from '@deepseek-ai/dsh-llm'
import { SESSION_FORMAT_VERSION, SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { generationLogPath } from '../src/format.ts'
import { compressZstdFrame } from '../src/zstd.ts'

/* ═══════════════════════════════════════════════════════════════════════════
 * O157（HeightLab，2026-11-29）**真实用户数据复现**
 *
 * 用户实测：所有者共享对话（带聊天记录）→ 对方「接入本机」→ 侧栏出现会话
 * → 点开报 `stored session is corrupt: format v4 message requires a
 * producer-owned source kind`，或看到历史但发消息炸
 * `Cannot read properties of undefined (reading 'replayState')`。
 *
 * 数据成因：`/hl/collab/claim-fill` 老实现写入 user 消息带 source、
 * **assistant 消息不带 source**（桥扩展 4 处已修，见 heightlab-host-api.ts）。
 * 但已发出去的旧数据（用户机器上那份 .v4.jsonl.zstd）不会自愈，
 * 因此加载层必须能按条修复，而不是把整条会话判 corrupt 报废用户历史。
 *
 * 本测试钉住三件事：
 *   ① 这种文件**能打开**（不再抛 corruption）
 *   ② assistant 消息 source 被修复成合法 kind=model
 *   ③ 用户文件**字节零改动**（只读修复，绝不回写）
 * ═══════════════════════════════════════════════════════════════════════════ */

const id = SessionId('o157-shared-claim')
let root: string
const contexts: Context[] = []

beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'dsh-o157-')) })
afterEach(async () => {
  try {
    for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

const text = { type: 'text', text: '共享过来的历史消息' }

/** 用户机器上那份坏文件的等价物：assistant/message **故意不带 source**。 */
const rows = [
  { type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } },
  { type: 'step/start', seq: 1, time: 2, data: { turn: 1, step: 1 } },
  { type: 'user/message', seq: 2, time: 3, surfaceOp: 'append', data: {
    id: 'q', role: 'user', source: { kind: 'user' }, content: [text],
  } },
  { type: 'assistant/message', seq: 3, time: 4, surfaceOp: 'append', data: {
    turn: 1, step: 1, stream: [],
    message: { id: 'a', role: 'assistant', content: [text] }, // ← 无 source = claim-fill 老产物
  } },
  { type: 'step/end', seq: 4, time: 5, data: { turn: 1, step: 1 } },
  { type: 'turn/end', seq: 5, time: 6, data: { turn: 1, reason: { kind: 'completed' } } },
]

async function stored() {
  const header = { type: 'session', version: SESSION_FORMAT_VERSION, id, createdAt: 1, delegationDepth: 0, isSeeded: false }
  const lines = [header, ...rows].map(value => JSON.stringify(value) + '\n')
  const bytes = Buffer.concat(await Promise.all(lines.map(compressZstdFrame)))
  const path = generationLogPath(root, undefined, id, SESSION_FORMAT_VERSION, 'zstd')
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, bytes)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(JsonlSessionPersistence, { root, compression: 'zstd' })
  return { ctx, path, bytes }
}

describe('O157 shared-conversation claim repro (real v4 jsonl.zstd)', () => {
  it('opens the user-shaped corrupt file and repairs the assistant attribution', async () => {
    const { ctx, path, bytes } = await stored()
    const handle = await ctx.sessionPersistence.open(id, 'read')
    try {
      const read = await handle.read()
      expect(read.events).toHaveLength(rows.length)

      const assistant = read.events.find(event => event.type === 'assistant/message')
      const source = (assistant?.data as { message?: { source?: { kind?: unknown } } } | undefined)?.message?.source
      expect(typeof source?.kind).toBe('string')
      expect(source?.kind).toBe('model')

      /* 已经合法的 user 消息必须原样保留，不被顺手改掉。 */
      const user = read.events.find(event => event.type === 'user/message')
      expect((user?.data as { source?: unknown }).source).toEqual({ kind: 'user' })
    } finally {
      await handle.close()
    }
    /* 修复只在内存/投影层：用户文件字节零改动。 */
    expect(await readFile(path)).toEqual(bytes)
  })

  it('keeps the repaired session appendable (the "can chat" half of the report)', async () => {
    const { ctx } = await stored()
    const handle = await ctx.sessionPersistence.open(id, 'write')
    try {
      await handle.read()
      /* 追加一条新消息不抛 —— 对应「点开能聊」，而不只是「能看到」。 */
      await handle.append([{
        type: 'user/message', seq: SessionSeq(6), time: 7, surfaceOp: 'append',
        data: { id: MessageId('q2'), role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '继续聊' }] },
      }])
    } finally {
      await handle.close()
    }
  })
})
