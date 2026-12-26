/**
 * Frozen service contract of the slash pipeline. Types only. The
 * InputTriggerService implementation publishes this face as `ctx.inputTriggers`; sources
 * see registerSource alone, the conversation wiring layer resolves its
 * per-session controller through sessionOf.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { InputTriggerCandidate, InputTriggerSource, PickOutcome, TokenSpan } from '../types.ts'
import type { InputTriggerController } from './controller.ts'

/** Construction options of a separate menu engine for a second input box ({@link InputTriggerServiceContract.open}). */
export interface InputTriggerBoxOptions {
  /** A held session's context, as for `sessionOf`. */
  readonly sessionCtx: ClientContext
  /** Source names this box asks, for example `['skill', 'reference']`. */
  readonly sources: readonly string[]
  /**
   * Sources whose rows are shown but never run: a pick hands back the row
   * through `onOutcome` and the source's `onPick` is not called. Absent = none.
   */
  readonly rowsOnly?: readonly string[]
  /**
   * Drops a row before it reaches the menu; the menu closes when no group has
   * rows left. A filter that throws is logged and fails the group it ran on,
   * as a failing source does.
   */
  readonly filter?: (source: string, item: InputTriggerCandidate) => boolean
  /**
   * Takes every pick in place of the session's input events. Returns true when
   * the box applied it; false on a drill step leaves the folder trail unshown.
   * Not called when the source answers `'handled'` or undefined. `'handled'`
   * means the source already acted on the SESSION, not on this box: the menu
   * closes, this box's text stays, and any text removal, popup or notice goes
   * to the session's own composer. List such a source in `rowsOnly` to get its
   * row here and have nothing run.
   */
  readonly onOutcome: (result: InputTriggerBoxResult) => boolean
}

/** What a box hands to `onOutcome`: a source's pick outcome, or the picked row of a `rowsOnly` source. */
export type InputTriggerBoxResult =
  | {
    readonly kind: 'outcome'
    readonly source: string
    readonly span: TokenSpan
    readonly outcome: Exclude<PickOutcome, 'handled' | undefined>
  }
  | {
    /**
     * The row carries no pick action: a drill pick on a folder row looks the
     * same as a settling pick. Use `rowsOnly` for sources without folders.
     */
    readonly kind: 'row'
    readonly source: string
    readonly span: TokenSpan
    readonly candidate: InputTriggerCandidate
  }

/**
 * A menu engine owned by one second input box: its own word, highlight and
 * closed state, separate from `sessionOf`'s controller. It exposes no
 * `onSpace`, `adjudicate` or `openReference`, because those make a source act
 * on the session's own input.
 */
export interface InputTriggerBox extends Pick<
  InputTriggerController,
  'menu' | 'headers' | 'track' | 'arbitrate' | 'pick' | 'pickCrumb' | 'hover' | 'dismiss'
> {
  /** Closes the menu and stops its lists. Safe to call twice; also runs when the session scope ends. */
  dispose(): void
}

/** The `ctx.inputTriggers` service face. */
export interface InputTriggerServiceContract {
  /**
   * Register one trigger source; duplicate trigger/name pairs throw.
   * @param src - source that discovers and resolves slash or reference candidates.
   * @returns effect disposer removing this source.
   */
  registerSource(src: InputTriggerSource): () => void
  /**
   * Resolve the lazy controller owned by one session scope.
   * @param actx - session-scoped Client context.
   * @returns controller that dies with that scope.
   */
  sessionOf(actx: ClientContext): InputTriggerController
  /**
   * Make a separate menu engine for a second input box on a held session. Unlike
   * `sessionOf` it always makes a new engine, never warms a source (the list is
   * fetched at the first trigger, through the source's own cache), and sends none
   * of the session's input events.
   * @param options - the session, the sources asked, and the pick handler.
   * @returns the box; call `dispose()` when the input box goes away.
   * @throws when the Context no longer belongs to a retained Session generation.
   */
  open(options: InputTriggerBoxOptions): InputTriggerBox
}
