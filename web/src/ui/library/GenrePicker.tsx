import { useRef, useState } from 'react'
import { useIsMobile, usePersisted } from '../../app'
import { rankMatches } from '../../lib/match'
import { Button, OptionList, Popover, type SelectOption } from '../controls'
import { ChevronDown, Tag } from '../icons'
import { Segments } from './ListTools'

/** The genres to choose from: the owner's own, and Goodreads' for books. */
export interface Genres {
  all: SelectOption
  mine: SelectOption[]
  goodreads?: SelectOption[]
}
type Source = 'mine' | 'goodreads'
const SOURCES = [
  ['mine', 'Yours'],
  ['goodreads', 'Goodreads'],
] as const
/** Goodreads has hundreds: the common ones first, the rest on demand or by the page's search. */
const COMMON = 20

/** One genre or all of them. A switch swaps the owner's genres for those of Goodreads. */
export function GenrePicker({
  genres,
  value,
  onChange,
}: {
  genres: Genres
  value: string
  onChange: (value: string) => void
}) {
  const btn = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [every, setEvery] = useState(false)
  const [kept, setSource] = usePersisted<Source>('block.library.genres', 'mine')
  const { all, mine, goodreads } = genres
  const source = goodreads ? kept : 'mine'
  const list = source === 'mine' ? mine : goodreads!
  const cut = source === 'goodreads' && !every && list.length > COMMON
  const current = [all, ...mine, ...(goodreads ?? [])].find((o) => o.value === value) ?? all
  const phone = useIsMobile()
  const swap = goodreads && (
    <Segments label="Whose genres" options={SOURCES} value={source} onChange={setSource} />
  )
  const close = () => {
    setOpen(false)
    setEvery(false)
  }
  return (
    <>
      <button
        ref={btn}
        type="button"
        className="ui-input ui-select lb-genre"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Genre: ${current.label}`}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {current.dot && <span className="cm-dot" style={{ background: current.dot }} />}
        <span className="ui-select-value">{current.label}</span>
        <ChevronDown size={14} className="ui-select-caret" aria-hidden />
      </button>
      {open && (
        <Popover label="Genre" anchor={btn} className="lb-genres" aside={swap} onClose={close}>
          {swap && !phone && (
            <div className="lb-genre-head">
              <b>Genre</b>
              {swap}
            </div>
          )}
          <div className={swap ? 'lb-genre-list' : undefined}>
            <OptionList
              key={`${source}/${every}`}
              label="Genre"
              searchable={false}
              options={[all, ...(cut ? list.slice(0, COMMON) : list)]}
              value={value}
              onPick={(v) => {
                close()
                onChange(v)
              }}
            />
            {cut && (
              <Button variant="ghost" onClick={() => setEvery(true)}>
                Show all {list.length}
              </Button>
            )}
          </div>
        </Popover>
      )}
    </>
  )
}

/** The genres a search names, to narrow the list to one instead. */
export function GenreHits({
  genres,
  query,
  onPick,
}: {
  genres: Genres
  query: string
  onPick: (value: string) => void
}) {
  if (query.trim().length < 2) return null
  const found = (list: SelectOption[] = []) => rankMatches(query, list, (o) => o.label)
  const hits = [...found(genres.mine), ...found(genres.goodreads)]
  if (!hits.length) return null
  return (
    <div className="lb-hits" role="group" aria-label="Genres found">
      {hits.slice(0, 4).map((o) => (
        <button key={o.value} type="button" className="lb-hit" onClick={() => onPick(o.value)}>
          {o.dot ? (
            <span className="cm-dot" style={{ background: o.dot }} />
          ) : (
            <Tag size={14} aria-hidden />
          )}
          {o.label} <span className="muted">{o.hint}</span>
        </button>
      ))}
    </div>
  )
}
