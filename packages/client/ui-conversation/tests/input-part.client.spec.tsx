// @vitest-environment jsdom
/**
 * `conversation.input.part`: the permission control and the dock strip drawn by one Factory, so
 * another panel can draw them for a Session of its own. The first block holds what DSH's own box
 * did before the Factory existed (same markup, same nodes, same order, same props); the later
 * blocks hold what the Factory adds. Entries of other plugins are stood in for by probes that
 * register under the same slot names, order values and ids as the shipped plugins.
 */
import './control-row-dom.ts'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { useState, type ComponentType, type ReactNode } from 'react'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ISession } from '@deepseek-ai/dsh-api-session-controller/client'
import type { PropsRenderSlots, RenderFactorySlot, SessionAreaProps } from '@deepseek-ai/dsh-client-ui-slots'
import {
  SlotTestRuntime, usePinnedBrowserLanguages, stubConfigForm,
} from '@deepseek-ai/dsh-client-test-runtime'
import { apply as applyMenus, inject as injectMenus } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import { apply, inject, type ConversationInputPartProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InboxState } from '@deepseek-ai/dsh-agent/types'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { InputHub } from '../src/client/input/hub.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

// jsdom implements no Range geometry (Lexical's scroll-into-view measures the caret with one).
Range.prototype.getBoundingClientRect = () => ({
  top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}),
})

usePinnedBrowserLanguages('zh-CN')

const S1 = 's1' as SessionId
const S2 = 's2' as SessionId

/** jsdom has no ResizeObserver; the composer seat publishes its height through one. */
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  received.permission.length = 0
  received.dock.length = 0
})

/**
 * The composer region of the page as it was drawn before the Factory existed, recorded from the
 * parent commit with the probes below registered: dock strip above the card, permission control
 * in the tool row, no wrapper element beyond the two slot outlets.
 */
const BASELINE_MARKUP = '<div data-slot="conversation.composer" style="display: contents;"><div data-chain-overlay-fallback="conversation.composer" style="display: contents;"><div class="_composerStack_f1cc6e"><div data-slot="conversation.input.dock" style="display: contents;"><div data-probe="dock" data-id="early"></div><div data-probe="dock" data-session="s1"></div><div data-probe="dock" data-id="late"></div></div><div data-slot="conversation.composer.bar" style="display: contents;"><div class="_root_497bd7"><div tabindex="-1" class="_card_497bd7" data-composer-card="true"><div class="_overlayAnchor_497bd7" data-composer-overlay="true"><div data-slot="conversation.input.overlay" style="display: contents;"></div></div><div data-slot="conversation.input.attachments" style="display: contents;"></div><div class="_scroll_497bd7" data-input-scroll="true"><div class="_grow_497bd7"><div contenteditable="true" role="textbox" aria-multiline="true" data-composer-input="true" class="_input_497bd7" data-phase="plain" data-placeholder="发消息或创建任务, / 调用指令, @ 文件或对话" aria-label="发消息或创建任务, / 调用指令, @ 文件或对话" style="user-select: text; white-space: pre-wrap; word-break: break-word;" data-lexical-editor="true" autocapitalize="off"></div><div aria-hidden="true" class="_placeholder_497bd7" data-composer-placeholder="true">发消息或创建任务, / 调用指令, @ 文件或对话</div></div></div><div class="_row_497bd7"><div class="_tools_497bd7"><button type="button" class="_add_497bd7" aria-label="添加文件或调用指令" aria-haspopup="listbox" aria-expanded="false" disabled=""><svg width="14" height="14" data-icon="dsw-icon-plus-outline-medium" aria-hidden="true"><use href="#dsw-icon-plus-outline-medium"></use></svg></button><input type="file" multiple="" hidden=""><div class="_modes_497bd7"><div data-slot="conversation.input.permission" style="display: contents;"><button type="button" data-probe="permission">permission</button></div><div data-slot="conversation.input.plan" style="display: contents;"></div></div><div data-slot="conversation.input.left" style="display: contents;"></div></div><div class="_trailing_497bd7"><div class="_standardControls_497bd7"><div data-slot="conversation.input.right" style="display: contents;"></div><div data-slot="conversation.input.model" style="display: contents;"></div></div><div class="_activity_497bd7"><div data-slot="conversation.input.activity" style="display: contents;"></div></div><button type="button" class="_primary_497bd7" aria-label="发送消息" aria-busy="false" disabled=""><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8.3125 0.980183C8.66767 1.0531 8.97902 1.20418 9.2627 1.43233C9.48724 1.61297 9.73029 1.85793 9.97949 2.10714L14.707 6.83468L13.293 8.24874L9 3.95577V15.0417H7V3.95577L2.70703 8.24874L1.29297 6.83468L6.02051 2.10714C6.26971 1.85793 6.51277 1.61297 6.7373 1.43233C6.97662 1.23986 7.28445 1.04402 7.6875 0.980183C7.8973 0.947006 8.1031 0.95516 8.3125 0.980183Z" fill="currentColor"></path></svg></button></div></div></div><div class="_dock_497bd7" data-composer-dock="true"><div data-slot="conversation.composer.dock" style="display: contents;"></div></div></div></div></div></div></div>'

