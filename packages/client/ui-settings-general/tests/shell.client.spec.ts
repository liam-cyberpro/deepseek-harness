// @vitest-environment jsdom
/**
 * Settings shell registration inside the assembled web client: the shell
 * occupies the `sidebar.settings` hole ui-sidebar declares, its ledger
 * projections read the product's real sections, its connection control is the
 * roster's Connection, and it survives a Loader rebuild of the declarer.
 */
import { describe, expect, onTestFinished, vi } from 'vitest'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { createClientTest, type TestClient, webApp } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import { inject } from '../src/client/index.ts'
import type { createSettingsShellStore } from '../src/client/shell-store.ts'
import type { HiddenSidebarStatusInjected, SettingsRootInjected, SettingsWindowInjected } from '../src/client/shell-contract.ts'
import { SettingsRoot } from '../src/client/SettingsRoot.tsx'
import { SettingsWindow } from '../src/client/SettingsWindow.tsx'
import type { DesktopUpdatePresentation } from '../src/types.ts'

const SELF = '@deepseek-ai/dsh-client-ui-settings-general'
const SIDEBAR = '@deepseek-ai/dsh-client-ui-sidebar'
const it = createClientTest({ roster: webApp })
const withoutSettingsAccess = createClientTest({ roster: webApp }, { access: action => action !== 'settings/describe' })
/** The whole roster's first boot pays the cold module transform of every plugin package. */
const COLD_BOOT_TIMEOUT_MS = 60_000

function injectedOf(c: TestClient): SettingsRootInjected {
  const entry = c.ctx.slots.entries('sidebar.settings')[0]!
  return (entry.inject as () => SettingsRootInjected)()
}

function windowEntry(c: TestClient) {
  return c.ctx.slots.entries('shell.overlay').filter(entry => entry.options.id === 'settings-window')
}

function statusEntry(c: TestClient) {
  return c.ctx.slots.entries('shell.overlay').filter(entry => entry.options.id === 'settings-sidebar-status')
}

function windowInjectedOf(c: TestClient): SettingsWindowInjected {
  return (windowEntry(c)[0]!.inject as () => SettingsWindowInjected)()
}

/** The trigger row's child declarations (owned by the sidebar.settings entry). */
const ROW_CHILD_SPECS = {
  'settings.launcher': { kind: 'single', scope: 'root' },
  'settings.trigger': { kind: 'single', scope: 'root' },
} as const
const ROW_CHILD_NAMES = Object.keys(ROW_CHILD_SPECS) as Array<keyof typeof ROW_CHILD_SPECS>

/** The window's child declarations (frame, chrome, actions, sections, and onboarding overlays; owned by the overlay entry). */
const CHILD_SPECS = {
  'settings.frame': { kind: 'single', scope: 'root' },
  'settings.header': { kind: 'single', scope: 'root' },
  'settings.action': { kind: 'list', scope: 'root' },
  'settings.close': { kind: 'single', scope: 'root' },
  'settings.section': { kind: 'list', scope: 'root' },
  'settings.section.icon': { kind: 'list', scope: 'root', inline: true },
  'settings.onboarding': { kind: 'list', scope: 'root' },
} as const
const CHILD_NAMES = Object.keys(CHILD_SPECS) as Array<keyof typeof CHILD_SPECS>

/**
 * Section ids the web-app roster registers, in nav order: this package, then
 * ui-settings-models, ui-settings-plugins, and ui-agent-preset. A plugin
 * adding a section changes this list.
 */
const PRODUCT_SECTIONS: readonly string[] = ['general', 'models', 'plugins', 'agent-presets']
/** Onboarding steps the web-app roster registers, in coordinator order; both come from ui-settings-models. */
const PRODUCT_ONBOARDING: readonly { id: string; order: number }[] = [
  { id: 'welcome-notice', order: -100 },
  { id: 'deepseek-official', order: 0 },
]

