import type { Status } from '../../lib/types'
import { statusLabel } from '../../lib/status'
import { pillColors, statusPillColors } from './contrast'

interface PillProps {
  /** Any hex colour; the text colour (and if needed a deeper fill) keeps 4.5:1. */
  color: string
  children: string
  className?: string
  title?: string
}

/** A filled pill (status, dropdown option) whose text always reads at 4.5:1 or better. */
export function Pill({ color, children, className, title }: PillProps) {
  const c = pillColors(color)
  return (
    <span
      className={['ui-pill', className].filter(Boolean).join(' ')}
      style={{ background: c.fill, color: c.text }}
      title={title}
    >
      {children}
    </span>
  )
}

/** A status pill per design-system 4.5 (11px, uppercase); `color` overrides the built-in one. */
export function StatusPill({
  status,
  color,
  label,
}: {
  status: Status
  color?: string
  label?: string
}) {
  const c = statusPillColors(status, color)
  return (
    <span className="ui-pill status" style={{ background: c.fill, color: c.text }}>
      {label ?? statusLabel(status)}
    </span>
  )
}
