/** The one head of a card on the sports and food pages: what it is, and at most one figure. */
import type { CSSProperties, ReactNode } from 'react'
import './CardHead.css'

export function CardHead({
  icon,
  title,
  tone,
  right,
  inButton,
}: {
  icon: ReactNode
  title: ReactNode
  /** The icon's colour, any CSS colour. */
  tone?: string
  right?: ReactNode
  /** A button may hold no heading: the same look in spans. */
  inButton?: boolean
}) {
  const [Box, Title] = inButton ? (['span', 'strong'] as const) : (['div', 'h2'] as const)
  return (
    <Box className="card-head" style={{ '--tone': tone } as CSSProperties}>
      <span className="card-head-icon" aria-hidden>
        {icon}
      </span>
      <Title className="card-head-title">{title}</Title>
      {right !== undefined && right !== null && right !== false && (
        <span className="card-head-right">{right}</span>
      )}
    </Box>
  )
}
