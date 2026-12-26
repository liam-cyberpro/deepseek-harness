/**
 * Slash pipeline spec over the split architecture. InputTriggerService keeps only
 * the source roster (duplicate throw, disposal dropping live menu groups in
 * every session controller) and per-session controller resolution; all
 * interaction — track → menu store, pick execution via the scoped input
 * events, keyboard arbitration, space/enter adjudication, and the
 * scope-birth roster warm — is InputTriggerController behavior, tested on a real
 * session scope (createScope).
 */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { createScope, scopeOf } from '@deepseek-ai/dsh-api-session-controller/client'
import type { LocaleSnapshot } from '@deepseek-ai/dsh-client-locale/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { InputTriggerController, InputTriggerService } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type {
  BeginCommandRequest, ClientSessionContext, CommandClaim, InputTriggerBox, InputTriggerBoxResult,
  InputTriggerControllerBox, InsertReferenceRequest, PickOutcome, ReferenceInsert, InputTriggerCandidate,
  InputTriggerPick, InputTriggerSource, SourceRoster, TriggerChar, TriggerGuard,
} from '@deepseek-ai/dsh-client-ui-input-trigger/client'

const sid = (k: string): SessionId => k as SessionId

interface PendingFetch {
  resolve: (items: readonly InputTriggerCandidate[]) => void
  reject: (err: unknown) => void
  query: string
  signal: AbortSignal
  session: ClientSessionContext
}

/** Deferred-candidates source: settle each fetch by hand; warm is a spy. */
function deferredSource(trigger: TriggerChar, name: string, over: Partial<InputTriggerSource> = {}) {
  const pending: PendingFetch[] = []
  const warm = vi.fn()
  const source: InputTriggerSource = {
    trigger,
    name,
    candidates: (session, req) => new Promise<readonly InputTriggerCandidate[]>((resolve, reject) => {
      pending.push({ resolve, reject, query: req.query, signal: req.signal, session })
    }),
    onPick: () => undefined,
    warm,
    ...over,
  }
  return { source, pending, warm }
}

/** Source whose candidates resolve immediately; picks are recorded. */
function readySource(
  trigger: TriggerChar, name: string, items: readonly InputTriggerCandidate[], onPick?: (pick: InputTriggerPick) => PickOutcome,
) {
  const picks: InputTriggerPick[] = []
  const source: InputTriggerSource = {
    trigger,
    name,
    candidates: () => Promise.resolve(items),
    onPick: (pick) => {
      picks.push(pick)
      return onPick?.(pick)
    },
  }
  return { source, picks }
}

const claimOf = (token: string): CommandClaim =>
  ({ name: token.slice(1).trim(), token, submit: () => Promise.resolve({ kind: 'success' }) })

/** One microtask hop: lets settled candidate promises flow into the store. */
const tick = () => Promise.resolve()

/** Direct controller bench: real scope tag + live roster array. */
function controllerBench(sources: InputTriggerSource[] = [], key = 'a') {
  const root = new Context()
  const scope = createScope(root, sid(key))
  const roster: SourceRoster = {
    sources: trigger => sources.filter(s => s.trigger === trigger),
    all: () => sources,
  }
  const controller = new InputTriggerController({ actx: scope.ctx, sessionId: sid(key), roster })
  return { root, actx: scope.ctx, controller, sources }
}

/**
 * Real-service bench: a sessions face resolving scope tags to session ids.
 * @param keepEndedScopes - keep a binding after its scope ended: a scope that is gone while its binding is still held.
 */
async function serviceBench(keepEndedScopes = false) {
  const root = new Context()
  const bindings = new Map<SessionId, { sessionId: SessionId; session: { sessionId: SessionId }; ctx: Context }>()
  root.provide('sessions', {
    scopeOf: (c: Context) => scopeOf(c),
    sessionOf: (ctx: Context) => [...bindings.values()].find(binding => binding.ctx === ctx)?.session,
    binding: (id: SessionId) => bindings.get(id),
  } as never)
  await root.plugin(InputTriggerService).await()
  const inputTriggers = root.get('inputTriggers') as InputTriggerService
  const mint = (key: string) => {
    const id = sid(key)
    const scope = createScope(root, id)
    const binding = { sessionId: id, session: { sessionId: id }, ctx: scope.ctx }
    bindings.set(id, binding)
    scope.ctx.effect(() => () => {
      if (!keepEndedScopes && bindings.get(id) === binding) bindings.delete(id)
    })
    return { actx: scope.ctx, fiber: scope.fiber }
  }
  return { root, inputTriggers, mint }
}

describe('registerSource', () => {
  it('throws on a duplicate (trigger, name); same name across triggers is fine', async () => {
    const { inputTriggers } = await serviceBench()
    inputTriggers.registerSource(readySource('/', 'command', []).source)
    expect(() => inputTriggers.registerSource(readySource('/', 'command', []).source))
      .toThrow(/already registered/)
    inputTriggers.registerSource(readySource('@', 'command', []).source)
  })

  it('disposal frees the name and drops the live menu group in every session controller', async () => {
    const { inputTriggers, mint } = await serviceBench()
    const a = readySource('/', 'alpha', [{ name: 'one' }])
    const b = deferredSource('/', 'beta')
    inputTriggers.registerSource(a.source)
    const disposeB = inputTriggers.registerSource(b.source)

    const ca = inputTriggers.sessionOf(mint('a').actx)
    const cb = inputTriggers.sessionOf(mint('b').actx)
    ca.track('/o', 2, { tier: 'plain' }, 1)
    cb.track('/o', 2, { tier: 'plain' }, 1)
    await tick()
    expect(ca.menu.getSnapshot().groups.map(g => g.source)).toEqual(['alpha', 'beta'])
    expect(cb.menu.getSnapshot().groups.map(g => g.source)).toEqual(['alpha', 'beta'])

    disposeB()
    expect(ca.menu.getSnapshot().groups.map(g => g.source)).toEqual(['alpha'])
    expect(cb.menu.getSnapshot().groups.map(g => g.source)).toEqual(['alpha'])
    // The name is free again, and a stale double-dispose stays a no-op.
    disposeB()
    inputTriggers.registerSource(deferredSource('/', 'beta').source)
  })

  it('a source registered after controller birth warms in every live controller', async () => {
    const { inputTriggers, mint } = await serviceBench()
    const ca = inputTriggers.sessionOf(mint('a').actx)
    const cb = inputTriggers.sessionOf(mint('b').actx)
    const late = deferredSource('/', 'late', { lexicon: () => ['fresh'] })
    inputTriggers.registerSource(late.source)
    expect(late.warm).toHaveBeenNthCalledWith(1, { sessionId: sid('a') })
    expect(late.warm).toHaveBeenNthCalledWith(2, { sessionId: sid('b') })
    expect(ca.lexicon.getSnapshot().get('/')).toEqual(['fresh'])
    expect(cb.lexicon.getSnapshot().get('/')).toEqual(['fresh'])
  })

  it('HMR shape: dispose of the registering fiber removes the source', async () => {
    const { root, inputTriggers, mint } = await serviceBench()
    const controller = inputTriggers.sessionOf(mint('a').actx)
    const fiber = root.plugin({
      apply(pluginCtx: Context) {
        pluginCtx.effect(
          () => inputTriggers.registerSource(readySource('/', 'command', [{ name: 'goal' }]).source),
          'test: slash source',
        )
      },
    })
    await fiber.await()
    controller.track('/g', 2, { tier: 'plain' }, 1)
    await tick()
    expect(controller.menu.getSnapshot().open).toBe(true)

    await fiber.dispose()
    // Group dropped with the fiber; a fresh track finds no sources → closed.
    expect(controller.menu.getSnapshot().open).toBe(false)
    controller.track('/g', 2, { tier: 'plain' }, 1)
    expect(controller.menu.getSnapshot().open).toBe(false)
  })
})

describe('sessionOf', () => {
  it('resolves lazily: same scope → same resident controller; another session → its own', async () => {
    const { inputTriggers, mint } = await serviceBench()
    const a = mint('a')
    const first = inputTriggers.sessionOf(a.actx)
    expect(inputTriggers.sessionOf(a.actx)).toBe(first)
    expect(inputTriggers.sessionOf(mint('b').actx)).not.toBe(first)
  })

  it('throws off an unscoped context', async () => {
    const { root, inputTriggers } = await serviceBench()
    expect(() => inputTriggers.sessionOf(root)).toThrow(/requires a retained Session scope/)
  })

  it('warms the roster once at controller birth with the session projection', async () => {
    const { inputTriggers, mint } = await serviceBench()
    const cmd = deferredSource('/', 'command')
    const sub = deferredSource('@', 'subagent')
    inputTriggers.registerSource(cmd.source)
    inputTriggers.registerSource(sub.source)
    const a = mint('a')
    inputTriggers.sessionOf(a.actx)
    expect(cmd.warm).toHaveBeenCalledExactlyOnceWith({ sessionId: sid('a') })
    expect(sub.warm).toHaveBeenCalledExactlyOnceWith({ sessionId: sid('a') })
    // Re-resolution of the resident controller never re-warms.
    inputTriggers.sessionOf(a.actx)
    expect(cmd.warm).toHaveBeenCalledTimes(1)
  })

  it('the scope disposer removes and disposes the controller; a re-mint resolves fresh', async () => {
    const { inputTriggers, mint } = await serviceBench()
    inputTriggers.registerSource(readySource('/', 'command', [{ name: 'goal' }]).source)
    const a = mint('a')
    const controller = inputTriggers.sessionOf(a.actx)
    controller.track('/g', 2, { tier: 'plain' }, 1)
    await tick()
    expect(controller.menu.getSnapshot().open).toBe(true)

    await a.fiber.dispose()
    expect(controller.menu.getSnapshot().open).toBe(false)
    controller.track('/g', 2, { tier: 'plain' }, 1)
    expect(controller.menu.getSnapshot().open).toBe(false)

    const again = mint('a')
    expect(inputTriggers.sessionOf(again.actx)).not.toBe(controller)
  })

  it('two sessions are isolated: one menu opening never touches the other', async () => {
    const { inputTriggers, mint } = await serviceBench()
    const src = deferredSource('/', 'command')
    inputTriggers.registerSource(src.source)
    const ca = inputTriggers.sessionOf(mint('a').actx)
    const cb = inputTriggers.sessionOf(mint('b').actx)

    ca.track('/g', 2, { tier: 'plain' }, 1)
    expect(ca.menu.getSnapshot().open).toBe(true)
    expect(cb.menu.getSnapshot().open).toBe(false)

    src.pending[0]!.resolve([{ name: 'goal' }])
    await tick()
    expect(ca.menu.getSnapshot().groups[0]!.items).toEqual([{ name: 'goal' }])
    expect(cb.menu.getSnapshot().open).toBe(false)
  })

  it('re-fetches every open menu when the active locale changes', async () => {
    const { root, inputTriggers, mint } = await serviceBench()
    let locale = 'en'
    const candidates = vi.fn(() => Promise.resolve([{ name: 'compact', description: locale }]))
    inputTriggers.registerSource({
      trigger: '/',
      name: 'command',
      candidates,
      onPick: () => undefined,
    })
    const first = inputTriggers.sessionOf(mint('a').actx)
    const second = inputTriggers.sessionOf(mint('b').actx)
    const closed = inputTriggers.sessionOf(mint('c').actx)
    first.track('/c', 2, { tier: 'plain' }, 1)
    second.track('/c', 2, { tier: 'plain' }, 1)
    await tick()
    expect(first.menu.getSnapshot()).toMatchObject({
      open: true,
      hit: { query: 'c' },
      groups: [{ source: 'command', status: 'ready', items: [{ name: 'compact', description: 'en' }] }],
    })

    locale = 'zh'
    root.emit('locale/change', { active: 'zh', locales: [], revision: 1 } as LocaleSnapshot)
    expect(first.menu.getSnapshot().open).toBe(true)
    expect(second.menu.getSnapshot().open).toBe(true)
    await tick()
    expect(candidates).toHaveBeenCalledTimes(4)
    expect(first.menu.getSnapshot()).toMatchObject({
      open: true,
      hit: { query: 'c' },
      groups: [{ source: 'command', status: 'ready', items: [{ name: 'compact', description: 'zh' }] }],
    })
    expect(second.menu.getSnapshot().groups[0]!.items).toEqual([{ name: 'compact', description: 'zh' }])
    expect(closed.menu.getSnapshot().open).toBe(false)
  })
})

