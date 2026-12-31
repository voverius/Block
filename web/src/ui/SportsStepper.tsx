import { useEffect, useRef, useState } from 'react'
import { clampValue } from '../lib/sports'

/** A big number with - and +; tapping the number types it. */
export function Stepper({
  label,
  value,
  step,
  first = step,
  max = 999,
  decimals = false,
  onChange,
}: {
  label: string
  value: number | null
  step: number
  /** What + gives when nothing is set yet. */
  first?: number
  max?: number
  decimals?: boolean
  onChange: (v: number) => void
}) {
  const [text, setText] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const typing = text !== null
  // The keyboard opens after the focus: keep the whole box in sight as the screen shrinks.
  const reveal = () => box.current?.scrollIntoView({ block: 'center' })
  useEffect(() => {
    if (!typing) return
    window.addEventListener('resize', reveal)
    return () => window.removeEventListener('resize', reveal)
  }, [typing])
  const set = (v: number) => onChange(clampValue(v, max))
  const commit = () => {
    const v = Number(text?.replace(',', '.'))
    if (text?.trim() && Number.isFinite(v)) set(decimals ? v : Math.round(v))
    setText(null)
  }
  return (
    <div ref={box} className="sp-stepper" role="group" aria-label={label}>
      <span className="sp-label">{label}</span>
      <button type="button" aria-label={`Less: ${label}`} onClick={() => set((value ?? 0) - step)}>
        −
      </button>
      {text === null ? (
        <button
          type="button"
          className={String(value ?? '').length > 4 ? 'sp-number sp-long' : 'sp-number'}
          onClick={() => setText(String(value ?? ''))}
        >
          {value ?? '–'}
        </button>
      ) : (
        <input
          className="sp-number"
          aria-label={label}
          inputMode={decimals ? 'decimal' : 'numeric'}
          autoFocus
          maxLength={6}
          value={text}
          onFocus={(e) => {
            e.target.select()
            requestAnimationFrame(reveal)
          }}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && commit()}
        />
      )}
      <button
        type="button"
        aria-label={`More: ${label}`}
        onClick={() => set(value === null ? first : value + step)}
      >
        +
      </button>
    </div>
  )
}
