/**
 * Listing reuses each stored header while its log file is unchanged.
 *
 * A listing stats every log file and reads the header of only the files whose
 * identity differs from the one the header was read under, so a repeated or
 * keystroke-rate listing costs directory and stat reads, not a header decode per
 * session. Every case compares the listing with a fresh backend that has no memo.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { utimesSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { meta, oneTurnLog } from '../../session-persistence/tests/contract.ts'
import { logPath, sessionDir } from '../src/format.ts'

const opens = vi.hoisted(() => ({
  /** Log files opened for reading while `counting` is on. */
  paths: [] as string[],
  counting: false,
  /** Called with the running count after each counted open; may abort. */
  onOpen: undefined as ((count: number) => void) | undefined,
}))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    open: (...args: Parameters<typeof actual.open>) => {
      const [path, flags] = args
      if (opens.counting && flags === 'r' && String(path).includes('session.v')) {
        opens.paths.push(String(path))
        opens.onOpen?.(opens.paths.length)
      }
      return actual.open(...args)
    },
  }
})

let root: string
const contexts: Context[] = []

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-list-memo-'))
  opens.paths.length = 0
  opens.counting = false
  opens.onOpen = undefined
})

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  await rm(root, { recursive: true, force: true })
})

async function mount(listConcurrency?: number): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(JsonlSessionPersistence, {
    root,
    compression: 'none',
    ...listConcurrency === undefined ? {} : { listConcurrency },
  })
  return ctx
}

async function store(ctx: Context, id: string, cwd = `/work/${id}`): Promise<void> {
  const handle = await ctx.sessionPersistence.create(meta(id, cwd))
  await handle.append(oneTurnLog())
  await handle.close()
}

/** Run one listing and count the log files it opened. */
async function counted<T>(run: () => Promise<T>): Promise<{ value: T; opened: number }> {
  opens.paths.length = 0
  opens.counting = true
  try {
    const value = await run()
    return { value, opened: opens.paths.length }
  } finally {
    opens.counting = false
  }
}

const byId = <T extends { header: { id: string } }>(items: readonly T[]) =>
  [...items].sort((a, b) => a.header.id.localeCompare(b.header.id))

/** A listing from a backend that has never listed before: the reference for "same results". */
async function reference(): Promise<ReturnType<typeof byId>> {
  const fresh = await mount()
  return byId(await fresh.sessionPersistence.list())
}