describe('ui-settings-general shell', () => {
  it('shares one carrier subscription between both update locations and releases it on unload', async ({ start }) => {
    const initial = Promise.withResolvers<DesktopUpdatePresentation>()
    let publish: ((state: DesktopUpdatePresentation) => void) | undefined
    const off = vi.fn()
    const subscribe = vi.fn((listener: typeof publish) => { publish = listener; return off })
    const open = vi.fn(async () => {})
    vi.stubGlobal('dshDesktop', { protocolVersion: 1, updates: { status: () => initial.promise, subscribe, open } })
    onTestFinished(() => { vi.unstubAllGlobals(); initial.resolve({ phase: 'idle' }) })
    const c = await start()
    const row = injectedOf(c)
    const badge = (c.ctx.slots.entries('sidebar.toggle.badge')[0]!.inject as () => Pick<SettingsRootInjected, 'hooks'>)()
    expect(badge.hooks.desktopUpdate).toBe(row.hooks.desktopUpdate)
    expect(subscribe).toHaveBeenCalledOnce()
    const status = { phase: 'available' as const, version: '1.0.1' }
    publish!(status)
    expect(row.hooks.desktopUpdate.getSnapshot().presentation).toEqual(status)
    row.openDesktopUpdate()
    await c.flush()
    expect(open).toHaveBeenCalledOnce()
    await c.unload(SELF)
    await c.flush()
    expect(off).toHaveBeenCalledOnce()
    expect(c.ctx.slots.entries('sidebar.toggle.badge')).toHaveLength(0)
    publish!({ phase: 'error', version: status.version, failure: 'install' })
    expect(row.hooks.desktopUpdate.getSnapshot().presentation).toEqual(status)
  }, COLD_BOOT_TIMEOUT_MS)

  it('declares its services', () => {
    expect(inject).toEqual(['slots', 'locale', 'connection', 'remote', 'remote.settings', 'configForms', 'shortcuts', 'modules', 'remoteAccess'])
  })

  it('occupies sidebar.settings with the trigger row and shell.overlay with the window, each declaring its own child slots', async ({ start }) => {
    const c = await start()
    expect(c.ctx.slots.entries('sidebar.settings').map(entry => entry.component)).toEqual([SettingsRoot])
    expect(windowEntry(c).map(entry => entry.component)).toEqual([SettingsWindow])
    for (const name of ROW_CHILD_NAMES) expect(c.ctx.slots.spec(name)).toEqual(ROW_CHILD_SPECS[name])
    for (const name of CHILD_NAMES) expect(c.ctx.slots.spec(name)).toEqual(CHILD_SPECS[name])
  }, COLD_BOOT_TIMEOUT_MS)

  it('shares one store between the trigger row, the window and the settingsWindow service', async ({ start }) => {
    const c = await start()
    const rowStore = c.ctx.slots.entries('sidebar.settings')[0]!.store as ReturnType<typeof createSettingsShellStore>
    const windowStore = windowEntry(c)[0]!.store as ReturnType<typeof createSettingsShellStore>
    const instance = rowStore.create()
    expect(windowStore.create()).toBe(instance)
    const service = c.ctx.settingsWindow
    const seen = service.state.getSnapshot()
    expect(seen).toEqual({ open: false, activeId: undefined })
    expect(service.state.getSnapshot()).toBe(seen)
    service.open()
    expect(instance.getSnapshot()).toMatchObject({ open: true, activeId: undefined })
    service.open('models')
    expect(service.state.getSnapshot()).toEqual({ open: true, activeId: 'models' })
    expect(service.state.getSnapshot()).toBe(service.state.getSnapshot())
    service.close()
    expect(instance.getSnapshot()).toMatchObject({ open: false, activeId: undefined })
    const listener = vi.fn()
    const off = service.state.subscribe(listener)
    instance.actions.open()
    expect(listener).toHaveBeenCalled()
    off()
  }, COLD_BOOT_TIMEOUT_MS)

  it('sorts its overlay entries ahead of the default-order entries and gives the status row the shared sources', async ({ start }) => {
    const c = await start()
    expect(windowEntry(c)[0]!.options.order).toBe(-100)
    expect(statusEntry(c)).toHaveLength(1)
    expect(statusEntry(c)[0]!.options.order).toBe(-100)
    const overlay = c.ctx.slots.entries('shell.overlay').map(entry => entry.options.id)
    expect(overlay.indexOf('settings-window')).toBeLessThan(overlay.indexOf('host-release-change'))
    const injected = (statusEntry(c)[0]!.inject as () => HiddenSidebarStatusInjected)()
    const row = injectedOf(c)
    expect(injected.hooks.sidebarHidden).toBe(c.ctx.layout.sidebarHidden)
    expect(injected.hooks.desktopUpdate).toBe(row.hooks.desktopUpdate)
    expect(injected.hooks.connectionState).toBe(row.hooks.connectionState)
    expect(injected.hooks.sidebarHidden.getSnapshot()).toBe(false)
    const release = c.ctx.layout.hideSidebar()
    expect(injected.hooks.sidebarHidden.getSnapshot()).toBe(true)
    release()
    expect(injected.hooks.sidebarHidden.getSnapshot()).toBe(false)
  }, COLD_BOOT_TIMEOUT_MS)

  it('does not require ui-layout to load: the service stays when the layout is unloaded', async ({ start }) => {
    const c = await start()
    await c.unload('@deepseek-ai/dsh-client-ui-layout')
    await c.flush()
    // shell.overlay is declared by ui-layout, so every overlay entry leaves with it; the service does not.
    expect(statusEntry(c)).toHaveLength(0)
    c.ctx.settingsWindow.open()
    expect(c.ctx.settingsWindow.state.getSnapshot().open).toBe(true)
  }, COLD_BOOT_TIMEOUT_MS)

  it('keeps the window and the service available after the sidebar is unloaded', async ({ start }) => {
    const c = await start()
    await c.unload(SIDEBAR)
    await c.flush()
    expect(c.ctx.slots.entries('sidebar.settings')).toEqual([])
    expect(windowEntry(c)).toHaveLength(1)
    c.ctx.settingsWindow.open('general')
    expect(c.ctx.settingsWindow.state.getSnapshot()).toEqual({ open: true, activeId: 'general' })
  }, COLD_BOOT_TIMEOUT_MS)

  withoutSettingsAccess('leaves the trigger row, the window and the service out while the current Peer may not read the settings description', async ({ start }) => {
    const c = await start()
    expect(c.ctx.slots.entries('sidebar.settings')).toEqual([])
    expect(windowEntry(c)).toEqual([])
    expect(statusEntry(c)).toEqual([])
    expect(c.ctx.get('settingsWindow')).toBeUndefined()
    expect(c.ctx.shortcuts.catalog.getSnapshot().some(row => row.id === 'settings.open')).toBe(false)
    for (const name of CHILD_NAMES) expect(c.ctx.slots.spec(name)).toBeUndefined()
  }, COLD_BOOT_TIMEOUT_MS)

  it('reports whether a plugin fills the settings.frame seat, with a stable snapshot', async ({ start }) => {
    const c = await start()
    const { frameFilled } = windowInjectedOf(c).hooks
    expect(frameFilled.getSnapshot()).toBe(false)
    const listener = vi.fn()
    const off = frameFilled.subscribe(listener)
    const dispose = c.ctx.slots.register({ name: 'settings.frame' }, () => null)
    await Promise.resolve()
    expect(listener).toHaveBeenCalled()
    expect(frameFilled.getSnapshot()).toBe(true)
    expect(frameFilled.getSnapshot()).toBe(frameFilled.getSnapshot())
    dispose()
    await Promise.resolve()
    expect(frameFilled.getSnapshot()).toBe(false)
    off()
  }, COLD_BOOT_TIMEOUT_MS)

  it('projects the section ledger: product sections in order, defaults for bare rows, stable snapshots', async ({ start }) => {
    const c = await start()
    const { sections } = windowInjectedOf(c).hooks
    const product = sections.getSnapshot()
    expect(product.map(row => row.id)).toEqual(PRODUCT_SECTIONS)
    c.ctx.slots.register({ name: 'settings.section', id: 'z', order: 1_000, label: 'Z' } as never, () => null)
    // No order and no label: both projection defaults apply, and order 0 sorts among the product rows.
    c.ctx.slots.register({ name: 'settings.section', id: 'a' } as never, () => null)
    const rows = sections.getSnapshot()
    expect(rows.at(-1)).toEqual({ id: 'z', order: 1_000, label: 'Z' })
    expect(rows.find(row => row.id === 'a')).toEqual({ id: 'a', order: 0, label: '' })
    expect(rows.map(row => row.order)).toEqual([...rows.map(row => row.order)].sort((x, y) => x - y))
    // Snapshot identity is stable until the ledger moves (uSES contract).
    expect(sections.getSnapshot()).toBe(rows)
    const listener = vi.fn()
    const off = sections.subscribe(listener)
    c.ctx.slots.register({ name: 'settings.section', id: 'b', order: 1, label: 'B' } as never, () => null)
    await Promise.resolve()
    expect(listener).toHaveBeenCalled()
    expect(sections.getSnapshot()).not.toBe(rows)
    off()
  })

  it('shows Account first only while signed in and removes it on sign-out', async ({ start }) => {
    const c = await start()
    const { sections } = windowInjectedOf(c).hooks
    await c.mock.streams.opened('account/watch', 1)
    expect(sections.getSnapshot().map(row => row.id)).toEqual(PRODUCT_SECTIONS)
    c.mock.streams.push('account/watch', { type: 'snapshot', state: { status: 'credential-stored', attempt: null } })
    await vi.waitFor(() => {
      expect(sections.getSnapshot().map(row => row.id)).toEqual(['account', ...PRODUCT_SECTIONS])
    })
    c.mock.streams.push('account/watch', { type: 'snapshot', state: { status: 'credential-stored', attempt: null } })
    await vi.waitFor(() => { expect(sections.getSnapshot().filter(row => row.id === 'account')).toHaveLength(1) })
    c.mock.streams.push('account/watch', { type: 'snapshot', state: { status: 'signed-out', attempt: null } })
    await vi.waitFor(() => { expect(sections.getSnapshot().map(row => row.id)).toEqual(PRODUCT_SECTIONS) })
  })

  it('projects the roster Connection control without copying its state; reconnect opens a new $events generation', async ({ start }) => {
    const c = await start()
    const injected = injectedOf(c)
    expect(injected.hooks.connectionState).toBe(c.connection.state)
    expect(injected.hooks.connectionState.getSnapshot()).toBe('connected')
    injected.reconnect()
    await c.mock.streams.opened('$events', 2)
    await vi.waitFor(() => { expect(c.connection.state.getSnapshot()).toBe('connected') })
  })

  it('projects onboarding entries into stable coordinator order', async ({ start }) => {
    const c = await start()
    const { onboardingSteps } = windowInjectedOf(c).hooks
    expect(onboardingSteps.getSnapshot()).toEqual(PRODUCT_ONBOARDING)
    c.ctx.slots.register({ name: 'settings.onboarding', id: 'credential', order: 0 } as never, () => null)
    c.ctx.slots.register({ name: 'settings.onboarding', id: 'welcome', order: -100 } as never, () => null)
    c.ctx.slots.register({ name: 'settings.onboarding', id: 'default-order' } as never, () => null)
    const steps = onboardingSteps.getSnapshot()
    expect(steps.filter(step => !PRODUCT_ONBOARDING.some(known => known.id === step.id))).toEqual([
      { id: 'welcome', order: -100 },
      { id: 'credential', order: 0 },
      { id: 'default-order', order: 0 },
    ])
    expect(onboardingSteps.getSnapshot()).toBe(steps)
    const listener = vi.fn()
    const off = onboardingSteps.subscribe(listener)
    c.ctx.slots.register({ name: 'settings.onboarding', id: 'later', order: 10 } as never, () => null)
    await Promise.resolve()
    expect(listener).toHaveBeenCalledOnce()
    off()
  })

  it('re-registers after the declarer reloads: the cascade removes the shell, the rebuilt declaration takes it back', async ({ start }) => {
    const c = await start()
    const before = c.ctx.slots.entries('sidebar.settings')[0]
    expect(before).toBeDefined()
    await c.reload(SIDEBAR)
    await c.flush()
    expect(c.ctx.slots.entries('sidebar.settings').map(entry => entry.component)).toEqual([SettingsRoot])
    expect(c.ctx.slots.entries('sidebar.settings')[0]).not.toBe(before)
    for (const name of ROW_CHILD_NAMES) expect(c.ctx.slots.spec(name)).toEqual(ROW_CHILD_SPECS[name])
    // The window and its seats belong to shell.overlay, not to the sidebar, and stay put.
    expect(windowEntry(c)).toHaveLength(1)
    for (const name of CHILD_NAMES) expect(c.ctx.slots.spec(name)).toEqual(CHILD_SPECS[name])
  })

  it('unregisters the shell and collapses every child slot when its row unloads', async ({ start }) => {
    const c = await start()
    await c.unload(SELF)
    await c.flush()
    expect(c.ctx.slots.entries('sidebar.settings')).toHaveLength(0)
    expect(windowEntry(c)).toHaveLength(0)
    expect(c.ctx.get('settingsWindow')).toBeUndefined()
    for (const name of [...ROW_CHILD_NAMES, ...CHILD_NAMES]) expect(c.ctx.slots.spec(name)).toBeUndefined()
  })
})
