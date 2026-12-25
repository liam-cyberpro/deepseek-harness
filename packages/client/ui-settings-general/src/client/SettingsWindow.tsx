/**
 * The Settings window and its onboarding steps, the `shell.overlay` entry
 * `settings-window`. Modal open state and the active section id belong to the
 * declared owner store, shared with the sidebar trigger row and the
 * `settingsWindow` service, so the window works with the sidebar hidden. The
 * dialog (portal, backdrop, useModalLayer, Escape and focus return) is always
 * SettingsDialog; its content is the `settings.frame` seat's occupant, or the
 * default SettingsPanel when no plugin fills it. The onboarding coordinator mounts exactly one ordered registrant
 * while the sessions-derived empty-Hero fact is active; visible dialog chrome
 * belongs to the step, so a mounted-but-deciding step paints nothing here.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { SettingsWindowComponentProps } from './shell-contract.ts'
import { resolveActiveSection, SettingsDialog, SettingsPanel } from './SettingsPanel.tsx'

/**
 * Render the settings window and the onboarding step.
 * @param props - composed slot props (contract/slots.ts).
 * @returns the window element tree, empty while closed.
 */
export function SettingsWindow(props: SettingsWindowComponentProps) {
  const {
    useSections, useOnboardingSteps, useSessions, useFrameFilled, renderSlot, useStore, actions,
  } = props
  const { open, activeId, requestedOnboarding } = useStore(state => state)
  const { close, openSection, clearOnboardingRequest } = actions
  const titleId = useId()
  const framed = useFrameFilled(filled => filled)
  const [completedOnboarding, setCompletedOnboarding] = useState<ReadonlySet<string>>(() => new Set())

  // The ledger tick keeps the nav rows fresh: registrants re-register with
  // freshly localized text on locale change, and the header/close seats
  // re-render through their own outlets' subscriptions.
  const rows = useSections(s => s)
  const onboardingSteps = useOnboardingSteps(s => s)
  const active = resolveActiveSection(rows, activeId)
  const onboardingActive = useSessions((state) => {
    const main = Object.values(state.byId)
      .find(session => (session.retainedBy.mainView ?? 0) > 0)
    return state.phase === 'ready' && (main === undefined || main.blank)
  })
  const onboardingStep = requestedOnboarding !== undefined
    ? onboardingSteps.find(step => step.id === requestedOnboarding)
    : onboardingActive
      ? onboardingSteps.find(step => !completedOnboarding.has(step.id))
      : undefined

  useEffect(() => {
    if (onboardingActive) return
    setCompletedOnboarding(new Set())
  }, [onboardingActive])

  const onboardingStepSeen = useRef(onboardingStep)
  // An onboarding step owns the viewport and marks `#root` inert. The panel portals
  // beside `#root`, outside that mark, so a step that appears while the panel is open
  // takes the panel down rather than leaving it focusable behind the onboarding mask.
  useEffect(() => {
    const appeared = onboardingStepSeen.current === undefined && onboardingStep !== undefined
    onboardingStepSeen.current = onboardingStep
    if (appeared && open) close()
  }, [onboardingStep, open, close])

  const completeOnboardingStep = useCallback((id: string) => {
    clearOnboardingRequest()
    setCompletedOnboarding((previous) => {
      if (previous.has(id)) return previous
      return new Set([...previous, id])
    })
  }, [clearOnboardingRequest])

  return (
    <>
      {open && (
        <SettingsDialog framed={framed} titleId={titleId} onClose={close}>
          {renderSlot('settings.frame', {
            rows,
            activeId: active,
            onSelect: actions.select,
            onClose: close,
            titleId,
            renderSection: id => renderSlot('settings.section', { close }, { only: id }),
          }, { fallback: (
            <SettingsPanel
              rows={rows}
              renderSlot={renderSlot}
              activeId={active}
              titleId={titleId}
              onSelect={actions.select}
              onClose={close}
            />
          ) })}
        </SettingsDialog>
      )}
      {/* Dialog chrome and `#root` inert ownership live inside each step's
          visible branch. A step still deciding (private facts loading)
          renders null, so nothing paints or blocks while it decides. */}
      {onboardingStep !== undefined && renderSlot('settings.onboarding', {
        stepId: onboardingStep.id,
        explicit: requestedOnboarding !== undefined,
        complete: () => { completeOnboardingStep(onboardingStep.id) },
        openSection,
      }, { only: onboardingStep.id })}
    </>
  )
}
