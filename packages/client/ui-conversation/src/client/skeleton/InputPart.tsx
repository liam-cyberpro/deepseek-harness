import type { InputZone, ConversationInputPartComponentProps } from '../contract/slots.ts'

type DockPartProps = Pick<ConversationInputPartComponentProps, 'renderSlot' | 'useSession' | 'useInput'> & {
  only: string | undefined
  notify: InputZone['notify']
}

/**
 * The dock strip of one Session: every registered dock entry, or only the entry with id `only`.
 * Subscribes to the Session and its input state, as the composer does for its own strip.
 */
function DockPart({ renderSlot, useSession, useInput, only, notify }: DockPartProps) {
  const session = useSession(snapshot => snapshot)
  const input = useInput(state => state)
  // A caller's owner value replaces an entry's own wiring, so the key exists only when the caller gave one.
  const zone: InputZone = { session, input, ...(notify === undefined ? {} : { notify }) }
  return renderSlot('conversation.input.dock', zone, only === undefined ? undefined : { only })
}

/**
 * Draw one session part of the composer: the permission control, or the dock strip.
 * The component only places what the two slots' entries register; choosing a preset,
 * the full-access warning and every command stay with those entries.
 * @param props - Factory input and the Session-scoped standard kit.
 * @returns the part's slot outlet, with no wrapper element of its own.
 */
export function InputPart(props: ConversationInputPartComponentProps) {
  if (props.part === 'permission') {
    return props.renderSlot('conversation.input.permission', { locked: props.locked })
  }
  return (
    <DockPart
      renderSlot={props.renderSlot}
      useSession={props.useSession}
      useInput={props.useInput}
      only={props.only}
      notify={props.notify}
    />
  )
}
