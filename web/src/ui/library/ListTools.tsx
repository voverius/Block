import { useRef, useState, type ReactNode } from 'react'
import { Button, Menu } from '../controls'
import { ArrowDown, ArrowUp, ArrowUpDown } from '../icons'

export function SearchField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (q: string) => void
}) {
  return (
    <input
      type="search"
      className="ui-input lb-search"
      placeholder={label}
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}

/** One choice out of a few, all in sight. */
export function Segments<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: readonly (readonly [T, string])[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <div className="seg-tabs" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          className={`tbtn${v === value ? ' on' : ''}`}
          aria-pressed={v === value}
          onClick={() => onChange(v)}
        >
          {text}
        </button>
      ))}
    </div>
  )
}

/** The sort of a list; picking the current one again reverses it. */
export function SortButton<T extends string>({
  options,
  value,
  reversed,
  onChange,
}: {
  options: readonly (readonly [T, string])[]
  value: T
  reversed: boolean
  onChange: (value: T, reversed: boolean) => void
}) {
  const btn = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const name = options.find(([v]) => v === value)?.[1]
  const Arrow = reversed ? ArrowUp : ArrowDown
  return (
    <>
      <Button
        ref={btn}
        className="lb-tool lb-sort"
        icon={<ArrowUpDown size={16} />}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Sort: ${name}${reversed ? ', reversed' : ''}`}
        onClick={() => setOpen(true)}
      >
        <span>{name}</span>
        <Arrow size={14} aria-hidden />
      </Button>
      {open && (
        <Menu
          label="Sort by"
          anchor={btn}
          onClose={() => setOpen(false)}
          items={options.map(([v, text]) => ({
            label: v === value ? `${text}, reverse` : text,
            check: v === value,
            onClick: () => onChange(v, v === value && !reversed),
          }))}
        />
      )}
    </>
  )
}

/** The first rows of a long list, and a button for more. */
export function Paged<T>({
  rows,
  first,
  empty,
  render,
}: {
  rows: T[]
  first: number
  empty: ReactNode
  render: (row: T, index: number) => ReactNode
}) {
  const [more, setMore] = useState(0)
  const shown = rows.slice(0, first + more)
  const left = rows.length - shown.length
  if (!rows.length) return <p className="lb-empty">{empty}</p>
  return (
    <>
      <ul className="lb-list">{shown.map(render)}</ul>
      {left > 0 && (
        <Button className="lb-more" onClick={() => setMore(more + 50)}>
          Show more ({left} left)
        </Button>
      )}
    </>
  )
}

/** A closed part of a list that is there when asked for. */
export function Fold({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="lb-fold" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{title}</summary>
      {open && children}
    </details>
  )
}
