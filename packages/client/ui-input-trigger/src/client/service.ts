/**
 * InputTriggerService (`ctx.inputTriggers`): the root half of the trigger pipeline — the
 * stateless source registry plus the per-session controller map and the boxes
 * opened for second input boxes. Every piece
 * of mutable interaction state (hit, menu, fetch) lives on the
 * {@link InputTriggerController}; the service only registers sources, resolves
 * controllers by session scope, and relays roster changes.
 */
import { Service } from '@deepseek-ai/cordis'
import type { Context } from '@deepseek-ai/cordis'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ISessions, SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import { WeakMapWithValues } from '@deepseek-ai/dsh-util-values'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { InputTriggerSource } from '../types.ts'
import { InputTriggerController } from './controller.ts'
import type { InputTriggerBox, InputTriggerBoxOptions, InputTriggerServiceContract } from './contract.ts'

/**
 * All mutable service state in one holder: cordis service methods run behind
 * the caller-ctx tracker, so mutation goes through one property read — never
 * field assignment on `this`.
 */
interface LiveState {
  /** Registration order = menu group order = matchSpace/matchEnter poll order. */
  readonly sources: InputTriggerSource[]
  /**
   * Per-session controllers for `sessionOf` lookup only (one per session);
   * entries are deleted by their scope disposer.
   */
  readonly controllers: WeakMapWithValues<SessionBinding, InputTriggerController>
  /**
   * Every live controller, the sessions' own and the boxes' (several per
   * session): the set that hears language changes and source changes.
   */
  readonly notified: Set<InputTriggerController>
}

/** The `ctx.inputTriggers` trigger pipeline service (root registry + controller resolution). */
export class InputTriggerService extends Service implements InputTriggerServiceContract {
  static inject = ['sessions']

  private readonly live: LiveState = {
    sources: [], controllers: new WeakMapWithValues(), notified: new Set(),
  }

  /**
   * @param ctx - owning root context (the service registers itself as `slash`).
   */
  constructor(ctx: Context) {
    super(ctx, 'inputTriggers')
    ctx.on('locale/change', () => {
      for (const controller of this.live.notified) controller.refreshOpenMenu()
    })
  }

  /**
   * Register one trigger source. Live session controllers are notified so a
   * source arriving after scope birth still warms and joins the lexicon.
   * @param src - the source; (trigger, name) must be unique — duplicates throw.
   * @returns the disposer (callers wrap registration in ctx.effect). Disposal
   * while a controller shows the source's menu group drops that group.
   */
  registerSource(src: InputTriggerSource): () => void {
    const { live } = this
    if (live.sources.some(s => s.trigger === src.trigger && s.name === src.name)) {
      throw new Error(`slash source "${src.trigger}${src.name}" is already registered`)
    }
    live.sources.push(src)
    for (const controller of live.notified) {
      try {
        controller.sourceAdded(src)
      } catch (error) {
        // Contain faulty source callbacks (warm/subscribeLexicon): the
        // registration must stand with a usable disposer and the remaining
        // controllers must still be notified.
        console.error(`[ui-input-trigger] source "${src.trigger}${src.name}" late-registration setup failed:`, error)
      }
    }
    return () => {
      const at = live.sources.indexOf(src)
      if (at < 0) return
      live.sources.splice(at, 1)
      for (const controller of live.notified) controller.sourceRemoved(src)
    }
  }

  /**
   * Resolve the per-session controller for one session scope (lazy; the
   * scope disposer removes and disposes it). Construction warms the source
   * roster once — sessions are always agent-backed, so scope birth is the
   * single prewarm moment.
   * @param actx - session-scope ctx.
   * @returns the resident controller.
   * @throws when the Context no longer belongs to a retained Session generation.
   */
  sessionOf(actx: ClientContext): InputTriggerController {
    const binding = this.bindingOf(actx)
    const id = binding.sessionId
    const { live } = this
    const existing = live.controllers.get(binding)
    if (existing !== undefined) return existing
    const controller = new InputTriggerController({
      actx: binding.ctx,
      sessionId: id,
      roster: {
        sources: trigger => live.sources.filter(s => s.trigger === trigger).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
        all: () => live.sources,
      },
    })
    live.controllers.set(binding, controller)
    live.notified.add(controller)
    binding.ctx.effect(() => () => {
      controller.dispose()
      live.controllers.delete(binding)
      live.notified.delete(controller)
    }, 'slash: session controller')
    return controller
  }

  /**
   * Make a separate menu engine for a second input box on a held session. It
   * is a new controller on every call, limited to the named sources, that
   * never warms a source and hands picks to `onOutcome`; `sessionOf`'s
   * controller is untouched.
   * @param options - the session, the sources asked, and the pick handler.
   * @returns the box; its `dispose()` and the end of the session scope run one
   * shared cleanup.
   * @throws when the Context no longer belongs to a retained Session generation.
   */
  open(options: InputTriggerBoxOptions): InputTriggerBox {
    const binding = this.bindingOf(options.sessionCtx)
    const { live } = this
    const named = (source: InputTriggerSource) => options.sources.includes(source.name)
    // The controller is built inside the effect body: a scope that refuses the
    // effect throws before any controller exists, so nothing is left subscribed
    // to a source or listed in `notified`. The effect body runs synchronously.
    let box!: InputTriggerBox
    const cleanup = binding.ctx.effect(() => {
      const controller = new InputTriggerController({
        actx: binding.ctx,
        sessionId: binding.sessionId,
        roster: {
          sources: trigger => live.sources
            .filter(s => s.trigger === trigger && named(s))
            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
          all: () => live.sources.filter(named),
        },
        box: {
          sources: options.sources,
          rowsOnly: options.rowsOnly ?? [],
          ...options.filter === undefined ? {} : { filter: options.filter },
          onOutcome: options.onOutcome,
        },
      })
      live.notified.add(controller)
      box = {
        menu: controller.menu,
        headers: controller.headers,
        track: (draft, caret, guard, draftRev) => { controller.track(draft, caret, guard, draftRev) },
        arbitrate: (key, composing) => controller.arbitrate(key, composing),
        pick: (source, index, action) => { controller.pick(source, index, action) },
        pickCrumb: (source, index) => { controller.pickCrumb(source, index) },
        hover: (source, index) => { controller.hover(source, index) },
        dismiss: () => { controller.dismiss() },
        dispose: () => { void cleanup() },
      }
      return () => {
        controller.dispose()
        live.notified.delete(controller)
      }
    }, 'slash: input box controller')
    return box
  }

  /** The held session binding of a session scope; same error text for `sessionOf` and `open`. */
  private bindingOf(actx: ClientContext): SessionBinding {
    const sessions = this.sessions()
    const session = sessions.sessionOf(actx)
    const binding = session === undefined ? undefined : sessions.binding(session.sessionId)
    if (binding === undefined || binding.session !== session) {
      throw new Error('slash.sessionOf requires a retained Session scope')
    }
    return binding
  }

  private sessions(): ISessions {
    const sessions = this.ctx.get('sessions')
    if (sessions === undefined) throw new Error('ui-input-trigger: sessions service unavailable')
    return sessions
  }
}
