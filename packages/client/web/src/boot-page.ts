/**
 * Framework-free boot page and failure report. It remains available when a
 * client plugin fails because React arrives only with the UI renderer.
 * @module @deepseek-ai/dsh-client-web/src/boot-page
 */
import type { LoaderEntryState } from './loader-status.ts'
import css from './boot-page.module.css'

/** Create a div with one module class and optional text. */
function div(className: string | undefined, text?: string): HTMLDivElement {
  const el = document.createElement('div')
  el.className = className ?? ''
  if (text !== undefined) el.textContent = text
  return el
}

/** What the Host may say about this page: the index injection row `__DSH_BOOT_PAGE__`. Every member is optional. */
export interface BootPageOptions {
  /** Draw only the page background; a spinner without words appears when startup takes longer than a moment. */
  readonly plain?: boolean
  /** First line of the failure report. */
  readonly failureTitle?: string
  /** Second line of the failure report; the technical report is then folded below it. */
  readonly failureText?: string
  /** Plugin ids that must activate, beyond the built-in list. An id absent from the boot graph has no effect. */
  readonly required?: readonly string[]
}

/** A non-empty string, otherwise undefined. */
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/**
 * Read the Host's row for this page. A missing row, or a member of another type, means the built-in presentation.
 * @returns the accepted members only.
 */
export function readBootPageOptions(): BootPageOptions {
  const row = (globalThis as { __DSH_BOOT_PAGE__?: unknown }).__DSH_BOOT_PAGE__
  if (typeof row !== 'object' || row === null || Array.isArray(row)) return {}
  const { plain, failureTitle, failureText, required } = row as Record<string, unknown>
  const title = text(failureTitle)
  const message = text(failureText)
  const ids = Array.isArray(required) ? required.flatMap(id => text(id) ?? []) : []
  return {
    ...plain === true ? { plain } : {},
    ...title === undefined ? {} : { failureTitle: title },
    ...message === undefined ? {} : { failureText: message },
    ...ids.length === 0 ? {} : { required: ids },
  }
}

/** Kernel-owned page mounted below the application's root element. */
export class BootPage {
  private readonly root: HTMLDivElement
  private readonly card: HTMLDivElement
  private readonly wordmark: HTMLDivElement
  private readonly spinner: HTMLDivElement
  private readonly hint: HTMLDivElement
  private readonly states = new Map<string, LoaderEntryState>()
  private readonly active = new Set<string>()
  private total = 0
  private failure: string | undefined

  /**
   * Build and attach the boot page.
   * @param container - Application mount point.
   * @param options - Presentation from the Host; see {@link readBootPageOptions}.
   * @param reload - Reload action of the failure report; tests replace it.
   */
  constructor(
    container: HTMLElement,
    private options: BootPageOptions = {},
    private readonly reload: () => void = () => { location.reload() },
  ) {
    this.root = div(css.boot)
    this.root.dataset.dshBoot = ''
    this.card = div(css.card)
    this.wordmark = div(css.wordmark, 'HARNESS')
    this.spinner = div(css.spinner)
    this.spinner.dataset.dshBootSpinner = ''
    this.hint = div(css.hint, 'Loading plugins…')
    this.showLoading()
    this.root.append(this.card)
    container.append(this.root)
    this.updateProgress()
  }

  /**
   * Set the number of loader entries represented by the progress arc.
   * @param total - Complete boot roster size.
   */
  setTotal(total: number): void {
    this.total = total
    this.updateProgress()
  }

  /**
   * Project one loader entry's fiber state.
   * @param id - Loader entry name.
   * @param state - Projected fiber state.
   */
  setState(id: string, state: LoaderEntryState): void {
    this.states.set(id, state)
    if (state === 'active') this.active.add(id)
    this.updateProgress()
    this.render()
  }

  /**
   * Display the boot failure report.
   * @param message - Failure report text.
   */
  fail(message: string): void {
    this.failure = message
    this.render()
  }

  /** Detach the page before or after the UI renderer takes the mount point. */
  dispose(): void {
    this.root.remove()
  }

  /**
   * Take the presentation from the Host. A served page has it at construction; an asynchronous bootstrap applies its
   * rows later, before the boot-readiness gate opens.
   * @param options - Presentation from the Host; see {@link readBootPageOptions}.
   */
  present(options: BootPageOptions): void {
    this.options = options
    this.showLoading()
    this.render()
  }

  /** Draw the loading state; the spinner node and its animation phase are kept. */
  private showLoading(): void {
    const plain = this.options.plain === true
    this.card.toggleAttribute('data-dsh-boot-plain', plain)
    if (plain) {
      this.card.setAttribute('role', 'status')
      this.card.setAttribute('aria-label', 'Loading')
    } else {
      this.card.removeAttribute('role')
      this.card.removeAttribute('aria-label')
    }
    const nodes = plain ? [this.spinner] : [this.wordmark, this.spinner, this.hint]
    if (nodes.length === this.card.childNodes.length && nodes.every((node, index) => this.card.childNodes[index] === node)) return
    for (const node of [this.wordmark, this.hint]) if (!nodes.includes(node)) node.remove()
    if (this.spinner.parentElement !== this.card) {
      this.card.replaceChildren(...nodes)
      return
    }
    // Moving the spinner would restart its animation: the words go around it.
    if (!plain) {
      this.spinner.before(this.wordmark)
      this.spinner.after(this.hint)
    }
  }

  /** Redraw the state-dependent content below the wordmark. */
  private render(): void {
    const failed = [...this.states].filter(([, state]) => state === 'failed').map(([id]) => id)
    if (this.failure === undefined && failed.length === 0) {
      if (this.spinner.parentElement !== this.card) this.showLoading()
      return
    }
    const items = failed.map(id => div(css.failedItem, id))
    if (this.failure !== undefined) items.push(div(css.failedItem, this.failure))
    const report = div(css.failed)
    report.setAttribute('role', 'alert')
    report.append(div(css.failedTitle, this.options.failureTitle ?? 'Failed to load plugins'))
    const button = document.createElement('button')
    button.type = 'button'
    button.className = css.reload ?? ''
    button.textContent = 'Reload'
    button.addEventListener('click', this.reload)
    if (this.options.failureText === undefined) {
      report.append(...items, button)
    } else {
      const details = document.createElement('details')
      const summary = document.createElement('summary')
      summary.textContent = 'Technical details'
      details.append(summary, ...items)
      report.append(div(css.failedText, this.options.failureText), button, details)
    }
    this.card.removeAttribute('data-dsh-boot-plain')
    this.card.removeAttribute('role')
    this.card.removeAttribute('aria-label')
    this.card.replaceChildren(...this.options.plain === true ? [] : [this.wordmark], report)
  }

  /** Grow the rotating arc monotonically as loader entries activate. */
  private updateProgress(): void {
    const ratio = this.total === 0 ? 0 : Math.min(this.active.size / this.total, 1)
    this.spinner.style.setProperty('--dsh-boot-arc', `${String(Math.round(72 + ratio * 216))}deg`)
  }
}