describe('track', () => {
  it('drives seed → pending → ready through the store', async () => {
    const cmd = deferredSource('/', 'command')
    const skill = deferredSource('/', 'skill')
    const { controller } = controllerBench([cmd.source, skill.source])

    controller.track('/g', 2, { tier: 'plain' }, 1)
    let state = controller.menu.getSnapshot()
    expect(state.open).toBe(true)
    expect(state.groups).toEqual([
      { source: 'command', status: 'pending', items: [] },
      { source: 'skill', status: 'pending', items: [] },
    ])

    cmd.pending[0]!.resolve([{ name: 'goal' }])
    await tick()
    state = controller.menu.getSnapshot()
    expect(state.groups[0]).toEqual({ source: 'command', status: 'ready', items: [{ name: 'goal' }] })
    expect(state.groups[1]!.status).toBe('pending')
    expect(state.highlight).toEqual({ source: 'command', index: 0 })
  })

  it('carries source-title visibility from the roster through candidate settlement', async () => {
    const reference = deferredSource('@', 'reference', { showGroupTitle: false })
    const { controller } = controllerBench([reference.source])
    controller.track('@r', 2, { tier: 'plain' }, 1)
    expect(controller.menu.getSnapshot().groups[0]).toMatchObject({ showGroupTitle: false, status: 'pending' })
    reference.pending[0]!.resolve([{ name: 'README.md', section: '文件与文件夹' }])
    await tick()
    expect(controller.menu.getSnapshot().groups[0]).toMatchObject({ showGroupTitle: false, status: 'ready' })
  })

  it('stamps the caller draftRev into the hit span', () => {
    const cmd = deferredSource('/', 'command')
    const { controller } = controllerBench([cmd.source])
    controller.track('/g', 2, { tier: 'plain' }, 7)
    expect(controller.menu.getSnapshot().hit!.span).toEqual({ start: 0, end: 2, draftRev: 7 })
  })

  it('candidates receive the session projection, identity only', () => {
    const cmd = deferredSource('/', 'command')
    const { controller } = controllerBench([cmd.source])
    controller.track('/g', 2, { tier: 'plain' }, 1)
    expect(cmd.pending[0]!.session).toEqual({ sessionId: sid('a') })
  })

  it('query refinement supersedes the old generation and aborts its fetch', async () => {
    const cmd = deferredSource('/', 'command')
    const { controller } = controllerBench([cmd.source])

    controller.track('/g', 2, { tier: 'plain' }, 1)
    const gen1 = controller.menu.getSnapshot().generation
    controller.track('/go', 3, { tier: 'plain' }, 1)
    expect(controller.menu.getSnapshot().generation).toBe(gen1 + 1)
    expect(cmd.pending[0]!.signal.aborted).toBe(true)

    // A late settle of the aborted fetch is dropped even before the
    // generation gate: the group stays pending until the live fetch lands.
    cmd.pending[0]!.resolve([{ name: 'stale' }])
    await tick()
    expect(controller.menu.getSnapshot().groups[0]!.status).toBe('pending')
    cmd.pending[1]!.resolve([{ name: 'goal' }])
    await tick()
    expect(controller.menu.getSnapshot().groups[0]!.items).toEqual([{ name: 'goal' }])
  })

  it('refinement keeps the settled items on screen until the new fetch lands', async () => {
    const cmd = deferredSource('/', 'command')
    const { controller } = controllerBench([cmd.source])
    controller.track('/g', 2, { tier: 'plain' }, 1)
    cmd.pending[0]!.resolve([{ name: 'goal' }])
    await tick()

    // Stale-while-revalidate: the pending group still carries the items.
    controller.track('/go', 3, { tier: 'plain' }, 1)
    expect(controller.menu.getSnapshot().groups[0]).toEqual(
      { source: 'command', status: 'pending', items: [{ name: 'goal' }] },
    )
    cmd.pending[1]!.resolve([{ name: 'goat' }])
    await tick()
    expect(controller.menu.getSnapshot().groups[0]).toEqual(
      { source: 'command', status: 'ready', items: [{ name: 'goat' }] },
    )
  })

  it('same hit re-track refreshes the span stamp without refetching', () => {
    const cmd = deferredSource('/', 'command')
    const { controller } = controllerBench([cmd.source])
    controller.track('/g', 2, { tier: 'plain' }, 1)
    // Same token under the caret, later revision (an edit past the caret).
    controller.track('/g x', 2, { tier: 'plain' }, 2)
    expect(cmd.pending).toHaveLength(1)
    expect(controller.menu.getSnapshot().generation).toBe(1)
  })

  it('no live trigger closes the menu and aborts the fetch', () => {
    const cmd = deferredSource('/', 'command')
    const { controller } = controllerBench([cmd.source])
    controller.track('/g', 2, { tier: 'plain' }, 1)
    controller.track('hello', 5, { tier: 'plain' }, 1)
    expect(controller.menu.getSnapshot().open).toBe(false)
    expect(cmd.pending[0]!.signal.aborted).toBe(true)
  })

  it('a trigger with no registered sources never opens', () => {
    const { controller } = controllerBench([readySource('/', 'command', [{ name: 'goal' }]).source])
    controller.track('@w', 2, { tier: 'plain' }, 1)
    expect(controller.menu.getSnapshot().open).toBe(false)
  })

  it('trigger switch reseeds the roster', () => {
    const { controller } = controllerBench([
      deferredSource('/', 'command').source,
      deferredSource('@', 'subagent').source,
    ])
    controller.track('/g', 2, { tier: 'plain' }, 1)
    expect(controller.menu.getSnapshot().groups.map(g => g.source)).toEqual(['command'])
    controller.track('@w', 2, { tier: 'plain' }, 1)
    expect(controller.menu.getSnapshot().groups.map(g => g.source)).toEqual(['subagent'])
  })

  it('all sources settling empty auto-closes; a later settle of a gone generation is silent', async () => {
    const cmd = deferredSource('/', 'command')
    const skill = deferredSource('/', 'skill')
    const { controller } = controllerBench([cmd.source, skill.source])
    controller.track('/zzz', 4, { tier: 'plain' }, 1)
    cmd.pending[0]!.resolve([])
    await tick()
    expect(controller.menu.getSnapshot().open).toBe(true)
    skill.pending[0]!.resolve([])
    await tick()
    expect(controller.menu.getSnapshot().open).toBe(false)
  })

  it('a rejecting source logs and silently drops its group', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const cmd = deferredSource('/', 'command')
      const skill = deferredSource('/', 'skill')
      const { controller } = controllerBench([cmd.source, skill.source])
      controller.track('/g', 2, { tier: 'plain' }, 1)
      skill.pending[0]!.reject(new Error('boom'))
      cmd.pending[0]!.resolve([{ name: 'goal' }])
      await tick()
      const state = controller.menu.getSnapshot()
      expect(state.groups.map(g => g.source)).toEqual(['command'])
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('skill'), expect.any(Error))
    } finally {
      errorSpy.mockRestore()
    }
  })
})

describe('programmatic source launcher', () => {
  it('opens only the requested source and reuses its ordinary pick span', async () => {
    const command = readySource('/', 'command', [{ name: 'goal' }])
    const skill = readySource('/', 'skill', [{ name: 'review' }])
    const { controller } = controllerBench([command.source, skill.source])
    const hit = {
      trigger: '/' as const,
      query: '',
      quoted: false,
      position: 'leading' as const,
      span: { start: 2, end: 5, draftRev: 7 },
    }

    controller.toggleSource('command', hit)
    await tick()

    expect(controller.launcher.getSnapshot()).toBe('command')
    expect(controller.menu.getSnapshot()).toMatchObject({
      open: true,
      hit,
      groups: [{ source: 'command', status: 'ready', items: [{ name: 'goal' }] }],
    })
    controller.pick('command', 0)
    expect(command.picks[0]).toMatchObject({ via: 'menu', span: hit.span })
    expect(skill.picks).toHaveLength(0)
    expect(controller.launcher.getSnapshot()).toBeNull()
  })

  it('toggles closed, and typed tracking returns to the full trigger roster', async () => {
    const command = readySource('/', 'command', [{ name: 'goal' }])
    const skill = readySource('/', 'skill', [{ name: 'review' }])
    const { controller } = controllerBench([command.source, skill.source])
    const hit = {
      trigger: '/' as const,
      query: '',
      quoted: false,
      position: 'leading' as const,
      span: { start: 0, end: 0, draftRev: 1 },
    }

    controller.toggleSource('command', hit)
    controller.toggleSource('command', hit)
    expect(controller.menu.getSnapshot().open).toBe(false)
    expect(controller.launcher.getSnapshot()).toBeNull()

    controller.toggleSource('command', hit)
    controller.track('/g', 2, { tier: 'plain' }, 2)
    await tick()
    expect(controller.launcher.getSnapshot()).toBeNull()
    expect(controller.menu.getSnapshot().groups.map(group => group.source)).toEqual(['command', 'skill'])
  })
})

