/** What the pages of Settings are made of: cards of rows, and folds for what is rarely changed. */
import type { ReactNode } from 'react'
import { ChevronRight } from './icons'

/** Rows that belong together. */
export function Card({ children }: { children: ReactNode }) {
  return <div className="st-card">{children}</div>
}

/** Label left, control right; on phones segmented controls and day toggles go under the label. */
export function Row({
  label,
  hint,
  stack,
  named,
  children,
}: {
  label: string
  hint?: string
  stack?: boolean
  /** The control carries this label itself: the row's text is shown, not read twice. */
  named?: boolean
  children: ReactNode
}) {
  return (
    <div className={`st-row${stack ? ' stack' : ''}`}>
      <div className="st-label">
        <span aria-hidden={named || undefined}>{label}</span>
        {hint && <span className="st-sub">{hint}</span>}
      </div>
      <div className="st-ctl">{children}</div>
    </div>
  )
}

/** A card that shows only its name and what is set now, until it is opened. */
export function Fold({
  title,
  value,
  children,
}: {
  title: string
  value: string
  children: ReactNode
}) {
  return (
    <details className="st-card st-fold">
      <summary>
        <span className="st-label">
          <span>{title}</span>
          <span className="st-sub">{value}</span>
        </span>
        <ChevronRight size={16} aria-hidden />
      </summary>
      <div className="st-fold-body">{children}</div>
    </details>
  )
}
