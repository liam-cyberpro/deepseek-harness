// @vitest-environment jsdom
import { contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import type { ShortcutCatalogEntry, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useEffect, useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createSettingsShellStore } from '../src/client/shell-store.ts'
import { allowAllAccess, bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SettingsRootComponentProps, SettingsWindowComponentProps } from '../src/client/shell-contract.ts'
import { HiddenSidebarStatus, type HiddenSidebarStatusProps } from '../src/client/HiddenSidebarStatus.tsx'
import { SettingsRoot } from '../src/client/SettingsRoot.tsx'
import { SettingsWindow } from '../src/client/SettingsWindow.tsx'
import { en, zh } from '../src/client/locales.ts'
import type { DesktopUpdateView } from '../src/types.ts'
import { closeTopModal, Menu, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SettingsFrameOwnerProps } from '@deepseek-ai/dsh-client-ui-settings/client'

// Every fixture carries the resource hook the resources plugin merges into GlobalStandardProps.
const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined, reload: () => {} })) as GlobalStandardProps['useResource']
const usePanelInfo: GlobalStandardProps['usePanelInfo'] = selector => selector({ activePanelId: null })

const scrollIntoView = vi.fn()
let scrollIntoViewDescriptor: PropertyDescriptor | undefined

beforeEach(() => {
  scrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView })
  scrollIntoView.mockClear()
})

afterEach(() => {
  cleanup()
  if (scrollIntoViewDescriptor === undefined) Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  else Object.defineProperty(Element.prototype, 'scrollIntoView', scrollIntoViewDescriptor)
  vi.useRealTimers()
})

type Row = { id: string; order: number; label: string }
type Step = { id: string; order: number }

/** Slot-content stand-ins: the shell renders whatever the seats contribute. */
const SEAT_CONTENT: Record<string, string> = {
  'settings.trigger': 'Settings',
  'settings.header': 'Settings Title',
  'settings.action': 'Open configuration file',
  'settings.close': 'Close',
}

type AttentionSnapshot = Parameters<Parameters<SettingsWindowComponentProps['useSessionStatus']>[0]>[0]
type ConnectionSnapshot = Parameters<Parameters<SettingsRootComponentProps['useConnectionState']>[0]>[0]
const noAttention: AttentionSnapshot = new Map()
const useSessionStatus: SettingsWindowComponentProps['useSessionStatus'] = selector => selector(noAttention)

