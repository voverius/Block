import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { tracking } from '../data/tracking'
import { useNow } from '../app'
import { formatClock, formatDayHeader, formatDuration, formatTimeOfDay } from '../lib/format'
import { runningEntries, trackedWithSubtasks } from '../lib/timer'
import { toggleTaskTimer } from '../lib/timerShortcuts'
import { EntryForm } from './EntryForm'
import { Play, Square, Trash2 } from './icons'

/** Task view section: tracked vs estimate, subtask roll-up and this task's time entries. */
export function TimeEntries({ itemId }: { itemId: string }) {
  const entries = useLiveQuery(() => db.time_entries.toArray(), [], [])
  const items = useLiveQuery(() => db.items.toArray(), [], [])
  const running = runningEntries(entries).find((e) => e.item_id === itemId)
  const now = useNow(1000, running !== undefined)
  const [adding, setAdding] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const item = items.find((i) => i.id === itemId)
  const mine = entries
    .filter((e) => e.item_id === itemId && e.deleted_at === null)
    .sort((a, b) => b.start_at - a.start_at)
  const t = trackedWithSubtasks(entries, items, itemId, now)
  const total = t.own + t.subtasks
  const estimate = item?.time_estimate_ms ?? null
  const pct = estimate ? Math.min(100, (total / estimate) * 100) : 0
  const dayMs = new Date(new Date(now).setHours(0, 0, 0, 0)).getTime()

  return (
    <section className="te" aria-label="Time tracking">
      <div className="te-sum">
        <strong>Tracked {formatDuration(total)}</strong>
        {estimate !== null && (
          <span className="muted">
            of {formatDuration(estimate)} estimate
            {total > estimate
              ? ` (${formatDuration(total - estimate)} over)`
              : ` (${formatDuration(estimate - total)} left)`}
          </span>
        )}
        {t.subtasks > 0 && (
          <span className="muted small">incl. {formatDuration(t.subtasks)} in subtasks</span>
        )}
        <span className="spacer" />
        <button
          className="btn"
          onClick={() => void toggleTaskTimer(itemId)}
          aria-label={running ? 'Stop timer' : 'Start timer'}
        >
          {running ? (
            <>
              <Square size={9} fill="currentColor" /> {formatClock(now - running.start_at)}
            </>
          ) : (
            <>
              <Play size={9} fill="currentColor" /> Start
            </>
          )}
        </button>
      </div>
      {estimate !== null && (
        <div className={`te-bar${total > estimate ? ' over' : ''}`} aria-hidden="true">
          <div style={{ width: `${pct}%` }} />
        </div>
      )}
      <ul className="te-list">
        {mine.map((e) =>
          editId === e.id ? (
            <li key={e.id}>
              <EntryForm
                entry={e}
                fixedItemId={itemId}
                dayMs={dayMs}
                onDone={() => setEditId(null)}
              />
            </li>
          ) : (
            <li key={e.id}>
              <button
                className="link grow"
                onClick={() => setEditId(e.id)}
                aria-label={`Edit entry ${formatDayHeader(e.start_at)}`}
              >
                {formatDayHeader(e.start_at)} {formatTimeOfDay(e.start_at)} -{' '}
                {e.end_at === null ? 'now' : formatTimeOfDay(e.end_at)}
                {e.description && <span className="muted"> · {e.description}</span>}
              </button>
              <span className="tt-dur">
                {e.end_at === null
                  ? formatClock(now - e.start_at)
                  : formatDuration(e.duration_ms ?? 0)}
              </span>
              <button
                className="icon-btn red"
                aria-label="Delete entry"
                onClick={() => void tracking.deleteEntry(e.id)}
              >
                <Trash2 size={14} />
              </button>
            </li>
          ),
        )}
        {mine.length === 0 && !adding && <li className="muted small">No time entries</li>}
      </ul>
      {adding ? (
        <EntryForm fixedItemId={itemId} dayMs={dayMs} onDone={() => setAdding(false)} />
      ) : (
        <button className="btn" onClick={() => setAdding(true)}>
          + Add time
        </button>
      )}
    </section>
  )
}

export default TimeEntries