/** Prop names the shipped entries received before the Factory existed, recorded from the parent commit. */
const KIT_PROPS = [
  'children', 'inputActions', 'renderFactorySlot', 'sessionId', 'useAccess', 'useContextMenu', 'useConversation',
  'useInput', 'usePanelInfo', 'useProjection', 'useRemoteAccess', 'useSession', 'useSessionAccess',
  'useSessionRetainInfo', 'useSessionStatus', 'useSessions', 'useWorkspaces',
]
const PERMISSION_PROPS = [...KIT_PROPS, 'locked'].sort()
const DOCK_PROPS = [...KIT_PROPS, 'input', 'session'].sort()

function AppRoot({ renderSlot }: PropsRenderSlots<'main'>) {
  return (
    <>
      {renderSlot('main', {}, { entryKey: 'conversation' })}
      {renderSlot('main', {}, { entryKey: 'second' })}
      {renderSlot('main', {}, { entryKey: 'third' })}
    </>
  )
}

const LAYOUT_CHILDREN = { main: { kind: 'keyed', scope: 'root' } } as const

/** The props the probe entries received, by name, in render order. */
const received: { permission: string[][]; dock: string[][] } = { permission: [], dock: [] }

/** The permission entry of ui-permission-presets, as the page sees it: one button that follows `locked`. */
function PermissionProbe(props: { locked: boolean }) {
  received.permission.push(Object.keys(props).sort())
  return <button type="button" data-probe="permission" disabled={props.locked}>permission</button>
}

/** A dock entry that shows which Session it was drawn for. */
function SessionDockProbe(props: { session: { sessionId: string } }) {
  received.dock.push(Object.keys(props).sort())
  return <div data-probe="dock" data-session={props.session.sessionId} />
}

/** A dock entry that shows its own id. */
function dockProbe(id: string) {
  return function NamedDockProbe() {
    return <div data-probe="dock" data-id={id} />
  }
}

/** Entries of the shipped plugins by slot name, order and id; each waits for its slot's declaration. */
function shippedEntries(permission: ComponentType<never> = PermissionProbe as never) {
  return {
    inject: ['slots'],
    apply(ctx: ClientContext): void {
      // ui-permission-presets: the one permission control of a session.
      ctx.slots.inject('conversation.input.permission', () => ctx.slots.register(
        { name: 'conversation.input.permission' }, permission as never))
      // client-ui-forge (order 5), ui-goal (10), later-order plugins (30); the queue (20) and TodoPanel (0) ship inside ui-conversation.
      ctx.slots.inject('conversation.input.dock', function* () {
        yield ctx.slots.register({ name: 'conversation.input.dock', id: 'late', order: 30 }, dockProbe('late'))
        yield ctx.slots.register({ name: 'conversation.input.dock', id: 'early', order: 1 }, dockProbe('early'))
        yield ctx.slots.register({ name: 'conversation.input.dock', id: 'mid', order: 10 }, SessionDockProbe)
      })
    },
  }
}

interface BenchOptions {
  /** Mount the shipped registrations before the conversation plugin declares its slots. */
  readonly entriesFirst?: boolean
  /** Leave the Session out: the New Session page. */
  readonly noSession?: boolean
  /** The permission entry to register. */
  readonly permission?: ComponentType<never>
}

async function bench(options: BenchOptions = {}) {
  const runtime = await SlotTestRuntime.create()
  let mainReference: ReturnType<typeof runtime.sessions.retain> | undefined
  const openSession = (id: SessionId): void => {
    const next = runtime.sessions.retain(id, { source: 'mainView' })
    mainReference?.release()
    mainReference = next
  }
  runtime.ctx.provide('uiWorkspace', { openWorkspace: vi.fn(), openSession } as never)
  runtime.ctx.provide('configForms', { developerTools: { enabled: createSnapshotStore(true) }, get: () => stubConfigForm().scope } as never)
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  runtime.ctx.provide('shortcuts', { catalog: createSnapshotStore([]) })
  await runtime.mount({ inject: [...injectMenus], apply: applyMenus })
  const prompt = vi.fn<ISession['prompt']>(async () => ({ ok: true, value: { accepted: true } }))
  if (options.noSession !== true) {
    for (const id of [S1, S2]) {
      await runtime.sessions.add({
        id,
        summary: { title: id, displayTitle: id, cwd: '/proj' },
        session: { loadOlder: vi.fn<ISession['loadOlder']>(), prompt },
      })
    }
    openSession(S1)
  }
  await runtime.root.declare(LAYOUT_CHILDREN, AppRoot)
  const shipped = shippedEntries(options.permission)
  if (options.entriesFirst === true) await runtime.mount(shipped)
  await runtime.mount({ inject: [...inject], apply })
  if (options.entriesFirst !== true) await runtime.mount(shipped)
  const shell = (id: SessionId) => ((runtime.ctx.get('conversation') as { input: unknown }).input as InputHub).shell(id)
  return { runtime, openSession, prompt, shell }
}

