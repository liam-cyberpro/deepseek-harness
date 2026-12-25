/**
 * Settings shell contract — the types of the `sidebar.settings` occupant and the
 * `shell.overlay` Settings window this package renders. They live here rather than in ui-settings because they
 * reference the sidebar's own slot type: ui-settings is the settings domain's
 * base layer and must not depend on any `ui-*` presentation package, or the
 * reference graph closes a cycle through ui-sidebar → ui-layout → ui-theme.
 * The settings SLOT types (what registrants contribute) stay in ui-settings.
 */
import type { ConnectionState } from '@deepseek-ai/dsh-client-connection/client'
import type {
  HostObservable, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls ui-sidebar's SlotMap merge (the 'sidebar.settings' entry)
// into every program that sees this contract.
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
// Type-only: pulls the settings slot declarations the shell renders into.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { PropsStore } from '@deepseek-ai/dsh-client-store'
import type { createSettingsShellStore } from './shell-store.ts'
import type { ShortcutCatalogEntry } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { DesktopUpdateView } from '../types.ts'

/** One nav row projected from a settings.section registration's options. */
export interface SettingsSectionRow {
  id: string
  order: number
  label: string
}

/** One ordered onboarding step projected from a slot registration. */
export interface SettingsOnboardingStep {
  id: string
  order: number
}

/**
 * Registrant-private injected share of the settings trigger row (assembled in
 * apply): connection state arrives as a hook-compartment source, while the
 * reconnect command remains a plain callback.
 */
export type SettingsRootInjected = {
  /** Request the current shell-owned update action. */
  openDesktopUpdate: () => void
  /** Request a fresh logical generation and physical WebSocket immediately. */
  reconnect: () => void
  hooks: {
    /** Effective command presentation, shared with the reference. */
    shortcuts: HostObservable<readonly ShortcutCatalogEntry[]>
    /** Shared Electron status for both sidebar locations. */
    desktopUpdate: HostObservable<DesktopUpdateView>
    /** Connection-owned state for the current Host connection. */
    connectionState: HostObservable<ConnectionState | undefined>
  }
}

/**
 * Full component props of the settings trigger row, the `sidebar.settings`
 * occupant (wide/rail state from the sidebar owner share, the declared render
 * shares and the injected face). The declared store shares modal visibility
 * and the reopened onboarding editor with the Settings window.
 */
export type SettingsRootComponentProps =
  PropsRuntime<'sidebar.settings'>
  & PropsRenderSlots<'settings.launcher' | 'settings.trigger'>
  & InjectFace<SettingsRootInjected>
  & PropsLocale<'settings'>
  & PropsStore<ReturnType<typeof createSettingsShellStore>>

/**
 * Registrant-private injected share of the Settings window (assembled in
 * apply): the ledger projections and the frame seat's occupancy arrive as hook-compartment sources.
 */
export type SettingsWindowInjected = {
  hooks: {
    /** Whether a plugin fills the `settings.frame` seat. */
    frameFilled: HostObservable<boolean>
    /** settings.section ledger projected into ordered nav rows. */
    sections: HostObservable<readonly SettingsSectionRow[]>
    /** settings.onboarding ledger projected into coordinator order. */
    onboardingSteps: HostObservable<readonly SettingsOnboardingStep[]>
  }
}

/**
 * Full component props of the Settings window, the `shell.overlay` entry
 * `settings-window`: the declared render shares, the injected face and the
 * store shared with the trigger row.
 */
export type SettingsWindowComponentProps =
  PropsRuntime<'shell.overlay'>
  & PropsRenderSlots<
    | 'settings.frame'
    | 'settings.header'
    | 'settings.action'
    | 'settings.close'
    | 'settings.section'
    | 'settings.section.icon'
    | 'settings.onboarding'
  >
  & InjectFace<SettingsWindowInjected>
  & PropsLocale<'settings'>
  & PropsStore<ReturnType<typeof createSettingsShellStore>>

/**
 * Registrant-private injected share of the hidden-sidebar status row, the
 * `shell.overlay` entry `settings-sidebar-status`: the same connection and
 * update sources the trigger row reads, plus whether the sidebar is hidden.
 */
export type HiddenSidebarStatusInjected = {
  /** Request the current shell-owned update action. */
  openDesktopUpdate: () => void
  /** Request a fresh logical generation and physical WebSocket immediately. */
  reconnect: () => void
  hooks: {
    /** Whether `ctx.layout.hideSidebar()` currently hides the sidebar. */
    sidebarHidden: HostObservable<boolean>
    /** Shared Electron status for every location. */
    desktopUpdate: HostObservable<DesktopUpdateView>
    /** Connection-owned state for the current Host connection. */
    connectionState: HostObservable<ConnectionState | undefined>
  }
}
