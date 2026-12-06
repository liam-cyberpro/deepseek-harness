/**
 * A stdio session spawn that throws synchronously never creates a child
 * process, so the SDK transport never reports closure. That attempt must
 * still count as confirmed closure and fall under the reconnect policy,
 * instead of stopping reconnection for good (`unclosed-generation`).
 *
 * Node throws synchronously for spawn errors outside its runtime list, such as
 * `EBADF` from macOS posix_spawn once a new pipe descriptor exceeds 10239
 * (libuv#5204). The SDK's 'auto' negotiation spawns a disposable sibling probe
 * first, so the failure that matters is the second spawn, the session child
 * that `transport.start()` creates.
 */
import childProcess from 'node:child_process'
import { openSync, closeSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { startConnection, resolveReconnectPolicy } from '../src/connection.ts'
import { McpStatusCell } from '../src/status.ts'
import { Config } from '../src/index.ts'
import type { McpConnectionStatus } from '../src/types.ts'

const fixtureServer = fileURLToPath(new URL('./fixture-server.ts', import.meta.url))
const CLOSE_TIMEOUT_MS = 3_000

async function mount(): Promise<Context> {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  return ctx
}

const config = Config({
  transport: 'stdio', serverName: 'spawn-failure', command: process.execPath, args: [fixtureServer], env: {},
  startupTimeoutMs: 20_000, closeTimeoutMs: CLOSE_TIMEOUT_MS, failOnStartupError: true,
})

type Spawn = typeof childProcess.spawn

/**
 * Route the session-child spawns (the SDK's probe sibling ignores stderr) through `fail`
 * for the first `times` calls; restore the real spawn when the test ends.
 */
function failSessionSpawns(times: number, fail: (real: Spawn, args: Parameters<Spawn>) => never): { failed: () => number } {
  const real = childProcess.spawn
  let failed = 0
  childProcess.spawn = ((...args: Parameters<Spawn>) => {
    const options = args.find((arg): arg is childProcess.SpawnOptions => typeof arg === 'object' && arg !== null && !Array.isArray(arg))
    const session = Array.isArray(options?.stdio) && options.stdio[2] !== 'ignore'
    if (session && failed < times) {
      failed++
      return fail(real, args)
    }
    return (real as (...rest: unknown[]) => ReturnType<Spawn>)(...args)
  }) as Spawn
  onTestFinished(() => { childProcess.spawn = real })
  return { failed: () => failed }
}

/** Hold descriptors so the next pipe a spawn creates lands above macOS posix_spawn's 10239 limit. */
function exhaustLowDescriptors(): () => void {
  const fds: number[] = []
  let fd = -1
  while (fd < 10_240) fds.push(fd = openSync(fixtureServer, 'r'))
  return () => { for (const each of fds.splice(0)) closeSync(each) }
}

async function connectThroughFailure(spawns: { failed: () => number }): Promise<void> {
  const ctx = await mount()
  const status = new McpStatusCell(() => {})
  const seen: McpConnectionStatus[] = []
  status.onChange((next) => { seen.push(next) })
  const startedAt = Date.now()
  const connection = startConnection(ctx, config,
    resolveReconnectPolicy({ initialDelayMs: 5, maxDelayMs: 10, maxAttempts: 3 }, 'spawn-failure'), status)
  onTestFinished(() => connection.dispose())
  await vi.waitFor(() => { expect(['connected', 'failed']).toContain(status.current().state) }, { timeout: 20_000 })
  expect(spawns.failed()).toBe(1)
  expect(status.current()).toMatchObject({ state: 'connected', toolCount: expect.any(Number) })
  expect(seen.find(next => next.state === 'reconnecting')).toMatchObject({
    state: 'reconnecting', attempt: 1, lastError: expect.stringContaining('EBADF'),
  })
  expect((status.current() as { toolCount: number }).toolCount).toBeGreaterThan(0)
  // The failed attempt's closure is confirmed at once, not after the close barrier times out.
  expect(Date.now() - startedAt).toBeLessThan(CLOSE_TIMEOUT_MS)
}

describe('stdio session spawn that throws before a child exists', () => {
  it('retries under the reconnect policy and connects', async () => {
    const spawns = failSessionSpawns(1, () => {
      throw Object.assign(new Error('spawn EBADF'), { errno: -9, code: 'EBADF', syscall: 'spawn' })
    })
    await connectThroughFailure(spawns)
  })

  it.runIf(process.platform === 'darwin')('recovers from a real macOS spawn EBADF once descriptors drop', async () => {
    const spawns = failSessionSpawns(1, (real, args) => {
      const release = exhaustLowDescriptors()
      try {
        (real as (...rest: unknown[]) => unknown)(...args)
      } finally {
        release()
      }
      throw new Error('expected the high-descriptor spawn to throw EBADF')
    })
    await connectThroughFailure(spawns)
  })
})
