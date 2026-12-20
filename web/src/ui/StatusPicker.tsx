import { useRef, useState } from 'react'
import {
  closingStatusName,
  mapStatus,
  nextStatusName,
  openingStatusName,
  statusGroups,
  statusLabel,
  statusPillColor,
  type StatusPalette,
  type StatusRow,
} from '../lib/status'
import type { Status } from '../lib/types'
import { Popover, statusPillColors } from './controls'
import { useIsMobile } from '../app'
import { matches } from '../lib/match'
import { Check, ChevronRight, StatusIcon } from './icons'

interface Props {
  status: Status
  /**
   * Picks a status of the location by name (its ClickUp status), with the Block status it
   * maps to.
   */
  onChange: (s: Status, name: string) => void
  /** The location's statuses (ClickUp's list statuses); the built-in four when empty. */
  rows?: StatusRow[]
  /** The task's status name as shown; the built-in label when absent. */
  name?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Compact: pill only (subtask rows). */
  compact?: boolean
  /** Colours of the task's space, folder or list; the built-in ones when absent. */
  palette?: StatusPalette
  /** Colour of the pill, when the task's own ClickUp status has one. */
  color?: string
  /** A status circle instead of the pill (subtask rows of the task view). */
  dot?: boolean
}

export function StatusPicker({
  status,
  onChange,
  rows = [],
  name: shownName,
  open,
  onOpenChange,
  compact,
  palette,
  color: own,
  dot,
}: Props) {
  const [q, setQ] = useState('')
  // Phones: the complete check lives in the status menu, so the pill keeps its full label.
  const phone = useIsMobile()
  const anchor = useRef<HTMLSpanElement>(null)
  const name = shownName ?? statusLabel(status)
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
  const groups = statusGroups(rows)
  const typeOf = (n: string) => groups.flatMap((g) => g.rows).find((r) => same(r.name, n))?.type
  const pickName = (n: string) => onChange(mapStatus(n, typeOf(n) ?? null), n)
  const next = nextStatusName(rows, name)
  const color = own ?? palette?.[status] ?? statusPillColor(status)
  const pill = statusPillColors(status, color)
  const close = () => {
    onOpenChange(false)
    setQ('')
  }
  const shown = groups
    .map((g) => ({ ...g, rows: g.rows.filter((r) => matches(q, r.name)) }))
    .filter((g) => g.rows.length > 0)
  const rowColor = (r: StatusRow) => {
    const st = mapStatus(r.name, r.type)
    return r.color ?? palette?.[st] ?? statusPillColor(st)
  }
  const group = (title: string, list: StatusRow[]) => (
    <div key={title}>
      <div className="pop-title">{title}</div>
      {list.map((r) => (
        <button
          key={r.name}
          type="button"
          className="pop-row"
          role="option"
          aria-selected={same(r.name, name)}
          onClick={() => {
            pickName(r.name)
            close()
          }}
        >
          <span className="dot" style={{ background: rowColor(r) }} />
          {r.name.toUpperCase()}
          {same(r.name, name) && <Check size={14} className="spacer check" />}
        </button>
      ))}
    </div>
  )
  return (
    <span className="status-picker" ref={anchor}>
      {dot ? (
        <button
          type="button"
          className="status-dot"
          aria-label={`Status: ${name.toUpperCase()}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => onOpenChange(!open)}
        >
          <StatusIcon status={status} color={color} size={14} />
        </button>
      ) : (
        <span
          className="pill"
          style={{ background: pill.fill, color: pill.text, ['--pill' as string]: pill.fill }}
        >
          <button
            type="button"
            className="pill-main"
            aria-label={`Status: ${name.toUpperCase()}`}
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => onOpenChange(!open)}
          >
            {name.toUpperCase()}
          </button>
          {!compact && next && (
            <button
              type="button"
              className="pill-next"
              aria-label={`Advance to ${next.toUpperCase()}`}
              title={`Move to ${next.toUpperCase()}`}
              onClick={() => pickName(next)}
            >
              <ChevronRight size={12} />
            </button>
          )}
        </span>
      )}
      {!compact && !dot && !phone && (
        <button
          type="button"
          className="btn icon complete-btn"
          aria-label={status === 'complete' ? 'Reopen task' : 'Mark complete'}
          title={status === 'complete' ? 'Reopen task' : 'Mark complete'}
          aria-pressed={status === 'complete'}
          onClick={() =>
            pickName(status === 'complete' ? openingStatusName(rows) : closingStatusName(rows))
          }
        >
          <Check size={14} />
        </button>
      )}
      {open && (
        <Popover
          label="Choose status"
          title="Status"
          anchor={anchor}
          onClose={close}
          className="status-pop"
        >
          <input
            autoFocus
            className="ui-input"
            aria-label="Search statuses"
            placeholder="Search…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              const first = shown[0]?.rows[0]
              if (e.key === 'Enter' && first) {
                pickName(first.name)
                close()
              }
            }}
          />
          {phone && !compact && !dot && (
            <button
              type="button"
              className="pop-row status-complete-row"
              onClick={() => {
                pickName(status === 'complete' ? openingStatusName(rows) : closingStatusName(rows))
                close()
              }}
            >
              <Check size={16} />
              {status === 'complete' ? 'Reopen task' : 'Mark complete'}
            </button>
          )}
          <div role="listbox" aria-label="Statuses">
            {shown.map((g) => group(g.title, g.rows))}
          </div>
        </Popover>
      )}
    </span>
  )
}