function mount({
  shortcuts = [],
  wide = true,
  dictionary = en,
  connectionState = 'connected',
  desktopUpdate = { failed: false, opening: false },
  onboardingActive = true,
  mainView = true,
  rows = [
    { id: 'general', order: 0, label: 'General' },
    { id: 'models', order: 10, label: 'Models' },
    { id: 'agent-presets', order: 20, label: 'Agent presets' },
  ],
  steps = [
    { id: 'welcome', order: -100 },
    { id: 'credential', order: 0 },
  ],
  sidebarHidden = false,
  row = true,
  frame,
}: {
  shortcuts?: readonly ShortcutCatalogEntry[]
  wide?: boolean
  dictionary?: typeof en | typeof zh
  connectionState?: ConnectionSnapshot
  desktopUpdate?: DesktopUpdateView
  onboardingActive?: boolean
  mainView?: boolean
  rows?: Row[]
  steps?: Step[]
  sidebarHidden?: boolean
  /** Mount the sidebar trigger row; false leaves only the overlay window, as with a hidden sidebar. */
  row?: boolean
  /** Stand-in for a plugin occupying the settings.frame seat. */
  frame?: (owner: SettingsFrameOwnerProps) => import('react').ReactNode
} = {}) {
  // Mutable row source standing in for the bound useSections hook; bump()
  // plays a ledger change through the same observable contract.
  let current = rows
  let currentConnectionState = connectionState
  const listeners = new Set<() => void>()
  const connectionListeners = new Set<() => void>()
  const reconnect = vi.fn()
  const renderSlot = vi.fn(
    ((key: string, owner?: unknown, opts?: { only?: string; fallback?: import('react').ReactNode }) => {
      if (key === 'settings.section') return <div data-testid={`section-${opts?.only ?? 'all'}`} />
      if (key === 'settings.frame' && frame !== undefined) return frame(owner as SettingsFrameOwnerProps)
      return SEAT_CONTENT[key] ?? opts?.fallback
    }),
  )
  const activeId = SessionId('active-session')
  const sessions: SessionListState = {
    ids: [activeId],
    byId: {
      [activeId]: {
        id: activeId,
        displayTitle: 'Active',
        blank: onboardingActive,
        running: false,
        retainedBy: mainView ? { mainView: 1 } : {},
        updatedAt: 0,
      },
    },
    phase: 'ready', projectionsBySession: {},
  }
  const unusedHook = (() => { throw new Error('unused by SettingsRoot') }) as never
  const shell = createSettingsShellStore().create()
  const common = {
    useStore: bindSnapshotSelector(shell), actions: shell.actions,
    useSessions: (select: Parameters<SettingsWindowComponentProps['useSessions']>[0]) => select(sessions),
    useSessionStatus,
    usePanelInfo, useSessionRetainInfo: () => undefined, useResource,
    useWorkspaces: unusedHook,
    ...allowAllAccess,
    useContextMenu: contextMenuHook(),
    reconnect,
    openDesktopUpdate: () => {},
    useDesktopUpdate: (select: Parameters<HiddenSidebarStatusProps['useDesktopUpdate']>[0]) => select(desktopUpdate),
    t: makeTranslate(dictionary),
    useConnectionState: ((select: (state: ConnectionSnapshot) => unknown) => {
      const [, force] = useState(0)
      useEffect(() => {
        const listener = () => { force(n => n + 1) }
        connectionListeners.add(listener)
        return () => { connectionListeners.delete(listener) }
      }, [])
      return select(currentConnectionState)
    }) as HiddenSidebarStatusProps['useConnectionState'],
    renderSlot: renderSlot as never,
  }
  const rootProps = (): SettingsRootComponentProps => ({
    ...common,
    useShortcuts: select => select(shortcuts),
    wide,
  }) as SettingsRootComponentProps
  const statusProps = (): HiddenSidebarStatusProps => ({
    ...common,
    useSidebarHidden: select => select(sidebarHidden),
  }) as HiddenSidebarStatusProps
  const windowProps = (): SettingsWindowComponentProps => ({
    ...common,
    useOnboardingSteps: select => select(steps),
    useFrameFilled: select => select(frame !== undefined),
    useSections: (select) => {
      const [, force] = useState(0)
      useEffect(() => {
        const listener = () => { force(n => n + 1) }
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      }, [])
      return select(current)
    },
  }) as SettingsWindowComponentProps
  const tree = () => <>
    {row && <SettingsRoot {...rootProps()} />}
    <SettingsWindow {...windowProps()} />
    <HiddenSidebarStatus {...statusProps()} />
  </>
  const view = render(tree())
  const bump = (next: Row[]) => {
    act(() => {
      current = next
      for (const fn of [...listeners]) fn()
    })
  }
  const setConnectionState = (next: typeof currentConnectionState) => {
    act(() => {
      currentConnectionState = next
      for (const fn of [...connectionListeners]) fn()
    })
  }
  const setDesktopUpdate = (next: DesktopUpdateView) => {
    desktopUpdate = next
    view.rerender(tree())
  }
  const setShortcuts = (next: readonly ShortcutCatalogEntry[]) => {
    shortcuts = next
    view.rerender(tree())
  }
  /** Turn the mounted Session blank, which is what makes an onboarding step appear. */
  const setOnboardingActive = (next: boolean) => {
    const session = sessions.byId[activeId]
    if (session === undefined) throw new Error('expected the mounted Session')
    act(() => { sessions.byId[activeId] = { ...session, blank: next } })
    view.rerender(tree())
  }
  const setSidebarHidden = (next: boolean) => {
    sidebarHidden = next
    view.rerender(tree())
  }
  return {
    view, shell, renderSlot, bump, setSidebarHidden, listeners, reconnect, setConnectionState, setDesktopUpdate,
    setShortcuts, setOnboardingActive,
  }
}

function openPanel() {
  const trigger = screen.getByRole('button', { name: 'Settings' })
  trigger.focus()
  fireEvent.click(trigger)
  return trigger
}

