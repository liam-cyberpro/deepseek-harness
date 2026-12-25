/** Shared settings viewing state for its mouse and command entry points. */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'

type State = {
  open: boolean
  activeId: string | undefined
  /** Onboarding editor the launcher asked to reopen outside first-run onboarding. */
  requestedOnboarding: string | undefined
}
type Actions = {
  open(draft: State): void
  close(draft: State): void
  select(draft: State, id: string): void
  openSection(draft: State, id: string): void
  requestOnboarding(draft: State, id: string): void
  clearOnboardingRequest(draft: State): void
}

/**
 * Declare the settings dialog state and its complete mutation API. One handle
 * serves the sidebar trigger row, the overlay window and the `settingsWindow` service.
 * @returns one root-scoped store handle for the settings shell.
 */
export function createSettingsShellStore(): EngineStoreHandle<State, Actions> {
  return defineStore({
    init: (): State => ({ open: false, activeId: undefined as string | undefined, requestedOnboarding: undefined as string | undefined }),
    actions: {
      open: (d) => { d.open = true },
      close: (d) => { d.open = false; d.activeId = undefined },
      select: (d, id: string) => { d.activeId = id },
      openSection: (d, id: string) => { d.activeId = id; d.open = true },
      // Reopening an onboarding editor takes the panel down first, as `close` does.
      requestOnboarding: (d, id: string) => { d.open = false; d.activeId = undefined; d.requestedOnboarding = id },
      clearOnboardingRequest: (d) => { d.requestedOnboarding = undefined },
    },
  })
}
