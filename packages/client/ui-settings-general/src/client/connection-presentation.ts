/**
 * Connection pill presentation shared by the sidebar trigger row and the
 * overlay status row: both show the same recovery sequence for the same
 * connection state, whichever one is on screen.
 */
import { useLayoutEffect, useRef, useState } from 'react'
import type { ConnectionState } from '@deepseek-ai/dsh-client-connection/client'
import type { ConnectionIndicatorState } from '@deepseek-ai/dsh-client-ui-primitives'

const RECOVERY_CONFIRMATION_MS = 2_000

/** Minimum visible time for the connecting pill; shorter attempts read as flicker. */
const CONNECTING_MIN_VISIBLE_MS = 800

/**
 * Turn the live connection state into the pill to show: the connecting pill
 * stays for its minimum time, and a recovery confirmation follows for two seconds.
 * Component-local timers only; the state itself arrives through the caller's framework hook.
 * @param connectionState - current Host connection state.
 * @returns the pill to draw, or undefined while connected and quiet.
 */
export function useConnectionPresentation(connectionState: ConnectionState | undefined): ConnectionIndicatorState | undefined {
  const [showRecovery, setShowRecovery] = useState(false)
  const [holdConnecting, setHoldConnecting] = useState(false)
  const connectingShownAt = useRef<number | undefined>(undefined)
  const previousConnectionState = useRef(connectionState)

  useLayoutEffect(() => {
    const previous = previousConnectionState.current
    previousConnectionState.current = connectionState
    if (connectionState !== 'connected') {
      setShowRecovery(false)
      return
    }
    if (previous !== 'disconnected' && previous !== 'connecting') return
    setShowRecovery(true)
  }, [connectionState])

  // The confirmation window starts when the recovered pill becomes visible,
  // which the connecting minimum-visible hold can delay past the transition.
  useLayoutEffect(() => {
    if (!showRecovery || holdConnecting) return
    const timeout = window.setTimeout(() => { setShowRecovery(false) }, RECOVERY_CONFIRMATION_MS)
    return () => { window.clearTimeout(timeout) }
  }, [showRecovery, holdConnecting])

  useLayoutEffect(() => {
    if (connectionState === 'connecting') {
      connectingShownAt.current = Date.now()
      return
    }
    const shownAt = connectingShownAt.current
    if (shownAt === undefined) return
    connectingShownAt.current = undefined
    const remaining = CONNECTING_MIN_VISIBLE_MS - (Date.now() - shownAt)
    if (remaining <= 0) return
    setHoldConnecting(true)
    const timeout = window.setTimeout(() => { setHoldConnecting(false) }, remaining)
    return () => {
      window.clearTimeout(timeout)
      setHoldConnecting(false)
    }
  }, [connectionState])

  if (connectionState === 'connecting' || holdConnecting) return 'connecting'
  if (connectionState === 'disconnected') return 'disconnected'
  if (showRecovery) return 'recovered'
  return undefined
}
