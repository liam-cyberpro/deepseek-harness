// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BootPage, readBootPageOptions } from '../src/boot-page.ts'

afterEach(() => { document.body.innerHTML = '' })

function mount() {
  const el = document.createElement('div')
  document.body.append(el)
  return { el, page: new BootPage(el) }
}

describe('BootPage', () => {
  it('draws the loading skeleton before any plugin state arrives', () => {
    const { el } = mount()
    expect(el.firstElementChild?.getAttribute('data-dsh-boot')).toBe('')
    expect(el.textContent).toContain('HARNESS')
    expect(el.textContent).toContain('Loading plugins…')
  })

  it('keeps loading while entries are active or loading', () => {
    const { el, page } = mount()
    page.setTotal(2)
    const spinner = el.querySelector<HTMLElement>('[data-dsh-boot-spinner]')
    expect(spinner?.style.getPropertyValue('--dsh-boot-arc')).toBe('72deg')
    page.setState('a', 'active')
    expect(spinner?.style.getPropertyValue('--dsh-boot-arc')).toBe('180deg')
    page.setState('b', 'loading')
    expect(el.querySelector('[data-dsh-boot-spinner]')).toBe(spinner)
    page.setState('b', 'active')
    expect(spinner?.style.getPropertyValue('--dsh-boot-arc')).toBe('288deg')
    expect(el.textContent).toContain('Loading plugins…')
    expect(el.textContent).not.toContain('Failed to load plugins')
  })

  it('lists failed entries', () => {
    const { el, page } = mount()
    page.setState('@deepseek-ai/dsh-client-ui-layout', 'failed')
    page.setState('ok', 'active')
    page.setState('@deepseek-ai/dsh-client-ui-tool', 'failed')
    expect(el.textContent).toContain('@deepseek-ai/dsh-client-ui-layout')
    expect(el.textContent).toContain('@deepseek-ai/dsh-client-ui-tool')
    expect(el.textContent).not.toContain('ok')
    expect(el.textContent).not.toContain('Loading plugins…')
  })

  it('shows the complete sweep report', () => {
    const { el, page } = mount()
    const report = 'web boot: 1 entry did not activate\nx: pending (waiting for service: y)'
    page.fail(report)
    page.setState('a', 'active')
    expect(el.textContent).toContain(report)
    expect(el.textContent).not.toContain('Loading plugins…')
  })

  it('offers a reload with every failure report', () => {
    const el = document.createElement('div')
    document.body.append(el)
    const reload = vi.fn()
    const page = new BootPage(el, {}, reload)
    expect(el.querySelector('button')).toBeNull()
    page.fail('broken')
    const button = el.querySelector('button')
    expect(button?.textContent).toBe('Reload')
    expect(el.querySelector('[role="alert"]')).not.toBeNull()
    button?.click()
    expect(reload).toHaveBeenCalledOnce()
  })

  it('detaches on disposal', () => {
    const { el, page } = mount()
    page.dispose()
    expect(el.childNodes).toHaveLength(0)
  })
})

describe('BootPage presentation from the Host', () => {
  function plain(reload: () => void = () => {}) {
    const el = document.createElement('div')
    document.body.append(el)
    const page = new BootPage(el, {
      plain: true, failureTitle: 'Deus could not start.', failureText: 'Your chats are safe. Reload the page to try again.',
    }, reload)
    return { el, page }
  }

  it('draws no wordmark and no loading words in plain mode, and keeps one spinner node for the handoff', () => {
    const { el } = plain()
    expect(el.textContent).toBe('')
    expect(el.querySelectorAll('[data-dsh-boot-spinner]')).toHaveLength(1)
    expect(el.querySelector('[data-dsh-boot] > [data-dsh-boot-plain]')).not.toBeNull()
    expect(el.querySelector('[role="status"]')?.getAttribute('aria-label')).toBe('Loading')
  })

  it('says the given words first and keeps the technical report folded', () => {
    const { el, page } = plain()
    page.fail('web boot: 1 required entry did not activate')
    const alert = el.querySelector('[role="alert"]')
    expect(alert?.textContent).toContain('Deus could not start.')
    expect(alert?.textContent).toContain('Your chats are safe. Reload the page to try again.')
    const details = alert?.querySelector('details')
    expect(details?.open).toBe(false)
    expect(details?.textContent).toContain('web boot: 1 required entry did not activate')
    expect(el.textContent).not.toContain('HARNESS')
    expect(el.textContent).not.toContain('Failed to load plugins')
  })

  it('takes a presentation that arrives after construction, keeping the same spinner node', () => {
    const { el, page } = mount()
    const spinner = el.querySelector('[data-dsh-boot-spinner]')
    page.present({ plain: true, failureTitle: 'Deus could not start.', failureText: 'Reload the page to try again.' })
    expect(el.textContent).toBe('')
    expect(el.querySelector('[data-dsh-boot-spinner]')).toBe(spinner)
    expect(el.querySelector('[data-dsh-boot-plain]')).not.toBeNull()
    page.present({})
    expect(el.textContent).toContain('Loading plugins…')
    expect(el.querySelector('[data-dsh-boot-plain], [role="status"]')).toBeNull()
    page.present({ plain: true, failureTitle: 'Deus could not start.' })
    page.fail('broken')
    expect(el.textContent).toContain('Deus could not start.')
  })

  it('reads the Host row and ignores values of another shape', () => {
    const host = globalThis as { __DSH_BOOT_PAGE__?: unknown }
    try {
      expect(readBootPageOptions()).toEqual({})
      for (const bad of [null, 'x', 3, []]) {
        host.__DSH_BOOT_PAGE__ = bad
        expect(readBootPageOptions()).toEqual({})
      }
      host.__DSH_BOOT_PAGE__ = { plain: 'yes', failureTitle: 4, failureText: '', required: ['a', 7, ''] }
      expect(readBootPageOptions()).toEqual({ required: ['a'] })
      host.__DSH_BOOT_PAGE__ = { plain: true, failureTitle: 'T', failureText: 'M', required: ['a'] }
      expect(readBootPageOptions()).toEqual({ plain: true, failureTitle: 'T', failureText: 'M', required: ['a'] })
    } finally {
      delete host.__DSH_BOOT_PAGE__
    }
  })
})
