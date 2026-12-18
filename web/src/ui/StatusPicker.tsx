import { useState } from 'react'
import {
  STATUSES,
  advance,
  statusLabel,
  statusPillColor,
  toggleComplete,
  type StatusPalette,
} from '../lib/status'
import type { Status } from '../lib/types'
import { Popover } from './Popover'
import { Check, ChevronRight } from './icons'

interface Props {
  status: Status
  onChange: (s: Status) => void
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Compact: pill only (subtask rows). */
  compact?: boolean
  /** Colours of the task's space, folder or list; the built-in ones when absent. */
  palette?: StatusPalette
  /** Colour of the pill, when the task's own ClickUp status has one. */
  color?: string
}

export function StatusPicker({
  status,
  onChange,
  open,
  onOpenChange,
  compact,
  palette,
  color: own,
}: Props) {
  const [q, setQ] = useState('')
  const next = advance(status)
  const color = own ?? palette?.[status] ?? statusPillColor(status)
  const close = () => {
    onOpenChange(false)
    setQ('')
  }
  const shown = STATUSES.filter((s) => s.label.toLowerCase().includes(q.trim().toLowerCase()))
  const group = (closed: boolean, title: string) => {
    const rows = shown.filter((s) => s.closed === closed)
    return (
      rows.length > 0 && (
        <>
          <div className="pop-title">{title}</div>
          {rows.map((s) => (
            <button
              key={s.key}
              type="button"
              className="pop-row"
              role="option"
              aria-selected={s.key === status}
              onClick={() => {
                onChange(s.key)
                close()
              }}
            >
              <span className="dot" style={{ background: palette?.[s.key] ?? s.color }} />
              {s.label}
              {s.key === status && <Check size={14} className="spacer check" />}
            </button>
          ))}
        </>
      )
    )
  }
  return (
    <span className="status-picker">
      <span className="pill" style={{ background: color }}>
        <button
          type="button"
          className="pill-main"
          aria-label={`Status: ${statusLabel(status)}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => onOpenChange(!open)}
        >
          {statusLabel(status)}
        </button>
        {!compact && next && (
          <button
            type="button"
            className="pill-next"
            aria-label={`Advance to ${statusLabel(next)}`}
            title={`Move to ${statusLabel(next)}`}
            onClick={() => onChange(next)}
          >
            <ChevronRight size={12} />
          </button>
        )}
      </span>
      {!compact && (
        <button
          type="button"
          className="btn icon complete-btn"
          aria-label={status === 'complete' ? 'Reopen task' : 'Mark complete'}
          aria-pressed={status === 'complete'}
          onClick={() => onChange(toggleComplete(status))}
        >
          <Check size={14} />
        </button>
      )}
      {open && (
        <Popover label="Choose status" onClose={close} className="status-pop">
          <input
            autoFocus
            aria-label="Search statuses"
            placeholder="Search…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && shown[0]) {
                onChange(shown[0].key)
                close()
              }
            }}
          />
          <div role="listbox" aria-label="Statuses">
            {group(false, 'Statuses')}
            {group(true, 'Closed')}
          </div>
        </Popover>
      )}
    </span>
  )
}
