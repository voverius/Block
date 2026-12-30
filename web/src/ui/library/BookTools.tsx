import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useIsMobile, usePersisted } from '../../app'
import type { LibraryData } from '../../data/library'
import type { BookFilter } from '../../lib/library/books'
import type { Parts } from '../../lib/library/taste'
import { genreColor, publicGenres, shelfText } from '../../lib/library/text'
import type { Title } from '../../lib/types'
import { IconButton, Popover, Select } from '../controls'
import { Filter } from '../icons'
import { Segments } from './ListTools'

const PARTS: readonly (readonly [keyof Parts, string])[] = [
  ['author', 'Author'],
  ['genres', 'Genres'],
  ['votes', 'Number of ratings'],
]

/** Taste parts left out of what cards show, kept on this device. */
export const useTasteOff = () => usePersisted<(keyof Parts)[]>('block.library.tasteOff', [])

/** Before a Goodreads genre among the values, to tell it from a shelf. */
const TAG = '#'

const KINDS = [
  ['', 'All'],
  ['f', 'Fiction'],
  ['n', 'Non-fic'],
] as const

/** Fiction or not, on a phone: a wide page has it among the genres. */
export function KindSegments({
  value,
  onChange,
}: {
  value: BookFilter
  onChange: (f: BookFilter) => void
}) {
  if (!useIsMobile()) return null
  return (
    <Segments
      label="Fiction or non-fiction"
      options={KINDS}
      value={value.kind}
      onChange={(kind) => onChange({ kind, shelf: null })}
    />
  )
}

/** One of the owner's shelves or of Goodreads' genres; on a wide page also fiction or not. */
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
  const phone = useIsMobile()
  const kind = phone ? value.kind : ''
  const options = useMemo(() => {
    const within = pool.filter(books.passes({ kind, shelf: null }))
    const sizes = new Map<number, number>()
    const tags = new Map<string, number>()
    for (const b of within) {
      const shelf = books.shelfOf(b)
      if (shelf !== null) sizes.set(shelf, (sizes.get(shelf) ?? 0) + 1)
      for (const tag of publicGenres(b)) tags.set(tag, (tags.get(tag) ?? 0) + 1)
    }
    const size = (k: 'f' | 'n') =>
      String(pool.filter(books.passes({ kind: k, shelf: null })).length)
    return [
      { value: '', label: `All genres (${within.length})` },
      ...(phone
        ? []
        : [
            { value: 'f', label: 'Fiction', hint: size('f') },
            { value: 'n', label: 'Non-fiction', hint: size('n') },
          ]),
      ...[...sizes]
        .sort(([a], [b]) => a - b)
        .map(([shelf, n]) => ({
          value: String(shelf),
          label: shelfText(shelf),
          hint: String(n),
          dot: genreColor(shelf),
          group: 'Your genres',
        })),
      ...[...tags]
        .sort(([a, n], [b, m]) => m - n || a.localeCompare(b))
        .map(([tag, n]) => ({
          value: TAG + tag,
          label: tag,
          hint: String(n),
          group: 'Goodreads genres',
        })),
    ]
  }, [pool, books, kind, phone])
  return (
    <Select
      label="Genre"
      hideLabel
      className="lb-genre"
      value={
        value.tag
          ? TAG + value.tag
          : value.shelf === null
            ? phone
              ? ''
              : value.kind
            : String(value.shelf)
      }
      options={options}
      onChange={(v) =>
        onChange(
          v === '' || v === 'f' || v === 'n'
            ? { kind: v || kind, shelf: null }
            : v.startsWith(TAG)
              ? { kind, shelf: null, tag: v.slice(TAG.length) }
              : { kind, shelf: Number(v) },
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
