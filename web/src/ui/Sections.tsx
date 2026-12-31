/** Headed groups of cards: one row each, "N more" opening that one in place. */
import {
  Fragment,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import './Sections.css'

export interface SectionGroup<T> {
  id: string
  /** Empty for a group that needs no words. */
  name: string
  icon?: ReactNode
  /** A CSS colour for the heading; without it the heading is plain. */
  tone?: string
  items: T[]
}

const GAP = 12
/** A phone has one card a row, so one row alone would say too little. */
const LEAST = 3

export function shownIn(width: number, min: number, gap: number, rows: number) {
  const columns = Math.max(1, Math.floor((width + gap) / (min + gap)))
  return { columns, shown: Math.max(LEAST, columns * rows) }
}

export function Sections<T>({
  groups,
  render,
  keyOf,
  min,
  rows = 1,
}: {
  groups: SectionGroup<T>[]
  render: (item: T) => ReactNode
  keyOf: (item: T) => string
  /** The narrowest a column may be, in px. */
  min: number
  /** Rows shown before "N more"; Infinity shows everything. */
  rows?: number
}) {
  const root = useRef<HTMLDivElement>(null)
  // Until measured, as on a middling window.
  const [width, setWidth] = useState(3 * (min + GAP))
  const [open, setOpen] = useState<readonly string[]>([])
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const measure = () => el.clientWidth && setWidth(el.clientWidth)
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  const { columns, shown } = shownIn(width, min, GAP, rows)
  return (
    <div className="sc" ref={root}>
      {groups
        .filter((g) => g.items.length > 0)
        .map((g) => {
          const all = open.includes(g.id)
          const more = g.items.length - shown
          const toggle = more > 0 && (
            <button
              type="button"
              className="sc-more"
              aria-expanded={all}
              aria-label={`${all ? 'Less' : `${more} more`} ${g.name}`.trim()}
              onClick={() => setOpen(all ? open.filter((id) => id !== g.id) : [...open, g.id])}
            >
              {all ? 'Less' : `${more} more`}
            </button>
          )
          return (
            <section
              key={g.id}
              className="sc-group"
              style={g.tone ? ({ '--tone': g.tone } as CSSProperties) : undefined}
            >
              {g.name && (
                <div className="sc-head">
                  <h2>
                    {g.icon}
                    {g.name}
                    <span className="sc-count">{g.items.length}</span>
                  </h2>
                  {toggle}
                </div>
              )}
              <div
                className="sc-items"
                style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
              >
                {(all ? g.items : g.items.slice(0, shown)).map((item) => (
                  <Fragment key={keyOf(item)}>{render(item)}</Fragment>
                ))}
              </div>
              {/* with no heading to stand beside, it follows what it opens */}
              {!g.name && toggle}
            </section>
          )
        })}
    </div>
  )
}
