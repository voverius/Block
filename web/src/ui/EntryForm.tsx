import { useEffect, useMemo, useState } from 'react'
import { tracking } from '../data/tracking'
import { useContainers, useEntries, useItems } from '../app'
import { taskContext } from '../lib/taskContext'
import { applyEntryText, timerColor } from '../lib/timer'
import { isClosed } from '../lib/status'
import { formatDuration } from '../lib/format'
import { wallToMs, wall, zoneDayKey, zoneMinuteOfDay, zoneMsOfDay } from '../lib/zone'
import { Button, DateInput, Field, Select, TimeInput, type SelectOption } from './controls'
import { StatusIcon, Play, X } from './icons'
import type { TimeEntry } from '../lib/types'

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

/** Task choices for a picker: recently tracked first, closed tasks only when `keep` is one. */
export function useTaskOptions(keep: string | null, none = 'No task'): SelectOption[] {
  const items = useItems()
  const containers = useContainers()
  const entries = useEntries()
  return useMemo(() => {
    const recent = new Map<string, number>()
    for (const e of entries) {
      if (e.item_id && e.deleted_at === null) {
        recent.set(e.item_id, Math.max(recent.get(e.item_id) ?? 0, e.start_at))
      }
    }
    const names = new Map(containers.map((c) => [c.id, c.name]))
    const live = items
      .filter((i) => i.deleted_at === null && (!isClosed(i.status) || i.id === keep))
      .sort(
        (a, b) => (recent.get(b.id) ?? 0) - (recent.get(a.id) ?? 0) || a.name.localeCompare(b.name),
      )
      .slice(0, 400)
    return [
      { value: '', label: none },
      ...live.map((i) => ({
        value: i.id,
        label: i.name,
        dot: timerColor(containers, i.container_id) ?? undefined,
        hint: names.get(i.container_id) ?? undefined,
      })),
    ]
  }, [items, containers, entries, keep, none])
}

