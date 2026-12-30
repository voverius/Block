import { useMemo, useRef, useState, type ReactNode } from 'react'
import { usePersisted } from '../../app'
import type { LibraryData } from '../../data/library'
import { NO_FILTER, type BookFilter } from '../../lib/library/books'
import type { Parts } from '../../lib/library/taste'
import { genreHue, SHELVES } from '../../lib/library/text'
import type { Title } from '../../lib/types'
import { IconButton, Popover, Select } from '../controls'
import { Filter } from '../icons'

const PARTS: readonly (readonly [keyof Parts, string])[] = [
  ['author', 'Author'],
  ['genres', 'Genres'],
  ['votes', 'Number of ratings'],
]

/** Taste parts left out of what cards show, kept on this device. */
export const useTasteOff = () => usePersisted<(keyof Parts)[]>('block.library.tasteOff', [])

/** All genres, fiction or not, or one shelf: a single choice. */
export function GenreSelect({
  pool,
  data: { books },
  value,
  onChange,
}: {
  pool: Title[]
  data: LibraryData
  value: BookFilter
  onChange: (f: BookFilter) => void
}) {
  const options = useMemo(() => {
    const sizes = new Map<number, number>()
    for (const b of pool) {
      const shelf = books.shelfOf(b)
      if (shelf !== null) sizes.set(shelf, (sizes.get(shelf) ?? 0) + 1)
    }
    const kind = (k: 'f' | 'n') =>
      String(pool.filter(books.passes({ kind: k, shelf: null })).length)
    return [
      { value: '', label: 'All genres' },
      { value: 'f', label: 'Fiction', hint: kind('f') },
      { value: 'n', label: 'Non-fiction', hint: kind('n') },
      ...[...sizes]
        .sort(([a], [b]) => a - b)
        .map(([shelf, n]) => ({
          value: String(shelf),
          label: SHELVES[shelf] ?? String(shelf),
          hint: String(n),
          dot: `var(--block-${genreHue(shelf)})`,
        })),
    ]
  }, [pool, books])
  return (
    <Select
      label="Genre"
      hideLabel
      className="lb-genre"
      value={value.shelf === null ? value.kind : String(value.shelf)}
      options={options}
      onChange={(v) =>
        onChange(
          v === '' || v === 'f' || v === 'n'
            ? { ...NO_FILTER, kind: v }
            : { kind: '', shelf: Number(v) },
        )
      }
    />
  )
}

export const Check = (p: { name: string; on: boolean; onChange: (on: boolean) => void }) => (
  <label>
    <input type="checkbox" checked={p.on} onChange={(e) => p.onChange(e.target.checked)} />
    {p.name}
  </label>
)

/** What taste counts, with the page's own switches above it. */
export function FilterButton({ children }: { children?: ReactNode }) {
  const [off, setOff] = useTasteOff()
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  return (
    <>
      <IconButton
        ref={btn}
        label="Filter"
        icon={<Filter size={16} />}
        className={`lb-tool${off.length ? ' lb-on' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      {open && (
        <Popover label="Filter" anchor={btn} onClose={() => setOpen(false)}>
          <div className="lb-checks">
            {children}
            <p className="muted">Taste counts</p>
            {PARTS.map(([key, name]) => (
              <Check
                key={key}
                name={name}
                on={!off.includes(key)}
                onChange={(on) => setOff(on ? off.filter((k) => k !== key) : [...off, key])}
              />
            ))}
          </div>
        </Popover>
      )}
    </>
  )
}
