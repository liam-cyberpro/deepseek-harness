/**
 * The Settings window's dialog and its default content. The dialog (portal,
 * backdrop, role="dialog" element, modal layer) belongs to the shell whatever
 * fills the `settings.frame` seat; the default content is the section nav rail
 * and the content column. In browsers below 768px the panel fills the viewport
 * and the rail turns into a horizontal strip; Windows and macOS desktop windows
 * retain the rail (SettingsRoot.module.css). Slot-owned text (panel title,
 * close label, sections) arrives from registrants through slots; accessible
 * names resolve from localized content (dialog: aria-labelledby the title
 * node; close: visually-hidden slot text).
 */
import { useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import {
  useModalLayer,
  IconAgentPresetOutlineMedium, IconArchiveOutlineMedium, IconCloseOutlineRegular, IconDataOutlineMedium,
  IconPersonalizationOutlineMedium, IconSettingsOutlineMedium, IconUserOutlineMedium,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { SettingsSectionRow, SettingsWindowComponentProps } from './shell-contract.ts'
import css from './SettingsRoot.module.css'

/**
 * Entries can unmount underneath the requested id, so the render-time
 * projection falls back to the first row when the id is gone.
 * @param rows - navigation rows in display order.
 * @param activeId - requested section id, if any.
 * @returns the id to show, or undefined with no rows.
 */
export function resolveActiveSection(rows: readonly SettingsSectionRow[], activeId: string | undefined): string | undefined {
  return rows.find(r => r.id === activeId)?.id ?? rows[0]?.id
}

/** Nav glyph by section id; unknown ids fall back to the settings gear. */
function navIcon(id: string) {
  if (id === 'account') return <IconUserOutlineMedium size={16} />
  if (id === 'models') return <IconDataOutlineMedium size={16} />
  if (id === 'agent-presets') return <IconAgentPresetOutlineMedium size={16} />
  if (id === 'plugins') return <IconPersonalizationOutlineMedium size={16} />
  if (id === 'archived-sessions') return <IconArchiveOutlineMedium size={16} />
  return <IconSettingsOutlineMedium size={16} />
}

/** Props of the Settings dialog. */
export type SettingsDialogProps = {
  /** True when a plugin fills `settings.frame`: the dialog then keeps only centering and a viewport maximum. */
  framed: boolean
  /** Id of the heading element the dialog is named by. */
  titleId: string
  onClose: () => void
  children: ReactNode
}

/**
 * Body-portaled modal layer: full-viewport mask + centered dialog. Close paths: a
 * mask click, a control that calls onClose, and document-level Escape (mounted
 * only while open, so the listener lifetime is the dialog's). Escape, Tab,
 * initial focus and focus return come from useModalLayer.
 * @param props - frame flag, heading id, close callback and the dialog content.
 * @returns the portaled dialog.
 */
export function SettingsDialog({ framed, titleId, onClose, children }: SettingsDialogProps) {
  const panel = useRef<HTMLDivElement>(null)
  useModalLayer(panel, true, onClose)

  // Portalled beside #root like the Modal primitive: a covering surface mounted
  // inside the root would precede the columns' chrome in document order, so a
  // chrome row that declares window drag after it would override its subtraction.
  // Beside the root, base.css's `body > :not(#root)` rule subtracts it instead.
  return createPortal((
    <div className={css.overlay} role="presentation">
      <div className={css.mask} aria-hidden="true" onClick={onClose} />
      <div ref={panel} tabIndex={-1} data-shortcut-modal="settings" className={framed ? css.panelFrame : css.panel} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        {children}
      </div>
    </div>
  ), document.body)
}

/** Props of the default dialog content. */
export type SettingsPanelProps = {
  rows: readonly SettingsSectionRow[]
  renderSlot: SettingsWindowComponentProps['renderSlot']
  /** Selected section id, already resolved against `rows`. */
  activeId: string | undefined
  titleId: string
  onSelect: (id: string) => void
  onClose: () => void
}

/**
 * The default content of the dialog: the four seats stay direct children of the
 * dialog and take their places from its grid: title and header share the first
 * row, the navigation and the active section the second.
 * @param props - navigation rows, selection, heading id and callbacks.
 * @returns the four grid seats.
 */
export function SettingsPanel({ rows, renderSlot, activeId: active, titleId, onSelect, onClose }: SettingsPanelProps) {
  return (
    <>
      <div className={css.navTitle} id={titleId} tabIndex={-1}
        data-modal-autofocus={active === undefined ? '' : undefined}>{renderSlot('settings.header', {})}</div>
      <nav className={css.nav}>
        <div className={css.navList}>
          {rows.map(row => (
            <button
              key={row.id}
              type="button"
              className={clsx(css.navCell, row.id === active && css.active)}
              aria-current={row.id === active ? 'true' : undefined}
              data-modal-autofocus={row.id === active ? '' : undefined}
              onFocus={(event) => { event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }}
              onClick={() => { onSelect(row.id) }}
            >
              <span className={css.navIcon} aria-hidden="true">
                {renderSlot('settings.section.icon', { size: 16, active: row.id === active }, {
                  only: row.id, fallback: navIcon(row.id),
                })}
              </span>
              <span className={css.navLabel}>{row.label}</span>
            </button>
          ))}
        </div>
      </nav>
      <div className={css.header}>
        <div className={css.actions}>{renderSlot('settings.action', {})}</div>
        <button type="button" className={css.close} onClick={onClose}>
          <IconCloseOutlineRegular size={14} />
          <span className={css.hiddenLabel}>{renderSlot('settings.close', {})}</span>
        </button>
      </div>
      <div className={css.options}>
        {active !== undefined && renderSlot('settings.section', { close: onClose }, { only: active })}
      </div>
    </>
  )
}
