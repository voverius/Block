import { useState } from 'react'
import { tracking } from '../data/tracking'
import { useSettings } from '../data/settings'
import { formatClock } from '../lib/format'
import { trackedMs } from '../lib/timer'
import { entryWhen, shortDuration } from '../lib/trackTime'
import { Caret, Trash2 } from './icons'
import type { TimeEntry } from '../lib/types'

/**
 * The task modal's entries (ClickUp's "Time entries"): one collapsible group per person, here
 * "You", with its total; a row opens the editor, the trash deletes at once (Undo in the toast).
 */
export function EntryGroup({
  entries,
  now,
  onEdit,
}: {
  entries: TimeEntry[]
  now: number
  onEdit: (id: string) => void
}) {
  const { timeFormat } = useSettings()
  const [open, setOpen] = useState(true)
  const when = (e: TimeEntry) => entryWhen(e.start_at, e.end_at, now, timeFormat)
  const mine = [...entries].sort((a, b) => b.start_at - a.start_at)
  if (mine.length === 0) return null
  return (
    <section className="tt2-entries" aria-label="Time entries">
      <h3 className="tt2-entries-title">Time entries</h3>
      <button
        type="button"
        className="tt2-group"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Caret open={open} />
        <span className="grow">You</span>
        <span className="tt2-group-total">{shortDuration(trackedMs(mine, now))}</span>
      </button>
      {open && (
        <ul className="te-list tt2-list">
          {mine.map((e) => (
            <li key={e.id}>
              <button
                type="button"
                className="te-when"
                onClick={() => onEdit(e.id)}
                aria-label={`Edit entry ${when(e)}`}
              >
                <span className="tt2-when">{when(e)}</span>
                {e.description && <span className="te-note">{e.description}</span>}
              </button>
              <span className="te-dur">
                {e.end_at === null
                  ? formatClock(now - e.start_at)
                  : shortDuration(e.duration_ms ?? e.end_at - e.start_at)}
              </span>
              <button
                type="button"
                className="icon-btn te-del"
                aria-label="Delete entry"
                title="Delete entry"
                onClick={() => void tracking.deleteEntry(e.id)}
              >
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
