import { useTable } from '../lib/sharedLive'
import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { tracking } from '../data/tracking'
import { useNow } from '../app'
import { formatClock, formatTracked } from '../lib/format'
import { runningEntries, trackedWithSubtasks } from '../lib/timer'
import {
  chipDate,
  endDayLabel,
  rangeOnDay,
  rangeWithEnd,
  rangeWithStart,
  shortDuration,
  typeDraft,
} from '../lib/trackTime'
import type { EntryTimes } from '../lib/timer'
import { mayOpen } from '../lib/pages'
import * as zone from '../lib/zone'
import type { TimeEntry } from '../lib/types'
import { Button, DateInput, IconButton, Popover, TimeInput } from './controls'
import { AlignLeft, Clock, DollarSign, Play, Square, StatusIcon, Tag, Trash2, X } from './icons'
import { EntryGroup } from './TimeEntries'

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

interface FormProps {
  itemId: string
  /** The entry being edited; without one the form adds a new entry. */
  entry?: TimeEntry
  /** The timer running on this task, if any (the input area then shows its clock). */
  running?: TimeEntry
  now: number
  /** After a save, a delete or a cancel; a new entry's form starts over. */
  onDone: () => void
}

/**
 * ClickUp's time form: one input for a duration, a range or "start timer", the date and range
 * under it, notes, tags, billable and Save. Used to add an entry and to edit one.
 */
