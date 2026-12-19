import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { tracking } from '../data/tracking'
import { useNow } from '../app'
import { dayLabel } from '../lib/dates'
import { formatClock, formatDuration, formatTimeOfDay } from '../lib/format'
import { runningEntries, trackedWithSubtasks } from '../lib/timer'
import { toggleTaskTimer } from '../lib/timerShortcuts'
import { EntryForm } from './EntryForm'
import { Popover } from './Popover'
import { Play, Square, Trash2 } from './icons'

function useTracked(itemId: string) {
  const entries = useLiveQuery(() => db.time_entries.toArray(), [], [])
  const items = useLiveQuery(() => db.items.toArray(), [], [])
  const running = runningEntries(entries).find((e) => e.item_id === itemId)
  const now = useNow(1000, running !== undefined)
  const t = trackedWithSubtasks(entries, items, itemId, now)
  const estimate = items.find((i) => i.id === itemId)?.time_estimate_ms ?? null
  return { entries, running, now, own: t.own, subtasks: t.subtasks, estimate }
}

const today = (now: number) => new Date(new Date(now).setHours(0, 0, 0, 0)).getTime()

/**
 * The task's one timer control (ClickUp's "Track time"): play or stop, then the tracked total
 * (with subtasks), which opens a popover to enter time by hand.
 */
export function TrackTime({
  itemId,
  open,
  onOpenChange,
}: {
  itemId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { running, now, own, subtasks, estimate } = useTracked(itemId)
  const total = own + subtasks
  return (
    <span className="tp-track">
      <button
        type="button"
        className={`tp-play${running ? ' on' : ''}`}
        aria-label={running ? 'Stop timer' : 'Start timer'}
        title={running ? 'Stop timer' : 'Start timer'}
        onClick={() => void toggleTaskTimer(itemId)}
      >
        {running ? <Square size={9} fill="currentColor" /> : <Play size={9} fill="currentColor" />}
      </button>
      <button
        type="button"
        className="prop-btn tp-total"
        aria-label="Enter time"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
      >
        {running ? (
          <span className="tp-clock">{formatClock(now - running.start_at)}</span>
        ) : total > 0 ? (
          formatDuration(total)
        ) : (
          <span className="tp-empty">Add time</span>
        )}
        {running && total > 0 && <span className="muted">· {formatDuration(total)}</span>}
        {estimate !== null && (
          <span className={total > estimate ? 'red' : 'muted'}>/ {formatDuration(estimate)}</span>
        )}
      </button>
      {open && (
        <Popover label="Track time" className="tp-track-pop" onClose={() => onOpenChange(false)}>
          <dl className="tp-track-head">
            <div>
              <dt>Time on all tasks</dt>
              <dd>{formatDuration(total)}</dd>
            </div>
            <div>
              <dt>Without subtasks</dt>
              <dd>{formatDuration(own)}</dd>
            </div>
          </dl>
          <EntryForm
            fixedItemId={itemId}
            allowTimer
            dayMs={today(now)}
            onDone={() => onOpenChange(false)}
          />
        </Popover>
      )}
    </span>
  )
}

/** The task's time entries, newest first: click one to edit it. */
export function TimeEntries({ itemId }: { itemId: string }) {
  const { entries, now, own, subtasks } = useTracked(itemId)
  const [editId, setEditId] = useState<string | null>(null)
  const mine = entries
    .filter((e) => e.item_id === itemId && e.deleted_at === null)
    .sort((a, b) => b.start_at - a.start_at)
  if (mine.length === 0) return null
  return (
    <section className="tp-section" aria-label="Time entries">
      <div className="tp-section-head">
        <h3>Time entries</h3>
        <span className="tp-count">
          {formatDuration(own)}
          {subtasks > 0 && ` · ${formatDuration(subtasks)} in subtasks`}
        </span>
      </div>
      <ul className="te-list">
        {mine.map((e) =>
          editId === e.id ? (
            <li key={e.id} className="te-edit">
              <EntryForm
                entry={e}
                fixedItemId={itemId}
                dayMs={today(now)}
                onDone={() => setEditId(null)}
              />
            </li>
          ) : (
            <li key={e.id}>
              <button
                className="te-when"
                onClick={() => setEditId(e.id)}
                aria-label={`Edit entry ${dayLabel(e.start_at, now)}`}
              >
                <span className="te-day">{dayLabel(e.start_at, now)}</span>
                <span className="te-range">
                  {formatTimeOfDay(e.start_at)}–
                  {e.end_at === null ? 'now' : formatTimeOfDay(e.end_at)}
                </span>
                {e.description && <span className="te-note">{e.description}</span>}
              </button>
              <span className="te-dur">
                {e.end_at === null
                  ? formatClock(now - e.start_at)
                  : formatDuration(e.duration_ms ?? 0)}
              </span>
              <button
                className="icon-btn te-del"
                aria-label="Delete entry"
                onClick={() => void tracking.deleteEntry(e.id)}
              >
                <Trash2 size={14} />
              </button>
            </li>
          ),
        )}
      </ul>
    </section>
  )
}

export default TimeEntries
