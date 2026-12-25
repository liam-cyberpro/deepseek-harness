/**
 * Settings trigger row, the `sidebar.settings` occupant: the launcher or the
 * Settings button, the connection recovery pill and the desktop update
 * indicator. The Settings window and the onboarding steps are not drawn here:
 * SettingsWindow draws them from `shell.overlay`, so they work while the
 * sidebar is hidden. This row only reads and writes the shared shell store
 * (open state, the reopened onboarding editor). Accessible names resolve from
 * localized content (trigger: shell locale).
 */
import clsx from 'clsx'
import { ConnectionIndicator, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SettingsRootComponentProps } from './shell-contract.ts'
import css from './SettingsRoot.module.css'
import { DesktopUpdateIndicator } from './DesktopUpdateIndicator.tsx'
import { useConnectionPresentation } from './connection-presentation.ts'

/**
 * Render the settings trigger row.
 * @param props - composed slot props (contract/slots.ts).
 * @returns the settings trigger row element tree.
 */
export function SettingsRoot(props: SettingsRootComponentProps) {
  const {
    wide, reconnect, useConnectionState, renderSlot, t,
    useDesktopUpdate, openDesktopUpdate, useStore, actions, useShortcuts,
  } = props
  const { open } = useStore(state => state)
  const shortcut = useShortcuts(rows => rows.find(row => row.id === 'settings.open'))
  const desktopUpdate = useDesktopUpdate(state => state)
  const connectionIndicator = useConnectionPresentation(useConnectionState(state => state))

  return (
    <div className={clsx(css.triggerRow, !wide && css.railRow)}>
      {renderSlot('settings.launcher', {
        wide, settingsOpen: open, openSettings: (sectionId) => {
          if (sectionId === undefined) actions.open()
          else actions.openSection(sectionId)
        },
        ...(shortcut?.keys.length ? { settingsShortcut: { keys: shortcut.keys, aria: shortcut.aria } } : {}),
        openOnboarding: (id) => { actions.requestOnboarding(id) },
      }, { fallback: <Tooltip disabled={open} label={t('trigger')} shortcutKeys={shortcut?.keys}>
        <button
          type="button"
          className={clsx(css.trigger, !wide && css.rail)}
          aria-label={t('trigger')}
          aria-keyshortcuts={shortcut?.aria}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => { actions.open() }}
        >
          {renderSlot('settings.trigger', { wide })}
        </button>
      </Tooltip> })}
      <ConnectionIndicator
        state={wide && desktopUpdate.presentation?.phase !== 'installing' ? connectionIndicator : undefined}
        disconnectedLabel={t('connection.error')}
        connectingLabel={t('connection.connecting')}
        recoveredLabel={t('connection.connected')}
        reconnectActionLabel={t('connection.reconnect')}
        restartActionLabel={t('connection.restart')}
        onReconnect={reconnect}
      />
      <DesktopUpdateIndicator wide={wide} hidden={connectionIndicator !== undefined && desktopUpdate.presentation?.phase !== 'installing'}
        t={t} view={desktopUpdate} onOpen={openDesktopUpdate} />
    </div>
  )
}