interface HostProps {
  renderFactorySlot: RenderFactorySlot
  SessionProvider: (props: SessionAreaProps) => ReactNode
}

/**
 * Draw `conversation.input.part` from another panel for the given Session, the way a plugin
 * outside the conversation package does: an entry of its own with a session area.
 * @param runtime - the bench runtime.
 * @param key - the `main` entry key the root draws (`second` or `third`).
 * @param reference - the Session the panel shows; `undefined` shows none.
 * @param part - the part asked for.
 * @returns the disposer of the panel's registration.
 */
function drawPart(
  runtime: SlotTestRuntime,
  key: 'second' | 'third',
  reference: ReturnType<SlotTestRuntime['sessions']['retain']> | undefined,
  part: ConversationInputPartProps,
): () => void {
  function Host({ renderFactorySlot, SessionProvider }: HostProps) {
    return (
      <div data-second-use={key}>
        <SessionProvider session={reference}>{renderFactorySlot('conversation.input.part', part)}</SessionProvider>
      </div>
    )
  }
  return runtime.slots.register({
    name: 'main',
    key,
    children: { [`main.${key}.area`]: { kind: 'single', scope: 'session' } },
  } as never, Host as never)
}

/** A panel whose own code fails while it draws the part: a crash in the calling plugin, not in the Factory. */
function drawPartThatCrashes(
  runtime: SlotTestRuntime,
  key: 'second' | 'third',
  reference: ReturnType<SlotTestRuntime['sessions']['retain']>,
  part: ConversationInputPartProps,
): () => void {
  function Crash(): ReactNode {
    throw new Error('panel crash')
  }
  function Host({ renderFactorySlot, SessionProvider }: HostProps) {
    return (
      <div data-second-use={key}>
        <SessionProvider session={reference}>{renderFactorySlot('conversation.input.part', part)}</SessionProvider>
        <Crash />
      </div>
    )
  }
  return runtime.slots.register({
    name: 'main', key, children: { [`main.${key}.area`]: { kind: 'single', scope: 'session' } },
  } as never, Host as never)
}

/** The composer region the page draws, as markup with generated ids made comparable. */
function composerMarkup(container: HTMLElement): string {
  const seat = container.querySelector('[data-composer-seat]')
  if (seat === null) throw new Error('no composer seat')
  return seat.innerHTML.replace(/:r[0-9a-z]+:/g, ':rN:')
}

/** The dock probes of one drawing, in page order. */
const dockOrder = (area: ParentNode): string[] =>
  [...area.querySelectorAll('[data-probe="dock"]')]
    .map(node => node.getAttribute('data-id') ?? node.getAttribute('data-session') ?? '')

const secondUse = (container: HTMLElement, key: 'second' | 'third' = 'second'): HTMLElement => {
  const area = container.querySelector<HTMLElement>(`[data-second-use="${key}"]`)
  if (area === null) throw new Error(`no ${key} use on the page`)
  return area
}