function TrackTimeForm({ itemId, entry, running, now, onDone }: FormProps) {
  const item = useLiveQuery(() => db.items.get(itemId), [itemId])
  const [initNow] = useState(() => Date.now())
  const live = entry !== undefined && entry.end_at === null
  // The form holds absolute times, so a range of a day or more keeps its days; the date and
  // time chips show its start and end. An edited entry keeps its exact (second-level) times.
  const [range, setRange] = useState<EntryTimes>(() => ({
    start: entry?.start_at ?? initNow,
    end: entry?.end_at ?? initNow,
  }))
  /** A time chip that was cleared: nothing to save until it is set again. */
  const [blank, setBlank] = useState<'start' | 'end' | null>(null)
  const [touched, setTouched] = useState(false)
  /** A new entry's typed duration ends now until a date or time chip is edited. */
  const [endsNow, setEndsNow] = useState(!entry)
  const [text, setText] = useState<string | null>(null)
  const [bad, setBad] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notes, setNotes] = useState(entry?.description ?? '')
  const [tags, setTags] = useState('')
  const [tagsReady, setTagsReady] = useState(!entry)
  const [billable, setBillable] = useState<0 | 1>(entry?.billable ?? 0)
  const [pending, setPending] = useState(false)
  const [starting, setStarting] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const entryId = entry?.id
  useEffect(() => {
    if (!entryId) return
    void tracking.entryTags(entryId).then((t) => {
      setTags(t.join(', '))
      setTagsReady(true)
    })
  }, [entryId])

  const dayStart = zone.zoneDayStart(range.start)
  const resolve = (): EntryTimes | null => (blank ? null : range)
  const change = (next: EntryTimes | null, cleared: 'start' | 'end' | null = null) => {
    setTouched(true)
    setEndsNow(false)
    if (next) setRange(next)
    setBlank(cleared)
    setText(null)
    setBad(false)
    setError(null)
    setSaveError(null)
  }
  const times = live ? { start: range.start, end: now } : resolve()
  const duration = times ? times.end - times.start : 0

  const onText = (value: string) => {
    setText(value)
    setError(null)
    setSaveError(null)
    const cur = resolve()
    if (!value.trim() || !cur) return setBad(false)
    const next = typeDraft({ times: cur, endsNow }, value, Date.now())
    setBad(next === null)
    if (!next) return
    setTouched(true)
    setRange(next.times)
  }
  const checkText = () => {
    if (bad) setError('Enter a duration like 1h 30m or a range like 3pm-5pm')
    else setText(null)
  }

  const zero = touched && !bad && !live && duration <= 0
  const savable = !bad && !pending && (live || duration > 0)
  const shown = text ?? (duration > 0 ? shortDuration(duration) : '')
  const tagList = () =>
    tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)

  const save = async () => {
    if (bad) return checkText()
    if (!savable) return
    setPending(true)
    setSaveError(null)
    try {
      if (entry) {
        await tracking.editEntry(entry.id, {
          start: live && !touched ? undefined : times?.start,
          end: live ? undefined : times?.end,
          description: notes,
          billable,
          tags: tagsReady ? tagList() : undefined,
        })
      } else if (times) {
        await tracking.addEntry({
          item_id: itemId,
          start: times.start,
          end: times.end,
          description: notes,
          billable,
          tags: tagList(),
        })
      }
      onDone()
    } catch (e) {
      setSaveError(message(e))
      setPending(false)
    }
  }

  /** The same path as the header timer: start (switching any other) or stop. */
  const toggle = async () => {
    setStarting(true)
    try {
      if (running) {
        await tracking.stopTimer()
        return
      }
      const id = await tracking.startTimer(itemId, { description: notes, billable })
      if (id && tagList().length) await tracking.setEntryTags(id, tagList())
      if (id) onDone()
    } finally {
      setStarting(false)
    }
  }

  const remove = async () => {
    if (!entry) return
    await tracking.deleteEntry(entry.id)
    onDone()
  }

  return (
    <form
      className={`tt2-form${entry ? ' edit' : ''}`}
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      {entry && (
        <div className="tt2-edit-head">
          <span className="tt2-edit-title">Edit time entry</span>
          <IconButton
            label="Delete entry"
            className="tt2-trash"
            icon={<Trash2 size={16} />}
            onClick={() => void remove()}
          />
          <IconButton label="Close without saving" icon={<X size={16} />} onClick={onDone} />
        </div>
      )}
      <div className={`tt2-main${bad || zero ? ' invalid' : ''}`}>
        {running && !entry ? (
          <span className="tt2-live" role="timer" aria-label="Running time">
            {formatClock(now - running.start_at)}
          </span>
        ) : (
          <input
            className="tt2-input"
            aria-label="Enter time"
            placeholder="Enter time (ex: 3h 20m) or start timer"
            autoComplete="off"
            readOnly={live}
            value={shown}
            onFocus={(e) => e.target.select()}
            onChange={(e) => onText(e.target.value)}
            onBlur={checkText}
            onKeyDown={(e) => {
              // Enter with text that is not a time says why instead of doing nothing.
              if (e.key === 'Enter' && bad) {
                e.preventDefault()
                checkText()
              }
            }}
          />
        )}
        {!entry && (
          <button
            type="button"
            className={`tt2-go${running ? ' on' : ''}`}
            aria-label={running ? 'Stop timer' : 'Start timer'}
            title={running ? 'Stop timer' : 'Start timer'}
            disabled={starting}
            onClick={() => void toggle()}
          >
            {running ? (
              <Square size={12} fill="currentColor" />
            ) : (
              <Play size={12} fill="currentColor" />
            )}
          </button>
        )}
      </div>
      {(error || zero) && (
        <p className="tt2-err" role="alert">
          {error ?? 'The duration must be longer than 0m'}
        </p>
      )}
      {entry && item && (
        <div className="tt2-task">
          <StatusIcon status={item.status} size={14} />
          <span className="tt2-task-name">{item.name}</span>
        </div>
      )}
      <div className="tt2-when-row">
        <Clock size={16} aria-hidden />
        <span className="tt2-date">
          <DateInput
            label="Date"
            hideLabel
            value={zone.zoneDayKey(range.start)}
            onChange={(d) => {
              const ms = d ? zone.zoneMsOfDay(d) : null
              if (ms !== null) change(rangeOnDay(range, ms), blank)
            }}
          />
          <span className="tt2-date-text" aria-hidden>
            {chipDate(dayStart, Date.now())}
          </span>
        </span>
        <TimeInput
          label="Start"
          hideLabel
          value={blank === 'start' ? null : zone.zoneMinuteOfDay(range.start)}
          onChange={(m) => {
            if (m === null) return change(null, 'start')
            // A running entry has no end to pull along: only its start moves.
            if (live) return change({ ...range, start: rangeWithStart(range, m).start })
            change(rangeWithStart(range, m))
          }}
        />
        <span aria-hidden>–</span>
        <TimeInput
          label="End"
          hideLabel
          value={live || blank === 'end' ? null : zone.zoneMinuteOfDay(range.end)}
          disabled={live}
          onChange={(m) => (m === null ? change(null, 'end') : change(rangeWithEnd(range, m)))}
        />
        {times && !live && endDayLabel(times, Date.now()) && (
          <span className="tt2-next">{endDayLabel(times, Date.now())}</span>
        )}
      </div>
      <label className="tt2-row">
        <AlignLeft size={16} aria-hidden />
        <input
          className="tt2-field"
          aria-label="Notes"
          placeholder="Notes"
          autoComplete="off"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </label>
      <label className="tt2-row">
        <Tag size={16} aria-hidden />
        <input
          className="tt2-field"
          aria-label="Add tags"
          placeholder="Add tags (comma separated)"
          autoComplete="off"
          value={tags}
          onChange={(e) => setTags(e.target.value)}
        />
      </label>
      {saveError && (
        <div className="tt2-fail" role="alert">
          <span>Couldn’t save: {saveError}</span>
          <Button variant="ghost" onClick={() => void save()}>
            Retry
          </Button>
        </div>
      )}
      <div className="tt2-foot">
        {mayOpen('budget') && (
          <button
            type="button"
            role="switch"
            aria-checked={billable === 1}
            aria-label="Billable"
            title="Billable"
            className={`tt2-switch${billable ? ' on' : ''}`}
            onClick={() => setBillable(billable ? 0 : 1)}
          >
            <span className="tt2-knob">
              <DollarSign size={11} aria-hidden />
            </span>
          </button>
        )}
        <span className="spacer" />
        <Button type="submit" variant="primary" pending={pending} disabled={!savable}>
          {pending ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </form>
  )
}