describe('scope-birth warm', () => {
  it('construction warms every source once with the session projection', () => {
    const cmd = deferredSource('/', 'command')
    const sub = deferredSource('@', 'subagent')
    controllerBench([cmd.source, sub.source])
    expect(cmd.warm).toHaveBeenCalledExactlyOnceWith({ sessionId: sid('a') })
    expect(sub.warm).toHaveBeenCalledExactlyOnceWith({ sessionId: sid('a') })
  })

  it('hook-less sources are skipped', () => {
    const bare: InputTriggerSource = {
      trigger: '/',
      name: 'bare',
      candidates: () => Promise.resolve([]),
      onPick: () => undefined,
    }
    const cmd = deferredSource('/', 'command')
    // No throw on the hook-less source; the implementing one still warms.
    controllerBench([bare, cmd.source])
    expect(cmd.warm).toHaveBeenCalledTimes(1)
  })

  it('dispose inerts every verb', () => {
    const cmd = deferredSource('/', 'command')
    const { controller } = controllerBench([cmd.source])
    controller.track('/g', 2, { tier: 'plain' }, 1)
    controller.dispose()
    expect(controller.menu.getSnapshot().open).toBe(false)
    expect(cmd.pending[0]!.signal.aborted).toBe(true)

    controller.track('/g', 2, { tier: 'plain' }, 1)
    expect(controller.menu.getSnapshot().open).toBe(false)
    expect(controller.arbitrate('down', false)).toBe('pass')
    expect(controller.onSpace()).toBe(false)
    controller.pick('command', 0)
  })
})

describe('pick / scoped input events', () => {
  function pickBench(outcomeOf: (pick: InputTriggerPick) => PickOutcome) {
    const cmd = readySource('/', 'command', [{ name: 'goal' }, { name: 'plan' }], outcomeOf)
    const bench = controllerBench([cmd.source])
    const begins: BeginCommandRequest[] = []
    const inserts: InsertReferenceRequest[] = []
    bench.actx.on('slash/input-begin-command', (req) => {
      begins.push(req)
      return true
    })
    bench.actx.on('slash/input-insert-reference', (req) => {
      inserts.push(req)
      return true
    })
    bench.controller.track('/g', 2, { tier: 'plain' }, 3)
    return { ...bench, cmd, begins, inserts }
  }

  it('routes a claim outcome through the scoped begin-command event and closes the menu', async () => {
    const claim = claimOf('/goal ')
    const { controller, cmd, begins } = pickBench(() => ({ claim }))
    await tick()
    controller.pick('command', 0)
    expect(cmd.picks).toHaveLength(1)
    expect(cmd.picks[0]).toMatchObject({
      candidate: { name: 'goal' },
      session: { sessionId: sid('a') },
      position: 'leading',
      via: 'menu',
      span: { start: 0, end: 2, draftRev: 3 },
    })
    expect(begins).toEqual([{ claim, span: { start: 0, end: 2, draftRev: 3 } }])
    expect(controller.menu.getSnapshot().open).toBe(false)
  })

  it('routes an insert outcome through the scoped insert-reference event', async () => {
    const insert: ReferenceInsert = { source: 'skill', ref: 'x', label: 'x', clipboardText: '/x' }
    const { controller, inserts } = pickBench(() => ({ insert }))
    await tick()
    controller.pick('command', 1)
    expect(inserts).toEqual([{ reference: insert, span: { start: 0, end: 2, draftRev: 3 } }])
  })

  it('routes a text outcome through the scoped insert-text event and closes the menu', async () => {
    const { controller, actx } = pickBench(() => ({ text: '/goal ' }))
    const texts: Array<{ text: string; span: unknown }> = []
    actx.on('slash/input-insert-text', (req) => {
      texts.push(req)
      return true
    })
    await tick()
    controller.pick('command', 0)
    expect(texts).toEqual([{ text: '/goal ', span: { start: 0, end: 2, draftRev: 3 } }])
    expect(controller.menu.getSnapshot().open).toBe(false)
  })

  it('forwards a continuing text outcome so a directory pick keeps completion open', async () => {
    const { controller, actx } = pickBench(() => ({ text: '@src/', continue: true }))
    const texts: Array<{ text: string; continue?: boolean }> = []
    actx.on('slash/input-insert-text', (req) => {
      texts.push(req)
      return true
    })
    await tick()
    controller.pick('command', 0)
    expect(texts).toEqual([{ text: '@src/', continue: true, span: { start: 0, end: 2, draftRev: 3 } }])
  })

  it('a text outcome the input declines answers false on the space path', async () => {
    const src: InputTriggerSource = {
      trigger: '/',
      name: 'command',
      candidates: () => Promise.resolve([]),
      onPick: () => undefined,
      matchSpace: () => ({ text: '/goal ' }),
    }
    const { controller, actx } = controllerBench([src])
    actx.on('slash/input-insert-text', () => undefined) // input declines (CAS miss)
    controller.track('/goal', 5, { tier: 'plain' }, 1)
    expect(controller.onSpace()).toBe(false)
  })

  it('scope carrier routing: a foreign session\'s listener never hears the dispatch, untagged root does', async () => {
    const claim = claimOf('/goal ')
    const cmd = readySource('/', 'command', [{ name: 'goal' }], () => ({ claim }))
    const { root, controller } = controllerBench([cmd.source])
    const foreign: BeginCommandRequest[] = []
    const rootSeen: BeginCommandRequest[] = []
    createScope(root, sid('b')).ctx.on('slash/input-begin-command', (req) => {
      foreign.push(req)
      return true
    })
    // Untagged root listeners are admitted globally (the carrier contract).
    root.on('slash/input-begin-command', (req) => { rootSeen.push(req) })
    controller.track('/g', 2, { tier: 'plain' }, 3)
    await tick()
    controller.pick('command', 0)
    expect(foreign).toHaveLength(0)
    expect(rootSeen).toHaveLength(1)
  })

  it("'handled' and undefined outcomes only close the menu", async () => {
    const { controller, begins, inserts } = pickBench(() => 'handled')
    await tick()
    controller.pick('command', 0)
    expect(begins).toHaveLength(0)
    expect(inserts).toHaveLength(0)
    expect(controller.menu.getSnapshot().open).toBe(false)
  })

  it('closed menu / vanished candidate picks are no-ops', async () => {
    const { controller, cmd } = pickBench(() => undefined)
    await tick()
    controller.pick('command', 9)
    controller.pick('ghost', 0)
    expect(cmd.picks).toHaveLength(0)
    expect(controller.menu.getSnapshot().open).toBe(true)
  })
})

