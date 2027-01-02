import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useIsMobile, usePersisted } from '../../app'
import type { LibraryData } from '../../data/library'
import { ages, LENGTHS, type BookFilter } from '../../lib/library/books'
import type { Parts } from '../../lib/library/taste'
import { count, genreColor, publicGenres, shelfText } from '../../lib/library/text'
import type { Title } from '../../lib/types'
import { IconButton, Popover, Select } from '../controls'
import { Filter } from '../icons'
import type { Genres } from './GenrePicker'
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
  ['n', 'Non-fiction'],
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
      onChange={(kind) => onChange({ ...value, kind, shelf: null, tag: undefined })}
    />
  )
}

/** The genres of these books with their sizes, and the filter as a value among them. */
export function useGenres(pool: Title[], { books }: LibraryData, filter: BookFilter) {
  const phone = useIsMobile()
  const kind = phone ? filter.kind : ''
  const genres = useMemo<Genres>(() => {
    const within = pool.filter(books.passes({ kind, shelf: null }))
    const shelves = new Map<number, number>()
    const tags = new Map<string, number>()
    for (const b of within) {
      const shelf = books.shelfOf(b)
      if (shelf !== null) shelves.set(shelf, (shelves.get(shelf) ?? 0) + 1)
      for (const tag of publicGenres(b)) tags.set(tag, (tags.get(tag) ?? 0) + 1)
    }
    const size = (k: 'f' | 'n') =>
      String(pool.filter(books.passes({ kind: k, shelf: null })).length)
    return {
      all: { value: '', label: 'All genres', hint: String(within.length) },
      mine: [
        ...(phone
          ? []
          : [
              { value: 'f', label: 'Fiction', hint: size('f') },
              { value: 'n', label: 'Non-fiction', hint: size('n') },
            ]),
        ...[...shelves]
          .sort(([a], [b]) => a - b)
          .map(([shelf, n]) => ({
            value: String(shelf),
            label: shelfText(shelf),
            hint: String(n),
            dot: genreColor(shelf),
          })),
      ],
      goodreads: [...tags]
        .sort(([a, n], [b, m]) => m - n || a.localeCompare(b))
        .map(([tag, n]) => ({ value: TAG + tag, label: tag, hint: String(n) })),
    }
  }, [pool, books, kind, phone])
  const value = filter.tag
    ? TAG + filter.tag
    : filter.shelf !== null
      ? String(filter.shelf)
      : phone
        ? ''
        : filter.kind
  /** The filter a value stands for. */
  const filterOf = (v: string): BookFilter => {
    const rest = { length: filter.length, released: filter.released }
    if (v === '' || v === 'f' || v === 'n') return { ...rest, kind: v || kind, shelf: null }
    return v.startsWith(TAG)
      ? { ...rest, kind, shelf: null, tag: v.slice(TAG.length) }
      : { ...rest, kind, shelf: Number(v) }
  }
  return { genres, value, filterOf }
}

export const Check = (p: { name: string; on: boolean; onChange: (on: boolean) => void }) => (
  <label>
    <input type="checkbox" checked={p.on} onChange={(e) => p.onChange(e.target.checked)} />
    {p.name}
  </label>
)

/** How long and how old a book may be, and how many of `pool` cannot say. */
export function FactFilters({
  pool,
  year,
  value,
  onChange,
}: {
  pool: Title[]
  year: number
  value: BookFilter
  onChange: (f: BookFilter) => void
}) {
  const noLength = value.length ? pool.filter((b) => !b.facts.pages).length : 0
  const noYear = value.released ? pool.filter((b) => b.year === null).length : 0
  const options = <T extends string>(any: string, list: readonly (readonly [T, string])[]) => [
    { value: '' as T | '', label: any },
    ...list.map(([v, label]) => ({ value: v, label })),
  ]
  return (
    <div className="lb-narrow">
      <Select
        label="Length"
        value={value.length ?? ''}
        options={options('Any length', LENGTHS)}
        onChange={(v) => onChange({ ...value, length: v || undefined })}
      />
      {noLength > 0 && <p className="muted">{count(noLength, 'book')} left out: no known length</p>}
      <Select
        label="Released"
        value={value.released ?? ''}
        options={options('Any year', ages(year))}
        onChange={(v) => onChange({ ...value, released: v || undefined })}
      />
      {noYear > 0 && <p className="muted">{count(noYear, 'book')} left out: no known year</p>}
    </div>
  )
}

/** What taste counts, with the page's own switches above it. `on`: one of those narrows the list. */
export function FilterButton({ on = false, children }: { on?: boolean; children?: ReactNode }) {
  const [off, setOff] = useTasteOff()
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  return (
    <>
      <IconButton
        ref={btn}
        label="Filter"
        icon={<Filter size={16} />}
        className={`lb-tool${on || off.length ? ' lb-on' : ''}`}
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