function TrackTimeBody({ itemId }: { itemId: string }) {
  const entries = useTable('time_entries')
  const items = useTable('items')
  const running = runningEntries(entries).find((e) => e.item_id === itemId)
  const now = useNow(1000, running !== undefined)
  const { own, subtasks } = trackedWithSubtasks(entries, items, itemId, now)
  const [editId, setEditId] = useState<string | null>(null)
  const [fresh, setFresh] = useState(0)
  const mine = entries.filter((e) => e.item_id === itemId && e.deleted_at === null)
  const editing = editId ? mine.find((e) => e.id === editId) : undefined
  if (editing) {
    return (
      <TrackTimeForm
        key={editing.id}
        itemId={itemId}
        entry={editing}
        now={now}
        onDone={() => setEditId(null)}
      />
    )
  }
  return (
    <>
      <dl className="tp-track-head">
        <div>
          <dt>Time on all tasks</dt>
          <dd>{shortDuration(own + subtasks)}</dd>
        </div>
        <div>
          <dt>Without subtasks</dt>
          <dd>{shortDuration(own)}</dd>
        </div>
      </dl>
      <TrackTimeForm
        key={fresh}
        itemId={itemId}
        running={running}
        now={now}
        onDone={() => setFresh(fresh + 1)}
      />
      <EntryGroup entries={mine} now={now} onEdit={setEditId} />
    </>
  )
}

/**
 * The task modal's "Track time" value: play and "Start", the total with subtasks, or stop and
 * the live clock while this task's timer runs. It opens ClickUp's popover (a sheet on phones).
 */
export function TrackTimeValue({ itemId }: { itemId: string }) {
  const entries = useTable('time_entries')
  const items = useTable('items')
  const running = runningEntries(entries).find((e) => e.item_id === itemId)
  const now = useNow(1000, running !== undefined)
  const t = trackedWithSubtasks(entries, items, itemId, now)
  const total = t.own + t.subtasks
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={`prop-btn tt2-value${running ? ' on' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={running ? 'Track time, running' : 'Track time'}
        onClick={() => setOpen(!open)}
      >
        {running ? (
          <Square size={12} fill="currentColor" />
        ) : (
          <Play size={12} fill="currentColor" />
        )}
        <span className="tt2-value-text">
          {running
            ? formatClock(now - running.start_at)
            : total > 0
              ? shortDuration(total)
              : 'Start'}
        </span>
        {running && total > 0 && <span className="muted">· {formatTracked(total)}</span>}
      </button>
      {open && (
        <Popover
          label="Track time"
          anchor={anchor}
          className="tt2-pop"
          onClose={() => setOpen(false)}
        >
          <TrackTimeBody itemId={itemId} />
        </Popover>
      )}
    </>
  )
}
