import { useEffect, useRef, useState } from 'react'
import { tracking } from '../data/tracking'
import { useContainers, useItems } from '../app'
import { taskContext } from '../lib/taskContext'
import { applyEntryText } from '../lib/timer'
import { parseTimeOfDay } from '../lib/duration'
import {
  formatDayHeader,
  formatDuration,
  formatTimeOfDay,
  fromDateInput,
  parseDayText,
  slotTimes,
  toDateInput,
} from '../lib/format'
import { StatusIcon, Clock, AlignLeft, Tag, Play, X, DollarSign } from './icons'
import type { TimeEntry } from '../lib/types'

const SLOTS = slotTimes()

export function TaskSelect({
  value,
  onChange,
}: {
  value: string | null
  onChange: (id: string | null) => void
}) {
  const items = useItems()
  const containers = useContainers()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const current = items.find((i) => i.id === value)
  const hits = open
    ? items
        .filter((i) => i.deleted_at === null && i.name.toLowerCase().includes(q.toLowerCase()))
        .slice(0, 8)
    : []
  if (current && !open) {
    return (
      <div className="tt-task">
        <StatusIcon status={current.status} size={14} />
        <button type="button" className="link grow" onClick={() => setOpen(true)}>
          {current.name}
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Clear task"
          onClick={() => onChange(null)}
        >
          <X size={14} />
        </button>
      </div>
    )
  }
  return (
    <div className="tt-task">
      <span className="tt-ring" aria-hidden />
      <input
        className="grow"
        placeholder="Select task"
        aria-label="Select task"
        value={q}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQ(e.target.value)
          setOpen(true)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) {
            e.stopPropagation()
            setOpen(false)
          }
        }}
      />
      {open && (
        <ul className="tt-hits" role="listbox">
          {hits.map((i) => (
            <li key={i.id}>
              <button
                type="button"
                role="option"
                aria-selected={false}
                className="link"
                onClick={() => {
                  onChange(i.id)
                  setOpen(false)
                  setQ('')
                }}
              >
                <StatusIcon status={i.status} size={13} />
                <span className="tt-hit">
                  <span className="tt-hit-name">{i.name}</span>
                  <span className="tt-hit-ctx">{taskContext(i, containers)}</span>
                </span>
              </button>
            </li>
          ))}
          {hits.length === 0 && <li className="muted small pad">No tasks</li>}
        </ul>
      )}
    </div>
  )
}

interface Props {
  entry?: TimeEntry
  /** Task is fixed (task view): no selector. */
  fixedItemId?: string
  /** Show the "start timer" action (Track Time panel). */
  allowTimer?: boolean
  dayMs: number
  onDone: () => void
}

