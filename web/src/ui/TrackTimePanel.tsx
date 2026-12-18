import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { tracking } from '../data/tracking'
import { useNow, usePersisted } from '../app'
import { parseDuration } from '../lib/duration'
import {
  formatClock, formatDayHeader, formatDuration, formatTimeOfDay, fromDateInput, toDateInput,
} from '../lib/format'
import { groupByDay, runningEntries, trackedMs } from '../lib/timer'
import type { TimeEntry } from '../lib/types'
import { EntryForm, TaskSelect } from './EntryForm'
import { statusPillColor } from '../lib/status'

export const DEFAULT_GOAL_MS = 8 * 3_600_000

function RunningTimer({ entry, now }: { entry: TimeEntry; now: number }) {
  const [startText, setStartText] = useState(formatTimeOfDay(entry.start_at))
  const [editing, setEditing] = useState(false)
  const commitStart = async () => {
    setEditing(false)
    const [h, m] = startText.split(':').map(Number)
    if (h === undefined || m === undefined || Number.isNaN(h) || Number.isNaN(m)) return
    const d = new Date(entry.start_at)
    let t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime()
    if (t > Date.now()) t -= 86_400_000
    await tracking.setRunningStart(t)
  }
  return (
    <section className="tt-running" aria-label="Running timer">
      <div className="tt-row">
        <strong className="tt-clock">{formatClock(now - entry.start_at)}</strong>
        <span className="spacer" />
        <button className="btn danger" onClick={() => void tracking.stopTimer()}>■ Stop</button>
      </div>
      <TaskSelect value={entry.item_id}
        onChange={(id) => void tracking.startTimer(id, {
          description: entry.description, billable: entry.billable,
        })} />
      <div className="tt-row small muted">
        Started
        {editing ? (
          <input aria-label="Timer start time" size={5} autoFocus value={startText}
            onChange={(e) => setStartText(e.target.value)} onBlur={() => void commitStart()}
            onKeyDown={(e) => e.key === 'Enter' && void commitStart()} />
        ) : (
          <button className="link" onClick={() => { setStartText(formatTimeOfDay(entry.start_at)); setEditing(true) }}
            title="Edit start time">{formatTimeOfDay(entry.start_at)}</button>
        )}
      </div>
    </section>
  )
}

function GoalBar({ total, goal, onGoal }: { total: number; goal: number; onGoal: (ms: number) => void }) {
  const [edit, setEdit] = useState(false)
  const pct = Math.min(100, goal > 0 ? (total / goal) * 100 : 0)
  return (
    <div className="tt-goal">
      <div className="tt-row">
        <strong>{formatDuration(total)}</strong>
        <span className="muted">/</span>
        {edit ? (
          <input aria-label="Daily goal" size={5} defaultValue={formatDuration(goal)} autoFocus
            onBlur={(e) => {
              const ms = parseDuration(e.target.value)
              if (ms !== null && ms > 0) onGoal(ms)
              setEdit(false)
            }}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
        ) : (
          <button className="link" title="Change daily goal" onClick={() => setEdit(true)}>
            {formatDuration(goal)}
          </button>
        )}
      </div>
      <div className="tt-bar" role="progressbar" aria-valuenow={Math.round(pct)}
        aria-valuemin={0} aria-valuemax={100} aria-label="Daily goal progress">
        <div style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

export function TrackTimePanel({ onClose }: { onClose: () => void }) {
  const entries = useLiveQuery(() => db.time_entries.toArray(), [], [])
  const items = useLiveQuery(() => db.items.toArray(), [], [])
  const running = runningEntries(entries)[0]
  const now = useNow(1000, running !== undefined)
  const [goal, setGoal] = usePersisted('block.dailyGoalMs', DEFAULT_GOAL_MS)
  const [editId, setEditId] = useState<string | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const today = fromDateInput(toDateInput(now)) ?? 0
  const groups = groupByDay(entries, now)
  const todayTotal = trackedMs(entries.filter((e) => e.start_at >= today && e.start_at < today + 86_400_000), now)
  const itemOf = (id: string | null) => items.find((i) => i.id === id)

  return (
    <>
      <div className="tt-scrim" onClick={onClose} />
      <aside className="tt-panel" role="dialog" aria-label="Track Time">
        <header className="tt-head">
          <h2>Track Time</h2>
          <span className="spacer" />
          <button className="icon-btn" aria-label="Close" onClick={onClose}>×</button>
        </header>
        <GoalBar total={todayTotal} goal={goal} onGoal={setGoal} />
        {running && <RunningTimer key={running.id} entry={running} now={now} />}
        <EntryForm key={`new${entries.length}${running?.id ?? ''}`} allowTimer dayMs={today}
          onDone={() => undefined} />
        <div className="tt-history">
          {groups.map((g) => (
            <section key={g.key}>
              <h3 className="tt-day"><span>{formatDayHeader(g.dayStart)}</span>
                <span>{formatDuration(g.totalMs)}</span></h3>
              <ul>
                {g.entries.map((e) => {
                  const item = itemOf(e.item_id)
                  if (editId === e.id) {
                    return (
                      <li key={e.id}>
                        <EntryForm entry={e} dayMs={g.dayStart} onDone={() => setEditId(null)} />
                      </li>
                    )
                  }
                  return (
                    <li key={e.id} className="tt-entry">
                      <button className="link grow tt-entry-main" onClick={() => setEditId(e.id)}
                        aria-label={`Edit entry ${item?.name ?? 'No task'}`}>
                        <span className="tt-dot" style={{ background: item ? statusPillColor(item.status) : '#555' }} />
                        <span className="tt-entry-text">
                          <span>{item?.name ?? 'No task'}</span>
                          <span className="muted small">
                            {formatTimeOfDay(e.start_at)} - {e.end_at === null ? 'now' : formatTimeOfDay(e.end_at)}
                            {e.description ? ` · ${e.description}` : ''}
                          </span>
                        </span>
                      </button>
                      <span className="tt-dur">
                        {e.end_at === null ? formatClock(now - e.start_at) : formatDuration(e.duration_ms ?? 0)}
                      </span>
                      <button className="icon-btn" aria-label="Resume" title="Start timer on this entry"
                        onClick={() => void tracking.resumeEntry(e)}>▶</button>
                      <button className="icon-btn red" aria-label="Delete entry"
                        onClick={() => void tracking.deleteEntry(e.id)}>🗑</button>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
          {groups.length === 0 && <p className="muted pad">No time tracked yet.</p>}
        </div>
      </aside>
    </>
  )
}
