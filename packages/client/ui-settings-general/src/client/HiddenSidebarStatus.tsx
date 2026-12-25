/**
 * Connection recovery and desktop update status for a hidden sidebar: the
 * parts of the sidebar's trigger row that report something, drawn at the
 * frame's bottom left from `shell.overlay`. Each part renders nothing while it
 * has nothing to say. The trigger row's own copies sit in the hidden sidebar
 * column (zero width, `visibility: hidden`, inert), so the parts are never on
 * screen twice.
 */
import { ConnectionIndicator } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { HiddenSidebarStatusInjected } from './shell-contract.ts'
import { DesktopUpdateIndicator } from './DesktopUpdateIndicator.tsx'
import { useConnectionPresentation } from './connection-presentation.ts'
import css from './HiddenSidebarStatus.module.css'

/** Props of the status entry: the overlay seat, the injected face and the settings locale seat. */
export type HiddenSidebarStatusProps = PropsRuntime<'shell.overlay'>
  & PropsLocale<'settings'>
  & InjectFace<HiddenSidebarStatusInjected>

/** The row itself; mounted only while the sidebar is hidden so its timers start with it. */
function StatusRow({
  useDesktopUpdate, useConnectionState, openDesktopUpdate, reconnect, t,
}: Pick<HiddenSidebarStatusProps, 'useDesktopUpdate' | 'useConnectionState' | 'openDesktopUpdate' | 'reconnect' | 't'>) {
  const desktopUpdate = useDesktopUpdate(state => state)
  const connectionIndicator = useConnectionPresentation(useConnectionState(state => state))
  const installing = desktopUpdate.presentation?.phase === 'installing'
  return (
    <div className={css.row} data-settings-status>
      <ConnectionIndicator
        state={installing ? undefined : connectionIndicator}
        disconnectedLabel={t('connection.error')}
        connectingLabel={t('connection.connecting')}
        recoveredLabel={t('connection.connected')}
        reconnectActionLabel={t('connection.reconnect')}
        restartActionLabel={t('connection.restart')}
        onReconnect={reconnect}
      />
      <DesktopUpdateIndicator wide hidden={connectionIndicator !== undefined && !installing}
        t={t} view={desktopUpdate} onOpen={openDesktopUpdate} />
    </div>
  )
}

/**
 * Render the status row while the sidebar is hidden.
 * @param props - framework-bound sidebar, connection and update state, commands and locale.
 * @returns the status row, or nothing while the sidebar is shown.
 */
export function HiddenSidebarStatus(props: HiddenSidebarStatusProps) {
  const { useSidebarHidden, useDesktopUpdate, useConnectionState, openDesktopUpdate, reconnect, t } = props
  if (!useSidebarHidden(hidden => hidden)) return null
  return <StatusRow useDesktopUpdate={useDesktopUpdate} useConnectionState={useConnectionState}
    openDesktopUpdate={openDesktopUpdate} reconnect={reconnect} t={t} />
}
