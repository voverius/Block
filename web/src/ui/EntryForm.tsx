import { useEffect, useState } from 'react'
import { tracking } from '../data/tracking'
import { useItems } from '../app'
import { applyEntryText } from '../lib/timer'
import { parseTimeOfDay } from '../lib/duration'
import {
  formatTimeOfDay, fromDateInput, slotTimes, toDateInput,
} from '../lib/format'
import type { TimeEntry } from '../lib/types'

const SLOTS = slotTimes()

export function TaskSelect({ value, onChange }: {
  value: string | null; onChange: (id: string | null) => void
}) {
  const items = useItems()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const current = items.find((i) => i.id === value)
  const hits = open
    ? items.filter((i) => i.deleted_at === null && i.name.toLowerCase().includes(q.toLowerCase()))
      .slice(0, 8)
    : []
  if (current && !open) {
    return (
      <div className="tt-task">
        <button type="button" className="link grow" onClick={() => setOpen(true)}>
          {current.name}
        </button>
        <button type="button" className="icon-btn" aria-label="Clear task"
          onClick={() => onChange(null)}>×</button>
      </div>
    )
  }
  return (
    <div className="tt-task">
      <input className="grow" placeholder="Select task" aria-label="Select task" value={q}
        onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true) }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false) }
        }} />
      {open && (
        <ul className="tt-hits" role="listbox">
          {hits.map((i) => (
            <li key={i.id}>
              <button type="button" role="option" aria-selected={false} className="link"
                onClick={() => { onChange(i.id); setOpen(false); setQ('') }}>{i.name}</button>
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
  const [text, setText] = useState('')
  const [itemId, setItemId] = useState<string | null>(entry ? entry.item_id : fixedItemId ?? null)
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
    if (!text.trim()) return cur
    const t = cur ?? { start: Date.now(), end: Date.now() }
    const next = applyEntryText(text, t, dayStart())
    if (!next) { setError('Enter a duration like 3h 20m, 2:10:30 or a range like 3:30pm-5pm'); return null }
    setStart(formatTimeOfDay(next.start))
    setEnd(formatTimeOfDay(next.end))
    setDay(toDateInput(next.start))
    setText('')
    setError(null)
    return next
  }

  const tagList = () => tags.split(',').map((t) => t.trim()).filter(Boolean)

  const save = async () => {
    const times = applyText()
    if (!times) { if (!text.trim()) setError('Invalid time'); return }
    const input = { item_id: itemId, start: times.start, end: times.end,
      description: notes, billable, tags: tagList() }
    if (entry) await tracking.editEntry(entry.id, input)
    else await tracking.addEntry(input)
    onDone()
  }

  const startTimer = async () => {
    if (text.trim()) { await save(); return }
    const id = await tracking.startTimer(itemId, { description: notes, billable })
    if (id && tagList().length) await tracking.setEntryTags(id, tagList())
    onDone()
  }

  return (
    <form className="tt-form" onSubmit={(e) => { e.preventDefault(); void save() }}>
      <div className="tt-row">
        <input className="grow tt-big" aria-label="Enter time" value={text}
          placeholder="Enter time (ex: 3h 20m) or start timer"
          onChange={(e) => { setText(e.target.value); setError(null) }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); void (allowTimer ? startTimer() : save()) }
          }} />
        {allowTimer && (
          <button type="button" className="btn primary icon" aria-label="Start timer"
            title={text.trim() ? 'Add time' : 'Start timer'} onClick={() => void startTimer()}>▶</button>
        )}
      </div>
      {error && <div className="red small" role="alert">{error}</div>}
      {!fixedItemId && <TaskSelect value={itemId} onChange={setItemId} />}
      <div className="tt-row tt-times">
        <input type="date" aria-label="Date" value={day} onChange={(e) => setDay(e.target.value)} />
        <input list="tt-slots" aria-label="Start time" size={5} value={start}
          onChange={(e) => setStart(e.target.value)} />
        <span className="muted">-</span>
        <input list="tt-slots" aria-label="End time" size={5} value={end}
          onChange={(e) => setEnd(e.target.value)} />
        <datalist id="tt-slots">{SLOTS.map((s) => <option key={s} value={s} />)}</datalist>
      </div>
      <input aria-label="Notes" placeholder="Notes" value={notes}
        onChange={(e) => setNotes(e.target.value)} />
      <div className="tt-row">
        <input className="grow" aria-label="Tags" placeholder="Add tags (comma separated)"
          value={tags} onChange={(e) => setTags(e.target.value)} />
        <button type="button" className={`btn icon tt-bill${billable ? ' on' : ''}`}
          aria-pressed={billable === 1} title="Billable"
          onClick={() => setBillable(billable ? 0 : 1)}>$</button>
      </div>
      <div className="tt-row tt-actions">
        <button type="button" className="btn" onClick={onDone}>Cancel</button>
        <span className="spacer" />
        <button type="submit" className="btn primary">Save</button>
      </div>
    </form>
  )
}
