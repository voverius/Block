import type { CSSProperties } from 'react'
import { ACCENTS, type Accent } from '../lib/accent'

/** The six colours to choose one from, labelled; the chosen one has a ring. */
export function Swatches({
  label,
  value,
  onPick,
}: {
  label: string
  value: string | undefined
  onPick: (id: Accent) => void
}) {
  return (
    <div className="st-accents" role="group" aria-label={label}>
      {ACCENTS.map((a) => (
        <button
          key={a.id}
          type="button"
          aria-pressed={value === a.id}
          className="st-accent"
          style={{ '--sw': a.swatch } as CSSProperties}
          onClick={() => onPick(a.id)}
        >
          <i aria-hidden />
          {a.label}
        </button>
      ))}
    </div>
  )
}
