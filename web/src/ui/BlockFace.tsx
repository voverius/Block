import type { CSSProperties, ReactNode } from 'react'
import type { BlockMode } from '../lib/calendar'
import type { BlockLook } from '../lib/colors'
import type { Status } from '../lib/types'
import { statusPillColor } from '../lib/status'
import { Check, ClickUpMark, Repeat, StatusIcon } from './icons'

export interface BlockFaceProps {
  look: BlockLook
  mode: BlockMode
  /** The block's hue; the grey placeholder has none. */
  hue?: string
  /** The exact status colour of the 6px stripe; the built-in one by default. */
  stripeColor?: string
  title: string
  status: Status
  /** The times as `blockTimes` gives them; null for an all-day block. */
  t: { start: string; end: string; full: string } | null
  /** A not yet created occurrence of a series. */
  ghost?: boolean
  /** The task is synced from ClickUp: a small mark at the top right. */
  synced?: boolean
  flat?: boolean
  selected?: boolean
  /** Tooltip text (also kept in `data-tip`). */
  tip: string
  showTitle: boolean
  ariaLabel: string
  stripe: ReactNode
  more?: ReactNode
}

/**
 * One block's look, shared by the Calendar and the Home timeline: the stripe, the name with its
 * state marks, and the time. The look classes carry every colour.
 */
export function BlockFace(p: BlockFaceProps) {
  const name = (
    <span className="blk-name">
      {p.look === 'running' && <i className="blk-dot" aria-label="Timer running" />}
      {p.status === 'in_progress' && (
        <StatusIcon
          status="in_progress"
          size={12}
          color="#6fb0ff"
          className="blk-prog"
          aria-label="In progress"
        />
      )}
      {p.status === 'complete' && <Check size={12} className="blk-done" aria-label="Complete" />}
      {p.status === 'cancelled' && (
        <StatusIcon
          status="cancelled"
          size={12}
          color="#D21E24"
          className="blk-cancel"
          aria-label="Cancelled"
        />
      )}
      <span className="blk-label">{p.title}</span>
      {p.ghost && <Repeat size={11} className="blk-rep" aria-label="Repeats" />}
    </span>
  )
  const mark = p.synced && <ClickUpMark size={10} className="blk-synced" />
  return (
    <div
      className={`blk look-${p.look} mode-${p.mode}${p.flat ? ' flat' : ''}${
        p.synced ? ' synced' : ''
      }${p.selected ? ' selected' : ''}`}
      style={
        {
          ...(p.hue ? { '--h': p.hue } : {}),
          '--stripe': p.ghost ? '#6E6E6E' : (p.stripeColor ?? statusPillColor(p.status)),
        } as CSSProperties
      }
      data-stripe={p.ghost ? '#6E6E6E' : (p.stripeColor ?? statusPillColor(p.status))}
      data-past={p.look === 'past' || p.look === 'completed' ? '1' : undefined}
      title={p.showTitle ? p.tip : undefined}
      data-tip={p.tip}
      aria-label={p.ariaLabel}
    >
      {p.stripe}
      {p.mode === 'two' ? (
        <div className="blk-body">
          {name}
          {p.t && (
            <span className="blk-time">
              {p.t.start}
              {p.t.end}
            </span>
          )}
          {mark}
        </div>
      ) : (
        <div className="blk-body one">
          {name}
          {p.t && <span className="blk-time">{p.t.start}</span>}
          {mark}
        </div>
      )}
      {p.more}
    </div>
  )
}