/** Add or edit a time entry: typed duration or range, task, date and 15-minute time slots. */
export function EntryForm({ entry, fixedItemId, allowTimer, dayMs, onDone }: Props) {
  const nowMs = Date.now()
  // Editing starts from the entry's duration, selected, so typing replaces it (ClickUp).
  const [initialText] = useState(() =>
    entry?.duration_ms ? formatDuration(entry.duration_ms) : '',
  )
  const [text, setText] = useState(initialText)
  const big = useRef<HTMLInputElement>(null)
  const editing = !!entry
  useEffect(() => {
    if (!editing) return
    big.current?.focus()
    big.current?.select()
  }, [editing])
  const [itemId, setItemId] = useState<string | null>(entry ? entry.item_id : (fixedItemId ?? null))
  const [day, setDay] = useState(toDateInput(entry?.start_at ?? nowMs))
  const [start, setStart] = useState(formatTimeOfDay(entry?.start_at ?? nowMs))
  const [end, setEnd] = useState(formatTimeOfDay(entry?.end_at ?? nowMs))
  const [notes, setNotes] = useState(entry?.description ?? '')
  const [tags, setTags] = useState('')
  const [billable, setBillable] = useState<0 | 1>(entry?.billable ?? 0)
  const [error, setError] = useState<string | null>(null)

  const entryId = entry?.id
  useEffect(() => {
    if (entryId) void tracking.entryTags(entryId).then((t) => setTags(t.join(', ')))
  }, [entryId])

  const dayStart = () => fromDateInput(day) ?? dayMs
  const resolve = (): { start: number; end: number } | null => {
    const s = parseTimeOfDay(start)
    const e = parseTimeOfDay(end)
    if (s === null || e === null) return null
    const base = dayStart()
    const at = (min: number) => {
      const d = new Date(base)
      return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, min).getTime()
    }
    const st = at(s)
    let en = at(e)
    if (en < st) en = at(e + 24 * 60)
    return { start: st, end: en }
  }

  /** Applies the typed text to the time fields; returns the resulting times. */
  const applyText = (): { start: number; end: number } | null => {
    const cur = resolve()
    if (!text.trim() || text === initialText) return cur
    const t = cur ?? { start: Date.now(), end: Date.now() }
    // A new entry's typed duration ends now (today); an edited entry keeps its end (ClickUp).
    const today = toDateInput(Date.now()) === day
    const next = applyEntryText(
      text,
      t,
      dayStart(),
      undefined,
      entry ? t.end : today ? Date.now() : undefined,
    )
    if (!next) {
      setError('Enter a duration like 3h 20m, 2:10:30 or a range like 3:30pm-5pm')
      return null
    }
    setStart(formatTimeOfDay(next.start))
    setEnd(formatTimeOfDay(next.end))
    setDay(toDateInput(next.start))
    setText('')
    setError(null)
    return next
  }

  const tagList = () =>
    tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)

  const save = async () => {
    const times = applyText()
    if (!times) {
      if (!text.trim()) setError('Invalid time')
      return
    }
    const input = {
      item_id: itemId,
      start: times.start,
      end: times.end,
      description: notes,
      billable,
      tags: tagList(),
    }
    if (entry) await tracking.editEntry(entry.id, input)
    else await tracking.addEntry(input)
    onDone()
  }

  const startTimer = async () => {
    if (text.trim()) {
      await save()
      return
    }
    const id = await tracking.startTimer(itemId, { description: notes, billable })
    if (id && tagList().length) await tracking.setEntryTags(id, tagList())
    onDone()
  }

  return (
    <form
      className="tt-form"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      onKeyDown={(e) => {
        // Escape cancels an edit without closing the task view around it.
        if (e.key === 'Escape' && editing) {
          e.preventDefault()
          e.stopPropagation()
          onDone()
        }
      }}
    >
      <div className="tt-big-wrap">
        <input
          ref={big}
          className="tt-big"
          aria-label="Enter time"
          value={text}
          placeholder={
            entry?.duration_ms
              ? formatDuration(entry.duration_ms)
              : 'Enter time (ex: 3h 20m) or start timer'
          }
          onChange={(e) => {
            setText(e.target.value)
            setError(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void (allowTimer ? startTimer() : save())
            }
          }}
        />
        {allowTimer && (
          <button
            type="button"
            className="tt-play"
            aria-label="Start timer"
            title={text.trim() ? 'Add time' : 'Start timer'}
            onClick={() => void startTimer()}
          >
            <Play size={10} fill="currentColor" />
          </button>
        )}
      </div>
      {error && (
        <div className="red small tt-error" role="alert">
          {error}
        </div>
      )}
      {!fixedItemId && (
        <div className="tt-line">
          <TaskSelect value={itemId} onChange={setItemId} />
        </div>
      )}
      <div className="tt-line tt-times">
        <Clock size={15} className="tt-ico" />
        <DayField value={day} onChange={setDay} />
        <input
          list="tt-slots"
          aria-label="Start time"
          className="tt-time"
          value={start}
          onChange={(e) => setStart(e.target.value)}
        />
        <span className="muted">–</span>
        <input
          list="tt-slots"
          aria-label="End time"
          className="tt-time"
          value={end}
          onChange={(e) => setEnd(e.target.value)}
        />
        <datalist id="tt-slots">
          {SLOTS.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      </div>
      <div className="tt-line">
        <AlignLeft size={15} className="tt-ico" />
        <input
          className="tt-plain"
          aria-label="Notes"
          placeholder="Notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
      <div className="tt-line">
        <Tag size={15} className="tt-ico" />
        <input
          className="tt-plain"
          aria-label="Tags"
          placeholder="Add tags"
          value={tags}
          onChange={(e) => setTags(e.target.value)}
        />
      </div>
      <div className="tt-line tt-actions">
        <button
          type="button"
          className={`tt-bill${billable ? ' on' : ''}`}
          role="switch"
          aria-checked={billable === 1}
          aria-label="Billable"
          title="Billable"
          onClick={() => setBillable(billable ? 0 : 1)}
        >
          <span>
            <DollarSign size={10} />
          </span>
        </button>
        <span className="spacer" />
        {(entry || !allowTimer) && (
          <button type="button" className="btn" onClick={onDone}>
            Cancel
          </button>
        )}
        <button type="submit" className="btn save">
          Save
        </button>
      </div>
    </form>
  )
}

/** Day of an entry: shows "Fri, Dec 18", accepts that or YYYY-MM-DD when typed. */
function DayField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ms = fromDateInput(value) ?? Date.now()
  const [text, setText] = useState<string | null>(null)
  const commit = () => {
    const v = text === null ? null : parseDayText(text, ms)
    if (v) onChange(v)
    setText(null)
  }
  return (
    <input
      aria-label="Date"
      className="tt-day-in"
      value={text ?? formatDayHeader(ms)}
      onFocus={(e) => {
        setText(value)
        requestAnimationFrame(() => e.target.select())
      }}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
        }
      }}
    />
  )
}
