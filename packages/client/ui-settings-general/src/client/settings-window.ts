/**
 * The `settingsWindow` service: open and close the Settings window without
 * the sidebar, over the shell store the window and the trigger row share.
 */
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { createSettingsShellStore } from './shell-store.ts'

/** What the Settings window shows now. */
export interface SettingsWindowState {
  /** Whether the window is open. */
  readonly open: boolean
  /** Section the window was asked to show, or undefined for the first section; absent while closed. */
  readonly activeId: string | undefined
}

/** Open and close the Settings window (ctx.settingsWindow). */
export interface SettingsWindow {
  /**
   * Open the window.
   * @param sectionId - registered section to show; absent opens the default section.
   */
  open(sectionId?: string): void
  /** Close the window and forget its selected section. */
  close(): void
  /** Open flag and requested section; the snapshot object stays the same until one of them changes. */
  readonly state: ObservableSnapshot<SettingsWindowState>
}

type ShellInstance = ReturnType<ReturnType<typeof createSettingsShellStore>['create']>

/**
 * Service over one shell store instance.
 * @param shell - the instance shared with the trigger row and the window entry.
 * @returns the service published as `ctx.settingsWindow`.
 */
export function createSettingsWindow(shell: ShellInstance): SettingsWindow {
  let projected: SettingsWindowState = { open: shell.getSnapshot().open, activeId: shell.getSnapshot().activeId }
  return {
    open: (sectionId) => {
      if (sectionId === undefined) shell.actions.open()
      else shell.actions.openSection(sectionId)
    },
    close: () => { shell.actions.close() },
    state: {
      getSnapshot: () => {
        const { open, activeId } = shell.getSnapshot()
        if (open !== projected.open || activeId !== projected.activeId) projected = { open, activeId }
        return projected
      },
      subscribe: listener => shell.subscribe(listener),
    },
  }
}