describe('DSH\'s own box, as it was before the Factory', () => {
  it('draws the same markup: the dock strip above the card, the permission control in the tool row, no extra wrapper', async () => {
    const { runtime } = await bench()
    const view = runtime.renderRoot()
    expect(composerMarkup(view.container)).toBe(BASELINE_MARKUP)
    await runtime.dispose()
  })

  it('a: the entries receive exactly the props they received before; no select or submit prop is added', async () => {
    const { runtime } = await bench()
    runtime.renderRoot()
    expect(received.permission.length).toBeGreaterThan(0)
    expect(received.dock.length).toBeGreaterThan(0)
    for (const names of received.permission) expect(names).toEqual(PERMISSION_PROPS)
    for (const names of received.dock) expect(names).toEqual(DOCK_PROPS)
    for (const names of [...received.permission, ...received.dock]) {
      expect(names.filter(name => /select|submit|preset|confirm|acknowledge/i.test(name))).toEqual([])
    }
    await runtime.dispose()
  })

  it('d: dock entries of the other plugins keep their order and place; the strip sits above the composer card', async () => {
    const { runtime } = await bench()
    const view = runtime.renderRoot()
    const stack = view.container.querySelector('[data-slot="conversation.input.dock"]')!
    expect(dockOrder(stack)).toEqual(['early', 's1', 'late'])
    expect(stack.nextElementSibling?.getAttribute('data-slot')).toBe('conversation.composer.bar')
    await runtime.dispose()
  })

  it('b: the New Session page, with no session yet, draws its composer without a part and without throwing', async () => {
    const { runtime } = await bench({ noSession: true })
    const view = runtime.renderRoot()
    expect(view.container.querySelector('[data-composer-input]')).not.toBeNull()
    expect(view.container.querySelector('[data-probe]')).toBeNull()
    expect(view.container.querySelector('[data-slot="conversation.input.dock"]')).toBeNull()
    expect(view.container.querySelector('[data-slot="conversation.input.permission"]')).toBeNull()
    await runtime.dispose()
  })

  it('c: typing keeps the input, the permission control and the dock entries as the same nodes, with focus and draft', async () => {
    const { runtime, shell } = await bench()
    const view = runtime.renderRoot()
    const input = view.container.querySelector<HTMLElement>('[data-composer-input]')!
    const permission = view.container.querySelector('[data-probe="permission"]')
    const docks = [...view.container.querySelectorAll('[data-probe="dock"]')]
    input.focus()
    expect(document.activeElement).toBe(input)

    for (const text of ['h', 'he', 'hello']) {
      act(() => { shell(S1).setDraft(text) })
      await runtime.flush()
    }
    expect(view.container.querySelector('[data-composer-input]')).toBe(input)
    expect(view.container.querySelector('[data-probe="permission"]')).toBe(permission)
    const docksNow = [...view.container.querySelectorAll('[data-probe="dock"]')]
    expect(docksNow).toHaveLength(docks.length)
    docksNow.forEach((node, index) => { expect(node).toBe(docks[index]) })
    expect(document.activeElement).toBe(input)
    expect(shell(S1).snapshot.draft).toBe('hello')
    await runtime.dispose()
  })

  it('c: a dock entry coming and going keeps the input and the other entries as the same nodes, with focus and draft', async () => {
    const { runtime, shell } = await bench()
    const view = runtime.renderRoot()
    const input = view.container.querySelector<HTMLElement>('[data-composer-input]')!
    const permission = view.container.querySelector('[data-probe="permission"]')
    const docks = [...view.container.querySelectorAll('[data-probe="dock"]')]
    input.focus()
    act(() => { shell(S1).setDraft('keep me') })

    const remove = runtime.slots.register(
      { name: 'conversation.input.dock', id: 'comes-and-goes', order: 15 }, dockProbe('comes-and-goes'))
    await runtime.flush()
    expect(dockOrder(view.container)).toEqual(['early', 's1', 'comes-and-goes', 'late'])
    expect(document.activeElement).toBe(input)
    remove()
    await runtime.flush()
    expect(dockOrder(view.container)).toEqual(['early', 's1', 'late'])

    expect(view.container.querySelector('[data-composer-input]')).toBe(input)
    expect(view.container.querySelector('[data-probe="permission"]')).toBe(permission)
    const docksNow = [...view.container.querySelectorAll('[data-probe="dock"]')]
    expect(docksNow).toHaveLength(docks.length)
    docksNow.forEach((node, index) => { expect(node).toBe(docks[index]) })
    expect(document.activeElement).toBe(input)
    expect(shell(S1).snapshot.draft).toBe('keep me')
    await runtime.dispose()
  })

  it('c: a session change replaces the same nodes as before, and each session keeps its own draft', async () => {
    const { runtime, shell, openSession } = await bench()
    const view = runtime.renderRoot()
    const input = view.container.querySelector('[data-composer-input]')
    const permission = view.container.querySelector('[data-probe="permission"]')
    const dock = view.container.querySelector('[data-probe="dock"]')
    act(() => { shell(S1).setDraft('first draft') })

    await act(async () => { openSession(S2) })
    await runtime.flush()
    expect(view.container.querySelector('[data-composer-input]')).not.toBe(input)
    expect(view.container.querySelector('[data-probe="permission"]')).not.toBe(permission)
    expect(view.container.querySelector('[data-probe="dock"]')).not.toBe(dock)
    expect(dockOrder(view.container)).toEqual(['early', 's2', 'late'])
    expect(shell(S2).snapshot.draft).toBe('')

    await act(async () => { openSession(S1) })
    await runtime.flush()
    expect(shell(S1).snapshot.draft).toBe('first draft')
    await runtime.dispose()
  })
})