describe('header / drilled descent', () => {
  /** A source that publishes one crumb per path segment of a drilled query. */
  function crumbSource() {
    const requests: Array<{ query: string; quoted?: boolean; drilled: boolean }> = []
    const fetches: boolean[] = []
    const picks: InputTriggerPick[] = []
    const source: InputTriggerSource = {
      trigger: '@',
      name: 'reference',
      candidates: (_session, req) => {
        fetches.push(req.drilled)
        return Promise.resolve([{ name: 'src', drill: true, value: 'src' }])
      },
      header: (_session, req) => {
        requests.push({ ...req })
        if (!req.drilled || !req.query.includes('/')) return undefined
        return req.query.split('/').filter(Boolean).map(label => ({ label, value: label }))
      },
      onPick: (pick) => {
        picks.push(pick)
        return pick.action === 'drill' ? { text: `@${String(pick.candidate.value)}/`, continue: true } : undefined
      },
    }
    return { source, requests, fetches, picks }
  }

  it('publishes no crumbs for a typed path and asks every source how the menu was reached', async () => {
    const { source, requests } = crumbSource()
    const { controller } = controllerBench([source])
    controller.track('@src/', 5, { tier: 'plain' }, 1)
    await tick()
    expect(requests).toEqual([{ query: 'src/', drilled: false, quoted: false }])
    expect(controller.headers.getSnapshot().size).toBe(0)
  })

  it('publishes crumbs once a drill produced the query, and drops them when the menu closes', async () => {
    const { source, picks } = crumbSource()
    const { controller, actx } = controllerBench([source])
    const texts: string[] = []
    actx.on('slash/input-insert-text', (req) => {
      texts.push(req.text)
      return true
    })
    controller.track('@sr', 3, { tier: 'plain' }, 1)
    await tick()
    controller.pick('reference', 0, 'drill')
    expect(texts).toEqual(['@src/'])
    expect(picks[0]?.action).toBe('drill')
    // The drilled text lands as the next tracked draft.
    controller.track('@src/', 5, { tier: 'plain' }, 2)
    await tick()
    expect(controller.headers.getSnapshot().get('reference')).toEqual([{ label: 'src', value: 'src' }])
    controller.dismiss()
    expect(controller.headers.getSnapshot().size).toBe(0)
  })

  it('routes a crumb through the source drill path and refuses the current step', async () => {
    const { source, picks } = crumbSource()
    const { controller, actx } = controllerBench([source])
    actx.on('slash/input-insert-text', () => true)
    controller.track('@sr', 3, { tier: 'plain' }, 1)
    await tick()
    controller.pick('reference', 0, 'drill')
    controller.track('@src/lib/', 9, { tier: 'plain' }, 2)
    await tick()
    const trail = controller.headers.getSnapshot().get('reference')
    expect(trail?.map(crumb => crumb.label)).toEqual(['src', 'lib'])
    picks.length = 0
    controller.pickCrumb('reference', 0)
    expect(picks).toHaveLength(1)
    expect(picks[0]).toMatchObject({ candidate: { name: 'src', value: 'src' }, action: 'drill', via: 'menu' })
  })

  it('publishes crumbs when the input re-tracks inside the drill edit', async () => {
    const { source, fetches } = crumbSource()
    const { controller, actx } = controllerBench([source])
    // A pointer drill reaches the input outside any editor update, so the
    // descent commits synchronously and re-tracks before the pick that asked
    // for it has returned — the keyboard drill, dispatched inside an update,
    // re-tracks only once that update commits. Both orders must reach the
    // header and candidate requests as a drill.
    actx.on('slash/input-insert-text', (req) => {
      controller.track(req.text, req.text.length, { tier: 'plain' }, 2)
      return true
    })
    controller.track('@sr', 3, { tier: 'plain' }, 1)
    await tick()
    controller.pick('reference', 0, 'drill')
    await tick()
    expect(controller.headers.getSnapshot().get('reference')).toEqual([{ label: 'src', value: 'src' }])
    expect(fetches).toEqual([false, true])
  })

  it('publishes no crumbs when the input refused the drill edit', async () => {
    const { source } = crumbSource()
    const { controller } = controllerBench([source])
    // No listener accepts the insert, so the descent text never landed.
    controller.track('@sr', 3, { tier: 'plain' }, 1)
    await tick()
    controller.pick('reference', 0, 'drill')
    controller.track('@src/', 5, { tier: 'plain' }, 2)
    await tick()
    expect(controller.headers.getSnapshot().size).toBe(0)
  })

  it('drops a source whose header throws and keeps the rest of the menu', async () => {
    const failing: InputTriggerSource = {
      trigger: '@',
      name: 'broken',
      candidates: () => Promise.resolve([{ name: 'x' }]),
      header: () => { throw new Error('header boom') },
      onPick: () => undefined,
    }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { controller } = controllerBench([failing])
    controller.track('@x', 2, { tier: 'plain' }, 1)
    await tick()
    expect(controller.headers.getSnapshot().size).toBe(0)
    expect(controller.menu.getSnapshot().open).toBe(true)
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it('tells candidate fetches how the menu was reached', async () => {
    const seen: boolean[] = []
    const source: InputTriggerSource = {
      trigger: '@',
      name: 'reference',
      candidates: (_session, req) => {
        seen.push(req.drilled)
        return Promise.resolve([{ name: 'src', drill: true, value: 'src' }])
      },
      onPick: pick => (pick.action === 'drill' ? { text: '@src/', continue: true } : undefined),
    }
    const { controller, actx } = controllerBench([source])
    actx.on('slash/input-insert-text', () => true)
    controller.track('@sr', 3, { tier: 'plain' }, 1)
    await tick()
    controller.pick('reference', 0, 'drill')
    controller.track('@src/', 5, { tier: 'plain' }, 2)
    await tick()
    expect(seen).toEqual([false, true])
  })
})

describe('lexicon', () => {
  function lexSource(trigger: TriggerChar, name: string, roll?: readonly string[]  , hasHook = true): InputTriggerSource {
    return {
      trigger,
      name,
      candidates: () => Promise.resolve([]),
      onPick: () => undefined,
      ...(hasHook ? { lexicon: () => roll } : {}),
    }
  }

  it('aggregates hook-implementing sources by trigger with the session projection; hookless ones are skipped', () => {
    const seen: unknown[] = []
    const skill: InputTriggerSource = {
      trigger: '/',
      name: 'skill',
      candidates: () => Promise.resolve([]),
      onPick: () => undefined,
      lexicon: (projection) => {
        seen.push(projection)
        return ['commit-helper', 'review']
      },
    }
    const { controller } = controllerBench([
      lexSource('/', 'command', undefined, false), // no hook: not polled
      skill,
      lexSource('@', 'subagent', ['worker-1']),
    ])
    const rolls = controller.lexicon.getSnapshot()
    expect([...rolls.keys()]).toEqual(['/', '@'])
    expect(rolls.get('/')).toEqual(['commit-helper', 'review'])
    expect(rolls.get('@')).toEqual(['worker-1'])
    expect(seen).toEqual([{ sessionId: sid('a') }])
  })

  it('an undefined answer (roll not hot) is skipped without seeding the trigger', () => {
    const { controller } = controllerBench([lexSource('/', 'skill', undefined)])
    expect(controller.lexicon.getSnapshot().size).toBe(0)
  })

  it('two sources on one trigger concatenate in registration order', () => {
    const { controller } = controllerBench([
      lexSource('/', 'skill', ['b', 'a']),
      lexSource('/', 'prompt', ['c']),
      lexSource('@', 'subagent', undefined), // not hot: '@' stays absent
    ])
    const rolls = controller.lexicon.getSnapshot()
    expect(rolls.get('/')).toEqual(['b', 'a', 'c'])
    expect(rolls.has('@')).toBe(false)
  })

  it('a source lexicon notification republishes the roll and refreshes an open menu', async () => {
    let roll: readonly string[] | undefined = ['old']
    let notify: (() => void) | undefined
    const source: InputTriggerSource = {
      trigger: '/',
      name: 'skill',
      candidates: () => Promise.resolve((roll ?? []).map(name => ({ name }))),
      onPick: () => undefined,
      lexicon: () => roll,
      subscribeLexicon: (_session, listener) => {
        notify = listener
        return () => { notify = undefined }
      },
    }
    const { controller } = controllerBench([source])
    expect(controller.lexicon.getSnapshot().get('/')).toEqual(['old'])
    controller.track('/', 1, { tier: 'plain' }, 1)
    await tick()
    expect(controller.menu.getSnapshot().groups[0]?.items).toEqual([{ name: 'old' }])
    const seen: number[] = []
    controller.lexicon.subscribe(() => { seen.push(controller.lexicon.getSnapshot().size) })
    roll = ['commit-helper']
    notify?.()
    await tick()
    await tick()
    expect(controller.lexicon.getSnapshot().get('/')).toEqual(['commit-helper'])
    expect(controller.menu.getSnapshot().groups[0]?.items).toEqual([{ name: 'commit-helper' }])
    expect(seen).toEqual([1])
    controller.dispose()
    expect(notify).toBeUndefined()
  })

  it('a source registered after scope birth is warmed and folded into the live lexicon', () => {
    const { controller, sources } = controllerBench([])
    expect(controller.lexicon.getSnapshot().size).toBe(0)
    const warm = vi.fn()
    const late: InputTriggerSource = {
      trigger: '/',
      name: 'late',
      candidates: () => Promise.resolve([]),
      onPick: () => undefined,
      warm,
      lexicon: () => ['fresh'],
    }
    sources.push(late)
    controller.sourceAdded(late)
    expect(warm).toHaveBeenCalledWith({ sessionId: sid('a') })
    expect(controller.lexicon.getSnapshot().get('/')).toEqual(['fresh'])
  })

  it('a removed source leaves the aggregated lexicon', () => {
    const src = lexSource('/', 'skill', ['gone'])
    const { controller, sources } = controllerBench([src])
    expect(controller.lexicon.getSnapshot().get('/')).toEqual(['gone'])
    sources.splice(sources.indexOf(src), 1)
    controller.sourceRemoved(src)
    expect(controller.lexicon.getSnapshot().size).toBe(0)
  })
})

describe('arbitrate', () => {
  async function menuBench() {
    const cmd = readySource('/', 'command', [{ name: 'goal' }, { name: 'plan' }], () => undefined)
    const { controller } = controllerBench([cmd.source])
    controller.track('/g', 2, { tier: 'plain' }, 1)
    await tick()
    return { controller, cmd }
  }

  it('up/down move the highlight and are consumed', async () => {
    const { controller } = await menuBench()
    expect(controller.arbitrate('down', false)).toBe('consumed')
    expect(controller.menu.getSnapshot().highlight).toEqual({ source: 'command', index: 1 })
    expect(controller.arbitrate('up', false)).toBe('consumed')
    expect(controller.menu.getSnapshot().highlight).toEqual({ source: 'command', index: 0 })
  })

  it('hover parks the shared highlight; disposed controllers ignore it', async () => {
    const { controller } = await menuBench()
    controller.hover('command', 1)
    expect(controller.menu.getSnapshot().highlight).toEqual({ source: 'command', index: 1 })
    // Keyboard keeps moving from the parked spot: last input wins.
    expect(controller.arbitrate('up', false)).toBe('consumed')
    expect(controller.menu.getSnapshot().highlight).toEqual({ source: 'command', index: 0 })
    controller.dispose()
    controller.hover('command', 1)
    expect(controller.menu.getSnapshot().highlight).toBeNull()
  })

  it('enter picks the highlight through the pipeline', async () => {
    const { controller, cmd } = await menuBench()
    expect(controller.arbitrate('enter', false)).toBe('pick-highlighted')
    expect(cmd.picks[0]!.candidate.name).toBe('goal')
    expect(controller.menu.getSnapshot().open).toBe(false)
  })

  it('escape and shift+tab leave without picking, and the exit sticks', async () => {
    const { controller, cmd } = await menuBench()
    expect(controller.arbitrate('escape', false)).toBe('consumed')
    expect(cmd.picks).toHaveLength(0)
    expect(controller.menu.getSnapshot().open).toBe(false)

    // Restoring the caret re-tracks the same hit: the exit holds.
    controller.track('/g', 2, { tier: 'plain' }, 1)
    await tick()
    expect(controller.menu.getSnapshot().open).toBe(false)
    controller.track('/go', 3, { tier: 'plain' }, 2)
    await tick()
    expect(controller.menu.getSnapshot().open).toBe(true)

    // Shift+Tab is the same exit.
    expect(controller.arbitrate('tabBack', false)).toBe('consumed')
    expect(cmd.picks).toHaveLength(0)
    expect(controller.menu.getSnapshot().open).toBe(false)
  })

  it('escape and shift+tab do not drill a drillable highlight', async () => {
    const drillable = readySource('/', 'command', [{ name: 'src', drill: true }], () => undefined)
    const { controller } = controllerBench([drillable.source])
    controller.track('/s', 2, { tier: 'plain' }, 1)
    await tick()
    expect(controller.arbitrate('escape', false)).toBe('consumed')
    controller.track('/sr', 3, { tier: 'plain' }, 1)
    await tick()
    expect(controller.arbitrate('tabBack', false)).toBe('consumed')
    expect(drillable.picks).toHaveLength(0)
  })

  it('a launcher-opened menu survives the track its own focus produces', async () => {
    const { controller } = await menuBench()
    controller.toggleSource('command', {
      trigger: '/', query: '', quoted: false, position: 'leading',
      span: { start: 0, end: 0, draftRev: 0 },
    })
    expect(controller.menu.getSnapshot().open).toBe(true)

    // Driving the menu with the keyboard focuses the editor, and Lexical's
    // deferred selection restore re-tracks an empty draft: the menu stays.
    controller.track('', 0, { tier: 'plain' }, 0)
    await tick()
    expect(controller.menu.getSnapshot().open).toBe(true)

    // Typing takes the ordinary path.
    controller.track('/g', 2, { tier: 'plain' }, 1)
    await tick()
    expect(controller.menu.getSnapshot().open).toBe(true)
    expect(controller.launcher.getSnapshot()).toBeNull()
  })

  it('a settled pick keeps its menu closed while the same hit re-tracks', async () => {
    const { controller } = await menuBench()
    expect(controller.arbitrate('enter', false)).toBe('pick-highlighted')

    // A settled command may open a surface of its own; when that closes and the
    // caret returns, the menu must not come back for the same token.
    controller.track('/g', 2, { tier: 'plain' }, 1)
    await tick()
    expect(controller.menu.getSnapshot().open).toBe(false)

    controller.track('/go', 3, { tier: 'plain' }, 2)
    await tick()
    expect(controller.menu.getSnapshot().open).toBe(true)
  })

  it('a pointer dismissal is sticky the same way, and leaving the token re-arms it', async () => {
    const { controller } = await menuBench()
    controller.dismiss()
    controller.track('/g', 2, { tier: 'plain' }, 1)
    await tick()
    expect(controller.menu.getSnapshot().open).toBe(false)

    controller.track('plain text', 10, { tier: 'plain' }, 2)
    controller.track('/g', 2, { tier: 'plain' }, 3)
    await tick()
    expect(controller.menu.getSnapshot().open).toBe(true)
  })

  it('tab drills into a drillable highlight and picks a plain completion', async () => {
    const drillable = readySource('/', 'command', [{ name: 'src', drill: true }, { name: 'plan' }], () => undefined)
    const { controller } = controllerBench([drillable.source])
    controller.track('/s', 2, { tier: 'plain' }, 1)
    await tick()
    expect(controller.arbitrate('tab', false)).toBe('consumed')
    expect(drillable.picks[0]!.action).toBe('drill')
    expect(drillable.picks[0]!.candidate.name).toBe('src')
    // Plain row (no drill flag): Tab settles the highlighted completion.
    controller.track('/s', 2, { tier: 'plain' }, 2)
    await tick()
    controller.arbitrate('down', false)
    expect(controller.arbitrate('tab', false)).toBe('pick-highlighted')
    expect(drillable.picks[1]!.action).toBe('pick')
    expect(drillable.picks[1]!.candidate.name).toBe('plan')
    expect(controller.menu.getSnapshot().open).toBe(false)
  })

  it('tab during a pending refinement is consumed: no pick, no focus traversal', async () => {
    const picks: string[] = []
    const cmd = deferredSource('/', 'command', {
      onPick: (pick) => { picks.push(pick.candidate.name); return undefined },
    })
    const { controller } = controllerBench([cmd.source])
    controller.track('/g', 2, { tier: 'plain' }, 1)
    cmd.pending[0]!.resolve([{ name: 'goal' }, { name: 'plan' }])
    await tick()
    expect(controller.menu.getSnapshot().highlight).toEqual({ source: 'command', index: 0 })
    // Refinement: previous rows and highlight stay visible while the fetch pends.
    controller.track('/go', 3, { tier: 'plain' }, 2)
    expect(controller.menu.getSnapshot().highlight).toEqual({ source: 'command', index: 0 })
    expect(controller.arbitrate('tab', false)).toBe('consumed')
    expect(picks).toHaveLength(0)
    expect(controller.menu.getSnapshot().open).toBe(true)
    // Settled: the same gesture settles the highlighted completion.
    cmd.pending[1]!.resolve([{ name: 'goal' }])
    await tick()
    expect(controller.arbitrate('tab', false)).toBe('pick-highlighted')
    expect(picks).toEqual(['goal'])
  })

  it('a settling pick reports the pick action', async () => {
    const { controller, cmd } = await menuBench()
    controller.arbitrate('enter', false)
    expect(cmd.picks[0]!.action).toBe('pick')
  })

  it('IME composition passes every key untouched', async () => {
    const { controller } = await menuBench()
    for (const key of ['up', 'down', 'enter', 'escape', 'tab'] as const) {
      expect(controller.arbitrate(key, true)).toBe('pass')
    }
    expect(controller.menu.getSnapshot().open).toBe(true)
  })

  it('closed menu passes; an open menu without a highlight passes picking keys', () => {
    const cmd = deferredSource('/', 'command')
    const { controller } = controllerBench([cmd.source])
    expect(controller.arbitrate('enter', false)).toBe('pass')
    expect(controller.arbitrate('tab', false)).toBe('pass')
    // Open with the only group still pending: nothing to pick yet.
    controller.track('/g', 2, { tier: 'plain' }, 1)
    expect(controller.arbitrate('enter', false)).toBe('pass')
    expect(controller.arbitrate('tab', false)).toBe('pass')
  })

  it('enter during a pending refinement is consumed: no pick, no submit fallthrough', async () => {
    const picks: string[] = []
    const cmd = deferredSource('/', 'command', {
      onPick: (pick) => { picks.push(pick.candidate.name); return undefined },
    })
    const { controller } = controllerBench([cmd.source])
    controller.track('/g', 2, { tier: 'plain' }, 1)
    cmd.pending[0]!.resolve([{ name: 'goal' }, { name: 'plan' }])
    await tick()
    expect(controller.menu.getSnapshot().highlight).toEqual({ source: 'command', index: 0 })
    // Refinement: previous rows and highlight stay visible while the fetch pends.
    controller.track('/go', 3, { tier: 'plain' }, 2)
    expect(controller.menu.getSnapshot().highlight).toEqual({ source: 'command', index: 0 })
    expect(controller.arbitrate('enter', false)).toBe('consumed')
    expect(picks).toHaveLength(0)
    expect(controller.menu.getSnapshot().open).toBe(true)
    // Settled: the same gesture picks again.
    cmd.pending[1]!.resolve([{ name: 'goal' }])
    await tick()
    expect(controller.arbitrate('enter', false)).toBe('pick-highlighted')
    expect(picks).toEqual(['goal'])
  })
})

describe('onSpace', () => {
  function spaceSource(name: string, answer: PickOutcome, calls: string[]): InputTriggerSource {
    return {
      trigger: '/',
      name,
      candidates: () => Promise.resolve([]),
      onPick: () => undefined,
      matchSpace: (_session, token) => {
        calls.push(`${name}:${token}`)
        return answer
      },
    }
  }

  it('polls matchSpace in registration order; the first non-undefined wins and true = applied', () => {
    const calls: string[] = []
    const claim = claimOf('/goal ')
    const { controller, actx } = controllerBench([
      // Hook-less source: never polled, so it must not shadow the order below.
      { trigger: '/', name: 'nohook', candidates: () => Promise.resolve([]), onPick: () => undefined },
      spaceSource('first', undefined, calls),
      spaceSource('second', { claim }, calls),
      spaceSource('third', { claim: claimOf('/x ') }, calls),
    ])
    const begins: BeginCommandRequest[] = []
    actx.on('slash/input-begin-command', (req) => {
      begins.push(req)
      return true
    })
    controller.track('/goal', 5, { tier: 'plain' }, 1)
    expect(controller.onSpace()).toBe(true)
    expect(calls).toEqual(['first:/goal', 'second:/goal'])
    expect(begins).toEqual([{ claim, span: { start: 0, end: 5, draftRev: 1 } }])
  })

  it('answers false when the input declines the claim; handled outcomes are true without a dispatch', () => {
    const calls: string[] = []
    const declined = controllerBench([spaceSource('command', { claim: claimOf('/goal ') }, calls)])
    declined.actx.on('slash/input-begin-command', () => undefined)
    declined.controller.track('/goal', 5, { tier: 'plain' }, 1)
    expect(declined.controller.onSpace()).toBe(false)

    const handled = controllerBench([spaceSource('command', 'handled', calls)])
    const begins: BeginCommandRequest[] = []
    handled.actx.on('slash/input-begin-command', (req) => {
      begins.push(req)
      return true
    })
    handled.controller.track('/goal', 5, { tier: 'plain' }, 1)
    expect(handled.controller.onSpace()).toBe(true)
    expect(begins).toHaveLength(0)
  })

  it('answers false off a non-leading hit or with no tracked hit', () => {
    const calls: string[] = []
    const { controller } = controllerBench([spaceSource('command', { claim: claimOf('/goal ') }, calls)])
    expect(controller.onSpace()).toBe(false)

    controller.track('say /goal', 9, { tier: 'plain' }, 1)
    expect(controller.onSpace()).toBe(false)
    expect(calls).toEqual([])
  })
})

describe('adjudicate', () => {
  const enterSource = (
    trigger: TriggerChar, name: string,
    matchEnter?: InputTriggerSource['matchEnter'],
  ): InputTriggerSource => ({
    trigger,
    name,
    candidates: () => Promise.resolve([]),
    onPick: () => undefined,
    ...(matchEnter !== undefined ? { matchEnter } : {}),
  })

  it('polls matchEnter in registration order with the projection and full line; first non-undefined wins', async () => {
    const calls: string[] = []
    const claim = claimOf('/goal ')
    const { controller } = controllerBench([
      enterSource('/', 'silent'),
      enterSource('/', 'first', (session, line) => {
        expect(session).toEqual({ sessionId: sid('a') })
        calls.push(`first:${line}`)
        return Promise.resolve(undefined)
      }),
      enterSource('/', 'second', (_session, line) => {
        calls.push(`second:${line}`)
        return Promise.resolve({ claim })
      }),
      enterSource('/', 'third', () => {
        calls.push('third')
        return Promise.resolve('handled')
      }),
    ])
    const result = await controller.adjudicate('/goal make it fast', new AbortController().signal, { attachments: 0 })
    expect(result).toEqual({ claim })
    expect(calls).toEqual(['first:/goal make it fast', 'second:/goal make it fast'])
  })

  it('skips sources of another trigger; all-undefined answers undefined', async () => {
    const atHook = vi.fn(() => Promise.resolve('handled' as const))
    const { controller } = controllerBench([
      enterSource('@', 'subagent', atHook),
      enterSource('/', 'command', () => Promise.resolve(undefined)),
    ])
    await expect(controller.adjudicate('/xyz', new AbortController().signal, { attachments: 0 })).resolves.toBeUndefined()
    expect(atHook).not.toHaveBeenCalled()
  })

  it('forwards the caller envelope to every polled matchEnter unchanged', async () => {
    const envelopes: unknown[] = []
    const { controller } = controllerBench([
      enterSource('/', 'first', (_session, _line, _signal, envelope) => {
        envelopes.push(envelope)
        return Promise.resolve(undefined)
      }),
      enterSource('/', 'second', (_session, _line, _signal, envelope) => {
        envelopes.push(envelope)
        return Promise.resolve('handled')
      }),
    ])
    const envelope = { attachments: 2 }
    await controller.adjudicate('/goal', new AbortController().signal, envelope)
    expect(envelopes).toEqual([envelope, envelope])
    expect(envelopes[0]).toBe(envelope)
  })

  it('a rejecting source rejects the whole adjudication', async () => {
    const { controller } = controllerBench([
      enterSource('/', 'command', () => Promise.reject(new Error('warmup failed'))),
      enterSource('/', 'late', () => Promise.resolve('handled')),
    ])
    await expect(controller.adjudicate('/goal x', new AbortController().signal, { attachments: 0 }))
      .rejects.toThrow('warmup failed')
  })

  it('an aborted attempt signal stops the poll', async () => {
    const hook = vi.fn(() => Promise.resolve(undefined))
    const { controller } = controllerBench([enterSource('/', 'command', hook)])
    const abort = new AbortController()
    abort.abort(new Error('attempt released'))
    await expect(controller.adjudicate('/goal', abort.signal, { attachments: 0 })).rejects.toThrow('attempt released')
    expect(hook).not.toHaveBeenCalled()
  })
})

describe('resolveClaim', () => {
  const claimSource = (
    trigger: TriggerChar, name: string,
    matchClaim?: InputTriggerSource['matchClaim'],
  ): InputTriggerSource => ({
    trigger,
    name,
    candidates: () => Promise.resolve([]),
    onPick: () => undefined,
    ...(matchClaim !== undefined ? { matchClaim } : {}),
  })

  it('polls matchClaim in registration order with the projection and token; the first claim wins', async () => {
    const calls: string[] = []
    const claim = claimOf('/goal ')
    const signal = new AbortController().signal
    const atHook = vi.fn(() => Promise.resolve(claimOf('@goal ')))
    const { controller } = controllerBench([
      claimSource('@', 'subagent', atHook),
      claimSource('/', 'silent'),
      claimSource('/', 'first', (session, token, received) => {
        expect(session).toEqual({ sessionId: sid('a') })
        expect(received).toBe(signal)
        calls.push(`first:${token}`)
        return Promise.resolve(undefined)
      }),
      claimSource('/', 'second', (_session, token) => {
        calls.push(`second:${token}`)
        return Promise.resolve(claim)
      }),
      claimSource('/', 'third', () => {
        calls.push('third')
        return Promise.resolve(claimOf('/plan '))
      }),
    ])
    await expect(controller.resolveClaim('/goal', signal)).resolves.toBe(claim)
    expect(calls).toEqual(['first:/goal', 'second:/goal'])
    expect(atHook).not.toHaveBeenCalled()
  })

  it('answers undefined when no source claims the token', async () => {
    const { controller } = controllerBench([claimSource('/', 'command', () => Promise.resolve(undefined))])
    await expect(controller.resolveClaim('/xyz', new AbortController().signal)).resolves.toBeUndefined()
  })

  it('a rejecting source rejects the whole resolution', async () => {
    const { controller } = controllerBench([
      claimSource('/', 'command', () => Promise.reject(new Error('warmup failed'))),
      claimSource('/', 'late', () => Promise.resolve(claimOf('/goal '))),
    ])
    await expect(controller.resolveClaim('/goal', new AbortController().signal)).rejects.toThrow('warmup failed')
  })

  it.each([
    { name: 'its own reason', reason: new Error('restore superseded'), message: 'restore superseded' },
    { name: 'a fallback error for a non-error reason', reason: 'superseded', message: 'command restore aborted' },
  ])('an aborted restore stops the poll with $name', async ({ reason, message }) => {
    const hook = vi.fn(() => Promise.resolve(claimOf('/goal ')))
    const { controller } = controllerBench([claimSource('/', 'command', hook)])
    const abort = new AbortController()
    abort.abort(reason)
    await expect(controller.resolveClaim('/goal', abort.signal)).rejects.toThrow(message)
    expect(hook).not.toHaveBeenCalled()
  })
})

describe('reference activation', () => {
  it('routes chips by owner and text by the live lexicon without picking or serializing', () => {
    const openReference = vi.fn(() => true)
    const lexicon = vi.fn(() => ['review'])
    const skill = deferredSource('/', 'skill', { lexicon, openReference }).source
    const inert = deferredSource('/', 'inert', { lexicon }).source
    const { controller, sources } = controllerBench([inert, skill])
    expect(controller.openReference(undefined, { ref: '/unknown' })).toBe(false)
    expect(controller.openReference('missing', { ref: '/review' })).toBe(false)
    expect(controller.openReference(undefined, { ref: '/review' })).toBe(true)
    expect(openReference).toHaveBeenCalledWith({ sessionId: sid('a') }, { ref: '/review' })
    expect(controller.openReference('skill', { ref: 'opaque', appearance: 'file' })).toBe(true)
    lexicon.mockReturnValue([])
    expect(controller.openReference(undefined, { ref: '/review' })).toBe(false)
    openReference.mockReturnValue(false)
    expect(controller.openReference('skill', { ref: 'opaque' })).toBe(false)
    sources.splice(0)
    expect(controller.openReference('skill', { ref: '/review' })).toBe(false)
    controller.dispose()
    expect(controller.openReference('skill', { ref: '/review' })).toBe(false)
  })
})

describe('open: a separate menu engine for a second input box', () => {
  const PLAIN: TriggerGuard = { tier: 'plain' }
  const REFERENCE: ReferenceInsert = { source: 'skill', ref: 'x', label: 'x', clipboardText: '/x' }
  /** One pick outcome of each kind, with the scoped input event the session's own composer hears for it. */
  const OUTCOMES = [
    { kind: 'text', event: 'insert-text', outcome: { text: '/goal ' } },
    { kind: 'insert', event: 'insert-reference', outcome: { insert: REFERENCE } },
    { kind: 'claim', event: 'begin-command', outcome: { claim: claimOf('/goal ') } },
  ] as const satisfies ReadonlyArray<{ kind: string; event: string; outcome: PickOutcome }>

  /** What a box's `onOutcome` receives; it answers `applied`. */
  function outcomes(applied = true) {
    const results: InputTriggerBoxResult[] = []
    return {
      results,
      onOutcome: (result: InputTriggerBoxResult) => {
        results.push(result)
        return applied
      },
    }
  }

  /** One listener per scoped input event: what the session's own composer would hear. */
  function sessionEvents(actx: Context): string[] {
    const heard: string[] = []
    actx.on('slash/input-begin-command', () => { heard.push('begin-command'); return true })
    actx.on('slash/input-insert-reference', () => { heard.push('insert-reference'); return true })
    actx.on('slash/input-consume-token', () => { heard.push('consume-token'); return true })
    actx.on('slash/input-insert-text', () => { heard.push('insert-text'); return true })
    return heard
  }

  /** A controller built the way `open` builds a box's engine, for the paths the box face does not expose. */
  function boxControllerBench(sources: InputTriggerSource[], box: InputTriggerControllerBox) {
    const root = new Context()
    const scope = createScope(root, sid('a'))
    const roster: SourceRoster = {
      sources: trigger => sources.filter(s => s.trigger === trigger),
      all: () => sources,
    }
    const controller = new InputTriggerController({ actx: scope.ctx, sessionId: sid('a'), roster, box })
    return { actx: scope.ctx, controller }
  }

  /** The row names one source's menu group holds right now. */
  const rowNames = (box: Pick<InputTriggerBox, 'menu'>, source: string) =>
    box.menu.getSnapshot().groups.find(g => g.source === source)?.items.map(item => item.name)

  describe('a: sources and language reach every live controller, boxes included', () => {
    it('a source registered after the box opened answers in the box and in the session\'s own controller', async () => {
      const { inputTriggers, mint } = await serviceBench()
      const a = mint('a')
      const box = inputTriggers.open({ sessionCtx: a.actx, sources: ['skill'], onOutcome: outcomes().onOutcome })
      const own = inputTriggers.sessionOf(a.actx)
      const subscribeLexicon = vi.fn(() => () => {})
      inputTriggers.registerSource({
        ...readySource('/', 'skill', [{ name: 'plan' }]).source, lexicon: () => ['plan'], subscribeLexicon,
      })
      // Each live controller takes the new source into its lexicon.
      expect(subscribeLexicon).toHaveBeenCalledTimes(2)

      box.track('/p', 2, PLAIN, 1)
      own.track('/p', 2, PLAIN, 1)
      await tick()
      expect(rowNames(box, 'skill')).toEqual(['plan'])
      expect(rowNames(own, 'skill')).toEqual(['plan'])
    })

    it('a source removed while the menu is open drops its group in the box and in the session\'s own controller', async () => {
      const { inputTriggers, mint } = await serviceBench()
      const a = mint('a')
      inputTriggers.registerSource(readySource('/', 'skill', [{ name: 'plan' }]).source)
      const disposeLate = inputTriggers.registerSource(deferredSource('/', 'late').source)
      const box = inputTriggers.open({ sessionCtx: a.actx, sources: ['skill', 'late'], onOutcome: outcomes().onOutcome })
      const own = inputTriggers.sessionOf(a.actx)

      box.track('/p', 2, PLAIN, 1)
      own.track('/p', 2, PLAIN, 1)
      await tick()
      expect(box.menu.getSnapshot().groups.map(g => g.source)).toEqual(['skill', 'late'])
      expect(own.menu.getSnapshot().groups.map(g => g.source)).toEqual(['skill', 'late'])
      disposeLate()
      expect(box.menu.getSnapshot().groups.map(g => g.source)).toEqual(['skill'])
      expect(own.menu.getSnapshot().groups.map(g => g.source)).toEqual(['skill'])
    })

    it('a language change makes the open menu of a box and of the session\'s own controller ask again', async () => {
      const { root, inputTriggers, mint } = await serviceBench()
      const a = mint('a')
      let locale = 'en'
      const candidates = vi.fn(() => Promise.resolve([{ name: 'compact', description: locale }]))
      inputTriggers.registerSource({ trigger: '/', name: 'command', candidates, onPick: () => undefined })
      const box = inputTriggers.open({ sessionCtx: a.actx, sources: ['command'], onOutcome: outcomes().onOutcome })
      const own = inputTriggers.sessionOf(a.actx)
      box.track('/c', 2, PLAIN, 1)
      own.track('/c', 2, PLAIN, 1)
      await tick()
      expect(candidates).toHaveBeenCalledTimes(2)

      locale = 'zh'
      root.emit('locale/change', { active: 'zh', locales: [], revision: 1 } as LocaleSnapshot)
      await tick()
      expect(candidates).toHaveBeenCalledTimes(4)
      expect(box.menu.getSnapshot().groups[0]!.items).toEqual([{ name: 'compact', description: 'zh' }])
      expect(own.menu.getSnapshot().groups[0]!.items).toEqual([{ name: 'compact', description: 'zh' }])
    })
  })

  describe('b: one cleanup, used by dispose() and by the end of the session scope', () => {
    const orders: ReadonlyArray<[string, (box: InputTriggerBox, end: () => Promise<void>) => Promise<void>]> = [
      ['dispose() twice', async (box) => { box.dispose(); box.dispose() }],
      ['the scope end alone', async (_box, end) => { await end() }],
      ['dispose() then the scope end', async (box, end) => { box.dispose(); await end() }],
      ['the scope end then dispose()', async (box, end) => { await end(); box.dispose() }],
    ]

    it.each(orders)('%s: no error, menu closed, open list aborted, late answer ignored, sources no longer heard', async (_name, run) => {
      const { inputTriggers, mint } = await serviceBench()
      const a = mint('a')
      const skill = deferredSource('/', 'skill')
      inputTriggers.registerSource(skill.source)
      const box = inputTriggers.open({ sessionCtx: a.actx, sources: ['skill', 'rolled'], onOutcome: outcomes().onOutcome })
      box.track('/p', 2, PLAIN, 1)
      expect(box.menu.getSnapshot().open).toBe(true)

      await expect(run(box, () => a.fiber.dispose())).resolves.toBeUndefined()
      expect(box.menu.getSnapshot().open).toBe(false)
      expect(skill.pending[0]!.signal.aborted).toBe(true)
      skill.pending[0]!.resolve([{ name: 'plan' }])
      await tick()
      expect(box.menu.getSnapshot().open).toBe(false)

      const subscribeLexicon = vi.fn(() => () => {})
      inputTriggers.registerSource(deferredSource('/', 'rolled', { lexicon: () => ['x'], subscribeLexicon }).source)
      expect(subscribeLexicon).not.toHaveBeenCalled()
    })
  })

  describe('c: a pick reaches onOutcome and sends none of the scoped input events', () => {
    type Path = 'click' | 'enter' | 'tab' | 'folder trail' | 'space'
    const PATHS: readonly Path[] = ['click', 'enter', 'tab', 'folder trail', 'space']

    /** Track `/goal`, then pick it the given way; returns what the session's composer heard and what the box got. */
    async function drive(path: Path, outcome: PickOutcome, boxed: boolean) {
      const results = outcomes()
      const source: InputTriggerSource = {
        trigger: '/',
        name: 'command',
        candidates: () => Promise.resolve([{ name: 'goal' }]),
        onPick: () => outcome,
        matchSpace: () => outcome,
      }
      const { actx, controller } = boxed
        ? boxControllerBench([source], { sources: ['command'], rowsOnly: [], onOutcome: results.onOutcome })
        : controllerBench([source])
      const heard = sessionEvents(actx)
      controller.track('/goal', 5, PLAIN, 1)
      await tick()
      if (path === 'click') controller.pick('command', 0)
      else if (path === 'enter') expect(controller.arbitrate('enter', false)).toBe('pick-highlighted')
      else if (path === 'tab') expect(controller.arbitrate('tab', false)).toBe('pick-highlighted')
      else if (path === 'folder trail') controller.pick('command', 0, 'drill')
      else expect(controller.onSpace()).toBe(true)
      return { heard, results: results.results }
    }

    it.each(PATHS)('by %s: onOutcome once for a text, an insert and a claim; zero events', async (path) => {
      for (const { kind, outcome } of OUTCOMES) {
        const { heard, results } = await drive(path, outcome, true)
        expect(heard, kind).toEqual([])
        expect(results, kind).toEqual([{
          kind: 'outcome', source: 'command', span: { start: 0, end: 5, draftRev: 1 }, outcome,
        }])
      }
    })

    it('without a box every path still sends its one scoped event, as today', async () => {
      for (const path of PATHS) {
        for (const { kind, event, outcome } of OUTCOMES) {
          const { heard } = await drive(path, outcome, false)
          expect(heard, `${path} ${kind}`).toEqual([event])
        }
      }
    })
  })

  describe('d: a source that answers "handled" acted on the session, not on the box', () => {
    it('without rowsOnly the source runs once, onOutcome is never called, the menu closes and no event is sent', async () => {
      const { inputTriggers, mint } = await serviceBench()
      const a = mint('a')
      const heard = sessionEvents(a.actx)
      const command = readySource('/', 'command', [{ name: 'plan' }], () => 'handled')
      inputTriggers.registerSource(command.source)
      const results = outcomes()
      const box = inputTriggers.open({ sessionCtx: a.actx, sources: ['command'], onOutcome: results.onOutcome })
      box.track('/p', 2, PLAIN, 1)
      await tick()
      box.pick('command', 0)
      expect(command.picks).toHaveLength(1)
      expect(results.results).toHaveLength(0)
      expect(heard).toEqual([])
      expect(box.menu.getSnapshot().open).toBe(false)
    })

    it('with rowsOnly onPick is never called and the row is handed back once', async () => {
      const { inputTriggers, mint } = await serviceBench()
      const a = mint('a')
      const command = readySource('/', 'command', [{ name: 'plan' }], () => 'handled')
      inputTriggers.registerSource(command.source)
      const results = outcomes()
      const box = inputTriggers.open({
        sessionCtx: a.actx, sources: ['command'], rowsOnly: ['command'], onOutcome: results.onOutcome,
      })
      box.track('/p', 2, PLAIN, 1)
      await tick()
      box.pick('command', 0)
      expect(command.picks).toHaveLength(0)
      expect(results.results).toEqual([{
        kind: 'row', source: 'command', span: { start: 0, end: 2, draftRev: 1 }, candidate: { name: 'plan' },
      }])
      expect(box.menu.getSnapshot().open).toBe(false)
    })
  })

  describe('e: opening a box never warms a source', () => {
    it('the session\'s own controller and two boxes warm each source once, also one added later', async () => {
      const { inputTriggers, mint } = await serviceBench()
      const a = mint('a')
      const skill = deferredSource('/', 'skill')
      inputTriggers.registerSource(skill.source)
      inputTriggers.sessionOf(a.actx)
      inputTriggers.open({ sessionCtx: a.actx, sources: ['skill', 'reference'], onOutcome: outcomes().onOutcome })
      inputTriggers.open({ sessionCtx: a.actx, sources: ['skill', 'reference'], onOutcome: outcomes().onOutcome })
      const reference = deferredSource('@', 'reference')
      inputTriggers.registerSource(reference.source)
      expect(skill.warm).toHaveBeenCalledExactlyOnceWith({ sessionId: sid('a') })
      expect(reference.warm).toHaveBeenCalledExactlyOnceWith({ sessionId: sid('a') })
    })
  })

  describe('f: sessionOf keeps its lookup, lifetime and warm', () => {
    it('with nobody opening, the same controller comes back and each source warms once', async () => {
      const { inputTriggers, mint } = await serviceBench()
      const skill = deferredSource('/', 'skill')
      inputTriggers.registerSource(skill.source)
      const a = mint('a')
      const first = inputTriggers.sessionOf(a.actx)
      expect(inputTriggers.sessionOf(a.actx)).toBe(first)
      expect(skill.warm).toHaveBeenCalledTimes(1)
    })

    it('open alone creates no session controller; sessionOf after it gives a new, separate one, warmed once', async () => {
      const { inputTriggers, mint } = await serviceBench()
      const skill = deferredSource('/', 'skill')
      inputTriggers.registerSource(skill.source)
      const a = mint('a')
      const box = inputTriggers.open({ sessionCtx: a.actx, sources: ['skill'], onOutcome: outcomes().onOutcome })
      expect(skill.warm).not.toHaveBeenCalled()

      const own = inputTriggers.sessionOf(a.actx)
      expect(own.menu).not.toBe(box.menu)
      expect(inputTriggers.sessionOf(a.actx)).toBe(own)
      expect(skill.warm).toHaveBeenCalledTimes(1)
    })

    it('open throws the same error as sessionOf off an unscoped context', async () => {
      const { root, inputTriggers } = await serviceBench()
      expect(() => inputTriggers.open({ sessionCtx: root, sources: [], onOutcome: () => true }))
        .toThrow('slash.sessionOf requires a retained Session scope')
    })
  })

  describe('behaviour of the box beside the session\'s own controller', () => {
    function skillBench() {
      return serviceBench().then((bench) => {
        const skill = readySource('/', 'skill', [{ name: 'plan' }, { name: 'ship' }], () => ({ text: '/plan ' }))
        bench.inputTriggers.registerSource(skill.source)
        return { ...bench, skill }
      })
    }

    it('two boxes and sessionOf on one session are three controllers, each with its own word, highlight and closed state', async () => {
      const { inputTriggers, mint } = await skillBench()
      const a = mint('a')
      const own = inputTriggers.sessionOf(a.actx)
      const first = inputTriggers.open({ sessionCtx: a.actx, sources: ['skill'], onOutcome: outcomes().onOutcome })
      const second = inputTriggers.open({ sessionCtx: a.actx, sources: ['skill'], onOutcome: outcomes().onOutcome })
      expect(new Set([own.menu, first.menu, second.menu]).size).toBe(3)

      own.track('/p', 2, PLAIN, 1)
      first.track('/s', 2, PLAIN, 1)
      second.track('/', 1, PLAIN, 1)
      await tick()
      expect([own, first, second].map(c => c.menu.getSnapshot().hit?.query)).toEqual(['p', 's', ''])

      first.hover('skill', 1)
      expect(first.menu.getSnapshot().highlight).toEqual({ source: 'skill', index: 1 })
      expect(own.menu.getSnapshot().highlight).toEqual({ source: 'skill', index: 0 })

      expect(first.arbitrate('escape', false)).toBe('consumed')
      expect(first.menu.getSnapshot().open).toBe(false)
      expect(own.menu.getSnapshot().open).toBe(true)
      expect(second.menu.getSnapshot().open).toBe(true)
      second.track('/s', 2, PLAIN, 1)
      expect(second.menu.getSnapshot().open).toBe(true)
    })

    it.each([
      ['the box tracks first, then the session\'s own controller', 'box first'],
      ['the session\'s own controller tracks first, then the box', 'own first'],
    ] as const)('%s, then the box picks: onOutcome runs once and the session hears nothing', async (_name, order) => {
      const { inputTriggers, mint } = await skillBench()
      const a = mint('a')
      const heard = sessionEvents(a.actx)
      const own = inputTriggers.sessionOf(a.actx)
      const results = outcomes()
      const box = inputTriggers.open({ sessionCtx: a.actx, sources: ['skill'], onOutcome: results.onOutcome })
      if (order === 'box first') {
        box.track('/p', 2, PLAIN, 1)
        own.track('/p', 2, PLAIN, 1)
      } else {
        own.track('/p', 2, PLAIN, 1)
        box.track('/p', 2, PLAIN, 1)
      }
      await tick()

      box.pick('skill', 0)
      expect(results.results).toHaveLength(1)
      expect(heard).toEqual([])
      expect(own.menu.getSnapshot().open).toBe(true)

      own.pick('skill', 0)
      expect(heard).toEqual(['insert-text'])
      expect(results.results).toHaveLength(1)
    })

    it('a rowsOnly source hands the highlighted row back on Enter and its onPick is never called', async () => {
      const { inputTriggers, mint, skill } = await skillBench()
      const a = mint('a')
      const results = outcomes()
      const box = inputTriggers.open({
        sessionCtx: a.actx, sources: ['skill'], rowsOnly: ['skill'], onOutcome: results.onOutcome,
      })
      box.track('/s', 2, PLAIN, 1)
      await tick()
      box.hover('skill', 1)
      expect(box.arbitrate('enter', false)).toBe('pick-highlighted')
      expect(skill.picks).toHaveLength(0)
      expect(results.results).toMatchObject([{ kind: 'row', source: 'skill', candidate: { name: 'ship' } }])
    })

    it('filter drops rows before they settle: never highlighted, and a group left empty closes the menu', async () => {
      const { inputTriggers, mint } = await serviceBench()
      const a = mint('a')
      inputTriggers.registerSource(readySource('/', 'skill', [{ name: 'keep-a' }, { name: 'drop-b' }, { name: 'keep-c' }]).source)
      const own = inputTriggers.sessionOf(a.actx)
      const seen: Array<[string, string]> = []
      let dropAll = false
      const box = inputTriggers.open({
        sessionCtx: a.actx,
        sources: ['skill'],
        filter: (source, item) => {
          seen.push([source, item.name])
          return !dropAll && !item.name.startsWith('drop')
        },
        onOutcome: outcomes().onOutcome,
      })
      box.track('/k', 2, PLAIN, 1)
      own.track('/k', 2, PLAIN, 1)
      await tick()
      expect(rowNames(box, 'skill')).toEqual(['keep-a', 'keep-c'])
      expect(rowNames(own, 'skill')).toEqual(['keep-a', 'drop-b', 'keep-c'])
      expect(seen).toEqual([['skill', 'keep-a'], ['skill', 'drop-b'], ['skill', 'keep-c']])
      expect(box.arbitrate('down', false)).toBe('consumed')
      expect(box.menu.getSnapshot().highlight).toEqual({ source: 'skill', index: 1 })

      dropAll = true
      box.dismiss()
      box.track('/ke', 3, PLAIN, 2)
      await tick()
      expect(box.menu.getSnapshot().open).toBe(false)
    })

    describe('a folder step and the answer of onOutcome', () => {
      /** An `@` source whose pick drills into a folder, as the reference source does. */
      function folderSource(): InputTriggerSource {
        return {
          trigger: '@',
          name: 'reference',
          candidates: () => Promise.resolve([{ name: 'src', drill: true, value: 'src' }]),
          header: (_session, req) => (req.drilled
            ? req.query.split('/').filter(Boolean).map(label => ({ label, value: label }))
            : undefined),
          onPick: () => ({ text: '@src/', continue: true }),
        }
      }

      it.each([[false, 0], [true, 1]] as const)('onOutcome returning %s leaves %s crumb(s) in the folder trail', async (applied, crumbs) => {
        const { inputTriggers, mint } = await serviceBench()
        const a = mint('a')
        inputTriggers.registerSource(folderSource())
        const box = inputTriggers.open({ sessionCtx: a.actx, sources: ['reference'], onOutcome: outcomes(applied).onOutcome })
        box.track('@sr', 3, PLAIN, 1)
        await tick()
        box.pick('reference', 0, 'drill')
        box.track('@src/', 5, PLAIN, 2)
        await tick()
        expect(box.headers.getSnapshot().get('reference')?.length ?? 0).toBe(crumbs)
      })
    })

    it('dispose twice, session gone, source added after dispose: no error and no late answer', async () => {
      const { inputTriggers, mint } = await serviceBench()
      const a = mint('a')
      const skill = deferredSource('/', 'skill')
      inputTriggers.registerSource(skill.source)
      const results = outcomes()
      const box = inputTriggers.open({ sessionCtx: a.actx, sources: ['skill', 'late'], onOutcome: results.onOutcome })
      box.track('/p', 2, PLAIN, 1)
      const pending = skill.pending[0]!

      box.dispose()
      box.dispose()
      await a.fiber.dispose()
      const late = readySource('/', 'late', [{ name: 'x' }])
      expect(() => inputTriggers.registerSource(late.source)).not.toThrow()
      pending.resolve([{ name: 'plan' }])
      await tick()
      box.track('/l', 2, PLAIN, 2)
      box.pick('skill', 0)
      await tick()
      expect(box.menu.getSnapshot().open).toBe(false)
      expect(results.results).toHaveLength(0)
    })

    it('a source added later is asked only by a box that names it, and by the session\'s own controller', async () => {
      const { inputTriggers, mint } = await serviceBench()
      const a = mint('a')
      const own = inputTriggers.sessionOf(a.actx)
      const naming = inputTriggers.open({ sessionCtx: a.actx, sources: ['late'], onOutcome: outcomes().onOutcome })
      const other = inputTriggers.open({ sessionCtx: a.actx, sources: ['other'], onOutcome: outcomes().onOutcome })
      const candidates = vi.fn(() => Promise.resolve([{ name: 'x' }]))
      const subscribeLexicon = vi.fn(() => () => {})
      inputTriggers.registerSource({
        trigger: '/', name: 'late', candidates, onPick: () => undefined, lexicon: () => ['x'], subscribeLexicon,
      })
      expect(subscribeLexicon).toHaveBeenCalledTimes(2)

      naming.track('/x', 2, PLAIN, 1)
      other.track('/x', 2, PLAIN, 1)
      own.track('/x', 2, PLAIN, 1)
      await tick()
      expect(candidates).toHaveBeenCalledTimes(2)
      expect(naming.menu.getSnapshot().groups.map(g => g.source)).toEqual(['late'])
      expect(other.menu.getSnapshot().open).toBe(false)
      expect(own.menu.getSnapshot().groups.map(g => g.source)).toEqual(['late'])
    })

    it('a filter that throws is logged and fails its group: the menu is not left pending and later letters work', async () => {
      const { inputTriggers, mint } = await serviceBench()
      const a = mint('a')
      inputTriggers.registerSource(readySource('/', 'skill', [{ name: 'plan' }]).source)
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      let broken = true
      const box = inputTriggers.open({
        sessionCtx: a.actx,
        sources: ['skill'],
        filter: () => {
          if (broken) throw new Error('filter boom')
          return true
        },
        onOutcome: outcomes().onOutcome,
      })
      box.track('/p', 2, PLAIN, 1)
      await tick()
      expect(log.mock.calls[0]?.[0]).toBe('[ui-input-trigger] source "skill" filter failed:')
      expect(box.menu.getSnapshot().groups.some(g => g.status === 'pending')).toBe(false)
      expect(box.arbitrate('enter', false)).toBe('pass')

      broken = false
      box.track('/pl', 3, PLAIN, 2)
      await tick()
      expect(rowNames(box, 'skill')).toEqual(['plan'])
      expect(box.arbitrate('enter', false)).toBe('pick-highlighted')
      log.mockRestore()
    })

    it('a crumb pick reaches onOutcome, sends no session event, and asks the source with the drill action', async () => {
      const { inputTriggers, mint } = await serviceBench()
      const a = mint('a')
      const heard = sessionEvents(a.actx)
      const picks: InputTriggerPick[] = []
      inputTriggers.registerSource({
        trigger: '@',
        name: 'reference',
        candidates: () => Promise.resolve([{ name: 'src', drill: true, value: 'src' }]),
        header: (_session, req) => (req.drilled
          ? req.query.split('/').filter(Boolean).map(label => ({ label, value: label }))
          : undefined),
        onPick: (pick) => {
          picks.push(pick)
          return { text: `@${String(pick.candidate.value)}/`, continue: true }
        },
      })
      const results = outcomes()
      const box = inputTriggers.open({ sessionCtx: a.actx, sources: ['reference'], onOutcome: results.onOutcome })
      box.track('@sr', 3, PLAIN, 1)
      await tick()
      box.pick('reference', 0, 'drill')
      box.track('@src/lib/', 9, PLAIN, 2)
      await tick()
      expect(box.headers.getSnapshot().get('reference')?.map(crumb => crumb.label)).toEqual(['src', 'lib'])

      picks.length = 0
      results.results.length = 0
      box.pickCrumb('reference', 0)
      expect(picks).toHaveLength(1)
      expect(picks[0]).toMatchObject({ action: 'drill', candidate: { name: 'src', value: 'src' } })
      expect(results.results).toMatchObject([{
        kind: 'outcome', source: 'reference', outcome: { text: '@src/', continue: true },
      }])
      expect(heard).toEqual([])
    })

    it('a box opened while an unnamed source with a lexicon is registered does not subscribe to it', async () => {
      const { inputTriggers, mint } = await serviceBench()
      const a = mint('a')
      const subscribeLexicon = vi.fn(() => () => {})
      inputTriggers.registerSource(deferredSource('/', 'unnamed', { lexicon: () => ['x'], subscribeLexicon }).source)
      inputTriggers.open({ sessionCtx: a.actx, sources: ['skill'], onOutcome: outcomes().onOutcome })
      expect(subscribeLexicon).not.toHaveBeenCalled()

      inputTriggers.open({ sessionCtx: a.actx, sources: ['unnamed'], onOutcome: outcomes().onOutcome })
      expect(subscribeLexicon).toHaveBeenCalledTimes(1)
    })

    it('a scope that refuses the effect leaves nothing behind: no controller subscribed, none notified', async () => {
      const { inputTriggers, mint } = await serviceBench(true)
      const a = mint('a')
      const subscribeLexicon = vi.fn(() => () => {})
      const source = (name: string): InputTriggerSource =>
        deferredSource('/', name, { lexicon: () => ['x'], subscribeLexicon }).source
      inputTriggers.registerSource(source('skill'))
      await a.fiber.dispose()

      expect(() => inputTriggers.open({ sessionCtx: a.actx, sources: ['skill', 'later'], onOutcome: outcomes().onOutcome }))
        .toThrow()
      expect(subscribeLexicon).not.toHaveBeenCalled()
      inputTriggers.registerSource(source('later'))
      expect(subscribeLexicon).not.toHaveBeenCalled()
    })
  })
})