describe('listing header memo', () => {
  it('a second listing of unchanged logs opens no log file and returns the same rows', async () => {
    const ctx = await mount()
    for (const id of ['a', 'b', 'c']) await store(ctx, id)
    const first = await counted(() => ctx.sessionPersistence.list())
    expect(first.opened).toBe(3)
    const second = await counted(() => ctx.sessionPersistence.list())
    expect(second.opened).toBe(0)
    expect(second.value).toEqual(first.value)
    expect(byId(second.value)).toEqual(await reference())
  })

  it('a log that grew is read again and nothing else is', async () => {
    const ctx = await mount()
    for (const id of ['a', 'b', 'c']) await store(ctx, id)
    await ctx.sessionPersistence.list()
    const writer = await ctx.sessionPersistence.open(SessionId('b'), 'write')
    await writer.append([{ type: 'turn/start', seq: SessionSeq(6), time: 9, data: { turn: 2 } }])
    await writer.close()
    const next = await counted(() => ctx.sessionPersistence.list())
    expect(next.opened).toBe(1)
    expect(opens.paths).toEqual([logPath(root, '/work/b', SessionId('b'), 'none')])
    expect(byId(next.value)).toEqual(await reference())
  })

  it('a log rewritten behind the backend\'s back is not served from the memo', async () => {
    const ctx = await mount()
    await store(ctx, 'a')
    expect((await ctx.sessionPersistence.list())[0]?.header.createdAt).toBe(1000)
    const path = logPath(root, '/work/a', SessionId('a'), 'none')
    await writeFile(path, (await readFile(path, 'utf8')).replace('"createdAt":1000', '"createdAt":2000'))
    const next = await counted(() => ctx.sessionPersistence.list())
    expect(next.opened).toBe(1)
    expect(next.value[0]?.header.createdAt).toBe(2000)
  })

  it.each([
    ['not JSON', (text: string) => text.replace(/^[^\n]*/, 'not a header')],
    ['missing its id', (text: string) => text.replace('"id":"b"', '"idx":"b"')],
  ] as const)('a log whose header is %s is not opened again until the file changes', async (_name, damage) => {
    const ctx = await mount()
    await store(ctx, 'a')
    await store(ctx, 'b')
    const path = logPath(root, '/work/b', SessionId('b'), 'none')
    const original = await readFile(path, 'utf8')
    await writeFile(path, damage(original))
    const first = await counted(() => ctx.sessionPersistence.list())
    expect(first.value.map(item => item.header.id)).toEqual(['a'])
    expect(first.opened).toBe(2)
    const again = await counted(() => ctx.sessionPersistence.list())
    expect(again.opened).toBe(0)
    expect(again.value.map(item => item.header.id)).toEqual(['a'])
    // Fixed: the changed file is read again and listed.
    await writeFile(path, original)
    const fixed = await counted(() => ctx.sessionPersistence.list())
    expect(fixed.opened).toBe(1)
    expect(fixed.value.map(item => item.header.id).sort()).toEqual(['a', 'b'])
  })

  it('a log that changes between its stat and its header read is read again by the next listing', async () => {
    const ctx = await mount()
    await store(ctx, 'a')
    const path = logPath(root, '/work/a', SessionId('a'), 'none')
    // The file changes after the stat that keyed the memo and before the header read finishes.
    opens.onOpen = () => { utimesSync(path, new Date(Date.now() + 60_000), new Date(Date.now() + 60_000)) }
    const first = await counted(() => ctx.sessionPersistence.list())
    opens.onOpen = undefined
    expect(first.opened).toBe(1)
    expect((await counted(() => ctx.sessionPersistence.list())).opened).toBe(1)
    expect((await counted(() => ctx.sessionPersistence.list())).opened).toBe(0)
  })

  it('a session created after a listing shows in the next listing at once', async () => {
    const ctx = await mount()
    await store(ctx, 'a')
    await ctx.sessionPersistence.list()
    await store(ctx, 'fresh')
    const next = await counted(() => ctx.sessionPersistence.list())
    expect(next.value.map(item => item.header.id).sort()).toEqual(['a', 'fresh'])
    expect(next.opened).toBe(1)
  })

  it('a session removed from disk is gone from the next listing, and does not come back from the memo', async () => {
    const ctx = await mount()
    for (const id of ['a', 'b']) await store(ctx, id)
    await ctx.sessionPersistence.list()
    await rm(sessionDir(root, '/work/b', SessionId('b')), { recursive: true, force: true })
    expect((await ctx.sessionPersistence.list()).map(item => item.header.id)).toEqual(['a'])
    // Written again under the same name: it is read afresh, not served from the memo of the removed one.
    await store(ctx, 'b', '/work/b')
    const again = await counted(() => ctx.sessionPersistence.list())
    expect(again.value.map(item => item.header.id).sort()).toEqual(['a', 'b'])
    expect(again.opened).toBe(1)
  })

  it('keeps one memo entry per stored log: a removed session leaves it at the next complete listing', async () => {
    const ctx = await mount()
    for (const id of ['a', 'b', 'c']) await store(ctx, id)
    const memo = (ctx.sessionPersistence as unknown as { headerMemo: Map<string, unknown> }).headerMemo
    await ctx.sessionPersistence.list()
    expect(memo.size).toBe(3)
    await rm(sessionDir(root, '/work/b', SessionId('b')), { recursive: true, force: true })
    await ctx.sessionPersistence.list()
    expect(memo.size).toBe(2)
  })

  it('an aborted listing keeps the headers it finished: the next listing reads only the rest', async () => {
    const ctx = await mount(1)
    const ids = Array.from({ length: 8 }, (_, index) => `s${index}`)
    for (const id of ids) await store(ctx, id)
    const controller = new AbortController()
    opens.onOpen = (count) => { if (count === 5) controller.abort() }
    opens.paths.length = 0
    opens.counting = true
    await expect(ctx.sessionPersistence.list({ signal: controller.signal })).rejects.toThrow()
    opens.counting = false
    opens.onOpen = undefined
    const finished = opens.paths.length - 1
    expect(finished).toBe(4)
    const next = await counted(() => ctx.sessionPersistence.list())
    expect(next.opened).toBe(ids.length - finished)
    expect(next.value).toHaveLength(ids.length)
  })

  it('a caller changing a returned header does not change what later listings return', async () => {
    const ctx = await mount()
    await store(ctx, 'a')
    const [first] = await ctx.sessionPersistence.list()
    ;(first?.header as { cwd?: string }).cwd = '/tampered'
    const [second] = await ctx.sessionPersistence.list()
    expect(second?.header.cwd).toBe('/work/a')
    expect(second?.header).not.toBe(first?.header)
  })

  it('a session created and not yet written to disk is still listed', async () => {
    const ctx = await mount()
    await store(ctx, 'a')
    await ctx.sessionPersistence.list()
    const pending = await ctx.sessionPersistence.create(meta('pending', '/work/pending'))
    expect((await ctx.sessionPersistence.list()).map(item => item.header.id).sort()).toEqual(['a', 'pending'])
    await pending.close()
  })

  it('keeps the listing order and fields of an unmemoized backend over many sessions', async () => {
    const ctx = await mount(4)
    for (let index = 0; index < 25; index += 1) await store(ctx, `many-${index}`, `/work/project-${index % 3}`)
    const first = await ctx.sessionPersistence.list()
    const second = await ctx.sessionPersistence.list()
    expect(second.map(item => item.header.id)).toEqual(first.map(item => item.header.id))
    expect(byId(second)).toEqual(await reference())
  })
})