describe('SettingsRoot trigger', () => {
  it('shows installation instead of expected backend reconnection and restores connection feedback after failure', () => {
    const presentation = { phase: 'installing' as const, version: '1.0.1' }
    const f = mount({ dictionary: zh, connectionState: 'connecting',
      desktopUpdate: { failed: false, opening: false, presentation } })
    expect(screen.getByRole('button', { name: '正在准备重启…' })).toBeTruthy()
    expect(screen.queryByText('重新连接中')).toBeNull()
    f.setDesktopUpdate({ failed: false, opening: false,
      presentation: { phase: 'error', version: presentation.version, failure: 'install' } })
    expect(screen.queryByRole('button', { name: '重试更新' })).toBeNull()
    expect(screen.getByText('重新连接中')).toBeTruthy()
  })
  it.each([
    { column: 'expanded English', wide: true, dictionary: en, name: 'Settings' },
    { column: 'collapsed English', wide: false, dictionary: en, name: 'Settings' },
    { column: 'expanded Chinese', wide: true, dictionary: zh, name: '设置' },
    { column: 'collapsed Chinese', wide: false, dictionary: zh, name: '设置' },
  ])('uses the locale name and accepts keyboard-style activation for the $column trigger', ({
    wide, dictionary, name,
  }) => {
    const { renderSlot } = mount({ wide, dictionary })
    const trigger = screen.getByRole('button', { name })
    expect(trigger.getAttribute('aria-label')).toBe(name)
    expect(renderSlot).toHaveBeenCalledWith('settings.trigger', { wide })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    trigger.focus()
    fireEvent.click(trigger, { detail: 0 })
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByRole('button', { name, expanded: true })).toBeTruthy()
  })

  it('shows outage, retry progress, and a two-second recovery confirmation', () => {
    vi.useFakeTimers()
    const mounted = mount()
    expect(screen.queryByRole('button', { name: 'Disconnected, reconnect now' })).toBeNull()

    mounted.setConnectionState('disconnected')
    const indicator = screen.getByRole('button', { name: 'Disconnected, reconnect now' })
    expect(indicator.textContent).toContain('Disconnected')
    expect(indicator.hasAttribute('title')).toBe(false)
    expect(indicator.querySelector('svg')).toBeTruthy()
    fireEvent.click(indicator)
    expect(mounted.reconnect).toHaveBeenCalledOnce()

    mounted.setConnectionState('connecting')
    expect(screen.getByRole('button', { name: 'Reconnecting, reconnect now' }).textContent)
      .toContain('Reconnecting...')

    // An attempt that resolves instantly still shows the connecting pill for
    // its 800ms minimum before the confirmation replaces it.
    mounted.setConnectionState('connected')
    expect(screen.queryByRole('status')).toBeNull()
    act(() => { vi.advanceTimersByTime(800) })
    expect(screen.getByRole('status', { name: 'Connected' })).toBeTruthy()
    // The confirmation window is measured from visibility, not the transition.
    act(() => { vi.advanceTimersByTime(1_999) })
    expect(screen.getByRole('status', { name: 'Connected' })).toBeTruthy()
    // The confirmation window closes at 2s, then the pill fades for 150ms.
    act(() => { vi.advanceTimersByTime(1) })
    act(() => { vi.advanceTimersByTime(150) })
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('keeps the attempt label steady through the hold and confirms for the full window', () => {
    vi.useFakeTimers()
    const mounted = mount({ dictionary: zh })
    mounted.setConnectionState('connecting')
    const attempt = screen.getByRole('button', { name: '连接中断，正在重试，点击立即重连' })
    expect(attempt.textContent).toContain('重新连接中')
    fireEvent.click(attempt)
    expect(mounted.reconnect).toHaveBeenCalledOnce()
    expect(attempt.textContent).toContain('重新连接中')
    // An attempt that resolves mid-hold keeps its label until the hold ends.
    act(() => { vi.advanceTimersByTime(100) })
    mounted.setConnectionState('connected')
    expect(screen.getByRole('button', { name: '连接中断，正在重试，点击立即重连' }).textContent)
      .toContain('重新连接中')
    act(() => { vi.advanceTimersByTime(700) })
    expect(screen.getByRole('status', { name: '连接成功' })).toBeTruthy()
    // The full two-second confirmation follows the delayed appearance.
    act(() => { vi.advanceTimersByTime(1_999) })
    expect(screen.getByRole('status', { name: '连接成功' })).toBeTruthy()
    act(() => { vi.advanceTimersByTime(1) })
    act(() => { vi.advanceTimersByTime(150) })
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('skips the hold when the attempt already stayed visible long enough', () => {
    vi.useFakeTimers()
    const mounted = mount()
    mounted.setConnectionState('connecting')
    act(() => { vi.advanceTimersByTime(800) })
    mounted.setConnectionState('connected')
    expect(screen.getByRole('status', { name: 'Connected' })).toBeTruthy()
    act(() => { vi.advanceTimersByTime(2_000) })
    act(() => { vi.advanceTimersByTime(150) })
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('keeps the reconnect indicator out of the collapsed rail', () => {
    mount({ wide: false, connectionState: 'disconnected' })
    expect(screen.queryByRole('button', { name: 'Disconnected, reconnect now' })).toBeNull()
  })
})

describe('SettingsPanel chrome seats', () => {
  it('names the dialog via aria-labelledby pointing at the header seat node', () => {
    mount()
    openPanel()
    const dialog = screen.getByRole('dialog')
    const titleId = dialog.getAttribute('aria-labelledby')!
    expect(titleId).toBeTruthy()
    const title = document.getElementById(titleId)!
    expect(title.textContent).toBe('Settings Title')
    expect(screen.getByRole('dialog', { name: 'Settings Title' })).toBeTruthy()
  })

  it('names the close button through the visually-hidden close seat text', () => {
    mount()
    openPanel()
    const close = screen.getByRole('button', { name: 'Close' })
    expect(close.hasAttribute('aria-label')).toBe(false)
    expect(close.textContent).toContain('Close')
  })

  it('renders header actions before the shell-owned close control', () => {
    const { renderSlot } = mount()
    openPanel()
    expect(screen.getByText('Open configuration file')).toBeTruthy()
    expect(renderSlot).toHaveBeenCalledWith('settings.action', {})
  })
})

describe('SettingsPanel close paths', () => {
  it('closes via the header button and restores trigger focus', async () => {
    mount()
    const trigger = openPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await vi.waitFor(() => { expect(document.activeElement).toBe(trigger) })
  })

  it('closes via a mask click and restores trigger focus', async () => {
    mount()
    const trigger = openPanel()
    const dialog = screen.getByRole('dialog')
    fireEvent.click(dialog.parentElement!.firstElementChild!)
    expect(screen.queryByRole('dialog')).toBeNull()
    await vi.waitFor(() => { expect(document.activeElement).toBe(trigger) })
  })

  it('closes via document-level Escape, restores trigger focus, and unhooks the listener', async () => {
    mount()
    const trigger = openPanel()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    await vi.waitFor(() => { expect(document.activeElement).toBe(trigger) })
    // Ignored while closed (listener removed with the panel) and non-Escape
    // keys are ignored while open.
    fireEvent.keyDown(document, { key: 'Escape' })
    openPanel()
    fireEvent.keyDown(document, { key: 'Enter' })
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('lands focus on the active section when the dialog opens', () => {
    mount()
    openPanel()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'General' }))
  })

  it('opens above an existing body modal and gives the visible settings panel keyboard ownership', () => {
    mount()
    const closeReference = vi.fn()
    render(<Modal open title="Keyboard reference" closeLabel="Close reference" onClose={closeReference}>
      <button data-modal-autofocus>Reference control</button>
    </Modal>)
    const reference = screen.getByRole('dialog', { name: 'Keyboard reference' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Reference control' }))
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    const settings = screen.getByRole('dialog', { name: 'Settings Title' })
    expect(settings.parentElement?.parentElement).toBe(document.body)
    expect(reference.parentElement!.compareDocumentPosition(settings.parentElement!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'General' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Settings Title' })).toBeNull()
    expect(closeReference).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Reference control' }))
  })
})

describe('SettingsPanel navigation', () => {
  it('projects rows, marks the first active, and renders only that section', () => {
    mount()
    openPanel()
    expect(screen.getByRole('button', { name: 'General' }).getAttribute('aria-current')).toBe('true')
    expect(screen.getByRole('button', { name: 'Models' }).getAttribute('aria-current')).toBeNull()
    expect(screen.getByTestId('section-general')).toBeTruthy()
  })

  it('gives every section a nav glyph, distinct for the ids the shell knows', () => {
    mount({
      rows: [
        { id: 'general', order: 0, label: 'General' },
        { id: 'models', order: 10, label: 'Models' },
        { id: 'agent-presets', order: 20, label: 'Agent presets' },
        { id: 'plugins', order: 30, label: 'Plugins' },
        { id: 'archived-sessions', order: 40, label: 'Archived sessions' },
        { id: 'contributed', order: 50, label: 'Contributed' },
      ],
    })
    openPanel()
    // Each product glyph names its sprite symbol id in data-icon.
    const glyphs = ['General', 'Models', 'Agent presets', 'Plugins', 'Archived sessions', 'Contributed']
      .map(name => screen.getByRole('button', { name }).querySelector('svg')?.getAttribute('data-icon'))

    expect(glyphs.every(glyph => glyph !== undefined && glyph !== '')).toBe(true)
    // The four ids the shell names get their own glyph; every other section —
    // including one this package never heard of — shares the gear.
    expect(new Set(glyphs.slice(0, 5)).size).toBe(5)
    expect(glyphs[5]).toBe(glyphs[0])
  })

  it('switches the rendered section on nav click', () => {
    mount()
    openPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Models' }))
    expect(screen.getByRole('button', { name: 'Models' }).getAttribute('aria-current')).toBe('true')
    expect(screen.getByTestId('section-models')).toBeTruthy()
    expect(screen.queryByTestId('section-general')).toBeNull()
  })

  it('mounts onboarding steps in order and transfers ownership only on completion', () => {
    const { renderSlot } = mount()
    const first = renderSlot.mock.calls.find(call => call[0] === 'settings.onboarding')
    expect(first?.[1]).toMatchObject({ stepId: 'welcome' })
    expect(first?.[2]).toEqual({ only: 'welcome' })
    act(() => {
      (first?.[1] as { complete: () => void }).complete()
      ;(first?.[1] as { complete: () => void }).complete()
    })
    const onboardingCalls = renderSlot.mock.calls.filter(call => call[0] === 'settings.onboarding')
    const second = onboardingCalls.at(-1)
    expect(second?.[1]).toMatchObject({ stepId: 'credential' })
    expect(second?.[2]).toEqual({ only: 'credential' })

    act(() => {
      (second?.[1] as { openSection: (id: string) => void }).openSection('models')
    })
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByTestId('section-models')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Models' }))
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'nearest', inline: 'nearest' })
    expect(scrollIntoView.mock.instances.at(-1)).toBe(document.activeElement)

    cleanup()
    const inactive = mount({ onboardingActive: false }).renderSlot.mock.calls
      .filter(call => call[0] === 'settings.onboarding')
    expect(inactive).toHaveLength(0)
  })

  it('takes the panel down when an onboarding step appears beneath it', () => {
    const { setOnboardingActive } = mount({ onboardingActive: false })
    openPanel()
    expect(screen.getByRole('dialog')).toBeDefined()

    // The step's overlay marks only #root inert, and the panel is portalled beside it.
    setOnboardingActive(true)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keeps onboarding active before a main Session is retained', () => {
    const { renderSlot } = mount({ mainView: false })

    expect(renderSlot.mock.calls.some(call => call[0] === 'settings.onboarding')).toBe(true)
  })

  it('paints no takeover chrome of its own around the mounted step', () => {
    // The chrome (mask, opaque stage, #root inert) belongs to the step via
    // the step-owned dialog surface — a mounted-but-deciding step that
    // renders null must show and block nothing (the reload white-flash fix;
    // onboarding-surface.spec.tsx pins the primitive's half).
    const appRoot = document.createElement('div')
    appRoot.id = 'root'
    document.body.append(appRoot)
    const { view } = mount()
    expect(view.container.querySelector('[class*="onboarding"]')).toBeNull()
    expect(document.body.querySelector('[class*="onboarding"]')).toBeNull()
    expect(appRoot.inert).not.toBe(true)
    view.unmount()
    appRoot.remove()
  })

  it('falls back to the first row when the active entry unregisters', () => {
    const { bump } = mount()
    openPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Models' }))
    bump([{ id: 'general', order: 0, label: 'General' }])
    expect(screen.queryByRole('button', { name: 'Models' })).toBeNull()
    expect(screen.getByTestId('section-general')).toBeTruthy()
  })

  it('renders an empty content column and focuses the title when the ledger is empty', () => {
    const { renderSlot } = mount({ rows: [] })
    openPanel()
    expect(document.activeElement).toBe(screen.getByText('Settings Title'))
    expect(screen.getByRole('dialog')).toBeTruthy()
    const sectionCalls = renderSlot.mock.calls.filter(c => c[0] === 'settings.section')
    expect(sectionCalls).toHaveLength(0)
  })

  it('drops the ledger subscription on unmount', () => {
    const { view, listeners } = mount()
    expect(listeners.size).toBe(1)
    view.unmount()
    expect(listeners.size).toBe(0)
  })
})

it('explicitly reopens one onboarding editor during an existing session', () => {
  const { renderSlot } = mount({ onboardingActive: false })
  const launcher = renderSlot.mock.calls.find(call => call[0] === 'settings.launcher')
  act(() => { (launcher?.[1] as { openOnboarding: (id: string) => void }).openOnboarding('credential') })
  const call = renderSlot.mock.calls.filter(call => call[0] === 'settings.onboarding').at(-1)
  expect(call?.[1]).toMatchObject({ stepId: 'credential', explicit: true })
  act(() => { (call?.[1] as { complete: () => void }).complete() })
  renderSlot.mockClear()
  expect(screen.queryByTestId('onboarding')).toBeNull()
})

it('opens Account from the contributed sidebar launcher', () => {
  const { renderSlot } = mount({ rows: [{ id: 'account', order: -10, label: 'Account' }] })
  const launcher = renderSlot.mock.calls.find(call => call[0] === 'settings.launcher')!
  expect(launcher[1]).toMatchObject({ settingsOpen: false })
  act(() => { (launcher[1] as { openSettings: () => void }).openSettings() })
  expect(screen.getByTestId('section-account')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Account' }).querySelector('svg')).not.toBeNull()
  expect(renderSlot.mock.calls.filter(call => call[0] === 'settings.launcher').at(-1)?.[1]).toMatchObject({ settingsOpen: true })
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(renderSlot.mock.calls.filter(call => call[0] === 'settings.launcher').at(-1)?.[1]).toMatchObject({ settingsOpen: false })
})

it('opens the section requested by the contributed sidebar launcher', () => {
  const { renderSlot } = mount({ rows: [{ id: 'general', order: 0, label: 'General' }, { id: 'account', order: 1, label: 'Account' }] })
  const launcher = renderSlot.mock.calls.find(call => call[0] === 'settings.launcher')!
  act(() => { (launcher[1] as { openSettings: (sectionId?: string) => void }).openSettings('account') })
  expect(screen.getByTestId('section-account')).toBeTruthy()
  expect(screen.queryByTestId('section-general')).toBeNull()
})

it('shows the effective settings binding on focus and exposes it to assistive technology', () => {
  mount({ shortcuts: [{ id: 'settings.open' as ShortcutCommandId, label: 'Open settings', aliases: [], keys: ['⌘', ','], aria: 'Meta+,', binding: { code: 'Comma', modifiers: ['meta'] }, modified: false, conflicts: [], issue: null }] })
  const trigger = screen.getByRole('button', { name: 'Settings' })
  expect(trigger.getAttribute('aria-keyshortcuts')).toBe('Meta+,')
  fireEvent.focus(trigger)
  expect(screen.getByRole('tooltip').getAttribute('aria-label')).toBe('Settings ⌘ ,')
})

it('passes current Settings key labels to the launcher and removes them when unbound', () => {
  const row: ShortcutCatalogEntry = { id: 'settings.open' as ShortcutCommandId, label: 'Open settings', aliases: [], keys: ['⌘', ','], aria: 'Meta+,', binding: { code: 'Comma', modifiers: ['meta'] }, modified: false, conflicts: [], issue: null }
  const { renderSlot, setShortcuts } = mount({ shortcuts: [row] })
  const launcher = () => renderSlot.mock.calls.filter(call => call[0] === 'settings.launcher').at(-1)?.[1]
  expect(launcher()).toMatchObject({ settingsShortcut: { keys: ['⌘', ','], aria: 'Meta+,' } })

  setShortcuts([{ ...row, keys: ['Ctrl', 'Shift', 'S'], aria: 'Control+Shift+S', binding: { code: 'KeyS', modifiers: ['control', 'shift'] }, modified: true }])
  expect(launcher()).toMatchObject({ settingsShortcut: { keys: ['Ctrl', 'Shift', 'S'], aria: 'Control+Shift+S' } })

  setShortcuts([{ ...row, keys: [], aria: undefined, binding: null, modified: true }])
  expect(launcher()).not.toHaveProperty('settingsShortcut')
})

describe('Settings window in the overlay', () => {
  const generalRow = { id: 'general', order: 0, label: 'General' }

  it('opens and closes through the shared store without the sidebar trigger row', () => {
    const { shell } = mount({ row: false })
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => { shell.actions.openSection('models') })
    expect(screen.getByRole('dialog', { name: 'Settings Title' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Models' }).getAttribute('aria-current')).toBe('true')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(shell.getSnapshot()).toMatchObject({ open: false, activeId: undefined })
  })

  it('draws the default panel through the frame seat fallback and nothing while closed', () => {
    const { renderSlot, shell } = mount({ rows: [generalRow] })
    expect(renderSlot.mock.calls.some(call => call[0] === 'settings.frame')).toBe(false)
    act(() => { shell.actions.open() })
    const call = renderSlot.mock.calls.find(entry => entry[0] === 'settings.frame')!
    expect(call[2]).toHaveProperty('fallback')
    expect(screen.getByRole('dialog', { name: 'Settings Title' })).toBeTruthy()
  })

  it('keeps the default content directly inside the dialog element, exactly as before', () => {
    mount({ rows: [generalRow, { id: 'models', order: 10, label: 'Models' }] })
    openPanel()
    const dialog = screen.getByRole('dialog', { name: 'Settings Title' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.getAttribute('data-shortcut-modal')).toBe('settings')
    expect(dialog.getAttribute('tabindex')).toBe('-1')
    // Title, navigation, header and options are the dialog's only children.
    expect([...dialog.children].map(child => child.tagName)).toEqual(['DIV', 'NAV', 'DIV', 'DIV'])
    expect(dialog.children[0]!.id).toBe(dialog.getAttribute('aria-labelledby'))
    expect(dialog.parentElement?.parentElement).toBe(document.body)
  })

  describe('with a plugin filling settings.frame', () => {
    let owner: SettingsFrameOwnerProps | undefined
    function PluginFrame({ value }: { value: SettingsFrameOwnerProps }) {
      const [menuOpen, setMenuOpen] = useState(false)
      owner = value
      return <div data-testid="custom-frame">
        <h2 id={value.titleId}>Plugin settings</h2>
        <button type="button" data-modal-autofocus onClick={() => { setMenuOpen(true) }}>Options</button>
        <Menu open={menuOpen} portal onClose={() => { setMenuOpen(false) }} anchor={<span>Menu anchor</span>}
          items={[{ id: 'copy', label: 'Copy' }]} />
        {value.renderSection(value.activeId ?? '')}
      </div>
    }
    const frame = (value: SettingsFrameOwnerProps) => <PluginFrame value={value} />
    const rows = [generalRow, { id: 'models', order: 10, label: 'Models' }]

    it('keeps the dialog element and gives the plugin only its inside', () => {
      mount({ rows })
      const defaultClass = (openPanel(), screen.getByRole('dialog').className)
      cleanup()
      mount({ rows, frame })
      openPanel()
      const dialog = screen.getByRole('dialog', { name: 'Plugin settings' })
      expect(dialog.getAttribute('aria-modal')).toBe('true')
      expect(dialog.getAttribute('data-shortcut-modal')).toBe('settings')
      expect(dialog.getAttribute('tabindex')).toBe('-1')
      expect(dialog.getAttribute('aria-labelledby')).toBe(owner?.titleId)
      expect(dialog.parentElement?.parentElement).toBe(document.body)
      // No DSH panel styling: a different class, and none of the default seats.
      expect(dialog.className).not.toBe(defaultClass)
      expect([...dialog.children].map(child => child.getAttribute('data-testid'))).toEqual(['custom-frame'])
      expect(screen.queryByRole('navigation')).toBeNull()
    })

    it('hands the frame the rows, the resolved section and working callbacks', () => {
      const { shell } = mount({ rows, frame })
      act(() => { shell.actions.openSection('gone') })
      expect(owner?.rows.map(row => row.id)).toEqual(['general', 'models'])
      expect(owner?.activeId).toBe('general')
      expect(screen.getByTestId('section-general')).toBeTruthy()
      act(() => { owner?.onSelect('models') })
      expect(owner?.activeId).toBe('models')
      expect(screen.getByTestId('section-models')).toBeTruthy()
      act(() => { owner?.onClose() })
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(shell.getSnapshot()).toMatchObject({ open: false, activeId: undefined })
    })

    it('takes initial focus on its marked control and returns focus to the trigger on close', async () => {
      mount({ rows, frame })
      const trigger = openPanel()
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Options' }))
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).toBeNull()
      await vi.waitFor(() => { expect(document.activeElement).toBe(trigger) })
    })

    it('lets a nested menu take Escape first, then Escape closes the window', () => {
      mount({ rows, frame })
      openPanel()
      fireEvent.click(screen.getByRole('button', { name: 'Options' }))
      expect(screen.getByRole('menu')).toBeTruthy()
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByRole('menu')).toBeNull()
      expect(screen.getByRole('dialog', { name: 'Plugin settings' })).toBeTruthy()
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    it('closes from the settings.open command path and from a backdrop click', () => {
      const { shell } = mount({ rows, frame })
      act(() => { shell.actions.open() })
      act(() => { closeTopModal(document) })
      expect(screen.queryByRole('dialog')).toBeNull()
      act(() => { shell.actions.open() })
      fireEvent.click(screen.getByRole('dialog').parentElement!.firstElementChild!)
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  })

  it('reopens an onboarding editor requested by the launcher and clears the request on completion', () => {
    const { renderSlot, shell } = mount({ onboardingActive: false, row: true })
    act(() => { shell.actions.open() })
    expect(screen.getByRole('dialog')).toBeTruthy()
    const launcher = renderSlot.mock.calls.find(call => call[0] === 'settings.launcher')!
    act(() => { (launcher[1] as { openOnboarding: (id: string) => void }).openOnboarding('credential') })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(shell.getSnapshot().requestedOnboarding).toBe('credential')
    const call = renderSlot.mock.calls.filter(entry => entry[0] === 'settings.onboarding').at(-1)!
    act(() => { (call[1] as { complete: () => void }).complete() })
    expect(shell.getSnapshot().requestedOnboarding).toBeUndefined()
  })
})

describe('Hidden sidebar status row', () => {
  const status = () => document.querySelector('[data-settings-status]')

  it('draws nothing while the sidebar is shown, so the trigger row keeps the only pill', () => {
    mount({ connectionState: 'disconnected' })
    expect(status()).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Disconnected, reconnect now' })).toHaveLength(1)
  })

  it('stays empty while hidden and quiet', () => {
    mount({ sidebarHidden: true, row: false })
    expect(status()).not.toBeNull()
    expect(status()?.querySelector('button, [role="status"]')).toBeNull()
  })

  it('shows the lost-connection pill with its reconnect action once the sidebar row is gone', () => {
    const { reconnect } = mount({ connectionState: 'disconnected', sidebarHidden: true, row: false })
    expect(screen.getAllByRole('button', { name: 'Disconnected, reconnect now' })).toHaveLength(1)
    fireEvent.click(status()!.querySelector('button')!)
    expect(reconnect).toHaveBeenCalledOnce()
  })

  it('is never on screen twice: a collapsed trigger row draws no pill beside it', () => {
    mount({ connectionState: 'disconnected', sidebarHidden: true, wide: false })
    expect(screen.getAllByRole('button', { name: 'Disconnected, reconnect now' })).toHaveLength(1)
    expect(status()?.querySelectorAll('button')).toHaveLength(1)
  })

  it('appears and disappears with the hidden-sidebar fact', () => {
    const { setSidebarHidden } = mount()
    expect(status()).toBeNull()
    setSidebarHidden(true)
    expect(status()).not.toBeNull()
    setSidebarHidden(false)
    expect(status()).toBeNull()
  })

  it('shows a failed desktop update notice and yields to the connection pill', () => {
    const { setDesktopUpdate, setConnectionState } = mount({ sidebarHidden: true, row: false })
    setDesktopUpdate({ failed: true, opening: false })
    expect(status()?.querySelectorAll('button')).toHaveLength(1)
    setConnectionState('disconnected')
    expect(status()?.querySelectorAll('button')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Disconnected, reconnect now' })).toBeTruthy()
  })

  it('shows installation instead of the reconnect pill while an update installs', () => {
    mount({ sidebarHidden: true, row: false, connectionState: 'connecting',
      desktopUpdate: { failed: false, opening: false, presentation: { phase: 'installing', version: '1.0.1' } } })
    expect(screen.queryByRole('button', { name: /Reconnecting/ })).toBeNull()
    expect(status()?.querySelectorAll('button')).toHaveLength(1)
  })
})