describe('the Factory drawn by another panel', () => {
  it.each([
    ['after the conversation plugin', false],
    ['before the conversation plugin', true],
  ] as const)(
    'registrants of ui-permission-presets, liveshare viewer-permission, ui-goal, the queue, TodoPanel and client-ui-forge, mounted %s, are found in DSH\'s box and in a second use',
    async (_name, entriesFirst) => {
      // The shipped registrations by their real slot names, orders and ids.
      const { runtime } = await bench({ entriesFirst })
      const register = (id: string, order: number) =>
        runtime.slots.register({ name: 'conversation.input.dock', id, order }, dockProbe(id))
      // ui-goal 'goal' (10), client-ui-forge 'forge-panel.worktree' (5): registered by name after both parents exist.
      register('goal', 10)
      register('forge-panel.worktree', 5)
      // liveshare's viewer seat replaces the shipped permission control at a lower rank (-10) in the same single slot.
      runtime.slots.register({ name: 'conversation.input.permission', priority: -10 }, (() => (
        <button type="button" data-probe="viewer-permission">viewer</button>
      )) as never)
      const reference = runtime.sessions.retainFor(runtime.ctx, S2)
      drawPart(runtime, 'second', reference, { part: 'dock' })
      drawPart(runtime, 'third', reference, { part: 'permission', locked: false })
      const view = runtime.renderRoot()
      await runtime.flush()

      const own = view.container.querySelector('[data-composer-seat]')!
      for (const area of [own, secondUse(view.container, 'second')]) {
        expect(dockOrder(area)).toContain('goal')
        expect(dockOrder(area)).toContain('forge-panel.worktree')
        expect(dockOrder(area).indexOf('forge-panel.worktree')).toBeLessThan(dockOrder(area).indexOf('goal'))
        expect(dockOrder(area)).toContain('early')
        expect(dockOrder(area)).toContain('late')
      }
      // The viewer seat wins the single permission slot wherever the part is drawn, as it did in the composer before.
      expect(own.querySelector('[data-probe="viewer-permission"]')).not.toBeNull()
      expect(secondUse(view.container, 'third').querySelector('[data-probe="viewer-permission"]')).not.toBeNull()
      expect(own.querySelector('[data-probe="permission"]')).toBeNull()
      await runtime.dispose()
    },
  )

  it('only: draws one row; an unknown id draws nothing and raises no error', async () => {
    const { runtime } = await bench()
    const errors: unknown[] = []
    const stop = runtime.slots.onEntryError((_key, _registration, error) => { errors.push(error) })
    const reference = runtime.sessions.retainFor(runtime.ctx, S1)
    drawPart(runtime, 'second', reference, { part: 'dock', only: 'mid' })
    drawPart(runtime, 'third', reference, { part: 'dock', only: 'no-such-entry' })
    const view = runtime.renderRoot()
    await runtime.flush()

    expect(dockOrder(secondUse(view.container, 'second'))).toEqual(['s1'])
    expect(dockOrder(secondUse(view.container, 'third'))).toEqual([])
    expect(dockOrder(view.container.querySelector('[data-composer-seat]')!)).toEqual(['early', 's1', 'late'])
    expect(errors).toEqual([])
    stop()
    await runtime.dispose()
  })

  it('two sessions show their own values: a second use for another session does not follow DSH\'s box', async () => {
    const { runtime } = await bench()
    const reference = runtime.sessions.retainFor(runtime.ctx, S2)
    drawPart(runtime, 'second', reference, { part: 'dock' })
    const view = runtime.renderRoot()
    await runtime.flush()
    expect(dockOrder(view.container.querySelector('[data-composer-seat]')!)).toEqual(['early', 's1', 'late'])
    expect(dockOrder(secondUse(view.container))).toEqual(['early', 's2', 'late'])
    await runtime.dispose()
  })

  it('a: a drawing of the permission part passes only `locked` and the standard kit to the entry', async () => {
    const { runtime } = await bench()
    const reference = runtime.sessions.retainFor(runtime.ctx, S2)
    drawPart(runtime, 'second', reference, { part: 'permission', locked: true })
    const view = runtime.renderRoot()
    await runtime.flush()
    const button = secondUse(view.container).querySelector<HTMLButtonElement>('[data-probe="permission"]')!
    expect(button.disabled).toBe(true)
    expect(received.permission.length).toBeGreaterThan(0)
    for (const names of received.permission) expect(names).toEqual(PERMISSION_PROPS)
    await runtime.dispose()
  })

  it('notify: a given function replaces the entry\'s own for that drawing only; DSH\'s box keeps the entry\'s own function', async () => {
    const own = vi.fn()
    const given = vi.fn()
    const seen: Array<{ use: string; notify: unknown }> = []
    const { runtime } = await bench()
    runtime.slots.register({
      name: 'conversation.input.dock',
      id: 'notifier',
      order: 40,
      inject: () => ({ notify: own }),
    } as never, ((props: { notify: unknown; session: { sessionId: string } }) => {
      seen.push({ use: props.session.sessionId, notify: props.notify })
      return <div data-probe="dock" data-id="notifier" />
    }) as never)
    const reference = runtime.sessions.retainFor(runtime.ctx, S2)
    drawPart(runtime, 'second', reference, { part: 'dock', notify: given })
    runtime.renderRoot()
    await runtime.flush()

    expect([...new Set(seen.filter(item => item.use === 's1').map(item => item.notify))]).toEqual([own])
    expect([...new Set(seen.filter(item => item.use === 's2').map(item => item.notify))]).toEqual([given])
    await runtime.dispose()
  })

  describe('a failed queue action', () => {
    const row = (id: string, text: string) => ({
      id: id as MessageId, role: 'user' as const, source: { kind: 'user' as const }, content: [{ type: 'text' as const, text }],
    })
    const inbox = (text: string): InboxState => ({ 'next-turn': [row('q1', text)], 'next-step': [] })

    async function failingQueue() {
      const setup = await bench()
      const conversation = setup.runtime.ctx.get('conversation')
      if (conversation === undefined) throw new Error('no conversation service')
      vi.spyOn(conversation, 'updateQueue').mockRejectedValue(new Error('transport failed'))
      return setup
    }

    it('in DSH\'s own box still reaches the session\'s notice', async () => {
      const { runtime, shell } = await failingQueue()
      await runtime.sessions.setProjection(S1, 'inbox', inbox('waiting in the box'))
      const view = runtime.renderRoot()
      await runtime.flush()
      fireEvent.click(await view.findByLabelText('删除排队消息'))
      await waitFor(() => { expect(shell(S1).notices.getSnapshot()?.level).toBe('error') })
      await runtime.dispose()
    })

    it('in a second use that gives `notify` reaches that function and not the session\'s notice', async () => {
      const { runtime, shell } = await failingQueue()
      await runtime.sessions.setProjection(S2, 'inbox', inbox('waiting elsewhere'))
      const given = vi.fn()
      const reference = runtime.sessions.retainFor(runtime.ctx, S2)
      drawPart(runtime, 'second', reference, { part: 'dock', only: 'queue', notify: given })
      const view = runtime.renderRoot()
      await runtime.flush()
      const remove = secondUse(view.container).querySelector<HTMLElement>('[aria-label="删除排队消息"]')
      expect(remove).not.toBeNull()
      fireEvent.click(remove!)
      await waitFor(() => { expect(given).toHaveBeenCalledWith('error', expect.any(String)) })
      expect(shell(S2).notices.getSnapshot()).toBeNull()
      await runtime.dispose()
    })
  })

  describe('e: the same session drawn twice', () => {
    /** A permission control with the two things ui-permission-presets keeps per drawing: the open warning and the pick. */
    function StatefulPermission({ locked, sessionId, useProjection }: {
      locked: boolean
      sessionId: SessionId
      useProjection: (key: string) => { currentValue?: string } | undefined
    }) {
      const selection = useProjection('permissions')
      const [warning, setWarning] = useState(false)
      const [confirmed, setConfirmed] = useState(false)
      return (
        <div data-probe="permission" data-locked={String(locked)}>
          <span data-role="value">{selection?.currentValue ?? 'none'}</span>
          <button type="button" data-role="open" onClick={() => { setWarning(true) }}>open</button>
          {warning && <span data-role="warning">warning</span>}
          {warning && <button type="button" data-role="confirm" onClick={() => { setConfirmed(true) }}>confirm</button>}
          {confirmed && <span data-role="confirmed">confirmed</span>}
          <button
            type="button"
            data-role="pick"
            onClick={() => { picks.push([sessionId, 'auto']) }}
          >
            pick
          </button>
        </div>
      )
    }
    /** Picks the controls asked the host for; the test answers them by publishing the projection, as the host does. */
    const picks: Array<[SessionId, string]> = []

    async function twice() {
      picks.length = 0
      const setup = await bench({ permission: StatefulPermission as never })
      await setup.runtime.sessions.setProjection(S1, 'permissions', { currentValue: 'ask' })
      const reference = setup.runtime.sessions.retainFor(setup.runtime.ctx, S1)
      drawPart(setup.runtime, 'second', reference, { part: 'permission', locked: false })
      const view = setup.runtime.renderRoot()
      await setup.runtime.flush()
      const own = view.container.querySelector<HTMLElement>('[data-composer-seat] [data-probe="permission"]')!
      const other = secondUse(view.container).querySelector<HTMLElement>('[data-probe="permission"]')!
      return { ...setup, view, own, other }
    }

    it('a pick in one drawing shows in the other', async () => {
      const { runtime, own, other } = await twice()
      expect(own.querySelector('[data-role="value"]')!.textContent).toBe('ask')
      expect(other.querySelector('[data-role="value"]')!.textContent).toBe('ask')
      fireEvent.click(own.querySelector('[data-role="pick"]')!)
      expect(picks).toEqual([[S1, 'auto']])
      await runtime.sessions.setProjection(S1, 'permissions', { currentValue: 'auto' })
      await waitFor(() => { expect(other.querySelector('[data-role="value"]')!.textContent).toBe('auto') })
      expect(own.querySelector('[data-role="value"]')!.textContent).toBe('auto')
      await runtime.dispose()
    })

    it('an open warning in one drawing neither opens nor confirms the other', async () => {
      const { runtime, own, other } = await twice()
      fireEvent.click(own.querySelector('[data-role="open"]')!)
      expect(own.querySelector('[data-role="warning"]')).not.toBeNull()
      expect(other.querySelector('[data-role="warning"]')).toBeNull()
      fireEvent.click(own.querySelector('[data-role="confirm"]')!)
      expect(own.querySelector('[data-role="confirmed"]')).not.toBeNull()
      expect(other.querySelector('[data-role="confirmed"]')).toBeNull()
      await runtime.dispose()
    })
  })

  describe('the session a drawing takes', () => {
    /** The picks a control asked the host for, with the session the control itself is bound to. */
    const picked: Array<[SessionId, string]> = []

    /** A permission control bound to the session it was drawn for: it shows that session's value and picks for it. */
    function ValueProbe({ sessionId, useProjection }: {
      sessionId: SessionId
      useProjection: (key: string) => { currentValue?: string } | undefined
    }) {
      return (
        <span data-probe="permission" data-session={sessionId}>
          <span data-role="value">{useProjection('permissions')?.currentValue ?? 'none'}</span>
          <button type="button" data-role="pick" onClick={() => { picked.push([sessionId, 'full']) }}>pick</button>
        </span>
      )
    }

    /** A panel that draws both parts, inside a provider for `reference`, or with no provider when it is `undefined`. */
    function drawBoth(runtime: SlotTestRuntime, key: 'second' | 'third', reference: Parameters<typeof drawPart>[2] | 'enclosing') {
      function Host({ renderFactorySlot, SessionProvider }: HostProps) {
        const parts = (
          <>
            {renderFactorySlot('conversation.input.part', { part: 'permission', locked: false })}
            {renderFactorySlot('conversation.input.part', { part: 'dock' })}
          </>
        )
        return (
          <div data-second-use={key}>
            {reference === 'enclosing' ? parts : <SessionProvider session={reference}>{parts}</SessionProvider>}
          </div>
        )
      }
      return runtime.slots.register({
        name: 'main', key, children: { [`main.${key}.area`]: { kind: 'single', scope: 'session' } },
      } as never, Host as never)
    }

    it('without a provider the part shows the main view\'s session; inside a provider for another it shows that one, and a pick there changes only it', async () => {
      picked.length = 0
      const { runtime } = await bench({ permission: ValueProbe as never })
      await runtime.sessions.setProjection(S1, 'permissions', { currentValue: 'ask' })
      await runtime.sessions.setProjection(S2, 'permissions', { currentValue: 'auto' })
      const reference = runtime.sessions.retainFor(runtime.ctx, S2)
      drawBoth(runtime, 'second', 'enclosing')
      drawBoth(runtime, 'third', reference)
      const view = runtime.renderRoot()
      await runtime.flush()

      const shown = (area: Element) => ({
        permission: area.querySelector('[data-probe="permission"] [data-role="value"]')?.textContent,
        permissionSession: area.querySelector('[data-probe="permission"]')?.getAttribute('data-session'),
        dock: dockOrder(area).filter(id => /^s\d$/.test(id)),
      })
      const composer = view.container.querySelector('[data-composer-seat]')!
      expect(shown(composer)).toEqual({ permission: 'ask', permissionSession: 's1', dock: ['s1'] })
      expect(shown(secondUse(view.container, 'second'))).toEqual({ permission: 'ask', permissionSession: 's1', dock: ['s1'] })
      expect(shown(secondUse(view.container, 'third'))).toEqual({ permission: 'auto', permissionSession: 's2', dock: ['s2'] })

      // A pick made in the drawing for B is bound to B; the host answering it moves only B's value.
      fireEvent.click(secondUse(view.container, 'third').querySelector('[data-role="pick"]')!)
      expect(picked).toEqual([[S2, 'full']])
      await runtime.sessions.setProjection(picked[0]![0], 'permissions', { currentValue: picked[0]![1] })
      await runtime.flush()
      expect(shown(secondUse(view.container, 'third')).permission).toBe('full')
      expect(shown(secondUse(view.container, 'second')).permission).toBe('ask')
      expect(shown(composer).permission).toBe('ask')
      await runtime.dispose()
    })

    it('where the main view has no session, a call without a provider throws', async () => {
      const { runtime } = await bench({ noSession: true })
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      drawBoth(runtime, 'second', 'enclosing')
      expect(() => { runtime.renderRoot() }).toThrow('without a scope binding')
      await runtime.dispose()
    })
  })

  describe('f: a session that is gone or was never held', () => {
    it('the panel going away before the caller releases its session leaves no error and no console output', async () => {
      const { runtime } = await bench()
      const errors: unknown[] = []
      runtime.slots.onEntryError((_key, _registration, error) => { errors.push(error) })
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const reference = runtime.sessions.retainFor(runtime.ctx, S2)
      const remove = drawPart(runtime, 'second', reference, { part: 'dock' })
      const view = runtime.renderRoot()
      await runtime.flush()
      expect(dockOrder(secondUse(view.container))).toEqual(['early', 's2', 'late'])

      remove()
      await runtime.flush()
      reference.release()
      await runtime.flush()
      expect(view.container.querySelector('[data-second-use]')).toBeNull()
      expect(dockOrder(view.container.querySelector('[data-composer-seat]')!)).toEqual(['early', 's1', 'late'])
      expect(errors).toEqual([])
      expect(consoleError).not.toHaveBeenCalled()
      await runtime.dispose()
    })

    it('a session removed while its part is shown raises no error', async () => {
      const { runtime } = await bench()
      const errors: unknown[] = []
      runtime.slots.onEntryError((_key, _registration, error) => { errors.push(error) })
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const reference = runtime.sessions.retainFor(runtime.ctx, S2)
      drawPart(runtime, 'second', reference, { part: 'dock' })
      const view = runtime.renderRoot()
      await runtime.flush()
      await runtime.sessions.remove(S2)
      await runtime.flush()
      expect(view.container.querySelector('[data-composer-input]')).not.toBeNull()
      expect(errors).toEqual([])
      expect(consoleError).not.toHaveBeenCalled()
      await runtime.dispose()
    })

    it('draws nothing, quietly, for a session nobody holds', async () => {
      const { runtime } = await bench()
      const errors: unknown[] = []
      runtime.slots.onEntryError((_key, _registration, error) => { errors.push(error) })
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      drawPart(runtime, 'second', undefined, { part: 'dock' })
      drawPart(runtime, 'third', undefined, { part: 'permission', locked: false })
      const view = runtime.renderRoot()
      await runtime.flush()
      expect(secondUse(view.container, 'second').querySelector('[data-probe]')).toBeNull()
      expect(secondUse(view.container, 'third').querySelector('[data-probe]')).toBeNull()
      expect(errors).toEqual([])
      expect(consoleError).not.toHaveBeenCalled()
      await runtime.dispose()
    })

    it('holds no session beyond the caller\'s own reference, while shown and after it goes', async () => {
      const { runtime } = await bench()
      const holders = () => runtime.sessions.retainInfo(S2).getSnapshot().retainedBy
      const before = { ...holders() }
      const reference = runtime.sessions.retainFor(runtime.ctx, S2)
      const withReference = { ...holders() }
      const remove = drawPart(runtime, 'second', reference, { part: 'dock' })
      runtime.renderRoot()
      await runtime.flush()
      expect(holders()).toEqual(withReference)
      remove()
      await runtime.flush()
      expect(holders()).toEqual(withReference)
      reference.release()
      expect(holders()).toEqual(before)
      await runtime.dispose()
    })
  })

  describe('h: a crash in one use leaves the other standing', () => {
    function watchCrashes(runtime: SlotTestRuntime): string[] {
      const crashes: string[] = []
      runtime.slots.onEntryError((key, _registration, error) => {
        crashes.push(`${key}:${error instanceof Error ? error.message : String(error)}`)
      })
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      return crashes
    }

    it('a crash in the other panel while it draws the part is caught by that panel\'s own entry and leaves DSH\'s box standing', async () => {
      const { runtime } = await bench()
      const crashes = watchCrashes(runtime)
      const reference = runtime.sessions.retainFor(runtime.ctx, S2)
      drawPartThatCrashes(runtime, 'second', reference, { part: 'dock' })
      const view = runtime.renderRoot()
      await runtime.flush()

      expect(view.container.querySelector('[data-second-use]')).toBeNull()
      expect(crashes.some(entry => entry.startsWith('main:') && entry.endsWith('panel crash'))).toBe(true)
      const own = view.container.querySelector('[data-composer-seat]')!
      expect(dockOrder(own)).toEqual(['early', 's1', 'late'])
      expect(own.querySelector('[data-probe="permission"]')).not.toBeNull()
      expect(own.querySelector('[data-composer-input]')).not.toBeNull()
      await runtime.dispose()
    })

    it('a crash in a dock entry is reported once and leaves both drawings, their other entries and the input standing', async () => {
      const { runtime } = await bench()
      const crashes = watchCrashes(runtime)
      runtime.slots.register({ name: 'conversation.input.dock', id: 'crashing', order: 50 }, (() => {
        throw new Error('entry crash')
      }) as never)
      const reference = runtime.sessions.retainFor(runtime.ctx, S2)
      drawPart(runtime, 'second', reference, { part: 'dock' })
      const view = runtime.renderRoot()
      await runtime.flush()

      expect(crashes.filter(entry => entry.endsWith('entry crash'))).toHaveLength(1)
      expect(dockOrder(view.container.querySelector('[data-composer-seat]')!)).toEqual(['early', 's1', 'late'])
      expect(dockOrder(secondUse(view.container))).toEqual(['early', 's2', 'late'])
      expect(view.container.querySelector('[data-composer-input]')).not.toBeNull()
      await runtime.dispose()
    })

    it('a crash in the permission entry, which both drawings render, leaves both docks and the input standing', async () => {
      function CrashingPermission(): ReactNode {
        throw new Error('permission crash')
      }
      const { runtime } = await bench({ permission: CrashingPermission as never })
      const crashes = watchCrashes(runtime)
      const reference = runtime.sessions.retainFor(runtime.ctx, S2)
      drawPart(runtime, 'second', reference, { part: 'dock' })
      drawPart(runtime, 'third', reference, { part: 'permission', locked: false })
      const view = runtime.renderRoot()
      await runtime.flush()

      expect(crashes.filter(entry => entry.endsWith('permission crash')).length).toBeGreaterThan(0)
      const own = view.container.querySelector('[data-composer-seat]')!
      expect(own.querySelector('[data-probe="permission"]')).toBeNull()
      expect(secondUse(view.container, 'third').querySelector('[data-probe="permission"]')).toBeNull()
      expect(dockOrder(own)).toEqual(['early', 's1', 'late'])
      expect(dockOrder(secondUse(view.container))).toEqual(['early', 's2', 'late'])
      expect(own.querySelector('[data-composer-input]')).not.toBeNull()
      await runtime.dispose()
    })
  })
})