interface Props {
  entry?: TimeEntry
  /** Task is fixed (task view): no selector. */
  fixedItemId?: string
  /** Adds a "Start timer" action next to Save (the task's Track time popover). */
  allowTimer?: boolean
  dayMs: number
  onDone: () => void
  /** Save is the only primary action unless the area has another (the timer popover). */
  saveVariant?: 'primary' | 'secondary'
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * Add or edit a time entry: task, date, start and end (or a duration), notes, tags, billable.
 * Saving shows `Saving…`; a failure keeps every value and offers Retry (design-system 14).
 */
export function EntryForm({
  entry,
  fixedItemId,
  allowTimer,
  dayMs,
  onDone,
  saveVariant = 'primary',
}: Props) {
  const [nowMs] = useState(() => Date.now())
  const first = entry?.start_at ?? nowMs
  const [itemId, setItemId] = useState<string | null>(entry ? entry.item_id : (fixedItemId ?? null))
  const [day, setDay] = useState(zoneDayKey(first))
  const [startMin, setStartMin] = useState<number | null>(zoneMinuteOfDay(first))
  const [endMin, setEndMin] = useState<number | null>(zoneMinuteOfDay(entry?.end_at ?? nowMs))
  const [draft, setDraft] = useState<string | null>(null)
  const [notes, setNotes] = useState(entry?.description ?? '')
  const [tags, setTags] = useState('')
  const [billable, setBillable] = useState<0 | 1>(entry?.billable ?? 0)
  const [error, setError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const options = useTaskOptions(itemId)

  const entryId = entry?.id
  useEffect(() => {
    if (entryId) void tracking.entryTags(entryId).then((t) => setTags(t.join(', ')))
  }, [entryId])

  const atMinute = (min: number): number => {
    const w = wall(zoneMsOfDay(day) ?? dayMs)
    return wallToMs(w.y, w.m, w.d, 0, min)
  }
  /** The times the fields hold; an end before the start ends on the next day. */
  const resolve = (): { start: number; end: number } | null => {
    if (startMin === null || endMin === null) return null
    const start = atMinute(startMin)
    const end = atMinute(endMin)
    return { start, end: end < start ? atMinute(endMin + 24 * 60) : end }
  }
  const show = (t: { start: number; end: number }) => {
    setDay(zoneDayKey(t.start))
    setStartMin(zoneMinuteOfDay(t.start))
    setEndMin(zoneMinuteOfDay(t.end))
  }

  /** Applies a typed duration or range: the entry keeps its end and moves its start. */
  const commitDuration = (): { start: number; end: number } | null => {
    const cur = resolve()
    const text = draft
    setDraft(null)
    if (text === null || !text.trim() || !cur) return cur
    const next = applyEntryText(text, cur, atMinute(0), undefined, cur.end)
    if (!next) {
      setError('Enter a duration like 1h 30m or a range like 3:30pm-5pm')
      return null
    }
    show(next)
    setError(null)
    return next
  }

  const tagList = () =>
    tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)

  const save = async () => {
    const times = commitDuration()
    if (!times) {
      if (draft === null) setError('Choose a start and an end time')
      return
    }
    if (times.end <= times.start) {
      setError('End must be after the start')
      return
    }
    setError(null)
    setSaveError(null)
    setPending(true)
    const input = {
      item_id: itemId,
      start: times.start,
      end: times.end,
      description: notes,
      billable,
      tags: tagList(),
    }
    try {
      if (entry) await tracking.editEntry(entry.id, input)
      else await tracking.addEntry(input)
      onDone()
    } catch (e) {
      setSaveError(message(e))
      setPending(false)
    }
  }

  const startTimer = async () => {
    const id = await tracking.startTimer(itemId, { description: notes, billable })
    if (id && tagList().length) await tracking.setEntryTags(id, tagList())
    if (id) onDone()
  }

  const times = resolve()
  const shown = draft ?? (times ? formatDuration(times.end - times.start) : '')
  // A typed duration is checked on Save; otherwise the times must span more than 0m.
  const savable = draft?.trim() ? true : !!times && times.end > times.start
  return (
    <form
      className="ef"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      {!fixedItemId && (
        <Select
          label="Task"
          className="ef-wide"
          value={itemId ?? ''}
          options={options}
          onChange={(v) => setItemId(v || null)}
        />
      )}
      <div className="ef-times">
        <DateInput label="Date" value={day} onChange={(d) => d && setDay(d)} />
        <TimeInput label="Start" value={startMin} onChange={setStartMin} />
        <TimeInput label="End" value={endMin} onChange={setEndMin} />
        <Field label="Duration" error={error}>
          {({ id, errorId }) => (
            <input
              id={id}
              className={`ui-input ef-dur${error ? ' invalid' : ''}`}
              aria-describedby={errorId}
              autoComplete="off"
              value={shown}
              onFocus={(e) => e.target.select()}
              onChange={(e) => {
                setDraft(e.target.value)
                setError(null)
              }}
              onBlur={() => void commitDuration()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && draft !== null) {
                  e.preventDefault()
                  commitDuration()
                }
              }}
            />
          )}
        </Field>
      </div>
      <Field label="Note" className="ef-wide">
        {({ id }) => (
          <input
            id={id}
            className="ui-input"
            autoComplete="off"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        )}
      </Field>
      <Field label="Tags" className="ef-wide">
        {({ id }) => (
          <input
            id={id}
            className="ui-input"
            autoComplete="off"
            placeholder="Comma separated"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
          />
        )}
      </Field>
      {saveError && (
        <div className="ef-fail" role="alert">
          <span>Couldn’t save: {saveError}</span>
          <Button variant="ghost" onClick={() => void save()}>
            Retry
          </Button>
        </div>
      )}
      <div className="ef-actions">
        <label className="ef-bill">
          <input
            type="checkbox"
            checked={billable === 1}
            onChange={(e) => setBillable(e.target.checked ? 1 : 0)}
          />
          Billable
        </label>
        <span className="spacer" />
        {entry && <Button onClick={onDone}>Cancel</Button>}
        {allowTimer && !entry && (
          <Button icon={<Play size={12} fill="currentColor" />} onClick={() => void startTimer()}>
            Start timer
          </Button>
        )}
        <Button type="submit" variant={saveVariant} pending={pending} disabled={!savable}>
          {pending ? 'Saving…' : 'Save'}
        </Button>
      </div>
      {!savable && <p className="ef-hint">Set an end after the start, or type a duration.</p>}
    </form>
  )
}
